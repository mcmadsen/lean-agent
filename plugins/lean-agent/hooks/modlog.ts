// The mod's own error log: ~/.lean-agent/logs/mod-errors.jsonl. An exception in a hook, a render or a timer (boundary.tsx catches it) and a hook that
// ran long are recorded here: { ts, kind: 'error' | 'slow', sid, event, message, stack (first 5 lines), ms, version }. No file contents, no prompt text: the
// message and the stack lines of the code. The file is capped (200 KB: the newest half is kept), at most 20 records a minute are written (the rest is
// counted and named in the next record as `dropped`). The counters of the running session feed the heartbeat (heartbeat.ts), which is what
// `scripts/diagnose.mjs` reads to say MOD-CRASHED / MOD-SLOW.
import { atomicWrite, appendJsonl, homeDir, leanDir } from './state'
import type { Host } from './state'

export const MOD_ERRORS = (home: string) => `${leanDir(home)}/logs/mod-errors.jsonl`
export const LOG_CAP = 200 * 1024
export const PER_MINUTE = 20
export const SLOW_MS = 2_000 // a hook over this is recorded
export const VERY_SLOW_MS = 10_000 // over this the desk is told once per session

// `what`: a short human name of what ran (at most 60 chars): 'lean_doctor worktrees' for a tool call (the action word only), 'timer 10s #10 = stall watch' for a timer, the event for a hook
export type ModRecord = { ts: number; kind: 'error' | 'slow'; sid: string; event: string; what?: string; message?: string; stack?: string[]; ms?: number; tool?: string; version: string; dropped?: number; phase?: string; budget?: number }

export const WHAT_NAMES = 20 // the session keeps the slow time of this many names
export type SlowStat = { n: number; totalMs: number; maxMs: number; lastAt: number }
// the counters of this session (reset at session start); byWhat: slow time per `what`
export const sess = { errors: 0, lastError: '', lastErrorAt: 0, slow: 0, slowestMs: 0, lastSlow: '', lastSlowAt: 0, veryTold: false, byWhat: new Map<string, SlowStat>() }
export function resetModLog(): void {
  Object.assign(sess, { errors: 0, lastError: '', lastErrorAt: 0, slow: 0, slowestMs: 0, lastSlow: '', lastSlowAt: 0, veryTold: false })
  sess.byWhat.clear()
  win.start = 0
  win.n = 0
  win.dropped = 0
}

const win = { start: 0, n: 0, dropped: 0 } // the one-minute window of the rate limit

// one line, no newlines, the home folder as ~ (the user's name stays out of the log)
export const oneLine = (s: unknown, home: string, n = 200): string => {
  let t = String(s ?? '').replace(/\s+/g, ' ').trim()
  if (home) t = t.split(home).join('~')
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
export const stackOf = (err: unknown, home: string): string[] => {
  const st = String((err as { stack?: unknown })?.stack ?? '')
  return st
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('at '))
    .slice(0, 5)
    .map(l => oneLine(l, home, 160))
}

// keep the newest half of the lines (whole lines only)
export function newestHalf(text: string, cap = LOG_CAP): string {
  const lines = text.split('\n').filter(l => l.trim())
  let size = 0
  const keep: string[] = []
  for (let i = lines.length - 1; i >= 0; i--) {
    size += lines[i]!.length + 1
    if (size > cap / 2) break
    keep.unshift(lines[i]!)
  }
  return keep.join('\n') + (keep.length ? '\n' : '')
}

async function writeRecord(h: Host, rec: ModRecord): Promise<void> {
  const home = await homeDir(h)
  const file = MOD_ERRORS(home)
  const size = await h.fs.stat(file).then(s => Number((s as { size?: number }).size) || 0, () => 0)
  if (size + 600 > LOG_CAP) {
    const text = String(await h.fs.read(file).catch(() => ''))
    await atomicWrite(h, file, newestHalf(text) + JSON.stringify(rec) + '\n')
  } else await appendJsonl(h, file, rec)
}

// Counts the event for the session, writes the record unless the minute's 20 are used. Never throws.
export async function recordMod(h: Host, r: { kind: 'error' | 'slow'; sid: string; event: string; what?: string; message?: string; err?: unknown; ms?: number; tool?: string; version: string; countSlow?: boolean; phase?: string; budget?: number }): Promise<void> {
  try {
    const what0 = r.what ? oneLine(r.what, '', 60) : ''
    const now0 = Date.now()
    // counted at once (the heartbeat reads these), before any wait for the disk
    if (r.kind === 'error') sess.errors++
    else if (r.countSlow !== false) {
      sess.slow++
      sess.slowestMs = Math.max(sess.slowestMs, r.ms ?? 0)
      const key = what0 || oneLine(r.event, '', 60)
      let st = sess.byWhat.get(key)
      if (!st && sess.byWhat.size >= WHAT_NAMES) {
        let low = ''
        let lowMs = Infinity
        for (const [k, v] of sess.byWhat) if (v.totalMs < lowMs) [low, lowMs] = [k, v.totalMs]
        sess.byWhat.delete(low) // the smallest name makes room
      }
      if (!st) sess.byWhat.set(key, (st = { n: 0, totalMs: 0, maxMs: 0, lastAt: 0 }))
      st.n++
      st.totalMs += r.ms ?? 0
      st.maxMs = Math.max(st.maxMs, r.ms ?? 0)
      st.lastAt = now0
    }
    const home = await homeDir(h).catch(() => '')
    const what = what0 ? oneLine(what0, home, 60) : ''
    const now = Number(await h.clock.now()) || Date.now()
    const message = oneLine(r.message ?? (r.err as { message?: unknown })?.message ?? r.err, home)
    if (r.kind === 'error') {
      sess.lastError = `${r.event}: ${message}`
      sess.lastErrorAt = now
    } else if (r.countSlow !== false) {
      sess.lastSlow = `${r.event} ${Math.round((r.ms ?? 0) / 100) / 10} s`
      sess.lastSlowAt = now
    }
    let carried = 0
    if (now - win.start >= 60_000 || now < win.start) {
      carried = win.dropped // what the last minute could not write goes into the first record of this one
      win.start = now
      win.n = 0
      win.dropped = 0
    }
    if (win.n >= PER_MINUTE) {
      win.dropped++
      return
    }
    win.n++
    const rec: ModRecord = { ts: now, kind: r.kind, sid: r.sid, event: r.event, ...(what ? { what } : {}), ...(message ? { message } : {}), ...(r.kind === 'error' ? { stack: stackOf(r.err, home) } : {}), ...(r.ms !== undefined ? { ms: Math.round(r.ms) } : {}), ...(r.tool ? { tool: r.tool } : {}), ...(r.phase ? { phase: oneLine(r.phase, home, 80) } : {}), ...(r.budget ? { budget: r.budget } : {}), version: r.version }
    if (carried) rec.dropped = carried
    await writeRecord(h, rec)
  } catch {
    /* a log that cannot be written changes nothing */
  }
}
