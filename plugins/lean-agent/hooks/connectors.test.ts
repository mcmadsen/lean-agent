// 1.0.43: the claude.ai connectors are PER THREAD. A connector's deferred tool-name list is in the context of EVERY request of a session that has them on (docs/mcp.md has the sizes);
// 1.0.39 to 1.0.42 switched them on for every thread, so a one-step lite thread and the selftest probe paid for the list too (the probe cost 44875 usage tokens against a cap of 40000).
// These specs: the switch each thread's start carries (flag, settings file, record, reply, list), what asks for a connector, the config, restart and resume, and the guard's answer to a
// connector asked for later. The selftest's own cases (thread-env, cap) are in selftest.test.ts.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide } from './guard'
import { leanThread, resetLocks } from './threads'
import { CONNECTORS_ENV, THREAD_ENV, threadSettings, threadSpawn, threadSpawnArgv } from './leantools'
import { connectorModeOf, connectorsAmong, connectorsOffText, connectorsText, readConnectors } from './connectorrec'
import { requestedConnectors, threadConnectors } from './connectors'
import { mcpScopeRows } from './mcpscope'
import { REGISTRY } from './configkeys'

const L = '/h/.lean-agent'
const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = '/p'

function setup() {
  resetLocks()
  const h = fakeHost(null)
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}\n<!-- profile -->\nRequested for you: {{loaded}}\n<!-- /profile -->\nrest')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' }, other: { path: '/r/other' } }))
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { plugins: 'all', skills: 'all' } }))
  const state = { rows: [] as any[] }
  h.claude.handler = (a: string[]) => (a[0] === '--bg' ? { exitCode: 0, stdout: `started ${SID}\n` } : a[0] === 'agents' ? { exitCode: 0, stdout: JSON.stringify(state.rows) } : { exitCode: 0, stdout: '' })
  const call = (i: any) => leanThread(h.host, ROOT, i)
  const claude = (v: unknown) => h.files.set('/h/.claude.json', JSON.stringify(v))
  const profile = (project: string, p: unknown) => h.files.set(`${L}/${project}/profile.json`, JSON.stringify(p))
  const config = (c: unknown) => h.files.set(`${L}/config.json`, JSON.stringify(c))
  const bg = () => h.calls.filter(c => c.argv[0] === 'claude' && c.argv[1] === '--bg')
  return { h, call, claude, profile, config, bg, state }
}
// what the start carried: the value of the switch in its --settings flag ('' = no flag)
const flag = (c: { argv: string[] }): string => {
  const at = c.argv.indexOf('--settings')
  return at < 0 ? '' : String(JSON.parse(c.argv[at + 1]!).env[CONNECTORS_ENV])
}
const settingsOf = (h: ReturnType<typeof setup>['h'], id: string) => JSON.parse(h.files.get(`${L}/threads/${id}/.claude/settings.json`)!).env[CONNECTORS_ENV]
// the account has this connector connected (~/.claude.json) and one plain server of the user's
const ACCOUNT = { mcpServers: { 'acme-docs': { type: 'http', url: 'https://docs.example.com/mcp' } }, claudeAiMcpEverConnected: ['claude.ai Acme Metrics'] }

test('connectors per thread: a thread that asks for none starts with the switch false in the flag, the settings file and its record, and the reply says so', async () => {
  const { h, call, bg, claude } = setup()
  claude(ACCOUNT)
  const r = await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(r.ok).toBe(true)
  expect(flag(bg()[0]!)).toBe('false')
  expect(settingsOf(h, 't1')).toBe('false')
  expect(r.text).toContain('connectors: off (none requested)')
  expect(await readConnectors(h.host, '/h', 't1')).toMatchObject({ on: false, names: [], mode: 'auto', why: 'none-requested' })
  expect(bg()[0]!.env).toBeUndefined() // (no spawn env: the --settings layer is what was checked live)
  // the thread tool schema budget is at its cap: the decision is made from what a thread already carries, no new parameter
  expect(THREAD_ENV[CONNECTORS_ENV]).toBe('false')
  expect(threadSettings().env[CONNECTORS_ENV]).toBe('false')
  expect(JSON.parse(threadSpawnArgv()[1]!).env[CONNECTORS_ENV]).toBe('false')
  expect(JSON.parse(threadSpawnArgv(true)[1]!).env[CONNECTORS_ENV]).toBe('true')
})

test('connectors per thread: the project profile.mcp naming a connector gets it (true, and the reply names it); a profile naming only a plain server does not', async () => {
  const { h, call, bg, claude, profile } = setup()
  claude(ACCOUNT)
  profile('app', { mcp: ['claude_ai_Acme'] })
  const on = await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(flag(bg()[0]!)).toBe('true')
  expect(settingsOf(h, 't1')).toBe('true')
  expect(on.text).toContain('connectors: on (requested: claude_ai_Acme)')
  profile('other', { mcp: ['acme-docs'] }) // a user-scope server, not one of the account's connectors
  const off = await call({ action: 'new', title: 'b', text: 'brief', project: 'other' })
  expect(flag(bg()[1]!)).toBe('false')
  expect(off.text).toContain('connectors: off (none requested)')
  // the display name of a connector the account has connected, as the profile writes it
  profile('other', { mcp: ['acme-metrics'] })
  await call({ action: 'new', title: 'c', text: 'brief', project: 'other' })
  expect(flag(bg()[2]!)).toBe('true')
})

test('connectors per thread: needs naming a connector, and an allow-mcp line of the brief naming one, each give a thread the connectors', async () => {
  const { h, call, bg, claude } = setup()
  claude(ACCOUNT)
  const needs = await call({ action: 'new', title: 'a', text: 'brief', needs: ['acme-metrics'] })
  expect(flag(bg()[0]!)).toBe('true')
  expect(needs.text).toContain('connectors: on (requested: acme-metrics)')
  const brief = await call({ action: 'new', title: 'b', text: 'check the logs\nallow-mcp: claude_ai_Acme' })
  expect(flag(bg()[1]!)).toBe('true')
  expect(settingsOf(h, 't2')).toBe('true')
  expect(brief.text).toContain('connectors: on (requested: claude_ai_Acme)')
  const plain = await call({ action: 'new', title: 'c', text: 'check\nallow-mcp: acme-docs', needs: ['acme-docs'] }) // (a plain server)
  expect(flag(bg()[2]!)).toBe('false')
  expect(plain.text).toContain('connectors: off (none requested)')
})

test('connectors per thread: only a connector\'s own spelling or one the account has connected asks for connectors; a server, a plugin, lean-agent itself or a typo does not', async () => {
  const { h, claude } = setup()
  expect(await requestedConnectors(h.host, '/h', ['acme-metrics', 'claude_ai_Acme', 'claude.ai Gmail', 'Claude-AI-Mail'])).toEqual(['claude_ai_Acme', 'claude.ai Gmail', 'Claude-AI-Mail']) // no file: the spelling alone
  claude(ACCOUNT)
  expect(await requestedConnectors(h.host, '/h', ['acme-docs', 'acme-metrics', 'Acme Metrics', 'lean-agent', 'nothing-known'])).toEqual(['acme-metrics', 'Acme Metrics'])
  expect(await connectorsAmong(h.host, ['Acme Metrics', 'acme-docs', 'claude.ai Gmail'], '/h')).toEqual(['Acme Metrics', 'claude.ai Gmail'])
  expect(await requestedConnectors(h.host, '/h', ['plugin:figma:figma', 'figma'])).toEqual([]) // (a plugin, however it is named)
})

test('connectors per thread: config threads.connectors on gives every thread the connectors, off gives none (a request is said to be not given)', async () => {
  const { h, call, bg, claude, config, profile } = setup()
  claude(ACCOUNT)
  expect(connectorModeOf({ threads: { connectors: 'on' } })).toBe('on')
  expect(connectorModeOf({ 'threads.connectors': 'off' })).toBe('off')
  expect(connectorModeOf({ threads: { connectors: 'nonsense' } })).toBe('auto')
  expect(connectorModeOf({})).toBe('auto')
  config({ threads: { plugins: 'all', skills: 'all', connectors: 'on' } })
  const on = await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(flag(bg()[0]!)).toBe('true')
  expect(settingsOf(h, 't1')).toBe('true')
  expect(on.text).toContain('connectors: on (config threads.connectors on: every thread)')
  config({ threads: { plugins: 'all', skills: 'all', connectors: 'off' } })
  profile('app', { mcp: ['claude_ai_Acme'] })
  const off = await call({ action: 'new', title: 'b', text: 'brief', project: 'app' })
  expect(flag(bg()[1]!)).toBe('false')
  expect(settingsOf(h, 't2')).toBe('false')
  expect(off.text).toContain('connectors: off (config threads.connectors off; requested: claude_ai_Acme, not given)')
  const e = REGISTRY.find(x => x.key === 'threads.connectors')!
  expect([e.default, e.type, [...(e.values ?? [])]]).toEqual(['auto', 'enum', ['auto', 'on', 'off']])
})

test("connectors per thread: the user's own refusal stands (no flag, never true), and the decision function says so", async () => {
  const { h, claude } = setup()
  claude(ACCOUNT)
  h.files.set('/h/.claude/settings.json', JSON.stringify({ disableClaudeAiConnectors: true }))
  const c = await threadConnectors(h.host, '/h', ['claude_ai_Acme'])
  expect(c).toMatchObject({ on: false, userOff: true })
  expect((await threadSpawn(h.host, '/h', true)).argv).toEqual([])
  expect(connectorsText({ on: false, names: [], mode: 'auto', why: 'user-off' })).toContain('your own ~/.claude/settings.json turns connectors off')
})

test('restart recomputes the switch from the thread\'s current needs; a resume carries no flag at all (the session keeps what its start gave it)', async () => {
  const { h, call, bg, claude, state } = setup()
  claude(ACCOUNT)
  await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(flag(bg()[0]!)).toBe('false')
  // restart with needs naming a connector: the new session asks for it
  const re = await call({ action: 'restart', tN: 't1', needs: ['claude_ai_Acme'] })
  expect(re.ok).toBe(true)
  expect(flag(bg().at(-1)!)).toBe('true')
  expect(settingsOf(h, 't1')).toBe('true')
  expect(re.text).toContain('connectors: on (requested: claude_ai_Acme)')
  // the needs are kept: a later restart without them in the call still asks
  await call({ action: 'restart', tN: 't1' })
  expect(flag(bg().at(-1)!)).toBe('true')
  // a resume: exactly `claude --bg --resume <sid> -- <message>`, whatever the thread's start carried
  state.rows = [{ sessionId: SID, name: 't1 · a', cwd: '/h/.lean-agent/threads/t1', status: 'done', startedAt: 1 }]
  h.clock.t += 60_000
  const before = bg().length
  await call({ action: 'send', tN: 't1', text: 'one' })
  const res = bg().slice(before).filter(c => c.argv.includes('--resume'))
  expect(res).toHaveLength(1)
  expect(res[0]!.argv.slice(0, 3)).toEqual(['claude', '--bg', '--resume'])
  expect(res[0]!.argv).not.toContain('--settings')
  expect(res[0]!.argv.filter(x => x.startsWith('-') && x !== '--bg' && x !== '--resume' && x !== '--')).toEqual([])
  expect(await readConnectors(h.host, '/h', 't1')).toMatchObject({ on: true }) // (the record of the session's start is not rewritten by a resume)
})

test('a start that fails (claude --bg exits 1) leaves the record of the session that still runs', async () => {
  const { h, call, claude } = setup()
  claude(ACCOUNT)
  await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(await readConnectors(h.host, '/h', 't1')).toMatchObject({ on: false })
  h.claude.handler = (a: string[]) => (a[0] === '--bg' ? { exitCode: 1, stdout: '', stderr: 'boom' } : { exitCode: 0, stdout: '[]' })
  const re = await call({ action: 'restart', tN: 't1', needs: ['claude_ai_Acme'] })
  expect(re.ok).toBe(false)
  expect(await readConnectors(h.host, '/h', 't1')).toMatchObject({ on: false, names: [] }) // (not the decision of the start that never happened)
})

test('lean_thread list says what each start carried: "connectors: on (requested: X)" or "connectors: off (none requested)", in the short and the verbose list; lean_doctor mcp lists the starts', async () => {
  const { h, call, claude, profile } = setup()
  claude(ACCOUNT)
  profile('app', { mcp: ['claude_ai_Acme'] })
  await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  await call({ action: 'new', title: 'b', text: 'brief', project: 'other' })
  const list = (await call({ action: 'list' })).text
  expect(list).toContain('connectors: on (requested: claude_ai_Acme)')
  expect(list).toContain('connectors: off (none requested)')
  const verbose = (await call({ action: 'list', verbose: true })).text
  expect(verbose).toContain('connectors: on (requested: claude_ai_Acme)')
  expect(verbose).toContain('connectors: off (none requested)')
  const rows = (await mcpScopeRows(h.host, '/h', {})).join('\n')
  expect(rows).toContain('ENABLE_CLAUDEAI_MCP_SERVERS=false unless a thread asks for a connector')
  expect(rows).toContain('threads got: t2 false (none requested); t1 true (requested: claude_ai_Acme)')
})

test('a connector asked for LATER (a message "use Acme", an allow-mcp line for a worker) in a thread started without connectors is answered at once, with the way out; with connectors on, or for an old thread with no record, nothing is refused', async () => {
  const h = fakeHost(null, { orchestrate: true })
  h.files.set('/h/.claude.json', JSON.stringify(ACCOUNT))
  const ctx = { role: { kind: 'thread', id: 't7' } as const, cwd: '/h/.lean-agent/threads/t7' }
  const agent = (prompt: string) => ({ tool: 'Agent', subagent_type: 'lean-agent:reader-mcp', prompt })
  // no record (a thread started before 1.0.43): not judged
  expect(await decide(h.host, ctx, agent('look up\nallow-mcp: claude_ai_Acme'))).toBeNull()
  h.files.set(`${L}/threads/t7/connectors.json`, JSON.stringify({ on: false, names: [], mode: 'auto', why: 'none-requested', at: 1 }))
  const why = await decide(h.host, ctx, agent('look up\nallow-mcp: Acme Metrics'))
  expect(why).toContain('connectors are off for this thread: ask the desk to restart it with needs: Acme Metrics')
  expect(why).toContain('Report blocked to the desk')
  expect(await decide(h.host, ctx, agent('look up\nallow-mcp: claude_ai_Acme, acme-docs'))).toContain('needs: claude_ai_Acme')
  expect(await decide(h.host, ctx, agent('look up\nallow-mcp: acme-docs'))).toBeNull() // a plain server is not a connector
  expect(connectorsOffText(['a', 'b'])).toContain('needs: a, b')
  // switched off by config or by the user's own settings: a restart would not change it, and the text does not send the thread in a loop
  h.files.set(`${L}/threads/t7/connectors.json`, JSON.stringify({ on: false, names: ['claude_ai_Acme'], mode: 'off', why: 'config-off', at: 1 }))
  const cfgOff = await decide(h.host, ctx, agent('look up\nallow-mcp: claude_ai_Acme'))
  expect(cfgOff).toContain('switched off by config threads.connectors off: a restart does not change that')
  expect(cfgOff).not.toContain('ask the desk to restart')
  h.files.set(`${L}/threads/t7/connectors.json`, JSON.stringify({ on: false, names: [], mode: 'auto', why: 'user-off', at: 1 }))
  expect(await decide(h.host, ctx, agent('look up\nallow-mcp: claude_ai_Acme'))).toContain("by the user's own ~/.claude/settings.json")
  // connectors on for this thread: the worker's grant stands
  h.files.set(`${L}/threads/t7/connectors.json`, JSON.stringify({ on: true, names: ['claude_ai_Acme'], mode: 'auto', at: 1 }))
  expect(await decide(h.host, ctx, agent('look up\nallow-mcp: Acme Metrics'))).toBeNull()
})
