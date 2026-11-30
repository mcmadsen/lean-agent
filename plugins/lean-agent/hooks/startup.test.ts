// How long the mod's start takes (hooks/startup.ts, logs/startup.json) and the proof that nothing on a start path, a hook, the tool registration or the pane
// asks git or du about the worktree registry: a desk with 44 registry entries whose git answers after 2 s (fake time) starts and answers in under 1 s.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { KEEP_SESSIONS, STARTUP_FILE, WRITE_EVERY_MS, flushStartup, loopTick, phaseDone, resetStartup, startupState } from './startup'
import { resetLocks } from './threads'
import { resetViewCache } from './view'

const L = '/h/.lean-agent'
const WT = `${L}/worktrees/acme`
const PANE = { plugin: 'lean-agent', component: 'Pane', requestId: 'lean-agent', surface: 'terminal', props: { title: 'lean-agent', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const

test('phases under 50 ms are not kept, a repeat keeps the larger one; a tick that comes late records the gap', () => {
  resetStartup(1_000_000)
  phaseDone('register', 12)
  phaseDone('session.start', 900)
  phaseDone('hook:prompt.submit', 120)
  phaseDone('hook:prompt.submit', 80)
  expect(startupState().phases).toEqual({ 'session.start': 900, 'hook:prompt.submit': 120 })
  expect(loopTick(1_001_000)).toBe(0) // on time
  expect(loopTick(1_002_000)).toBe(0)
  expect(loopTick(1_052_000)).toBe(49_000) // 51 s after the last one: blocked for 49 s past its second
  expect(startupState()).toMatchObject({ maxLoopGapMs: 49_000, maxLoopGapAt: 1_052_000 })
  expect(loopTick(1_053_000)).toBe(0)
  expect(startupState().maxLoopGapMs).toBe(49_000) // the longest stays
  // a machine that slept is no busy mod: a tick 20 minutes late is not a gap
  expect(loopTick(1_053_000 + 20 * 60_000)).toBe(0)
  expect(startupState().maxLoopGapMs).toBe(49_000)
})

test('startup.json: written at the start, then at most once a minute and only when something changed; the last 20 sessions; this session\'s row is replaced, not repeated', async () => {
  const h = fakeHost(null)
  h.clock.t = 5_000_000
  resetStartup(h.clock.t)
  phaseDone('session.start', 700)
  const opts = (sid: string, force = false) => ({ sid, worktrees: async () => 44, heartbeat: 4_999_000, force })
  const file = () => JSON.parse(String(h.files.get(STARTUP_FILE('/h')))) as { sessions: any[] }
  expect(await flushStartup(h.host, opts('s-one', true))).toBe(true)
  expect(file().sessions[0]).toMatchObject({ sid: 's-one', phases: { 'session.start': 700 }, maxLoopGapMs: 0, worktrees: 44, heartbeat: 4_999_000 })
  const writes = h.writes.length
  expect(await flushStartup(h.host, opts('s-one'))).toBe(false) // nothing changed
  loopTick(Date.now())
  loopTick(Date.now() + 9_000) // a gap
  h.clock.t += 30_000
  expect(await flushStartup(h.host, opts('s-one'))).toBe(false) // changed, but not a minute yet
  expect(h.writes.length).toBe(writes)
  h.clock.t += WRITE_EVERY_MS
  expect(await flushStartup(h.host, opts('s-one'))).toBe(true)
  expect(file().sessions.length).toBe(1)
  expect(file().sessions[0].maxLoopGapMs).toBeGreaterThan(5_000)
  for (let i = 0; i < 25; i++) {
    resetStartup(h.clock.t)
    await flushStartup(h.host, opts(`s-${i}`, true))
  }
  const rows = file().sessions
  expect(rows.length).toBe(KEEP_SESSIONS)
  expect(rows.at(-1).sid).toBe('s-24')
  expect(rows.some(r => r.sid === 's-one')).toBe(false)
  expect(await flushStartup(h.host, { sid: '', worktrees: async () => 0, heartbeat: 0, force: true })).toBe(false)
})

test('44 registry entries whose git answers after 2 s: the start, every hook, the tool registration and the pane run in under 1 s and ask git and du nothing about the registry', { timeoutMs: 60_000 }, async ($, on) => {
  resetLocks()
  resetViewCache()
  const h = fakeHost(on)
  h.clock.t = 50 * 86_400_000
  h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  const paths = Array.from({ length: 44 }, (_, i) => `${WT}/w${i}`)
  const reg: Record<string, unknown> = {}
  paths.forEach((p, i) => {
    h.files.set(`${p}/.git`, `gitdir: /r/acme/.git/worktrees/w${i}`)
    h.files.set(`${p}/src.ts`, 'x')
    reg[`acme/b${i}`] = { path: p, repo: '/r/acme', branch: `b${i}`, thread: `t${i + 1}` }
    h.files.set(`${L}/threads/t${i + 1}/thread.json`, JSON.stringify({ id: `t${i + 1}`, title: 'x', project: 'acme', state: i % 2 ? 'closed' : 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  })
  h.files.set(`${L}/worktrees.json`, JSON.stringify(reg))
  h.files.set(`${L}/projects.json`, JSON.stringify({ acme: { path: '/r/acme' } }))
  h.files.set('/r/acme/.git', 'x')
  const slow = new Set([...paths, '/r/acme'])
  let registryGit = 0
  let registryDu = 0
  const slowCalls: string[] = []
  h.git.handler = a => {
    if (slow.has(String(a[1]))) {
      slowCalls.push(`git ${a.join(' ')}`)
      registryGit++
      h.clock.t += 2000 // git answers after 2 s
    }
    return { exitCode: 1, stdout: '' }
  }
  h.exec.handler = argv => {
    if (argv[0] === 'du') {
      slowCalls.push(`du ${argv.join(' ')}`)
      registryDu++
      h.clock.t += 2000
    }
    return { exitCode: 0, stdout: `1\t${argv[2]}\n` }
  }
  const reg2: string[] = []
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => { reg2.push(e.name); return { value: { tool: `mcp__lean-agent__${e.name}` } } })
  on('session.cwd', () => ({ value: '/h/lean-agent-desk' }) as any)
  on('session.root', () => ({ value: '/h/lean-agent-desk' }) as any)
  on('session.id', () => ({ value: 'S-BUSY-1234' }) as any)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  for (const ev of ['prompt.submit', 'classic.CwdChanged', 'classic.InstructionsLoaded', 'prompt.attachment', 'session.receive', 'tool.describe']) on(ev as any, (_: any, e: any) => e)
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }) as any)
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer ?? '' }))
  on('session.measure', (_: any, e: any) => ({ changed: e.changed }))
  on('tool.call', () => ({ result: 'ran' }) as any)
  const took = async (what: string, f: () => Promise<unknown>) => {
    const t0 = h.clock.t
    await f()
    expect([what, h.clock.t - t0 < 1000, h.clock.t - t0 < 1000 ? [] : slowCalls.slice(-6)]).toEqual([what, true, []]) // under 1 s of fake time: no git, no du (and what asked, when it did)
  }
  await took('session.start', () => $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any))
  expect(reg2).toContain('lean_doctor') // the tools were registered by that start
  await took('prompt.submit', () => $.prompt.submit({ text: 'hello', origin: { kind: 'composer' } } as any))
  await took('prompt.compose', () => $.prompt.compose({ model: 'sonnet', promptModel: 'sonnet', surfaces: [], tools: [], outputStyle: null, traits: [] } as any))
  await took('turn.start', () => $.turn.start({ turnId: 't1' } as any))
  await took('session.measure', () => $.session.measure({ context: { tokens: 60_000, window: 200_000, percent: 30 }, rateLimits: [], changed: ['context'] } as any))
  await took('tool.call Read', () => $.tool.call({ tool: 'Read', file_path: `${L}/threads/t1/thread.json` } as any))
  await took('tool.call Bash', () => $.tool.call({ tool: 'Bash', command: 'ls /h/.lean-agent' } as any))
  await took('tool.call lean_thread list', () => $.tool.call({ tool: 'mcp__lean-agent__lean_thread', action: 'list' } as any))
  await took('tool.call lean_doctor stats', () => $.tool.call({ tool: 'mcp__lean-agent__lean_doctor', action: 'stats' } as any))
  await took('CwdChanged', () => $.classic.CwdChanged({ old_cwd: '/h/lean-agent-desk', new_cwd: '/h/lean-agent-desk' } as any))
  await took('InstructionsLoaded', () => $.classic.InstructionsLoaded({ file_path: '/h/.lean-agent/CLAUDE.md', memory_type: 'User', load_reason: 'session_start' } as any))
  await took('prompt.attachment', () => $.prompt.attachment({ type: 'skill_listing', text: '- lean-agent:doctor: x', origin: { kind: 'engine' } } as any))
  await took('turn.complete', () => $.turn.complete({ reason: 'end_turn' } as any))
  const ui = await (async () => {
    let u: any
    await took('the pane', async () => {
      u = await $.ui.mount(PANE as any) // (the Health card's check runs here: the light one)
    })
    return u
  })()
  void ui
  expect(registryGit).toBe(0)
  expect(registryDu).toBe(0)
  // and what the start recorded: the phases, the registry's size (a file read), the heartbeat
  const rec = JSON.parse(String(h.files.get(STARTUP_FILE('/h')))) as { sessions: any[] }
  expect(rec.sessions[0]).toMatchObject({ sid: 'S-BUSY-1234', worktrees: 44 })
  expect(rec.sessions[0].heartbeat).toBeGreaterThan(0)
  expect(rec.sessions[0].maxLoopGapMs).toBe(0)
})
