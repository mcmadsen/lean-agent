// The work of a session start that is O(worktrees) or O(files), run AFTER the start hook answered (1.0.43, desk-handlers-fast: the start's budget is 300 ms and one engine call is about 3 ms).
// 1.0.42 did it inside the hook: the thread's rules sync (284 directory listings in a desk with 44 worktrees), the heartbeat prune (up to 200 file reads), the pane's first toast pass (a cold
// view of 75 threads: 216 file reads). The hook only QUEUES it; the queue is drained by the first event after the hook (the 1 s loop tick, the first prompt) and never inside the hook.
import { phaseDone } from './startup'
import { fsCount, noteOps } from './slowphase'

const queue: { label: string; fn: () => Promise<unknown> }[] = []
let tail: Promise<void> = Promise.resolve()

export function afterStart(label: string, fn: () => Promise<unknown>): void {
  queue.push({ label, fn })
}
// starts what is queued (once each) and returns the promise of everything started so far; never rejects
export function runStartTail(): Promise<void> {
  if (queue.length) {
    const jobs = queue.splice(0)
    tail = tail.then(async () => {
      for (const j of jobs) {
        const t0 = Date.now()
        const fs0 = fsCount()
        await j.fn().catch(() => undefined)
        phaseDone(`tail:${j.label}`, Date.now() - t0)
        noteOps(`tail:${j.label}`, fsCount() - fs0)
      }
    })
  }
  return tail
}
export const queuedStart = (): number => queue.length
