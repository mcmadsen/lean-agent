// A user's MCP server (here: "acme-metrics", https://mcp.example.com/v1/mcp) must be reachable from the threads, and the doctor must say where it is
// visible: scopes, the mirror into a thread, the connectors switch, tolerant names, a 1000-tool server, the desk's refusal text.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { leanThread, resetLocks } from './threads'
import { mcpScopeProblems, mcpScopeRows, redactUrl, hostOf, nameOrHost, toolPrefix } from './mcpscope'
import { literalSecrets, mirrorFile } from './mcpmirror'
import { CONNECTORS_ENV, deskSettings, mergeDeskSettingsFile, threadSettings } from './leantools'
import { deferOutside, nameMatches } from './profile'
import { decide, parseGrants } from './guard'
import { deskMcpRefusal, mcpDecision } from './mcpgrant'
import { trimTools } from './squeeze'
import { check } from './doctor'
import { REGISTRY } from './configkeys'
import { THREAD_TOOLS } from './orchestrate'

const L = '/h/.lean-agent'
const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = '/p'
const URL = 'https://mcp.example.com/v1/mcp'
const SENTINEL = 'sentinel-token-7x9q'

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
  const bg = () => h.calls.filter(c => c.argv[0] === 'claude' && c.argv[1] === '--bg')
  return { h, call, claude, profile, bg, state }
}
// the server as `claude mcp add` stores it in the LOCAL scope of /r/app (the default scope)
const local = (def: unknown = { type: 'http', url: `${URL}?toolsets=all`, headers: { 'X-Toolsets': 'all', Authorization: 'Bearer ${ACME_TOKEN}' } }) => ({ projects: { '/r/app': { mcpServers: { 'acme-metrics': def } } } })

// ---- names -------------------------------------------------------------------------------------------------------
test('allow-mcp names are tolerant: case, - _ . and spaces, the tool prefix and the host all name the same server', () => {
  for (const spec of ['acme', 'Acme', 'ACME', 'acmehq', 'mcp__Acme__', 'mcp__Acme__search_acme_logs', 'acmehq.eu', 'mcp.acmehq.eu', ' Acme ']) expect([spec, nameMatches(spec, 'Acme')]).toEqual([spec, true])
  for (const spec of ['Acme-Metrics', 'acme_metrics', 'acme.metrics', 'acme metrics', 'ACMEMETRICS', 'mcp__acme-metrics__']) expect([spec, nameMatches(spec, 'acme-metrics')]).toEqual([spec, true])
  expect(nameMatches('claude.ai Acme', 'claude_ai_Acme')).toBe(true) // (as before)
  expect(nameMatches('acme', 'plugin_acme_acme')).toBe(true)
  // a host names a server by its registrable label only (not a sub-domain, not a label of another vendor)
  expect(nameMatches('acme.co.uk', 'acme')).toBe(true)
  for (const [spec, server] of [['github.acme.example', 'github'], ['acme.co.uk', 'co'], ['api.acme.example', 'api'], ['acme.example.com', 'acme']] as const) expect([spec, nameMatches(spec, server)]).toEqual([spec, false])
  // not too loose: a part of a word, another vendor, the tld alone
  for (const [spec, server] of [['ac', 'Acme'], ['me', 'Acme'], ['acme', 'Acmes'], ['eu', 'Acme'], ['mcp', 'Acme'], ['', 'x']] as const) expect([spec, nameMatches(spec, server)]).toEqual([spec, false])
  // host of the definition (the user wrote the URL's host, the server is called something else)
  expect(nameOrHost('mcp.example.com', { name: 'acme-metrics', url: URL })).toBe(true)
  expect(nameOrHost('example', { name: 'acme-metrics', url: URL })).toBe(true)
  expect(nameOrHost('other.example.org', { name: 'acme-metrics', url: URL })).toBe(false)
  // the guard accepts every spelling for the reader's grant
  const tool = 'mcp__Acme__search_acme_logs'
  for (const spec of ['acme', 'Acme', 'ACME', 'acmehq', 'mcp__Acme__']) expect([spec, mcpDecision({ mcp: [spec] }, tool)]).toEqual([spec, null])
  expect(mcpDecision({ mcp: ['sentry'] }, tool)).toContain('not granted')
  // the profile deferral uses the same names
  expect(deferOutside({ mcp: ['acmehq'], plugins: null, needs: [] }, tool)).toBe(false)
  expect(deferOutside({ mcp: ['sentry'], plugins: null, needs: [] }, tool)).toBe(true)
})

test('toolPrefix, redactUrl and hostOf: the prefix Claude Code gives, no query, no user info, no secret path part', () => {
  expect(toolPrefix('acme-metrics')).toBe('mcp__acme-metrics__')
  expect(toolPrefix('claude.ai Acme')).toBe('mcp__claude_ai_Acme__')
  expect(redactUrl(`${URL}?api_key=${SENTINEL}&x=1`)).toBe('https://mcp.example.com/v1/mcp?…')
  expect(redactUrl(`https://user:${SENTINEL}@mcp.example.com/v1/mcp`)).toBe('https://mcp.example.com/v1/mcp')
  expect(redactUrl(`https://mcp.example.com/${'a1b2c3d4'.repeat(6)}/mcp`)).toBe('https://mcp.example.com/…/mcp')
  expect(hostOf(`https://u:p@MCP.Example.com:8443/x`)).toBe('mcp.example.com')
  expect(redactUrl(undefined)).toBe('')
})

// ---- the connectors switch ---------------------------------------------------------------------------------------
test('the thread settings set ENABLE_CLAUDEAI_MCP_SERVERS false by default and true per thread that asks, the desk false (desk.connectors true leaves it out)', async () => {
  expect(threadSettings().env[CONNECTORS_ENV]).toBe('false') // (1.0.43: a thread that asks for a connector gets true from its start: connectors.test.ts)
  expect(deskSettings().env[CONNECTORS_ENV]).toBe('false')
  expect(deskSettings({ connectors: true }).env[CONNECTORS_ENV]).toBeUndefined()
  // the desk's file: the "false" lean-agent wrote earlier goes when the config says true; without it a user's own value stays untouched
  const { h } = setup()
  const f = '/h/lean-agent-desk/.claude/settings.json'
  h.files.set(f, JSON.stringify({ env: { [CONNECTORS_ENV]: 'false', KEEP: '1' } }))
  expect(await mergeDeskSettingsFile(h.host, f)).toBe(true)
  expect(JSON.parse(h.files.get(f)!).env[CONNECTORS_ENV]).toBe('false')
  expect(await mergeDeskSettingsFile(h.host, f, { connectors: true })).toBe(true)
  const env = JSON.parse(h.files.get(f)!).env
  expect(env[CONNECTORS_ENV]).toBeUndefined()
  expect(env.KEEP).toBe('1')
  expect(REGISTRY.find(e => e.key === 'desk.connectors')?.default).toBe(false)
  expect(REGISTRY.find(e => e.key === 'threads.mirrorMcp')?.default).toBe(true)
})

test('start and resume spawn the thread with the connectors switch in the settings flag and the env (true when it asks for a connector, false otherwise), whatever the desk has', async () => {
  const { h, call, bg, state } = setup()
  await call({ action: 'new', title: 'a', text: 'brief', project: 'app', needs: ['claude_ai_Acme'] })
  const s = bg()[0]!
  expect(s.env).toBeUndefined() // (no spawn env: the --settings layer is what was checked live; whether a spawn env merges or replaces was not)
  const at = s.argv.indexOf('--settings')
  expect(at).toBeGreaterThan(0)
  expect(JSON.parse(s.argv[at + 1]!)).toEqual({ env: { [CONNECTORS_ENV]: 'true' } })
  expect(s.argv.indexOf('--')).toBeGreaterThan(at) // before the prompt
  expect(JSON.parse(h.files.get(`${L}/threads/t1/.claude/settings.json`)!).env[CONNECTORS_ENV]).toBe('true')
  // a thread that asks for none: the same flag with false (1.0.43; the desk's own "false" is never what a thread inherits by accident)
  await call({ action: 'new', title: 'b', text: 'brief', project: 'other' })
  expect(JSON.parse(bg()[1]!.argv[bg()[1]!.argv.indexOf('--settings') + 1]!)).toEqual({ env: { [CONNECTORS_ENV]: 'false' } })
  // a resume without a tool list carries NO flag: the live CLI starts a COPY for any flag, even an identical one ("keeps its own saved options"),
  // so the session keeps the connectors switch and mirror it started with (the orchestrate-on case, where --tools makes it a copy, is the next spec)
  state.rows = [{ sessionId: SID, name: 't1 · a', cwd: '/h/.lean-agent/threads/t1', status: 'done', startedAt: 1 }]
  h.clock.t += 60_000
  await call({ action: 'send', tN: 't1', text: 'one' })
  const res = bg().filter(c => c.argv.includes('--resume'))
  expect(res).toHaveLength(1)
  expect(res[0]!.argv.filter(x => x.startsWith('-') && x !== '--bg' && x !== '--resume' && x !== '--')).toEqual([])
  // a fresh session (restart) carries the switch again
  await call({ action: 'restart', tN: 't1' })
  expect(bg().at(-1)!.argv).toContain('--settings')
})

test('a user who switches the connectors off in their own settings is not overridden, and a connector request is refused before a session starts', async () => {
  const { h, call, bg, profile } = setup()
  h.files.set('/h/.claude/settings.json', JSON.stringify({ disableClaudeAiConnectors: true }))
  profile('app', { mcp: ['claude_ai_Acme'] })
  const r = await call({ action: 'new', title: 'a', text: 'brief\nallow-mcp: claude_ai_Acme', project: 'app' })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('claude_ai_Acme is a claude.ai connector')
  expect(r.text).toContain('disableClaudeAiConnectors')
  expect(bg()).toHaveLength(0) // no session was started
  // a server that is no connector starts as before, and the spawn does not force the switch
  const ok = await call({ action: 'new', title: 'b', text: 'brief', project: 'other' })
  expect(ok.ok).toBe(true)
  expect(bg()[0]!.argv).not.toContain('--settings')
  expect(JSON.parse(h.files.get(`${L}/threads/t2/.claude/settings.json`)!).env[CONNECTORS_ENV]).toBeUndefined()
  // the env spelling of the same refusal
  h.files.set('/h/.claude/settings.json', JSON.stringify({ env: { [CONNECTORS_ENV]: '0' } }))
  expect((await call({ action: 'new', title: 'c', text: 'x', project: 'app', needs: ['claude.ai Acme'] })).ok).toBe(false)
  // a refused restart changes nothing: the connector is not kept in needs, and the thread restarts fine without it once the request is gone
  const t = JSON.parse(h.files.get(`${L}/threads/t2/thread.json`)!)
  const before = JSON.stringify({ needs: t.needs, model: t.model })
  const bgBefore = bg().length
  const re = await call({ action: 'restart', tN: 't2', needs: ['claude_ai_Acme'] })
  expect(re.ok).toBe(false)
  expect(bg()).toHaveLength(bgBefore)
  const after = JSON.parse(h.files.get(`${L}/threads/t2/thread.json`)!)
  expect(JSON.stringify({ needs: after.needs, model: after.model })).toBe(before)
  expect(after.needs ?? []).not.toContain('claude_ai_Acme')
  expect((await call({ action: 'restart', tN: 't2' })).ok).toBe(true)
})

// ---- loaded / requested wording, restart with needs --------------------------------------------------------------
test('the start reply says "requested" with how to verify, never "loaded"; restart accepts needs', async () => {
  const { h, call, profile } = setup()
  profile('app', { mcp: ['db'] })
  const r = await call({ action: 'new', title: 'a', text: 'brief', project: 'app', needs: ['claude_ai_Acme'] })
  expect(r.text).toContain('requested mcp: db,claude_ai_Acme')
  expect(r.text).toContain('not verified')
  expect(r.text).toContain('ToolSearch')
  expect(r.text).not.toMatch(/\bloaded\b/i)
  expect(h.files.get(`${L}/threads/t1/CLAUDE.md`)).toContain('Requested for you')
  // restart adds a connector without a new thread: the new session's allow-list has it
  const re = await call({ action: 'restart', tN: 't1', needs: ['claude_ai_Other'] })
  expect(re.ok).toBe(true)
  expect(re.text).toContain('requested mcp: db,claude_ai_Acme,claude_ai_Other')
  expect(JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!).needs).toEqual(['claude_ai_Acme', 'claude_ai_Other'])
  expect(JSON.parse(h.files.get(`${L}/threads/t1/loaded.json`)!).mcp).toEqual(['db', 'claude_ai_Acme', 'claude_ai_Other'])
  // bad needs are refused and change nothing
  const bad = await call({ action: 'restart', tN: 't1', needs: ['ok', '../etc'] })
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('needs must be a list')
  expect(JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!).needs).toEqual(['claude_ai_Acme', 'claude_ai_Other'])
})

// ---- the mirror --------------------------------------------------------------------------------------------------
test('a server configured only for the project folder (local scope) is mirrored into a thread that the profile lists it for', async () => {
  const { h, call, claude, profile, bg } = setup()
  claude(local())
  profile('app', { mcp: ['acme-metrics'] })
  const r = await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  const file = mirrorFile('/h', 't1')
  const m = JSON.parse(h.files.get(file)!)
  expect(Object.keys(m.mcpServers)).toEqual(['acme-metrics'])
  expect(m.mcpServers['acme-metrics'].url).toBe(`${URL}?toolsets=all`)
  expect(m.mcpServers['acme-metrics'].headers.Authorization).toBe('Bearer ${ACME_TOKEN}') // the reference as written
  const argv = bg()[0]!.argv
  expect(argv.slice(argv.indexOf('--mcp-config'), argv.indexOf('--mcp-config') + 2)).toEqual(['--mcp-config', file])
  expect(argv.indexOf('--mcp-config')).toBeLessThan(argv.indexOf('--')) // before the prompt, which the variadic flag must not swallow
  expect(r.text).toContain('mirrored from the project\'s config: acme-metrics')
  // a restart (a fresh session) passes the file again
  await call({ action: 'restart', tN: 't1' })
  expect(bg().at(-1)!.argv).toContain('--mcp-config')
})

test('with the tool list on (orchestrate), the start carries tools, connectors switch and mirror; a resume carries none (the saved session keeps them)', async () => {
  resetLocks()
  const h = fakeHost(null, { orchestrate: true })
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set('/h/.claude.json', JSON.stringify(local()))
  h.files.set(`${L}/app/profile.json`, JSON.stringify({ mcp: ['acme-metrics'] }))
  const rows: any[] = []
  h.claude.handler = (a: string[]) => (a[0] === '--bg' ? { exitCode: 0, stdout: `started ${SID}\n` } : a[0] === 'agents' ? { exitCode: 0, stdout: JSON.stringify(rows) } : { exitCode: 0, stdout: '' })
  await leanThread(h.host, ROOT, { action: 'new', title: 'a', text: 'brief', project: 'app' })
  const start = h.claudeCalls().find(a => a[0] === '--bg')!
  expect(start).toContain('--tools')
  expect(start).toContain('--settings')
  expect(start).toContain('--mcp-config')
  rows.push({ sessionId: SID, name: 't1 · a', cwd: '/h/.lean-agent/threads/t1', status: 'done', startedAt: 1 })
  h.clock.t += 60_000
  await leanThread(h.host, ROOT, { action: 'send', tN: 't1', text: 'one' })
  const res = h.claudeCalls().find(a => a.includes('--resume'))!
  expect(res).toEqual(['--bg', '--resume', SID, '--', res.at(-1)!]) // exactly `--bg --resume <id> -- <message>`: any flag would start a copy of the thread
})

test('mirror: only what was asked for, the project .mcp.json too, user-scope servers never, a brief allow-mcp counts, mirrorMcp false switches it off', async () => {
  const { h, call, claude, profile, bg } = setup()
  claude({ mcpServers: { 'user-wide': { type: 'http', url: 'https://u.example.com/mcp' } }, projects: { '/r/app': { mcpServers: { 'acme-metrics': { type: 'http', url: URL }, 'not-asked': { type: 'http', url: 'https://n.example.com/mcp' } } }, '/r/other': { mcpServers: { 'acme-metrics': { type: 'http', url: 'https://wrong.example.com/mcp' } } } } })
  h.files.set('/r/app/.mcp.json', JSON.stringify({ mcpServers: { 'repo-docs': { command: 'node', args: ['docs.js'], env: { DOCS_ROOT: '${DOCS_ROOT:-/r/app/docs}' } } } }))
  profile('app', { mcp: ['acme-metrics', 'user-wide'] })
  await call({ action: 'new', title: 'a', text: 'brief\nallow-mcp: Repo-Docs', project: 'app' })
  const m = JSON.parse(h.files.get(mirrorFile('/h', 't1'))!).mcpServers
  expect(Object.keys(m).sort()).toEqual(['acme-metrics', 'repo-docs']) // not "not-asked", not the user-wide one (visible anyway), not the other project's
  expect(m['acme-metrics'].url).toBe(URL) // the definition of THIS project's folder
  // off by config: nothing is written and an older file is removed
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { plugins: 'all', skills: 'all', mirrorMcp: false } }))
  await call({ action: 'restart', tN: 't1' })
  expect(h.files.has(mirrorFile('/h', 't1'))).toBe(false)
  expect(bg().at(-1)!.argv).not.toContain('--mcp-config')
  // the project has no profile and the thread asks for nothing: nothing is mirrored
  const { h: h2, call: c2, claude: cl2 } = setup()
  cl2(local())
  await c2({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(h2.files.has(mirrorFile('/h', 't1'))).toBe(false)
})

test('mirror never copies a literal secret: the server is skipped, named, and no value reaches a file or a reply', async () => {
  const { h, call, claude, profile } = setup()
  claude(local({ type: 'http', url: URL, headers: { Authorization: `Bearer ${SENTINEL}` } }))
  profile('app', { mcp: ['acme-metrics'] })
  const r = await call({ action: 'new', title: 'a', text: 'brief', project: 'app' })
  expect(h.files.has(mirrorFile('/h', 't1'))).toBe(false)
  expect(r.text).toContain('acme-metrics NOT mirrored')
  expect(r.text).toContain('headers.Authorization')
  for (const [path, text] of h.files) if (path.startsWith(`${L}/threads/`)) expect([path, text.includes(SENTINEL)]).toEqual([path, false])
  expect(r.text).not.toContain(SENTINEL)
  expect(literalSecrets({ url: `${URL}?api_key=${SENTINEL}` })).toEqual(['url'])
  expect(literalSecrets({ env: { TOKEN: '${ACME_TOKEN}', MODE: 'fast' }, headers: { 'X-Toolsets': 'all' } })).toEqual([])
  expect(literalSecrets({ args: ['--key', 'sk-abcdefgh12345678'] })).toEqual(['args'])
  // one reference does not excuse the rest of the value, and every field is judged, not only headers / env / url / args
  expect(literalSecrets({ headers: { Authorization: 'Bearer sk-live-abcdefgh12345678 ${X}' } })).toEqual(['headers.Authorization'])
  expect(literalSecrets({ url: 'https://h.example.com/mcp?key=abc123&u=${USER}' })).toEqual(['url'])
  expect(literalSecrets({ oauth: { clientId: 'public-id', clientSecret: 'plain-secret-value' } })).toEqual(['oauth.clientSecret'])
  expect(literalSecrets({ headers: { Authorization: 'Bearer ${ACME_TOKEN}' }, url: 'https://${HOST:-mcp.example.com}/v1' })).toEqual([])
})

test('allow-mcp that matches no configured server is named in the start reply', async () => {
  const { call, claude } = setup()
  claude(local())
  const r = await call({ action: 'new', title: 'a', text: 'brief\nallow-mcp: nowhere-db', project: 'app' })
  expect(r.text).toContain('allow-mcp nowhere-db matches no configured server')
  expect(parseGrants('allow-mcp: a\nallow-mcp-write: b').mcpWrite).toEqual(['b'])
})

// ---- lean_doctor mcp ---------------------------------------------------------------------------------------------
test('doctor mcp: a local-scope server is not visible to a thread, with the exact next steps; never a token or a query', async () => {
  const { h, claude } = setup()
  claude({ ...local({ type: 'http', url: `${URL}?api_key=${SENTINEL}`, headers: { Authorization: `Bearer ${SENTINEL}` } }), mcpServers: { 'user-wide': { type: 'http', url: 'https://u.example.com/mcp' } } })
  const rows = (await mcpScopeRows(h.host, '/h')).join('\n')
  expect(rows).toContain('ENABLE_CLAUDEAI_MCP_SERVERS=false')
  expect(rows).toContain('connectors off by design')
  expect(rows).toContain('threads: ENABLE_CLAUDEAI_MCP_SERVERS=false unless a thread asks for a connector (profile.mcp, needs, allow-mcp): then true (config threads.connectors auto)')
  expect(rows).toContain('acme-metrics  local scope of /r/app · https://mcp.example.com/v1/mcp?… · desk: no (by design) · thread: no (local scope of another folder) · tools mcp__acme-metrics__ · allow-mcp: acme-metrics')
  expect(rows).toContain('user-wide  user scope · https://u.example.com/mcp · desk: no (by design) · thread: yes')
  expect(rows).toContain('claude mcp add --scope user acme-metrics --transport http <its url>')
  expect(rows).toContain('lean_thread profile, project app, mcp: ["acme-metrics"]')
  expect(rows).toContain('literal secret')
  expect(rows).toContain('ListConnectors')
  expect(rows).not.toContain(SENTINEL)
  expect(rows).not.toContain('api_key')
  // the doctor check says nothing about a server no profile names ...
  expect(await mcpScopeProblems(h.host, '/h')).toEqual([])
})

test('doctor mcp: listed in the profile = mirrored (yes); with mirroring off or another project listing it = a FIX row with the one-line fix', async () => {
  const { h, claude, profile } = setup()
  claude(local())
  profile('app', { mcp: ['acme-metrics'] })
  let rows = (await mcpScopeRows(h.host, '/h')).join('\n')
  expect(rows).toContain('thread: yes (mirrored at thread start: the profile lists it)')
  expect(rows).toContain('profile of app: lists it')
  expect(await mcpScopeProblems(h.host, '/h')).toEqual([])
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { mirrorMcp: false } }))
  rows = (await mcpScopeRows(h.host, '/h')).join('\n')
  expect(rows).toContain('FIX  acme-metrics')
  expect(rows).toContain('mirroring is off (config threads.mirrorMcp false)')
  const bad = await mcpScopeProblems(h.host, '/h')
  expect(bad[0]).toMatch(/^FIX MCP acme-metrics/)
  expect(bad.join('\n')).toContain('claude mcp add --scope user acme-metrics')
  // the folder is no lean-agent project: the next step is project-add
  claude({ projects: { '/r/unknown': { mcpServers: { 'acme-metrics': { type: 'http', url: URL } } } } })
  expect((await mcpScopeRows(h.host, '/h')).join('\n')).toContain('lean_thread project-add (project <name>, path /r/unknown)')
})

test('doctor mcp: only the OWNING project\'s profile decides FIX; another project listing the name is a note, and the hint says a profile defers the rest', async () => {
  const { h, claude, profile } = setup()
  claude(local())
  profile('other', { mcp: ['acme-metrics'] })
  const rows = (await mcpScopeRows(h.host, '/h')).join('\n')
  expect(rows).toContain('note acme-metrics  local scope of /r/app')
  expect(rows).toContain('a project with no profile mirrors nothing; a profile also defers every server it does not list')
  expect(await mcpScopeProblems(h.host, '/h')).toEqual([])
})

test('doctor mcp: the desk and thread values of the connectors switch are shown, and a drifted desk file is a FIX row', async () => {
  const { h } = setup()
  expect((await mcpScopeRows(h.host, '/h', { connectorsOnDesk: true })).join('\n')).toContain('desk: ENABLE_CLAUDEAI_MCP_SERVERS=(not set: the engine default, on) (config desk.connectors true)')
  h.files.set('/h/lean-agent-desk/.claude/settings.json', JSON.stringify({ env: { [CONNECTORS_ENV]: 'false' } }))
  const on = (await mcpScopeRows(h.host, '/h', { connectorsOnDesk: true })).join('\n')
  expect(on).toContain("FIX  desk: the desk's settings.json has ENABLE_CLAUDEAI_MCP_SERVERS=false, config says (not set)")
  const off = (await mcpScopeRows(h.host, '/h')).join('\n')
  expect(off).not.toContain('FIX  desk')
  h.files.set('/h/.claude/settings.json', JSON.stringify({ env: { [CONNECTORS_ENV]: 'false' } }))
  const own = (await mcpScopeRows(h.host, '/h')).join('\n')
  expect(own).toContain('note threads: ENABLE_CLAUDEAI_MCP_SERVERS=false (your own ~/.claude/settings.json disables the connectors')
  expect(await mcpScopeProblems(h.host, '/h')).toEqual([]) // a deliberate user choice is no FIX row in the doctor check
})

test('doctor check carries the MCP FIX rows (a listed server a thread cannot see) and nothing when all is well', async () => {
  const { h, claude, profile } = setup()
  claude(local())
  profile('app', { mcp: ['acme-metrics'] })
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { mirrorMcp: false } }))
  const rows = await check(h.host, ROOT)
  expect(rows.some(r => r.startsWith('FIX MCP acme-metrics'))).toBe(true)
  expect(rows.join('\n')).toContain('claude mcp add --scope user acme-metrics')
  h.files.set(`${L}/config.json`, '{}')
  expect((await check(h.host, ROOT)).some(r => r.startsWith('FIX MCP'))).toBe(false)
})

// ---- the desk's refusal ------------------------------------------------------------------------------------------
test('the desk refuses an MCP tool with the reason and the way (not lean-agent\'s own server)', async () => {
  const { h } = setup()
  const desk = { kind: 'desk' } as const
  const call = (tool: string) => decide(h.host, { role: desk, cwd: '/h/lean-agent-desk' }, { tool })
  const msg = await call('mcp__claude_ai_Acme__search_logs')
  expect(msg).toBe(deskMcpRefusal('mcp__claude_ai_Acme__search_logs'))
  expect(msg).toContain('the desk does not call MCP servers: start a thread; its reader-mcp worker uses allow-mcp: <server> (lean_doctor mcp shows what is visible)')
  expect(await call('mcp__lean-agent__lean_thread')).toBeNull()
  expect(await call('Edit')).toContain('route this to a thread')
})

// ---- a server with about 1000 tools ------------------------------------------------------------------------------
test('a granted server with 1000 tools: none is cut from a thread\'s pool, none is deferred by the profile, every read tool is allowed to the reader', () => {
  const tools = Array.from({ length: 1000 }, (_, i) => ({ name: `mcp__acme-metrics__${['get', 'list', 'search', 'query'][i % 4]}_thing_${i}` }))
  const pool = [...tools, { name: 'Read' }, { name: 'mcp__lean-agent__lean_report' }]
  expect(trimTools(pool, 'thread', undefined)).toHaveLength(1002)
  // a user's own drop rule for another server never touches it
  expect(trimTools(pool, 'thread', { thread: { drop: ['mcp__other__*'] } })).toHaveLength(1002)
  const loaded = { mcp: ['acme-metrics'], plugins: null, needs: [] }
  expect(tools.filter(t => deferOutside(loaded, t.name))).toHaveLength(0)
  // a server outside the profile is deferred (findable by ToolSearch), never cut
  expect(tools.filter(t => deferOutside({ mcp: ['sentry'], plugins: null, needs: [] }, t.name))).toHaveLength(1000)
  expect(trimTools(pool, 'thread', undefined).filter(t => t.name.startsWith('mcp__acme-metrics__'))).toHaveLength(1000)
  // the reader's grant covers all of them by one name, however it is spelled
  const refused = tools.filter(t => mcpDecision({ mcp: ['ACME_metrics'] }, t.name) !== null)
  expect(refused).toHaveLength(0)
  // the desk's pool is cut to lean-agent's own tools by design (the desk routes)
  expect(trimTools(pool, 'desk', undefined).map(t => t.name).sort()).toEqual(['Read', 'mcp__lean-agent__lean_report'])
})

test('the thread tool list asks for ToolSearch, so a deferred server stays reachable', () => {
  expect(THREAD_TOOLS).toContain('ToolSearch')
})
