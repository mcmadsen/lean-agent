// Bounds for work that runs git, du or the network: every such command has a short timeout, an analysis looks at a capped number of
// worktrees per call, and what it found is kept for 5 minutes (by what it was computed from). The heavy analysis (the doctor's worktree
// rows) runs only from an explicit step (lean_doctor check / worktrees / fix, /lean-agent-setup, the feedback export), NEVER from the pane's
// refresh or a timer: those only PEEK at a fresh cached answer (a 1.0.37 pane re-ran the whole analysis every 30 s and a timed-out run kept going).
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'

export const GIT_MS = 5_000 // one git command of an analysis
export const DU_MS = 5_000 // one `du` of a worktree's size
export const ANALYSE_CAP = 40 // worktrees (and registry entries) looked at per call; the rest is counted, not analysed
export const CACHE_MS = 5 * 60_000
export const SIZE_CUT = 'too big to measure (cut at 5 s)' // du did not answer within DU_MS: a size is informational, never needed for a verdict
const MAX_ENTRIES = 100

type Entry = { sig: string; at: number; value: unknown }
const cache = new Map<string, Entry>()
export const clearHeavyCache = (): void => cache.clear()

function put(key: string, e: Entry): void {
  cache.delete(key)
  cache.set(key, e)
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
}

// the cached answer when it is younger than CACHE_MS and was computed from the same `sig`; else undefined
export async function fromCache<T>(h: Host, key: string, sig: string): Promise<T | undefined> {
  const e = cache.get(key)
  if (!e || e.sig !== sig) return undefined
  const now = await h.clock.now()
  return now >= e.at && now - e.at < CACHE_MS ? (e.value as T) : undefined
}

// for the pane and timers: whatever is cached under `key` and still fresh, whatever it was computed from; never computes
export async function peekCache<T>(h: Host, key: string): Promise<T | undefined> {
  const e = cache.get(key)
  if (!e) return undefined
  const now = await h.clock.now()
  return now >= e.at && now - e.at < CACHE_MS ? (e.value as T) : undefined
}

export async function toCache(h: Host, key: string, sig: string, value: unknown): Promise<void> {
  put(key, { sig, at: await h.clock.now(), value })
}

// The overall deadline of a step that still runs inside a tool call (config heavy.deadlineSeconds, default 20): an absolute Date.now(). The loops that ask git about many entries stop
// asking after it and report what is left ("partial: N of M"); the heavy analyses themselves are background jobs (bgjob.ts) and never run in the desk.
export const DEADLINE_SECONDS = 20
export async function deadlineAt(h: Host): Promise<number> {
  const cfg = await readJson<any>(h, `${leanDir(await homeDir(h))}/config.json`, {})
  const v = cfg?.heavy?.deadlineSeconds ?? cfg?.['heavy.deadlineSeconds']
  return Date.now() + (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? v : DEADLINE_SECONDS) * 1000
}
