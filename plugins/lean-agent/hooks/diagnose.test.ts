// scripts/diagnose.mjs: the check the doctor skill runs when the desk tools are missing (plain node, no mod): one verdict first, each with
// its own next step, and only NOT-DESK-FOLDER may say "start a NEW session". Plus the old desk through the hooks of a live session: it keeps its
// desk tools and every prompt gets the one "replaced" line.
import { expect, test } from 'claude-code/testing'
import { VERDICTS, collect, decide, diagnose, hhmm, render, stamp } from '../scripts/diagnose-core.mjs'
import type { Ctx, Io, RunResult, Verdict } from '../scripts/diagnose-core.mjs'
import { retiredLine } from './deskauto'
import { fakeHost } from './fake'
import { resetLocks } from './threads'
import { resetViewCache } from './view'

const HOME = '/h'
const ROOT = '/h/.claude/plugins/cache/acme/lean-agent/1.0.38' // the plugin cache folder the session loaded
const DESK = `${HOME}/lean-agent-desk`
const NOW = Date.parse('2026-11-30T12:00:00Z')
const SID = '11111111-aaaa-bbbb-cccc-222222222222'
const OTHER = '33333333-aaaa-bbbb-cccc-444444444444'
const OPENER = '#!/bin/sh\nopen desk\n'

type World = { files: Record<string, string>; cmds: Record<string, RunResult>; newest?: string | null; mtimes?: Record<string, number> }
// an in-memory machine: a healthy desk session unless a test says otherwise
function world(over: Partial<World> = {}): World {
  return {
    files: {
      [`${ROOT}/.claude-plugin/plugin.json`]: JSON.stringify({ version: '1.0.38' }),
      [`${ROOT}/opener/open-desk.sh`]: OPENER,
      [`${HOME}/.lean-agent/bin/open-desk.sh`]: OPENER,
      [DESK]: '', // the folder exists
      [`${HOME}/.claude.json`]: JSON.stringify({ projects: { [DESK]: { hasTrustDialogAccepted: true } } }),
      [`${HOME}/.lean-agent/desk.json`]: JSON.stringify({ sid: SID }),
      ...over.files,
    },
    cmds: {
      'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'oauth_token', loginExpiresAt: NOW + 86_400_000 }), stderr: '' },
      'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', scope: 'user', enabled: true }]), stderr: '' },
      ...over.cmds,
    },
    newest: over.newest,
    mtimes: over.mtimes,
  }
}
const io = (w: World): Io => ({
  read: p => (p in w.files && !p.endsWith('lean-agent-desk') ? w.files[p]! : null),
  exists: p => p in w.files,
  real: p => p,
  newestSession: () => w.newest ?? null,
  mtime: p => w.mtimes?.[p] ?? 0,
  run: argv => w.cmds[argv.join(' ')] ?? null,
})
const ctx = (w: World, o: Partial<Ctx> = {}): Ctx => ({ io: io(w), home: HOME, cwd: DESK, env: {}, root: ROOT, sid: SID, platform: 'linux', now: NOW, ...o })
const first = (w: World, o: Partial<Ctx> = {}) => diagnose(ctx(w, o)).lines[0]!
// what the mod leaves behind (hooks/heartbeat.ts, hooks/modlog.ts)
const errLine = (sid: string, event: string, message: string, ts = NOW - 60_000) => JSON.stringify({ ts, kind: 'error', sid, event, message, stack: ['at x'], version: '1.0.39' }) + '\n'
const slowLine = (sid: string, event: string, ms: number, ts = NOW - 60_000) => JSON.stringify({ ts, kind: 'slow', sid, event, ms, version: '1.0.39' }) + '\n'
const beatFile = (ts: number, o: Record<string, unknown> = {}) => JSON.stringify({ ts, role: 'desk', cwd: DESK, version: '1.0.39', lastEvent: 'prompt.submit', errors: 0, lastError: '', slow: { n: 0, maxMs: 0, last: '' }, ...o })
const HB = `${HOME}/.lean-agent/heartbeat/${SID}.json`
const LOGF = `${HOME}/.lean-agent/logs/mod-errors.jsonl`
const INSIDE = { env: { CLAUDE_CODE_SESSION_ID: SID } }

test('a healthy desk session: NO-CAUSE-FOUND, with the three things to try', () => {
  const r = diagnose(ctx(world()))
  expect(r.decision.verdict).toBe('NO-CAUSE-FOUND')
  expect(r.lines[0]).toMatch(/^NO-CAUSE-FOUND: /)
  expect(r.lines[0]).toContain('send one more message in this session')
  expect(r.lines[0]).toContain('claude auth status')
  expect(r.lines[0]).toContain('/lean-agent-setup')
})

test('the facts name the node the background jobs use: "node: v22.x", a flag note from 22.6 to 22.17, a too old node and a missing node say what to install; the verdict stays', () => {
  const line = (cmds: World['cmds']) => diagnose(ctx(world({ cmds }))).lines.find(l => l.startsWith('node: '))
  expect(line({ 'node --version': { code: 0, stdout: 'v22.23.4\n', stderr: '' } })).toBe('node: v22.23.4')
  expect(line({ 'node --version': { code: 0, stdout: 'v22.9.0\n', stderr: '' } })).toContain('restart themselves with a flag')
  expect(line({ 'node --version': { code: 0, stdout: 'v20.11.0\n', stderr: '' } })).toBe('node: v20.11.0 is too old for the background jobs (worktrees, cleanup, selftest): install Node 22.18 or newer')
  expect(line({})).toBe('node: not found on the PATH: background jobs (worktrees, cleanup, selftest) need it: install Node 22.18 or newer')
  expect(diagnose(ctx(world({ cmds: { 'node --version': { code: 0, stdout: 'v18.0.0', stderr: '' } } }))).decision.verdict).toBe('NO-CAUSE-FOUND') // (a fact line, not a cause)
})

test('OLD-DESK: the recorded old desk, found by the session id, says when it was replaced and where to continue', () => {
  const restartedAt = Date.parse('2026-11-30T09:41:00Z')
  const w = world({ files: { [`${HOME}/.lean-agent/desk/old-desk.json`]: JSON.stringify({ sid: SID, title: 'acme desk', restartedAt, closedAt: restartedAt + 60_000, how: 'stop' }), [`${HOME}/.lean-agent/desk.json`]: JSON.stringify({ sid: OTHER }) } })
  const r = diagnose(ctx(w))
  expect(r.decision.verdict).toBe('OLD-DESK')
  expect(r.lines[0]).toBe(`OLD-DESK: this session is the OLD desk, replaced at ${hhmm(restartedAt)} by a newer desk. Next: continue in the newest session of ~/lean-agent-desk (the app's session list); what you type here is not seen by the new desk.`)
  expect(r.lines.join('\n')).toContain("old desk record: session 11111111 'acme desk'")
  expect(r.lines.join('\n')).toContain('THIS session')
})

test('desk.json naming another session is a fact, never the OLD-DESK verdict (only the mod writes it: a new desk without its module leaves it stale)', () => {
  const stale = { [`${HOME}/.lean-agent/desk.json`]: JSON.stringify({ sid: OTHER, startedAt: Date.parse('2026-11-30T10:05:00Z') }) }
  // a NEW desk session whose module is not loaded (login gone): the real cause is the login
  const loginGone = world({ files: stale, cmds: { 'claude auth status': { code: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: '' } } })
  expect(first(loginGone)).toMatch(/^LOGIN: /)
  const r = diagnose(ctx(loginGone)).lines.join('\n')
  expect(r).toContain('it names another session than this one. Only the mod writes it')
  expect(first(world({ files: stale }))).toMatch(/^NO-CAUSE-FOUND/)
  // no argument, no environment: the newest session file of the folder is only a guess, and says so
  const g = world({ newest: SID, files: stale })
  expect(first(g, { sid: '' })).toMatch(/^NO-CAUSE-FOUND/)
  expect(diagnose(ctx(g, { sid: '' })).lines.join('\n')).toContain('a guess: the newest session file of this folder')
})

test('the session id comes from the skill argument, then the environment; a placeholder the skill did not fill in is ignored', () => {
  const w = world()
  expect(collect(ctx(w, { sid: OTHER })).sid).toEqual({ id: OTHER, source: 'the argument the skill passed' })
  expect(collect(ctx(w, { sid: '${CLAUDE_SESSION_ID}', env: { CLAUDE_CODE_SESSION_ID: SID } })).sid.id).toBe(SID)
  expect(collect(ctx(w, { sid: '', env: {} })).sid.id).toBe('')
})

test('NOT-DESK-FOLDER: a session in another folder (even a subfolder name that only starts like the desk) says to start a NEW session in the desk', () => {
  const line = first(world(), { cwd: '/work/acme' })
  expect(line).toMatch(/^NOT-DESK-FOLDER: this session runs in \/work\/acme, not in the desk folder ~\/lean-agent-desk/)
  expect(line).toContain('start a NEW session in ~/lean-agent-desk')
  expect(first(world(), { cwd: `${DESK}-old` })).toMatch(/^NOT-DESK-FOLDER/)
  expect(first(world(), { cwd: `${DESK}/sub` })).toMatch(/^NO-CAUSE-FOUND/) // inside the desk folder counts as the desk (role.ts)
  expect(first(world(), { cwd: `${HOME}/.lean-agent/threads/t5` })).toContain('a thread folder')
})

test('LOGIN: no login (or an "expired" answer) says claude auth login and that the module loads at the next turn; a past loginExpiresAt alone is only a fact', () => {
  const past = world({ cmds: { 'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: true, loginExpiresAt: NOW - 3_600_000 }), stderr: '' } } })
  expect(first(past)).toMatch(/^NO-CAUSE-FOUND/)
  expect(diagnose(ctx(past)).lines.join('\n')).toContain('login time 2026-11-30 11:00 UTC (passed; claude auth status still says logged in)')
  const out = world({ cmds: { 'claude auth status': { code: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: '' } } })
  const line = first(out)
  expect(line).toMatch(/^LOGIN: claude auth status says: not logged in/)
  expect(line).toContain('claude auth login')
  expect(line).toContain('send one more message in this session')
  const text = world({ cmds: { 'claude auth status': { code: 1, stdout: '', stderr: 'Error: login expired' } } })
  expect(first(text)).toMatch(/^LOGIN: claude auth status: Error: login expired/)
  // an error that merely mentions logging in is not a verdict
  const net = world({ cmds: { 'claude auth status': { code: 1, stdout: '', stderr: 'could not reach the server to log in' } } })
  expect(first(net)).toMatch(/^NO-CAUSE-FOUND/)
  // an unreadable answer is "unknown", not a verdict
  const odd = world({ cmds: { 'claude auth status': { code: 2, stdout: '', stderr: 'boom' } } })
  expect(first(odd)).toMatch(/^NO-CAUSE-FOUND/)
  expect(diagnose(ctx(odd)).lines.join('\n')).toContain('login: unknown: claude auth status gave no answer I could read (exit 2: boom)')
  // no claude on PATH at all: unknown too
  const none = world({ cmds: { 'claude auth status': null as any, 'claude plugin list --json': null as any } })
  expect(diagnose(ctx(none)).lines.join('\n')).toContain('login: unknown: the claude command was not found on PATH')
})

test('PLUGIN-DISABLED: switched off in the list, or by a project settings file', () => {
  const off = world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', enabled: false }]), stderr: '' } } })
  expect(first(off)).toMatch(/^PLUGIN-DISABLED: the lean-agent plugin is installed \(1\.0\.38\) but switched off\. Next: run `claude plugin enable lean-agent`/)
  const proj = world({ files: { [`${DESK}/.claude/settings.json`]: JSON.stringify({ enabledPlugins: { 'lean-agent@acme': false } }) } })
  expect(first(proj)).toContain('(desk project settings)')
  // the files alone (no claude command): the registry and the user settings
  const files = world({
    cmds: { 'claude plugin list --json': null as any },
    files: { [`${HOME}/.claude/plugins/installed_plugins.json`]: JSON.stringify({ plugins: { 'lean-agent@acme': [{ version: '1.0.38' }] } }), [`${HOME}/.claude/settings.json`]: JSON.stringify({ enabledPlugins: { 'lean-agent@acme': false } }) },
  })
  expect(first(files)).toMatch(/^PLUGIN-DISABLED/)
})

test('PLUGIN-OLD: the installed plugin is newer than this session loaded, or older than this copy', () => {
  const newer = world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.40', enabled: true }]), stderr: '' } } })
  const a = first(newer)
  expect(a).toMatch(/^PLUGIN-OLD: this session loaded lean-agent 1\.0\.38, but 1\.0\.40 is installed/)
  expect(a).not.toMatch(/new session/i)
  const older = world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.36', enabled: true }]), stderr: '' } } })
  expect(first(older)).toMatch(/^PLUGIN-OLD: lean-agent 1\.0\.36 is installed, older than this copy \(1\.0\.38\)\. Next: run `claude plugin update lean-agent`/)
  expect(first(world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.9', enabled: true }]), stderr: '' } } }))).toMatch(/^PLUGIN-OLD/) // 1.0.9 < 1.0.38 by number, not text
})

test('PLUGIN-OLD is not claimed for a dev copy: a check that does not live in the plugin cache only gets a note', () => {
  const dev = '/work/lean-agent/plugins/lean-agent'
  const w = world({
    files: { [`${dev}/.claude-plugin/plugin.json`]: JSON.stringify({ version: '1.0.39' }), [`${dev}/opener/open-desk.sh`]: OPENER },
    cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', enabled: true }]), stderr: '' } },
  })
  expect(first(w, { root: dev })).toMatch(/^NO-CAUSE-FOUND/)
  expect(diagnose(ctx(w, { root: dev })).lines.join('\n')).toContain('not in the plugin cache (a dev copy?)')
})

test('Windows paths: backslashes, a drive letter in either case and a trailing slash still find the desk folder and its trust', () => {
  const home = 'C:\\Users\\acme'
  const deskWin = `${home}/lean-agent-desk` // the script joins with "/", the engine and the registry write backslashes
  const w = world({
    files: {
      [deskWin]: '',
      [`${home}/.claude.json`]: JSON.stringify({ projects: { 'c:\\Users\\acme\\lean-agent-desk': { hasTrustDialogAccepted: true } } }),
      [`${home}/.lean-agent/bin/open-desk.sh`]: OPENER,
      [`${ROOT}/.claude-plugin/plugin.json`]: JSON.stringify({ version: '1.0.38' }),
      [`${ROOT}/opener/open-desk.sh`]: OPENER,
    },
  })
  const winIo: Io = { ...io(w), real: p => p.replace(/\//g, '\\') }
  const c = (cwd: string) => ({ ...ctx(w, { home, cwd, env: { CLAUDE_CONFIG_DIR: '/h/.claude' } }), io: winIo })
  expect(collect(c('C:\\Users\\acme\\lean-agent-desk')).inDesk).toBe(true)
  expect(collect(c('c:\\Users\\acme\\lean-agent-desk\\')).inDesk).toBe(true)
  expect(collect(c('C:\\Users\\acme\\lean-agent-desk\\sub')).inDesk).toBe(true)
  expect(collect(c('C:\\Users\\acme\\lean-agent-desk-old')).inDesk).toBe(false)
  expect(collect(c('C:\\Users\\acme\\lean-agent-desk')).setup.trusted).toBe(true)
  expect(diagnose(c('C:\\Users\\acme\\lean-agent-desk')).decision.verdict).toBe('NO-CAUSE-FOUND')
})

test('SETUP-MISSING: untrusted desk folder, a stale opener, a missing launch agent on macOS; each names /lean-agent-setup', () => {
  const untrusted = world({ files: { [`${HOME}/.claude.json`]: JSON.stringify({ projects: {} }) } })
  expect(first(untrusted)).toMatch(/^SETUP-MISSING: the desk folder is not trusted\. Next: type \/lean-agent-setup/)
  const stale = world({ files: { [`${HOME}/.lean-agent/bin/open-desk.sh`]: '#!/bin/sh\nold\n' } })
  expect(first(stale)).toContain('the login opener script is differs')
  const mac = world()
  expect(first(mac, { platform: 'darwin' })).toContain('the login launch agent is not installed')
  mac.files[`${HOME}/Library/LaunchAgents/com.lean-agent.desk.plist`] = '<plist/>'
  expect(first(mac, { platform: 'darwin' })).toMatch(/^NO-CAUSE-FOUND/)
})

test('the order: an old desk beats a login problem, a disabled plugin beats both; the other facts are still printed', () => {
  const both = world({
    files: { [`${HOME}/.lean-agent/desk/old-desk.json`]: JSON.stringify({ sid: SID, restartedAt: NOW - 3_600_000 }) },
    cmds: { 'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: '' } },
  })
  const r = diagnose(ctx(both))
  expect(r.decision.verdict).toBe('OLD-DESK')
  expect(r.lines.join('\n')).toContain('login: claude auth status says: not logged in')
  const off = world({ cmds: { 'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: '' }, 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', enabled: false }]), stderr: '' } } })
  expect(diagnose(ctx(off)).decision.verdict).toBe('PLUGIN-DISABLED')
})

test('the report: one verdict line first, the facts after it, the hooks-module line to look for last; only NOT-DESK-FOLDER says "new session"', () => {
  const seen = new Set<Verdict>()
  const cases: [World, Partial<Ctx>][] = [
    [world({ files: { [`${HOME}/.lean-agent/desk/old-desk.json`]: JSON.stringify({ sid: SID, restartedAt: NOW }) } }), {}],
    [world(), { cwd: '/work/acme' }],
    [world({ cmds: { 'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: '' } } }), {}],
    [world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', enabled: false }]), stderr: '' } } }), {}],
    [world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.40', enabled: true }]), stderr: '' } } }), {}],
    [world({ files: { [`${HOME}/.claude.json`]: '{}' } }), {}],
    [world(), {}],
    [world({ files: { [`${HOME}/.lean-agent/logs/mod-errors.jsonl`]: errLine(SID, 'turn.start', 'boom') } }), {}],
    [world({ files: { [`${HOME}/.lean-agent/logs/mod-errors.jsonl`]: slowLine(SID, 'prompt.submit', 14_000) } }), {}],
    [world({ files: { [`${HOME}/.lean-agent/heartbeat/${SID}.json`]: beatFile(NOW - 20 * 60_000) } }), { env: { CLAUDE_CODE_SESSION_ID: SID } }],
    [world(), { env: { CLAUDE_CODE_SESSION_ID: SID } }],
    [world({ files: { [`${HOME}/.lean-agent/logs/startup.json`]: JSON.stringify({ sessions: [{ sid: SID, at: NOW - 60_000, phases: { 'session.start': 9_000 }, maxLoopGapMs: 0, maxLoopGapAt: 0, worktrees: 3, heartbeat: NOW }] }) } }), {}],
  ]
  for (const [w, o] of cases) {
    const lines = diagnose(ctx(w, o)).lines
    const v = lines[0]!.split(':')[0] as Verdict
    seen.add(v)
    expect(VERDICTS).toContain(v)
    expect(lines.filter(l => /^[A-Z][A-Z-]+: /.test(l)).length).toBe(1) // ONE verdict line
    expect(lines.length).toBeGreaterThanOrEqual(8)
    expect(lines.at(-1)).toContain('"lean-agent: hooks module not loaded: ..."')
    expect(lines.at(-1)).toContain('flag fetch has not answered the rollout switch')
    // "new session" is the FIRST step of NOT-DESK-FOLDER only; after a mod that went away it is the LAST one, after /reload-plugins --force
    expect(/new session/i.test(lines[0]!)).toBe(v === 'NOT-DESK-FOLDER' || v === 'MOD-UNLOADED' || v === 'MOD-NEVER-LOADED')
    if (v === 'MOD-UNLOADED' || v === 'MOD-NEVER-LOADED') expect(lines[0]!.indexOf('/reload-plugins --force')).toBeGreaterThan(0)
    if (v === 'MOD-UNLOADED' || v === 'MOD-NEVER-LOADED') expect(lines[0]!.indexOf('/reload-plugins --force')).toBeLessThan(lines[0]!.search(/new session/i))
    expect(lines.join('\n')).not.toMatch(/sk-ant|@acme|\bemail\b/) // no credential, plugin marketplace or account text
  }
  expect([...seen].sort()).toEqual([...VERDICTS].sort())
  expect(render(collect(ctx(world())), decide(collect(ctx(world()))))[0]).toMatch(/^NO-CAUSE-FOUND/)
})

test('MOD-UNLOADED: a heartbeat older than 3 minutes in a session that is in use says when the mod stopped; /reload-plugins --force comes first, a new session last', () => {
  const stopped = NOW - 48 * 60_000
  const w = world({ files: { [HB]: beatFile(stopped) } })
  const line = first(w, INSIDE)
  expect(line).toMatch(new RegExp(`^MOD-UNLOADED: the mod ran here until ${hhmm(stopped)} and then stopped without the session ending: Claude Code turned the plugin's hooks module off in this process`))
  expect(line).toContain('run `claude auth status`')
  expect(line).toContain('type /reload-plugins --force in this session')
  expect(line).toContain('send one more message')
  expect(line).toContain('open a new session in ~/lean-agent-desk')
  expect(line.indexOf('/reload-plugins --force')).toBeLessThan(line.indexOf('send one more message'))
  expect(line.indexOf('send one more message')).toBeLessThan(line.indexOf('new session'))
  expect(line).toContain(`the desk record names session ${SID.slice(0, 8)}`) // (no handover file: the desk record, desk.json, is what is left to say)
  expect(first(world({ files: { [HB]: beatFile(stopped), [`${HOME}/.lean-agent/desk/handover.md`]: '#' } }), INSIDE)).toContain('the handover is ready')
  const bare = world({ files: { [HB]: beatFile(stopped) } })
  delete bare.files[`${HOME}/.lean-agent/desk.json`]
  expect(first(bare, INSIDE)).toContain('no handover is waiting')
  // a fresh heartbeat (under 3 minutes) is a healthy mod
  expect(first(world({ files: { [HB]: beatFile(NOW - 2 * 60_000) } }), INSIDE)).toMatch(/^NO-CAUSE-FOUND/)
  // not in use (nothing says the session is alive: another terminal, no environment, a transcript untouched for hours): no claim
  expect(first(w)).toMatch(/^NO-CAUSE-FOUND/)
  const transcript = `${HOME}/.claude/projects/${DESK.replace(/[^A-Za-z0-9]/g, '-')}/${SID}.jsonl`
  expect(first(world({ files: { [HB]: beatFile(stopped) }, mtimes: { [transcript]: NOW - 5 * 3_600_000 } }))).toMatch(/^NO-CAUSE-FOUND/)
  expect(first(world({ files: { [HB]: beatFile(stopped) }, mtimes: { [transcript]: NOW - 60_000 } }))).toMatch(/^MOD-UNLOADED/) // the transcript was written a minute ago
  // the causes outside the mod come first
  const login = world({ files: { [HB]: beatFile(stopped) }, cmds: { 'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: '' } } })
  expect(first(login, INSIDE)).toMatch(/^LOGIN: /)
  expect(diagnose(ctx(login, INSIDE)).lines.join('\n')).toContain('mod: NOT ALIVE: heartbeat at')
})

test('MOD-NEVER-LOADED: no heartbeat file for this session, the plugin installed and enabled, the session in use; not for a plain folder, a disabled plugin or a guessed id', () => {
  const line = first(world(), INSIDE)
  expect(line).toMatch(/^MOD-NEVER-LOADED: the mod never started in this session \(no heartbeat file for it\): look for the "lean-agent: hooks module not loaded" line at the top of the session\. Next: type \/reload-plugins --force in this session/)
  expect(line).toContain('then open a new session in ~/lean-agent-desk')
  expect(first(world(), { ...INSIDE, cwd: '/work/acme' })).toMatch(/^NOT-DESK-FOLDER/) // a plain session never writes one
  expect(first(world({ cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', enabled: false }]), stderr: '' } } }), INSIDE)).toMatch(/^PLUGIN-DISABLED/)
  expect(first(world({ newest: SID }), { sid: '', env: {} })).toMatch(/^NO-CAUSE-FOUND/) // a guess is no proof
  // a thread folder has heartbeats too
  const t = `${HOME}/.lean-agent/threads/t5`
  expect(first(world(), { ...INSIDE, cwd: t })).toMatch(/^MOD-NEVER-LOADED/)
})

test('MOD-CRASHED: errors in the mod\'s log (or the heartbeat) for THIS session: count, last time, event, message, /reload-plugins --force and the log file to send; another session\'s errors are none of its business', () => {
  const log = errLine(SID, 'turn.start', 'x is not a function', NOW - 48 * 60_000) + errLine(SID, 'ui.render', 'Cannot read properties of undefined', NOW - 5 * 60_000) + errLine(OTHER, 'prompt.submit', 'elsewhere')
  const line = first(world({ files: { [LOGF]: log } }))
  expect(line).toBe(`MOD-CRASHED: the mod threw 2 errors in this session in the last 60 min; the last at ${hhmm(NOW - 5 * 60_000)} in ui.render: Cannot read properties of undefined. Next: type /reload-plugins --force in this session; send ~/.lean-agent/logs/mod-errors.jsonl with your feedback (it holds no file contents).`)
  expect(first(world({ files: { [LOGF]: errLine(OTHER, 'turn.start', 'elsewhere') } }))).toMatch(/^NO-CAUSE-FOUND/)
  // (1.0.43) the heartbeat's own count has no time of any record: it is named, never a verdict (the log's records carry the time)
  const beatOnly = diagnose(ctx(world({ files: { [HB]: beatFile(NOW - 60_000, { errors: 3, lastError: 'tool.call: boom' }) } }), INSIDE))
  expect(beatOnly.lines[0]).toMatch(/^NO-CAUSE-FOUND/)
  expect(beatOnly.lines.join('\n')).toContain("history: 3 more in the heartbeat's own count (no time to judge them by): not counted")
  expect(first(world({ files: { [LOGF]: errLine(SID, 'x', 'y') + 'not json\n' } }))).toMatch(/^MOD-CRASHED: the mod threw 1 error in/)
  // before MOD-UNLOADED, after the login and the plugin
  expect(first(world({ files: { [LOGF]: log, [HB]: beatFile(NOW - 60 * 60_000) } }), INSIDE)).toMatch(/^MOD-CRASHED/)
  expect(first(world({ files: { [LOGF]: log }, cmds: { 'claude auth status': { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: '' } } }))).toMatch(/^LOGIN/)
  expect(first(world({ files: { [LOGF]: log }, cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.38', enabled: false }]), stderr: '' } } }))).toMatch(/^PLUGIN-DISABLED/)
  expect(first(world({ files: { [LOGF]: log }, cmds: { 'claude plugin list --json': { code: 0, stdout: JSON.stringify([{ id: 'lean-agent@acme', version: '1.0.40', enabled: true }]), stderr: '' } } }))).toMatch(/^PLUGIN-OLD/)
  // the facts line names the log
  expect(diagnose(ctx(world({ files: { [LOGF]: log } }))).lines.join('\n')).toContain("2 errors in the mod's log (last: ui.render: Cannot read properties of undefined)")
})

test('MOD-SLOW: a hook of 10 s or five slow ones; a thread lean_* tool that ran long (a test run) and a tool call do not count (a desk tool from 10 s does); errors beat it', () => {
  const slow = slowLine(SID, 'prompt.submit', 14_000)
  expect(first(world({ files: { [LOGF]: slow } }))).toMatch(/^MOD-SLOW: a lean-agent step ran for 14 s: prompt\.submit\. 1 slow step in this session \(last 60 min\); the worst: prompt\.submit 14 s at /)
  expect(first(world({ files: { [LOGF]: slow } }))).toContain('type /reload-plugins --force in this session')
  expect(first(world({ files: { [LOGF]: slowLine(SID, 'turn.complete', 3_000).repeat(5) } }))).toMatch(/^MOD-SLOW: a lean-agent step ran for 3 s: turn\.complete\. 5 slow steps/)
  expect(first(world({ files: { [LOGF]: slowLine(SID, 'turn.complete', 3_000).repeat(4) } }))).toMatch(/^NO-CAUSE-FOUND/)
  expect(first(world({ files: { [LOGF]: JSON.stringify({ ts: NOW, kind: 'slow', sid: SID, event: 'tool.call:lean_run', tool: 'lean_run', ms: 40_000 }) + '\n' + slowLine(SID, 'tool.call:Bash', 90_000) } }))).toMatch(/^NO-CAUSE-FOUND/)
  expect(first(world({ files: { [LOGF]: slow + errLine(SID, 'a', 'b') } }))).toMatch(/^MOD-CRASHED/)
  // (1.0.43) the heartbeat's own slow count has no time of any record: named in the history line, never a verdict
  const beatOnly = diagnose(ctx(world({ files: { [HB]: beatFile(NOW - 30_000, { slow: { n: 2, maxMs: 12_000, last: 'turn.start 12 s' } }) } })))
  expect(beatOnly.lines[0]).toMatch(/^NO-CAUSE-FOUND/)
  expect(beatOnly.lines.join('\n')).toContain("history: 2 more in the heartbeat's own count (no time to judge them by): not counted")
})

// 1.0.43: "MOD-SLOW never goes away" (field, 1.0.42 selftest): the 14 slow records of the 1.0.40 timers kept the verdict long after 1.0.41 fixed them. Only THIS session's records of the last 60
// minutes count; older ones are one history line and never a verdict. The same rule for errors and for the start's busy step / event-loop gap.
const OLD_TIMER = (ts: number) => JSON.stringify({ ts, kind: 'slow', sid: SID, event: 'timer 10s #10', what: 'timer 10s #10 = first-turn watch', ms: 10_000, version: '1.0.40' }) + '\n'
test('MOD-SLOW counts only this session\'s last 60 minutes: old records alone give NO-CAUSE-FOUND and ONE history line naming the culprit; current ones give MOD-SLOW naming the culprits', () => {
  const before = NOW - 61 * 60_000
  const old = OLD_TIMER(before).repeat(14)
  const r = diagnose(ctx(world({ files: { [LOGF]: old } })))
  expect(r.decision.verdict).toBe('NO-CAUSE-FOUND')
  expect(r.lines[0]).toContain(`(older records of this session do not count, only the last 60 min: 14 slow hooks before ${stamp(NOW - 60 * 60_000)}, last: timer 10s #10 (first-turn watch): not counted; the worst of them: timer 10s #10 (first-turn watch) 14 x 10 s, all older than the window)`)
  const hist = r.lines.filter(l => l.startsWith('history: '))
  expect(hist).toEqual([`history: 14 slow hooks before ${stamp(NOW - 60 * 60_000)}, last: timer 10s #10 (first-turn watch): not counted`])
  expect(r.lines.find(l => l.startsWith('counted: '))).toBe(`counted: this session's records since ${stamp(NOW - 60 * 60_000)} (the last 60 min): 0 errors, 0 slow hooks`)
  // the same records inside the window are the verdict, with the culprit named
  const now = diagnose(ctx(world({ files: { [LOGF]: OLD_TIMER(NOW - 59 * 60_000).repeat(14) } })))
  expect(now.decision.verdict).toBe('MOD-SLOW')
  expect(now.lines[0]).toMatch(/^MOD-SLOW: a lean-agent step ran for 10 s: timer 10s #10 \(first-turn watch\)\. 14 slow steps in this session \(last 60 min\); the worst: timer 10s #10 \(first-turn watch\) 14 x 10 s/)
  expect(now.lines.filter(l => l.startsWith('history: '))).toEqual([])
  // old and current together: the verdict counts the current ones only, the old ones are the history line
  const both = diagnose(ctx(world({ files: { [LOGF]: old + OLD_TIMER(NOW - 60_000).repeat(5) } })))
  expect(both.decision.verdict).toBe('MOD-SLOW')
  expect(both.lines[0]).toContain('5 slow steps in this session (last 60 min)')
  expect(both.lines.find(l => l.startsWith('history: '))).toContain('14 slow hooks before')
  // another session's records are neither counted nor in the history; a record without a time is old
  expect(diagnose(ctx(world({ files: { [LOGF]: OLD_TIMER(NOW - 60_000).replace(SID, OTHER).repeat(9) } }))).lines.filter(l => l.startsWith('history: '))).toEqual([])
  expect(first(world({ files: { [LOGF]: JSON.stringify({ kind: 'slow', sid: SID, event: 'turn.start', ms: 30_000 }) + '\n' } }))).toMatch(/^NO-CAUSE-FOUND.*1 slow hook before/)
  // errors too: an old error is history, a recent one is MOD-CRASHED
  expect(first(world({ files: { [LOGF]: errLine(SID, 'ui.render', 'boom', before) } }))).toMatch(/^NO-CAUSE-FOUND.*1 error before .*, last: ui\.render: not counted/)
  expect(first(world({ files: { [LOGF]: errLine(SID, 'ui.render', 'boom', before) + errLine(SID, 'turn.start', 'again', NOW - 60_000) } }))).toMatch(/^MOD-CRASHED: the mod threw 1 error in this session in the last 60 min/)
  // the window edge: exactly 60 minutes old still counts
  expect(first(world({ files: { [LOGF]: OLD_TIMER(NOW - 60 * 60_000) } }))).toMatch(/^MOD-SLOW/)
})

test('MOD-BUSY follows the same window: a start step or an event-loop gap older than 60 minutes is not a verdict', () => {
  const STARTUP = `${HOME}/.lean-agent/logs/startup.json`
  const file = (o: Record<string, unknown>) => JSON.stringify({ sessions: [{ sid: SID, at: NOW - 40 * 60_000, phases: {}, maxLoopGapMs: 0, maxLoopGapAt: 0, worktrees: 1, heartbeat: NOW - 60_000, ...o }] })
  expect(first(world({ files: { [STARTUP]: file({ maxLoopGapMs: 51_000, maxLoopGapAt: NOW - 30 * 60_000 }) } }))).toMatch(/^MOD-BUSY/)
  expect(first(world({ files: { [STARTUP]: file({ maxLoopGapMs: 51_000, maxLoopGapAt: NOW - 90 * 60_000 }) } }))).toMatch(/^NO-CAUSE-FOUND/)
  expect(first(world({ files: { [STARTUP]: file({ at: NOW - 2 * 3_600_000, phases: { 'session.start': 20_000 } }) } }))).toMatch(/^NO-CAUSE-FOUND/)
  expect(first(world({ files: { [STARTUP]: file({ phases: { 'session.start': 20_000 } }) } }))).toMatch(/^MOD-BUSY/)
})

// 1.0.41: the verdict names WHAT ran (the incident: "a hook ran for 927 s ... the last: timer 10s #10 2.1 s" named no culprit)
test('MOD-SLOW names the culprits: the worst step first, then the top three by max and by total, with the specific next step for a heavy step', () => {
  const row = (event: string, what: string, ms: number, ts: number, tool = '') => JSON.stringify({ ts, kind: 'slow', sid: SID, event, what, ms, ...(tool ? { tool } : {}), version: '1.0.40' }) + '\n'
  const log = row('tool.call:lean_doctor', 'lean_doctor worktrees', 927_000, NOW - 30 * 60_000, 'lean_doctor') + row('timer 10s #10', 'timer 10s #10 = first-turn watch', 2_100, NOW - 60_000).repeat(369) + row('timer 60s #19', 'timer 60s #19 = budget parks', 3_000, NOW - 120_000).repeat(2)
  const lines = diagnose(ctx(world({ files: { [LOGF]: log } }))).lines
  expect(lines[0]).toMatch(/^MOD-SLOW: a lean-agent step ran for 927 s: lean_doctor worktrees\. 372 slow steps in this session \(last 60 min\); the worst: lean_doctor worktrees 927 s at \d\d:\d\d; /)
  expect(lines[0]).toContain('timer 10s #10 (first-turn watch) 369 x 2.1 s')
  expect(lines[0]).toContain('timer 60s #19 (budget parks) 2 x 3 s')
  expect(lines[0]).toContain('run the worktree analysis as a job: ask the desk "show the worktrees"')
  // a timer is the culprit: the advice is about timers, not about a job
  const timers = diagnose(ctx(world({ files: { [LOGF]: row('timer 10s #10', 'timer 10s #10 = first-turn watch', 2_100, NOW - 60_000).repeat(6) } }))).lines[0]!
  expect(timers).toMatch(/^MOD-SLOW: a lean-agent step ran for 2\.1 s: timer 10s #10 \(first-turn watch\)\. 6 slow steps/)
  expect(timers).toContain('a desk timer is slow')
  // a desk tool under 10 s, and a thread's lean_run of any length, do not count
  expect(first(world({ files: { [LOGF]: row('tool.call:lean_doctor', 'lean_doctor check', 9_000, NOW - 1000, 'lean_doctor') + row('tool.call:lean_run', 'lean_run', 400_000, NOW - 1000, 'lean_run') } }))).toMatch(/^NO-CAUSE-FOUND/)
})

const STARTUP = `${HOME}/.lean-agent/logs/startup.json`
const startupFile = (o: Record<string, unknown>, sid = SID) => JSON.stringify({ sessions: [{ sid: OTHER, at: NOW - 3_600_000, phases: { 'session.start': 20_000 }, maxLoopGapMs: 30_000, maxLoopGapAt: NOW, worktrees: 1, heartbeat: NOW }, { sid, at: NOW - 40 * 60_000, phases: {}, maxLoopGapMs: 0, maxLoopGapAt: 0, worktrees: 44, heartbeat: NOW - 60_000, ...o }] })

test('MOD-BUSY: a start phase or an event-loop gap over 5 s in THIS session says how long, when, and that a busy mod cannot answer the app; the other sessions\' rows are none of its business', () => {
  const gapAt = NOW - 30 * 60_000
  const gap = first(world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 51_000, maxLoopGapAt: gapAt }) } }))
  expect(gap).toMatch(new RegExp(`^MOD-BUSY: the mod was blocked for 51 s at ${hhmm(gapAt)}: its event loop did not answer \\(a 1 s tick came late\\); 44 worktrees are registered\\. A mod that is busy cannot answer the app's own calls`))
  expect(gap).toContain('type /reload-plugins --force in this session')
  expect(gap).toContain('~/.lean-agent/logs/startup.json')
  expect(gap).not.toMatch(/new session/i)
  const phase = first(world({ files: { [STARTUP]: startupFile({ phases: { 'step:tool pool refresh': 7_400, 'session.start': 8_000 } }) } }))
  expect(phase).toMatch(/^MOD-BUSY: the mod was blocked for 8 s at \d\d:\d\d: its start step "session\.start" took that long/)
  expect(first(world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 4_900, phases: { 'session.start': 4_900 } }) } }))).toMatch(/^NO-CAUSE-FOUND/)
  expect(first(world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 90_000 }, OTHER) } }))).toMatch(/^NO-CAUSE-FOUND/) // only another session's row
  // before MOD-UNLOADED, after MOD-SLOW / MOD-CRASHED
  const stopped = world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 51_000, maxLoopGapAt: gapAt }), [HB]: beatFile(NOW - 48 * 60_000) } })
  expect(first(stopped, INSIDE)).toMatch(/^MOD-BUSY/)
  expect(first(world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 51_000 }), [LOGF]: slowLine(SID, 'prompt.submit', 14_000) } }))).toMatch(/^MOD-SLOW/)
  expect(first(world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 51_000 }), [LOGF]: errLine(SID, 'a', 'b') } }))).toMatch(/^MOD-CRASHED/)
  expect(diagnose(ctx(world({ files: { [STARTUP]: startupFile({ maxLoopGapMs: 2_000, phases: { 'step:pane': 900 } }) } }))).lines.join('\n')).toContain('start: the slowest step "step:pane" 0.9 s; longest event-loop gap 2 s')
  expect(diagnose(ctx(world())).lines.join('\n')).toContain('start: no record for this session in logs/startup.json')
})

// ---- the old desk through the hooks of a live session: it is a desk (by folder), keeps its desk tools, and every prompt carries the one line ----
test('the old desk keeps lean_doctor and lean_thread, and each prompt it gets carries the line that a newer desk took over', { timeoutMs: 20_000 }, async ($, on) => {
  resetLocks()
  resetViewCache()
  const h = fakeHost(on)
  const tools: string[] = []
  const seen: any[] = []
  on('session.id', () => ({ value: 'S1' }) as any)
  on('prompt.submit', (_: any, e: any) => { seen.push(e); return e })
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => { tools.push(e.name); return { value: { tool: `mcp__lean-agent__${e.name}` } } })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any) // (a desk claims desk.json at its start)
  // Restart desk ran and the new desk S2 took over: desk.json names it, old-desk.json records this one
  h.files.set('/h/.lean-agent/desk.json', JSON.stringify({ sid: 'S2', startedSid: 'S2', startedAt: Date.parse('2026-11-30T09:41:00Z') }))
  h.files.set('/h/.lean-agent/desk/old-desk.json', JSON.stringify({ sid: 'S1', title: 'acme desk', restartedAt: Date.parse('2026-11-30T09:40:00Z'), newSid: 'S2', handover: true }))
  expect(tools).toContain('lean_doctor')
  expect(tools).toContain('lean_thread')
  for (const text of ['hello', 'and again']) {
    await $.prompt.submit({ text, origin: { kind: 'composer' } } as any)
    const ctxLines: string[] = (seen.at(-1)?.context ?? []).filter((l: string) => /replaced by a newer one/.test(l))
    expect(ctxLines.length).toBe(1) // one line per prompt, not several
    expect(ctxLines[0]).toContain('replaced by a newer one at 09:41 UTC (the newest session in ~/lean-agent-desk): continue there. Anything you type here is not seen by the new desk')
  }
})

test('the retired line names the time, the newest session of the desk folder and says that typing here is not seen', () => {
  expect(retiredLine({ startedAt: Date.parse('2026-03-02T09:41:00Z') })).toContain('"this desk was replaced by a newer one at 09:41 UTC (the newest session in ~/lean-agent-desk): continue there. Anything you type here is not seen by the new desk"')
  expect(retiredLine({ startedAt: 0 })).toContain('"this desk was replaced by a newer one (the newest session in ~/lean-agent-desk): continue there.')
})
