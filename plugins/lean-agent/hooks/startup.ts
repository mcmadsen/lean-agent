// How long the mod's start takes and whether its event loop was ever blocked: ~/.lean-agent/logs/startup.json = { sessions: [{ sid, at, phases: { name: ms },
// maxLoopGapMs, maxLoopGapAt, worktrees, heartbeat }] } for the last 20 sessions. A mod whose process is busy (git, du, a big scan) cannot answer the app's own
// calls (it reconciles the MCP servers when it warms a session): the slow-hook log does not show that, a 1 s tick that comes late does. `scripts/diagnose.mjs`
// reads this file: MOD-BUSY when a phase or a gap passed 5 s. Written at the end of the session start and then at most once a minute (and only when something
// changed); phases under 50 ms are not kept. No prompt text, no file contents.
import { atomicWrite, homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { noteStep } from './slowphase'

export const STARTUP_FILE = (home: string) => `${leanDir(home)}/logs/startup.json`
export const KEEP_SESSIONS = 20
export const WRITE_EVERY_MS = 60_000
export const TICK_MS = 1_000
export const KEEP_PHASE_MS = 50
export const SUSPEND_MS = 5 * 60_000 // a tick this late (5 minutes) is the machine asleep, not the process busy: not counted

type Entry = { sid: string; at: number; phases: Record<string, number>; maxLoopGapMs: number; maxLoopGapAt: number; worktrees: number; heartbeat: number }
const cur = { phases: {} as Record<string, number>, maxGap: 0, maxGapAt: 0, last: 0, dirty: false, wroteAt: 0, startedAt: 0 }

export function resetStartup(now = Date.now()): void {
  cur.phases = {}
  cur.maxGap = 0
  cur.maxGapAt = 0
  cur.last = now
  cur.dirty = false
  cur.wroteAt = 0
  cur.startedAt = now
}
export const startupState = () => ({ phases: { ...cur.phases }, maxLoopGapMs: cur.maxGap, maxLoopGapAt: cur.maxGapAt })

// a phase that took `ms` (the first time only for the events that repeat; a repeat keeps the larger one)
export function phaseDone(name: string, ms: number): void {
  const v = Math.round(ms)
  if (!name.startsWith('hook:') && name !== 'session.start') noteStep(name, Date.now() - v) // the slow log's phase label (slowphase.ts): the named steps of the start

  if (v < KEEP_PHASE_MS && !(name in cur.phases)) return
  if (v > (cur.phases[name] ?? -1)) {
    cur.phases[name] = v
    cur.dirty = true
  }
}

// The 1 s tick: how late it came is how long the process was blocked. Returns the gap it saw (ms past the tick).
export function loopTick(now = Date.now()): number {
  let gap = cur.last ? Math.max(0, now - cur.last - TICK_MS) : 0
  if (gap > SUSPEND_MS) gap = 0 // a sleeping laptop or a paused machine is no busy mod
  cur.last = now
  if (gap > cur.maxGap) {
    cur.maxGap = Math.round(gap)
    cur.maxGapAt = now
    cur.dirty = true
  }
  return gap
}

// Writes the file when asked (force: the end of the session start) or when something changed and a minute has passed since the last write. Never throws.
export async function flushStartup(h: Host, o: { sid: string; worktrees: () => Promise<number>; heartbeat: number; force?: boolean }): Promise<boolean> {
  try {
    if (!o.sid || (!o.force && !cur.dirty)) return false // (nothing changed: no clock read, no host call)
    const now = Number(await h.clock.now()) || Date.now()
    if (!o.force && (!cur.dirty || (cur.wroteAt && now >= cur.wroteAt && now - cur.wroteAt < WRITE_EVERY_MS))) return false
    cur.wroteAt = now
    cur.dirty = false
    const home = await homeDir(h)
    const old = await readJson<{ sessions?: Entry[] }>(h, STARTUP_FILE(home), {})
    const rest = (Array.isArray(old.sessions) ? old.sessions : []).filter(s => s && s.sid !== o.sid)
    const entry: Entry = { sid: o.sid, at: cur.startedAt || now, phases: { ...cur.phases }, maxLoopGapMs: cur.maxGap, maxLoopGapAt: cur.maxGapAt, worktrees: await o.worktrees().catch(() => 0), heartbeat: o.heartbeat }
    await atomicWrite(h, STARTUP_FILE(home), JSON.stringify({ sessions: [...rest, entry].slice(-KEEP_SESSIONS) }) + '\n')
    return true
  } catch {
    return false
  }
}
