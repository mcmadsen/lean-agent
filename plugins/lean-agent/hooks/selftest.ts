// The runtime SELFTEST (1.0.40, docs/selftest.md): what the fake-host specs cannot check, checked on the user's real machine after an update: the login, the
// plugin, the desk's tools, what a thread will receive (env, connectors), a real thread probe, deliver, memory, the registries, the forge login, the disk.
//   scripts/selftest-core.mjs   the checks that need no mod (login, plugin, forge, disk, diagnose), the runner (10 s per check, 60 s in all) and the text of a result
//   this file                   the checks that need the mod, the thread probe (started here, read by `pollProbe` from a desk timer), ~/.lean-agent/selftest.json,
//                               the doctor row, and when it runs by itself (once per version, deferred, desk idle)
// Read-only apart from: selftest.json, a temp folder (removed), ONE retired desk memory item, and the probe thread (haiku, low; closed and removed).
// NEVER from the pane's refresh or a hook on the hot path: the pane and `lean_doctor check` only READ selftest.json (selftestRow).
import { counts, fail, parseProbeReport, pass, renderItems, runChecks, skip, summaryLine, plainChecks, PROBE_WAIT_MS } from '../scripts/selftest-core.mjs'
import type { Ctx as CoreCtx, Io, Item, Out } from '../scripts/selftest-core.mjs'
import { deskDir, homeDir, leanDir, mkdirp, readJson, readJsonl, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { readConfig } from './budget'
import { HEARTBEAT_DIR } from './heartbeat'
import { deskBaselineRow, deskSettingsPath } from './deskbaseline'
import { inboxText } from './deskinbox'
import { hasAdditionalDirectory } from './models'
import { CONNECTORS_ENV, deskSettings, threadSettings, threadSpawn, userDisablesConnectors } from './leantools'
import { SAVE_LABEL, bindDeliverAnswers, deliver } from './deliver'
import { readLedger } from './deliverledger'
import { addItem, getItem, retireItem } from './memory'
import { readRegistry, staleEntriesCapped } from './worktreereg'
import { ANALYSE_CAP, GIT_MS } from './heavy'
import { configRow } from './configtool'
import { messageRecs } from './msgstate'
import { isOwn, nameMatches, readProfile, serverOf } from './profile'
import { connectorMode, connectorValue, requestedConnectors, threadConnectors } from './connectors'
import { readConnectors } from './connectorrec'
import { mcpScopeRows, scanMcp } from './mcpscope'
import { deskState } from './delivery'
import type { DeskRec } from './delivery'
import { leanThread } from './threads'
import { threadTotals } from './usage'
import { findTranscript } from './contextstat'
import { readParts } from './ctxparts'
import type { Parts } from './ctxparts'
import { readPermission } from './permwait'

export const RESULT_FILE = (home: string) => `${leanDir(home)}/selftest.json`
export const PROBE_TITLE = 'selftest probe'
const PING = 'selftest ping: nothing to answer, the mod only watches how this message is delivered'
const AUTO_DEFER_MS = 2 * 60_000 // the first desk session start after an update: wait this long, and until the desk is idle
const BEAT_FRESH_MS = 3 * 60_000
const SERVERS_MAX = 4 // 2 ToolSearch calls per server at most + lean_run + Bash + lean_report = 11 calls (1.0.43: was 5 servers and 12 calls before the Bash step); within PROBE_MAX_CALLS, more servers would make the brief contradict itself
const START_MS = 20_000 // the probe thread's start (claude --bg) may take longer than the 10 s of any other check; the 60 s in all still hold

// connectors: the claude.ai connectors among the probe's servers (what its start asked for); connectorsOn: whether its start carried ENABLE_CLAUDEAI_MCP_SERVERS=true (1.0.43)
export type ProbeState = { state: 'running' | 'done'; version: string; id?: string; startedAt?: number; servers?: string[]; connectors?: string[]; connectorsOn?: boolean; tokens?: number | null; at?: number; pingFrom?: number }
// the probe thread's session, kept for the user when the probe did not pass (cost cap, blocked, refused, silent): the thread itself is closed and removed, its conversation stays in the app's list
// and in this transcript, until the next probe replaces it (1.0.42)
export type ProbeSession = { thread: string; sid: string; transcript: string; why: 'cost' | 'blocked' | 'refused' | 'silent' }
export type Result = { version: string; ts: number; items: Item[]; summary: string; probe?: ProbeState; probeSession?: ProbeSession }

// what the thread-env row proves, and the line it gets when no live thread backed it (1.0.42)
export const ENV_START_NOTE = '(the start settings; the probe proves what the thread sees)'
export const ENV_UNPROVEN_NOTE = '(start flags only: not proven in a live thread)'
// config selftest.probeMaxTokens (usage tokens): the cost cap of the probe thread. Not set: 40000 for a probe that asks for no connector (its context holds no connector tool list),
// 80000 for a probe that probes connectors (1.0.43: a connector's deferred tool-name list is in every request of the thread; docs/mcp.md has the sizes)
export const PROBE_MAX_TOKENS = 40_000
export const PROBE_MAX_TOKENS_CONNECTORS = 80_000
export const PROBE_MAX_CALLS = 12 // tool calls of the whole probe (the brief says it)
export const PROBE_PER_SERVER = 2 // tool calls per server (the brief says it): the name query, and the +name query when the first found nothing

// what the register wiring knows and the checks need (nothing here is read from a global)
export type Env = {
  root: string
  version: string // the running code
  sid: string // this session
  deskTools?: string[] // the lean tools this session registered
  expectedTools?: string[]
  pane?: 'opened' | 'registered' | 'none'
  probe?: ProbeIO // specs: a canned probe; the mod: realProbeIO
  force?: boolean // the user typed "run the selftest" (a run by itself never repeats a probe of this version)
  auto?: boolean // started by the update timer: a FAIL becomes the one notice
  processEnv?: Record<string, string | undefined> // the desk-only keys as the desk's own process has them (the mod's Host reads only HOME: register.tsx reads these by literal name); absent = not checked
  declared?: string[] // desk-only env keys a thread MAY carry (the REMOVALS table of capabilities.json, once it exists)
  verbose?: boolean
}

// ---- the files ---------------------------------------------------------------------------------------------------------------------------
export async function readResult(h: Host): Promise<Result | null> {
  const r = await readJson<Result | null>(h, RESULT_FILE(await homeDir(h)), null).catch(() => null)
  return r && typeof r.version === 'string' && Array.isArray(r.items) ? r : null
}
const save = async (h: Host, r: Result): Promise<void> => writeJson(h, RESULT_FILE(await homeDir(h)), r)

// the doctor row (reads the file only): ok / FIX / note
export async function selftestRow(h: Host, version: string): Promise<string> {
  const r = await readResult(h).catch(() => null)
  if (!r || r.version !== version) return `note selftest not run for ${version || 'this version'}: type "run the selftest"${r ? ` (last run was for ${r.version})` : ''}`
  const c = counts(r.items)
  const probe = r.probe?.state === 'running' ? ' (the thread probe is still running)' : ''
  return c.fail ? `FIX  ${r.summary}${probe}; type "run the selftest" for each failure and its next step` : `ok   ${r.summary}${probe}`
}

// ---- Host <-> core io --------------------------------------------------------------------------------------------------------------------
export function ioOf(h: Host): Io {
  return {
    read: async p => {
      try {
        const v = await h.fs.read(p)
        return typeof v === 'string' ? v : null
      } catch {
        return null
      }
    },
    exists: p => h.fs.exists(p).catch(() => false),
    run: async (argv, ms, cwd) => {
      try {
        const r = await h.process.run(argv, { timeoutMs: ms ?? 10_000, ...(cwd && (await h.fs.exists(cwd).catch(() => false)) ? { cwd } : {}) })
        return { code: r.exitCode, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') }
      } catch (e) {
        const m = String((e as Error)?.message ?? e)
        return /ENOENT|not found/i.test(m) ? null : { code: 1, stdout: '', stderr: m }
      }
    },
  }
}

// a host whose HOME is a temp folder and whose key-value store is its own: the deliver code path runs on it, never on the user's folders or pending questions
function isolated(h: Host, home: string): Host {
  const mem = new Map<string, unknown>()
  return { ...h, env: { get: async n => (n === 'HOME' ? home : undefined) }, store: { get: async k => mem.get(k), set: async (k, v) => void mem.set(k, v) } }
}
async function tempDir(h: Host): Promise<string> {
  return `/tmp/lean-selftest-${Math.floor(Math.random() * 1e9).toString(36)}-${(await h.clock.now()) % 100000}`
}
const removeTemp = async (h: Host, dir: string): Promise<void> => {
  if (/^\/.+\/lean-selftest-[\w-]+$/.test(dir)) await h.process.run(['rm', '-rf', '--', dir]).catch(() => undefined) // only a folder this file made
}

// ---- the checks that need the mod --------------------------------------------------------------------------------------------------------
export async function heartbeatCheck(h: Host, env: Env): Promise<Out> {
  if (!env.sid) return skip('this session has no id yet')
  const b = await readJson<{ ts?: number } | null>(h, `${HEARTBEAT_DIR(await homeDir(h))}/${env.sid}.json`, null).catch(() => null)
  if (!b || typeof b.ts !== 'number') return fail('this session has no heartbeat file: the hooks module did not write one', 'lean_doctor check; if it stays, node scripts/diagnose.mjs names the cause')
  const age = (await h.clock.now()) - b.ts
  return age <= BEAT_FRESH_MS ? pass(`heartbeat ${Math.round(age / 1000)} s old`) : fail(`the last heartbeat is ${Math.round(age / 60000)} min old: the hooks module stopped`, 'restart the desk; node scripts/diagnose.mjs names the cause')
}

export function deskToolsCheck(env: Env): Out {
  if (!env.deskTools || !env.expectedTools) return skip('the tool list of this session is not known here')
  const miss = env.expectedTools.filter(t => !env.deskTools!.includes(t))
  return miss.length ? fail(`not registered in this session: ${miss.join(', ')}`, 'node scripts/diagnose.mjs; then lean_doctor fix, and start a new desk session') : pass(`${env.expectedTools.length} desk tools registered (${env.expectedTools.join(', ')})`)
}

export async function baselineCheck(h: Host): Promise<Out> {
  const r = await deskBaselineRow(h).catch(() => null)
  if (!r) return skip('no desk baseline row (not a desk with a settings file yet)')
  return r.ok ? pass(r.text.replace(/^desk static baseline: /, '')) : fail(r.text, 'lean_doctor fix writes the baseline')
}

// 1.0.45 (deskinbox.ts): the desk looks at lean-agent's own state WITHOUT a permission prompt. Its shell asks for every command (the baseline above), so what it needs is not a shell:
// the Read tool (no prompt under ~/.lean-agent: the desk folder's settings list it as an additional directory, lean_doctor fix writes it) and the typed step lean_thread inbox, which
// answers here (the same code the desk calls). Nothing widens the desk's Bash: the baseline row above still holds.
export async function readPromptCheck(h: Host): Promise<Out> {
  const home = await homeDir(h)
  const path = deskSettingsPath(home)
  if (!(await h.fs.exists(path).catch(() => false))) return skip('the desk has no settings file yet (lean_doctor fix writes it)')
  if (!(await hasAdditionalDirectory(h, path, leanDir(home)))) return fail('the desk cannot Read its own state without a prompt: ~/.lean-agent is not in the desk settings permissions.additionalDirectories', 'lean_doctor fix adds it')
  const r = await inboxText(h, home, '', '1').catch(e => ({ ok: false, text: String((e as Error)?.message ?? e) }))
  return r.ok ? pass('the desk Reads ~/.lean-agent and calls lean_thread inbox without a prompt (its shell still asks)') : fail(`lean_thread inbox does not answer: ${r.text.slice(0, 120)}`, 'report it with lean_doctor export')
}

export function paneCheck(env: Env): Out {
  if (!env.pane) return skip('whether the pane was registered is not known here')
  return env.pane === 'none' ? fail('the pane is not registered for this session', 'type /lean-agent:pane') : pass(`pane ${env.pane} for this session`)
}

// A thread's own settings (threadSettings) and the argv of its start (threadSpawn) must not carry what only the DESK is given: ENABLE_CLAUDEAI_MCP_SERVERS=false and the other
// DESK_ENV keys. `declared` = keys a thread may share on purpose (CLAUDE_CODE_DISABLE_CRON and CLAUDE_CODE_DISABLE_AUTO_MEMORY are in both tables by design).
const SHARED = ['CLAUDE_CODE_DISABLE_CRON', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY']
// 1.0.43: the connectors switch is PER THREAD (connectors.ts): a thread that asks for no connector must carry false, one that asks for one true (config threads.connectors on: true for every
// thread, off: false for every thread). The check builds the start of three threads with the functions the real start uses (the connectors decision, the settings fragment, the spawn argv) and
// compares what each carries with what it SHOULD carry: a thread without a request that carries true pays for a connector's tool list on every request; one with a request that carries false
// cannot reach it.
export async function threadEnvCheck(h: Host, env: Env): Promise<Out> {
  const home = await homeDir(h)
  const shared = new Set([...SHARED, ...(env.declared ?? [])])
  const deskOnly = Object.keys(deskSettings().env).filter(k => !shared.has(k))
  const userOff = await userDisablesConnectors(h, home) // the user's own refusal: lean-agent never forces connectors on against it
  const mode = await connectorMode(h, home)
  const probeAsk = (await probeServers(h).catch(() => [] as string[])).filter(n => PROBE_NAME.test(n))
  const cases: { label: string; asked: string[]; want: boolean }[] = [
    { label: 'a thread that asks for no connector', asked: [], want: mode === 'on' },
    { label: 'a thread that asks for a connector', asked: ['claude_ai_Acme'], want: mode !== 'off' },
    { label: 'the probe thread', asked: probeAsk, want: mode === 'on' || (mode === 'auto' && (await requestedConnectors(h, home, probeAsk)).length > 0) },
  ]
  const bad: string[] = []
  let first: Record<string, string> = {}
  for (const c of cases) {
    const conn = await threadConnectors(h, home, c.asked)
    const spawn = await threadSpawn(h, home, conn.on)
    let spawnEnv: Record<string, string> = {}
    try {
      const i = spawn.argv.indexOf('--settings')
      if (i >= 0) spawnEnv = JSON.parse(spawn.argv[i + 1] ?? '{}')?.env ?? {}
    } catch {
      spawnEnv = {}
    }
    const given: Record<string, string> = { ...threadSettings().env, [CONNECTORS_ENV]: connectorValue(conn), ...spawnEnv } // what this thread's own start and settings carry (threads.ts startSession)
    if (c === cases[0]) first = given
    const m = envMismatch(given, c.want, userOff)
    if (m) bad.push(`${c.label}: ${m}`)
  }
  const leaks = envLeaks(first, deskOnly, userOff)
  if (leaks.length) return fail(`a thread would receive desk-only settings: ${leaks.join('; ')}`, 'lean_doctor mcp shows where connectors are on; the thread start argv is built in leantools.ts threadSpawn', { label: `thread env leak (${leaks.length})` })
  if (bad.length) return fail(`a thread's start carries the wrong connectors switch: ${bad.join('; ')}`, 'lean_doctor mcp shows what each thread got; connectors.ts decides, leantools.ts threadSpawn builds the flag; config threads.connectors', { label: `thread connectors env wrong (${bad.length})` })
  // The desk's own settings env may be applied to the desk's process, and a thread started from it inherits that: seen, named, not a failure by itself (the thread probe is the proof of
  // what a thread really sees); a key a thread may share on purpose goes in `declared`.
  const inherited = deskOnly.filter(k => k !== CONNECTORS_ENV && (env.processEnv?.[k] ?? '') !== '')
  const note = inherited.length ? `; the desk's process also has ${inherited.join(', ')} (a thread started from it may inherit them: the probe shows what a thread sees)` : ''
  // 1.0.42: what this row proves is the START (settings and argv); only the probe thread proves what a thread sees (markEnv rewrites the note when no live thread backed it)
  const what = mode === 'on' ? 'true for every thread (config threads.connectors on)' : mode === 'off' ? 'false for every thread (config threads.connectors off)' : 'false for a thread that asks for no connector and true for one that does'
  return pass((userOff ? `connectors are off by your own settings (declared) ${ENV_START_NOTE}; none of ${deskOnly.length - 1} desk-only keys is in a thread's settings` : `a thread's START carries ${CONNECTORS_ENV}=${what} ${ENV_START_NOTE}; none of ${deskOnly.length - 1} desk-only keys is in its settings`) + note)
}
const PROBE_NAME = /^[\w.:@-]+$/ // the names the probe passes as `needs` (a display name with a space is not one)

// the thread-env row after the probe's outcome is known: PASS keeps its note only when a live thread backed it (the thread-probe row passed or is still running);
// a probe that was skipped, blocked, silent, refused or over its cost cap leaves "start flags only: not proven in a live thread"
export function markEnv(items: Item[]): Item[] {
  const probe = items.find(i => i.id === 'thread-probe')
  const running = items.some(i => i.id === 'message-state' && /^waits for the probe thread/.test(i.reason))
  if (running || probe?.status === 'PASS') return items
  return items.map(i => (i.id === 'thread-env' && i.status === 'PASS' && i.reason.includes(ENV_START_NOTE) ? { ...i, reason: i.reason.replace(ENV_START_NOTE, ENV_UNPROVEN_NOTE) } : i))
}

// what a thread's own start and settings (`given`) carry that only the desk should: a desk-only key (the connectors switch is judged per thread by envMismatch)
export function envLeaks(given: Record<string, string>, deskOnly: string[], _userOff = false): string[] {
  return deskOnly.filter(k => k !== CONNECTORS_ENV && k in given).map(k => `${k} is in a thread's settings`)
}

// the connectors switch a thread's start carries (`given`) against what it should carry (`want`: it asked for a connector, or config threads.connectors on); null = right.
// The user's own refusal stands: lean-agent never carries true against it.
export function envMismatch(given: Record<string, string>, want: boolean, userOff: boolean): string | null {
  const v = given[CONNECTORS_ENV]
  const isTrue = /^(true|1|yes|on)$/i.test(String(v ?? ''))
  const isFalse = /^(false|0|no|off)$/i.test(String(v ?? ''))
  if (userOff) return isTrue ? `${CONNECTORS_ENV}=${v} against your own ~/.claude/settings.json (lean-agent never forces connectors on)` : null
  if (want && !isTrue) return `${CONNECTORS_ENV}=${v ?? 'not set'}, true was due: it could not reach the connector it asked for`
  if (!want && !isFalse) return `${CONNECTORS_ENV}=${v ?? 'not set'}, false was due: it would carry the connectors' tool list in every request`
  return null
}

// write a file, deliver it through the real deliver code path to a temp target, ask again (identical = already delivered); nothing outside a temp folder
export async function deliverCheck(h: Host): Promise<Out> {
  const dir = await tempDir(h)
  try {
    const home = `${dir}/home`
    const iso = isolated(h, home)
    const L = `${home}/.lean-agent/threads/t9999`
    const file = `${L}/scratch/selftest.txt`
    await mkdirp(h, `${home}/Downloads`)
    await h.fs.write(`${L}/thread.json`, JSON.stringify({ id: 't9999', title: 'selftest', project: '', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
    await h.fs.write(file, `selftest ${dir}\n`)
    const first = await deliver(iso, { tN: 't9999', file, to: 'Downloads' })
    const q = (first.data as { ask?: { question: string; options: { label: string }[] } } | undefined)?.ask
    if (first.ok || !q) return fail(`the first deliver did not ask for the user's yes as it must: ${first.text.slice(0, 120)}`, 'the deliver code path changed: deliver.test.ts and deliverledger.test.ts say how')
    const noted = await bindDeliverAnswers(iso, [q], { [q.question]: SAVE_LABEL })
    if (!noted.length) return fail('the answer "Save it" to the deliver question was not accepted', 'deliver.ts bindDeliverAnswers: the question text or labels changed')
    const second = await deliver(iso, { tN: 't9999', file, to: 'Downloads' })
    if (!second.ok) return fail(`deliver after the answer failed: ${second.text.slice(0, 140)}`, 'lean_doctor check; macOS may block the Claude app from the folder')
    const copy = await h.fs.read(`${home}/Downloads/selftest.txt`).catch(() => null)
    if (typeof copy !== 'string' || copy !== `selftest ${dir}\n`) return fail('deliver said it copied, but the target does not hold the file', 'cp or the folder is not writable')
    const again = await deliver(iso, { tN: 't9999', file, to: 'Downloads' })
    if (!again.ok || !/already delivered/.test(again.text)) return fail(`an identical second deliver was not "already delivered": ${again.text.slice(0, 120)}`, 'deliverledger.ts: the ledger or the sha256 compare is broken')
    const ledger = await readLedger(iso, home, 't9999')
    if (!ledger.length) return fail('the delivery was not recorded in the ledger', 'deliverledger.ts recordDelivery')
    return pass('asked, copied, recorded in the ledger, an identical second deliver = already delivered (temp home, removed)')
  } finally {
    await removeTemp(h, dir)
  }
}

export async function worktreeCheck(h: Host): Promise<Out> {
  const home = await homeDir(h)
  const t0 = Date.now()
  const { reg, damaged } = await readRegistry(h, home)
  if (damaged) return fail('worktrees.json cannot be read (damaged)', 'lean_doctor fix; the file keeps a backup next to it')
  const { stale, more } = await staleEntriesCapped(h, ANALYSE_CAP, GIT_MS)
  return pass(`${Object.keys(reg).length} registered, ${stale.length} stale${more ? `, ${more} not looked at (cap ${ANALYSE_CAP})` : ''}, analysed in ${Date.now() - t0} ms`)
}

// scope desk, marked selftest: written, read back, retired at once (a retired item is not injected anywhere); retired even when a step fails
export async function memoryCheck(h: Host): Promise<Out> {
  const home = await homeDir(h)
  let id: string | undefined
  try {
    const token = `selftest-${Math.floor(Math.random() * 1e9).toString(36)}`
    const text = `${token}: temporary item of the runtime selftest, retired at once`
    const add = await addItem(h, home, { text, scope: 'desk', kind: 'fact', source: 'script' }, { role: 'desk' })
    id = add.id
    if (!add.ok && /\b(cap|limit|full|too many)\b/i.test(add.text)) return skip(`the desk memory refused a new item (${add.text.slice(0, 80)}): the store is at a limit, nothing is wrong with writing`, 'lean_doctor memory shows the scopes')
    if (!add.ok || !id) return fail(`a desk memory item could not be written: ${add.text.slice(0, 120)}`, 'lean_doctor memory; ~/.lean-agent/memory/items.json must be writable')
    if (!(await getItem(h, home, id)).includes(token)) return fail(`${id} was written but not read back`, 'memory.ts readItems: items.json')
    const gone = await retireItem(h, home, id, { role: 'desk' })
    if (!gone.ok) return fail(`${id} could not be retired: ${gone.text.slice(0, 100)}`, 'retire it by hand: lean_memory retire')
    id = undefined
    return pass('desk item written, read back and retired')
  } finally {
    if (id) await retireItem(h, home, id, { role: 'desk' }).catch(() => undefined)
  }
}

export async function configCheck(h: Host): Promise<Out> {
  const r = await configRow(h)
  if (!r) return pass('no config.json, or every setting is the default')
  return r.ok ? pass(r.text.replace(/^config: /, '')) : fail(r.text.replace(/^config: /, ''), r.fix ?? 'lean_config validate', { label: 'config invalid' })
}

// ---- the thread probe ----------------------------------------------------------------------------------------------------------------------
export type ProbeIO = {
  start(brief: string, needs: string[]): Promise<{ ok: boolean; id?: string; text: string }>
  send(id: string, text: string): Promise<{ ok: boolean; text: string }>
  close(id: string): Promise<{ ok: boolean; text: string }>
  tokens(id: string): Promise<number | null>
  mcpList(): Promise<string>
  session?(id: string): Promise<{ sid: string; transcript: string } | null> // the session id and transcript of the probe thread (read before its folder is removed)
}

// the same start path a normal thread has (leanThread new: its folder, settings, flags, tools), on the smallest model, so it inherits what a thread inherits
export function realProbeIO(h: Host, root: string): ProbeIO {
  const out = (o: { ok: boolean; text: string; data?: unknown }) => ({ ok: o.ok, text: o.text })
  return {
    start: async (brief, needs) => {
      // lite: true = the small first request whatever the server names say (a server called github or review would make the brief "not lite" by its words, firstrequest.ts BIG)
      const o = await leanThread(h, root, { action: 'new', title: PROBE_TITLE, text: brief, model: 'haiku', effort: 'low', lite: true, ...(needs.length ? { needs } : {}) })
      return { ok: o.ok, id: (o.data as { id?: string } | undefined)?.id, text: o.text }
    },
    send: async (id, text) => out(await leanThread(h, root, { action: 'send', tN: id, text })),
    close: async id => out(await leanThread(h, root, { action: 'close', tN: id })),
    tokens: async id => (await threadTotals(h).catch(() => ({}) as Record<string, number>))[id] ?? null,
    mcpList: async () => {
      const r = await h.process.run(['claude', 'mcp', 'list'], { timeoutMs: 9_000 }).catch(() => null)
      return r ? String(r.stdout || r.stderr) : ''
    },
    session: async id => {
      const home = await homeDir(h)
      const t = await readJson<{ sid?: string } | null>(h, `${threadsDir(home)}/${id}/thread.json`, null).catch(() => null)
      const sid = String(t?.sid ?? '').replace(/[^\w-]/g, '')
      if (!sid) return null
      return { sid, transcript: (await findTranscript(h, home, sid).catch(() => null)) ?? `${home}/.claude/projects/*/${sid}.jsonl` }
    },
  }
}

// config selftest.probeMaxTokens: the usage tokens the probe thread may use before the job stops it. Not set (or not a number of 1000 or more): 40000, and 80000 when the probe probes
// connectors (`connectors`: the probe's start carried the connectors switch on; their tool lists are in its context, docs/mcp.md). A value the user set is used as it is for both.
export async function probeCap(h: Host, home: string, connectors = false): Promise<number> {
  const cfg: any = await readConfig(h, home).catch(() => ({}))
  const v = cfg?.selftest?.probeMaxTokens ?? cfg?.['selftest.probeMaxTokens']
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 1000 ? Math.floor(n) : connectors ? PROBE_MAX_TOKENS_CONNECTORS : PROBE_MAX_TOKENS
}
// 1.0.48: what part of a probe that went over the cap is lean-agent's and what is the user's environment. `p` is the thread's first request by part (ctxparts.ts); the probe's usage is about
// proportional to that context (it is re-read by every request), so lean-agent's share is the tokens x (fixed context less the other MCP servers' tool lists) / fixed context.
// env > 0 only when the share is within the cap, so the cap still catches lean-agent's own growth. null: no breakdown was recorded (the FAIL stands as before).
// 1.0.51: the first request can be recorded before a connector has loaded its tools; the record with the larger share of other servers is the one that tells the environment's part
const envOf = (p: Parts | undefined): number => Object.entries(p?.mcpServers ?? {}).filter(([n]) => !isOwn(n)).reduce((n, [, t]) => n + t, 0)
export const bestParts = (r: { first?: Parts; last?: Parts } | null | undefined): Parts | undefined => (r?.last && envOf(r.last) > envOf(r.first) ? r.last : r?.first ?? r?.last)
export function costSplit(p: Parts | undefined, tokens: number, cap: number): { env: number; modShare: number; text: string; named: string } | null {
  if (!p || !(p.fixed > 0) || !(tokens > 0)) return null
  const by = Object.entries(p.mcpServers ?? {})
  const others = by.filter(([n]) => !isOwn(n)) // (however the own server is spelled: plugin_lean-agent_lean-agent too)
  const own = by.filter(([n]) => isOwn(n)).reduce((n, [, t]) => n + t, 0)
  const env = others.reduce((n, [, t]) => n + t, 0)
  const modShare = Math.round((tokens * Math.max(0, p.fixed - env)) / p.fixed)
  const top = [...others.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, t]) => `server ${n} ${t}`), `CLAUDE.md and rules ${p.memory}`, `skills ${p.skills}`, `agents ${p.agents}`].join(', ')
  const text = `its recorded first request held ${p.fixed} tokens: lean-agent's tool schemas ${own || 'not counted'}, other servers and connectors ${env}; biggest: ${top} (an estimate: usage is taken as proportional to that context)`
  const named = others.slice(0, 2).map(([n, t]) => `${n} ${t} tokens`).join(', ') // (sorted above: the biggest first)
  return { env: modShare <= cap ? env : 0, modShare, text, named }
}
// "connectors probed: acme-metrics" | "connectors probed: none" | "connectors probed: all threads (config threads.connectors on)"
export const probedText = (p: Pick<ProbeState, 'connectors' | 'connectorsOn'> | undefined): string => (p?.connectors?.length ? p.connectors.join(', ') : p?.connectorsOn ? 'every thread has them on: config threads.connectors on' : 'none')

// every server the probe asks for: the profiles' mcp lists of the registered projects, and config selftest.mcp
export async function probeServers(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const cfg: any = await readConfig(h, home).catch(() => ({}))
  const names: string[] = []
  const add = (v: unknown) => {
    if (typeof v === 'string' && v.trim() && !names.some(n => n.toLowerCase() === v.trim().toLowerCase())) names.push(v.trim())
  }
  for (const v of Array.isArray(cfg?.selftest?.mcp) ? cfg.selftest.mcp : Array.isArray(cfg?.['selftest.mcp']) ? cfg['selftest.mcp'] : []) add(v)
  const known = await scanMcp(h, home).catch(() => null)
  for (const p of known?.projects ?? []) for (const s of (await readProfile(h, home, p.name).catch(() => null))?.mcp ?? []) add(s)
  return names.slice(0, SERVERS_MAX)
}

// 1.0.43 (threadallow.ts): ONE plain Bash call of the class a thread really makes (the screenshot's `rg -n -A14 -M 300 '<regex>' <own scratch note>`): a read-only rg over a file in
// its own folder. The thread guard permits it (orchestrate.ts: absolute path in lean-agent's state, never the old `$` form fix 1.0.42 removed), the engine must not ask about it:
// the thread reports bash=ok, or the job finds the probe thread stuck on a permission prompt (pollProbe) and FAILs. The file is the thread's own brief.md (written by the start,
// holds the word PROBE): the thread knows its folder (its working directory), the job never needs the id before the start. `<cwd>` is the thread's working directory.
export const PROBE_BASH_LINE = 'Bash command=rg -n -A1 PROBE <cwd>/brief.md (<cwd> = your working dir).'
export const PROBE_BASH_EXAMPLE = 'rg -n -A1 PROBE <cwd>/brief.md'

// The probe brief (1.0.42). Why the 1.0.41 one was blocked and cost 112003 usage tokens (field report):
//   blocked  it asked for a plain `echo $ENABLE_CLAUDEAI_MCP_SERVERS` in Bash; a thread's Bash is refused by orchestrate.ts (bashBad: a `$` is not a plain command) with "run tests and builds
//            with lean_run ...". lean_run is the thread's own route (threadDenial lets every mcp__lean-agent__ tool through): the command is `printenv NAME`, no `$`.
//   cost     the brief was three numbered steps (not oneStepBrief: firstrequest.ts), so the probe thread did NOT get the lite first request (full guide and all tool schemas, ~12k tokens
//            on every request); it asked for "the tool names" of each server with no max_results and no limit, so a server with hundreds of tools returned them all into the
//            context, and every later call re-read them; nothing stopped it (the job only waited 5 minutes).
// Now: ONE paragraph under LITE_BRIEF_CHARS with no numbered step and none of the words isLite refuses, so the probe gets the lite start; ToolSearch with max_results 3 and the first
// tool name only (never a list); at most 3 calls per server and 12 in all; lean_run for the env; a refusal is reported (refused), not a reason to stop; and the job stops the
// thread at selftest.probeMaxTokens (pollProbe). Every tool and command named here is checked against the thread guard by selftest.test.ts.
export const probeBrief = (servers: string[]): string =>
  [
    `Selftest probe: at most ${PROBE_MAX_CALLS} calls in all, ${PROBE_PER_SERVER} per server; no edits, no sub-agents, never list a server's tools.`,
    servers.length
      ? `Per server in [${servers.join(' | ')}]: ToolSearch query=<name> max_results=3; no mcp__ tool of it: once more with query=+<name>.`
      : 'No servers to look up.',
    'lean_run command=printenv ENABLE_CLAUDEAI_MCP_SERVERS.',
    PROBE_BASH_LINE,
    'Refused: use lean_run; if that refuses too, put its exact text in refused.',
    'End: lean_report state=done, one line: SELFTEST-PROBE {"env":"<value>","bash":"ok","refused":"","servers":{"<name>":{"n":<0-3 seen>,"first":"<tool>","q":<1 or 2>}}}',
  ].join('\n')

// A probe that proved nothing about threads (1.0.42): a SKIP that names the cause and how to clear it, never "run again when the block is gone". `text` is what the thread (or the
// job) said, shown cut to 160 characters. kind: the thread reported blocked, or did not report in 5 minutes.
const one = (s: string): string => s.replace(/\s+/g, ' ').trim()
const LIMIT_SHAPE = /usage limit|rate limit|limit reached|limit resets|out of (?:usage|credits)/i
const REFUSAL_SHAPE = /refus|not allowed|denied|guard|lean_run|worker-haiku|reader-haiku|strict mode|permission/i
export const refusedStep = (text: string): string => /\[tried: ([^\]]{1,60})\]/.exec(text)?.[1]?.trim() || 'a step'
export function unprovenProbe(kind: 'blocked' | 'silent', text: string, thread: string): Item {
  const t = one(text).slice(0, 160)
  const none = 'nothing was proven about threads'
  const out = (o: Out): Item => ({ id: 'thread-probe', ...o, ms: 0 })
  if (kind === 'silent') return out(skip(`the thread did not report in 5 minutes: ${none}`, 'a question or approval the probe thread waits for is answered in the pane, a usage limit shows in lean_doctor stats; then type "run the selftest" (a slow model: the same)'))
  if (LIMIT_SHAPE.test(text)) return out(skip(`usage limit: the probe thread was stopped by it ("${t}"): ${none}`, 'wait until the limit resets (lean_doctor stats shows the window), then type "run the selftest"'))
  if (REFUSAL_SHAPE.test(text)) return out(skip(`the thread guard refused ${refusedStep(text)}: "${t}": ${none}`, `the refusal is a bug of the probe brief, not of your setup: lean_doctor export, then tell the desk; lean_doctor check lists the guard rule that repeats; ${thread} is removed, its transcript is named in selftest.json (probeSession)`))
  return out(skip(`the probe thread reported blocked: "${t}": ${none}`, `answer what it waits for in the pane (the transcript is in selftest.json, probeSession), then type "run the selftest"`))
}

// The probe's answer, judged by script: each requested server must have at least one tool of ITS OWN in the thread (a name the thread made up does not count)
// o.connectorsOn: whether the probe's own start carried the connectors switch true (1.0.43: only a probe that asks for a connector does); the env it SAW is compared with that
export async function judgeProbe(h: Host, io: ProbeIO, report: string | null, servers: string[], o: { userOff: boolean; connectors: string[]; hints: (name: string) => Promise<string>; thread?: string; connectorsOn?: boolean }): Promise<Item[]> {
  const items: Item[] = []
  const rep = report === null ? null : parseProbeReport(report)
  if (!rep) {
    // no report in 5 minutes is not proof of a fault (a usage limit, a question waiting for an approval, a slow model): a SKIP that says so; a report without the line is a FAIL
    items.push(report === null ? unprovenProbe('silent', '', o.thread ?? 'the probe thread') : { id: 'thread-probe', ...fail('the probe thread reported, but not the SELFTEST-PROBE line', 'run the selftest again; if it repeats, lean_doctor export', { label: 'thread probe gave no answer' }), ms: 0 })
    return items
  }
  const seen = rep.env || 'empty'
  const refused = rep.refused ? ` (a step was refused on the way: "${rep.refused}")` : ''
  const sawFalse = /^(false|0|no|off)$/i.test(rep.env)
  const sawTrue = /^(true|1|yes|on)$/i.test(rep.env)
  const wantOn = o.connectorsOn ?? servers.length > 0 // (no record of the start: a probe that looked up servers is taken to have asked for them, the 1.0.42 rule)
  if (sawFalse && wantOn && !o.userOff) items.push({ id: 'thread-probe', ...fail(`the probe thread asked for ${servers.join(', ') || 'connectors'} and sees ENABLE_CLAUDEAI_MCP_SERVERS=${rep.env}: the claude.ai connectors are off in a thread that asked for one`, 'lean_doctor mcp; a thread that asks for a connector (profile.mcp, needs, allow-mcp) must carry --settings with the variable true (leantools.ts threadSpawn, connectors.ts)', { label: 'connectors off in threads' }), ms: 0 })
  else if (sawTrue && o.connectorsOn === false && !o.userOff) items.push({ id: 'thread-probe', ...fail(`the probe thread asked for no connector and sees ENABLE_CLAUDEAI_MCP_SERVERS=${rep.env}: every thread would carry the connectors' tool list in every request`, 'lean_doctor mcp shows what each thread got; connectors.ts decides, leantools.ts threadSpawn builds the flag; config threads.connectors', { label: 'connectors on in a thread that asked for none' }), ms: 0 })
  else if (!rep.env && rep.refused) items.push({ id: 'thread-probe', ...skip(`the thread guard refused ${refusedStep(rep.refused)}: "${rep.refused}": the env value was not read, so what a thread sees was not proven (the servers below were still judged)`, `the refusal is a bug of the probe brief, not of your setup: lean_doctor export, then tell the desk; lean_doctor check lists the guard rule that repeats`), ms: 0 })
  else items.push({ id: 'thread-probe', ...pass(`the probe thread (haiku, low) ran as a normal thread and reported; it saw ENABLE_CLAUDEAI_MCP_SERVERS=${seen}${refused}`), ms: 0 })
  // 1.0.43: a thread's plain read-only Bash command (rg over a file of its own folder) ran with no permission prompt; a thread that waited on one never reaches this report (pollProbe)
  const bash = rep.bash.trim()
  if (bash.toLowerCase() === 'ok') items.push({ id: 'thread-permission', ...pass('a thread ran a plain read-only Bash command (rg -n -A1 PROBE on a file of its own folder) with no permission prompt'), ms: 0 })
  else if (bash) items.push({ id: 'thread-permission', ...skip(`the probe thread's read-only Bash call did not run as asked ("${bash.slice(0, 100)}"): the permission rules were not proven`, 'the thread guard or a tool of the thread refused it: lean_doctor check lists the guard rule that repeats; docs/thread-permissions.md'), ms: 0 })
  else items.push({ id: 'thread-permission', ...skip('the probe thread did not say whether its read-only Bash call ran: the permission rules were not proven', 'run the selftest again; docs/thread-permissions.md'), ms: 0 })
  let list = ''
  for (const name of servers) {
    const key = Object.keys(rep.servers).find(k => k.toLowerCase() === name.toLowerCase()) ?? name
    const tools = (rep.servers[key] ?? []).filter(t => serverOf(t) !== '' && nameMatches(name, serverOf(t)))
    const what = o.connectors.some(c => nameMatches(name, c)) ? 'connector' : 'server'
    const d = rep.detail[key]
    if (tools.length) {
      const n = Math.max(1, Math.min(d?.n ?? tools.length, 3)) // (the probe asks for at most 3 tools per query, never a list)
      items.push({ id: `thread-mcp:${name}`, ...pass(`${what} ${name}: ${n} tool${n === 1 ? '' : 's'} seen in the thread, first ${tools[0]}${d?.q === 2 ? '; found after the second query' : ''}`), ms: 0 })
      continue
    }
    if (!list) list = await io.mcpList().catch(() => '')
    const line = list.split('\n').find(l => nameMatches(name, l.split(':')[0]?.trim() ?? '') || l.toLowerCase().includes(name.toLowerCase()))
    const hint = await o.hints(name)
    items.push({ id: `thread-mcp:${name}`, ...fail(`no tools found for ${name}: not connected for threads (lean_doctor mcp shows the scope; the thread saw ENABLE_CLAUDEAI_MCP_SERVERS=${seen}; claude mcp list: ${line ? one(line).slice(0, 100) : 'not listed'}${hint ? `; ${hint}` : ''})`, `lean_doctor mcp shows where ${name} is configured and which scope a thread sees${what === 'connector' ? '; a connector must also be connected in the Claude app (Settings > Connectors)' : ''}`, { label: `${what} ${name} in threads` }), ms: 0 })
  }
  return items
}

async function messageItem(h: Host, home: string, id: string): Promise<Item> {
  const rec = (await messageRecs(h, home, id).catch(() => [])).find(r => r.text.startsWith('selftest ping'))
  const ms = 0
  if (!rec) return { id: 'message-state', ...fail('the ping to the probe thread is not in its messages', 'lean_thread messages on the probe thread; msgstate.ts', { label: 'message state' }), ms }
  if (rec.state === 'consumed' || rec.state === 'delivered') {
    const t = (n?: number) => (n && rec.at ? ` +${Math.max(0, Math.round((n - rec.at) / 1000))} s` : '')
    return { id: 'message-state', ...pass(`queued -> delivered${t(rec.deliveredAt)} -> ${rec.state === 'consumed' ? `consumed${t(rec.readAt)}` : 'not read back before the thread finished'}`), ms }
  }
  return { id: 'message-state', ...fail(rec.state === 'failed' ? `the ping to the probe thread failed: ${rec.failed ?? 'not delivered'}` : 'the ping to the probe thread stayed queued: a message to a running thread is not delivered', 'lean_thread messages shows the state; delivery.ts and deliver-to-thread.ts', { label: 'message not delivered' }), ms }
}

// the probe thread: closed, then its folder removed (only one that is ours: the id shape and the title), and only once the close really happened
// (a close that says "closing" means the session may still run: its folder stays). Returns a note for the result, '' when all went well.
async function removeProbe(h: Host, io: ProbeIO, id: string): Promise<string> {
  const c = await io.close(id).catch((e: unknown) => ({ ok: false, text: String((e as Error)?.message ?? e) }))
  if (!c.ok || /closing/i.test(c.text)) return ` (the probe thread ${id} could not be closed: ${c.text.replace(/\s+/g, ' ').slice(0, 80)}; stop it from the Claude app, then lean_thread close ${id})`
  const home = await homeDir(h)
  const t = await readJson<{ title?: string } | null>(h, `${threadsDir(home)}/${id}/thread.json`, null).catch(() => null)
  if (/^t\d{1,9}$/.test(id) && t?.title === PROBE_TITLE) await h.process.run(['rm', '-rf', '--', `${threadsDir(home)}/${id}`]).catch(() => undefined)
  return ''
}

const PROBE_IDS = /^(thread-probe|thread-permission|thread-mcp|message-state)(:|$)/

// 1.0.43: the probe thread that sits on a permission prompt (its own mod recorded the ask: permwait.ts): the one FAIL this selftest exists for. Seen after 20 s of waiting, not after 5 minutes.
export const PERMISSION_WAIT_MS = 20_000
export const permissionFail = (command: string): Out => fail(`a thread prompts for a read-only command: permission rules missing (${command.replace(/\s+/g, ' ').slice(0, 120)})`, 'lean_doctor fix writes the read-only allow rules (threadallow.ts) into the live thread folders, new threads get them at start; docs/thread-permissions.md says which rule covers which command; one thread: lean_thread allow-rule tN <class>', { label: 'FAIL thread prompts for a read-only command' })

// Called by the selftest JOB (jobwork.ts selftestWork, every 5 s; never a desk timer) while selftest.json says a probe runs: reads the probe's report; the answer, a timeout (5 min),
// a block, the cost cap (selftest.probeMaxTokens: the probe thread is stopped) or nothing yet. The probe thread is closed and removed only after one of those: a later
// `lean_thread send` to it answers "no thread", which is expected. Returns the text of the one desk notice when the finished selftest has a failure.
let polling = false // two ticks (or a tick and a run) never finalize the same probe
export async function pollProbe(h: Host, env: Env): Promise<{ done: boolean; notice: string | null }> {
  if (polling || busy) return { done: false, notice: null }
  polling = true
  try {
    const res = await readResult(h)
    const p = res?.probe
    if (!res || !p || p.state !== 'running' || !p.id) return { done: true, notice: null }
    const home = await homeDir(h)
    const now = await h.clock.now()
    const io = env.probe ?? realProbeIO(h, env.root)
    const recs = await readJsonl<DeskRec>(h, `${deskState(home)}/inbox.jsonl`).catch(() => [] as DeskRec[])
    const mine = [...recs].reverse().filter(r => r.from === p.id && r.kind === 'report')
    const rec = mine.find(r => r.state === 'done' && /SELFTEST-PROBE/.test(r.text))
    const blocked = mine.find(r => r.state === 'blocked') // (a usage limit or an approval the probe waits for: not a fault of lean-agent)
    const late = now - (p.startedAt ?? now) > PROBE_WAIT_MS
    // 1.0.43: the probe thread sits on a permission prompt for a Bash command (its own mod recorded the ask, permwait.ts) and has not reported: the rules are missing, not a slow model
    const asked = !rec ? await readPermission(h, home, p.id).catch(() => null) : null
    const prompted = asked && asked.tool === 'Bash' && now - asked.ts > PERMISSION_WAIT_MS ? asked : null
    // the cost cap (selftest.probeMaxTokens, usage tokens): a probe that has not reported yet and has used more than the cap is stopped here, not left to run (1.0.42)
    const cap = await probeCap(h, home, p.connectorsOn === true)
    let tokens: number | null = null
    let over = false
    if (!rec && !blocked && !late && !prompted) {
      tokens = await io.tokens(p.id).catch(() => null)
      if (tokens === null || tokens <= cap) return { done: false, notice: null }
      over = true
    }
    let items: Item[]
    let gone = ''
    let session: ProbeSession | undefined
    try {
      const connectors = (await scanMcp(h, home).catch(() => null))?.connectors ?? []
      const hints = async (name: string) => (await mcpScopeRows(h, home, {}).catch(() => [] as string[])).find(l => l.toLowerCase().includes(name.toLowerCase()))?.replace(/\s+/g, ' ').slice(0, 140) ?? ''
      let judged: Item[] = []
      if (prompted) judged = [{ id: 'thread-probe', ...skip(`the probe thread waits on a permission prompt (${one(prompted.command).slice(0, 80)}): nothing else was proven about threads`, 'the FAIL of thread-permission above names the command and the fix'), ms: 0 }, { id: 'thread-permission', ...permissionFail(prompted.command), ms: 0 }]
      else if (rec || (!blocked && !over)) judged = await judgeProbe(h, io, rec ? rec.text : null, p.servers ?? [], { userOff: await userDisablesConnectors(h, home), connectors, hints, thread: p.id, ...(p.connectorsOn === undefined ? {} : { connectorsOn: p.connectorsOn }) })
      else if (blocked && !over) judged = [unprovenProbe('blocked', blocked.text, p.id)]
      const msg = await messageItem(h, home, p.id)
      if (tokens === null) tokens = await io.tokens(p.id).catch(() => null)
      over = over || (tokens !== null && tokens > cap)
      // why a probe that did not pass keeps its transcript (read BEFORE the folder is removed)
      const probeRow = judged.find(i => i.id === 'thread-probe')
      const why: ProbeSession['why'] | null = over ? 'cost' : prompted || (!rec && blocked) ? 'blocked' : !rec ? 'silent' : probeRow?.status === 'SKIP' ? 'refused' : null
      if (why) {
        const s = await (io.session?.(p.id) ?? Promise.resolve(null)).catch(() => null)
        if (s) session = { thread: p.id, sid: s.sid, transcript: s.transcript, why }
      }
      const parts = over ? await readParts(h, home, p.id).catch(() => null) : null // (before the folder goes: the thread's own mod recorded its first request by part)
      gone = await removeProbe(h, io, p.id).catch(() => '')
      if (over) {
        // 1.0.48: the figure is the WHOLE probe's usage (every request, cache write 1.25 x, read 0.1 x), not the first prompt. When what the user's own environment put into the context
        // (other MCP servers and connectors) is the excess, lean-agent's part is within the cap: a SKIP that names the biggest parts, not a FAIL that blames the mod
        const split = costSplit(bestParts(parts), tokens ?? 0, cap)
        // FAIL-COST replaces the probe row (the rows of what it did report stay): the cost is a fact about the probe, whatever it answered
        const cost = split?.env ? skip(`WARN the probe used ${tokens} tokens, cap ${cap}: lean-agent's own part is about ${split.modShare} (within the cap), the rest is your environment${split.named ? ` (${split.named})` : ''}: ${split.text}`, `nothing in lean-agent to fix; turn that connector off for threads that do not need it (do not name it in their brief or needs; lean_config set threads.connectors auto, or off), or trim the biggest server above (lean_doctor overhead lists them by thread); selftest.probeMaxTokens <n> raises the cap, selftest.threadProbe false skips the probe`, { label: `WARN thread probe ${tokens} tokens, ${split.env} of its context are your servers` }) : fail(`the probe used ${tokens} tokens, cap ${cap} (connectors probed: ${probedText(p)}): ${p.connectorsOn ? "a connector's tool list is in every request of the probe: a server with a huge tool list? " : 'it asked for no connector, so the floor of a lite thread is over its cap: '}tell the desk${rec ? ' (it did report: its rows below were judged)' : ' (the thread was stopped before it reported)'}${split ? `; ${split.text}` : ''}`, `lean_doctor export, then tell the desk; ${session ? `the transcript is ${session.transcript} (selftest.json: probeSession)` : 'the conversation stays in the app\'s list'}; lean_config set selftest.probeMaxTokens <n> raises the cap, selftest.threadProbe false skips the probe`, { label: `FAIL-COST thread probe ${tokens} tokens over ${cap}` })
        judged = [{ id: 'thread-probe', ...cost, ms: 0 }, ...judged.filter(i => i.id !== 'thread-probe')]
      }
      const probeItem = judged.find(i => i.id === 'thread-probe')
      if (probeItem) probeItem.reason += `${over ? '' : tokens === null ? ` (its usage tokens could not be read, so the cap of ${cap} was not enforced)` : ` (the probe cost ${tokens} usage tokens, cap ${cap}; connectors probed: ${probedText(p)})`}${gone}`
      items = markEnv([...res.items.filter(i => !PROBE_IDS.test(i.id)), ...judged, msg])
    } catch (e) {
      // whatever went wrong, the probe is finished: the file says so (never "running" for good) and the failure is the one notice
      gone = await removeProbe(h, io, p.id).catch(() => '')
      items = markEnv([...res.items.filter(i => !PROBE_IDS.test(i.id)), { id: 'thread-probe', ...fail(`the probe answer could not be judged: ${String((e as Error)?.message ?? e).slice(0, 100)}${gone}`, 'run the selftest again; if it repeats, lean_doctor export', { label: 'thread probe not judged' }), ms: 0 }])
    }
    const rest: Result = { ...res }
    delete rest.probeSession // (the earlier probe's pointer is replaced by this one's, when there is one)
    const next: Result = { ...rest, ts: now, items, summary: summaryLine(items), probe: { ...p, state: 'done', tokens, at: now }, ...(session ? { probeSession: session } : {}) }
    await save(h, next)
    return { done: true, notice: counts(items).fail ? noticeText(next) : null }
  } finally {
    polling = false
  }
}

// ---- the run -------------------------------------------------------------------------------------------------------------------------------
export const noticeText = (r: Result): string => `[lean-agent] ${r.summary}. Tell the user in one line; lean_doctor selftest lists each failure with its next step. Nothing is blocked.`

let busy = false
export const selftestBusy = (): boolean => busy

export async function runSelftest(h: Host, env: Env): Promise<{ ok: boolean; text: string; result?: Result; notice?: string | null }> {
  if (busy) return { ok: false, text: 'a selftest is already running: its result is in lean_doctor check when it ends' }
  busy = true
  try {
    const home = await homeDir(h)
    const cfg: any = await readConfig(h, home).catch(() => ({}))
    const probeOn = (cfg?.selftest?.threadProbe ?? cfg?.['selftest.threadProbe']) !== false
    const prev = await readResult(h)
    const sameVersion = prev?.version === env.version
    const carried = sameVersion ? prev!.items.filter(i => PROBE_IDS.test(i.id)) : []
    const probeRan = carried.some(i => i.id === 'thread-probe' && i.status !== 'SKIP')
    const probePassed = carried.some(i => i.id === 'thread-probe' && i.status === 'PASS') && !carried.some(i => i.status === 'FAIL')
    const inFlight = prev?.probe?.state === 'running' && (await h.clock.now()) - (prev.probe.startedAt ?? 0) < PROBE_WAIT_MS + 60_000
    // once per version: a run by itself never repeats a probe of this version; the user's own run repeats it only when it did not pass
    const skipProbe = !probeOn || inFlight || (probeRan && (env.force ? probePassed : true))
    const started: { probe?: ProbeState } = {} // (set by the start step below; a holder, so the flow analysis of the closure's assignment is not lost)
    const io = env.probe ?? realProbeIO(h, env.root)
    const ctx: CoreCtx = { io: ioOf(h), home, root: env.root, version: env.version, sid: env.sid, deskDir: deskDir(home), now: await h.clock.now() }
    const plain = plainChecks(ctx)
    const probeStart = async (): Promise<Out> => {
      const servers = await probeServers(h)
      const needs = servers.filter(n => PROBE_NAME.test(n))
      const s = await io.start(probeBrief(servers), needs)
      if (!s.ok || !s.id) return fail(`the probe thread could not be started: ${s.text.slice(0, 140)}`, 'lean_thread list; claude --version; the selftest runs again with: run the selftest')
      // what the probe's start carried: the thread's own record (connectors.json, written by the start), else what the start decides for these names (a canned probe has no folder)
      const rec = await readConnectors(h, home, s.id)
      const conn = await threadConnectors(h, home, needs)
      started.probe = { state: 'running', version: env.version, id: s.id, startedAt: await h.clock.now(), servers, connectors: rec ? rec.names : conn.names, connectorsOn: rec ? rec.on : conn.on }
      // recorded at once: a start that finishes after its 20 s limit (or after the run saved) is still found and cleaned up by pollProbe, never left running unseen
      const cur = await readResult(h)
      if (cur) await save(h, { ...cur, probe: started.probe })
      const ping = await io.send(s.id, PING).catch(() => ({ ok: false, text: 'send failed' }))
      return skip(`probe thread ${s.id} started (haiku, low${servers.length ? `, asked about ${servers.join(', ')}` : ''}${ping.ok ? '' : `; the ping failed: ${ping.text.slice(0, 60)}`}): its answer comes in about a minute and these rows update`, 'lean_doctor check shows the finished selftest')
    }
    const checks: { id: string; fn: () => Promise<Out> | Out; ms?: number }[] = [
      ...plain.filter(c => ['login', 'plugin', 'node-version'].includes(c.id)),
      { id: 'heartbeat', fn: () => heartbeatCheck(h, env) },
      { id: 'desk-tools', fn: () => deskToolsCheck(env) },
      { id: 'desk-baseline', fn: () => baselineCheck(h) },
      { id: 'desk-no-read-prompt', fn: () => readPromptCheck(h) },
      { id: 'pane', fn: () => paneCheck(env) },
      { id: 'thread-env', fn: () => threadEnvCheck(h, env) },
      { id: 'thread-probe', fn: skipProbe ? () => skip(!probeOn ? 'config selftest.threadProbe is off' : inFlight ? 'a probe thread is still running' : `already probed for ${env.version}: ${probePassed ? 'it passed' : 'its rows are kept'}`) : probeStart, ms: START_MS }, // (starting a session is the one step that may take longer than 10 s)
      { id: 'deliver', fn: () => deliverCheck(h) },
      { id: 'worktree-registry', fn: () => worktreeCheck(h) },
      { id: 'memory', fn: () => memoryCheck(h) },
      { id: 'config', fn: () => configCheck(h) },
      ...plain.filter(c => ['forge', 'disk', 'diagnose'].includes(c.id)),
    ]
    const ran = await runChecks(checks)
    const probe = started.probe
    // the rows of an earlier probe of this version stay (the user sees what was proven); a probe now running leaves its start row and the pending message row
    const pend: Item[] = probe ? [{ id: 'message-state', ...skip('waits for the probe thread to finish', 'lean_doctor check shows the finished selftest'), ms: 0 }] : []
    // an earlier probe that pollProbe finished while these checks ran: its rows and state are newer than the ones read at the start (never overwritten by the stale "running")
    const now2 = await readResult(h)
    const finished = !probe && prev?.probe?.state === 'running' && now2?.version === env.version && now2.probe?.state === 'done' ? now2 : null
    const kept = finished ? finished.items.filter(i => PROBE_IDS.test(i.id)) : !probe && skipProbe && carried.length ? carried : []
    const items = markEnv([...ran.filter(i => !(i.id === 'thread-probe' && kept.length)), ...kept, ...pend])
    // the transcript of an earlier probe that did not pass stays with its rows until a new probe starts (the thread itself is removed)
    const keptSession = probe ? undefined : (finished ?? (sameVersion ? prev : null))?.probeSession
    const result: Result = { version: env.version, ts: await h.clock.now(), items, summary: summaryLine(items), probe: probe ?? (finished ? finished.probe : sameVersion ? prev?.probe : undefined), ...(keptSession ? { probeSession: keptSession } : {}) }
    await save(h, result)
    const cap = await probeCap(h, home, probe?.connectorsOn === true)
    const text = [...renderItems(items, env.verbose === true), ...(probe ? [`The probe thread ${probe.id} is running: its rows update when it reports (about a minute; at most 5 minutes). It is stopped when it passes ${cap} usage tokens (selftest.probeMaxTokens; connectors probed: ${probedText(probe)}); a probe normally costs a few thousand, once per version.`] : [])].join('\n')
    return { ok: true, text, result, notice: env.auto && !probe && counts(items).fail ? noticeText(result) : null }
  } finally {
    busy = false
  }
}

// ---- when it runs by itself ---------------------------------------------------------------------------------------------------------------
// The first desk session start where the running version differs from selftest.json's: after 2 minutes, only when the desk is idle (never in a turn), once per process.
let tried = ''
export const resetSelftest = (): void => {
  tried = ''
  busy = false
  polling = false
}
export async function autoDue(h: Host, o: { version: string; sinceStartMs: number; idle: boolean }): Promise<boolean> {
  if (!o.version || tried === o.version || !o.idle || o.sinceStartMs < AUTO_DEFER_MS || busy) return false
  const cfg: any = await readConfig(h, await homeDir(h)).catch(() => ({}))
  if ((cfg?.selftest?.auto ?? cfg?.['selftest.auto']) === false) return false
  const r = await readResult(h)
  tried = o.version // (this version has its result, or runs now: the 10 s tick reads nothing more for the rest of the session)
  if (r && r.version === o.version) return false
  return true
}
