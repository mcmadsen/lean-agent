// 1.0.48 (pr-check-from-overview): the PR link and the READ-ONLY "Check PR" of a thread card (docs/pane.md, docs/pr.md).
//   - prUrlOf: the PR's URL from the thread's recorded `pr` (ownpr.ts: host, org, project, repo, id), built the way ownpr.ts builds it. No PR, no URL.
//   - runPrCheck: reads the PR (state, merge conflicts, comments and unresolved threads, the pipeline / CI with its failed jobs) with GETs only (`gh api`; Azure DevOps REST with the
//     bearer token on curl's stdin) and writes ONE snapshot, <thread folder>/pr-check.json: the time, the result lines and a hash that tells "new since the last check".
//   - It is JOB work (jobwork.ts `prcheck`, started by the card's button or `lean_thread pr-check tN`): never on the render path, never polled by a timer (nothing here is called by one).
// A forge call that fails is ONE line (not logged in, no network, rate limit, ...), never a throw. Nothing here writes to a forge, and no token is ever printed.
import { atomicWrite, homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { azureToken, joinPages, oneLine } from './prhost'
import { parseForgeUrl, resolveRef } from './deskwrites'
import type { ForgeRef } from './deskwrites'
import { sha256 } from './sha'
import { prCreator } from './prcreator'

const hashOf = (s: string): string => Array.from(sha256(new TextEncoder().encode(s)), x => x.toString(16).padStart(2, '0')).join('')

const enc = encodeURIComponent
export const FAILED_MAX = 5 // failed jobs named in a block
export const BLOCK_MAX = 10 // lines of a block, the age line included
export const PR_LIST_MAX = 8 // 1.0.60: the pane's own-PR list and its "Check PRs" (one job, one PR after the other)
export const FRESH_MS = 30_000 // a snapshot younger than this is shown again instead of asking the forge again

export type PrRec = { host?: unknown; org?: unknown; project?: unknown; repo?: unknown; id?: unknown; number?: unknown; url?: unknown; how?: unknown }
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const posInt = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1e9 ? v : 0)

// ---- the link
export const githubPrUrl = (owner: string, repo: string, n: number): string => `https://github.com/${owner}/${repo}/pull/${n}`
export const azurePrUrl = (org: string, project: string, repo: string, n: number): string => `https://dev.azure.com/${enc(org)}/${enc(project)}/_git/${enc(repo)}/pullrequest/${n}`
// the recorded PR of a thread -> its URL (null: the thread has no PR, or a record that names none)
export function prUrlOf(pr: unknown): string | null {
  if (!pr || typeof pr !== 'object') return null
  const p = pr as PrRec
  const n = posInt(p.id) || posInt(p.number)
  const org = str(p.org)
  const repo = str(p.repo)
  if (n && org && repo && p.host === 'github') return githubPrUrl(org, repo, n)
  if (n && org && repo && str(p.project) && p.host === 'azure') return azurePrUrl(org, str(p.project), repo, n)
  const u = str(p.url)
  return /^https:\/\//i.test(u) && parseForgeUrl(u)?.type === 'pr' ? u.slice(0, 300) : null
}
// "PR 4321" (the number of the record), '' when it has none
export const prLabelOf = (pr: unknown): string => {
  const p = (pr && typeof pr === 'object' ? pr : {}) as PrRec
  const n = posInt(p.id) || posInt(p.number)
  return n ? `PR ${n}` : ''
}

// ---- the snapshot
export type PrSnap = {
  v: 1
  at: number // when the check ended
  ok: boolean // false: the forge could not be read; `why` says why, the fields below are the last good check's (so the next check still compares with it)
  why?: string
  goodAt?: number // the last check that read the forge
  pr: number
  url: string
  state?: 'open' | 'completed' | 'abandoned'
  hash?: string
  comments?: number
  unresolved?: number | null
  failed?: string[]
  conflict?: boolean
  lines: string[] // at most BLOCK_MAX - 1: the news line first
  news?: string // the first line, when it says something happened ("2 new comments, pipeline failed: build / unit tests")
  x?: PrX
  told?: true // 1.0.67: a press's check: the desk has its report (prreport.ts)
  card?: true // 1.0.65: a check from the My open PRs card read it closed: the card drops it at once
}
export const snapFile = async (h: Host, thread: string): Promise<string> => `${threadsDir(await homeDir(h))}/${thread}/pr-check.json`
export async function readSnap(h: Host, thread: string): Promise<PrSnap | null> {
  const s = await readJson<PrSnap | null>(h, await snapFile(h, thread), null).catch(() => null)
  return s && typeof s === 'object' && s.v === 1 && Array.isArray(s.lines) && typeof s.at === 'number' ? s : null
}
// "checked 4 min ago"
export function snapAge(at: number, now: number): string {
  const m = Math.floor(Math.max(0, now - at) / 60_000)
  return m < 1 ? 'checked just now' : m < 60 ? `checked ${m} min ago` : m < 48 * 60 ? `checked ${Math.floor(m / 60)} h ago` : `checked ${Math.floor(m / 1440)} d ago`
}
// the block: the age line, then the result lines; at most BLOCK_MAX lines, never wider than 160 characters
export function blockOf(s: PrSnap, now: number): string[] {
  const age = s.ok || !s.goodAt ? snapAge(s.at, now) : `${snapAge(s.at, now)}; last good check ${snapAge(s.goodAt, now).replace('checked ', '')}`
  return [age, ...s.lines].slice(0, BLOCK_MAX).map(l => l.slice(0, 160))
}
export const blockText = (s: PrSnap, now: number): string => blockOf(s, now).join('\n')

// ---- reading the forge (GET only)
export type Got = { ok: true; data: unknown } | { ok: false; why: string }
export type Getter = { gh: (path: string, paginate?: boolean) => Promise<Got>; az: (url: string) => Promise<Got> }
const scrub = (s: string): string => s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***').replace(/\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{8,}/g, '***').replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?/g, '***')
// one line for what went wrong, by kind (never the token, never a stack)
export function whyOf(forge: 'GitHub' | 'Azure DevOps', exitCode: number, text: string): string {
  const t = scrub(text)
  const login = forge === 'GitHub' ? 'gh auth login' : 'az login'
  if (exitCode === 127 || /command not found|not recognized|ENOENT|not installed/i.test(t)) return forge === 'GitHub' ? 'gh is not installed' : 'curl or az is not installed'
  if (/rate limit|\b429\b|secondary rate|too many requests/i.test(t)) return `${forge} rate limit reached: try again later`
  if (/auth login|not logged in|\b401\b|bad credentials|requires authentication|sign.?in|login/i.test(t)) return `not logged in to ${forge} (${login})`
  if (/could not resolve|couldn't resolve|ENOTFOUND|network|timed? ?out|connection (refused|reset)|failed to connect|unreachable|no route|ETIMEDOUT|EAI_AGAIN/i.test(t) || exitCode === 28 || exitCode === 6 || exitCode === 7) return 'no network (the forge could not be reached)'
  if (/\b403\b|forbidden/i.test(t)) return `${forge} refused the read (403: no access to this PR)`
  if (/\b404\b|not found/i.test(t)) return `${forge} says not found (404: the PR or the repository, or no access)`
  return `${forge} read failed: ${oneLine(t, 90) || `exit ${exitCode}`}`
}
export function forgeGetter(h: Host): Getter {
  let tok: Promise<{ token: string } | { error: string }> | null = null
  const parse = (out: unknown): Got => {
    try {
      return { ok: true, data: JSON.parse(String(out)) as unknown }
    } catch {
      return { ok: false, why: 'Azure DevOps answered with a page, not data (not logged in, or no access): az login' }
    }
  }
  return {
    gh: async (path, paginate) => {
      const r = await h.process.run(['gh', 'api', ...(paginate ? ['--paginate'] : []), '-H', 'Accept: application/vnd.github+json', path], { timeoutMs: 60_000 }).catch((e: unknown) => ({ exitCode: 127, stdout: '', stderr: String((e as Error)?.message ?? e) }))
      if (r.exitCode !== 0) return { ok: false, why: whyOf('GitHub', r.exitCode, `${r.stderr ?? ''} ${r.stdout ?? ''}`) }
      if (paginate) return { ok: true, data: joinPages(String(r.stdout)) }
      try {
        return { ok: true, data: JSON.parse(String(r.stdout)) as unknown }
      } catch {
        return { ok: false, why: 'GitHub answered with something that is not data' }
      }
    },
    az: async url => {
      const t = await (tok ??= azureToken(h))
      if ('error' in t) return { ok: false, why: /az login|expired|AADSTS|login/i.test(t.error) ? 'not logged in to Azure DevOps (az login)' : whyOf('Azure DevOps', 1, t.error) }
      // the token goes to curl on STDIN, never in an argument list
      const r = await h.process.run(['curl', '-sS', '-f', '--max-time', '30', '-H', '@-', url], { stdin: `Authorization: Bearer ${t.token}\nAccept: application/json\n`, timeoutMs: 40_000 }).catch((e: unknown) => ({ exitCode: 127, stdout: '', stderr: String((e as Error)?.message ?? e) }))
      if (r.exitCode !== 0) return { ok: false, why: whyOf('Azure DevOps', r.exitCode, `${r.stderr ?? ''} ${r.stdout ?? ''}`.split(t.token).join('***')) }
      return parse(r.stdout)
    },
  }
}

export type Facts = { state: 'open' | 'completed' | 'abandoned'; conflict: boolean; ids: string[]; unresolved: number | null; pipeline: 'failed' | 'running' | 'passed' | 'none'; failed: { name: string; error: string }[]; x?: PrX }
// 1.0.60 (the pane's own-PR list): the title, draft, conflict state (yes | no | unknown), the pipeline word and whether the signed-in user created it
export type PrX = { title: string; draft: boolean; merge: string; pipe?: string; mine?: boolean }
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
// the first useful line of an error text: no ##[error] marker, no blank line, cut
const firstLine = (s: unknown): string => {
  for (const raw of String(s ?? '').split(/\r?\n/)) {
    const l = raw.replace(/^\s*##\[(?:error|warning)\]\s*/i, '').replace(/^#+\s*/, '').trim()
    if (l) return scrub(l).slice(0, 100)
  }
  return ''
}

async function readGithub(g: Getter, ref: ForgeRef): Promise<Facts | { why: string }> {
  const base = `repos/${enc(ref.org)}/${enc(ref.repo)}`
  const pr = await g.gh(`${base}/pulls/${ref.n}`)
  if (!pr.ok) return { why: pr.why }
  const p = obj(pr.data)
  const state: Facts['state'] = p.merged === true || str(p.merged_at) ? 'completed' : p.state === 'closed' ? 'abandoned' : 'open'
  const conflict = state === 'open' && (p.mergeable === false || p.mergeable_state === 'dirty')
  const ids: string[] = []
  for (const [tag, path] of [['r', `${base}/pulls/${ref.n}/comments`], ['i', `${base}/issues/${ref.n}/comments`], ['v', `${base}/pulls/${ref.n}/reviews`]] as const) {
    const c = await g.gh(path, true)
    if (!c.ok) return { why: c.why }
    for (const x of arr(c.data)) {
      const o = obj(x)
      if (tag === 'v' && !str(o.body)) continue // a review with no text (an approval, a plain state change) is no comment
      if (o.id !== undefined) ids.push(`${tag}${String(o.id)}`)
    }
  }
  let pipeline: Facts['pipeline'] = 'none'
  const failed: Facts['failed'] = []
  const sha = str(obj(p.head).sha)
  if (state === 'open' && sha) {
    // 1.0.48: ALL pages of the check runs (`gh api --paginate` prints one {total_count, check_runs} object per page)
    const runs = await g.gh(`${base}/commits/${enc(sha)}/check-runs?per_page=100`, true)
    if (!runs.ok) return { why: runs.why }
    const list = (Array.isArray(runs.data) ? runs.data : arr(obj(runs.data).check_runs)).map(obj)
    // failing: failure, timed_out, startup_failure (the job never started), action_required (it waits for a person: not a pass), and cancelled (decided: a cancelled check on the head commit
    // never finished, so "passed" would be wrong; it is named as failed with the word "cancelled")
    const BAD = new Set(['failure', 'timed_out', 'startup_failure', 'action_required', 'cancelled'])
    for (const r of list) {
      const c = str(r.conclusion)
      if (BAD.has(c)) {
        const out = obj(r.output)
        failed.push({ name: str(r.name) || 'a check', error: firstLine(out.summary) || firstLine(out.title) || firstLine(out.text) || c })
      }
    }
    // the legacy commit statuses (a CI that reports through the status API, not a check run): the combined status lists each context
    const st = await g.gh(`${base}/commits/${enc(sha)}/status?per_page=100`)
    if (!st.ok) return { why: st.why }
    const statuses = arr(obj(st.data).statuses).map(obj)
    for (const s of statuses) {
      const c = str(s.state)
      if (c === 'failure' || c === 'error') failed.push({ name: str(s.context) || 'a status', error: firstLine(s.description) || c })
    }
    const waiting = list.some(r => str(r.status) !== 'completed') || statuses.some(s => str(s.state) === 'pending')
    pipeline = failed.length ? 'failed' : waiting ? 'running' : list.length || statuses.length ? 'passed' : 'none'
  }
  return { state, conflict, ids, unresolved: null /* REST has no resolved flag of a review thread */, pipeline, failed, x: { title: oneLine(str(p.title), 120), draft: p.draft === true, merge: p.mergeable === false || p.mergeable_state === 'dirty' ? 'yes' : p.mergeable === true ? 'no' : 'unknown' } }
}

async function readAzure(g: Getter, ref: ForgeRef): Promise<Facts | { why: string }> {
  const org = `https://dev.azure.com/${enc(ref.org)}`
  const api = `${org}/${enc(ref.project)}/_apis`
  const pr = await g.az(`${api}/git/repositories/${enc(ref.repo)}/pullRequests/${ref.n}?api-version=7.1`)
  if (!pr.ok) return { why: pr.why }
  const p = obj(pr.data)
  const status = str(p.status)
  const state: Facts['state'] = status === 'completed' ? 'completed' : status === 'abandoned' ? 'abandoned' : 'open'
  const conflict = state === 'open' && str(p.mergeStatus) === 'conflicts'
  const th = await g.az(`${api}/git/repositories/${enc(ref.repo)}/pullRequests/${ref.n}/threads?api-version=7.1`)
  if (!th.ok) return { why: th.why }
  const ids: string[] = []
  let unresolved = 0
  for (const t of arr(obj(th.data).value).map(obj)) {
    const cs = arr(t.comments).map(obj).filter(c => c.isDeleted !== true && str(c.commentType) !== 'system')
    if (!cs.length || t.isDeleted === true) continue
    for (const c of cs) ids.push(`${String(t.id)}.${String(c.id)}`)
    if (str(t.status) === 'active' || str(t.status) === 'pending') unresolved++
  }
  let pipeline: Facts['pipeline'] = 'none'
  const failed: Facts['failed'] = []
  if (state === 'open') {
    const bs = await g.az(`${api}/build/builds?branchName=${enc(`refs/pull/${ref.n}/merge`)}&queryOrder=queueTimeDescending&$top=10&api-version=7.1`)
    if (!bs.ok) return { why: bs.why }
    const seen = new Set<string>()
    const latest = arr(obj(bs.data).value)
      .map(obj)
      .filter(b => {
        const d = String(obj(b.definition).id ?? b.id)
        return seen.has(d) ? false : (seen.add(d), true)
      }) // the newest run of each pipeline
    const bad = latest.filter(b => str(b.result) === 'failed')
    for (const b of bad) {
      const tl = await g.az(`${api}/build/builds/${String(b.id)}/timeline?api-version=7.1`)
      const recs = tl.ok ? arr(obj(tl.data).records).map(obj) : []
      const jobs = recs.filter(r => str(r.type) === 'Job' && str(r.result) === 'failed')
      const tasks = recs.filter(r => str(r.type) === 'Task' && str(r.result) === 'failed')
      const errOf = (r: Record<string, unknown>): string => firstLine(arr(r.issues).map(obj).find(i => str(i.type) === 'error')?.message)
      if (jobs.length) for (const j of jobs) failed.push({ name: str(j.name) || str(obj(b.definition).name) || 'a job', error: errOf(j) || tasks.filter(t => t.parentId === j.id).map(errOf).find(Boolean) || 'failed' })
      else if (tasks.length) for (const t of tasks) failed.push({ name: str(t.name) || 'a step', error: errOf(t) || 'failed' })
      else failed.push({ name: str(obj(b.definition).name) || `build ${String(b.buildNumber ?? b.id)}`, error: tl.ok ? 'failed' : `failed (the log could not be read: ${tl.why})` })
    }
    pipeline = failed.length ? 'failed' : latest.some(b => str(b.status) !== 'completed') ? 'running' : latest.length ? 'passed' : 'none'
  }
  const ms = str(p.mergeStatus)
  return { state, conflict, ids, unresolved, pipeline, failed, x: { title: oneLine(str(p.title), 120), draft: p.isDraft === true, merge: ms === 'conflicts' ? 'yes' : ms === 'succeeded' ? 'no' : 'unknown' } }
}

// 1.0.61 (myprs.ts): the same reads for a PR of the forge's own list
export const readPr = (g: Getter, ref: ForgeRef): Promise<Facts | { why: string }> => (ref.host === 'github' ? readGithub(g, ref) : readAzure(g, ref))

// ---- the snapshot of one check
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const names = (f: string[]) => f.slice(0, FAILED_MAX).join(' / ') + (f.length > FAILED_MAX ? ` / ${f.length - FAILED_MAX} more` : '')
export function snapOf(f: Facts, prev: PrSnap | null, o: { at: number; pr: number; url: string; label: string }): PrSnap {
  const failedNames = f.failed.map(x => x.name)
  const hash = hashOf(JSON.stringify([f.state, f.conflict, [...f.ids].sort(), f.unresolved, failedNames])).slice(0, 16)
  const base = prev?.hash ? prev : null // the last check that read the forge (a failed check keeps its fields)
  const news: string[] = []
  if (base?.hash && base.hash !== hash) {
    const added = Math.max(0, f.ids.length - (base.comments ?? 0))
    if (added) news.push(plural(added, 'new comment'))
    const was = new Set(base.failed ?? [])
    const fresh = failedNames.filter(n => !was.has(n))
    if (fresh.length) news.push(`pipeline failed: ${names(fresh)}`)
    if (f.conflict && !base.conflict) news.push('merge conflict')
    if (base.state && f.state !== base.state) news.push(`PR ${f.state}`)
    if (!news.length && f.unresolved !== null && f.unresolved !== (base.unresolved ?? null)) news.push(f.unresolved > (base.unresolved ?? 0) ? 'more unresolved threads' : 'fewer unresolved threads')
    if (!news.length) news.push('changed since the last check')
  }
  const first = !base?.hash
  if (first) {
    // nothing to compare with: say what is wrong now (a failed pipeline, a conflict, threads still open)
    if (failedNames.length) news.push(`pipeline failed: ${names(failedNames)}`)
    if (f.conflict) news.push('merge conflict')
    if (f.unresolved) news.push(plural(f.unresolved, 'unresolved thread'))
  }
  const head = first ? `first check${news.length ? `: ${news.join(', ')}` : ''}` : news.length ? news.join(', ') : 'no change since the last check'
  const lines = [head, `${o.label}: ${f.state}${f.conflict ? ', merge conflict' : ''}`, `comments: ${f.ids.length}${f.unresolved === null ? '' : `, ${plural(f.unresolved, 'unresolved thread')}`}`]
  if (f.state === 'open') {
    lines.push(f.pipeline === 'failed' ? `pipeline: failed (${plural(f.failed.length, 'job')})` : f.pipeline === 'none' ? 'pipeline: none found' : `pipeline: ${f.pipeline}`)
    for (const x of f.failed.slice(0, FAILED_MAX)) lines.push(`  ${x.name}: ${x.error}`)
  }
  return { v: 1, at: o.at, ok: true, goodAt: o.at, pr: o.pr, url: o.url, state: f.state, hash, ...(f.x ? { x: { ...f.x, pipe: f.pipeline } } : {}), comments: f.ids.length, unresolved: f.unresolved, failed: failedNames, conflict: f.conflict, lines: lines.slice(0, BLOCK_MAX - 1), ...(news.length ? { news: head } : {}) }
}
// a check that could not read the forge: one line, and the last good fields stay (the next check compares with them)
export const failSnap = (prev: PrSnap | null, o: { at: number; pr: number; url: string }, why: string): PrSnap => {
  const keep = prev?.hash && prev.url === o.url ? { hash: prev.hash, comments: prev.comments, unresolved: prev.unresolved, failed: prev.failed, conflict: prev.conflict, state: prev.state, x: prev.x } : {}
  const line = `check failed: ${scrub(why).slice(0, 140)}`
  return { v: 1, at: o.at, ok: false, why: line, ...(prev?.goodAt && prev.url === o.url ? { goodAt: prev.goodAt } : {}), pr: o.pr, url: o.url, ...keep, lines: [line] }
}

// 1.0.67: the desk's report of these snapshots is made (never before: a job that ends early leaves them untold)
export async function markTold(h: Host, threads: string[]): Promise<void> {
  for (const t of threads) {
    const s = await readSnap(h, t)
    if (s) await atomicWrite(h, await snapFile(h, t), JSON.stringify({ ...s, told: true }) + '\n').catch(() => undefined)
  }
}

// The check of ONE thread's PR. Reads thread.json, refuses a PR of another project (one line), reads the forge, writes pr-check.json. Never throws.
export async function runPrCheck(h: Host, thread: string, deps: { get?: Getter; mine?: () => Promise<boolean | undefined>; card?: boolean } = {}): Promise<{ ok: boolean; snap: PrSnap | null; text: string }> {
  const done = (snap: PrSnap | null, text: string) => ({ ok: !!snap?.ok, snap, text })
  try {
    if (!/^t\d+$/.test(thread)) return done(null, 'pr-check: tN names a thread (t5)')
    const home = await homeDir(h)
    const t = await readJson<{ pr?: PrRec } | null>(h, `${threadsDir(home)}/${thread}/thread.json`, null).catch(() => null)
    const url = prUrlOf(t?.pr)
    const ref = url ? parseForgeUrl(url) : null
    if (!t || !url || !ref || ref.type !== 'pr') return done(null, `${thread} has no PR to check`)
    const now = await h.clock.now()
    const prev0 = await readSnap(h, thread)
    const prev = prev0?.url === url ? prev0 : null // (a snapshot of the thread's EARLIER PR is no base for this one)
    const me = { at: now, pr: ref.n, url }
    // (the card's mark stays on every later snapshot that is not open, a failed read too)
    const write = async (s0: PrSnap): Promise<PrSnap> => {
      const s = s0.state && s0.state !== 'open' && ((deps.card && s0.ok) || prev?.card) ? { ...s0, card: true as const } : s0
      await atomicWrite(h, await snapFile(h, thread), JSON.stringify(s) + '\n').catch(() => undefined)
      return s
    }
    const r = await resolveRef(h, thread, ref).catch((e: unknown) => ({ ok: false as const, text: String((e as Error)?.message ?? e) }))
    if (!r.ok) {
      const s = await write(failSnap(prev, me, `not checked: ${r.text}`))
      return done(s, blockText(s, now))
    }
    const g = deps.get ?? forgeGetter(h)
    const got = ref.host === 'github' ? await readGithub(g, r.ref) : await readAzure(g, r.ref)
    // (who created it: one more read, the same door as an approval's check; unknown when it cannot be read)
    const ref2 = r.ref
    if (!('why' in got) && got.x) got.x.mine = (deps.mine ? await deps.mine() : deps.get ? undefined : await prCreator(h, ref2.host === 'github' ? { forge: 'github', repo: `${ref2.org}/${ref2.repo}`, pr: ref2.n } : { forge: 'azure', org: ref2.org, project: ref2.project, repo: ref2.repo, pr: ref2.n }).then(c => (c.ok ? c.mine : undefined), () => undefined)) ?? prev?.x?.mine // (a read that fails keeps what the last check of THIS PR knew)
    const s = await write('why' in got ? failSnap(prev, me, got.why) : snapOf(got, prev, { ...me, label: prLabelOf(t.pr) || `PR ${ref.n}` }))
    return done(s, blockText(s, await h.clock.now()))
  } catch (e) {
    return done(null, `pr-check failed: ${scrub(String((e as Error)?.message ?? e)).slice(0, 140)}`)
  }
}
