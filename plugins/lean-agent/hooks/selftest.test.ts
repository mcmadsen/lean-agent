// 1.0.40 runtime selftest (selftest.ts, scripts/selftest-core.mjs, docs/selftest.md): each check with its pass / fail / skip case on the fake host, the env check that
// fails when a desk-only key leaks, the probe judged from a canned report, once per version, the time bounds, and "nothing is written outside a temp folder and selftest.json".
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { IDS, MOD_ONLY, bounded, counts, parseProbeReport, renderItems, runChecks, summaryLine } from '../scripts/selftest-core.mjs'
import type { Item } from '../scripts/selftest-core.mjs'
import { diagnoseCheck, diskCheck, forgeCheck, loginCheck, nodeVersionCheck, pluginCheck } from '../scripts/selftest-core.mjs'
import {
  PROBE_MAX_CALLS, PROBE_PER_SERVER, PROBE_TITLE, autoDue, baselineCheck, configCheck, deliverCheck, deskToolsCheck, heartbeatCheck, ioOf, judgeProbe, markEnv, memoryCheck, paneCheck, pollProbe, probeBrief, probeCap, probeServers,
  PROBE_MAX_TOKENS, PROBE_MAX_TOKENS_CONNECTORS, envLeaks, envMismatch, probedText, readResult, resetSelftest, runSelftest, selftestRow, threadEnvCheck, unprovenProbe, worktreeCheck,
} from './selftest'
import { LITE_BRIEF_CHARS, isLite, oneStepBrief } from './firstrequest'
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
  expect(r).toMatchObject({ env: 'true', servers: { acme: ['mcp__acme__list', 'mcp__acme__get'], dd: [] }, refused: '' }) // (the 1.0.40 list form still parses)
  // 1.0.42: the count (at most 3) and the first tool name only, the query that found it, and the refusal text the thread could not get around (160 characters at most)
  const n = parseProbeReport(`SELFTEST-PROBE ${JSON.stringify({ env: '', refused: 'x'.repeat(300), servers: { acme: { n: 9, first: 'mcp__acme__list', q: 2 }, dd: { n: 0, first: '', q: 1 } } })}`)!
  expect(n.detail).toEqual({ acme: { n: 3, first: 'mcp__acme__list', q: 2 }, dd: { n: 0, first: '', q: 1 } })
  expect(n.servers).toEqual({ acme: ['mcp__acme__list'], dd: [] })
  expect(n.refused).toHaveLength(160)
  expect(parseProbeReport('SELFTEST-PROBE {"servers":{}}')).toMatchObject({ env: '', servers: {}, detail: {}, refused: '' })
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
test('(g) thread env: PASS (the start carries connectors false for a thread that asks for none, true for one that does, no desk-only key); FAIL when a desk-only key is in the desk process; a declared key passes; your own off switch is declared', async () => {
  const h = setup()
  const ok = await threadEnvCheck(h.host, env())
  expect(ok).toMatchObject({ status: 'PASS' })
  expect(ok.reason).toContain('ENABLE_CLAUDEAI_MCP_SERVERS=false for a thread that asks for no connector and true for one that does')
  expect(ok.reason).toContain("a thread's START carries ENABLE_CLAUDEAI_MCP_SERVERS=false for a thread that asks for no connector and true for one that does (the start settings; the probe proves what the thread sees)") // (1.0.42: what the row proves)
  const processEnv = { CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1', CLAUDE_CODE_DISABLE_ADVISOR_TOOL: undefined }
  // a key of the desk's own process is named, not a failure (the desk's settings env may be applied to it)
  const seen = await threadEnvCheck(h.host, env({ processEnv }))
  expect(seen.status).toBe('PASS')
  expect(seen.reason).toContain('CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS')
  expect(seen.reason).not.toContain('ADVISOR')
  // a desk-only key in what a thread's start / settings carry IS a failure; a declared (shared) key is not in the desk-only list
  const deskOnly = ['ENABLE_CLAUDEAI_MCP_SERVERS', 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS']
  expect(envLeaks({ ENABLE_CLAUDEAI_MCP_SERVERS: 'true' }, deskOnly, false)).toEqual([]) // (the connectors switch is judged per thread: envMismatch)
  expect(envLeaks({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' }, deskOnly, false)).toHaveLength(1)
  expect(envLeaks({ CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' }, ['ENABLE_CLAUDEAI_MCP_SERVERS'], false)).toEqual([])
  h.files.set(`${H}/.claude/settings.json`, JSON.stringify({ env: { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } }))
  const off = await threadEnvCheck(h.host, env())
  expect(off.status).toBe('PASS')
  expect(off.reason).toContain('declared')
})

// 1.0.43: the connectors switch of a start against what it SHOULD carry: false when no connector is requested, true when one is (config threads.connectors on / off change the expectation)
test('(g) thread env, per thread: the start of a thread that asks for no connector must carry false and one that asks must carry true; the wrong value is a FAIL naming the thread and the cost; the user\'s own off stands', async () => {
  const C = 'ENABLE_CLAUDEAI_MCP_SERVERS'
  expect(envMismatch({ [C]: 'false' }, false, false)).toBeNull()
  expect(envMismatch({ [C]: 'true' }, true, false)).toBeNull()
  expect(envMismatch({ [C]: 'true' }, false, false)).toContain("false was due: it would carry the connectors' tool list in every request") // (1.0.39 to 1.0.42: every thread)
  expect(envMismatch({ [C]: 'false' }, true, false)).toContain('true was due: it could not reach the connector it asked for') // (before 1.0.39: the desk's "false" reaching a thread that asked for a connector)
  expect(envMismatch({}, false, false)).toContain('not set') // (unset = the engine's default, on)
  expect(envMismatch({}, true, false)).toContain('not set')
  expect(envMismatch({ [C]: 'false' }, true, true)).toBeNull() // (your own settings turn connectors off: never forced on, never a failure)
  expect(envMismatch({ [C]: 'true' }, true, true)).toContain('against your own ~/.claude/settings.json')
  // the check builds three starts with the functions the real start uses: all right in each mode of config threads.connectors
  for (const mode of ['auto', 'on', 'off'] as const) {
    const h = setup()
    h.files.set(`${L}/config.json`, JSON.stringify({ threads: { connectors: mode } }))
    const r = await threadEnvCheck(h.host, env())
    expect([mode, r.status]).toEqual([mode, 'PASS'])
    expect(r.reason).toContain(mode === 'auto' ? 'false for a thread that asks for no connector and true for one that does' : mode === 'on' ? 'true for every thread (config threads.connectors on)' : 'false for every thread (config threads.connectors off)')
  }
  // the probe's own request is the third start: a connector in selftest.mcp makes it a thread that asks (true), a plain server does not
  const h = setup()
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['claude_ai_Acme', 'acme-docs'] } }))
  expect((await threadEnvCheck(h.host, env())).status).toBe('PASS')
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
  // 1.0.43: the row says what the script counted (this session's records of the last 60 minutes) and what it did not (older ones: one history line, never a failure)
  const counted = "counted: this session's records since 2026-12-01 10:02 (the last 60 min): 0 errors, 0 slow hooks"
  const history = 'history: 14 slow hooks before 2026-12-01 10:02, last: timer 10s #10 (first-turn watch): not counted'
  h.exec.handler = () => ({ exitCode: 0, stdout: `NO-CAUSE-FOUND: nothing wrong\nfolder: x\n${counted}\n${history}\nstart: y` })
  const old = await diagnoseCheck(ctx(h))
  expect(old.status).toBe('PASS')
  expect(old.reason).toContain(`[counted: ${counted.slice('counted: '.length)}; history: ${history.slice('history: '.length)}]`)
  h.exec.handler = () => ({ exitCode: 0, stdout: `MOD-SLOW: a lean-agent step ran for 10 s: timer 10s #10\nfolder: x\ncounted: this session's records since 2026-12-01 10:02 (the last 60 min): 0 errors, 5 slow hooks` })
  const slow = await diagnoseCheck(ctx(h))
  expect(slow).toMatchObject({ status: 'FAIL', label: 'diagnose MOD-SLOW' })
  expect(slow.reason).toContain('[counted: this session\'s records since 2026-12-01 10:02 (the last 60 min): 0 errors, 5 slow hooks]')
  h.exec.handler = () => ({ exitCode: 0, stdout: 'NO-CAUSE-FOUND: nothing wrong\nfacts' }) // (an older script: no counted line, the row is as before)
  expect((await diagnoseCheck(ctx(h))).reason).toBe('the diagnose script finds no cause of trouble (NO-CAUSE-FOUND)')
})

// ---- (h) the thread probe and (n) the message state --------------------------------------------------------------------------------------------------
const REPORT = (servers: Record<string, string[]>, e = 'true') => `SELFTEST-PROBE ${JSON.stringify({ env: e, servers })}`
function canned(h: ReturnType<typeof fakeHost>, o: { startOk?: boolean; tokens?: number } = {}) {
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
    tokens: async () => o.tokens ?? 4200,
    session: async () => ({ sid: 's7', transcript: `${H}/.claude/projects/-p/s7.jsonl` }),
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
  expect(b).toContain('printenv ENABLE_CLAUDEAI_MCP_SERVERS') // (1.0.42: through lean_run; a thread's own `echo $VAR` is refused)
  expect(b).not.toContain('echo')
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
  h.files.set(`${H}/.claude.json`, JSON.stringify({ claudeAiMcpEverConnected: ['claude.ai Dd'] })) // (Dd is a connector the account has connected: the probe asks for it and its thread sees true)
  const { io, log } = canned(h)
  await runSelftest(h.host, env({ probe: io }))
  expect(await pollProbe(h.host, env({ probe: io }))).toEqual({ done: false, notice: null })
  report(h, REPORT({ Dd: [] }))
  const done = await pollProbe(h.host, env({ probe: io }))
  expect(done.done).toBe(true)
  expect(done.notice).toContain('selftest:')
  expect(done.notice).toContain('connector Dd in threads') // (Dd is a connector the account has connected, above)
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
  report(h, REPORT({}, 'false')) // (the probe asked for no connector: its thread sees false, 1.0.43)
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

// ---- 1.0.42: the probe is not blocked by the thread guard, is cheap, and says what it proved ---------------------------------------------------------------
test('1.0.42: the probe brief is a lite brief (one paragraph, no numbered step, under the lite limit), so the probe thread gets the small first request', () => {
  const b = probeBrief(['acme', 'dd', 'ee'])
  expect(b.length).toBeLessThan(LITE_BRIEF_CHARS)
  expect(oneStepBrief(b)).toBe(true)
  expect(isLite({ enabled: true, model: 'haiku', effort: 'low', brief: b })).toBe(true)
  // the limits are IN the brief: no listing, max_results 3, at most 3 calls per server and 12 in all, no sub-agents
  expect(b).toContain('max_results=3')
  expect(b).toContain(`at most ${PROBE_MAX_CALLS} calls in all, ${PROBE_PER_SERVER} per server`)
  expect(b).toContain("never list a server's tools")
  expect(b).toContain('no sub-agents')
  // a refusal is reported, not a reason to stop
  expect(b).toContain('Refused: use lean_run; if that refuses too, put its exact text in refused')
  // 1.0.43: the one plain Bash read (rg over a file of the thread's own folder) is in the brief, and its answer is in the report line
  expect(b).toContain('Bash command=rg -n -A1 PROBE <cwd>/brief.md')
  expect(b).toContain('"bash":"ok"')
})

test('1.0.42 / 1.0.43: the call limits of the brief never contradict each other: at most 4 servers, 2 calls each, plus lean_run, the Bash read and lean_report, is within the 12 calls in all', async () => {
  const h = setup()
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'] } }))
  const names = await probeServers(h.host)
  expect(names).toHaveLength(4)
  expect(names.length * PROBE_PER_SERVER + 3).toBeLessThanOrEqual(PROBE_MAX_CALLS)
})

test('1.0.42: judged rows say what was proven: the count and first tool only, "found after the second query", "no tools found for <name>: not connected for threads", the refusal text', async () => {
  const h = setup()
  const { io } = canned(h)
  const o = { userOff: false, connectors: [] as string[], hints: async (n: string) => (n === 'Dd' ? 'Dd: scope user (only the desk folder)' : '') }
  const rep = JSON.stringify({ env: 'true', servers: { acme: { n: 3, first: 'mcp__acme__list', q: 2 }, Dd: { n: 0, first: '', q: 1 } } })
  const items = await judgeProbe(h.host, io, `SELFTEST-PROBE ${rep}`, ['acme', 'Dd'], o)
  expect(byId(items, 'thread-mcp:acme')!.reason).toBe('server acme: 3 tools seen in the thread, first mcp__acme__list; found after the second query')
  const dd = byId(items, 'thread-mcp:Dd')!
  expect(dd.status).toBe('FAIL')
  expect(dd.reason).toContain('no tools found for Dd: not connected for threads (lean_doctor mcp shows the scope')
  expect(dd.reason).toContain('scope user')
  // the env could not be read and the refusal is the thread's own text: a SKIP naming the step and the text, the servers still judged
  const refusal = 'run tests and builds with lean_run, or give the step to lean-agent:worker-haiku / lean-agent:reader-haiku [tried: echo] (lean-agent 1.0.41)'
  const ref = await judgeProbe(h.host, io, `SELFTEST-PROBE ${JSON.stringify({ env: '', refused: refusal, servers: { acme: { n: 1, first: 'mcp__acme__list', q: 1 } } })}`, ['acme'], o)
  expect(byId(ref, 'thread-probe')).toMatchObject({ status: 'SKIP' })
  expect(byId(ref, 'thread-probe')!.reason).toContain('the thread guard refused echo: "run tests and builds with lean_run')
  expect(byId(ref, 'thread-mcp:acme')!.status).toBe('PASS')
  // the env was read after a refusal on the way: it passes, and the refusal is shown (160 characters at most)
  const some = await judgeProbe(h.host, io, `SELFTEST-PROBE ${JSON.stringify({ env: 'true', refused: 'y'.repeat(400), servers: {} })}`, [], o)
  expect(byId(some, 'thread-probe')).toMatchObject({ status: 'PASS' })
  expect(byId(some, 'thread-probe')!.reason).toContain(`"${'y'.repeat(160)}"`)
  expect(byId(some, 'thread-probe')!.reason).not.toContain('y'.repeat(161))
})

test('1.0.42: a blocked or silent probe names its cause and how to clear it: usage limit, guard refusal, a question, no report in 5 minutes (never "run again when the block is gone")', () => {
  const limit = unprovenProbe('blocked', 'You have reached your usage limit; it resets at 5pm', 't7')
  expect(limit.status).toBe('SKIP')
  expect(limit.reason).toMatch(/^usage limit:/)
  expect(limit.next).toContain('resets')
  const guard = unprovenProbe('blocked', 'Bash denied: run tests and builds with lean_run, or give the step to lean-agent:worker-haiku [tried: echo]', 't7')
  expect(guard.reason).toMatch(/^the thread guard refused echo: "Bash denied: run tests and builds with lean_run/)
  expect(guard.next).toContain('lean_doctor export')
  const other = unprovenProbe('blocked', 'which folder should I use?', 't7')
  expect(other.reason).toContain('reported blocked: "which folder should I use?"')
  expect(other.next).toContain('in the pane')
  const silent = unprovenProbe('silent', '', 't7')
  expect(silent.reason).toMatch(/^the thread did not report in 5 minutes/)
  expect(silent.next).toContain('lean_doctor stats')
  for (const i of [limit, guard, other, silent]) expect(i.next ?? '').not.toMatch(/when the block is gone|later/)
  for (const i of [limit, other, silent]) expect(i.next ?? '').toContain('"run the selftest"') // (a command that clears it, never a bare "later")
  expect(guard.next).not.toContain('"run the selftest"') // (a refusal of the brief is not cleared by running again: the next step is the export)
})

test('1.0.42: the thread-env row says it proves the START only; with the probe skipped, blocked, silent or over its cap it says "start flags only: not proven in a live thread"', async () => {
  const h = setup()
  const envRow: Item = { id: 'thread-env', ...(await threadEnvCheck(h.host, env())), ms: 0 }
  expect(envRow.reason).toContain("a thread's START carries ENABLE_CLAUDEAI_MCP_SERVERS=false for a thread that asks for no connector and true for one that does (the start settings; the probe proves what the thread sees)")
  const row = (items: Item[]) => markEnv(items).find(i => i.id === 'thread-env')!.reason
  const probe = (status: 'PASS' | 'FAIL' | 'SKIP'): Item => ({ id: 'thread-probe', status, reason: 'x', ms: 0 })
  expect(row([envRow, probe('PASS')])).toContain('the probe proves what the thread sees') // (a live thread backed it)
  const pending: Item = { id: 'message-state', status: 'SKIP', reason: 'waits for the probe thread to finish', ms: 0 }
  expect(row([envRow, probe('SKIP'), pending])).toContain('the probe proves what the thread sees') // (the probe is still running)
  for (const s of ['SKIP', 'FAIL'] as const) {
    const r = row([envRow, probe(s)])
    expect(r).toContain('start flags only: not proven in a live thread')
    expect(r).not.toContain('the probe proves what the thread sees')
  }
  expect(row([envRow])).toContain('start flags only: not proven in a live thread') // (no probe row at all)
  // a full run with the probe switched off
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { threadProbe: false } }))
  await runSelftest(h.host, env({ probe: canned(h).io }))
  expect(byId((await readResult(h.host))!.items, 'thread-env')!.reason).toContain('start flags only: not proven in a live thread')
})

test('1.0.42: the cost cap: a probe over selftest.probeMaxTokens before it reports is stopped (closed) and recorded as FAIL-COST with the tokens, its transcript kept in selftest.json (probeSession)', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['Dd'] } }))
  h.files.set(`${H}/.claude.json`, JSON.stringify({ claudeAiMcpEverConnected: ['claude.ai Dd'] })) // (Dd is a connector: the probe asks for it, so its start carries the connectors and the cap is 80000)
  const c = canned(h, { tokens: 112003 })
  await runSelftest(h.host, env({ probe: c.io }))
  const out = await pollProbe(h.host, env({ probe: c.io }))
  expect(out.done).toBe(true)
  expect(out.notice).toContain('FAIL-COST')
  const res = (await readResult(h.host))!
  const row = byId(res.items, 'thread-probe')!
  expect(row.status).toBe('FAIL')
  expect(row.reason).toContain("the probe used 112003 tokens, cap 80000 (connectors probed: Dd): a connector's tool list is in every request of the probe: a server with a huge tool list? tell the desk")
  expect(row.label).toContain('FAIL-COST')
  expect(res.probe).toMatchObject({ state: 'done', tokens: 112003 })
  expect(res.probeSession).toEqual({ thread: 't7', sid: 's7', transcript: `${H}/.claude/projects/-p/s7.jsonl`, why: 'cost' })
  expect(row.next).toContain('s7.jsonl')
  expect(c.log.closed).toEqual(['t7']) // (stopped: lean_thread close runs claude stop)
  expect(byId(res.items, 'thread-env')!.reason).toContain('start flags only: not proven in a live thread')
  // a later selftest of the same version keeps the pointer while it keeps the probe rows
  resetSelftest()
  await runSelftest(h.host, env({ probe: c.io }))
  expect((await readResult(h.host))!.probeSession?.sid).toBe('s7')
})

// 1.0.43 (field, 1.0.42: "the thread probe cost 44,875 tokens against a 40,000 limit"): the connectors' tool lists were in every request of the probe. A probe that asks for no connector now starts with
// them off (the floor of a lite thread, docs/selftest.md) and keeps the cap of 40000; a probe of a connector is a deliberate heavier one with a cap of 80000. Both numbers are named in the FAIL-COST text.
test('1.0.43: the cap depends on what the probe asks for: 40000 with no connector, 80000 when connectors are probed, the user\'s own value for both; FAIL-COST names the cap and the connectors probed', async () => {
  const h = setup()
  expect([PROBE_MAX_TOKENS, PROBE_MAX_TOKENS_CONNECTORS]).toEqual([40000, 80000])
  expect(await probeCap(h.host, H)).toBe(40000)
  expect(await probeCap(h.host, H, false)).toBe(40000)
  expect(await probeCap(h.host, H, true)).toBe(80000)
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { probeMaxTokens: 15000 } }))
  expect([await probeCap(h.host, H, false), await probeCap(h.host, H, true)]).toEqual([15000, 15000])
  expect(probedText({ connectors: ['Dd', 'Ee'], connectorsOn: true })).toBe('Dd, Ee')
  expect(probedText({ connectors: [], connectorsOn: false })).toBe('none')
  expect(probedText(undefined)).toBe('none')
  expect(probedText({ connectors: [], connectorsOn: true })).toContain('config threads.connectors on')
  // the field case: 44875 usage tokens, a probe that asked for no connector (a plain server): FAIL-COST at the cap of 40000, "connectors probed: none"
  const g = setup()
  g.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  g.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['acme-docs'] } }))
  g.files.set(`${H}/.claude.json`, JSON.stringify({ mcpServers: { 'acme-docs': { type: 'http', url: 'https://docs.example.com/mcp' } }, claudeAiMcpEverConnected: ['claude.ai Dd'] }))
  const c = canned(g, { tokens: 44875 })
  await runSelftest(g.host, env({ probe: c.io }))
  expect((await readResult(g.host))!.probe).toMatchObject({ connectors: [], connectorsOn: false })
  expect(await pollProbe(g.host, env({ probe: c.io }))).toMatchObject({ done: true })
  const row = byId((await readResult(g.host))!.items, 'thread-probe')!
  expect(row.status).toBe('FAIL')
  expect(row.reason).toContain('the probe used 44875 tokens, cap 40000 (connectors probed: none): it asked for no connector, so the floor of a lite thread is over its cap: tell the desk')
  // the same tokens with a connector probed: under the cap of 80000, no FAIL-COST
  const k = setup()
  k.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  k.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['claude_ai_Dd'] } }))
  const d = canned(k, { tokens: 44875 })
  await runSelftest(k.host, env({ probe: d.io }))
  expect((await readResult(k.host))!.probe).toMatchObject({ connectors: ['claude_ai_Dd'], connectorsOn: true })
  expect(await pollProbe(k.host, env({ probe: d.io }))).toEqual({ done: false, notice: null }) // (44875 < 80000 and no report yet: it runs on)
  report(k, `SELFTEST-PROBE ${JSON.stringify({ env: 'true', servers: { claude_ai_Dd: { n: 1, first: 'mcp__claude_ai_Dd__search', q: 1 } } })}`)
  await pollProbe(k.host, env({ probe: d.io }))
  const ok = byId((await readResult(k.host))!.items, 'thread-probe')!
  expect(ok.status).toBe('PASS')
  expect(ok.reason).toContain('(the probe cost 44875 usage tokens, cap 80000; connectors probed: claude_ai_Dd)')
})

// 1.0.48: the field case, 99042 usage tokens against 80000 with connectors probed: the figure is the whole probe's usage, not the first prompt; when the user's own servers are the excess
// it is a SKIP naming the biggest parts; when lean-agent's own share is over the cap it stays a FAIL (with the parts)
test('1.0.48: a probe over the cap names its parts: the user\'s servers as the excess are a SKIP, lean-agent\'s own part over the cap stays a FAIL', async () => {
  const run = async (servers: Record<string, number>, fixed: number) => {
    const k = setup()
    k.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
    k.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['claude_ai_Dd'] } }))
    const d = canned(k, { tokens: 99042 })
    await runSelftest(k.host, env({ probe: d.io }))
    k.files.set(`${L}/threads/t7/context-parts.json`, JSON.stringify({ sid: 's7', at: 1, first: { system: 2000, tools: 900, mcp: 0, skills: 1000, memory: 300, agents: 800, mcpInstr: 0, other: 0, messages: 100, fixed, total: fixed + 100, full: true, mcpServers: servers } }))
    await pollProbe(k.host, env({ probe: d.io }))
    return byId((await readResult(k.host))!.items, 'thread-probe')!
  }
  const envHeavy = await run({ 'lean-agent': 4200, claude_ai_Dd: 6500, 'acme-docs': 300 }, 15000)
  expect(envHeavy.status).toBe('SKIP')
  expect(envHeavy.reason).toContain("lean-agent's own part is about 54143 (within the cap), the rest is your environment")
  expect(envHeavy.reason).toContain("lean-agent's tool schemas 4200, other servers and connectors 6800; biggest: server claude_ai_Dd 6500, server acme-docs 300, CLAUDE.md and rules 300, skills 1000")
  expect(envHeavy.label).toContain('6800 of its context are your servers')
  const modHeavy = await run({ 'lean-agent': 4200, 'acme-docs': 300 }, 15000)
  expect(modHeavy.status).toBe('FAIL')
  expect(modHeavy.reason).toContain('the probe used 99042 tokens, cap 80000')
  expect(modHeavy.reason).toContain("lean-agent's tool schemas 4200, other servers and connectors 300")
  expect(modHeavy.label).toContain('FAIL-COST thread probe 99042 tokens over 80000')
  const prefixed = await run({ 'plugin_lean-agent_lean-agent': 4200, 'acme-docs': 300 }, 15000) // the own server under its plugin spelling is lean-agent's, not the environment's
  expect(prefixed.status).toBe('FAIL')
  expect(prefixed.reason).toContain("lean-agent's tool schemas 4200, other servers and connectors 300")
  const k = setup() // no recorded parts: the FAIL stands as before
  k.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  k.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['claude_ai_Dd'] } }))
  const d = canned(k, { tokens: 99042 })
  await runSelftest(k.host, env({ probe: d.io }))
  await pollProbe(k.host, env({ probe: d.io }))
  expect(byId((await readResult(k.host))!.items, 'thread-probe')!.status).toBe('FAIL')
})

test('1.0.43: the env the probe thread SAW is compared with what its start carried: a probe that asked for no connector must see false, one that asked for a connector must see true', async () => {
  const h = setup()
  const { io } = canned(h)
  const hints = async () => ''
  const row = async (e: string, servers: string[], connectorsOn: boolean, userOff = false) => byId(await judgeProbe(h.host, io, REPORT({}, e), servers, { userOff, connectors: [], hints, connectorsOn }), 'thread-probe')!
  expect(await row('false', [], false)).toMatchObject({ status: 'PASS' })
  expect((await row('false', [], false)).reason).toContain('it saw ENABLE_CLAUDEAI_MCP_SERVERS=false')
  expect(await row('true', ['claude_ai_Dd'], true)).toMatchObject({ status: 'PASS' })
  expect(await row('false', ['claude_ai_Dd'], true)).toMatchObject({ status: 'FAIL', label: 'connectors off in threads' }) // (it asked for a connector and cannot reach it)
  expect(await row('true', [], false)).toMatchObject({ status: 'FAIL', label: 'connectors on in a thread that asked for none' }) // (every thread would pay the tool lists)
  expect((await row('true', [], false)).reason).toContain("every thread would carry the connectors' tool list in every request")
  expect(await row('true', [], false, true)).toMatchObject({ status: 'PASS' }) // (the user's own settings: not judged)
  expect(await row('', [], false)).toMatchObject({ status: 'PASS' }) // (nothing was read: no claim either way)
})

test('1.0.42: the cap is a config (selftest.probeMaxTokens, default 40000): under it the probe keeps running and is not closed; over it, stopped; a bad value is the default', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  expect(await probeCap(h.host, H)).toBe(40000)
  for (const bad of ['x', 5, -1, 0, null]) {
    h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { probeMaxTokens: bad } }))
    expect(await probeCap(h.host, H)).toBe(40000)
  }
  h.files.set(`${L}/config.json`, JSON.stringify({ 'selftest.probeMaxTokens': 6000 }))
  expect(await probeCap(h.host, H)).toBe(6000)
  const c = canned(h, { tokens: 5000 })
  await runSelftest(h.host, env({ probe: c.io }))
  expect(await pollProbe(h.host, env({ probe: c.io }))).toEqual({ done: false, notice: null }) // under the cap, no report yet: it runs on
  expect(c.log.closed).toEqual([]) // (never closed before its report is read or its limit is hit)
  expect([...h.files.keys()].some(k => k.startsWith(`${L}/threads/t7/`))).toBe(true)
  const c2 = canned(h, { tokens: 6001 })
  expect((await pollProbe(h.host, env({ probe: c2.io }))).done).toBe(true)
  expect(c2.log.closed).toEqual(['t7'])
})

test('1.0.42: a probe that reported but used more than the cap is FAIL-COST too, its server rows kept; one that passed under the cap names the cap next to the tokens', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['acme'] } }))
  h.files.set(`${H}/.claude.json`, JSON.stringify({ mcpServers: { acme: { type: 'http', url: 'https://acme.example.com/mcp' } } })) // (a plain server: no connector asked for, the cap is 40000)
  const c = canned(h, { tokens: 70000 })
  await runSelftest(h.host, env({ probe: c.io }))
  report(h, `SELFTEST-PROBE ${JSON.stringify({ env: 'false', servers: { acme: { n: 2, first: 'mcp__acme__list', q: 1 } } })}`)
  await pollProbe(h.host, env({ probe: c.io }))
  const res = (await readResult(h.host))!
  expect(byId(res.items, 'thread-probe')).toMatchObject({ status: 'FAIL' })
  expect(byId(res.items, 'thread-probe')!.reason).toContain('(it did report: its rows below were judged)')
  expect(byId(res.items, 'thread-mcp:acme')).toMatchObject({ status: 'PASS' })
  const g = setup()
  g.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const ok = canned(g, { tokens: 9000 })
  await runSelftest(g.host, env({ probe: ok.io }))
  report(g, REPORT({}, 'false')) // (no connector asked for: the thread sees false)
  await pollProbe(g.host, env({ probe: ok.io }))
  const pass = byId((await readResult(g.host))!.items, 'thread-probe')!
  expect(pass.status).toBe('PASS')
  expect(pass.reason).toContain('(the probe cost 9000 usage tokens, cap 40000; connectors probed: none)')
  expect((await readResult(g.host))!.probeSession).toBeUndefined()
})

test('1.0.42: a blocked probe is a SKIP with its cause and the transcript kept; the thread is closed and removed only after that, and a later send to it finds "no thread"', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  const c = canned(h)
  await runSelftest(h.host, env({ probe: c.io }))
  h.files.set(`${L}/desk/inbox.jsonl`, JSON.stringify({ ts: h.clock.t, from: 't7', kind: 'report', state: 'blocked', text: 'usage limit reached, resets at 5pm' }) + '\n')
  await pollProbe(h.host, env({ probe: c.io }))
  const res = (await readResult(h.host))!
  expect(byId(res.items, 'thread-probe')!.reason).toMatch(/^usage limit:/)
  expect(res.probeSession).toMatchObject({ thread: 't7', sid: 's7', why: 'blocked' })
  expect(c.log.closed).toEqual(['t7'])
  expect([...h.files.keys()].filter(k => k.startsWith(`${L}/threads/t7/`))).toEqual([]) // (removed: lean_thread send to t7 answers "no thread")
  expect(byId(res.items, 'thread-env')!.reason).toContain('start flags only')
})

// 1.0.51: the live case, 101284 usage tokens over 80000 with a connector probed: the first request was recorded before the connector loaded its tools, the last one holds them. The row is a WARN naming
// the connector and its tokens (lean-agent's own part is within the cap), with the advice to keep it out of threads that do not need it; lean-agent's own part over the cap stays a FAIL
test('1.0.51: a connector that loaded after the first request is still the environment: the probe row warns naming it, no FAIL-COST', async () => {
  const k = setup()
  k.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  k.files.set(`${L}/config.json`, JSON.stringify({ selftest: { mcp: ['claude_ai_Dd'] } }))
  const d = canned(k, { tokens: 101284 })
  await runSelftest(k.host, env({ probe: d.io }))
  const base = { system: 2000, tools: 900, mcp: 0, skills: 1000, memory: 300, agents: 800, mcpInstr: 0, other: 0, messages: 100 }
  k.files.set(`${L}/threads/t7/context-parts.json`, JSON.stringify({ sid: 's7', at: 1, first: { ...base, fixed: 9000, total: 9100, full: true, mcpServers: { 'lean-agent': 4200 } }, last: { ...base, fixed: 24000, total: 24100, full: true, mcpServers: { 'lean-agent': 4200, claude_ai_Dd: 15000 } } }))
  await pollProbe(k.host, env({ probe: d.io }))
  const row = byId((await readResult(k.host))!.items, 'thread-probe')!
  expect(row.status).toBe('SKIP')
  expect(row.label).toContain('WARN')
  expect(row.label).not.toContain('FAIL-COST')
  expect(row.reason).toContain('claude_ai_Dd 15000 tokens')
  expect(row.reason).toContain("lean-agent's own part is about")
  expect(row.next).toContain('turn that connector off for threads that do not need it')
  expect(row.next).toContain('threads.connectors')
})
