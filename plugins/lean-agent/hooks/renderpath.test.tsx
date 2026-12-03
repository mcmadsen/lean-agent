// desk-handlers-fast (1.0.48, docs/timers.md "The render path"): ONE ui.render of the pane in the big CANNED desk (2000 thread folders, 15 live threads of which 12 open with a worker grant,
// 55 rows in the sessions list, a 50 MB usage ledger, a toast baseline file, an inbox of 200 rows with deliveries), counted by the engine's own fs / process events (the pane through
// $.ui.mount) and by a counting host (the view build in its phases). The numbers are a canned desk's, not the user's real one. The assertions are counts, never wall time.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting } from './jobfake'
import { bigWorld, L, resetAgentsMemo, resetGitHooksSoon, resetJobTick } from './desknever'
import { resetLocks } from './threads'
import { loadViewCached, resetViewCache } from './view'
import { noteRender, phaseOf, resetPhases } from './slowphase'
import { resetDoctorRows } from './doctorsnap'
import { resetSnapshotMemo } from './agentsnap'
import { resetSnaps } from './ledger'
import { renderHost, resetRenderMemo } from './renderhost'
import { rowsSinceX } from './usage'
import { warmUsage } from './stats'
import { notifyTick } from './notify'
import { seedDoctor } from './doctorseed'
import { openToolbar } from './panetools'

const ROOT = decodeURIComponent(new URL('..', (import.meta as any).url).pathname).replace(/\/$/, '')
const PANE = { plugin: 'lean-agent', component: 'Pane', requestId: 'lean-agent', props: { title: 'lean-agent', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const
const FILE_HELPERS = new Set(['mv', 'rm', 'tee', 'mkdir']) // the mod's own file API (the engine's fs has no rename or append): not "a process spawn" of work

type Counts = { spawns: string[]; helpers: number; read: number; stat: number; list: number; exists: number; write: number; paths: string[] }
const zero = (): Counts => ({ spawns: [], helpers: 0, read: 0, stat: 0, list: 0, exists: 0, write: 0, paths: [] })
const fsTotal = (c: Counts) => c.read + c.stat + c.list + c.exists + c.write
const row = (k: string, c: Counts) => `${k.padEnd(34)} spawns ${c.spawns.length} (+${c.helpers} file helpers) reads ${String(c.read).padStart(3)} stats ${c.stat} lists ${c.list} exists ${c.exists} writes ${c.write} | fs total ${fsTotal(c)}`

export const SURFACES = ['terminal', 'desktop'] as const
const LEDGER_LINES = 1_800_000 // about 50 MB

// the ceilings: the measured numbers of the canned desk plus a small margin (docs/timers.md, desknever.ts)
export const CEIL = {
  mount: { spawns: 0, fs: 640, lists: 10 }, // the first mount of a desk session: two cold view builds of about 300 (the first render, and the second one the engine's first mount makes); the 2000 folders are never listed
  press: { spawns: 0, fs: 330, lists: 6 }, // a render right after a state change: the cache is dropped, the view is built again (15 live threads x 11 own files is the floor)
  cached: { spawns: 0, fs: 10, lists: 0 }, // the 5 s timer's render inside the 8 s view cache (measured 0)
  refresh: { spawns: 0, fs: 110, lists: 6 }, // the 5 s timer's refresh once the view is 8 s old (the background rebuild; the slow files of a live card are kept 30 s, the closed rows 60 s)
}

function seedCanned(w: any) {
  w.h.exec.handler = null // the fake's own tail / sh: a spawn is counted either way
  w.h.git.handler = () => ({ exitCode: 1, stdout: '' })
  w.h.files.set(`${L}/ledger.jsonl`, '{"ts":1,"model":"haiku","in":1,"out":1}\n'.repeat(LEDGER_LINES))
  w.h.files.set('/p/templates/thread.md', '# {{id}}')
  w.h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  w.h.files.set(`${L}/desk/notify-seen.json`, JSON.stringify({ keys: Array.from({ length: 300 }, (_, i) => `k${i}`) })) // the toast baseline file
  w.h.files.set(`${L}/desk/inbox.jsonl`, Array.from({ length: 200 }, (_, i) => JSON.stringify({ ts: 1000 + i, from: `t${(i % 12) + 1}`, kind: i % 5 ? 'report' : 'ask', text: `row ${i}` })).join('\n') + '\n') // deliveries
  for (let i = 1; i <= 60; i++) w.h.files.set(`${L}/threads/t${i}/notes.md`, `notes ${i}\n`)
  w.h.files.set(`${L}/agents-live.json`, JSON.stringify({ at: w.now, rows: [] })) // the sessions snapshot of a running desk (the sweep keeps it fresh)
}
const reset = () => {
  resetLocks(); resetAgentsMemo(); resetJobTick(); resetGitHooksSoon(); resetViewCache(); resetDoctorRows(); resetSnapshotMemo(); resetPhases(); resetSnaps(); resetRenderMemo()
}

async function measureRender($: any, on: any, surface: (typeof SURFACES)[number]) {
  reset()
  let cur = zero()
  const hook = (ev: string, fn: any) =>
    on(ev, (a: any, e: any) => {
      if (ev === 'fs.read') cur.read++
      else if (ev === 'fs.write') cur.write++
      else if (ev === 'fs.exists') cur.exists++
      else if (ev === 'fs.stat') cur.stat++
      else if (ev === 'fs.list') cur.list++
      else if (ev === 'process.run') (FILE_HELPERS.has(e.argv[0]) ? (cur.helpers++, 0) : cur.spawns.push(e.argv.slice(0, 3).join(' ').slice(0, 60)))
      if (ev.startsWith('fs.')) cur.paths.push(`${ev.slice(3)} ${String(e.path ?? '').replace('/h/.lean-agent/', '').replace(/\/(t|g|j)\d[\w-]*(\/|$)/g, '/N$2')}`)
      return fn(a, e)
    })
  const w = await bigWorld(fakeHost, 2000, hook)
  seedCanned(w)
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  cur = zero()
  await $.session.start({ cwd: '/h/lean-agent-desk', surface, isInteractive: true } as any)
  await seedDoctor(w.h, ROOT)
  const out: Record<string, Counts> = {}
  out['session start'] = cur
  cur = zero()
  const ui = await $.ui.mount({ ...PANE, surface } as any)
  await ui.find({ type: 'Text', text: /./ })
  out['first render (mount)'] = cur
  await openToolbar(ui)
  cur = zero()
  await ui.press({ key: 'ack-all' }) // a state change: the press drops the view cache, the render builds the view again
  await ui.find({ type: 'Text', text: /./ })
  out['render after a state change'] = cur
  await ui.unmount()
  return out
}

for (const surface of SURFACES) {
  test(`ui.render of the pane (${surface}) in the big canned desk: no process, a bounded number of file operations, no listing of the thread folders`, { timeoutMs: 120_000 }, async ($, on) => {
    const out = await measureRender($, on, surface)
    ;(globalThis as any).console?.log(`render-path ${surface} (canned desk)\n${Object.entries(out).map(([k, c]) => row(k, c)).join('\n')}`)
    for (const [k, c] of Object.entries(out)) {
      const top = new Map<string, number>()
      for (const p of c.paths) top.set(p, (top.get(p) ?? 0) + 1)
      ;(globalThis as any).console?.log(`  ${k} top: ${[...top].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([p, n]) => `${n}x ${p}`).join(' | ')}`)
    }
    const m = out['first render (mount)']!
    const p = out['render after a state change']!
    expect([m.spawns, p.spawns]).toEqual([[], []])
    expect(fsTotal(m)).toBeLessThanOrEqual(CEIL.mount.fs)
    expect(fsTotal(p)).toBeLessThanOrEqual(CEIL.press.fs)
    expect(m.list).toBeLessThanOrEqual(CEIL.mount.lists)
    expect(p.list).toBeLessThanOrEqual(CEIL.press.lists)
  })
}

// the same desk, the view build in its phases on a counting host (no engine: the timer's cached render and its refresh cannot be driven through $.ui in a spec)
const settle = async (m: ReturnType<typeof counting>) => {
  let last = -1
  for (let i = 0; i < 100; i++) {
    const n = m.ops.read + m.ops.stat + m.ops.list + m.ops.exists + m.ops.write
    if (n === last) return
    last = n
    await new Promise(r => (globalThis as any).setTimeout(r, 20))
  }
}
const snap = (m: ReturnType<typeof counting>): Counts => ({ ...zero(), spawns: m.ops.runs.filter(a => !FILE_HELPERS.has(a[0]!)).map(a => a.slice(0, 3).join(' ').slice(0, 60)), helpers: m.ops.runs.filter(a => FILE_HELPERS.has(a[0]!)).length, read: m.ops.read, stat: m.ops.stat, list: m.ops.list, exists: m.ops.exists, write: m.ops.write })

async function phases(folders: number) {
  reset()
  const w = await bigWorld(fakeHost, folders)
  seedCanned(w)
  const m = counting(w.h.host)
  const out: Record<string, Counts> = {}
  const lap = async (name: string, f: () => Promise<unknown>) => {
    m.reset()
    await f()
    await settle(m)
    out[name] = snap(m)
  }
  await lap('tick: warm usage + toast baseline', async () => { await warmUsage(m.host); await notifyTick(m.host, () => undefined) })
  await lap('cold build (mount)', async () => { resetViewCache(); await loadViewCached(m.host, true) })
  await lap('cached render (timer, under 8 s)', async () => { w.h.clock.t += 5_000; await loadViewCached(m.host, false) })
  await lap('refresh (timer, view 9 s old)', async () => { w.h.clock.t += 9_000; await loadViewCached(m.host, false) })
  await lap('after a state change (press)', async () => { resetViewCache(); await loadViewCached(m.host, true) })
  return out
}

test('the view build of the pane in phases: cached render, timer refresh, state change; the same with 200 folders as with 2000', { timeoutMs: 120_000 }, async () => {
  const big = await phases(2000)
  const small = await phases(200)
  ;(globalThis as any).console?.log(`render-path view phases (canned desk, 2000 folders / 200 folders)\n${Object.entries(big).map(([k, c]) => `${row(k, c)}  (200: ${fsTotal(small[k]!)})`).join('\n')}`)
  const c = big['cached render (timer, under 8 s)']!
  const r = big['refresh (timer, view 9 s old)']!
  const s = big['after a state change (press)']!
  for (const [k, v] of Object.entries(big)) expect([k, k.startsWith('tick') ? v.spawns.filter(s => !s.startsWith('tail ')) : v.spawns]).toEqual([k, []]) // (the 15 s tick owns the one usage read)
  expect(fsTotal(c)).toBeLessThanOrEqual(CEIL.cached.fs)
  expect(fsTotal(r)).toBeLessThanOrEqual(CEIL.refresh.fs)
  expect(fsTotal(s)).toBeLessThanOrEqual(CEIL.press.fs)
  expect(fsTotal(big['cold build (mount)']!)).toBeLessThanOrEqual(CEIL.press.fs)
  expect(r.list).toBeLessThanOrEqual(CEIL.refresh.lists)
  for (const k of Object.keys(big)) expect(fsTotal(big[k]!)).toBeLessThanOrEqual(fsTotal(small[k]!) + 2) // independent of the number of thread folders
})

test('a render with NO sessions snapshot asks for one refresh: one detached sh and nothing else', { timeoutMs: 60_000 }, async () => {
  reset()
  const w = await bigWorld(fakeHost, 200)
  seedCanned(w)
  w.h.files.delete(`${L}/agents-live.json`)
  const m = counting(w.h.host)
  m.reset()
  await loadViewCached(m.host, true)
  expect(snap(m).spawns.map(s => s.split(' ')[0])).toEqual(['sh'])
})

test('a render on a big ledger after the window rolled (another key) shows the newest snapshot of the usage, never an empty one; a plain build still reads the ledger itself', { timeoutMs: 60_000 }, async () => {
  reset()
  const w = await bigWorld(fakeHost, 200)
  seedCanned(w)
  const row = JSON.stringify({ ts: w.now - 1000, role: 'thread', tN: 't1', model: 'x', in: 10, usd: 0 }) + '\n'
  w.h.files.set(`${L}/ledger.jsonl`, row.repeat(40_000)) // over RENDER_READ_MAX
  const m = counting(w.h.host)
  const warm = await rowsSinceX(m.host, 0) // the tick's read (a plain host: one tail)
  expect(warm.rows.length).toBe(40_000)
  const tally = { ops: 0, hits: 0, steps: [] }
  const rh = renderHost(m.host, tally, true)
  expect((await rowsSinceX(rh, 1)).rows.length).toBe(40_000) // another key: the newest snapshot, not []
  m.reset()
  await rowsSinceX(rh, 2)
  expect(snap(m).spawns).toEqual([]) // and no process from the render's host
})

test('the slow log names the render: the whole call and its dearest step, with the unattributed remainder named', () => {
  resetPhases()
  const t = Date.now()
  noteRender('render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s)', t - 1100, t)
  expect(phaseOf(t - 1200, t + 10, 0, 540, 'ui.render')).toBe('render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s), rest: 20 file ops')
  expect(phaseOf(t - 1200, t + 10, 0, 520, 'ui.render')).toBe('render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s)')
  resetPhases()
  expect(phaseOf(t, t + 10, 0, 130, 'ui.render')).toBe('render view: 130 file ops') // no step label at all: still the file operations of the call
})
