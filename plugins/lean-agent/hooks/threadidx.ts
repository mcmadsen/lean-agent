// The live-thread index (1.0.41): which thread folders are worth looking at. Field (1.0.40): a desk with hundreds of thread folders listed ALL of them and read every thread.json from
// a dozen 5-60 s timers (the wake sweep, the finish sweep, delivery, continue, stall, restart ... each did it again): seconds of work per tick, 369 slow ticks in one session. Closed threads
// are the bulk and never need a tick. This file keeps the OPEN and PARKED ones: ~/.lean-agent/threads-live.json { v, built, ids: { t5: 'open', t9: 'parked' } }.
//   - threads.ts save() keeps it current (markThread: one small read and write, only once the index is built);
//   - the full build (a scan of every folder) is a BACKGROUND JOB (jobwork.ts kind `index`), started by a 60 s timer while the index is missing or older than 6 h;
//   - a timer asks liveNames(): the index when it is built; before it is built a desk with at most SMALL (100) folders is scanned as before (cheap), a bigger one answers nothing until
//     the job finished (a few seconds): the ticks skip, they never scan.
import { homeDir, leanDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'

export const SMALL = 100 // folders: a desk with no more is listed directly while the index is not built
export const FALLBACK = 150 // a bigger desk without an index: the newest this many folders
export const REBUILD_MS = 6 * 3_600_000 // the safety net: a full rebuild this often (a thread missed by a write that raced the build comes back)
export const INDEX_FILE = (home: string) => `${leanDir(home)}/threads-live.json`
export const CLOSED_KEEP = 60 // the newest closed threads the pane lists (view.ts CLOSED_MAX is 40) are in the index too: the pane reads those and the live ones, never the thousands before them
export type LiveIndex = { v: 1; built: number; ids: Record<string, 'open' | 'parked'>; closed?: string[]; closedN?: number }
const num = (id: string): number => Number(id.slice(1))
const NAME = /^t\d+$/

export async function readIndex(h: Host, home: string): Promise<LiveIndex | null> {
  const v = await readJson<LiveIndex | null>(h, INDEX_FILE(home), null)
  return v && v.v === 1 && typeof v.built === 'number' && v.built > 0 && v.ids && typeof v.ids === 'object' ? v : null
}

// what the timers walk instead of `fs.list(threads)`: { name }[] of the live threads
export async function liveNames(h: Host, home: string): Promise<{ name: string; kind: string }[]> {
  const idx = await readIndex(h, home)
  if (idx) return Object.keys(idx.ids).filter(n => NAME.test(n)).map(name => ({ name, kind: 'dir' }))
  const ents = await h.fs.list(threadsDir(home)).catch(() => [] as { name: string; kind: string }[])
  if (ents.length <= SMALL) return ents
  // a big desk whose index is not built yet (the first minute after an update, or a job that could not run): the newest folders only, where the live threads are; never nothing, never every folder
  return ents.filter(e => NAME.test(e.name)).sort((a, b) => num(b.name) - num(a.name)).slice(0, FALLBACK)
}

// threads.ts save(): an open or parked thread is in the index, a closed one is not. Nothing before the index is built (the build reads every folder itself).
let markChain: Promise<unknown> = Promise.resolve()
export function markThread(h: Host, home: string, id: string, state: unknown): Promise<void> {
  // one at a time: two saves in flight must not both read the old index and let the last write win
  const run = markChain.then(() => mark(h, home, id, state))
  markChain = run.catch(() => undefined)
  return run
}
async function mark(h: Host, home: string, id: string, state: unknown): Promise<void> {
  try {
    if (!NAME.test(id)) return
    const idx = await readIndex(h, home)
    if (!idx) return
    const live = state === 'open' || state === 'parked' ? (state as 'open' | 'parked') : null
    const closed = state === 'closed'
    const before = JSON.stringify([idx.ids[id] ?? null, (idx.closed ?? []).includes(id)])
    if (closed && idx.ids[id]) idx.closedN = (idx.closedN ?? 0) + 1 // live -> closed
    else if (live && (idx.closed ?? []).includes(id)) idx.closedN = Math.max(0, (idx.closedN ?? 0) - 1) // reopened (a drift past the newest 60 is healed by the rebuild)
    if (live) idx.ids[id] = live
    else delete idx.ids[id]
    const rest = (idx.closed ?? []).filter(x => x !== id)
    idx.closed = (closed ? [...rest, id] : rest).sort((a, b) => num(b) - num(a)).slice(0, CLOSED_KEEP)
    if (JSON.stringify([idx.ids[id] ?? null, idx.closed.includes(id)]) === before) return
    await writeJson(h, INDEX_FILE(home), idx)
  } catch {
    /* the index is a cache: the 6-hour rebuild heals it */
  }
}

// is a build needed (missing, or older than REBUILD_MS)? One small read.
export async function indexDue(h: Host): Promise<boolean> {
  const home = await homeDir(h)
  const idx = await readIndex(h, home)
  const now = Number(await h.clock.now())
  return !idx || now < idx.built || now - idx.built > REBUILD_MS
}

// the full scan (the background job's work; a spec calls it directly): every folder's thread.json, once
export async function buildIndex(h: Host): Promise<{ count: number; folders: number }> {
  const home = await homeDir(h)
  const t0 = Number(await h.clock.now())
  const ents = (await h.fs.list(threadsDir(home)).catch(() => [] as { name: string }[])).filter(e => NAME.test(e.name))
  const ids: LiveIndex['ids'] = {}
  const closed: string[] = []
  for (const e of ents) {
    const t = await readJson<{ state?: unknown } | null>(h, `${threadsDir(home)}/${e.name}/thread.json`, null)
    if (t?.state === 'open' || t?.state === 'parked') ids[e.name] = t.state
    else if (t?.state === 'closed') closed.push(e.name)
  }
  // a thread saved while the scan ran: look again at the live ones of the old index and the newest folders right before the write (the window is milliseconds, not the whole scan)
  const old = await readIndex(h, home)
  const again = new Set<string>([...Object.keys(old?.ids ?? {}), ...ents.map(e => e.name).sort((a, b) => num(b) - num(a)).slice(0, 100)])
  for (const name of again) {
    const t = await readJson<{ state?: unknown } | null>(h, `${threadsDir(home)}/${name}/thread.json`, null)
    delete ids[name]
    const at = closed.indexOf(name)
    if (at >= 0) closed.splice(at, 1)
    if (t?.state === 'open' || t?.state === 'parked') ids[name] = t.state
    else if (t?.state === 'closed') closed.push(name)
  }
  closed.sort((a, b) => num(b) - num(a))
  await writeJson(h, INDEX_FILE(home), { v: 1, built: Math.max(t0, 1), ids, closed: closed.slice(0, CLOSED_KEEP), closedN: closed.length } satisfies LiveIndex) // (a thread created while this scan ran is missed at worst until the 6-hour rebuild)
  return { count: Object.keys(ids).length, folders: ents.length }
}

// the pane's list (view.ts): the live threads, the newest closed ones and any thread named in `extra` (a closed one with an unread message); without an index the same as liveNames
export async function viewNames(h: Host, home: string, extra: Iterable<string> = []): Promise<{ name: string; kind: string }[]> {
  const idx = await readIndex(h, home)
  if (!idx) return liveNames(h, home)
  const names = new Set<string>([...Object.keys(idx.ids), ...(idx.closed ?? []), ...[...extra].filter(x => NAME.test(x))])
  return [...names].map(name => ({ name, kind: 'dir' }))
}

// how many threads are closed (the list's "N closed (list closed)"): the index's count, undefined without an index
export async function closedCount(h: Host, home: string): Promise<number | undefined> {
  const idx = await readIndex(h, home)
  return idx && typeof idx.closedN === 'number' ? idx.closedN : undefined
}
