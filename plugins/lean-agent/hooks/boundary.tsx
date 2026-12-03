// The error boundary and the hook timer of the mod. The engine's static check wants every hook to be a function literal (`on("<event>", hook)`, and `next`
// never rebound), so `on` itself cannot be wrapped. Every site in register.tsx / pane.tsx is instead
//   on('x', async ($, e, next) => hooked('x', $, e, async () => { ...body... })).catch(($, e, next) => caught('x', $, e, next))
// and `runHooked` / `runCaught` here are the ONE place the boundary lives (register.tsx hands them the session's env).
//   runHooked  awaits the body as before (same order, same arguments, no wait of its own) and times it. A throw is recorded (logs/mod-errors.jsonl: event,
//              message, the first 5 stack lines) and handed on to the engine, whose own `.catch` mechanism (replay-safe `next`) then runs runCaught.
//   runCaught  answers for the failed hook, never throws: the hooks beneath (`next(e)`; what the body's own `next` call settled to when it had called it), a
//              lean_* tool its own error text, a command a text, a render a small "pane error" card; a guard that must fail CLOSED passes `onFail`. It also
//              records what only the engine saw: a hook that outran its budget, a hooks worker that ended.
// A handler over 2 s of its own is recorded as slow, over 10 s the desk is told once per session. Events that wait for what comes beneath (a tool call, a
// compaction) are not timed: their time is the tool's.
// `timed(name, fn)` is the same timer for a `$.clock.every` tick.
import { VERY_SLOW_MS, SLOW_MS, recordMod, sess } from './modlog'
import { hostOf } from './host'
import { WAITING_TOOLS, budgetOf, fsCount, phaseOf } from './slowphase'

export type BoundaryEnv = {
  sid: () => string
  version: string
  veryslow: (what: { event: string; ms: number }) => void // told once per session by this module
  seen?: (event: string) => void // every handler that starts: the heartbeat's last event
  now?: () => number // the clock of the durations (default Date.now; a spec moves its own)
  timed?: (event: string, ms: number) => void // told how long every hook that does not wait for what is beneath took (startup.ts keeps the slowest of each)
}

// The log is written WITHOUT making the hook wait for the disk (a hook answers within the engine's budget; a `.catch` handler within a short grace): the
// writes run on, and settleLog() (the specs) waits for them.
const pendingLog = new Set<Promise<unknown>>()
function later(p: Promise<unknown>): void {
  const q: Promise<unknown> = p.catch(() => undefined).finally(() => pendingLog.delete(q))
  pendingLog.add(q)
}
export async function settleLog(): Promise<void> {
  while (pendingLog.size) await Promise.all([...pendingLog])
}

const ownTool = (e: any) => typeof e?.tool === 'string' && e.tool.startsWith('mcp__lean-agent__')
const DESK_TOOLS = ['lean_doctor', 'lean_thread', 'lean_config', 'lean_memory']
const WAITS = /^(tool\.call|session\.compact|command\.run)/ // their handler waits for what is beneath: not timed (a lean_* tool is logged, never counted)

// what ran, short: 'lean_doctor worktrees' for a lean_* tool (the action word only, never other arguments), the given name for a timer, else the event
function whatOf(event: string, tool: string, e: any, name?: string): string {
  if (name) return name.slice(0, 60)
  if (tool) {
    const inp = e?.input ?? e?.toolInput ?? e?.tool_input ?? e?.args ?? e?.arguments
    const a = e?.action ?? (inp && typeof inp === 'object' ? (inp as any).action : undefined) // (a tool event carries its input fields at the top)
    const word = typeof a === 'string' ? (a.trim().match(/^[\w-]{1,30}/)?.[0] ?? '') : ''
    return word ? `${tool} ${word}`.slice(0, 60) : tool.slice(0, 60)
  }
  return event.slice(0, 60)
}

// where a handler began (wall clock, for the phase label) and how many file operations had run by then
type Mark = { w0: number; fs0: number; w1?: number; fs1?: number }
const markNow = (): Mark => ({ w0: Date.now(), fs0: fsCount() })
const markEnd = (m: Mark): Mark => ((m.w1 = Date.now()), (m.fs1 = fsCount()), m)

async function noteSlow(env: BoundaryEnv, $: any, event: string, ms: number, e: any, name?: string, mark?: Mark): Promise<void> {
  if (ms < SLOW_MS) return
  const own = ownTool(e)
  if (WAITS.test(event) && !own) return
  const tool = own ? String(e.tool).replace('mcp__lean-agent__', '') : ''
  if (WAITING_TOOLS.includes(tool)) return // a waiting tool (lean_run: a test run, a CI check): the desk's loop is free while it waits, its time is the work's: not a slow record
  const what = whatOf(event, tool, e, name)
  const phase = mark ? phaseOf(mark.w0, mark.w1 ?? Date.now(), mark.fs0, mark.fs1, event) : ''
  const budget = budgetOf(event, tool)
  // a lean_* tool that runs a long job (a test run, a review, the doctor) is the tool's business, not a stuck hook: logged, not counted for MOD-SLOW
  await recordMod(hostOf($), { kind: 'slow', sid: env.sid(), event, what, ms, tool, version: env.version, ...(phase ? { phase } : {}), ...(budget ? { budget } : {}), countSlow: (!tool && !WAITS.test(event)) || (DESK_TOOLS.includes(tool) && ms >= VERY_SLOW_MS) }) // (a DESK tool call is counted for MOD-SLOW from 10 s: since 1.0.41 none runs a heavy step itself; a thread's lean_run may run long on purpose)
  if (ms >= VERY_SLOW_MS && !tool && !WAITS.test(event) && !sess.veryTold) {
    sess.veryTold = true
    try {
      env.veryslow({ event, ms })
    } catch {
      /* the notice is a convenience */
    }
  }
}

function render($: any, e: any, message: string): any {
  try {
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="error" paddingX={1}>
        <Text color="error">{`lean-agent pane error: ${message.slice(0, 120)}`}</Text>
        <Text dimColor>{'recorded in ~/.lean-agent/logs/mod-errors.jsonl; type /reload-plugins --force'}</Text>
      </Box>
    )
  } catch {
    return undefined
  }
}

// What the hook answers in place of the one that failed
async function answerFor(event: string, $: any, e: any, next: any, message: string, onFail?: () => any): Promise<any> {
  if (onFail) return onFail() // a guard that fails CLOSED says so itself (the generic tool.call hook: a deny)
  if (event === 'ui.render') return render($, e, message)
  if (event.startsWith('tool.call') && ownTool(e)) return { result: `lean-agent: ${String(e.tool).replace('mcp__lean-agent__', '')} failed inside the mod (${message.slice(0, 160)}); recorded in ~/.lean-agent/logs/mod-errors.jsonl. If it repeats, type /reload-plugins --force`, isError: true }
  if (event.startsWith('command.run')) return { text: `lean-agent: the command failed inside the mod (${message.slice(0, 160)}); recorded in ~/.lean-agent/logs/mod-errors.jsonl` }
  return typeof next === 'function' ? next(e) : undefined
}

const recorded = new WeakSet<object>() // errors runHooked recorded (runCaught does not write them twice)
let lastRecorded = '' // ... and by text, for an engine that hands the failure over as a message only

export async function runHooked(env: BoundaryEnv, event: string, $: any, e: any, body: () => any): Promise<any> {
  const clock = () => (env.now ?? Date.now)()
  const t0 = clock()
  const mark = markNow()
  try {
    env.seen?.(event)
  } catch {
    /* the heartbeat's note is a convenience */
  }
  let out: any
  try {
    out = await body()
  } catch (err) {
    if (err && typeof err === 'object') recorded.add(err as object)
    lastRecorded = String((err as Error)?.message ?? err)
    later(recordMod(hostOf($), { kind: 'error', sid: env.sid(), event, err, version: env.version }))
    later(noteSlow(env, $, event, clock() - t0, e, undefined, markEnd(mark)))
    throw err // the engine runs the hook's `.catch` (runCaught) with a replay-safe `next`
  }
  if (!WAITS.test(event)) {
    try {
      env.timed?.(event, clock() - t0)
    } catch {
      /* a note */
    }
  }
  later(noteSlow(env, $, event, clock() - t0, e, undefined, markEnd(mark)))
  return out
}

export async function runCaught(env: BoundaryEnv, event: string, $: any, e: any, next: any, onFail?: () => any): Promise<any> {
  const f = next?.error
  // 1.0.41: a timeout names the EVENT and the engine's time budget for the hook, in words. `next.error.budget` is the catch handler's grace (1000 ms), not the budget the hook outran
  // (10 s per dispatch, 20 minutes for a tool hook), and the engine's HookFailure carries no other number: printing one would be made up, so none is
  const message = f?.kind === 'timeout' ? `the ${event} hook outran the engine's time budget for this hook${f.message ? `: ${String(f.message).slice(0, 100)}` : ''}` : String(f?.message ?? 'the hook failed')
  // (the handler runs under a short grace (next.error.budget): it answers at once; what only the engine saw is written without waiting for the disk)
  if (f?.kind === 'timeout' || String(f?.message ?? '') !== lastRecorded) later(recordMod(hostOf($), { kind: 'error', sid: env.sid(), event, message, version: env.version }))
  lastRecorded = ''
  if (next?.called) return next(e) // replays what its own call settled to; nothing beneath runs twice
  return answerFor(event, $, e, next, message, onFail)
}

// the session's env (register.tsx sets it once) and the two forms every site uses, as plain named functions (the engine's static check follows a named function
// that takes `$`, it does not follow a property of an object)
let theEnv: BoundaryEnv = { sid: () => '', version: '', veryslow: () => undefined }
export const setBoundaryEnv = (env: BoundaryEnv): void => {
  theEnv = env
}
export function hooked(event: string, $: any, e: any, body: () => any): Promise<any> {
  return runHooked(theEnv, event, $, e, body)
}
export function caught(event: string, $: any, e: any, next: any, onFail?: () => any): Promise<any> {
  return runCaught(theEnv, event, $, e, next, onFail)
}

// a timer tick, measured and never thrown (the callers keep their own try / catch)
export async function timed(env: BoundaryEnv, $: any, name: string, fn: () => Promise<void>, display?: string): Promise<void> {
  const clock = () => (env.now ?? Date.now)()
  const t0 = clock()
  const mark = markNow()
  try {
    await fn()
  } catch (err) {
    later(recordMod(hostOf($), { kind: 'error', sid: env.sid(), event: name, err, version: env.version }))
  }
  later(noteSlow(env, $, name, clock() - t0, null, display ? `${name} = ${display}` : name, markEnd(mark)))
}
