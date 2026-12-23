// The work of the background jobs (scripts/job.mjs, docs/jobs.md). Everything heavy the desk used to do inside a tool call or a timer runs here instead, in a detached
// node process that loads this file as it is (scripts/job-loader.mjs) and hands it a node host. Nothing here needs the mod: the typed-order gates (prune, cleanup now)
// are checked by the mod BEFORE it starts the job; the job only does the work. The same functions run in the specs with the fake host.
import type { Host } from './state'
import { homeDir, readJson, threadsDir, writeJson } from './state'
import { analyseWorktrees, gbText, infoOf, pruneConfirm } from './worktreeprune'
import { refreshSpace } from './worktreespace'
import { closedOwnerRows, staleEntriesCapped } from './worktreereg'
import type { Stale } from './worktreereg'
import { cleanupPass, cleanupReport, cleanupTick } from './cleanup'
import { pollProbe, readResult, runSelftest } from './selftest'
import type { Env as SelftestEnv } from './selftest'
import { exportFeedback } from './feedbackexport'
import { GIT_MS } from './heavy'
import { buildIndex } from './threadidx'
import { pause } from './pause'
import { listedFile, remoteList } from './remotesessions'
import { runCleanup, scanCleanup } from './cleanscan'
import type { Offered } from './cleanscan'
import { check, checkReply } from './doctor'
import type { SessionFacts } from './doctor'
import { mcpOf, notesOf, problemsOf, setupFix, setupText } from './setup'
import { writeDoctorRows } from './doctorsnap'
import { refreshSummary } from './budgetsummary'
import { markTold, runPrCheck } from './prcheck'
import { PR_LIST_MAX } from './prcheck'
import { dropMine, leftMine, readMyPrs, refreshMyPrs } from './myprs'
import { mineEntry, reportText, snapEntry } from './prreport'
import type { Entry } from './prreport'
import { PROBE_WAIT_MS, renderItems } from '../scripts/selftest-core.mjs'

export type WorkCtx = { progress: (done: number, total: number, label?: string) => Promise<void>; partial: (line: string) => Promise<void> }
export type JobResult = { headline: string; text: string; ok?: boolean; notices?: string[]; checkRows?: string[]; [k: string]: unknown }
export type Work = (h: Host, ctx: WorkCtx, args: Record<string, any>) => Promise<JobResult>
const BIG = 1000 // in a job there is no per-call cap of 40: the job's own deadline (jobs.maxMinutes) bounds it

// the doctor's worktree rows of a check (what `check` showed when it ran the analysis itself), kept in the job's result for the next check
async function checkRows(h: Host, a: Awaited<ReturnType<typeof analyseWorktrees>>): Promise<string[]> {
  const lines: string[] = []
  const { stale, more } = await staleEntriesCapped(h, BIG, GIT_MS).catch(() => ({ stale: [] as Stale[], more: 0 }))
  if (stale.length) lines.push(`FIX  worktrees.json has ${stale.length} stale entr${stale.length === 1 ? 'y' : 'ies'}: ${stale.slice(0, 5).map(s => `${s.key} (${s.why}${s.path ? `: ${s.path}` : ''})`).join('; ')}${stale.length > 5 ? `; ${stale.length - 5} more` : ''}. Run fix to drop them`)
  else if (!more) lines.push('ok   no stale worktree registry entry')
  const info = await infoOf(h, a)
  lines.push(...info.rows, ...(await closedOwnerRows(h, info.skip, { cap: BIG, ms: GIT_MS }).catch(() => [] as string[])))
  return lines
}

export const worktreesWork: Work = async (h, ctx, args) => {
  const a = await analyseWorktrees(h, {
    self: typeof args.self === 'string' ? args.self : undefined,
    project: typeof args.project === 'string' && args.project ? args.project : undefined,
    forge: args.forge !== false,
    cap: BIG,
    fresh: true,
    onProgress: async (done, total, line) => {
      await ctx.progress(done, total)
      if (line) await ctx.partial(line)
    },
  })
  await ctx.progress(a.folders.linked, a.folders.linked, 'sizes')
  if (!args.project) await refreshSpace(h, { worktrees: a.folders.linked, orphans: a.orphans.length + a.orphanMore }, { force: true }) // (the size cache: du one folder at a time, 5 s each, in this process)
  const head = `${a.safe.length} safe to prune (${gbText(a.kb)} GB)`
  return { headline: `${head}, ${a.keep} kept, ${a.review} to review`, text: `${head}\n${a.text}`, safe: a.safe.length, kb: a.kb, checkRows: await checkRows(h, a) }
}

export const pruneWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'removing')
  const r = await pruneConfirm(h, { self: typeof args.self === 'string' ? args.self : undefined, project: typeof args.project === 'string' && args.project ? args.project : undefined, cap: BIG })
  return { headline: r.text.split('\n')[0] ?? 'prune finished', text: r.text, ok: r.ok, notices: [r.text] }
}

export const cleanupWork: Work = async (h, ctx, args) => {
  const self = typeof args.self === 'string' ? args.self : undefined
  await ctx.progress(0, 1, String(args.mode ?? 'dry'))
  if (args.mode === 'auto') {
    const notices = await cleanupTick(h, { self })
    return { headline: notices[0]?.slice(0, 120) ?? 'cleanup: nothing to report', text: notices.join('\n') || 'cleanup: nothing to report', notices }
  }
  if (args.mode === 'run') {
    const r = await cleanupPass(h, { self })
    return { headline: r.text.split('\n')[0] ?? 'cleanup finished', text: r.text, ok: r.ok, notices: [r.text] }
  }
  const text = await cleanupReport(h, { self })
  return { headline: text.split('\n').slice(-1)[0]?.slice(0, 120) ?? 'cleanup dry run', text }
}

// The selftest: the checks (60 s at most), then, when a probe thread was started, the wait for its answer
export const selftestWork: Work = async (h, ctx, args) => {
  const env = (args.env && typeof args.env === 'object' ? args.env : {}) as SelftestEnv
  const root = String(args.root ?? env.root ?? '')
  const full: SelftestEnv = { ...env, root, version: String(args.version ?? env.version ?? ''), sid: String(env.sid ?? args.sid ?? ''), ...(args.force === true ? { force: true } : {}), ...(args.auto === true ? { auto: true } : {}), ...(args.verbose === true ? { verbose: true } : {}) }
  await ctx.progress(0, 2, 'checks')
  const r = await runSelftest(h, full)
  let notice = r.notice ?? null
  const probing = r.result?.probe?.state === 'running'
  if (probing) {
    await ctx.progress(1, 2, 'waiting for the probe thread')
    const until = (await h.clock.now()) + PROBE_WAIT_MS + 60_000
    while ((await h.clock.now()) < until) {
      const waited = await pause(h, 5_000) // a `sleep` process (pause.ts): the one way the mod waits; a host that cannot run one polls once and stops
      const p = await pollProbe(h, full)
      if (p.notice) notice = p.notice
      if (p.done) break
      if (!waited) break
    }
  }
  const final = (await readResult(h)) ?? r.result
  const text = final ? renderItems(final.items, full.verbose === true).join('\n') : r.text
  return { headline: final?.summary ?? 'selftest finished', text, ok: r.ok, ...(notice ? { notices: [notice] } : {}) }
}

export const exportWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'building the export')
  const o = await exportFeedback(h, String(args.root ?? ''), { notes: typeof args.notes === 'string' ? args.notes : undefined, version: String(args.version ?? '') })
  return { headline: o.path ? `export written: ${o.path}` : o.text.split('\n')[0] ?? 'export finished', text: o.text, ok: o.ok, ...(o.path ? { path: o.path } : {}), ...(o.copy ? { copy: o.copy } : {}) }
}

// 1.0.43 (desk-handlers-fast): `lean_doctor check` and `fix`, and the pane's Health rows, ran in the mod (2.1 to 3.4 s: four processes, `claude --version` among them, and 900 file operations).
// The rows are made here, in the job process, and kept in the job's result for the pane and the tool's "show job".
const SESSION = (a: Record<string, any>) => (a.session && typeof a.session === 'object' ? (a.session as SessionFacts) : undefined)
export const checkWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'checking')
  const rows = await check(h, String(args.root ?? ''), { heavy: true, session: SESSION(args) ?? {} })
  const fixN = rows.filter(r => /^FIX/.test(r)).length
  await writeDoctorRows(h, rows)
  return { headline: fixN ? `${fixN} thing${fixN === 1 ? '' : 's'} to fix` : 'nothing to fix', text: checkReply(rows, args.verbose === true), rows, ok: fixN === 0 }
}
export const fixWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'repairing')
  const root = String(args.root ?? '')
  const done = await setupFix(h, root)
  // the check after the repair runs in this process, which has none of the mod's in-memory facts (the running version, the hooks seen)
  const rows = await check(h, root, { heavy: true, session: SESSION(args) ?? {} })
  const o = { ...done, checked: rows, problems: problemsOf(rows), notes: notesOf(rows), mcp: mcpOf(rows) }
  const text = setupText(o, true)
  await writeDoctorRows(h, rows)
  return { headline: o.problems.length ? `${o.problems.length} still to fix` : 'set up', text, rows, ok: o.problems.length === 0, ...(o.fixed.length ? { notices: [text] } : {}) }
}

export const indexWork: Work = async h => {
  const r = await buildIndex(h)
  return { headline: `${r.count} live threads of ${r.folders} folders`, text: `live-thread index built: ${r.count} open or parked of ${r.folders} thread folders` }
}

// 1.0.47: the usage summary of a rollup that was never folded: the fold of a big ledger is this process's work, the desk then answers from the snapshot it writes (budgetsummary.ts)
export const budgetWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'folding the usage ledger')
  const days = Number(args.days)
  const text = await refreshSummary(h, { days: days >= 1 ? days : undefined })
  return { headline: text.split('\n')[0]?.slice(0, 120) ?? 'usage summary', text }
}

// 1.0.48 (pr-check-from-overview): the READ-ONLY check of a thread's PR (prcheck.ts): the forge reads and the snapshot write happen here, never in the desk. Started by the card's
// button or `lean_thread pr-check tN`, never by a timer.
// 1.0.60: `threads` (the pane's "Check PRs"): at most PR_LIST_MAX PRs, one after the other
// 1.0.65: `card` (a press on My open PRs): a PR read closed leaves the card at once (prcheck.ts PrSnap.card)
// 1.0.61: `mine` (the pane's "Check PRs"): the user's own open PRs from the forge, read-only and bounded (myprs.ts)
// 1.0.67: `report` (which button was pressed): the result carries the desk's report (prreport.ts); without it none is made
async function checkThreads(h: Host, ctx: WorkCtx, list: string[], card: boolean): Promise<{ res: JobResult; entries: Entry[]; wi: string[] }> {
  const outs: { thread: string; head: string; r: Awaited<ReturnType<typeof runPrCheck>> }[] = []
  for (const [i, thread] of list.entries()) {
    await ctx.progress(i, list.length, 'reading the PR')
    const r = await runPrCheck(h, thread, { card })
    outs.push({ thread, r, head: r.snap?.lines[0] ?? r.text.split('\n')[0] ?? 'PR check finished' })
  }
  const shut = outs.filter(o => o.r.snap?.card)
  await dropMine(h, shut.map(o => o.r.snap!.url)).catch(() => undefined) // (1.0.65: read closed from the card: off the list at once)
  // (the row leaves, so a merged Azure DevOps PR whose thread has a work item says where its question comes from)
  const wi: string[] = []
  for (const { thread: id, r } of shut) {
    const t = r.snap!.state === 'completed' ? await readJson<any>(h, `${threadsDir(await homeDir(h))}/${id}/thread.json`, null).catch(() => null) : null
    if (t?.workItem?.id && t.pr?.host === 'azure' && t.afterMerge !== r.snap!.pr) wi.push(`PR ${r.snap!.pr} merged: press Check PR on ${id} for work item ${t.workItem.id}`)
  }
  const one = outs.length === 1 ? outs[0]! : null
  const heads = outs.map(o => `${o.thread}: ${o.head}`.slice(0, 160))
  return { entries: outs.map(o => snapEntry(o.thread, o.r.snap, o.r.text)), wi, res: { headline: one ? heads[0]! : `${outs.length} PRs checked`, text: [one ? one.r.text : heads.join('\n'), ...wi].join('\n'), ok: outs.every(o => o.r.ok), notices: [(one ? `${one.thread} PR check: ${one.head}` : heads.join('; ')).slice(0, 200), ...wi] } }
}
export const prcheckWork: Work = async (h, ctx, args) => {
  const press = args.report
  const ids = Array.isArray(args.threads) ? args.threads.map(String).slice(0, PR_LIST_MAX) : args.mine === true ? [] : [String(args.thread ?? '')]
  if (args.mine !== true) {
    const c = await checkThreads(h, ctx, ids, args.card === true)
    const report = press ? reportText(press, await h.clock.now(), c.entries, { extra: c.wi }) : ''
    if (report) await markTold(h, ids)
    return { ...c.res, ...(report ? { report } : {}) }
  }
  await ctx.progress(0, 1, 'reading your open PRs')
  const before = press ? ((await readMyPrs(h))?.prs ?? null) : null
  const f = await refreshMyPrs(h)
  const t = `${f.prs.length} open PRs of yours${f.more ? ` (${f.more} more not read)` : ''}${f.notes.length ? `; ${f.notes.join('; ')}` : ''}`.slice(0, 300)
  const c = ids.length ? await checkThreads(h, ctx, ids, true) : null // (the thread-owned PRs the list lacks)
  let report: string | undefined
  if (press) {
    const low = (u: string) => u.toLowerCase()
    const rest = (c?.entries ?? []).filter(e => !f.prs.some(p => low(p.url) === low(e.url)))
    const { left, more } = await leftMine(h, before ?? [], [...f.prs, ...rest].map(e => low(e.url)))
    const gone = left.map(({ p, state, why }): Entry => ({ ...mineEntry(p, [p]), ...(state ? { state, news: `PR ${state}`, since: `PR ${state}` } : {}), ...(why ? { why } : {}) }))
    report = reportText(press, f.at, [...f.prs.map(p => mineEntry(p, before)), ...rest, ...gone], { notes: [...(more ? [`${more} more PRs that left the list were not checked`] : []), ...f.notes], more: f.more, extra: c?.wi })
    await markTold(h, ids)
  }
  return { headline: t.slice(0, 120), text: c ? `${t}\n${c.res.text}` : t, ok: !f.notes.length && c?.res.ok !== false, notices: [`My open PRs: ${t}`.slice(0, 200), ...(c?.res.notices?.slice(1) ?? [])], ...(report ? { report } : {}) }
}

// 1.0.52: the daily cleanup question. `cleanscan` only counts (read-only, `data` is what the mod turns into the question); `cleanrun` removes, started by the mod
// only from the user's answer (cleanask.ts bindCleanAnswers) and only for what was offered and the same rules still find.
export const cleanscanWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'counting')
  const s = await scanCleanup(h, { self: typeof args.self === 'string' ? args.self : undefined })
  const text = `cleanup scan: memory ${s.memory.ids.length}, worktrees ${s.worktrees.items.length} + ${s.worktrees.folders.length} folders, branches ${s.branches.length}, finished threads ${s.threads.length} (nothing was removed)`
  return { headline: text, text, ok: true, data: s }
}
export const cleanrunWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'removing what you said yes to')
  const r = await runCleanup(h, (args.offered && typeof args.offered === 'object' ? args.offered : {}) as Offered, { self: typeof args.self === 'string' ? args.self : undefined, onProgress: (d, t) => ctx.progress(d, t, 'checking the worktrees') })
  return { headline: r.text.split('\n')[0] ?? 'cleanup finished', text: r.text, ok: r.ok, notices: [r.text] }
}

export const remotesWork: Work = async (h, ctx, args) => {
  await ctx.progress(0, 1, 'reading the transcripts')
  const at = await h.clock.now() // (before the read: a thread closed meanwhile is still counted)
  const r = await remoteList(h, typeof args.self === 'string' ? args.self : '')
  await writeJson(h, listedFile(await homeDir(h)), { at })
  return r
}

export const WORK: Record<string, Work> = { cleanscan: cleanscanWork, cleanrun: cleanrunWork, worktrees: worktreesWork, prune: pruneWork, cleanup: cleanupWork, selftest: selftestWork, export: exportWork, index: indexWork, check: checkWork, fix: fixWork, budget: budgetWork, prcheck: prcheckWork, remotes: remotesWork }
