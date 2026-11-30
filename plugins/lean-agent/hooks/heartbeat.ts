// The mod's heartbeat: ~/.lean-agent/heartbeat/<sessionId>.json = { ts, role (desk | thread), cwd, version, lastEvent, errors, lastError, slow, ... }.
// Written at session start and then at most once per 30 s per session, from the hooks the mod runs anyway (prompt.submit, tool.call, turn.complete)
// and a 60 s clock tick; one small atomic write; files older than 2 days are removed at session start. It is the only way to see the mod's ABSENCE: when the
// engine does not run the hooks module (its flag check says no, an expired login) nothing is written, and `scripts/diagnose.mjs` reads the file's age.
// It holds no prompt text and no file contents.
import { atomicWrite, homeDir, leanDir } from './state'
import type { Host } from './state'
import { sess } from './modlog'

export const HEARTBEAT_DIR = (home: string) => `${leanDir(home)}/heartbeat`
export const BEAT_EVERY_MS = 30_000
export const BEAT_TICK_MS = 60_000
export const KEEP_MS = 2 * 86_400_000
const SID = /^[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/ // what diagnose.mjs accepts as a session id: nothing else becomes a file name

export type Beat = { ts: number; role: 'desk' | 'thread'; cwd: string; version: string; lastEvent: string; errors: number; lastError: string; slow: { n: number; maxMs: number; last: string }; sid: string }

let lastAt = 0
let lastSid = ''
export const lastBeatAt = (): number => lastAt
export const resetHeartbeat = (): void => {
  lastAt = 0
  lastSid = ''
}

// Writes the heartbeat unless one was written in the last 30 s (force: the session start). Never throws; returns whether it wrote.
export async function beat(h: Host, o: { sid: string; role: string; cwd: string; version: string; event: string; force?: boolean }): Promise<boolean> {
  try {
    if ((o.role !== 'desk' && o.role !== 'thread') || !SID.test(o.sid)) return false
    const now = Number(await h.clock.now()) || Date.now()
    if (!o.force && o.sid === lastSid && now >= lastAt && now - lastAt < BEAT_EVERY_MS) return false
    lastAt = now
    lastSid = o.sid
    const home = await homeDir(h)
    const rec: Beat = {
      ts: now,
      sid: o.sid,
      role: o.role,
      cwd: o.cwd,
      version: o.version,
      lastEvent: o.event,
      errors: sess.errors,
      lastError: sess.lastError,
      slow: { n: sess.slow, maxMs: Math.round(sess.slowestMs), last: sess.lastSlow },
    }
    await atomicWrite(h, `${HEARTBEAT_DIR(home)}/${o.sid}.json`, JSON.stringify(rec) + '\n')
    return true
  } catch {
    return false
  }
}

// at session start: heartbeat files whose ts (else nothing) is older than 2 days go; at most 200 are looked at
export async function pruneHeartbeats(h: Host): Promise<number> {
  try {
    const dir = HEARTBEAT_DIR(await homeDir(h))
    const now = Number(await h.clock.now()) || Date.now()
    const drop: string[] = []
    for (const f of (await h.fs.list(dir)).filter(f => f.kind === 'file' && /\.json$/.test(f.name)).slice(0, 200)) {
      const t = await h.fs.read(`${dir}/${f.name}`).catch(() => '')
      let ts = 0
      try {
        ts = Number(JSON.parse(String(t))?.ts) || 0
      } catch {
        /* a file that is not ours is left */
      }
      if (ts > 0 && now - ts > KEEP_MS) drop.push(`${dir}/${f.name}`)
    }
    if (drop.length) await h.process.run(['rm', '-f', ...drop], { timeoutMs: 5_000 })
    return drop.length
  } catch {
    return 0
  }
}
