// desk-never-slow (1.0.41, docs/timers.md, capabilities.json): the desk's mod does only O(milliseconds) of work per hook, tool call and timer. Every timer has a declared COST CLASS in
// desknever.ts; this spec runs each handler in a big desk (44 worktrees registered, 2000 thread folders, a 27 MB ledger, git and du that would take minutes) and counts what it did through
// a counting host. A handler that exceeds its class fails here, so a later change cannot put heavy work on the desk's path.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting } from './jobfake'
import type { Ops } from './jobfake'
import { LIMITS, PERIODS, ROWS, bigWorld, resetAgentsMemo, resetGitHooksSoon, resetJobTick } from './desknever'
import type { Cls } from './desknever'
import { resetLocks } from './threads'
import { approvalCount } from './revokeall'

const FILE_HELPERS = new Set(['mv', 'rm', 'tee', 'mkdir']) // the mod's own file API (the engine's fs has no rename or append): not "a process spawn" of work
const foreign = (o: Ops) => o.runs.filter(a => !FILE_HELPERS.has(a[0]!))
const fsOps = (o: Ops) => o.read + o.stat + o.exists + o.list + o.write

export function verdict(cls: Cls, o: Ops, maxRead: number, lim: (typeof LIMITS)[Cls] = LIMITS[cls]): string[] {
  const bad: string[] = []
  const f = foreign(o)
  if (f.length > lim.processes) bad.push(`${f.length} processes (${f.map(a => a.slice(0, 2).join(' ')).join(', ')}) over ${lim.processes}`)
  if (cls === 'job' && f.some(a => a[0] !== 'sh')) bad.push('a job class handler may start only the detached sh')
  if (fsOps(o) > lim.fsOps) bad.push(`${fsOps(o)} fs operations over ${lim.fsOps}`)
  if (o.scans > lim.scans) bad.push(`${o.scans} directory scans (a listing of more than 50 entries: ${o.scanned.join(', ')}) over ${lim.scans}`)
  if (o.list > lim.lists) bad.push(`${o.list} directory listings over ${lim.lists}`)
  if (maxRead > lim.readBytes) bad.push(`read a file of ${maxRead} bytes over ${lim.readBytes}`)
  for (const t of o.timeouts) if (t > lim.timeoutMs) bad.push(`a process with a ${t} ms timeout over ${lim.timeoutMs}`)
  return bad
}

// one steady-state run of a handler in a desk with `folders` thread folders (15 of them live): what it did
async function measure(row: (typeof ROWS)[number], folders: number): Promise<{ ops: Ops; maxRead: number; ms: number }> {
  resetLocks()
  resetAgentsMemo()
  resetJobTick()
  resetGitHooksSoon()
  const w = await bigWorld(fakeHost, folders)
  const m = counting(w.h.host)
  let maxRead = 0
  const read = m.host.fs.read
  m.host.fs.read = async (p: string) => {
    const t = await read(p)
    if (typeof t === 'string') maxRead = Math.max(maxRead, t.length)
    return t
  }
  await row.run!(m.host, w) // (warm: the first run of a handler may do its once-a-minute work)
  m.reset()
  maxRead = 0
  const t0 = Date.now()
  await row.run!(m.host, w)
  return { ops: { ...m.ops, runs: [...m.ops.runs], timeouts: [...m.ops.timeouts], scanned: [...m.ops.scanned] }, maxRead, ms: Date.now() - t0 }
}

test('every timer stays inside its declared cost class in a big desk, and costs the same with 2000 thread folders as with 200 (it walks the live threads, never every folder)', { timeoutMs: 240_000 }, async () => {
  const lines: string[] = []
  const fails: string[] = []
  for (const row of ROWS.filter(r => !r.unmeasured)) {
    const big = await measure(row, 2000)
    const small = await measure(row, 200)
    const cls = { ...LIMITS[row.cls as Cls], ...((row as any).max ?? {}) }
    const bad = verdict(row.cls as Cls, big.ops, big.maxRead, cls)
    if (fsOps(big.ops) > fsOps(small.ops) + 2) bad.push(`${fsOps(big.ops)} fs operations with 2000 thread folders, ${fsOps(small.ops)} with 200: it grows with the number of folders`)
    if (foreign(big.ops).length > foreign(small.ops).length) bad.push('it spawns more processes with more thread folders')
    lines.push(`${(row.name + ' ' + row.ms / 1000 + 's').padEnd(34)} ${row.cls.padEnd(7)} fs ${String(fsOps(big.ops)).padStart(4)} (200 folders: ${fsOps(small.ops)}) lists ${big.ops.list} scans ${big.ops.scans} proc ${foreign(big.ops).length}+${big.ops.runs.length - foreign(big.ops).length} maxRead ${big.maxRead} ${big.ms} ms${bad.length ? `  FAIL: ${bad.join('; ')}` : ''}`)
    if (bad.length) fails.push(`${row.name}: ${bad.join('; ')}`)
  }
  ;(globalThis as any).console?.log(`desk-budget (one steady-state run in the big desk: 44 worktrees, 2000 thread folders of which 15 live, a 27 MB ledger)\n${lines.join('\n')}`)
  expect(fails).toEqual([])
})

test('the table lists every timer the desk registers, in order, with its period (a new timer needs a row and a class)', { timeoutMs: 20_000 }, async ($, on) => {
  resetLocks()
  const h = fakeHost(on)
  const every: number[] = []
  h.files.set('/p/templates/thread.md', '# {{id}}')
  h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', ((_: any, e: any) => { every.push(Number(e.ms)); return { value: { cancel() {} } } }) as any)
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  expect(every).toEqual(PERIODS)
  for (const r of ROWS) expect([r.name, r.cls in LIMITS]).toEqual([r.name, true])
})

// ---- the desk's tool actions, through the engine (the real hook, the real tool call) ----------------------------------------------------------------
// every lean_doctor action and the lean_thread reads, in the big desk. A heavy one starts a job (`job`) or is refused at once (`instant`); the plain reports have a ratchet (`report`):
// the measured ceiling of an explicit, user-asked report: it may not grow, and docs/timers.md lists what each one still does.
export const TOOLS: { tool: string; input: Record<string, unknown>; cls: Cls; max?: Partial<(typeof LIMITS)[Cls]>; call?: ($: any) => Promise<any> }[] = [
  // the desk's hook kinds that run on EVERY prompt and tool call (a hook that stalls here stalls the desk)
  // light since 1.0.46: the desk's table of recent threads and deliveries (desktable.ts) looks at the live index's threads and their ledgers on every desk prompt (about 46 fs operations, measured in the "desk table" timer row; "show me the list" asks for it, the dearest case)
  { tool: 'hook', input: { action: 'prompt.submit' }, cls: 'light', max: { processes: 0, fsOps: 100, lists: 2 }, call: $ => $.prompt.submit({ text: 'show me the list', origin: { kind: 'composer' } } as any) },
  { tool: 'hook', input: { action: 'tool.call (a guarded Read)' }, cls: 'instant', call: $ => $.tool.call({ tool: 'Read', file_path: '/r/x.ts' } as any) },
  { tool: 'hook', input: { action: 'tool.call (a Bash command)' }, cls: 'instant', call: $ => $.tool.call({ tool: 'Bash', command: 'ls' } as any) },
  { tool: 'lean_doctor', input: { action: 'worktrees' }, cls: 'job' },
  { tool: 'lean_doctor', input: { action: 'prune-worktrees' }, cls: 'instant' }, // refused: no typed order (the removal itself is a job)
  { tool: 'lean_doctor', input: { action: 'cleanup' }, cls: 'job' },
  { tool: 'lean_doctor', input: { action: 'cleanup-run' }, cls: 'instant' },
  { tool: 'lean_doctor', input: { action: 'selftest' }, cls: 'job' },
  { tool: 'lean_doctor', input: { action: 'export' }, cls: 'job' },
  { tool: 'lean_doctor', input: { action: 'job' }, cls: 'instant' },
  // 1.0.43: both are background jobs now (1.0.42: check 2.1 and 3.4 s, fix 2.2 s in the desk: four to 55 processes and 900 file operations inside the tool call)
  { tool: 'lean_doctor', input: { action: 'check' }, cls: 'job' },
  { tool: 'lean_doctor', input: { action: 'fix' }, cls: 'job', max: { fsOps: 80, lists: 4 } }, // (the fix also puts the desk's pin back: engine calls and a few file reads)
  { tool: 'lean_doctor', input: { action: 'stats' }, cls: 'report', max: { processes: 8, fsOps: 2300, lists: 14 } },
  { tool: 'lean_doctor', input: { action: 'compare' }, cls: 'report', max: {} },
  { tool: 'lean_doctor', input: { action: 'mcp' }, cls: 'report', max: { fsOps: 30 } },
  { tool: 'lean_doctor', input: { action: 'context' }, cls: 'report', max: { processes: 1 } },
  { tool: 'lean_doctor', input: { action: 'overhead' }, cls: 'report', max: { fsOps: 20 } },
  { tool: 'lean_doctor', input: { action: 'window' }, cls: 'report', max: { fsOps: 5 } },
  { tool: 'lean_doctor', input: { action: 'budget' }, cls: 'report', max: { fsOps: 40 } }, // 1.0.44 the short budget read (budgetshort.ts): two ledger tails, no process
  // 1.0.47 the usage summary (budgetsummary.ts): the big desk's rollup was never folded, so the call starts the fold as a job (one detached sh) and reads a snapshot file: never the 27 MB ledger
  { tool: 'lean_doctor', input: { action: 'summary' }, cls: 'report', max: { processes: 1, fsOps: 25, lists: 3 } },
  { tool: 'lean_doctor', input: { action: 'memory' }, cls: 'report', max: { fsOps: 20 } },
  { tool: 'lean_doctor', input: { action: 'refusals' }, cls: 'report', max: { fsOps: 5 } },
  { tool: 'lean_doctor', input: { action: 'mcp-env' }, cls: 'report', max: { fsOps: 20 } },
  { tool: 'lean_doctor', input: { action: 'dismiss-old-desk' }, cls: 'report', max: { fsOps: 5 } },
  { tool: 'lean_doctor', input: { action: 'restart-older' }, cls: 'report', max: { fsOps: 8 } },
  { tool: 'lean_doctor', input: { action: 'budget-reset' }, cls: 'report', max: { fsOps: 8 } },
  { tool: 'lean_doctor', input: { action: 'handover', name: 't1' }, cls: 'report', max: { processes: 12, fsOps: 80, lists: 8 } },
  // 1.0.45 (deskinbox.ts): the desk's own look at its inbox and notes, a few file reads and no process of its own: `light` only because every desk lean_* tool call ends with the git-hooks
  // refresh (register.tsx ensureGitHooksSoon: one chmod, at most once a minute), which is the tool wrapper's and not the step's
  // 1.0.48 (prcheckstep.ts): the typed step shows the last snapshot and STARTS the check as a job (one detached sh); the desk never runs gh, curl or az
  { tool: 'lean_thread', input: { action: 'pr-check', tN: 't1' }, cls: 'report', max: { processes: 3, fsOps: 100, lists: 3 } }, // (the one detached sh, plus the tool wrapper's two chmod of the git-hooks refresh)
  { tool: 'lean_thread', input: { action: 'inbox' }, cls: 'light' },
  { tool: 'lean_thread', input: { action: 'inbox', text: 'notes' }, cls: 'light' },
  { tool: 'lean_thread', input: { action: 'list' }, cls: 'report', max: { processes: 5, fsOps: 1100, lists: 28 } },
  // 1.0.48 (overview-command): the pane as tables. It reads the view the pane reads (view.ts loadViewCached: the cached one; the first call after a start builds it, the pane's cold build, O(live threads)), the in-memory doctor rows and the desk's recent table (desktable.ts): light, never a scan of the folders
  { tool: 'lean_thread', input: { action: 'overview' }, cls: 'light', max: { processes: 2, fsOps: 700, lists: 13 } }, // (the git hooks refresh every lean_thread call makes; the cold view build and the table)
  { tool: 'lean_thread', input: { action: 'overview (view cached)' }, cls: 'light', max: { processes: 2, fsOps: 130, lists: 2 }, call: $ => $.tool.call({ tool: 'mcp__lean-agent__lean_thread', action: 'overview' } as any) }, // (the view is cached by the row above: only the table is read)
  { tool: 'lean_thread', input: { action: 'projects' }, cls: 'report', max: { processes: 3, fsOps: 100, lists: 2 } },
  // 1.0.43 (desk-handlers-fast): a new thread and a grant's approval, in the big desk. What they still spend is the call's own child process (`claude --bg`, the forge request), awaited with the loop free:
  // the ceilings are a ratchet on the mod's own work around it (no scan of the 2000 folders besides the one listing that hands out the next number)
  { tool: 'lean_thread', input: { action: 'new', title: 'budget probe', project: 'acme', text: 'probe' }, cls: 'report', max: { processes: 4, fsOps: 200, lists: 2, scans: 1 } },
  { tool: 'lean_thread', input: { action: 'approve-action', id: 'a1-1' }, cls: 'report', max: { processes: 3, fsOps: 120, lists: 1 } },
  { tool: 'lean_thread', input: { action: 'action-list' }, cls: 'report', max: { processes: 3, fsOps: 130, lists: 2 } }, // (1.0.41: ends with the approvals list, one grants.json read per LIVE thread; never a scan of the folders)
  // 1.0.41 (revokeall.ts): without the user's typed order it only lists; with one it takes every approval back (a write per grant). Last: it empties the grants the rows above read.
  { tool: 'lean_thread', input: { action: 'revoke-all' }, cls: 'report', max: { processes: 3, fsOps: 130, lists: 2 } },
  { tool: 'lean_thread', input: { action: 'revoke-all (ordered)' }, cls: 'report', max: { processes: 3, fsOps: 300, lists: 3 }, call: async $ => { await $.prompt.submit({ text: 'revoke all approvals', origin: { kind: 'composer' } } as any); return $.tool.call({ tool: 'mcp__lean-agent__lean_thread', action: 'revoke-all' } as any) } },
]

function counted(on: any, ops: Ops, big: { maxRead: number }) {
  return (ev: string, fn: any) =>
    on(ev, (a: any, e: any) => {
      if (ev === 'fs.read') ops.read++
      else if (ev === 'fs.write') ops.write++
      else if (ev === 'fs.exists') ops.exists++
      else if (ev === 'fs.stat') ops.stat++
      else if (ev === 'fs.list') ops.list++
      else if (ev === 'process.run') {
        ops.runs.push([...e.argv])
        if (e.init?.timeoutMs !== undefined) ops.timeouts.push(e.init.timeoutMs)
      }
      const r = fn(a, e)
      const v = r?.value
      if (ev === 'fs.read' && typeof v === 'string') big.maxRead = Math.max(big.maxRead, v.length)
      if (ev === 'fs.list' && Array.isArray(v) && v.length > 50) {
        ops.scans++
        ops.scanned.push(`${e.path} (${v.length})`)
      }
      return r
    })
}

test('every desk tool action that can be heavy starts a job or answers at once, in a big desk', { timeoutMs: 120_000 }, async ($, on) => {
  resetLocks()
  resetAgentsMemo()
  resetJobTick()
  resetGitHooksSoon()
  const ops: Ops = { read: 0, write: 0, stat: 0, exists: 0, list: 0, scans: 0, runs: [], timeouts: [], scanned: [] }
  const big = { maxRead: 0 }
  const w = await bigWorld(fakeHost, 2000, counted(on, ops, big))
  w.h.files.set('/p/templates/thread.md', '# {{id}}')
  w.h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  w.h.files.set('/p/.claude-plugin/plugin.json', JSON.stringify({ version: '1.0.41' }))
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('command.run', () => ({}))
  on('prompt.submit', (_: any, e: any) => e)
  const kv = new Map<string, unknown>()
  on('store.get', (_: any, e: any) => ({ value: kv.get(e.key) }))
  on('store.set', (_: any, e: any) => { kv.set(e.key, e.value); return { value: undefined } })
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  const lines: string[] = []
  const fails: string[] = []
  await $.tool.call({ tool: 'mcp__lean-agent__lean_doctor', action: 'job' } as any) // (warm: the once-a-minute work of the first call)
  await $.prompt.submit({ text: 'warm', origin: { kind: 'composer' } } as any) // (warm: the first prompt starts what the session start queued: git hooks, the heartbeat prune, the toast baseline, a thread's rules sync)
  for (const row of TOOLS) {
    for (const k of [...w.h.files.keys()]) if (k.startsWith('/h/.lean-agent/jobs/')) w.h.files.delete(k) // (a fresh start for each row: one job at a time would answer 'still running')
    resetJobTick()
    for (const k of Object.keys(ops) as (keyof Ops)[]) (ops as any)[k] = Array.isArray(ops[k]) ? [] : 0
    big.maxRead = 0
    const t0 = Date.now()
    const r: any = row.call ? await row.call($) : await $.tool.call({ tool: `mcp__lean-agent__${row.tool}`, ...row.input } as any)
    const ms = Date.now() - t0
    const bad = verdict(row.cls, ops, big.maxRead, { ...LIMITS[row.cls], ...(row.max ?? {}) })
    if (row.cls === 'job' && !/started j\d+|already running|is still running|from job/.test(String(r.result))) bad.push(`it did not start a job: ${String(r.result).slice(0, 100)}`)
    lines.push(`${(row.tool + ' ' + String(row.input.action)).padEnd(34)} ${row.cls.padEnd(7)} fs ${String(fsOps(ops)).padStart(4)} lists ${ops.list} scans ${ops.scans} proc ${foreign(ops).length}+${ops.runs.length - foreign(ops).length} maxRead ${big.maxRead} ${ms} ms${bad.length ? `  FAIL: ${bad.join('; ')}` : ''}`)
    if (bad.length) fails.push(`${row.tool} ${String(row.input.action)}: ${bad.join('; ')}`)
  }
  ;(globalThis as any).console?.log(`desk-budget (tool actions through the engine, big desk)\n${lines.join('\n')}`)
  expect(fails).toEqual([])
})

// 1.0.47 (revoke-all-approvals): the pane lists a line per own PR / own work item / review (33 in the field): each is an entry of the count behind "Revoke all approvals (N)". The count reads the
// notices folder once (one listing, the own-PR files only), never the thread folders: the same cost with 2000 folders as with 200, and the number is exact (12 worker grants + 33 lines).
test('the approvals count with 33 own-PR / work item / review lines costs the same with 2000 thread folders as with 200, and counts every line', { timeoutMs: 60_000 }, async () => {
  const run = async (folders: number) => {
    resetLocks()
    resetAgentsMemo()
    resetJobTick()
    resetGitHooksSoon()
    const w = await bigWorld(fakeHost, folders)
    for (let i = 1; i <= 33; i++) w.h.files.set(`/h/.lean-agent/notices/ownpr_t${i}_${i % 4 === 0 ? `wi${9000 + i}` : 4300 + i}.txt`, `t${i} owns PR ${4300 + i} (it opened the PR): its replies go out without a question\n`)
    const m = counting(w.h.host)
    const n = await approvalCount(m.host)
    return { n, ops: m.ops }
  }
  const big = await run(2000)
  const small = await run(200)
  expect(big.n).toBe(12 + 33) // (the 12 open threads' worker grants, one entry per line)
  expect(small.n).toBe(big.n)
  expect(fsOps(big.ops)).toBeLessThanOrEqual(fsOps(small.ops) + 2)
  expect(big.ops.list).toBeLessThanOrEqual(3)
  expect(big.ops.scans).toBe(0)
  expect(foreign(big.ops)).toEqual([])
  expect(fsOps(big.ops)).toBeLessThanOrEqual(150) // (the row "pane approvals count" of desknever.ts)
})

test('a job-class timer that is DUE starts exactly one detached sh and nothing else; the guard itself fails a handler that exceeds its class (a negative control)', { timeoutMs: 60_000 }, async () => {
  for (const row of ROWS.filter(r => (r as any).startsJob)) {
    resetLocks()
    resetAgentsMemo()
    resetJobTick()
    resetGitHooksSoon()
    const w = await bigWorld(fakeHost, 2000)
    await (row as any).prep?.(w)
    const m = counting(w.h.host)
    await row.run!(m.host, w) // (no warm-up: the first run is the due one)
    expect([row.name, foreign(m.ops).map(a => a[0])]).toEqual([row.name, ['sh']])
    expect([row.name, fsOps(m.ops) > 0]).toEqual([row.name, true]) // it did look at something: a handler that does nothing cannot pass
    expect(verdict(row.cls as Cls, m.ops, 0)).toEqual([])
  }
  const ops: Ops = { read: 3, write: 0, stat: 0, exists: 0, list: 1, scans: 1, runs: [['git', '-C', '/x', 'status'], ['du', '-sk', '/y']], timeouts: [5000], scanned: ['/h/.lean-agent/threads (2000)'] }
  const bad = verdict('instant', ops, 5_000_000)
  expect(bad.join(' ')).toMatch(/2 processes/)
  expect(bad.join(' ')).toMatch(/directory scans/)
  expect(bad.join(' ')).toMatch(/read a file of 5000000 bytes/)
  expect(verdict('job', { ...ops, runs: [['git', 'status']], scans: 0, scanned: [] }, 0).join(' ')).toMatch(/only the detached sh/)
})
