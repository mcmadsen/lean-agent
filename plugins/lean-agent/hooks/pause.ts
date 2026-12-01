// The one way the mod waits inside a tool or a hook: a PROCESS (`sleep`), never `$.clock.sleep`.
// The engine counts a hook's own time against its budget (10 s per dispatch; a `$.clock.sleep` counts, a `$` call in flight such as
// `$.process.run` does not), so a poll loop that sleeps with the clock outruns the budget and the call fails ("the hook outran its
// budget"). A `sleep` process costs the hook nothing. A host without a working `sleep` (or one that refuses it) answers false and the
// caller stops waiting and returns what it has (never an error).
import type { Host } from './state'

export const PAUSE_SLACK_MS = 15_000 // the process timeout sits above the sleep, so a slow spawn is not a failed wait

export async function pause(h: Host, ms: number): Promise<boolean> {
  const secs = Math.max(0.1, Math.round(ms / 100) / 10)
  try {
    const r = await h.process.run(['sleep', String(secs)], { timeoutMs: Math.ceil(secs * 1000) + PAUSE_SLACK_MS })
    return r.exitCode === 0
  } catch {
    return false
  }
}
