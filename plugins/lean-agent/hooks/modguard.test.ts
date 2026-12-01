// The error boundary and hook timer (boundary.tsx), the mod's error log (modlog.ts), the heartbeat (heartbeat.ts) and the late start of a module the engine
// loaded after the session began (register.tsx lateStart).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { deskBashOk } from './guard'
import { caught as rawCaught, hooked as rawHooked, setBoundaryEnv, settleLog, timed } from './boundary'
import type { BoundaryEnv } from './boundary'
// (the log is written after the hook has answered: the specs wait for it)
const hooked = async (event: string, $: any, e: any, body: () => any) => {
  try {
    return await rawHooked(event, $, e, body)
  } finally {
    await settleLog()
  }
}
const caught = async (event: string, $: any, e: any, next: any, onFail?: () => any) => {
  try {
    return await rawCaught(event, $, e, next, onFail)
  } finally {
    await settleLog()
  }
}
import { LOG_CAP, MOD_ERRORS, newestHalf, resetModLog, sess } from './modlog'
import { BEAT_EVERY_MS, HEARTBEAT_DIR, beat, pruneHeartbeats, resetHeartbeat } from './heartbeat'
import { resetLocks } from './threads'
import { resetViewCache } from './view'
import { tracked } from './slowphase'

const L = '/h/.lean-agent'
const LOG = MOD_ERRORS('/h')

// the boundary talks to the engine's `$` only through hostOf($): a `$` made of the fake host's engine ops
function env(clock: { t: number }, told: string[] = []): BoundaryEnv {
  return { sid: () => 'S-1234567', version: '9.9.9', veryslow: ({ event, ms }) => void told.push(`${event} ${Math.round(ms / 1000)}`), now: () => clock.t }
}
function dollar(h: ReturnType<typeof fakeHost>) {
  return {
    fs: { read: async (p: string) => h.host.fs.read(p), write: async (p: string, t: string) => h.host.fs.write(p, t), exists: async (p: string) => h.host.fs.exists(p), list: async (p: string) => h.host.fs.list(p), stat: async (p: string) => h.host.fs.stat(p) },
    process: { run: async (argv: string[], init?: any) => h.host.process.run(argv, init) },
    env: { get: async () => '/h' },
    clock: { now: async () => h.clock.t, sleep: async () => undefined },
    store: { get: async (k: string) => h.host.store.get(k), set: async (k: string, v: unknown) => h.host.store.set(k, v) },
  }
}
const log = (h: ReturnType<typeof fakeHost>) => String(h.files.get(LOG) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
function fresh() {
  resetModLog()
  resetHeartbeat()
  const h = fakeHost(null)
  h.clock.t = 10 * 86_400_000
  const clock = { t: 0 }
  const told: string[] = []
  setBoundaryEnv(env(clock, told))
  return { h, $: dollar(h) as any, clock, told }
}

test('a hook that throws is recorded (event, message, 5 stack lines, version, session) and handed on; its .catch answers with the hooks beneath', async () => {
  const { h, $ } = fresh()
  const e = { tool: 'Read' }
  const err = new Error('boom at /h/secret/file.ts')
  let thrown: unknown
  await hooked('turn.start', $, e, async () => { throw err }).catch(x => { thrown = x })
  expect(thrown).toBe(err) // the engine runs the hook's .catch with it
  const rec = log(h)
  expect(rec.length).toBe(1)
  expect(rec[0]).toMatchObject({ kind: 'error', sid: 'S-1234567', event: 'turn.start', version: '9.9.9', message: 'boom at ~/secret/file.ts' }) // (the home folder is ~)
  expect(rec[0].stack.length).toBeGreaterThan(0)
  expect(rec[0].stack.length).toBeLessThanOrEqual(5)
  expect(sess.errors).toBe(1)
  expect(sess.lastError).toBe('turn.start: boom at ~/secret/file.ts')
  // the .catch: the same error is not written twice, and the answer is next(e)
  const next: any = (x: unknown) => ({ answered: x })
  next.error = { kind: 'throw', message: 'boom at /h/secret/file.ts' }
  next.called = false
  expect(await caught('turn.start', $, e, next)).toEqual({ answered: e })
  expect(log(h).length).toBe(1)
  // a hook that had called next: that answer stands, nothing runs twice
  const done: any = () => 'replayed'
  done.error = { kind: 'throw', message: 'later' }
  done.called = true
  expect(await caught('prompt.submit', $, e, done)).toBe('replayed')
  expect(log(h).length).toBe(2)
})

test('the answers of a failed hook: a lean_* tool gets its own error text, a command a text, a guard its deny; the engine\'s own timeout is recorded', async () => {
  const { h, $ } = fresh()
  const next: any = () => 'beneath'
  next.called = false
  next.error = { kind: 'throw', message: 'x' }
  const tool: any = await caught('tool.call:lean_doctor', $, { tool: 'mcp__lean-agent__lean_doctor' }, next)
  expect(tool.isError).toBe(true)
  expect(tool.result).toContain('lean_doctor failed inside the mod')
  expect(tool.result).toContain('/reload-plugins --force')
  expect((await caught('command.run:lean-agent-setup', $, {}, next) as any).text).toContain('the command failed inside the mod')
  expect(await caught('tool.call', $, { tool: 'Bash' }, next, () => ({ deny: 'lean-agent guard failed' }))).toEqual({ deny: 'lean-agent guard failed' }) // fails CLOSED
  expect(await caught('tool.call:Bash', $, { tool: 'Bash' }, next)).toBe('beneath')
  const slow: any = () => 'beneath'
  slow.called = false
  slow.error = { kind: 'timeout', budget: 5000, message: 'next rejected' }
  await caught('prompt.submit', $, {}, slow)
  const last = log(h).at(-1)
  expect(last.message).toContain("the prompt.submit hook outran the engine's time budget for this hook")
  expect(last.message).not.toMatch(/\d+ ?ms/) // (the grace the handler runs under, 5000 here, is not the budget the hook outran: no number is printed)
  expect(last.message).toContain('next rejected')
  expect(last.kind).toBe('error')
})

test('a hook over 2 s is recorded as slow, over 10 s the desk is told ONCE per session; a tool call waiting for the tool is never timed', async () => {
  const { h, $, clock, told } = fresh()
  await hooked('prompt.submit', $, {}, async () => { clock.t += 1_500 })
  expect(log(h).length).toBe(0)
  await hooked('turn.complete', $, {}, async () => { clock.t += 3_000 })
  expect(log(h).at(-1)).toMatchObject({ kind: 'slow', event: 'turn.complete', ms: 3000 })
  expect(sess.slow).toBe(1)
  expect(sess.slowestMs).toBe(3000)
  expect(told).toEqual([])
  await hooked('prompt.submit', $, {}, async () => { clock.t += 14_000 })
  expect(told).toEqual(['prompt.submit 14'])
  await hooked('prompt.submit', $, {}, async () => { clock.t += 15_000 })
  expect(told).toEqual(['prompt.submit 14']) // once
  expect(sess.slow).toBe(3)
  await hooked('tool.call:Bash', $, { tool: 'Bash' }, async () => { clock.t += 60_000 })
  await hooked('session.compact', $, {}, async () => { clock.t += 60_000 })
  await hooked('command.run:lean-agent-setup', $, {}, async () => { clock.t += 60_000 })
  expect(sess.slow).toBe(3)
  expect(log(h).length).toBe(3)
  // 1.0.43: a WAITING tool (lean_run: a test run or a CI check, the desk's loop is free while it waits for its child process) is no slow record at all: not logged, not counted, no notice
  await hooked('tool.call:lean_run', $, { tool: 'mcp__lean-agent__lean_run' }, async () => { clock.t += 30_000 })
  expect(log(h).length).toBe(3)
  expect(sess.slow).toBe(3)
  // a DESK tool that holds the desk for 10 s or more IS counted (1.0.41: none runs a heavy step, it starts a job) and names what ran: 'lean_doctor worktrees'
  await hooked('tool.call:lean_doctor', $, { tool: 'mcp__lean-agent__lean_doctor', action: 'worktrees' }, async () => { clock.t += 30_000 })
  expect(log(h).at(-1)).toMatchObject({ kind: 'slow', tool: 'lean_doctor', what: 'lean_doctor worktrees', ms: 30000 })
  expect(sess.slow).toBe(4)
  // a timer is named too: 'timer 10s #10 = first-turn watch'
  await timed({ sid: () => 's', version: 'v', veryslow: () => undefined, now: () => clock.t }, $, 'timer 10s #10', async () => { clock.t += 2_500 }, 'first-turn watch')
  await settleLog()
  expect(log(h).at(-1)).toMatchObject({ kind: 'slow', event: 'timer 10s #10', what: 'timer 10s #10 = first-turn watch' })
})

test('no more than 20 records a minute: the rest is counted and the next minute\'s first record names it; the file is capped at 200 KB (the newest half stays)', async () => {
  const { h, $ } = fresh()
  for (let i = 0; i < 25; i++) await hooked('turn.start', $, {}, async () => { throw new Error(`e${i}`) }).catch(() => undefined)
  expect(log(h).length).toBe(20)
  expect(sess.errors).toBe(25) // counted whether written or not
  h.clock.t += 61_000
  await hooked('turn.start', $, {}, async () => { throw new Error('later') }).catch(() => undefined)
  expect(log(h).at(-1)).toMatchObject({ message: 'later', dropped: 5 })
  // rotation: a file over the cap keeps its newest half and the new record
  const big = Array.from({ length: 1500 }, (_, i) => JSON.stringify({ ts: i, kind: 'error', n: i, pad: 'x'.repeat(150) })).join('\n') + '\n'
  expect(big.length).toBeGreaterThan(LOG_CAP)
  h.files.set(LOG, big)
  h.clock.t += 61_000
  await hooked('turn.start', $, {}, async () => { throw new Error('after rotation') }).catch(() => undefined)
  const text = String(h.files.get(LOG))
  expect(text.length).toBeLessThan(LOG_CAP / 2 + 2_000)
  expect(text.trimEnd().split('\n').at(-1)).toContain('after rotation')
  expect(text).toContain('"n":1499') // the newest rows are the ones kept
  expect(text).not.toContain('"n":3,')
  expect(newestHalf(big).length).toBeLessThanOrEqual(LOG_CAP / 2)
  expect(h.files.get(LOG)).not.toContain('secret')
})

test('the heartbeat: written at session start, then at most once per 30 s, with role, cwd, version, last event and the error counters; only desk and thread write', async () => {
  const { h } = fresh()
  const host = h.host
  const base = { sid: 'S-1234567', role: 'desk', cwd: '/h/lean-agent-desk', version: '9.9.9' }
  expect(await beat(host, { ...base, event: 'session.start', force: true })).toBe(true)
  const file = `${HEARTBEAT_DIR('/h')}/S-1234567.json`
  const first = JSON.parse(String(h.files.get(file)))
  expect(first).toMatchObject({ role: 'desk', cwd: '/h/lean-agent-desk', version: '9.9.9', lastEvent: 'session.start', errors: 0, lastError: '' })
  const writes = h.writes.length
  h.clock.t += 10_000
  expect(await beat(host, { ...base, event: 'prompt.submit' })).toBe(false)
  h.clock.t += BEAT_EVERY_MS
  expect(await beat(host, { ...base, event: 'tool.call' })).toBe(true)
  expect(h.writes.length - writes).toBe(1) // (one file write for the beat that was due, none for the one 10 s after the first)
  expect(JSON.parse(String(h.files.get(file)))).toMatchObject({ lastEvent: 'tool.call' })
  sess.errors = 2
  sess.lastError = 'turn.start: boom'
  h.clock.t += BEAT_EVERY_MS
  await beat(host, { ...base, event: 'turn.complete' })
  expect(JSON.parse(String(h.files.get(file)))).toMatchObject({ errors: 2, lastError: 'turn.start: boom' })
  expect(await beat(host, { ...base, role: 'plain', event: 'x', force: true })).toBe(false)
  expect(await beat(host, { ...base, sid: '../x', event: 'x', force: true })).toBe(false)
  expect(h.files.has(`${HEARTBEAT_DIR('/h')}/../x.json`)).toBe(false)
})

test('heartbeat files older than 2 days are removed at session start; fresh ones and files that are not ours stay', async () => {
  const { h } = fresh()
  const D = HEARTBEAT_DIR('/h')
  h.files.set(`${D}/old-session-1.json`, JSON.stringify({ ts: h.clock.t - 3 * 86_400_000 }))
  h.files.set(`${D}/new-session-1.json`, JSON.stringify({ ts: h.clock.t - 3_600_000 }))
  h.files.set(`${D}/notes.json`, 'not json')
  h.files.set(`${D}/readme.txt`, 'x')
  expect(await pruneHeartbeats(h.host)).toBe(1)
  expect([...h.files.keys()].filter(k => k.startsWith(D)).sort()).toEqual([`${D}/new-session-1.json`, `${D}/notes.json`, `${D}/readme.txt`])
})

// ---- a module loaded late: the first hook starts the session ------------------------------------------------------------------------------
test('a module the engine loaded LATE (no session.start): the first hook registers the commands and opens the desk pane, once', { timeoutMs: 20_000 }, async ($, on) => {
  resetLocks()
  resetViewCache()
  resetModLog()
  resetHeartbeat()
  const h = fakeHost(on)
  h.clock.t = 10 * 86_400_000
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  const commands: string[] = []
  const opened: string[] = []
  on('prompt.submit', (_: any, e: any) => e)
  on('session.id', () => ({ value: 'S-LATE-1234' }) as any)
  on('session.cwd', () => ({ value: '/h/lean-agent-desk' }) as any)
  on('session.root', () => ({ value: '/h/lean-agent-desk' }) as any)
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('command.register', (_: any, e: any) => { commands.push(e.name); return { value: undefined } as any })
  on('ui.open', (_: any, e: any) => { opened.push(e.id); return { value: undefined } as any })
  await $.prompt.submit({ text: 'hello', origin: { kind: 'composer' } } as any) // the very first thing this mod sees
  expect(commands.sort()).toEqual(['lean-agent', 'lean-agent-feedback', 'lean-agent-restart-desk', 'lean-agent-setup'])
  expect(opened.filter(id => /lean-agent|Pane|pane/i.test(id)).length).toBe(1)
  expect(h.files.has(`${HEARTBEAT_DIR('/h')}/S-LATE-1234.json`)).toBe(true)
  const beatFile = JSON.parse(String(h.files.get(`${HEARTBEAT_DIR('/h')}/S-LATE-1234.json`)))
  expect(beatFile).toMatchObject({ role: 'desk', cwd: '/h/lean-agent-desk', lastEvent: 'prompt.submit' })
  await $.prompt.submit({ text: 'and again', origin: { kind: 'composer' } } as any)
  expect(commands.length).toBe(4) // registered once
  expect(opened.filter(id => /lean-agent|Pane|pane/i.test(id)).length).toBe(1) // opened once
})

test('strict mode lets the desk run the plugin\'s own diagnose script and nothing else with node', () => {
  const ok = (c: string) => deskBashOk(c)
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/1.0.39/scripts/diagnose.mjs --session 11111111-aaaa-bbbb-cccc-222222222222')).toBe(true)
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/1.0.39/scripts/diagnose.mjs')).toBe(true)
  expect(ok('node /work/lean-agent/plugins/lean-agent/scripts/diagnose.mjs --session abcdef12')).toBe(true)
  expect(ok('node /tmp/x/scripts/diagnose.mjs')).toBe(false) // not a lean-agent folder
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/1.0.39/scripts/../hooks/x.mjs')).toBe(false)
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/1.0.39/scripts/diagnose.mjs --session ../x')).toBe(false)
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/1.0.39/scripts/diagnose.mjs --other')).toBe(false)
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/1.0.39/scripts/diagnose.mjs; rm -rf /')).toBe(false)
  expect(ok('node -e "1"')).toBe(false)
  expect(ok('node /h/.claude/plugins/cache/acme/lean-agent/../evil/lean-agent/scripts/diagnose.mjs')).toBe(false)
})

test('1.0.43: a slow record names the phase (the longest process or step that overlapped it) and the budget of its handler; a waiting tool leaves none', async () => {
  const { h, $, clock } = fresh()
  await hooked('session.start', $, {}, async () => {
    await tracked('process claude agents', new Promise(r => (globalThis as any).setTimeout(r, 120)))
    clock.t += 5_300
  })
  const rec = log(h).at(-1)
  expect(rec).toMatchObject({ kind: 'slow', event: 'session.start', ms: 5300, budget: 300 })
  expect(rec.phase).toMatch(/^process claude agents 0\.\d s$/)
  await timed({ sid: () => 's', version: 'v', veryslow: () => undefined, now: () => clock.t }, $, 'timer 10s #12', async () => { clock.t += 4_330 }, 'checkpoint restart')
  await settleLog()
  expect(log(h).at(-1)).toMatchObject({ kind: 'slow', what: 'timer 10s #12 = checkpoint restart', budget: 100 })
  const n = log(h).length
  await hooked('tool.call:lean_run', $, { tool: 'mcp__lean-agent__lean_run', ci: {} }, async () => { clock.t += 37_610 })
  expect(log(h).length).toBe(n)
})
