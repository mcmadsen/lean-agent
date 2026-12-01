// Removals are explicit (1.0.40). Everything the mod takes out of a session by an env switch, a deny rule, a settings key or the static baseline has an
// entry in removals.ts (what, for whom, why, which capability it costs, since when), and a thread never carries a desk-only removal by accident.
// Why: 1.0.15 switched the claude.ai connectors off for the desk (a deliberate token saving) and a thread inherited it: connectors unreachable in threads
// until 1.0.39, with no spec that asked "can a thread reach a connector". These specs fail the moment a key is added to DESK_ENV / THREAD_ENV / a deny
// list without a declared removal, or a desk-only key reaches a thread's start.
import { expect, test } from 'claude-code/testing'
import { CAPABILITIES } from './capabilitydata'
import { BASELINE_ASK, BASELINE_DENY } from './deskbaseline'
import { BUILTIN_TOOLS, CONNECTORS_ENV, DESK_ENV, THREAD_ENV, THREAD_NEVER, THREAD_SPAWN_ENV, deskSettings, threadSettings, threadSpawnArgv } from './leantools'
import { DESK_MOD_TOOLS, DESK_TOOLS } from './guard'
import { REMOVALS } from './removals'

const keysFor = (who: 'desk' | 'thread' | 'lite', prefix: string): string[] =>
  REMOVALS.filter(r => r.for === who).flatMap(r => r.keys).filter(k => k.startsWith(prefix + ':')).map(k => k.slice(prefix.length + 1))
const missing = (code: string[], declared: string[]): string[] => code.filter(k => !declared.includes(k))
const stale = (declared: string[], code: string[]): string[] => declared.filter(k => !code.includes(k))

test('removals: every entry is well formed, ids are unique, the capability it costs exists in capabilities.json', () => {
  const ids = REMOVALS.map(r => r.id)
  expect(ids.length).toBe(new Set(ids).size)
  const caps = new Set(CAPABILITIES.map(c => c.id))
  for (const r of REMOVALS) {
    expect([r.id, /^[a-z][a-z0-9-]*$/.test(r.id)]).toEqual([r.id, true])
    expect([r.id, ['desk', 'thread', 'lite'].includes(r.for)]).toEqual([r.id, true])
    expect([r.id, r.what.length > 10, r.reason.length > 10]).toEqual([r.id, true, true])
    expect([r.id, /^1\.\d+\.\d+$/.test(r.since)]).toEqual([r.id, true])
    expect([r.id, r.capability, caps.has(r.capability)]).toEqual([r.id, r.capability, true]) // the capability a removal costs is a registry entry, so a release review finds it
    for (const k of r.keys) expect([r.id, k, /^(env|deny|setting|baseline-deny|baseline-ask|defer|guard):[A-Za-z0-9_.:-]+$/.test(k)]).toEqual([r.id, k, true])
  }
})

test('removals: every key of DESK_ENV and THREAD_ENV is declared for its session, and an entry names no env key the code does not have', () => {
  expect(missing(Object.keys(DESK_ENV), keysFor('desk', 'env'))).toEqual([])
  expect(missing(Object.keys(THREAD_ENV), keysFor('thread', 'env'))).toEqual([])
  expect(stale(keysFor('desk', 'env'), Object.keys(DESK_ENV))).toEqual([])
  expect(stale(keysFor('thread', 'env'), Object.keys(THREAD_ENV))).toEqual([])
})

test('removals: every deny rule of the desk and of a thread is declared; the static baseline and every other settings key too', () => {
  const desk = deskSettings()
  expect(missing(desk.permissions.deny, keysFor('desk', 'deny'))).toEqual([]) // a new built-in tool is denied on the desk by default: it must be named here
  expect(stale(keysFor('desk', 'deny'), desk.permissions.deny)).toEqual([])
  expect(missing([...THREAD_NEVER], keysFor('thread', 'deny'))).toEqual([])
  expect(stale(keysFor('thread', 'deny'), [...THREAD_NEVER])).toEqual([])
  expect(threadSettings().permissions.deny.sort()).toEqual([...THREAD_NEVER].sort())
  // every built-in tool is either denied on the desk or one the desk may call (DESK_TOOLS, SendMessage): none falls between the two
  for (const t of BUILTIN_TOOLS) expect([t, desk.permissions.deny.includes(t) || DESK_TOOLS.includes(t) || DESK_MOD_TOOLS.includes(t)]).toEqual([t, true])
  // the baseline in deskbaseline.ts
  expect(missing([...BASELINE_DENY], keysFor('desk', 'baseline-deny'))).toEqual([])
  expect(missing([...BASELINE_ASK], keysFor('desk', 'baseline-ask'))).toEqual([])
  expect(stale(keysFor('desk', 'baseline-deny'), [...BASELINE_DENY])).toEqual([])
  expect(stale(keysFor('desk', 'baseline-ask'), [...BASELINE_ASK])).toEqual([])
  // any other key the desk fragment writes (enableAllProjectMcpServers)
  const other = Object.keys(desk).filter(k => k !== 'permissions' && k !== 'env')
  expect(missing(other, keysFor('desk', 'setting'))).toEqual([])
  expect(stale(keysFor('desk', 'setting'), other)).toEqual([])
  expect(Object.keys(threadSettings()).filter(k => k !== 'permissions' && k !== 'env')).toEqual([]) // a thread fragment writes no other key
})

test('removals: a desk-only removal never reaches a thread: what a thread start receives has no desk-only key unless declared inherited', () => {
  // what a thread's start carries: its settings env (THREAD_ENV) and the --settings flag of its spawn (THREAD_SPAWN_ENV): the engine reads some switches
  // from the PROCESS environment first, so a key both sides set with different values must be named by the flag (the 1.0.39 connectors fix)
  const flag = threadSpawnArgv()
  expect(flag[0]).toBe('--settings')
  const spawnEnv: Record<string, string> = JSON.parse(String(flag[1])).env
  expect(spawnEnv).toEqual(THREAD_SPAWN_ENV)
  const received = { ...threadSettings().env, ...spawnEnv }
  const deskOnly = Object.keys(DESK_ENV).filter(k => !(k in THREAD_ENV))
  expect(deskOnly.length).toBeGreaterThan(0)
  for (const k of deskOnly) expect([k, k in received]).toEqual([k, false]) // never copied into what a thread receives
  // the declaration of what the desk's process carries into a thread: computed from the two tables, written in removals.ts
  for (const r of REMOVALS.filter(x => x.for === 'desk')) {
    for (const key of r.keys.filter(k => k.startsWith('env:'))) {
      const k = key.slice(4)
      const computed = !(k in THREAD_ENV) ? 'inherited' : THREAD_ENV[k] === DESK_ENV[k] ? 'same' : 'overridden'
      expect([k, r.threads]).toEqual([k, computed]) // a desk-only key is declared `inherited`, never silent
      if (computed === 'overridden') expect([k, spawnEnv[k]]).toEqual([k, THREAD_ENV[k]]) // the thread's value is on its start, not only in its settings file
    }
  }
  // connectors in particular (1.0.43, per thread): off on the desk, off for a thread unless it asks for a connector, and the flag carries either value: the key is declared `same` on the
  // desk side and `thread-connectors-opt-in` says what a requesting thread gets
  expect(DESK_ENV[CONNECTORS_ENV]).toBe('false')
  expect(THREAD_ENV[CONNECTORS_ENV]).toBe('false')
  expect(spawnEnv[CONNECTORS_ENV]).toBe('false')
  expect(JSON.parse(String(threadSpawnArgv(true)[1])).env[CONNECTORS_ENV]).toBe('true') // the start of a thread that asks for a connector
  expect(REMOVALS.find(r => r.id === 'desk-connectors-off')?.threads).toBe('same')
  expect(REMOVALS.find(r => r.id === 'thread-connectors-opt-in')).toMatchObject({ for: 'thread', capability: 'thread-connectors-opt-in', keys: ['env:ENABLE_CLAUDEAI_MCP_SERVERS'] })
  expect(deskSettings({ connectors: true }).env[CONNECTORS_ENV]).toBeUndefined() // desk.connectors true: the desk leaves it out too
})
