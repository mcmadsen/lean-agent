// 1.0.40 runtime selftest (selftest.ts, scripts/selftest-core.mjs, docs/selftest.md): each check with its pass / fail / skip case on the fake host, the env check that
// fails when a desk-only key leaks, the probe judged from a canned report, once per version, the time bounds, and "nothing is written outside a temp folder and selftest.json".
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { IDS, MOD_ONLY, bounded, counts, parseProbeReport, renderItems, runChecks, summaryLine } from '../scripts/selftest-core.mjs'
import type { Item } from '../scripts/selftest-core.mjs'
import { diagnoseCheck, diskCheck, forgeCheck, loginCheck, nodeVersionCheck, pluginCheck } from '../scripts/selftest-core.mjs'
import {
  PROBE_TITLE, autoDue, baselineCheck, configCheck, deliverCheck, deskToolsCheck, heartbeatCheck, ioOf, judgeProbe, memoryCheck, paneCheck, pollProbe, probeBrief, probeServers,
  envLeaks, readResult, resetSelftest, runSelftest, selftestRow, threadEnvCheck, worktreeCheck,
} from './selftest'
import type { Env, ProbeIO } from './selftest'

const H = '/h'
const L = `${H}/.lean-agent`
const setup = () => {
  resetSelftest()
  return fakeHost(null)
}
const env = (o: Partial<Env> = {}): Env => ({ root: '/plugin', version: '1.0.40', sid: 'sess-1', deskTools: ['lean_thread', 'lean_doctor'], expectedTools: ['lean_thread', 'lean_doctor'], pane: 'registered', ...o })
const ctx = (h: ReturnType<typeof fakeHost>, o: Record<string, unknown> = {}) => ({ io: ioOf(h.host), home: H, root: '/plugin', version: '1.0.40', deskDir: `${H}/lean-agent-desk`, now: h.clock.t, ...o })
const registry = (h: ReturnType<typeof fakeHost>, entries: { version: string; key?: string }[]) => h.files.set(`${H}/.claude/plugins/installed_plugins.json`, JSON.stringify({ version: 2, plugins: { [entries[0]?.key ?? 'lean-agent@mk']: entries.map(e => ({ version: e.version })) } }))
const onlyHome = (h: ReturnType<typeof fakeHost>) => ({ ...h.host, env: { get: async () => H }, clock: h.host.clock }) // (the mod's real Host: env.get answers HOME whatever the name, host.ts)
const PASSING: Item = { id: 'login', status: 'PASS', reason: 'logged in', ms: 1 }

// ---- the runner, the text, the report parser -------------------------------------------------------------------------------------------------------------
test('the summary line comes first: ok count, the failure named by its label, the skips', () => {
  const items: Item[] = [PASSING, { ...PASSING, id: 'a' }, { id: 'thread-mcp:Dd', status: 'FAIL', reason: 'no tools', label: 'connector Dd in threads', ms: 1 }, { id: 'forge', status: 'SKIP', reason: 'none', ms: 1 }]
  expect(summaryLine(items)).toBe('selftest: 2 ok, 1 fail (connector Dd in threads), 1 skipped')
  expect(renderItems(items)[0]).toBe('selftest: 2 ok, 1 fail (connector Dd in threads), 1 skipped')
  expect(renderItems(items).join('\n')).toContain('FAIL thread-mcp:Dd: no tools')
  expect(renderItems(items).join('\n')).not.toContain('PASS login')
  expect(renderItems(items, true).join('\n')).toContain('PASS login: logged in')
  expect(counts(items)).toEqual({ ok: 2, fail: 1, skip: 1 })
  expect(summaryLine([PASSING])).toBe('selftest: 1 ok')
})

test('a check that does not answer is a FAIL after its limit, one that throws is a FAIL, and the whole run stops at its total limit (the rest SKIP)', async () => {
  const hang = await bounded(() => new Promise<never>(() => undefined), 30)
  expect(hang.status).toBe('FAIL')
  expect(hang.reason).toContain('no answer within')
  const boom = await bounded(() => { throw new Error('exploded') }, 50)
  expect(boom).toMatchObject({ status: 'FAIL' })
  expect(boom.reason).toContain('exploded')
  const t0 = Date.now()
  const items = await runChecks([
    { id: 'one', fn: () => new Promise<never>(() => undefined) },
    { id: 'two', fn: () => ({ status: 'PASS' as const, reason: 'ok' }) },
    { id: 'three', fn: () => ({ status: 'PASS' as const, reason: 'ok' }) },
  ], { perMs: 100, totalMs: 30 }) // (the first check may use what is left of the total, not its full 100 ms)
  expect(Date.now() - t0).toBeLessThan(1000)
  expect(items.map(i => `${i.id}:${i.status}`)).toEqual(['one:FAIL', 'two:SKIP', 'three:SKIP'])
  expect(items[2]!.reason).toContain('used up')
})

test('the probe report is parsed from its one line; anything else is null', () => {
  const r = parseProbeReport('done. SELFTEST-PROBE {"env":"true","servers":{"acme":["mcp__acme__list","mcp__acme__get"],"dd":[]}}')
  expect(r).toEqual({ env: 'true', servers: { acme: ['mcp__acme__list', 'mcp__acme__get'], dd: [] } })
  expect(parseProbeReport('SELFTEST-PROBE {"servers":{}}')).toEqual({ env: '', servers: {} })
  expect(parseProbeReport('no line here')).toBeNull()
  expect(parseProbeReport('SELFTEST-PROBE {not json}')).toBeNull()
  expect(parseProbeReport(undefined)).toBeNull()
})

test('the ids: unique, and the ones a terminal run SKIPs are all real ids (selftest-ids.json is compared by node scripts/selftest.mjs --check-ids, run by hooks/skills-contract.test.sh)', () => {
  expect(new Set(IDS).size).toBe(IDS.length)
  for (const m of MOD_ONLY) expect(IDS).toContain(m)
})

// ---- (a) login, (b) plugin ---------------------------------------------------------------------------------------------------------------------------
test('(a) login: PASS when claude auth status says logged in, FAIL when it does not, FAIL when claude is not on the PATH', async () => {
  const h = setup()
  h.claude.handler = a => (a[0] === 'auth' ? { exitCode: 0, stdout: '{"loggedIn":true,"authMethod":"oauth_token"}' } : { exitCode: 0, stdout: '' })
  expect(await loginCheck(ctx(h))).toMatchObject({ status: 'PASS', reason: 'logged in (oauth_token)' })
  h.claude.handler = () => ({ exitCode: 1, stdout: '{"loggedIn":false}' })
  const bad = await loginCheck(ctx(h))
  expect(bad.status).toBe('FAIL')
  expect(bad.next).toContain('claude auth login')
  const gone = await loginCheck({ ...ctx(h), io: { read: () => null, exists: () => false, run: () => null } })
  expect(gone).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('not installed') })
})

test('(b) plugin: PASS when installed, enabled and equal to the running version; FAIL when older / disabled; SKIP without a registry entry', async () => {
  const h = setup()
  expect((await pluginCheck(ctx(h))).status).toBe('SKIP')
  registry(h, [{ version: '1.0.40' }])
  expect(await pluginCheck(ctx(h))).toMatchObject({ status: 'PASS' })
  registry(h, [{ version: '1.0.41' }])
  const skew = await pluginCheck(ctx(h))
  expect(skew).toMatchObject({ status: 'FAIL', reason: 'installed 1.0.41, but the running code is 1.0.40' })
  expect(skew.next).toContain('Restart desk')
  registry(h, [{ version: '1.0.40' }])
  h.files.set(`${H}/.claude/settings.json`, JSON.stringify({ enabledPlugins: { 'lean-agent@mk': false } }))
  expect(await pluginCheck(ctx(h))).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('switched off') })
})

// ---- (c) heartbeat, (d) desk tools, (e) baseline, (f) pane --------------------------------------------------------------------------------------------
test('(c) heartbeat: PASS when this session beat lately, FAIL when stale or missing, SKIP without a session id', async () => {
  const h = setup()
  expect((await heartbeatCheck(h.host, env({ sid: '' }))).status).toBe('SKIP')
  expect(await heartbeatCheck(h.host, env())).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('no heartbeat') })
  h.files.set(`${L}/heartbeat/sess-1.json`, JSON.stringify({ ts: h.clock.t - 5_000 }))
  expect((await heartbeatCheck(h.host, env())).status).toBe('PASS')
  h.files.set(`${L}/heartbeat/sess-1.json`, JSON.stringify({ ts: h.clock.t - 10 * 60_000 }))
  expect(await heartbeatCheck(h.host, env())).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('10 min old') })
})

test('(d) desk tools: PASS when every expected tool was registered, FAIL naming the missing one, SKIP when the list is unknown', () => {
  expect(deskToolsCheck(env()).status).toBe('PASS')
  expect(deskToolsCheck(env({ deskTools: ['lean_thread'] }))).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('lean_doctor') })
  expect(deskToolsCheck(env({ deskTools: undefined })).status).toBe('SKIP')
})

test('(e) desk baseline: PASS with the deny list and the Bash ask, FAIL without the file', async () => {
  const h = setup()
  expect((await baselineCheck(h.host)).status).toBe('FAIL')
  h.files.set(`${H}/lean-agent-desk/.claude/settings.json`, JSON.stringify({ permissions: { deny: ['Edit', 'Write', 'NotebookEdit'], ask: ['Bash'] } }))
  expect((await baselineCheck(h.host)).status).toBe('PASS')
})

test('(f) pane: PASS when registered or opened, FAIL when not, SKIP when unknown', () => {
  expect(paneCheck(env()).status).toBe('PASS')
  expect(paneCheck(env({ pane: 'none' })).status).toBe('FAIL')
  expect(paneCheck(env({ pane: undefined })).status).toBe('SKIP')
})

// ---- (g) the env a thread receives ---------------------------------------------------------------------------------------------------------------------
test('(g) thread env: PASS (the start carries connectors true, no desk-only key); FAIL when a desk-only key is in the desk process; a declared key passes; your own off switch is declared', async () => {
  const h = setup()
  const ok = await threadEnvCheck(h.host, env())
  expect(ok).toMatchObject({ status: 'PASS' })
  expect(ok.reason).toContain('ENABLE_CLAUDEAI_MCP_SERVERS=true')
  const processEnv = { CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1', CLAUDE_CODE_DISABLE_ADVISOR_TOOL: undefined }
  // a key of the desk's own process is named, not a failure (the desk's settings env may be applied to it)
  const seen = await threadEnvCheck(h.host, env({ processEnv }))
  expect(seen.status).toBe('PASS')
  expect(seen.reason).toContain('CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS')
  expect(seen.reason).not.toContain('ADVISOR')
  // a desk-only key (or connectors false) in what a thread's start / settings carry IS a failure; a declared (shared) key is not in the desk-only list
  const deskOnly = ['ENABLE_CLAUDEAI_MCP_SERVERS', 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS']
  expect(envLeaks({ ENABLE_CLAUDEAI_MCP_SERVERS: 'true' }, deskOnly, false)).toEqual([])
  expect(envLeaks({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' }, deskOnly, false)).toHaveLength(2)
  expect(envLeaks({ CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' }, ['ENABLE_CLAUDEAI_MCP_SERVERS'], false)).toHaveLength(1) // (connectors missing from a thread's start)
  expect(envLeaks({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }, deskOnly, true)).toEqual([]) // (the user's own off switch)
  h.files.set(`${H}/.claude/settings.json`, JSON.stringify({ env: { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } }))
  const off = await threadEnvCheck(h.host, env())
  expect(off.status).toBe('PASS')
  expect(off.reason).toContain('declared')
})

// ---- (i) deliver, (j) worktrees, (k) memory, (l) config -----------------------------------------------------------------------------------------------
test('(i) deliver: asks, copies, records, an identical second deliver is "already delivered"; the temp folder is gone; the user\'s folders are untouched', async () => {
  const h = setup()
  h.files.set(`${H}/Downloads/.keep`, '')
  const r = await deliverCheck(h.host)
  expect(r, r.reason).toMatchObject({ status: 'PASS' })
  expect([...h.files.keys()].filter(k => k.startsWith('/tmp/lean-selftest-'))).toEqual([])
  expect([...h.files.keys()].filter(k => k.startsWith(`${H}/Downloads/`) && !k.endsWith('.keep'))).toEqual([])
  expect([...h.files.keys()].filter(k => k.startsWith(`${L}/threads/`))).toEqual([])
})

test('on the mod\'s real Host (env.get answers HOME for every name): no variable is mistaken for a leak, and the temp folder is under /tmp, never under the home', async () => {
  const h = setup()
  const real = onlyHome(h)
  expect((await threadEnvCheck(real, env())).status).toBe('PASS')
  expect((await deliverCheck(real)).status).toBe('PASS')
  expect(h.writes.filter(p => p.includes('lean-selftest-')).every(p => p.startsWith('/tmp/lean-selftest-'))).toBe(true)
  expect([...h.files.keys()].filter(k => k.includes('lean-selftest-'))).toEqual([])
})

test('(i) deliver: a failing copy is a FAIL, and the temp folder is removed even then', async () => {
  const h = setup()
  const failing = { ...h.host, process: { run: async (argv: string[], init?: any) => (argv[0] === 'cp' ? { exitCode: 1, stdout: '', stderr: 'cp: Operation not permitted' } : h.host.process.run(argv, init)) } }
  const r = await deliverCheck(failing)
  expect(r.status).toBe('FAIL')
  expect([...h.files.keys()].filter(k => k.startsWith('/tmp/lean-selftest-'))).toEqual([])
})

test('(j) worktree registry: PASS when readable (and the analysis answers), FAIL when damaged', async () => {
  const h = setup()
  h.files.set(`${L}/worktrees.json`, JSON.stringify({}))
  expect((await worktreeCheck(h.host)).status).toBe('PASS')
  h.files.set(`${L}/worktrees.json`, '{not json')
  expect(await worktreeCheck(h.host)).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('damaged') })
})

test('(k) memory: an item of scope desk is written, read back and retired; nothing selftest stays active', async () => {
  const h = setup()
  const r = await memoryCheck(h.host)
  expect(r, r.reason).toMatchObject({ status: 'PASS' })
  const items = JSON.parse(h.files.get(`${L}/memory/items.json`)!).items as { text: string; status: string; scope: string }[]
  const mine = items.filter(i => i.text.startsWith('selftest-'))
  expect(mine).toHaveLength(1)
  expect(mine[0]).toMatchObject({ scope: 'desk', status: 'retired' })
})

test('(l) config: PASS with defaults, FAIL (labelled) with an invalid value', async () => {
  const h = setup()
  expect((await configCheck(h.host)).status).toBe('PASS')
  h.files.set(`${L}/config.json`, JSON.stringify({ desk: { model: 'gpt-9' } }))
  const bad = await configCheck(h.host)
  expect(bad).toMatchObject({ status: 'FAIL', label: 'config invalid' })
})

// ---- (m) forge, (o) disk, (p) diagnose -------------------------------------------------------------------------------------------------------------------
test('(m) forge: SKIP without a GitHub / Azure DevOps origin; gh and az are asked only for the forge the origin names; the token expiry is named', async () => {
  const h = setup()
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/src/app' }, infra: { path: '/src/infra' } }))
  h.git.handler = a => ({ exitCode: 0, stdout: a.includes('/src/app') ? 'https://github.com/acme/app.git\n' : 'https://dev.azure.com/acme/p/_git/infra\n' })
  h.exec.handler = a => (a[0] === 'gh' ? { exitCode: 0, stdout: 'Logged in' } : a[0] === 'az' ? { exitCode: 0, stdout: '2031-02-03T04:05:06.000000\n' } : { exitCode: 127, stdout: '' })
  const ok = await forgeCheck(ctx(h))
  expect(ok).toMatchObject({ status: 'PASS' })
  expect(ok.reason).toContain('az token valid until 2031-02-03T04:05:06')
  h.exec.handler = a => (a[0] === 'gh' ? { exitCode: 1, stdout: '', stderr: 'You are not logged into any GitHub hosts' } : { exitCode: 0, stdout: '' })
  expect(await forgeCheck(ctx(h))).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('gh is not logged in') })
  h.git.handler = () => ({ exitCode: 0, stdout: 'git@example.org:acme/app.git' })
  expect((await forgeCheck(ctx(h))).status).toBe('SKIP')
  expect(h.calls.filter(c => c.argv[0] === 'az' && c.argv.includes('--query')).length).toBe(1) // (asked in the first round only: no Azure origin later)
})

test('(o) disk: PASS under worktrees.warnGB, FAIL over it (labelled), SKIP when space.json is not measured; nothing is measured here', async () => {
  const h = setup()
  expect((await diskCheck(ctx(h))).status).toBe('SKIP')
  h.files.set(`${L}/space.json`, JSON.stringify({ at: h.clock.t, worktreesKb: 5 * 1024 * 1024, worktrees: 3, orphans: 0, dailyAt: h.clock.t, folders: [{ name: 'logs', kb: 1024 * 1024 }], ledgers: [] }))
  const ok = await diskCheck(ctx(h))
  expect(ok).toMatchObject({ status: 'PASS' })
  expect(ok.reason).toContain('6.0 GB in ~/.lean-agent (worktrees 5.0 GB), limit 20 GB')
  h.files.set(`${L}/config.json`, JSON.stringify({ worktrees: { warnGB: 4 } }))
  expect(await diskCheck(ctx(h))).toMatchObject({ status: 'FAIL', label: 'disk 5 GB over 4' })
  expect(h.calls.some(c => c.argv[0] === 'du')).toBe(false)
})

test('(q) node-version: PASS from 22.6 (22.18 and newer need no flag), FAIL below with the install step, SKIP when node is not found with the same step', async () => {
  const h = setup()
  const NEXT = 'install Node 22.18 or newer: background jobs (worktrees, cleanup, selftest) need it'
  const say = (stdout: string, exitCode = 0) => (h.exec.handler = a => (a[0] === 'node' ? { exitCode, stdout, stderr: '' } : { exitCode: 127, stdout: '' }))
  say('v22.23.4\n')
  expect(await nodeVersionCheck(ctx(h))).toMatchObject({ status: 'PASS', reason: expect.stringContaining('node 22.23.4') })
  say('v24.1.0\n')
  expect((await nodeVersionCheck(ctx(h))).status).toBe('PASS')
  say('v22.18.0\n')
  expect((await nodeVersionCheck(ctx(h))).status).toBe('PASS')
  say('v22.6.0\n')
  const flag = await nodeVersionCheck(ctx(h))
  expect(flag.status).toBe('PASS')
  expect(flag.reason).toContain('restart themselves with a flag')
  say('v22.5.1\n')
  expect(await nodeVersionCheck(ctx(h))).toMatchObject({ status: 'FAIL', next: NEXT, label: 'node 22.5.1 too old' })
  say('v20.11.0\n')
  expect(await nodeVersionCheck(ctx(h))).toMatchObject({ status: 'FAIL', next: NEXT })
  say('not a version', 0)
  expect(await nodeVersionCheck(ctx(h))).toMatchObject({ status: 'FAIL', next: NEXT })
  h.exec.handler = () => ({ exitCode: 127, stdout: '', stderr: 'not found' }) // (the fake's "not installed" answer is a missing program: null)
  const none = await nodeVersionCheck({ ...ctx(h), io: { ...ctx(h).io, run: async () => null } })
  expect(none).toMatchObject({ status: 'SKIP', next: NEXT })
  expect(h.calls.filter(c => c.argv[0] === 'node').every(c => c.argv.join(' ') === 'node --version')).toBe(true) // (the one program it starts, with no script)
  expect(IDS).toContain('node-version')
})

test('(p) diagnose: NO-CAUSE-FOUND passes, any other verdict fails with it, MOD-BUSY is a SKIP, no script is a SKIP', async () => {
  const h = setup()
  const script = '/plugin/scripts/diagnose.mjs'
  expect((await diagnoseCheck(ctx(h))).status).toBe('SKIP')
  h.files.set(script, '')
  h.files.set(`${H}/lean-agent-desk/.keep`, '') // (the desk folder exists: the script runs in it, as the desk is)
  h.exec.handler = () => ({ exitCode: 0, stdout: 'NO-CAUSE-FOUND: nothing wrong\nfacts' })
  expect((await diagnoseCheck(ctx(h))).status).toBe('PASS')
  h.exec.handler = () => ({ exitCode: 0, stdout: 'MOD-UNLOADED: the mod is not loaded. Next: reload\nfacts' })
  expect(await diagnoseCheck(ctx(h))).toMatchObject({ status: 'FAIL', label: 'diagnose MOD-UNLOADED' })
  h.exec.handler = () => ({ exitCode: 0, stdout: 'MOD-BUSY: busy' })
  expect((await diagnoseCheck(ctx(h))).status).toBe('SKIP')
  expect(h.calls.find(c => c.argv[1] === script)?.cwd).toBe(`${H}/lean-agent-desk`)
})

// ---- (h) the thread probe and (n) the message state --------------------------------------------------------------------------------------------------
const REPORT = (servers: Record<string, string[]>, e = 'true') => `SELFTEST-PROBE ${JSON.stringify({ env: e, servers })}`
function canned(h: ReturnType<typeof fakeHost>, o: { startOk?: boolean } = {}) {
  const log = { started: [] as string[], needs: [] as string[][], sent: [] as string[], closed: [] as string[] }
  const io: ProbeIO = {
    start: async (brief, needs) => {
      log.started.push(brief)
      log.needs.push(needs)
      if (o.startOk === false) return { ok: false, text: 'claude --bg failed' }
      h.files.set(`${L}/threads/t7/thread.json`, JSON.stringify({ id: 't7', title: PROBE_TITLE, project: '', state: 'open', sid: 's7', created: 1, lastWake: 0, delivered: 0 }))
      return { ok: true, id: 't7', text: 't7 started' }
    },
    send: async (_id, text) => {
      log.sent.push(text)
      h.files.set(`${L}/threads/t7/inbox.jsonl`, JSON.stringify({ ts: h.clock.t, text }) + '\n')
      return { ok: true, text: 'm1: queued' }
    },
    close: async id => {
      log.closed.push(id)
      return { ok: true, text: 'closed' }
    },
    tokens: async () => 4200,
    mcpList: async () => 'Acme: https://mcp.acme.example - Connected\nDd: https://dd.example - Failed to connect',
  }
  return { io, log }
}
const report = (h: ReturnType<typeof fakeHost>, text: string) => h.files.set(`${L}/desk/inbox.jsonl`, JSON.stringify({ ts: h.clock.t, from: 't7', kind: 'report', state: 'done', text }) + '\n')
const byId = (items: Item[], id: string) => items.find(i => i.id === id)

test('(h) the brief names every server, the env and the report line; the servers come from the profiles and config selftest.mcp', async () => {
  const h = setup()
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['Dd'] } }))
  expect(await probeServers(h.host)).toEqual(['Dd'])
  const b = probeBrief(['acme', 'Dd'])
  expect(b).toContain('acme | Dd')
  expect(b).toContain('echo $ENABLE_CLAUDEAI_MCP_SERVERS')
  expect(b).toContain('SELFTEST-PROBE')
  expect(b).toContain('lean_report')
})

test('(h) judged from a canned report: a server with tools of its own passes; one without fails with the env it saw, claude mcp list and the label the summary uses', async () => {
  const h = setup()
  const { io } = canned(h)
  const items = await judgeProbe(h.host, io, REPORT({ acme: ['mcp__acme__list'], Dd: [], fake: ['mcp__other__x'] }, 'false'), ['acme', 'Dd', 'fake'], { userOff: false, connectors: ['Dd'], hints: async n => (n === 'Dd' ? 'scope: user (only the desk folder)' : '') })
  expect(byId(items, 'thread-probe')).toMatchObject({ status: 'FAIL', label: 'connectors off in threads' })
  expect(byId(items, 'thread-mcp:acme')).toMatchObject({ status: 'PASS' })
  const dd = byId(items, 'thread-mcp:Dd')!
  expect(dd).toMatchObject({ status: 'FAIL', label: 'connector Dd in threads' })
  expect(dd.reason).toContain('ENABLE_CLAUDEAI_MCP_SERVERS=false')
  expect(dd.reason).toContain('Failed to connect')
  expect(dd.reason).toContain('scope: user')
  expect(byId(items, 'thread-mcp:fake')!.status).toBe('FAIL') // (a tool of another server does not count: the list is checked by script)
  const none = await judgeProbe(h.host, io, 'I could not do it', ['acme'], { userOff: false, connectors: [], hints: async () => '' })
  expect(none).toHaveLength(1)
  expect(none[0]).toMatchObject({ id: 'thread-probe', status: 'FAIL' })
  const timeout = await judgeProbe(h.host, io, null, ['acme'], { userOff: false, connectors: [], hints: async () => '' })
  expect(timeout[0]).toMatchObject({ status: 'SKIP' }) // (no report in 5 minutes proves nothing about threads: a SKIP, not a FAIL)
  expect(timeout[0]!.reason).toContain('5 minutes')
})

test('a full run on the fake host: every check answers with its id, the probe thread is started once, selftest.json is written, and only temp / selftest.json / memory are written', async () => {
  const h = setup()
  h.claude.handler = a => (a[0] === 'auth' ? { exitCode: 0, stdout: '{"loggedIn":true}' } : { exitCode: 0, stdout: '' })
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['acme'] } }))
  h.files.set(`${L}/heartbeat/sess-1.json`, JSON.stringify({ ts: h.clock.t }))
  const { io, log } = canned(h)
  const out = await runSelftest(h.host, env({ probe: io, force: true }))
  expect(out.ok).toBe(true)
  const res = await readResult(h.host)
  expect(res!.version).toBe('1.0.40')
  const ids = res!.items.map(i => i.id.split(':')[0]!)
  for (const id of ids) expect(IDS, id).toContain(id)
  for (const id of ['login', 'heartbeat', 'thread-env', 'deliver', 'worktree-registry', 'memory', 'config', 'disk', 'diagnose', 'thread-probe', 'message-state']) expect(ids, id).toContain(id)
  expect(byId(res!.items, 'thread-probe')!.reason).toContain('t7 started')
  expect(res!.probe).toMatchObject({ state: 'running', id: 't7', servers: ['acme'] })
  expect(log.started).toHaveLength(1)
  expect(log.needs[0]).toEqual(['acme'])
  expect(log.sent[0]).toContain('selftest ping')
  expect(out.text.split('\n')[0]).toMatch(/^selftest: \d+ ok/)
  expect(out.text).toContain('t7 is running')
  const outside = h.writes.filter(p => !p.startsWith('/tmp/lean-selftest-') && !p.startsWith(`${L}/selftest.json`) && !p.startsWith(`${L}/memory/`))
  expect(outside).toEqual([])
  expect([...h.files.keys()].filter(k => k.startsWith('/tmp/lean-selftest-'))).toEqual([])
})

test('the probe answer is read later: not yet = still running; the report finishes it (rows replaced, tokens named, thread closed and removed); a FAIL is ONE notice', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['Dd'] } }))
  const { io, log } = canned(h)
  await runSelftest(h.host, env({ probe: io }))
  expect(await pollProbe(h.host, env({ probe: io }))).toEqual({ done: false, notice: null })
  report(h, REPORT({ Dd: [] }))
  const done = await pollProbe(h.host, env({ probe: io }))
  expect(done.done).toBe(true)
  expect(done.notice).toContain('selftest:')
  expect(done.notice).toContain('server Dd in threads')
  const res = (await readResult(h.host))!
  expect(res.probe).toMatchObject({ state: 'done', tokens: 4200 })
  expect(byId(res.items, 'thread-probe')).toMatchObject({ status: 'PASS' })
  expect(byId(res.items, 'thread-probe')!.reason).toContain('4200 usage tokens')
  expect(byId(res.items, 'thread-mcp:Dd')!.status).toBe('FAIL')
  expect(byId(res.items, 'message-state')!.status).toBe('FAIL') // (the ping was never delivered: it stayed queued)
  expect(log.closed).toEqual(['t7'])
  expect([...h.files.keys()].filter(k => k.startsWith(`${L}/threads/t7/`))).toEqual([])
  expect(await pollProbe(h.host, env({ probe: io }))).toEqual({ done: true, notice: null }) // (nothing is running any more)
})

test('(n) message state: queued -> delivered -> consumed is PASS (delivered counts), a ping that stayed queued FAILS, a probe that never reports is a FAIL after 5 minutes', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const { io } = canned(h)
  await runSelftest(h.host, env({ probe: io }))
  h.files.set(`${L}/threads/t7/thread.json`, JSON.stringify({ id: 't7', title: PROBE_TITLE, state: 'open', sid: 's7', created: 1, lastWake: 0, delivered: 1 }))
  report(h, REPORT({}))
  await pollProbe(h.host, env({ probe: io }))
  const res = (await readResult(h.host))!
  expect(byId(res.items, 'message-state')).toMatchObject({ status: 'PASS' })
  expect(byId(res.items, 'message-state')!.reason).toContain('queued -> delivered')
  // a second thread that never answers
  const g = setup()
  g.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const c2 = canned(g)
  await runSelftest(g.host, env({ probe: c2.io }))
  g.clock.t += 6 * 60_000
  const late = await pollProbe(g.host, env({ probe: c2.io }))
  expect(late.done).toBe(true)
  const r2 = (await readResult(g.host))!
  expect(byId(r2.items, 'thread-probe')).toMatchObject({ status: 'SKIP' })
  expect(byId(r2.items, 'message-state')!.status).toBe('FAIL')
  expect(c2.log.closed).toEqual(['t7'])
})

test('once per version: a run by itself never probes again; the user\'s run probes again only when the earlier probe did not pass; config threadProbe false skips it; a failed start is a FAIL row', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const { io, log } = canned(h)
  await runSelftest(h.host, env({ probe: io }))
  report(h, REPORT({}))
  await pollProbe(h.host, env({ probe: io })) // (probe finished: thread-probe PASS, message-state FAIL: the ping stayed queued)
  await runSelftest(h.host, env({ probe: io, auto: true }))
  expect(log.started).toHaveLength(1)
  const kept = (await readResult(h.host))!
  expect(byId(kept.items, 'thread-probe')).toMatchObject({ status: 'PASS' })
  await runSelftest(h.host, env({ probe: io, force: true })) // (the earlier probe had a FAIL row: the user's run repeats it)
  expect(log.started).toHaveLength(2)
  // a new version probes again
  const off = setup()
  off.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  off.files.set(`${L}/config.json`, JSON.stringify({ selftest: { threadProbe: false } }))
  const c2 = canned(off)
  const r = await runSelftest(off.host, env({ probe: c2.io }))
  expect(c2.log.started).toHaveLength(0)
  expect(byId(r.result!.items, 'thread-probe')).toMatchObject({ status: 'SKIP', reason: 'config selftest.threadProbe is off' })
  const broken = setup()
  broken.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const c3 = canned(broken, { startOk: false })
  const b = await runSelftest(broken.host, env({ probe: c3.io }))
  expect(byId(b.result!.items, 'thread-probe')).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('could not be started') })
})

test('a run by itself returns the ONE notice only when something failed and no probe is pending; a second run at the same time is refused', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 1, stdout: '{"loggedIn":false}' })
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { threadProbe: false } }))
  const a = await runSelftest(h.host, env({ auto: true }))
  expect(a.notice).toContain('selftest:')
  expect(a.notice).toContain('Nothing is blocked')
  const quiet = setup()
  quiet.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  quiet.files.set(`${L}/config.json`, JSON.stringify({ selftest: { threadProbe: false } }))
  const both = await Promise.all([runSelftest(quiet.host, env({ auto: true })), runSelftest(quiet.host, env({ auto: true }))])
  expect(both.filter(x => x.ok)).toHaveLength(1)
  expect(both.find(x => !x.ok)!.text).toContain('already running')
})

// ---- the doctor row and when it runs by itself ---------------------------------------------------------------------------------------------------------------
test('the doctor row reads selftest.json: a note until it ran for this version, ok when it passed, FIX when it failed', async () => {
  const h = setup()
  expect(await selftestRow(h.host, '1.0.40')).toBe('note selftest not run for 1.0.40: type "run the selftest"')
  h.files.set(`${L}/selftest.json`, JSON.stringify({ version: '1.0.39', ts: 1, items: [], summary: 'selftest: 3 ok' }))
  expect(await selftestRow(h.host, '1.0.40')).toContain('last run was for 1.0.39')
  h.files.set(`${L}/selftest.json`, JSON.stringify({ version: '1.0.40', ts: 1, items: [PASSING], summary: 'selftest: 1 ok' }))
  expect(await selftestRow(h.host, '1.0.40')).toBe('ok   selftest: 1 ok')
  h.files.set(`${L}/selftest.json`, JSON.stringify({ version: '1.0.40', ts: 1, items: [{ id: 'x', status: 'FAIL', reason: 'r', ms: 1 }], summary: 'selftest: 0 ok, 1 fail (x)' }))
  expect(await selftestRow(h.host, '1.0.40')).toMatch(/^FIX {2}selftest: 0 ok, 1 fail \(x\)/)
})

test('it runs by itself once per version: not before 2 minutes, not in a turn, not when selftest.auto is false, not when this version already ran; then once', async () => {
  const h = setup()
  const o = { version: '1.0.40', sinceStartMs: 3 * 60_000, idle: true }
  expect(await autoDue(h.host, { ...o, sinceStartMs: 60_000 })).toBe(false)
  expect(await autoDue(h.host, { ...o, idle: false })).toBe(false)
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { auto: false } }))
  expect(await autoDue(h.host, o)).toBe(false)
  h.files.delete(`${L}/config.json`)
  h.files.set(`${L}/selftest.json`, JSON.stringify({ version: '1.0.40', ts: 1, items: [], summary: 'selftest: 0 ok' }))
  expect(await autoDue(h.host, o)).toBe(false)
  expect(await autoDue(h.host, o)).toBe(false) // (this version is settled for the process: the 10 s tick reads no file any more)
  resetSelftest()
  h.files.set(`${L}/selftest.json`, JSON.stringify({ version: '1.0.39', ts: 1, items: [], summary: 'selftest: 0 ok' }))
  expect(await autoDue(h.host, o)).toBe(true)
  expect(await autoDue(h.host, o)).toBe(false) // (once per process: a run that wrote nothing is not retried in a loop)
})

test('a probe thread that is blocked (usage limit, a question) is a SKIP; a thread that cannot be closed keeps its folder; the file never stays "running"', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const c = canned(h)
  const io: ProbeIO = { ...c.io, close: async () => ({ ok: false, text: 't7 is closing, not closed: claude agents failed twice' }) }
  await runSelftest(h.host, env({ probe: io }))
  h.files.set(`${L}/desk/inbox.jsonl`, JSON.stringify({ ts: h.clock.t, from: 't7', kind: 'report', state: 'blocked', text: 'usage limit reached' }) + '\n')
  const out = await pollProbe(h.host, env({ probe: io }))
  expect(out.done).toBe(true)
  const res = (await readResult(h.host))!
  expect(res.probe!.state).toBe('done')
  expect(byId(res.items, 'thread-probe')).toMatchObject({ status: 'SKIP' })
  expect(byId(res.items, 'thread-probe')!.reason).toContain('could not be closed')
  expect(h.files.has(`${L}/threads/t7/thread.json`)).toBe(true) // (a session that may still run keeps its folder)
})
