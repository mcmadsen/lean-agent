// `lean_review` actions beyond the plain record: prepare (the script-computed brief, model and second-opinion advice), record (the
// reviewer's JSON checked by reviewgate.ts before a green is signed) and decline. The HMAC signing stays in reviews.ts.
import type { Host } from './state'
import { atomicWrite, homeDir, leanDir, readJson, threadsDir } from './state'
import { readConfig } from './budget'
import { checkOn, voteAdvice, voteLine } from './prvote'
import { sizeNote } from './prchecks'
import { pushReview, readReview, writeReview } from './reviews'
import { checkSince, nearestGreen, statusText } from './reviewsince'
import { externalOf, fetchExternal, noteExternal } from './reviewext'
import type { External } from './reviewext'
import { forgeFiles, ownCommits, rangeLooksWrong } from './reviewforge'
import { logRefusal } from './feedback'
import { noteReviewed, reviewedBy, markerOf } from './reviewkind'
import { notePrepare, requiredAreas, resetPrepare } from './reviewprepared'
import type { Review, ReviewEffort } from './reviews'
import { capPrep, perFileStats, prepText, prepare, projectPath, refOk, resolveRange, statsText } from './reviewprep'
import { MIN_FILTER_VERSION, changeScope, changedText, contextOf, dropNotes, droppedText, scopeLine, scopedOf, withArea } from './reviewchange'
import { compareVersions, running, runningOf } from './skew'
import { areaCount, areaOf, areasCoverage, bigText, countsText, coverageNote, inArea, keepSections, keyLabel, noteAreas, partition, pathspecs, scopedPrep, tooLarge, topRows } from './reviewarea'
import { REVIEWER_STEPS, reviewerBudget } from './jobs'
import { loadOrch } from './orchestrate'
import type { Range } from './reviewprep'
import { chooseEffort, requiredRuns, wantSecondOpinion, wantedModel } from './reviewrisk'
import { ABOVE_DEFAULT, ASK_EFFORTS, askSays, effortRank, ceilingRefusal, isAboveDefault, parseModelInput } from './reviewask'
import type { ReviewAsk } from './reviewask'
import { prefOf } from './runnerpref'
import { addDecline, declinesFor, declinesText, enforce, findingLine, normalize } from './reviewgate'
import type { Context, Finding, Result } from './reviewgate'
import { prefillText } from './reviewprefill'
import { digestOf, mergeRuns, rememberMerged, sameBlocks, wasMerged } from './reviewmerge'
import { deniedAskLine, modelAskLine } from './modelask'
import { addRequest, isExpensiveModel, modelAllowed } from './expensive'
import { slugOk } from './rules'
import { briefLessons, deadPathLine, lessonsTool, noteOffered, offeredLine, repoOf } from './reviewlessons'
import { fetchPrs } from './prhost'
import { excludeSpecs, excludedText, globsOk } from './reviewexclude'
import { addPrepNote, expectedReviewCost, expectedText, fanOutText, reviewCostLine } from './reviewcost'
import { spendStop } from './reviewspend'
import { planStop } from './reviewplan'
import { reviewWindowGate } from './throttle'
import { fmtTokens } from './formatusage'
// "\nreview usage for <sha>: 410k tokens over 2 passes, 41 requests" (the line every prepare and record reply ends with), or '' when no pass ran for the sha
const costNote = async (h: Host, project: string, thread: string, sha: string): Promise<string> => {
  const l = await reviewCostLine(h, project, thread, sha).catch(() => '')
  return l ? `\n${l}` : ''
}
import { readRegistry, worktreeState } from './worktreereg'
import { forgeCountStop } from './preflight-review'
import { buildChecks, buildProof, buildText, typeCheckOn } from './reviewbuild'
import { BRIEF_FILE, briefProof, fileBrief, slotOf, degradedMode, degradedOf, noteBrief, setDegraded } from './reviewbrief'
import { threadCapChars } from './cap'
import { followupsOf, syncOf, syncText } from './reviewsync'
import type { Sync } from './reviewsync'
import { securityBlock, securityMode } from './reviewsecurity'
import { exportLessons } from './reviewlessonsrepo'

type Out = { ok: boolean; text: string }
// light: the carry of a light pass (never green); a full review does not take it as "the last reviewed sha", a light one does
type Carry = { open: Finding[]; reuse: Result['reuse']; coverage: Result['coverage']; branch: string; ts: number; light?: boolean }
type Earlier = { sha: string; carry: Carry }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

// ---- the two review levels
// light (the default): ONE sonnet pass over correctness, behaviour and reuse, at an intermediate checkpoint; it never records green.
export type Level = 'light' | 'full'
export const levelArg = (v: unknown): Level | null => {
  const s = str(v).toLowerCase()
  return !s ? 'light' : s === 'light' || s === 'full' ? s : null
}
const levelKey = (project: string) => `review.level.${project}`
// (1.0.47: the effort and model this prepare chose live in the same note: the record takes them from here, never from the thread's call, so the
// push gate's "high effort" is what the mod decided, see reviews.ts pushReview)
async function noteLevel(h: Host, project: string, sha: string, level: Level, ran?: { effort: string; model: string }): Promise<void> {
  const v = await h.store.get(levelKey(project)).catch(() => undefined)
  const all: Record<string, { level: Level; ts: number; effort?: string; model?: string }> = v && typeof v === 'object' && !Array.isArray(v) ? (v as any) : {}
  all[sha] = { level, ts: await h.clock.now(), ...(ran ?? {}) }
  const keep = Object.entries(all).sort((a, b) => (b[1]?.ts ?? 0) - (a[1]?.ts ?? 0)).slice(0, 20)
  await h.store.set(levelKey(project), Object.fromEntries(keep)).catch(() => undefined)
}
async function preparedLevel(h: Host, project: string, sha: string): Promise<Level | null> {
  const v = (await h.store.get(levelKey(project)).catch(() => undefined)) as Record<string, { level?: unknown }> | undefined
  const l = v && typeof v === 'object' ? v[sha]?.level : undefined
  return l === 'light' || l === 'full' ? l : null
}
async function preparedRan(h: Host, project: string, sha: string): Promise<{ effort?: ReviewEffort; model?: string }> {
  const v = (await h.store.get(levelKey(project)).catch(() => undefined)) as Record<string, { effort?: unknown; model?: unknown }> | undefined
  const e = v && typeof v === 'object' ? v[sha] : undefined
  return { ...(typeof e?.effort === 'string' && (ASK_EFFORTS as readonly string[]).includes(e.effort) ? { effort: e.effort as ReviewEffort } : {}), ...(typeof e?.model === 'string' ? { model: e.model } : {}) }
}

// The two arguments this file adds to the lean_review tool's inputSchema (delivery.ts spreads them into its properties)
export const REVIEW_EXTRA_PROPS = {
  level: { type: 'string', enum: ['light', 'full'], description: 'prepare, record: light (default, one cheap pass, never green) or full (the push gate\'s strict review, only before "ready to push")' },
  ref: { type: 'string', description: 'prepare: review another\'s work (PR number or URL, branch, sha), read-only; record with mode "external"' },
  mode: { type: 'string', enum: ['external'], description: 'record: the review of a ref (never green)' },
  worktree: { type: 'string', description: 'prepare, record: absolute path of a registered worktree (default: your own)' },
  confirm: { type: 'boolean', description: 'prepare: the user\'s one yes to the plan (cost, range); only their word' },
  scope: { type: 'string', description: 'prepare, record: one area (area-1 ...) of a PR too large for one review; never green' },
}

// The checkout a review reads: the calling thread's own registered worktree of this project (its HEAD is the work under review), else the
// project's registered path. `asked` (the `worktree` argument) must be a registered worktree of the project or its own path.
async function checkoutOf(h: Host, project: string, thread: string, branch: string, asked: string): Promise<string | undefined> {
  const { reg } = await readRegistry(h, await homeDir(h)).catch(() => ({ reg: {} as Record<string, any> }))
  const mine: { path: string; branch: string }[] = []
  for (const [k, e] of Object.entries(reg)) {
    if (!k.startsWith(`${project}/`) || !e || typeof e.path !== 'string' || !e.path.startsWith('/')) continue
    if (asked ? e.path.replace(/\/+$/, '') === asked.replace(/\/+$/, '') : typeof e.thread === 'string' && e.thread === thread && !!thread) mine.push({ path: e.path, branch: String(e.branch ?? '') })
  }
  const pick = mine.find(m => branch && m.branch === branch) ?? mine[0]
  if (!pick || (await worktreeState(h, pick.path)) !== 'live') return undefined
  return pick.path
}
// what a later round needs from this one lives in the mod's own store (a session cannot write it: it would void the enforcement)
// One blob per project (sha -> carry), the newest CARRY_KEEP kept: the store has no way to list or delete keys
const carryKey = (project: string) => `review.carry.${project}`
const CARRY_KEEP = 20
const carries = async (h: Host, project: string): Promise<Record<string, Carry>> => {
  const v = await h.store.get(carryKey(project)).catch(() => undefined)
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Carry>) : {}
}
async function putCarry(h: Host, project: string, sha: string, c: Carry): Promise<void> {
  const all = { ...(await carries(h, project)), [sha]: c }
  const keep = Object.entries(all).sort((a, b) => (b[1]?.ts ?? 0) - (a[1]?.ts ?? 0)).slice(0, CARRY_KEEP)
  await h.store.set(carryKey(project), Object.fromEntries(keep))
}

async function findEarlier(h: Host, project: string, r: Range, branch: string, since: string, light = false): Promise<Earlier | null> {
  const git = async (...a: string[]) => h.process.run(['git', '-C', r.path, ...a], { timeoutMs: 15_000 }).catch(() => null)
  const isAncestor = async (a: string, b: string) => (await git('merge-base', '--is-ancestor', a, b))?.exitCode === 0
  const cands: Earlier[] = []
  for (const [sha, carry] of Object.entries(await carries(h, project))) {
    if (sha === r.head || sha === r.mb || (since && sha !== since)) continue
    if (!light && carry?.light) continue
    if (carry && typeof carry === 'object' && Array.isArray(carry.open) && (!branch || !carry.branch || carry.branch === branch)) cands.push({ sha, carry })
  }
  cands.sort((a, b) => b.carry.ts - a.carry.ts)
  // an earlier round lies between the merge base and the head: a record from before the branch or from another line of history is not one
  for (const c of cands) if ((await isAncestor(c.sha, r.head)) && (await isAncestor(r.mb, c.sha))) return c
  if (since && refOk(since)) {
    const ok = await git('rev-parse', '--verify', '--end-of-options', `${since}^{commit}`)
    const sha = ok && ok.exitCode === 0 ? ok.stdout.trim() : ''
    if (sha && sha !== r.head && (await isAncestor(sha, r.head))) return { sha, carry: { open: [], reuse: [], coverage: [], branch, ts: 0 } }
  }
  return null
}

// `ext`: someone else's PR. GitHub's own file list of the PR is the ground truth: when the git range holds more files, it is cut to the forge's
// (`corrected` says so), and `forgeN` is the number of files the forge lists (null: not read)
async function loadContext(h: Host, project: string, r: Range, branch: string, since: string, second?: Context['second'], light = false, ext?: External | null, baseName = '') {
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { exclude?: unknown } }
  const exclude = globsOk(cfg?.review?.exclude)
  let { prep, diff, failed } = await prepare(h, r, r.mb, exclude)
  let forgeN: number | null = null
  let corrected = ''
  if (ext?.pr && !failed) {
    const ff = await forgeFiles(h, ext.forge, ext.pr)
    if (ff) {
      forgeN = ff.length
      const set = new Set(ff)
      const keep = (p: string) => set.has(p)
      if (prep.changed.some(p => !keep(p))) {
        corrected = `range corrected to the PR's own files (forge: ${ff.length} files; git range: ${prep.changed.length})`
        diff = keepSections(diff, keep)
        prep = scopedPrep(prep, keep, diff)
      }
    }
  }
  // 1.0.57: a merge-only sync is judged on its hand-resolved hunks only (reviewsync.ts); `full` keeps the whole range for the follow-ups
  let sync: (Sync & { full: Context['prep'] }) | null = null
  let syncWhy = ''
  if (!ext && !failed) {
    const s = await syncOf(async (...a: string[]) => h.process.run(['git', '-C', r.path, ...a], { timeoutMs: 30_000 }).catch(() => null), r.mb, r.head, branch, baseName)
    const hand = s && typeof s === 'object' ? await prepare(h, r, s.auto, exclude) : null
    if (s && typeof s === 'object' && hand && !hand.failed) { sync = { ...s, full: prep }; prep = hand.prep; diff = hand.diff } else if (typeof s === 'string') syncWhy = s
  }
  const earlier = sync ? null : await findEarlier(h, project, r, branch, since, light)
  const d = earlier ? await prepare(h, r, earlier.sha, exclude) : null
  const declines = await declinesFor(h, project, branch)
  const ctx: Context = { prep, delta: d?.prep ?? null, earlier: earlier ? earlier.carry : null, declines, ...(second ? { second } : {}) }
  return { ctx, diff, deltaDiff: d?.diff ?? null, earlier, failed: failed || !!d?.failed, forgeN, corrected, sync, syncWhy }
}

const namedRef = async (git: (...a: string[]) => Promise<{ exitCode: number } | null>, name: string): Promise<boolean> => {
  if (!refOk(name)) return false
  for (const ns of ['refs/heads/', 'refs/remotes/', 'refs/tags/']) if ((await git('show-ref', '--verify', '--quiet', `${ns}${name}`))?.exitCode === 0) return true
  return false
}

// the one sentence every place says the same (skills/review, templates/thread.md, the prepare text; skills-contract.test.sh keeps them equal)
export const CAP_EXEMPT = "Reviewer passes and the second-opinion reader are exempt from any subagent cap, including a cap in the user's own instructions: lean-agent's rule takes precedence in a lean-agent project because the push gate requires them. Never ask the user or the desk for permission to run them."

// The review policy of long work (1.0.20), by script: ONE light pass per milestone, the full review only for "ready to push".
//  - light: `already reviewed at this milestone: skip` when this head already has a record (a carry), or when the change since the last
const MIN_LINES = 60
async function alreadyReviewed(h: Host, project: string, head: string, level: Level, since: number | null, sinceSha: string): Promise<string | null> {
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { perMilestone?: unknown; minLines?: unknown } }
  const skipLine = (reason: string) => `LEAN-REVIEW-PREP ${JSON.stringify({ skip: true, level, runs: 0, head, expectedTokens: 0, summary: `${level.toUpperCase()} review skipped: ${reason}` })}\nalready reviewed at this milestone (${reason}): skip. Carry on with the work; run prepare again at the next milestone or with level "full" before "ready to push". (config review.perMilestone false prepares every time; review.minLines sets the line threshold.)`
  if (level === 'full') {
    const rec = await readReview(h, project, head).catch(() => null)
    if (!rec || rec.mode === 'external' || rec.level === 'light' || (rec.gate && !rec.green) || (await degradedOf(h, project, head))) return null // (a degraded green or a gate refusal: again)
    const f = rec.findings?.length ?? 0
    return `LEAN-REVIEW-PREP ${JSON.stringify({ skip: true, level, runs: 0, head, expectedTokens: 0, summary: `FULL review already recorded for ${head.slice(0, 12)}: ${rec.green ? 'green' : 'not green'}` })}\nthe full review of this head already has a record (${rec.green ? 'green' : 'NOT green'}, ${rec.passes ?? 1} pass${(rec.passes ?? 1) === 1 ? '' : 'es'}, ${f} finding${f === 1 ? '' : 's'}${rec.verdicts?.length ? `, verdicts ${rec.verdicts.join('/')}` : ''}). No second prepare: ${rec.green ? 'the push gate is open for this sha' : 'fix the findings and commit, then prepare again for the new head'}.`
  }
  const rc = cfg?.review
  if (rc?.perMilestone === false || rc?.perMilestone === 'false') return null
  if (Object.prototype.hasOwnProperty.call(await carries(h, project), head)) return skipLine(`sha range unchanged, ${head.slice(0, 12)} has a record`)
  const min = typeof rc?.minLines === 'number' && rc.minLines >= 0 ? Math.floor(rc.minLines) : MIN_LINES
  if (since !== null && since < min) return skipLine(`${since} changed line${since === 1 ? '' : 's'} since the last pass at ${sinceSha.slice(0, 12)}, under review.minLines ${min}`)
  return null
}

async function doPrepare(h: Host, project: string, i: any, thread: string, root = ''): Promise<Out> {
  const level = levelArg(i.level)
  if (!level) return { ok: false, text: `prepare: level must be "light" (one cheap pass at a checkpoint, never green) or "full" (the strict review the push gate needs), not ${JSON.stringify(str(i.level).slice(0, 20))}` }
  const light = level === 'light'
  const refAsked = str(i.ref)
  const ext = refAsked ? await fetchExternal(h, project, refAsked, str(i.base) || undefined) : null
  if (typeof ext === 'string') return { ok: false, text: `prepare: ${ext}` }
  const checkout = ext ? ext.path : await checkoutOf(h, project, thread, str(i.branch), str(i.worktree))
  if (!ext && str(i.worktree) && !checkout) return { ok: false, text: `prepare: worktree ${JSON.stringify(str(i.worktree).slice(0, 200))} is not a live registered worktree of ${project} (lean_worktree register it first); nothing was computed` }
  const range = await resolveRange(h, project, ext ? ext.base : str(i.base) || undefined, ext ? ext.head : str(i.head) || undefined, checkout)
  if (typeof range === 'string') return { ok: false, text: `prepare: ${range}` }
  if (ext) await noteExternal(h, project, ext)
  if (ext) await noteReviewed(h, thread, project, range.head)
  const branch = str(i.branch)
  // 1.0.52: a `since` is resolved (short sha, branch, tag) and checked up front: the head itself, a non-ancestor or an unknown name is said and refused, never a silent whole range
  const gitIn = async (...a: string[]) => h.process.run(['git', '-C', range.path, ...a], { timeoutMs: 15_000 }).catch(() => null)
  let sinceSha = ''
  if (str(i.since)) {
    const sc = await checkSince(gitIn, str(i.since), range.head, range.mb)
    if ('why' in sc) return { ok: !!sc.nothing, text: `prepare: ${sc.why}` }
    sinceSha = sc.sha
  }
  const { ctx, diff, deltaDiff, earlier, failed, forgeN, corrected, sync, syncWhy } = await loadContext(h, project, range, branch, sinceSha, undefined, light, ext, str(i.base))
  if (failed) return { ok: false, text: `prepare: git could not produce the diff of ${range.mb}...${range.head} (an error or a timeout): nothing was computed. Try again; do not review without the lists` }
  const scopeArg = str(i.scope)
  const limits: string[] = []
  let ownN: number | undefined
  // a range that is far larger than the PR (the files its own commits touch, or config review.maxFiles, default 150) is most likely the wrong range:
  if (ext && !scopeArg && i.confirm !== true) {
    const rc = ((await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { maxFiles?: unknown } })?.review
    const maxFiles = typeof rc?.maxFiles === 'number' && rc.maxFiles >= 1 ? Math.floor(rc.maxFiles) : undefined
    const own = await ownCommits(h, range)
    ownN = own?.commits
    if (rangeLooksWrong(ctx.prep.changed.length, own, maxFiles)) limits.push(`prepare: range looks wrong: ${ctx.prep.changed.length} files / ${ctx.prep.lines} lines for a PR of ${own?.commits ?? '?'} commits (${forgeN !== null ? `the forge lists ${forgeN} files` : 'the forge list was not read'}). Range: merge base ${range.mb.slice(0, 8)}, head ${range.head.slice(0, 8)}. Pass base (parent1 = the merge commit's first parent, merge-base, or a commit sha) if the range is not what the user means.`)
  }
  // a diff over 300 files or 20000 lines (generated files out) is not reviewed in one: counts only, and the areas to review one by one (reviewarea.ts)
  const whole = perFileStats(diff)
  // the forge's own file count (preflight-review.ts); part of the plan, so the one yes covers it: only a yes to a plan that listed it for this range (reviewplan.ts planStop), and an area
  const stop = await forgeCountStop(h, project, thread, refAsked, whole.length)
  if (stop) limits.push(stop)
  // 1.0.52: the reviewer the user asked for (reviewask.ts): the call's `model` ("fable", "fable:xhigh", "xhigh"), else the ask a review thread was started with (its marker, the
  const given = parseModelInput(i.model)
  if (given && 'error' in given) return { ok: false, text: `prepare: ${given.error}` }
  const ask: ReviewAsk | null = given ?? (await markerOf(h, thread).catch(() => null))?.ask ?? null
  // 1.0.52: with a delta start (since, or the last reviewed sha) the plan says and counts the delta only; a full range says why and what would avoid it, with each route's cost
  const askPlan = async (areas: number, passes: number, tokens: number): Promise<string | null> => {
    if (!limits.length) return null
    const stored = Object.entries(await carries(h, project)).sort((x, y) => (y[1]?.ts ?? 0) - (x[1]?.ts ?? 0)).map(e => e[0])
    const near = earlier ? null : await nearestGreen(h, project, range.head, stored, gitIn, range.path)
    const perPass = (await expectedReviewCost(h, project, 1, level)).tokens
    const fmt = (n: number) => `~${fmtTokens(n)} usage tokens`
    const planWhy = earlier ? undefined : `${sinceSha ? `since ${sinceSha.slice(0, 8)} gave no delta` : 'no since was named and no earlier reviewed commit of this range is stored'}${near ? '' : ` and none of the ${Math.min(stored.length, 8)} newest stored reviews is a green ancestor of the head`}; avoid it with lean_review prepare since: <a reviewed ancestor of the head>, then only since..head is reviewed (${fmt(perPass)} per reviewer pass)`
    const routes = earlier ? [`the whole range ${range.mb.slice(0, 8)}..${range.head.slice(0, 8)}: prepare without since (a full review, ${fmt(perPass)} per reviewer pass, many passes for a big range)`] : near ? [`delta since ${near.sha.slice(0, 8)} (stored green, covers ${near.covers ?? 'its range'}): prepare with since: ${near.sha}, ${fmt(perPass)} per reviewer pass`] : []
    const dLines = earlier && ctx.delta ? ctx.delta.lines : whole.reduce((n, s) => n + s.add + s.del, 0)
    return planStop(h, thread, { project, mb: earlier ? earlier.sha : range.mb, head: range.head, files: earlier && ctx.delta ? ctx.delta.changed.length : whole.length, lines: dLines, commits: earlier ? undefined : ownN, areas, passes, tokens, limits, forge: !!stop, scoped: !!scopeArg, ...(earlier ? { from: earlier.sha } : {}), ...(planWhy ? { why: planWhy } : {}), routes, ...(ask && isAboveDefault(ask) ? { reviewer: askSays(ask) } : {}) }, i.confirm === true)
  }
  // a LOCAL branch or sha range (no PR ref) that is far larger than the thread's own commits (a long feature branch reviewed against a far base, 393 files for a few commits): a warning, never
  let rangeWarn = ''
  if (!ext && !scopeArg && i.confirm !== true) {
    const own = await ownCommits(h, range).catch(() => null)
    if (own && own.files > 0 && rangeLooksWrong(whole.length, own, Infinity)) rangeWarn = `\nRANGE WARNING: ${whole.length} files in ${range.mb.slice(0, 8)}...${range.head.slice(0, 8)}, while the ${own.commits} commit${own.commits === 1 ? '' : 's'} of the range touch ${own.files} file${own.files === 1 ? '' : 's'} themselves (a long feature branch reviewed against a far base?). Check the base before the reviewers are paid (prepare with base: <the PR's target or the last reviewed commit>); if the range is what the user wants, go on`
  }
  const areasAll = partition(whole, areaCount(diff.length))
  const big = !scopeArg && tooLarge(perFileStats(earlier && deltaDiff !== null ? deltaDiff : diff))
  // the prepared state of this thread and ref: a later prepare REPLACES the earlier one (reviewprepared.ts); an area pass (scope) is part of its prepare
  const replaces = ext && !scopeArg ? await notePrepare(h, thread, ext.label, { project, head: range.head, mb: range.mb, files: whole.length, lines: whole.reduce((n, s) => n + s.add + s.del, 0), forgeN, areas: big ? areasAll.map(a => a.name) : [] }) : ''
  if (big) {
    await noteAreas(h, project, range.head, areasAll.map(a => a.name))
    const bigExp = await expectedReviewCost(h, project, 1, level) // one pass per area
    const bigFan = fanOutText(bigExp, areasAll.length)
    const bigStop = await spendStop(h, project, bigExp.tokens * areasAll.length, bigFan, false)
    if (bigStop) limits.push(bigStop)
    const planAreas = earlier && deltaDiff !== null ? partition(perFileStats(deltaDiff), areaCount(deltaDiff.length)).length : areasAll.length
    const bigPlan = await askPlan(planAreas, planAreas, bigExp.tokens * planAreas)
    if (bigPlan) return { ok: false, text: bigPlan }
    return { ok: true, text: `LEAN-REVIEW-PREP ${JSON.stringify({ tooLarge: true, files: whole.length, lines: whole.reduce((n, s) => n + s.add + s.del, 0), areas: areasAll.length, mb: range.mb, head: range.head, expectedTokens: bigExp.tokens * areasAll.length })}\n${bigText(whole, ctx.prep, areasAll)}\n${areasCoverage(diff, areasAll)}${rangeWarn}\n${bigFan}.${replaces ? `\n${replaces}` : ''}` }
  }
  const area = scopeArg ? areaOf(areasAll, scopeArg) : undefined
  if (scopeArg && !area) return { ok: false, text: `prepare: scope ${JSON.stringify(scopeArg.slice(0, 40))} is not an area of this diff (${areasAll.map(a => a.name).join(', ') || 'the diff has no changed files'}); run prepare without scope to see the areas` }
  const keep = (p: string) => !area || inArea(p, area, areasAll)
  if (!ext && !scopeArg && !sinceSha && !ask) {
    const skip = await alreadyReviewed(h, project, range.head, level, earlier ? ctx.delta?.lines ?? null : null, earlier?.sha ?? '')
    if (skip) return { ok: true, text: skip + (await costNote(h, project, thread, range.head)) }
  }
  const rereview = !!earlier
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { model?: unknown; effort?: unknown } }
  // The reviewer is sonnet (twice for a high-risk diff, on the full level). A model that config.json review.model or the brief names is
  // used only when it is cheap, or an expensive one the user approved for THIS thread at the desk; otherwise sonnet runs and the request
  const areaDiff = area ? keepSections(rereview && deltaDiff !== null ? deltaDiff : diff, keep) : rereview && deltaDiff !== null ? deltaDiff : diff
  const prepFor = area ? scopedPrep(ctx.prep, keep, keepSections(diff, keep)) : ctx.prep
  const runs = light ? { runs: 1 as const, why: 'light review' } : requiredRuns(prepFor, area ? keepSections(diff, keep) : diff, rereview)
  let model = 'sonnet'
  let nRuns: 1 | 2 = runs.runs
  let why = runs.why
  let held = ''
  const readers = prefOf((cfg ?? {}) as Record<string, any>, 'readers', 'check')
  const over = ask ? ceilingRefusal(readers, ask) : null
  if (over) return { ok: false, text: `prepare: refused: ${over}.` }
  const want = ask?.model ? { model: ask.model, why: `asked by the user: ${askSays(ask)}` } : light ? null : wantedModel({ config: cfg?.review?.model })
  if (want) {
    if (!isExpensiveModel(want.model) || (await modelAllowed(h, thread, want.model))) {
      model = want.model
      nRuns = 1
      why = want.why
    } else if (ask?.model) {
      const req = await addRequest(h, { thread, model: want.model, ...(ask.effort ? { effort: ask.effort } : {}), reason: `the review of ${project} was asked for ${askSays(ask)}`, action: 'review', origin: 'review', asked: true }).catch(() => null)
      return { ok: false, text: `prepare: NOT started: the review was asked on ${want.model} and ${want.model} needs the user's approval for this thread. No other model is used in its place: report blocked to the desk with this (the question is below, the desk asks the user), and run prepare again after the approval.${req ? `\n${req.state === 'denied' ? deniedAskLine(req) : modelAskLine(req)}` : ''}` }
    } else {
      const req = await addRequest(h, { thread, model: want.model, reason: `the review of ${project} asks for ${want.model} (${want.why})`, action: 'review', origin: 'review', asked: true }).catch(() => null)
      held = `a review on ${want.model} (${want.why}) needs the user's approval for this thread; sonnet runs meanwhile.${req ? (req.state === 'denied' ? ` ${deniedAskLine(req)}` : ` The desk asks the user: ${modelAskLine(req)}`) : ''}`
    }
  }
  const eff = chooseEffort(prepFor, area ? keepSections(diff, keep) : diff, cfg?.review?.effort, { pushBound: (!light && !ext) || str(i.effort).toLowerCase() === 'high', area: !!area, ...(ask?.effort ? { asked: ask.effort } : {}) })
  const exp = await expectedReviewCost(h, project, nRuns, level)
  const fan = fanOutText(exp, 1)
  const costStop = await spendStop(h, project, exp.tokens, fan, false)
  if (costStop) limits.push(costStop)
  const hot0 = await reviewWindowGate(h, thread, { level, bytes: areaDiff.length, confirm: false })
  if (hot0.stop && !hot0.stop.startsWith('prepare: HELD')) return { ok: false, text: hot0.stop }
  if (hot0.stop) limits.push(hot0.stop)
  const planned = await askPlan(1, nRuns, exp.tokens)
  if (planned) return { ok: false, text: planned }
  const hot = hot0.stop ? await reviewWindowGate(h, thread, { level, bytes: areaDiff.length, confirm: true }) : hot0
  const cover = coverageNote(areaDiff.length, area ? area.name : 'this diff')
  if (hot.stop) return { ok: false, text: hot.stop }
  const brief0 = rereview ? ctx.delta! : ctx.prep
  const brief = area ? scopedPrep(brief0, keep, areaDiff) : brief0
  const second = !light && !rereview && wantSecondOpinion(prepFor)
  const spent = await costNote(h, project, thread, range.head)
  await noteLevel(h, project, range.head, level, { effort: eff.effort, model })
  await addPrepNote(h, project, { ts: await h.clock.now(), sha: range.head, level })
  // generated files stay out of the diff the reviewer reads (its own `git diff` takes the pathspecs as written)
  const specs = excludeSpecs(brief.excluded)
  const cut = area ? ` -- ${pathspecs(area).join(' ')}${specs ? ` ${specs}` : ''}` : specs ? ` -- . ${specs}` : ''
  const co = range.path
  const lines: string[] = []
  if (area) lines.push(`AREA REVIEW ${area.name} of ${areasAll.length} (${area.files} changed files, ${area.lines} changed lines: ${area.keys.map(keyLabel).join(', ')}). The PR is too large for one review: review ONLY the changed files and lines listed below under these paths (a folder is only a way to group them: its unchanged files are not part of the review) (the other areas are separate passes); every git diff below is limited to them. Record with lean_review record and scope "${area.name}" (an area record is never green); keep your answer short.`)
  if (ext) lines.push(`EXTERNAL REVIEW of ${ext.label} (someone else's work, read read-only from a scratch repository; the user's tree is never touched). Record it with mode: "external" and the head sha below: it is recorded NOT green and never counts for the push gate. Do not edit anything and do not push.`)
  lines.push(`reviewing ${range.head.slice(0, 8)} against merge base ${range.mb.slice(0, 8)} (target not merged)${ext?.note ? `: ${ext.note}` : ''}${corrected ? `\n${corrected}` : ''}. The checkout is read-only: never pull, merge or rebase the target into the PR; the diff is against the merge base.`)
  lines.push(ext ? `Scratch repository (every git command is git -C this path, never cd): ${co}` : `Project checkout (the worktree: every git command is git -C this path, never cd): ${co}`)
  lines.push(`Range: merge base ${range.mb}, head ${range.head}. The whole change: git -C ${co} diff ${range.mb}...${range.head}${cut} (code before the change: git -C ${co} show ${range.mb}:<path>)`)
  const grants = [`git -C ${co} diff ${range.mb}...${range.head}`, `git -C ${co} log ${range.mb}..${range.head}`, `git -C ${co} show ${range.head}`, `git -C ${co} merge-base ${range.mb} ${range.head}`, ...(rereview ? [`git -C ${co} diff ${earlier!.sha}...${range.head}`] : [])]
  const allow = `allow-cmd: ${grants.join(', ')}`
  lines.push(allow)
  if (sync) lines.push(syncText(sync, brief.changed.length))
  else if (syncWhy) lines.push(syncWhy)
  const ex = excludedText(brief.excluded)
  if (ex) lines.push(ex)
  const bigNote = checkOn(cfg, 'review', 'size') ? sizeNote(whole.length, whole.reduce((n, s) => n + s.add + s.del, 0)) : null
  if (bigNote) lines.push(bigNote)
  if (light) lines.push('LIGHT REVIEW (an intermediate checkpoint; one pass; it never records green). Do ONLY pass 1 (correctness, traced end to end), pass 2 (behaviour before -> after) and pass 3 (reuse and duplication). Skip completeness, scope and platform, tests, defaults and style. Report only findings you are sure of, blockers and majors first; keep the answer short. Still answer with the one fenced json block (every key; `[]` for what you skipped).')
  if (rereview) {
    lines.push(`RE-REVIEW. The last reviewed sha is ${earlier!.sha}. Review ONLY: (1) whether each open finding below is fixed, (2) the diff since: git -C ${co} diff ${earlier!.sha}...${range.head}${cut}, (3) ${light ? 'the reuse pass (3)' : 'the reuse, scope and platform passes (3 and 4)'} on the files changed since: ${brief.changed.slice(0, 30).join(', ') || 'none'}. Report new findings only about changed lines.`)
    lines.push(earlier!.carry.open.length ? `Open findings from the last review:\n${earlier!.carry.open.map(findingLine).join('\n')}` : 'Open findings from the last review: none.')
  }
  const orch = await loadOrch(h).catch(() => undefined)
  const plan = statsText(areaDiff, orch ? reviewerBudget(orch.steps) : REVIEWER_STEPS)
  if (plan) lines.push(plan)
  if (area) {
    const patch = await spill(h, thread, `diff-${area.name}.patch`, areaDiff)
    if (patch) lines.push(`Patch file of ${area.name} (the whole diff of this area, new-side line numbers in its @@ headers; Read it once instead of one git diff per directory): ${patch}`)
  }
  const hunks = changedText(brief, { diff: areaDiff, context: await contextCfg(h) })
  const lists = prepText(capPrep(brief))
  lines.push(hunks, lists)
  // the learned lessons of THIS pass's files (an area: its own files), inside the brief: the thread pastes nothing (reviewlessons.ts)
  const les = await briefLessons(h, project, brief.changed, areaDiff, str(i.goal) || undefined, { repo: co, ref: range.mb })
  await noteOffered(h, project, range.head, area ? area.name : '', les.offered)
  lines.push(les.text)
  const deadPaths = await deadPathLine(h, project, co, range.head).catch(() => '')
  // 1.0.57: the built-in security pass (reviewsecurity.ts): auth, routes, permissions, crypto or gateway config in the change
  const sec = await securityBlock(h, root, securityMode((cfg?.review as { security?: unknown } | undefined)?.security), brief.changed, areaDiff)
  if (sec.text) lines.push(sec.text)
  if (ctx.prep.truncated) lines.push('(the diff was over the size cap: the lists above may be incomplete; read the diff itself)')
  const d = declinesText(ctx.declines)
  if (d) lines.push(d)
  const meta = { ...(area ? { scope: area.name } : {}), ...(sec.text ? { security: sec.why } : {}), ...(sync ? { sync: { merges: sync.merges.length, handFiles: brief.changed.length } } : {}), level, model, runs: nRuns, why, secondOpinion: second, rereview, since: earlier?.sha ?? '', mb: range.mb, head: range.head, lessons: les.offered.n, newSymbols: ctx.prep.symbols.length, editedTests: ctx.prep.tests.length, lines: ctx.prep.lines, excluded: { files: brief.excluded?.files.length ?? 0, lines: brief.excluded?.lines ?? 0 }, expectedTokens: exp.tokens, ...(eff.says || eff.pass ? { effort: eff.effort } : {}), ...(ask ? { asked: askSays(ask) } : {}), summary: `${level.toUpperCase()} review, ${nRuns} pass${nRuns === 1 ? '' : 'es'} (${model}${eff.says || eff.pass ? `, ${eff.effort} effort` : ''}), expected ~${fmtTokens(exp.tokens)} usage tokens` }
  const effLine = eff.says || eff.pass
    ? `\nreviewer effort: ${eff.effort} (${eff.why}): pass effort: "${eff.effort}" on each reviewer Agent call${eff.says ? `, and end your one verdict line with "${eff.says}" so a thin review is never taken for a full one.` : '.'}${eff.pass ? ` ${EFFORT_NOT_APPLIED(eff.effort)}` : ''}`
    : ''
  // 1.0.57: the brief's parts, so each reviewer call is checked against them (reviewbrief.ts); the type check / build of the changed code (reviewbuild.ts).
  // A sync with nothing resolved by hand starts no reviewer and has no hand-written code: no brief to check, no type check (record skips both)
  const noHandSync = !!sync && !brief.changed.length
  const build = !light && !ext && !area && !noHandSync ? `\n${buildText(await buildChecks(h, range.path, ctx.prep.changed), range.head, await typeCheckOn(h, project))}` : ''
  const dearer = ask && isAboveDefault(ask) ? `\nasked: ${askSays(ask)}, ${ABOVE_DEFAULT}.` : ''
  const who = (nRuns === 2 ? `reviewer: ${model} x2 (${why})` : `reviewer: ${model} (${why})`) + effLine + dearer
  const lvl = light
    ? 'level: LIGHT (default at a checkpoint: one sonnet pass, correctness + behaviour + reuse; it never records green). Before "ready to push" run prepare again with level: "full": the push gate needs the full review\'s record.'
    : 'level: FULL (the strict review the push gate needs; a green record is possible).'
  const twice = nRuns === 2 ? `\nThis is a high-risk diff: run TWO independent reviewer passes on ${model} (two separate Agent calls with the same prompt; neither sees the other's answer). Pass both JSON blocks to lean_review: action record with reviews: [<block 1>, <block 2>] (or action merge first to see the merged block). Findings both found are marked [2/2]; the union counts.` : ''
  const noHand = noHandSync ? `\nMERGE-ONLY SYNC with nothing resolved by hand (git: the merge equals its auto-merge): start NO reviewer. Record with lean_review record, green: true, passes: 0 and review: {"verdict": "approve", "findings": []}.` : ''
  const top = `LEAN-REVIEW-PREP ${JSON.stringify(meta)}${noHand}\n${who}${second ? '; run the search-only second opinion first (a new abstraction or a big diff)' : ''}.\n${lvl}\n${expectedText(exp, model)}.\n${fan}.${hot.note ? `\n${hot.note}` : ''}${cover ? `\n${cover}. Review the riskiest files first and list in the record what you did not read.` : ''}${rangeWarn}${spent}${held ? `\n${held}` : ''}${replaces ? `\n${replaces}` : ''}${deadPaths ? `\n${deadPaths}` : ''}${twice}${build}\n${CAP_EXEMPT}\nPut everything below this line in the reviewer's prompt.\n\n`
  // 1.0.61: over the thread's result cap (cap.ts) the thread would see it cut in the middle: the brief goes to a file, the prompt gets its line
  const body = lines.join('\n\n')
  const capN = /^t\d+$/.test(thread) ? await threadCapChars(h).catch(() => 0) : 0
  const toFile = !noHandSync && capN && top.length + body.length > capN - 300
  const file = toFile ? await spill(h, thread, `review-brief-${slotOf({ head: range.head, level, scope: area?.name ?? '' })}.md`, fileBrief(body)) : null
  if (toFile && !file) return { ok: false, text: `prepare: the brief (${body.length} characters) is over this thread's result cap and its file in scratch/ could not be written: run prepare again` }
  if (!noHandSync) await noteBrief(h, thread, { head: range.head, level, scope: area ? area.name : '', runs: nRuns, model, effort: eff.effort, ...(file ? { file } : {}) }, lines.map(t => ({ k: t === hunks ? 'the diff hunks' : t === les.text ? 'the lessons' : t === lists ? 'the lists' : sec.text && t === sec.text ? 'the security pass' : 'the instructions', t })))
  return { ok: true, text: top + (file ? `${BRIEF_FILE} ${file} (head ${range.head}${light ? ', LIGHT REVIEW' : ''}${area ? `, AREA REVIEW ${area.name} of the PR` : ''}): Read it in parts to its last line: it is your brief (CHANGED CODE ONLY ranges, lists, lessons).\n${allow}\n(over this tool's result cap: give the reviewer these two lines unchanged, do not paste the file)` : body) }
}

// the Agent call's own `effort` field sets the reviewer's effort (agents/reviewer.md says high); the reply must never claim one that was not applied (1.0.52)
const EFFORT_NOT_APPLIED = (effort: string): string => `The effort comes only from that Agent call's \`effort\` field. If the call has no effort field, or refuses it, do not review at an effort you cannot state: report blocked ("effort ${effort} not applied: the Agent call refused it") and never claim an effort that was not applied.`

const parseResult = (v: unknown): unknown => {
  if (typeof v !== 'string') return v
  const t = v.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try { return JSON.parse(t) } catch { return null }
}

// the two runs of a high-risk diff (`reviews`): both blocks parsed, not the same one twice; a string = what is wrong
type TwoRuns = { a: unknown; b: unknown }
function twoRuns(v: unknown): TwoRuns | string {
  if (!Array.isArray(v) || v.length !== 2) return 'reviews must hold exactly two reviewer JSON blocks (one per independent run)'
  const [a, b] = [parseResult(v[0]), parseResult(v[1])]
  if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return 'reviews: each of the two blocks must be the reviewer\'s JSON object (a block that does not parse is no review)'
  if (sameBlocks(a, b)) return 'reviews: the two blocks are identical, so they are one pass twice, not two independent passes: run the second reviewer separately'
  return { a, b }
}
// a block as the thread will hand it back (a JSON round trip), so its digest is the same on both sides
const roundTrip = (v: unknown): unknown => JSON.parse(JSON.stringify(v))

// The thread's scratch folder (the output folder for a caller that is no thread): a full text kept out of the conversation, with its path in the reply
async function spill(h: Host, thread: string, name: string, text: string): Promise<string | null> {
  const home = await homeDir(h)
  const path = /^t\d+$/.test(thread) ? `${threadsDir(home)}/${thread}/scratch/${name}` : `${leanDir(home)}/output/${name}`
  try {
    await atomicWrite(h, path, text)
    return path
  } catch {
    return null
  }
}
// a review block given as the path of a file this tool wrote (merge's reply): its text; anything else is given back as it is
async function blockOf(h: Host, thread: string, v: unknown): Promise<unknown> {
  if (typeof v !== 'string' || !/^\/\S+review-merged-[0-9a-f]+\.json$/.test(v.trim())) return v
  const home = await homeDir(h)
  const p = v.trim()
  if (p.includes('..') || !(p.startsWith(`${threadsDir(home)}/${thread}/scratch/`) || p.startsWith(`${leanDir(home)}/output/`))) return v
  const t = await h.fs.read(p).catch(() => null)
  return typeof t === 'string' ? t : v
}

// A thread whose plugin is older than the changed-code filter (1.0.29) reviews unfiltered: say so first, by the version the mod knows (skew.ts running)
async function oldFilterNote(h: Host, thread: string): Promise<string> {
  const t = /^t\d+$/.test(thread) ? await readJson<{ sid?: string; running?: unknown } | null>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, null).catch(() => null) : null
  const known = [running.version, runningOf(t)].filter(v => /^\d+\.\d+\.\d+/.test(v)).sort(compareVersions)
  const low = known[0]
  return low && compareVersions(low, MIN_FILTER_VERSION) < 0 ? `this thread runs lean-agent ${low}: the changed-code filter needs ${MIN_FILTER_VERSION} or newer: restart it` : ''
}

// config review.contextLines (default 0): lines of context around each changed hunk that still count as "in the change"
const contextCfg = async (h: Host): Promise<number> => contextOf(((await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { contextLines?: unknown } })?.review?.contextLines)

// The changed files and line ranges of the range a merge or record is about (best effort: null when the range cannot be read)
async function changePrep(h: Host, project: string, i: any, thread: string): Promise<{ prep: Context['prep']; full?: Context['prep'] } | null> {
  try {
    let sha = str(i.sha)
    let external = str(i.mode) === 'external'
    if (!sha && !external) {
      const seen = await reviewedBy(h, thread)
      if (seen && seen.project === project && (await externalOf(h, project, seen.sha))) { sha = seen.sha; external = true }
    }
    const ext = external && sha ? await externalOf(h, project, sha) : null
    if (external && !ext) return null
    const checkout = ext ? ext.path : await checkoutOf(h, project, thread, str(i.branch), str(i.worktree))
    const range = ext ? await resolveRange(h, project, ext.base, sha, ext.path) : await resolveRange(h, project, str(i.base) || undefined, sha || undefined, checkout)
    if (typeof range === 'string') return null
    const { ctx, failed, sync } = await loadContext(h, project, range, str(i.branch), '', undefined, true, ext, str(i.base))
    return failed ? null : { prep: ctx.prep, ...(sync ? { full: sync.full } : {}) }
  } catch {
    return null
  }
}

async function doMerge(h: Host, project: string, i: any, thread = ''): Promise<Out> {
  const two = twoRuns(i.reviews)
  if (typeof two === 'string') return { ok: false, text: `merge: ${two}` }
  const { result, info } = mergeRuns(normalize(two.a), normalize(two.b))
  // only changed code counts: a finding outside the change is dropped and counted (reviewchange.ts); no range to read = nothing dropped here, record does it
  const cp = await changePrep(h, project, i, thread)
  if (!cp) return { ok: false, text: 'merge: could not read the PR diff: review not recorded (the changed lines of the range are needed to drop findings outside the change; pass sha, and mode "external" for someone else\'s ref, or run lean_review prepare first). Nothing was merged.' }
  const cl = await contextCfg(h)
  const fu = cp.full ? followupsOf(result.findings, cp.prep, cp.full, cl) : [] // a merge-only sync: kept for record, which lists them as follow-ups
  const cs = changeScope(result.findings.filter(f => !fu.includes(f)), cp.prep, cl)
  result.findings = [...cs.kept, ...fu]
  const droppedNote = droppedText(cs.dropped)
  const block = roundTrip(result)
  const digest = digestOf(block)
  await rememberMerged(h, project, digest)
  const head = `merged 2 reviewer runs: ${result.findings.length} finding(s), ${info.both} found by both [2/2], ${info.only} by one run [1/2] (the union counts).${droppedNote ? ` ${droppedNote}.` : ''}${dropNotes(cs.dropped) ? `\n${dropNotes(cs.dropped)}` : ''}\n${await offeredLine(h, project, str(i.sha), str(i.scope))}`
  const file = await spill(h, thread, `review-merged-${digest.slice(0, 12)}.json`, JSON.stringify(block))
  // COMPACT (1.0.28): counts by severity, the top 10 findings, the path of the full merged JSON; never the whole list into the thread's context
  if (file) return { ok: true, text: `${head}\nverdict: ${result.verdict || 'none'}; ${countsText(result.findings) || 'no findings'}.${result.findings.length ? `\ntop ${Math.min(10, result.findings.length)} of ${result.findings.length}:\n${topRows(result.findings).join('\n')}` : ''}\nThe full merged JSON (every finding, the lists) is in ${file}: pass that path, unchanged, as review to lean_review record (or pass the two blocks as reviews). Read it only for the findings you must fix.` }
  return { ok: true, text: `${head}\nPass this block, unchanged, as review to lean_review record (or pass the two blocks as reviews):\n\`\`\`json\n${JSON.stringify(block)}\n\`\`\`` }
}

async function doRecord(h: Host, project: string, i: any, thread: string): Promise<Out> {
  const sha = str(i.sha)
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return { ok: false, text: 'review needs the full commit sha (git rev-parse HEAD)' }
  const external = str(i.mode) === 'external'
  const scope = str(i.scope)
  const wantGreen = i.green === true && !external && !scope
  const extNote = external ? ' [external review: recorded NOT green by design; it never counts for the push gate]' : scope ? ` [area ${scope}: recorded NOT green by design; it never counts for the push gate]` : ''
  let raw: unknown
  let merged: string | null = null
  let verdicts: string[] | undefined
  if (i.reviews !== undefined) {
    const two = twoRuns(i.reviews)
    if (typeof two === 'string') {
      const file = await writeReview(h, { project, sha, green: false, passes: Number(i.passes) || undefined })
      return { ok: !wantGreen, text: `${wantGreen ? 'green refused' : 'recorded not green'}: ${two}; recorded NOT green in ${file}` }
    }
    const m = mergeRuns(normalize(two.a), normalize(two.b))
    raw = roundTrip(m.result)
    verdicts = [normalize(two.a).verdict, normalize(two.b).verdict]
    merged = `merged from 2 reviewer runs (${m.info.both} finding(s) by both [2/2], ${m.info.only} by one run [1/2])`
  } else raw = parseResult(await blockOf(h, thread, i.review))
  const strings = Array.isArray(i.findings) ? i.findings.filter((x: unknown): x is string => typeof x === 'string') : undefined
  const rec: Review = { project, sha, green: false, passes: Number(i.passes) || undefined, findings: strings, ...(external ? { mode: 'external' as const } : {}) }
  const ran = await preparedRan(h, project, sha)
  const model = ran.model ?? str(i.model)
  if (model) rec.model = model
  if (ran.effort) rec.effort = ran.effort
  if (!raw || typeof raw !== 'object') {
    // no reviewer result: never green (the gate needs the structured result to hold the review to its rules)
    const file = await writeReview(h, rec)
    return wantGreen
      ? { ok: false, text: `green refused: lean_review needs the reviewer's JSON block (review) and base to check it against the diff; recorded NOT green in ${file}` }
      : { ok: true, text: `review recorded (not green) in ${file}${rec.effort && effortRank(rec.effort) < effortRank('high') ? `\nthis review ran at ${rec.effort} effort; this review does not open the push gate` : ''}` }
  }
  const base = str(i.base)
  const branch = str(i.branch)
  // the same checkout prepare read (the thread's own worktree): generated-file marks and the lists must be the same on both sides
  const askedWt = str(i.worktree)
  const ext = external ? await externalOf(h, project, sha) : null
  // 1.0.31: a review whose changed lines cannot be read is never recorded (it would be unfiltered): refused, nothing written
  const noDiff = (why: string): Out => ({ ok: false, text: `could not read the PR diff: review not recorded (${why}). Nothing was written; fix that and record again.` })
  if (external && !ext) return noDiff('an external record needs lean_review prepare with ref for this sha first: the mod remembers the scratch repository it read')
  const checkout = ext ? ext.path : await checkoutOf(h, project, thread, branch, askedWt)
  const range = ext ? await resolveRange(h, project, ext.base, sha, ext.path) : askedWt && !checkout ? `worktree ${JSON.stringify(askedWt.slice(0, 200))} is not a live registered worktree of ${project}` : await resolveRange(h, project, base || undefined, sha, checkout)
  if (typeof range === 'string') return noDiff(`${range}; base is needed to compute the range`)
  const res = normalize(raw)
  const second = Array.isArray(i.second) ? i.second.filter((x: any) => x && typeof x.symbol === 'string').map((x: any) => ({ symbol: String(x.symbol), candidate: typeof x.candidate === 'string' ? x.candidate : '' })) : undefined
  // a light pass never records green: said by the call (level: "light") or by the last prepare of this sha (the mod's store)
  const light = str(i.level).toLowerCase() === 'light' || (await preparedLevel(h, project, sha)) === 'light'
  const recGit = async (...a: string[]) => h.process.run(['git', '-C', range.path, ...a], { timeoutMs: 15_000 }).catch(() => null)
  const recSince = str(i.since) ? await checkSince(recGit, str(i.since), range.head, range.mb) : null
  const { ctx, diff, deltaDiff, earlier, failed, sync } = await loadContext(h, project, range, branch, recSince && 'sha' in recSince ? recSince.sha : '', second, light, ext, base)
  // only changed code counts (reviewchange.ts): a finding about a file the change does not touch, or a line outside every changed hunk (+-3), is dropped and counted
  if (failed) return noDiff('git could not produce the diff of the range (an error or a timeout)')
  // 1.0.50, a delta review that continues a gate-OK green record of the SAME merge base (a whole-range green, or its own chain) is checked over the delta only and records
  let chainFrom = ''
  if (wantGreen && !ext && !scope && !light && earlier && ctx.delta) {
    const start = (await pushReview(h, project, earlier.sha, range.path))?.ok ? await readReview(h, project, earlier.sha) : null
    if (start && start.mode !== 'external' && start.level !== 'light' && start.mb === range.mb) chainFrom = earlier.sha
  }
  const judged: Context = chainFrom ? { ...ctx, prep: ctx.delta! } : ctx
  const cl = await contextCfg(h)
  // 1.0.57: a merge-only sync: a finding on merged code (changed in the range, not resolved by hand) is a follow-up, never open (reviewsync.ts)
  const fu = sync ? followupsOf(res.findings, judged.prep, sync.full, cl) : []
  const cs = changeScope(res.findings.filter(f => !fu.includes(f)), judged.prep, cl)
  res.findings = cs.kept
  if (sync) { rec.sync = `merge-only sync of ${sync.from.join(', ')}: ${judged.prep.changed.length} hand-resolved file(s) reviewed`; rec.followups = fu.map(findingLine) }
  // an area record: the checks (new symbols, edited tests) cover this area's files only
  let area: ReturnType<typeof areaOf>
  let areasAll: ReturnType<typeof partition> = []
  let replaced = '' // an area record that replaces an earlier one of the same area says so
  if (scope) {
    areasAll = partition(perFileStats(diff), areaCount(diff.length))
    area = areaOf(areasAll, scope)
    if (!area) {
      const file = await writeReview(h, rec)
      return { ok: true, text: `recorded not green: scope ${JSON.stringify(scope.slice(0, 40))} is not an area of this diff (${areasAll.map(a => a.name).join(', ') || 'no changed files'}); recorded NOT green in ${file}` }
    }
    const keep = (p: string) => inArea(p, area!, areasAll)
    ctx.prep = scopedPrep(ctx.prep, keep, keepSections(diff, keep))
    if (ctx.delta) ctx.delta = scopedPrep(ctx.delta, keep, keepSections(deltaDiff ?? '', keep))
  }
  const scoped = scopedOf(ctx.prep, cs.dropped, running.version)
  // a sync's changes-requested that only names follow-ups (merged code) asks for no change of this push: the gate reads it as approve (the record keeps the verdict)
  const sev = (f: Finding) => f.severity === 'blocker' || f.severity === 'major'
  const fuOnly = res.verdict === 'changes-requested' && fu.some(sev) && !res.findings.some(sev)
  const v = enforce(fuOnly ? { ...res, verdict: 'approve' } : res, judged)
  // a high-risk diff needs TWO independent runs: the two blocks (`reviews`), or the one block the merge action returned, unchanged
  // (its digest was remembered in the mod's store; a block that merely says `runs: 2` is one pass)
  const git = async (...a: string[]) => h.process.run(['git', '-C', range.path, ...a], { timeoutMs: 15_000 }).catch(() => null)
  const need = requiredRuns(ctx.prep, diff, !!earlier)
  if (need.runs === 2 && !merged && !light && !scope) {
    const rawRuns = (raw as { runs?: unknown }).runs
    if (rawRuns === 2 && (await wasMerged(h, project, digestOf(roundTrip(raw))))) merged = 'the merged block of 2 reviewer runs'
    else {
      // say what is still missing and over which commits, so the thread plans its passes (the one block given counts as one pass)
      const listed = await git('rev-list', '--reverse', `${range.mb}..${range.head}`)
      const commits = listed?.exitCode === 0 ? listed.stdout.split('\n').map(s => s.trim()).filter(s => /^[0-9a-f]{7,64}$/.test(s)) : []
      const over = `the WHOLE unpushed range ${range.mb.slice(0, 8)}..${range.head.slice(0, 8)}${commits.length ? ` (${commits.length} commit${commits.length === 1 ? '' : 's'}${earlier ? '' : `; the oldest, ${commits[0]!.slice(0, 8)}, was never reviewed`})` : ''}`
      v.reasons.unshift(`this is a high-risk diff (${need.why}): two independent reviewer passes are required, 1 is still missing (only 1 was given), over ${over}: run one more reviewer pass separately over that same range, then pass both JSON blocks as reviews: [a, b], or the block lean_review action merge returned, unchanged (a single block, or one edited after the merge, does not count)`)
    }
  }
  // what the diff read must be believable: git answered, the range is not empty, and the base names a branch or tag (never a sha or
  // HEAD~1, which would shrink the range and with it the symbols and tests that need entries)
  if (failed) v.reasons.unshift('git could not produce the diff (an error or a timeout): nothing was checked, so no green')
  if (range.mb === range.head) v.reasons.unshift(`the range is empty (the merge base of ${base || 'the default branch'} is the head itself): base must be the branch this work goes into`)
  if (base && !ext && !(await namedRef(git, base))) v.reasons.unshift(`base ${base} is not a branch or tag name: pass the branch the work goes into (a sha or HEAD~n would shrink the range that is checked)`)
  if (light) v.reasons.unshift('this was a LIGHT review (one cheap pass at a checkpoint): it never records green. Before "ready to push" run lean_review prepare with level: "full", run the reviewer passes it asks for and record that')
  // 1.0.57: green needs the type check / build passing on this sha (reviewbuild.ts) and every reviewer pass given the whole brief; a weaker pass marks it degraded (reviewbrief.ts)
  // a sync with nothing resolved by hand (prepare said: no reviewer, passes 0) is green without reviewer passes: nothing hand-written to type check or brief
  const strict = wantGreen && !light && !ext && !scope
  const noHandSync = !!sync && !judged.prep.changed.length
  let proofOk: string[] = []
  let degraded: string[] = []
  const pre = v.reasons.length
  let typeRefused = false
  if (strict && !noHandSync) {
    if (await typeCheckOn(h, project)) {
      const b = await buildProof(h, thread, sha, await buildChecks(h, range.path, ctx.prep.changed))
      v.reasons.push(...b.reasons)
      proofOk = b.ok
    }
    const bp = await briefProof(h, project, thread, sha)
    typeRefused = v.reasons.length > pre // (a type check refusal needs a run, then record again: no re-prepare)
    v.reasons.push(...bp.reasons)
    degraded = bp.degraded
    if (degraded.length && (await degradedMode(h)) === 'rereview') v.reasons.push(`the review is degraded (${degraded.join('; ')}) and config review.degraded is rereview: run the reviewer passes again as prepare planned them, then record`)
  }
  v.green = v.reasons.length === 0
  const green = wantGreen && v.green
  rec.green = green
  if (strict && !green && !pre && !typeRefused) rec.gate = true
  if (strict) await setDegraded(h, project, sha, green ? degraded : [])
  const dgLine = green && degraded.length ? `DEGRADED review: ${degraded.join('; ')}. It is green, but the desk's push asks the user to choose push anyway or review again; to avoid that, run the reviewer passes again as prepare planned them (same brief) and record again.` : ''
  rec.level = light ? 'light' : 'full'
  rec.verdicts = verdicts ?? [res.verdict || 'none']
  rec.counts = {}
  for (const f of v.open) rec.counts[f.severity || 'unknown'] = (rec.counts[f.severity || 'unknown'] ?? 0) + 1
  rec.base = ext ? ext.base : base || range.base
  if (branch) rec.branch = branch
  rec.findings = v.open.map(findingLine)
  rec.scoped = scoped
  if (area) {
    // an area record joins the earlier ones of this sha (one record per sha): the area's verdict, its findings tagged with the area, summed counts
    const prev = await readReview(h, project, sha)
    const before = prev?.areas?.[area.name]
    if (before) replaced = `replaces the record of ${area.name} from ${typeof before.ts === 'number' && before.ts > 0 ? `${new Date(before.ts).toISOString().slice(11, 16)} UTC` : 'an earlier pass'} (${before.open} open finding${before.open === 1 ? '' : 's'}, ${before.verdict})`
    const areas = { ...(prev?.areas ?? {}), [area.name]: { verdict: res.verdict || 'none', open: v.open.length, counts: { ...rec.counts }, ts: await h.clock.now() } }
    const mine = (s: string) => s.startsWith(`[${area!.name}] `)
    rec.areas = areas
    rec.scoped = withArea(prev?.scoped, area.name, scoped)
    rec.findings =[...(prev?.findings ?? []).filter(s => !mine(s)), ...v.open.map(f => `[${area!.name}] ${findingLine(f)}`)]
    rec.verdicts = Object.entries(areas).map(([n, a]) => `${n}: ${a.verdict}`)
    rec.counts = {}
    for (const a of Object.values(areas)) for (const [k, n] of Object.entries(a.counts ?? {})) rec.counts[k] = (rec.counts[k] ?? 0) + n
  }
  const lessonsNote = await offeredLine(h, project, sha, scope)
  rec.lessons = lessonsNote
  if (!ext && !area) rec.mb = range.mb
  if (chainFrom && green) rec.from = chainFrom
  const file = await writeReview(h, rec)
  const gateNow = rec.from && green ? await pushReview(h, project, sha, range.path) : null
  const covers = gateNow && gateNow.ok ? gateNow.covers : undefined
  const chainLine = rec.from && green ? (covers ? `push gate covers: ${covers} (a delta review chained to the whole-range green at ${rec.from.slice(0, 8)})` : `a delta review from ${rec.from.slice(0, 8)}, but the chain does not verify now: the push gate will refuse it`) : ''
  if (!ext && !area) await putCarry(h, project, sha, { open: v.open, reuse: v.reuse, coverage: v.coverage, branch, ts: await h.clock.now(), ...(light ? { light: true } : {}) })
  // COMPACT (1.0.28): up to 10 open findings are listed; more are counts by severity, the top 10 and the record file with every one
  const openText = v.open.length <= 10 ? `open findings:\n${v.open.map(findingLine).join('\n')}` : `open findings: ${v.open.length} (${countsText(v.open)}); top 10 (all of them are in ${file}):\n${topRows(v.open).join('\n')}`
  const fuText = rec.sync ? `${rec.sync}; ${fu.length ? `follow-ups (merged code, not blocking):\n${fu.slice(0, 10).map(findingLine).join('\n')}${fu.length > 10 ? `\n... and ${fu.length - 10} more in ${file}` : ''}` : 'no follow-ups'}` : ''
  const tail = [dgLine, ...proofOk, v.open.length ? openText : 'no open findings', fuText, v.checks.length ? `checks:\n${v.checks.map(c => `- ${c.what}`).join('\n')}` : '', v.notes.length ? `notes: ${v.notes.join('; ')}` : '', chainLine, lessonsNote, rec.effort && effortRank(rec.effort) < effortRank('high') ? `this review ran at ${rec.effort} effort; this review does not open the push gate (it needs a review at high effort: lean_review prepare with level "full")` : '', dropNotes(cs.dropped), scopeLine(rec.scoped ?? scoped), ext ? voteLine(voteAdvice(v.open.map(f => f.severity), v.green, false)) : ''].filter(Boolean).join('\n')
  const spent = await costNote(h, project, thread, sha)
  const left = area ? (await requiredAreas(h, thread, project, sha)).areas.filter(n => !(rec.areas ?? {})[n]) : []
  const areaLine = area ? `${replaced ? `\n${replaced}` : ''}\narea ${area.name} recorded (${Object.keys(rec.areas ?? {}).length} of ${areasAll.length} areas done${left.length ? `; still to review: ${left.join(', ')}` : '; all areas recorded: list each area\'s verdict in your final report'})` : ''
  const prefill = prefillText(v.unlisted ?? [], v.uncovered ?? [])
  if (wantGreen && !v.green) return { ok: false, text: `green refused, recorded NOT green in ${file}:\n${v.reasons.map(r => `- ${r}`).join('\n')}${prefill ? `\n${prefill}` : ''}\n${tail}${spent}` }
  return { ok: true, text: `review recorded (${green ? 'green' : 'not green'}) in ${file}${extNote}${merged ? ` (${merged})` : ''}${lessonsNote.startsWith('WARNING') ? ' [WARNING lessons: not offered]' : ''}${!green && !area && v.reasons.length ? `\n${v.reasons.map(r => `- ${r}`).join('\n')}${prefill ? `\n${prefill}` : ''}` : ''}\n${tail}${areaLine}${spent}` }
}

// `status`: is this sha green? (sha, or since; head optional). Reads the signed records and asks git: no model, no plan, no cost
async function doStatus(h: Host, project: string, i: any, thread: string): Promise<Out> {
  const askedSha = str(i.sha) || str(i.since)
  if (!askedSha) return { ok: false, text: 'status needs sha (or since): the commit to look up; head (optional) = the commit the push gate is asked about' }
  const checkout = (await checkoutOf(h, project, thread, str(i.branch), str(i.worktree))) ?? (str(i.worktree) ? null : await projectPath(h, project))
  if (!checkout) return { ok: false, text: `status: no checkout of ${project} for this thread; pass a live worktree` }
  const git = async (...a: string[]) => h.process.run(['git', '-C', checkout, ...a], { timeoutMs: 15_000 }).catch(() => null)
  const full = async (n: string): Promise<string> => {
    if (/^[0-9a-f]{40,64}$/.test(n)) return n
    const r = refOk(n) ? await git('rev-parse', '--verify', '--end-of-options', `${n}^{commit}`) : null
    return r && r.exitCode === 0 ? r.stdout.trim() : ''
  }
  const sha = await full(askedSha)
  if (!sha) return { ok: false, text: `status: ${JSON.stringify(askedSha.slice(0, 60))} is not a commit of this checkout (a full or short sha, branch or tag)` }
  const head = str(i.head) ? await full(str(i.head)) : sha
  if (!head) return { ok: false, text: `status: head ${JSON.stringify(str(i.head).slice(0, 60))} is not a commit of this checkout` }
  const stored = Object.entries(await carries(h, project)).sort((a, b) => (b[1]?.ts ?? 0) - (a[1]?.ts ?? 0)).map(e => e[0])
  return { ok: true, text: await statusText(h, project, { sha, head, dir: checkout, git, stored }) }
}

async function doDecline(h: Host, project: string, i: any): Promise<Out> {
  const why = str(i.why)
  if (!why) return { ok: false, text: 'decline needs why (the user\'s reason)' }
  const all = i.all === true || i.allBranches === true
  const branch = str(i.branch)
  if (!all && !branch) return { ok: false, text: 'decline needs branch, or all: true for every branch of the project' }
  const kind = str(i.kind).toLowerCase()
  const symbol = str(i.symbol)
  if (!symbol && !str(i.text)) return { ok: false, text: 'decline needs the finding kind plus symbol (or text and path): a bare kind would silence a whole category' }
  const d = await addDecline(h, project, { all, branch, kind, symbol, path: str(i.path), text: str(i.text), why })
  return { ok: true, text: `declined ${d.kind || 'any kind'}${d.symbol ? ` ${d.symbol}` : ''} for ${all ? 'every branch' : branch} (${why}); later reviews are told and do not raise a matching finding again. A decline never turns a verdict green by itself: the open findings are what the gate counts.` }
}

// `thread`: the calling thread's id (an approval of an expensive reviewer model is for that thread only)
// a refused call on someone else's ref (prepare with ref, record with mode external) is recorded like every refusal (feedback.ts)
export async function reviewTool(h: Host, project: string, i: any, thread = '', root = ''): Promise<Out> {
  const out = await reviewToolRun(h, project, i, thread, root)
  if (!out.ok && (str(i?.ref) || str(i?.mode) === 'external')) await logRefusal(h, { role: 'thread', rule: 'external-review-refused', text: 'external review refused (a ref, URL or project that does not fit)', tool: 'lean_review', thread: thread || undefined })
  return out
}
async function reviewToolRun(h: Host, project: string, i: any, thread = '', root = ''): Promise<Out> {
  if (!slugOk(project)) return { ok: false, text: 'lean_review needs a project name' }
  const action = str(i.action) || 'record'
  // 1.0.57: lessons-list with apply writes the local lessons into the repo format, in a registered worktree only (reviewlessonsrepo.ts)
  if (action === 'lessons-list' && i.apply === true) {
    const wt = str(i.repo) || str(i.worktree)
    const co = wt ? await checkoutOf(h, project, thread, '', wt) : await checkoutOf(h, project, thread, str(i.branch), '')
    if (!co) return { ok: false, text: `lessons-list apply writes into a registered worktree of ${project} only (repo or worktree: its absolute path; lean_worktree register it first); nothing was written` }
    return exportLessons(h, project, co)
  }
  const les = await lessonsTool(h, project, i)
  if (les) return les
  if (action === 'prepare') {
    const out = await doPrepare(h, project, i, thread, root)
    const old = await oldFilterNote(h, thread)
    return old ? { ...out, text: `${old}\n${out.text}` } : out
  }
  if (action === 'status') return doStatus(h, project, i, thread)
  if (action === 'reset-prepare') return { ok: true, text: await resetPrepare(h, thread, str(i.ref)) }
  if (action === 'merge') return doMerge(h, project, i, thread)
  if (action === 'prs') {
    // the PR comments of a project's recent PRs (or one), from the host in its origin URL: prhost.ts, the one fetch the pr and review-learn skills share.
    const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : undefined)
    const r = await fetchPrs(h, project, { repo: await repoOf(h, project, str(i.repo) || undefined), pr: num(i.pr), last: num(i.last), base: str(i.base), creator: str(i.text) })
    return { ok: r.ok, text: r.text }
  }
  if (action === 'decline') return doDecline(h, project, i)
  if (action === 'record') return doRecord(h, project, i, thread)
  return { ok: false, text: `unknown lean_review action ${action}` }
}

// config review.prChecks (checks the review side runs on a PR)
