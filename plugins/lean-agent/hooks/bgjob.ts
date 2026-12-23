// The mod's side of the background jobs (docs/jobs.md, scripts/bgjob-core.mjs, scripts/job.mjs). The rule: the desk's mod does only O(milliseconds) of work per hook, tool
// call and timer. A heavy step (worktree analysis, prune, cleanup, selftest, feedback export) is a detached node process; the mod
//   - STARTS it (askJob: one process spawn that returns at once; it waits only for a job that writes the same state: GROUPS) or answers from a fresh finished one,
//   - READS its progress from a small pointer file and the ends from jobs/ended.json
//   - SHOWS it (`lean_doctor job [id]`).
import { SILENT, recentFailure, running, jobLine, jobListText, jobText, pointerFile, effective, freshJob, lastDone, POINTER_MAX, readJob, readPointer, startJob, ageText, stepText, cancelHint, cancelJob, jobsDir, endedFile, ID_RE } from '../scripts/bgjob-core.mjs'
import type { Job, Pointer } from '../scripts/bgjob-core.mjs'
import { atomicWrite, homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { dropNodePick, pickNode } from './nodepick'
import { failedReport, queueReport } from './prreport'

export const JOB_NAMES: Record<string, string> = { worktrees: 'worktree analysis', prune: 'worktree prune', cleanscan: 'cleanup scan', cleanrun: 'cleanup (your answer)', cleanup: 'cleanup', selftest: 'selftest', export: 'feedback export', check: 'doctor check', fix: 'doctor fix', budget: 'usage summary', prcheck: 'PR check', prlearn: 'learn from PRs', remotes: 'remote sessions list' }
const name = (kind: string): string => JOB_NAMES[kind] ?? kind

export type JobCfg = { maxMinutes: number }
export async function jobsConfig(h: Host, home: string): Promise<JobCfg> {
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const m = cfg?.jobs?.maxMinutes ?? cfg?.['jobs.maxMinutes']
  return { maxMinutes: typeof m === 'number' && Number.isFinite(m) && m >= 1 ? m : 15 }
}

export type Ask = { root: string; version: string; kind: string; args?: Record<string, unknown>; key?: string; reuse?: boolean; eta?: string; backoffMs?: number }

// what a destructive order says when a job already runs (checked BEFORE the typed order is spent: a refused start must not cost the user's order)
export async function busyText(h: Host, kind = 'prune'): Promise<string | null> {
  const cur = await running(h as any, await homeDir(h), Number(await h.clock.now()), kind)
  return cur ? 'job ' + cur.id + ' (' + name(cur.kind) + ') is running: ' + stepText(cur) + '; your order is not used: ask again when it has finished (show job ' + cur.id + '; ' + cancelHint(cur.id) + ')' : null
}
// "started j7 ..." (a job starts and the call returns at once), the fresh result of an earlier job
export async function askJob(h: Host, o: Ask): Promise<{ text: string; id?: string; started?: boolean; fresh?: boolean }> {
  const home = await homeDir(h)
  const now = Number(await h.clock.now())
  if (o.reuse !== false) {
    const hit = await freshJob(h, home, o.kind, now, o.key ?? '')
    if (hit?.result?.text) return { text: `${hit.result.text}\n(from job ${hit.id}, ${ageText(now - (hit.finished ?? now))} ago: an analysis is reused for 5 minutes; nothing was run now)`, id: hit.id, fresh: true }
  }
  if (o.backoffMs) {
    const bad = await recentFailure(h as any, home, o.kind, now, o.backoffMs) // a timer-started job that failed is not started again at the next tick
    if (bad) return { text: 'not started: the last ' + name(o.kind) + ' job (' + bad.id + ') failed less than ' + ageText(o.backoffMs) + ' ago (' + String(bad.error ?? bad.state).slice(0, 100) + '); ask: show job ' + bad.id, id: bad.id }
  }
  const cfg = await jobsConfig(h, home)
  const nd = await pickNode(h) // 1.0.63: an old node is a failed job at once, not a 30 s start grace
  const r = await startJob(h as any, { home, root: o.root, kind: o.kind, key: o.key ?? '', args: o.args ?? {}, version: o.version, maxMinutes: cfg.maxMinutes, ...(nd.ok ? { node: nd.node } : { refuse: nd.text }) })
  if (r.started) return { text: `started ${r.id}: ${name(o.kind)}${o.eta ? `, ${o.eta}` : ''}; it runs outside the desk (low priority) and the desk stays free; ask: show job ${r.id}`, id: r.id, started: true }
  const cur = r.job
  const same = r.same === true
  const prog = `${stepText(cur)} (${ageText(now - (cur?.started ?? now))})`
  if (same) return { text: `${r.id} is already running: ${name(o.kind)} ${prog}; ask: show job ${r.id}`, id: r.id }
  if (cur && (cur.state === 'running' || cur.state === 'starting')) return { text: `${r.why}; ${name(o.kind)} starts after it: ask again in a minute (show job ${r.id}; ${cancelHint(r.id!)})`, id: r.id }
  return { text: `could not start the ${name(o.kind)} job: ${r.why}`, id: r.id }
}

// "about 2 min" from the number of worktrees the last size refresh counted (about 3 s each); undefined when unknown
export async function etaOf(h: Host): Promise<string | undefined> {
  try {
    const s = await readJson<{ worktrees?: number } | null>(h, `${leanDir(await homeDir(h))}/space.json`, null)
    const n = Number(s?.worktrees)
    return n > 0 ? `${n} worktrees, about ${Math.max(1, Math.round((n * 3) / 60))} min` : undefined
  } catch {
    return undefined
  }
}

// lean_doctor job [id] (name "j3 cancel": cancelJob)
export async function jobAction(h: Host, id?: string): Promise<string> {
  const home = await homeDir(h)
  const now = Number(await h.clock.now())
  const [want = '', verb] = String(id ?? '').trim().split(/\s+/)
  if (!want) return jobListText(h as any, home, now)
  if (verb) return /^j\d+$/.test(want) && /^(cancel|stop)$/i.test(verb) ? cancelJob(h as any, home, want, now) : 'job: a job id like j3, or "j3 cancel" to stop it'
  if (!/^j\d+$/.test(want)) return 'job: name is a job id like j3 (no name lists the newest jobs)'
  const j = effective(await readJob(h as any, home, want), now)
  return j ? jobText(j as Job, now) : `no job ${want} (no name lists the newest jobs)`
}

// the newest finished job of a kind, however old (a row of the check says "from j3, 2 h ago")
export async function lastJob(h: Host, kind: string): Promise<Job | undefined> {
  return lastDone(h as any, await homeDir(h), kind)
}

// ---- the timer (every 15 s, instant class)
const seen = { mtime: -1, ptr: null as Pointer | null, emtime: -1, told: undefined as string[] | undefined, health: '' }
export const resetJobTick = (): void => {
  Object.assign(seen, { mtime: -1, ptr: null, emtime: -1, told: undefined, health: '' })
}
export const jobHealth = (): string => seen.health // the pane's Health row: what the last tick saw ('' when no job runs)
const TOLD = (home: string) => `${jobsDir(home)}/told.json`
const FINAL = ['done', 'error', 'interrupted']
const quiet = (e: any): boolean => SILENT.includes(String(e.kind)) || (e.kind === 'check' && e.key === 'pane') // (the live-thread index, the pane's own check: nobody needs to hear of them)

// at most: two stats; a read of at most 4 KB when the pointer or jobs/ended.json changed; for each end not told yet
// The ends: the pointer's when a reader judges it over (no pid, process gone), and ended.json's rows
export async function jobTick(h: Host): Promise<{ notices: string[]; toast?: string; learn?: unknown[] /* a finished Learn from PRs: what startLearn starts */ }> {
  const home = await homeDir(h)
  const now = Number(await h.clock.now())
  const st: any = await h.fs.stat(pointerFile(home)).catch(() => null)
  const mtime = Number(st?.mtimeMs) || 0
  if (st && mtime !== seen.mtime) {
    seen.mtime = mtime
    seen.ptr = (Number(st.size) || 0) <= POINTER_MAX ? await readPointer(h as any, home) : null
  }
  const e: any = st && seen.ptr ? effective(seen.ptr, now) : null
  seen.health = !e || (quiet(e) && e.state === 'done') || (FINAL.includes(e.state) && now - (Number(e.finished) || now) >= 10 * 60_000) ? '' : jobLine(e, now)
  const ends: any[] = []
  const es: any = await h.fs.stat(endedFile(home)).catch(() => null)
  if (es && Number(es.mtimeMs) !== seen.emtime) {
    seen.emtime = Number(es.mtimeMs)
    const rows = (Number(es.size) || 0) <= POINTER_MAX * 2 ? await readJson<any[] | null>(h, endedFile(home), null).catch(() => null) : null
    if (Array.isArray(rows)) ends.push(...rows.filter(r => r && ID_RE.test(String(r.id)) && FINAL.includes(String(r.state))))
  }
  if (e && FINAL.includes(e.state)) ends.push(e)
  if (!ends.length) return { notices: [] }
  if (seen.told === undefined) {
    const t = await readJson<{ id?: string; ids?: string[] } | null>(h, TOLD(home), null).catch(() => null)
    seen.told = Array.isArray(t?.ids) ? t!.ids.map(String) : t?.id ? [t.id] : []
  }
  const fresh = ends.filter((x, i) => !seen.told!.includes(x.id) && ends.findIndex(y => y.id === x.id) === i)
  if (!fresh.length) return { notices: [] }
  seen.told = [...seen.told, ...fresh.map(x => String(x.id))].slice(-40)
  await atomicWrite(h, TOLD(home), JSON.stringify({ id: seen.told[seen.told.length - 1], ids: seen.told, at: now }) + '\n').catch(() => undefined)
  const notices: string[] = []
  let toast: string | undefined
  let learn: unknown[] | undefined
  for (const x of fresh) {
    if (String(x.error ?? '').startsWith('lean-agent jobs need Node')) await dropNodePick(h) // (the next start picks again)
    if ((quiet(x) && x.state === 'done') || now - (Number(x.finished) || now) > 24 * 3_600_000) continue // (finished long ago, while no desk was up to say so: not news)
    const j: any = x.state === 'done' || x.kind === 'prcheck' ? await readJob(h as any, home, x.id) : null
    const own = x.state === 'done' ? j?.result?.notices : null
    toast = jobLine(x, now)
    if (x.kind === 'prlearn' && Array.isArray(j?.result?.data?.plans)) {
      if (now - (Number(x.finished) || now) < 3_600_000) learn = j.result.data.plans
      else if (j.result.data.plans.length) {
        notices.push('Learn from PRs finished over an hour ago with no desk open: no thread was started, press it again')
        continue
      }
    }
    // 1.0.67: a pressed PR check: its report goes to the desk instead of the notice line
    if (x.kind === 'prcheck' && j?.args?.report) {
      const text = x.state === 'done' ? j.result?.report : failedReport(j.args.report, Number(x.finished) || now, String(x.error ?? x.state))
      if (text && (await queueReport(h, { id: `${x.id}.${j.started}`, text: String(text) }).then(() => true, () => false))) continue
    }
    notices.push(...(Array.isArray(own) && own.length ? own.map(String) : [`${toast}; ${x.state === 'done' ? `ask: show job ${x.id}` : 'ask the desk to run it again'}`]))
  }
  return { notices, ...(toast ? { toast } : {}), ...(learn?.length ? { learn } : {}) }
}
