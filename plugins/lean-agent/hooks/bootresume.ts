// Auto-resume of threads a machine restart killed (docs/boot-resume.md; config threads.bootResume, bootResumePerHour, bootResumePerDay, bootResumeMax).
// The decision is scripts/bootresume-core.mjs (shared with scripts/resume-failed.mjs, so the dry run prints what the desk does); this file collects the
// facts, keeps the marks and runs the desk's tick. The resume itself is the `boot-resume` action of threads.ts (not in the tool's schema: only this tick
// calls it): inside the thread's lock, full session id, NO flag, from the thread's folder.
// The marks (tries, "the user stopped it", the pending call) live in the mod's own key-value store, NOT in a file a session can edit or delete; a
// copy for the standalone script goes to threads/tN/bootresume.json (read-only information: the mod never reads it back to loosen anything), and a
// resume the script itself did is one line in bootresume-manual.jsonl (counted here as one more try, never as fewer).
import { homeDir, leanDir, readJson, readJsonl, threadsDir, writeJson } from './state'
import { liveNames } from './threadidx'
import { readActivity } from './threadstate'
import { deskState } from './delivery'
import type { DeskRec } from './delivery'
import type { Host } from './state'
import { BOOT_PROMPT, DEFAULTS, DAY_MS, bootAtFromUptime, endedOnItsOwn, lastEventOf, parseUptime, planAll, resumedLine, stoppedByRestart } from '../scripts/bootresume-core.mjs'

export { BOOT_PROMPT }
export const PENDING_MS = 2 * 60_000 // the tick's mark for one call to `boot-resume` is good this long
export type Mark = { tries: number[]; stopped?: { sid: string; at: number }; pending?: { sid: string; at: number }; last?: { at: number; sid: string; ok: boolean; text: string }; queued?: number }
export type Notice = { id: string; text: string }
type Row = { sid: string; id: string; state: string; pid: number; waitingFor: string }
export type BootDeps = {
  agents: () => Promise<Row[] | null>
  resume: (tN: string) => Promise<{ ok: boolean; text: string; data?: unknown }>
  uptime?: () => Promise<number | null> // seconds since boot; default /proc/uptime (a spec fakes it)
}

const KEY = (id: string) => `bootresume.${id}`
const MAX_TRIES_KEPT = 20
const MAX_PER_TICK = 2
export async function readMark(h: Host, id: string): Promise<Mark> {
  const v = (await h.store.get(KEY(id)).catch(() => null)) as Partial<Mark> | null
  const tries = Array.isArray(v?.tries) ? v!.tries.filter(n => Number.isFinite(n)).slice(-MAX_TRIES_KEPT) : []
  return { ...(v && typeof v === 'object' ? v : {}), tries } as Mark
}
export async function writeMark(h: Host, home: string, id: string, m: Mark): Promise<void> {
  await h.store.set(KEY(id), m)
  // the copy the standalone script reads (information only); never an error for the caller
  await writeJson(h, `${threadsDir(home)}/${id}/bootresume.json`, { tries: m.tries, ...(m.stopped ? { stopped: m.stopped } : {}), ...(m.last ? { last: m.last } : {}) }).catch(() => undefined)
}

// the tries a resume done by the script itself (resume-failed.mjs) left: only ever extra tries
async function manualTries(h: Host, home: string, id: string): Promise<number[]> {
  const recs = await readJsonl<{ id?: string; at?: number }>(h, `${leanDir(home)}/bootresume-manual.jsonl`).catch(() => [])
  return recs.filter(r => r && r.id === id && Number.isFinite(r.at)).map(r => r.at as number)
}

export type BootCfg = { on: boolean; perHour: number; perDay: number; cap: number }
export async function bootConfig(h: Host, home: string): Promise<BootCfg> {
  const c = await readJson<{ threads?: Record<string, unknown> } | null>(h, `${leanDir(home)}/config.json`, null)
  const t = c?.threads ?? {}
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : d)
  return { on: t.bootResume !== false, perHour: num(t.bootResumePerHour, DEFAULTS.perHour), perDay: num(t.bootResumePerDay, DEFAULTS.perDay), cap: Math.max(1, num(t.bootResumeMax, DEFAULTS.cap)) }
}

export async function readUptime(h: Host): Promise<number | null> {
  try {
    return parseUptime(await h.fs.read('/proc/uptime'))
  } catch {
    return null
  }
}

// is this thread's pending mark (set by the tick just before the call) still good for this session?
export async function pendingOk(h: Host, id: string, sid: string): Promise<boolean> {
  const m = await readMark(h, id)
  const now = await h.clock.now()
  return !!m.pending && m.pending.sid === sid && now - m.pending.at <= PENDING_MS && now >= m.pending.at
}

let ticking = false
export async function bootTick(h: Host, deps: BootDeps, o: { dry?: boolean } = {}): Promise<Notice[]> {
  if (ticking) return []
  ticking = true
  try {
    return (await bootRun(h, deps, o)).notices
  } finally {
    ticking = false
  }
}

export type BootRow = { id: string; title: string; act: 'resume' | 'skip' | 'queue'; why: string }
export async function bootRun(h: Host, deps: BootDeps, o: { dry?: boolean } = {}): Promise<{ notices: Notice[]; rows: BootRow[] }> {
  const home = await homeDir(h)
  const cfg = await bootConfig(h, home)
  const none = { notices: [] as Notice[], rows: [] as BootRow[] }
  if (!cfg.on) return none
  const rows = await deps.agents()
  if (!rows) return none
  const now = await h.clock.now()
  let ents: { name: string }[] = []
  try {
    ents = await liveNames(h, home)
  } catch {
    return none
  }
  const up = await (deps.uptime ? deps.uptime() : readUptime(h))
  const bootAt = up === null ? null : bootAtFromUptime(up, now)
  const inbox = await readJsonl<DeskRec>(h, `${deskState(home)}/inbox.jsonl`).catch(() => [] as DeskRec[])
  type T = { id: string; title: string; facts: any }
  const cands: T[] = []
  let running = 0
  for (const e of ents.filter(x => /^t\d+$/.test(x.name))) {
    const id = e.name
    const t = await readJson<{ state?: string; sid?: string; finished?: unknown; lastWake?: number; title?: string } | null>(h, `${threadsDir(home)}/${id}/thread.json`, null)
    if (!t || t.state !== 'open' || !t.sid) continue
    const row = rows.find(a => a.sid === t.sid)
    if (row?.state === 'working') running++
    const mark = await readMark(h, id)
    const act = await readActivity(h, home, id)
    const lastEventAt = lastEventOf(act?.at, t.lastWake)
    const marked = !!mark.stopped && mark.stopped.sid === t.sid
    // a shutdown can leave the session `stopped` instead of `failed`: when nobody marked it before the boot, it is a restart victim (stoppedByRestart)
    const victim = stoppedByRestart({ rowState: row?.state, markedStopped: marked, bootAt, lastEventAt, now })
    // the user stopped it (`claude stop`, the app): a mark only a script wrote (this store), lifted by any later sign of life
    if (row?.state === 'stopped' && !marked && !victim && !o.dry) await writeMark(h, home, id, { ...mark, stopped: { sid: t.sid, at: now } })
    if (row?.state !== 'failed' && !victim) {
      if (mark.queued) await writeMark(h, home, id, { ...mark, queued: undefined }) // no longer a candidate (resumed by hand, working, done): the "queued" note goes
      continue
    }
    const mine = inbox.filter(r => r && r.from === id && (r.kind === 'report' || r.kind === 'ask'))
    const waitingSince = Number((await readJson<{ since?: number } | null>(h, `${threadsDir(home)}/${id}/waiting.json`, null))?.since) || 0
    const stoppedMark = mark.stopped && mark.stopped.sid === t.sid ? mark.stopped : null
    cands.push({
      id,
      title: String(t.title ?? ''),
      facts: {
        enabled: cfg.on, state: t.state, finished: !!t.finished, sid: t.sid, row: { state: 'failed', pid: row!.pid, waitingFor: row!.waitingFor }, bootAt, lastEventAt, now,
        own: endedOnItsOwn(mine[mine.length - 1], t.lastWake), waiting: waitingSince > (Number(t.lastWake) || 0),
        stopped: !!stoppedMark && stoppedMark.at >= (lastEventAt ?? 0),
        tries: [...mark.tries, ...(await manualTries(h, home, id))], perHour: cfg.perHour, perDay: cfg.perDay,
      },
    })
  }
  const plan = planAll(cands, running, cfg.cap)
  const out: BootRow[] = plan.map(p => ({ ...p, title: cands.find(c => c.id === p.id)!.title }))
  if (o.dry) return { notices: [], rows: out }
  const done: BootRow[] = []
  let started = 0 // each resume can take a while (the CLI, a stop): a few per tick, the rest at the next one
  const notices: Notice[] = []
  for (const p of out) {
    const c = cands.find(x => x.id === p.id)!
    const mark = await readMark(h, p.id)
    if (p.act === 'queue') {
      if (!mark.queued) {
        await writeMark(h, home, p.id, { ...mark, queued: now })
        notices.push({ id: p.id, text: `${p.id}: killed by a machine restart, auto-resume queued (${p.why})` })
      }
      continue
    }
    if (p.act !== 'resume' || started >= MAX_PER_TICK) continue
    started++
    // mark first (a crash loop cannot spin: the try counts whatever happens next), then resume
    const tries = [...mark.tries, now].filter(n => n > now - DAY_MS)
    const { queued: _q, ...kept } = mark
    await writeMark(h, home, p.id, { ...kept, tries, pending: { sid: c.facts.sid, at: now } })
    const r = await deps.resume(p.id)
    const after = await readMark(h, p.id)
    const ok = r.ok && (r.data as { resumed?: boolean } | undefined)?.resumed === true
    const declined = r.ok && !ok // a clean "not resumed" (it works again, finished): no try is spent
    if (declined) after.tries = after.tries.filter(n => n !== now)
    const { pending: _p, ...rest } = after
    await writeMark(h, home, p.id, { ...rest, last: { at: now, sid: c.facts.sid, ok, text: r.text.slice(0, 200) } })
    if (ok) done.push(p)
    else if (!declined) notices.push({ id: p.id, text: `${p.id}: auto-resume after the machine restart did not start (${tries.length} try/tries in 24 h, limits ${cfg.perHour}/h and ${cfg.perDay}/day): ${r.text.slice(0, 160)}` })
  }
  if (done.length) notices.unshift({ id: 'boot', text: resumedLine(done) })
  return { notices, rows: out }
}

// the typed note a thread's `lean_thread list` line carries: "resumed after a machine restart 12:03" for a day, or "auto-resume queued"
export async function bootNote(h: Host, id: string, now: number): Promise<string> {
  const m = await readMark(h, id)
  if (m.last?.ok && now - m.last.at < DAY_MS) {
    const d = new Date(m.last.at)
    return `resumed after a machine restart ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}Z`
  }
  return m.queued && now - m.queued < DAY_MS ? 'auto-resume queued (running-thread cap)' : ''
}
