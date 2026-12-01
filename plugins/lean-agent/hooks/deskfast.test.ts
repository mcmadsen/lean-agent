// desk-handlers-fast (1.0.43, docs/timers.md): the budgets of the desk's handlers (slowphase.ts BUDGET): session.start 300 ms, ui.render 50 ms, a timer tick 100 ms, a desk tool call 500 ms.
// The 1.0.42 field log: EVERY session.start 5.3 to 5.4 s (role.ts sidHolders listed all 2000 thread folders and read each thread.json, twice for a thread), ui.render 2.0 to 4.1 s (the render ran the
// doctor check and `claude agents`), timers 2.2 to 6.1 s (they waited for `claude agents`, 2 to 4 s on a desk with many sessions), lean_doctor check / fix 2.1 to 3.4 s.
// The exact assertions here are counts (file operations, directory scans, processes: deterministic); the wall-time ones use SPEC_FACTOR times the budget (stable on a loaded CI machine) and a
// `claude` that takes 2.5 s to answer, which is what made the field slow: a handler that waits for it fails.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { bigWorld, L, ROWS, resetAgentsMemo, resetGitHooksSoon, resetJobTick } from './desknever'
import { counting } from './jobfake'
import { resetLocks } from './threads'
import { resetViewCache, loadViewCached } from './view'
import { BUDGET, SPEC_FACTOR, noteStep, phaseOf, resetPhases, tracked, WAITING_TOOLS, budgetOf } from './slowphase'
import { resetDoctorRows, doctorRowsNow, doctorTick, dropDoctorRows } from './doctorsnap'
import { sidHolders } from './role'
import { agentsSnapshot, resetSnapshotMemo } from './agentsnap'
import type { Ops } from './jobfake'

const SLOW_CLAUDE_MS = 2_500
const slowClaude = (host: any, ms = SLOW_CLAUDE_MS) => ({
  ...host,
  process: { run: async (argv: string[], init?: any) => { if (argv[0] === 'claude') await new Promise(r => (globalThis as any).setTimeout(r, ms)); return host.process.run(argv, init) } },
})
const fsOps = (o: Ops) => o.read + o.stat + o.exists + o.list + o.write
const reset = () => {
  resetLocks()
  resetAgentsMemo()
  resetJobTick()
  resetGitHooksSoon()
  resetViewCache()
  resetDoctorRows()
  resetSnapshotMemo()
  resetPhases()
}

test('the budgets are one set of numbers', () => {
  expect(BUDGET).toEqual({ sessionStartMs: 300, renderMs: 50, timerMs: 100, toolMs: 500 })
  expect([budgetOf('session.start'), budgetOf('ui.render'), budgetOf('timer 10s #3'), budgetOf('tool.call:lean_doctor', 'lean_doctor'), budgetOf('prompt.submit')]).toEqual([300, 50, 100, 500, 0])
  expect(WAITING_TOOLS).toEqual(['lean_run'])
})

// ---- session.start --------------------------------------------------------------------------------------------------------------------------------
// the same start (a desk, and a thread whose session id nobody has recorded) in a desk of 200 and of 2000 thread folders: the same file operations, no listing of the folders
const trace: string[] = []
const topOf = (n = 8) => {
  const c = new Map<string, number>()
  for (const t of trace) c.set(t, (c.get(t) ?? 0) + 1)
  return [...c].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v}x ${k}`).join(' | ')
}
async function startIn(folders: number, cwd: string, sid: string, on: any) {
  reset()
  trace.length = 0
  const ops: Ops = { read: 0, write: 0, stat: 0, exists: 0, list: 0, scans: 0, runs: [], timeouts: [], scanned: [] }
  const hook = (ev: string, fn: any) =>
    on(ev, (a: any, e: any) => {
      if (ev === 'fs.read') ops.read++
      else if (ev === 'fs.write') ops.write++
      else if (ev === 'fs.exists') ops.exists++
      else if (ev === 'fs.stat') ops.stat++
      else if (ev === 'fs.list') ops.list++
      else if (ev === 'process.run') ops.runs.push([...e.argv])
      trace.push(ev === 'process.run' ? `run ${String(e.argv[0])} ${String(e.argv[1] ?? '').slice(0, 20)}` : `${ev.slice(3)} ${String(e.path ?? '').replace(/\/t\d+(\/|$)/, '/tN$1').replace(/\/[^/]*$/, '/…')}`)
      const r = fn(a, e)
      if (ev === 'fs.list' && Array.isArray(r?.value) && r.value.length > 50) {
        ops.scans++
        ops.scanned.push(`${e.path} (${r.value.length})`)
      }
      return r
    })
  const w = await bigWorld(fakeHost, folders, hook)
  w.h.files.set('/p/templates/thread.md', '# {{id}}')
  w.h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  w.h.files.set('/p/.claude-plugin/plugin.json', JSON.stringify({ version: '1.0.43' }))
  w.h.files.set(`${L}/threads/t5/CLAUDE.md`, '# t5')
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.id', () => ({ value: sid }))
  on('session.cwd', () => ({ value: cwd }))
  on('session.root', () => ({ value: cwd }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  for (const k of Object.keys(ops) as (keyof Ops)[]) (ops as any)[k] = Array.isArray(ops[k]) ? [] : 0 // (the world's own setup is not the start)
  trace.length = 0
  // the steady state: the first start of a fresh home writes the git hooks, the desk's files ...; the one measured is the next (every start after the first of a desk)
  const go = ($: any) => $.session.start({ cwd, surface: 'desktop', isInteractive: true } as any)
  return {
    w,
    ops,
    start: async ($: any) => {
      await go($)
      for (const k of Object.keys(ops) as (keyof Ops)[]) (ops as any)[k] = Array.isArray(ops[k]) ? [] : 0
      trace.length = 0
      const t0 = Date.now()
      await go($)
      const ms = Date.now() - t0
      return { ms, o: { ...ops, runs: [...ops.runs] } as Ops, top: topOf(8) }
    },
  }
}

// 1.0.42 read every thread.json of the 2000 folders (at least 2000 reads, one scan), twice for a thread: one engine call is about 3 ms, so the budget of 300 ms is about 100 calls
const START_FS_MAX = 150
test('session.start of the desk in a desk of 2000 thread folders: no listing of the folders, about a hundred file operations, well inside the budget', { timeoutMs: 60_000 }, async ($, on) => {
  const big = await startIn(2000, '/h/lean-agent-desk', 'sid-desk-new', on)
  const { ms, o, top } = await big.start($)
  ;(globalThis as any).console?.log(`desk-fast: desk session.start, 2000 folders: ${fsOps(o)} file ops (${o.read} reads, ${o.list} lists, ${o.scans} scans), ${o.runs.length} processes, ${ms} ms\n  top: ${top}`)
  expect(o.scans).toBe(0)
  expect(fsOps(o)).toBeLessThan(START_FS_MAX)
  expect(ms).toBeLessThan(BUDGET.sessionStartMs * SPEC_FACTOR)
})

test('session.start of a thread whose session id is new, in a desk of 2000 thread folders: the id is looked up in the live index only, the rules sync runs after the hook', { timeoutMs: 60_000 }, async ($, on) => {
  const big = await startIn(2000, '/h/.lean-agent/threads/t5', 'sid-thread-new', on)
  const { ms, o, top } = await big.start($)
  ;(globalThis as any).console?.log(`desk-fast: thread session.start, 2000 folders: ${fsOps(o)} file ops (${o.read} reads, ${o.list} lists, ${o.scans} scans), ${o.runs.length} processes, ${ms} ms\n  top: ${top}`)
  expect(o.scans).toBe(0)
  expect(fsOps(o)).toBeLessThan(START_FS_MAX)
  expect(ms).toBeLessThan(BUDGET.sessionStartMs * SPEC_FACTOR)
})

test('sidHolders: a live thread holding the id is found through the index; a closed thread keeps its old id and matches in no case; it reads the live threads, not every folder', async () => {
  reset()
  const w = await bigWorld(fakeHost, 2000)
  const m = counting(w.h.host)
  w.h.files.set(`${L}/threads/t7/thread.json`, JSON.stringify({ id: 't7', state: 'open', sid: 'sid-seven', created: 1 }))
  w.h.files.set(`${L}/threads/t1500/thread.json`, JSON.stringify({ id: 't1500', state: 'closed', sid: 'sid-old', sids: ['sid-older'], created: 1 }))
  expect(await sidHolders(m.host, 'sid-seven')).toEqual([{ id: 't7', state: 'open' }])
  expect(m.ops.scans).toBe(0)
  expect(m.ops.read).toBeLessThan(30) // the live threads only
  expect(await sidHolders(m.host, 'sid-old')).toEqual([]) // a closed thread keeps its old id: no role decision
  expect(await sidHolders(m.host, 'sid-old', true)).toEqual([]) // (t1500 is older than the newest closed 60 the index keeps: the refusal's explanation does not name it either)
  expect(await sidHolders(m.host, 'sid-nobody')).toEqual([])
})

// ---- the snapshot: no handler waits for `claude agents` -----------------------------------------------------------------------------------------------
const AGENTS_TIMERS = ['delivery sweep', 'checkpoint restart', 'usage-limit resume', 'continue pending', 'thread auto-restart', 'first-turn watch', 'older-version restart', 'model change', 'stall watch', 'budget parks']
test('a `claude` that needs 2.5 s makes no timer tick slower: they read the agents snapshot and start its detached refresh', { timeoutMs: 120_000 }, async () => {
  const fails: string[] = []
  const lines: string[] = []
  for (const name of AGENTS_TIMERS) {
    const row = ROWS.find(r => r.name === name)!
    reset()
    const w = await bigWorld(fakeHost, 2000)
    const slow = counting(slowClaude(w.h.host))
    const t0 = Date.now()
    await row.run!(slow.host, w)
    const ms = Date.now() - t0
    const claude = slow.ops.runs.filter(a => a[0] === 'claude')
    lines.push(`${name.padEnd(24)} ${String(ms).padStart(5)} ms, claude spawned by the tick: ${claude.length}, detached sh: ${slow.ops.runs.filter(a => a[0] === 'sh').length}`)
    if (claude.length) fails.push(`${name}: ran ${claude.map(a => a.slice(0, 2).join(' ')).join(', ')} itself`)
    if (ms > SLOW_CLAUDE_MS - 700) fails.push(`${name}: ${ms} ms (waited for the listing)`)
  }
  ;(globalThis as any).console?.log(`desk-fast: timers with a 2.5 s claude\n${lines.join('\n')}`)
  expect(fails).toEqual([])
})

test('the agents snapshot: read from the file, never older than a minute, a failed listing is "no listing" (never "nothing runs"), one refresh per 10 s', async () => {
  reset()
  const w = await bigWorld(fakeHost, 200)
  const m = counting(w.h.host)
  w.h.agentsOff.on = true // the refresh never finishes
  let s = await agentsSnapshot(m.host)
  expect([s.rows, s.state]).toEqual([null, 'none'])
  const sh = () => m.ops.runs.filter(a => a[0] === 'sh' && String(a[2]).includes('lean-agents-refresh')).length
  expect(sh()).toBe(1)
  await agentsSnapshot(m.host)
  expect(sh()).toBe(1) // at most one refresh per 10 s
  w.h.files.set(`${L}/agents-live.json`, JSON.stringify({ at: NOWT(w), rows: [{ sessionId: 's1', name: 'x', cwd: '/c', status: 'idle', state: 'idle', startedAt: 1 }] }))
  resetSnapshotMemo()
  s = await agentsSnapshot(m.host)
  expect([s.state, s.rows?.map(r => r.sid)]).toEqual(['fresh', ['s1']])
  w.h.clock.t += 61_000
  s = await agentsSnapshot(m.host)
  expect([s.rows, s.state]).toEqual([null, 'stale']) // older than a minute: the callers do not act on it
  w.h.files.set(`${L}/agents-live.json`, JSON.stringify({ at: w.h.clock.t, exit: 3 }))
  resetSnapshotMemo()
  s = await agentsSnapshot(m.host)
  expect([s.rows, s.state, s.exit]).toEqual([null, 'failed', 3])
})
const NOWT = (w: any) => w.h.clock.t

// ---- the pane's render -----------------------------------------------------------------------------------------------------------------------------
test('the pane view (what ui.render draws) in a big desk with a slow claude: no process of its own, no doctor check, inside the budget', { timeoutMs: 60_000 }, async () => {
  reset()
  const w = await bigWorld(fakeHost, 2000)
  const slow = counting(slowClaude(w.h.host, 8_000)) // (8 s: far above what a loaded CI machine needs for the build, so waiting for `claude` cannot pass by luck)
  const t0 = Date.now()
  const v = await loadViewCached(slow.host, true)
  const ms = Date.now() - t0
  expect(slow.ops.runs.filter(a => a[0] === 'claude')).toEqual([])
  expect(slow.ops.scans).toBe(0)
  expect(slow.ops.read + slow.ops.stat + slow.ops.exists + slow.ops.list).toBeLessThan(600) // (the cold build reads the live threads: the ceiling in desknever.test.ts)
  expect(ms).toBeLessThan(6_000)
  expect(v.threads.length).toBeGreaterThan(0)
})

test('the doctor rows of the pane come from memory and from the file a finished check job wrote: the render never runs the check', async () => {
  reset()
  const w = await bigWorld(fakeHost, 200)
  const slow = counting(slowClaude(w.h.host))
  expect(await doctorRowsNow(slow.host)).toBeNull() // none yet: the first minute shows no finding, it does not run the check
  expect(slow.ops.runs).toEqual([])
  const rows = ['ok   claude 2.1.333', 'FIX  desk folder ~/lean-agent-desk', 'note a thing', 'MCP  server x needs Y']
  w.h.files.set(`${L}/doctor-rows.json`, JSON.stringify({ at: w.h.clock.t, rows }))
  w.h.clock.t += 6_000 // (the render looks at the file every 5 s)
  const r = (await doctorRowsNow(slow.host))!
  expect([r.problems, r.notes, r.info, r.mcp]).toEqual([['desk folder ~/lean-agent-desk'], [], ['a thing'], ['server x needs Y']])
  expect(slow.ops.runs).toEqual([]) // a read of the file, no process
  // a press that changed the setup drops the rows: the old ones stay until the next check job has written new ones
  dropDoctorRows()
  expect((await doctorRowsNow(slow.host))!.at).toBe(r.at)
  w.h.clock.t += 6_000
  w.h.files.set(`${L}/doctor-rows.json`, JSON.stringify({ at: w.h.clock.t, rows: ['ok   claude 2.1.333'] }))
  expect((await doctorRowsNow(slow.host))!.problems).toEqual([])
  // the 15 s timer starts a check job when there are no rows, they were dropped or are old; never while a job runs
  resetDoctorRows()
  w.h.files.delete(`${L}/doctor-rows.json`)
  const asked: number[] = []
  await doctorTick(slow.host, async () => void asked.push(1))
  expect(asked).toEqual([1])
})

// ---- the slow record ---------------------------------------------------------------------------------------------------------------------------------
test('the phase label of a slow record names the longest step or process that overlapped it, and the file operations', async () => {
  resetPhases()
  const from = Date.now()
  await tracked('process claude agents', new Promise(r => (globalThis as any).setTimeout(r, 120)))
  noteStep('step:git hooks', Date.now() - 60)
  const to = Date.now()
  const p = phaseOf(from, to, 0, 0)
  expect(p).toMatch(/^process claude agents 0\.\d s$/)
  expect(phaseOf(from, to, 0, 450)).toMatch(/, 450 file ops$/)
  expect(phaseOf(to + 10_000, to + 20_000, 0, 0)).toBe('') // nothing overlaps
})
