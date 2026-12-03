// The host of ONE pane view build (1.0.48, docs/timers.md "The render path"): what the render reads, it reads at most once per build, and every step is counted.
//   - a file read / stat / exists / list of the same path inside one build is answered from memory (config.json was read 47 times, memory/items.json 18 times, a thread.json 2 to 3 times)
//   - the host is marked `renderOnly`: ledger.ts syncRollup then answers from the rollup snapshot and never runs `tail -c +N` (a job / the 15 s tick folds the ledger)
//   - each named step of the build keeps its count of real file operations and its time (cheap counters, no extra file work): the slow log's phase label says which step was slow
// A write drops the memo of its path (and of a listing of its folder); a process is passed through untouched (the render starts none: the spec asserts it).
import type { Host } from './state'

export type StepTally = { step: string; ops: number; ms: number }
export type RenderTally = { ops: number; hits: number; steps: StepTally[] }

type Slot = { ok: true; v: unknown } | { ok: false; e: unknown }
const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))

// The SLOW files of a live thread card (its context size, the context stop, a checkpoint, its worker grants, its history, its notes): the 5 s timer's refresh keeps what it read for SLOW_TTL,
// so a refresh reads the five fast ones (thread.json, inbox, consumed, waiting, activity) and not eleven per live thread. Only a refresh the timer asked for reads from it (`reuse`); a mount, a press
// and a resize read the files again and renew it. A file such a card shows can be up to SLOW_TTL old on a timer refresh: the numbers in docs/timers.md.
export const SLOW_TTL = 30_000
const LIVE = /\/agents-live\.json$/ // a file a detached process writes while the build runs (the snapshot refresh): never memoised, the build reads it again after asking for the refresh
const SLOW = /\/threads\/t\d+\/(?:context|contextstop|checkpoint|grants)\.json$|\/threads\/t\d+\/(?:history\.jsonl|notes\.md)$/
const slowMemo = new Map<string, { at: number; slot: Slot }>()
export const resetRenderMemo = (): void => slowMemo.clear()

export function renderHost(h: Host, tally: RenderTally, snapshot: boolean, reuse = false, alive: () => boolean = () => true): Host {
  const memo = new Map<string, Promise<Slot>>()
  const once = (key: string, f: () => Promise<unknown>): Promise<unknown> => {
    let p = memo.get(key)
    if (p) tally.hits++
    else {
      const path = key.startsWith('r ') && snapshot ? key.slice(2) : ''
      const kept = path && SLOW.test(path) ? slowMemo.get(path) : undefined
      if (reuse && kept && Date.now() - kept.at < SLOW_TTL && Date.now() >= kept.at) {
        tally.hits++
        p = Promise.resolve(kept.slot)
      } else {
        tally.ops++
        p = f().then(
          (v): Slot => ({ ok: true, v }),
          (e): Slot => ({ ok: false, e }),
        )
        if (path && SLOW.test(path)) {
          const at = Date.now()
          void p.then(slot => {
            if (!alive()) return // (a build older than the last press or fresh build keeps nothing: view.ts viewGen)
            if (slowMemo.size > 600) slowMemo.clear() // (bounded: the live threads' files)
            slowMemo.set(path, { at, slot })
          }) // (a missing file is kept too: most cards have no checkpoint or context stop; one that appears shows within SLOW_TTL, a press shows it at once)
        }
      }
      memo.set(key, p)
    }
    return p.then(s => (s.ok ? s.v : Promise.reject(s.e)))
  }
  const drop = (p: string) => {
    for (const k of [`r ${p}`, `s ${p}`, `s ${p} resolve`, `e ${p}`, `l ${dirOf(p)}`]) memo.delete(k)
    slowMemo.delete(p) // (a write to a SLOW file: grants.json, notes.md, checkpoint.json: the next build reuses nothing stale)
  }
  return {
    ...h,
    ...(snapshot ? { renderOnly: true } : {}),
    fs: {
      read: (p: string) => (LIVE.test(p) ? (tally.ops++, h.fs.read(p)) : once(`r ${p}`, () => h.fs.read(p))),
      exists: (p: string) => once(`e ${p}`, () => h.fs.exists(p)) as Promise<boolean>,
      stat: (p: string, o?: { resolve?: boolean }) => (LIVE.test(p) ? (tally.ops++, h.fs.stat(p, o)) : once(`s ${p}${o?.resolve ? ' resolve' : ''}`, () => h.fs.stat(p, o))) as any,
      list: (p?: string) => once(`l ${p ?? ''}`, () => h.fs.list(p)) as any,
      write: (p: string, t: string) => (drop(p), tally.ops++, h.fs.write(p, t)),
    },
  }
}

// one named step of the build: its real file operations and its time are added to the tally (a step that runs twice is added up)
export async function tallied<T>(tally: RenderTally, step: string, f: () => Promise<T>): Promise<T> {
  const ops0 = tally.ops
  const t0 = Date.now()
  try {
    return await f()
  } finally {
    const ms = Date.now() - t0
    const ops = tally.ops - ops0
    const s = tally.steps.find(x => x.step === step)
    if (s) {
      s.ops += ops
      s.ms += ms
    } else tally.steps.push({ step, ops, ms })
  }
}

// "view 520 file ops, 1.1 s (threads 480 ops 0.9 s)": the whole build named, then its dearest step (by time, then by operations)
export function tallyLabel(name: string, tally: RenderTally, ms: number): string {
  const top = [...tally.steps].sort((a, b) => b.ms - a.ms || b.ops - a.ops)[0]
  const s = (n: number) => `${Math.round(n / 100) / 10} s`
  return `${name}: ${tally.ops} file ops, ${s(ms)}${top && top.ops + top.ms > 0 ? ` (${top.step}: ${top.ops} ops, ${s(top.ms)})` : ''}`
}
