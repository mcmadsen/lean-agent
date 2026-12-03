// desk-handlers-fast (1.0.43, docs/timers.md): the budgets of the desk's handlers, and the cheap "phase" label the slow log carries.
// The budgets are the ONE set of numbers: the specs (desknever.test.ts, deskfast.test.ts), the slow record (boundary.tsx: `budget`) and the docs table use them.
//   session.start   300 ms   everything heavy is a job or runs after the hook returned
//   ui.render        50 ms   the pane reads memory and small snapshot files, never a process, never a listing of the thread folders
//   timer tick      100 ms   anything heavier is a job (bgjob.ts)
//   desk tool call  500 ms   of the mod's own work (a tool that waits for a child process the user asked for is a "waiting tool": see WAITING_TOOLS)
export const BUDGET = { sessionStartMs: 300, renderMs: 50, timerMs: 100, toolMs: 500 } as const
// the specs run in CI on a loaded machine: they fail above this many times the budget in wall time (the count of file operations and processes is the exact assertion)
export const SPEC_FACTOR = 10

export const budgetOf = (event: string, tool = ''): number => (event === 'session.start' ? BUDGET.sessionStartMs : event === 'ui.render' ? BUDGET.renderMs : tool ? BUDGET.toolMs : /^timer /.test(event) ? BUDGET.timerMs : 0)

// A tool of lean-agent that WAITS for what the user or a thread asked for, with the desk's event loop free (a child process runs, the mod awaits it): `lean_run` waits for a test
// run or a CI check (4.8 s to 37 s in the field log). Its time is the work's, not a slow handler: it is neither recorded as slow nor counted for MOD-SLOW.
export const WAITING_TOOLS: readonly string[] = ['lean_run']

// ---- the phase label: what the slowest step of a slow handler was ------------------------------------------------------------------------------------------
// Every process the mod runs and every named step of the session start leaves one entry (label, start, end) in a small ring, and every file operation counts one. A handler that
// turns out slow asks "which entry overlaps me the longest, and how many file operations ran meanwhile": one timestamp per call, nothing read, nothing written.
type Entry = { label: string; start: number; end: number }
const RING = 64
const ring: Entry[] = []
let ops = 0
export const fsCount = (): number => ops
export const countFs = (): void => {
  ops++
}
export function noteStep(label: string, start: number, end = Date.now()): void {
  if (end - start < 20) return // a step under 20 ms is never the answer
  ring.push({ label: label.slice(0, 40), start, end })
  if (ring.length > RING) ring.shift()
}
// the promise of a process or a step, timed; the answer is passed on untouched
export function tracked<T>(label: string, p: Promise<T>): Promise<T> {
  const start = Date.now()
  const done = () => noteStep(label, start)
  p.then(done, done)
  return p
}
// the file operations of each named step of the start (register.tsx soft): what the spec prints and the budget spec bounds
const stepOps = new Map<string, number>()
export const noteOps = (label: string, n: number): void => {
  if (n > 0) stepOps.set(label, Math.max(stepOps.get(label) ?? 0, n))
}
export const opsByStep = (): [string, number][] => [...stepOps].sort((a, b) => b[1] - a[1])
export const resetPhases = (): void => {
  ring.length = 0
  renders.length = 0
  ops = 0
  stepOps.clear()
}
// 1.0.48: the pane's own build of the view leaves ONE label for the whole call, with its counters ("render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s)"): the file operations and the
// time of every named step were counted by renderhost.ts as the step ran (a counter and a timestamp, no file work), so a slow ui.render says WHICH step was slow, not only "N file ops".
const renders: { label: string; start: number; end: number }[] = []
export function noteRender(label: string, start: number, end = Date.now()): void {
  renders.push({ label: label.slice(0, 110), start, end })
  if (renders.length > 8) renders.shift()
}
const renderLabel = (from: number, to: number): string => {
  for (let i = renders.length - 1; i >= 0; i--) if (renders[i]!.end >= from && renders[i]!.start <= to) return renders[i]!.label
  return ''
}
// "process claude agents 2.1 s, 2000 file ops": the longest entry that overlaps [from, to], and the file operations since `fs0`; '' when nothing stands out
export function phaseOf(from: number, to: number, fs0: number, fs1 = ops, event = ''): string {
  if (event === 'ui.render') {
    const r = renderLabel(from, to)
    const n = fs1 - fs0
    // the view's own label covers the build; what ran outside it (the cards, a process, another handler's file work meanwhile) is named: "render rest: 12 file ops"
    const rest = r ? Math.max(0, n - Number(/: (\d+) file ops/.exec(r)?.[1] ?? 0)) : n
    const own = phaseOf(from, to, fs0, fs1)
    return [r || (n >= 100 ? `render view: ${n} file ops` : ''), rest >= 20 && r ? `rest: ${rest} file ops` : '', /^process /.test(own) ? own.replace(/, \d+ file ops$/, '') : ''].filter(Boolean).join(', ').slice(0, 140)
  }
  let best: Entry | null = null
  let bestMs = 0
  for (const e of ring) {
    const ov = Math.min(e.end, to) - Math.max(e.start, from)
    if (ov > bestMs) [best, bestMs] = [e, ov]
  }
  const n = fs1 - fs0
  const parts: string[] = []
  if (best && bestMs >= 50) parts.push(`${best.label} ${Math.round(bestMs / 100) / 10} s`)
  if (n >= 100) parts.push(`${n} file ops`)
  return parts.join(', ').slice(0, 80)
}
