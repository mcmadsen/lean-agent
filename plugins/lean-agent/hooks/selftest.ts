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
import { deskBaselineRow } from './deskbaseline'
import { CONNECTORS_ENV, deskSettings, threadSettings, threadSpawn, userDisablesConnectors } from './leantools'
import { SAVE_LABEL, bindDeliverAnswers, deliver } from './deliver'
import { readLedger } from './deliverledger'
import { addItem, getItem, retireItem } from './memory'
import { readRegistry, staleEntriesCapped } from './worktreereg'
import { ANALYSE_CAP, GIT_MS } from './heavy'
import { configRow } from './configtool'
import { messageRecs } from './msgstate'
import { nameMatches, readProfile, serverOf } from './profile'
import { mcpScopeRows, scanMcp } from './mcpscope'
import { deskState } from './delivery'
import type { DeskRec } from './delivery'
import { leanThread } from './threads'
import { threadTotals } from './usage'

export const RESULT_FILE = (home: string) => `${leanDir(home)}/selftest.json`
export const PROBE_TITLE = 'selftest probe'
const PING = 'selftest ping: nothing to answer, the mod only watches how this message is delivered'
const AUTO_DEFER_MS = 2 * 60_000 // the first desk session start after an update: wait this long, and until the desk is idle
const BEAT_FRESH_MS = 3 * 60_000
const SERVERS_MAX = 12
const START_MS = 20_000 // the probe thread's start (claude --bg) may take longer than the 10 s of any other check; the 60 s in all still hold

export type ProbeState = { state: 'running' | 'done'; version: string; id?: string; startedAt?: number; servers?: string[]; tokens?: number | null; at?: number; pingFrom?: number }
export type Result = { version: string; ts: number; items: Item[]; summary: string; probe?: ProbeState }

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

export function paneCheck(env: Env): Out {
  if (!env.pane) return skip('whether the pane was registered is not known here')
  return env.pane === 'none' ? fail('the pane is not registered for this session', 'type /lean-agent:pane') : pass(`pane ${env.pane} for this session`)
}

// A thread's own settings (threadSettings) and the argv of its start (threadSpawn) must not carry what only the DESK is given: ENABLE_CLAUDEAI_MCP_SERVERS=false and the other
// DESK_ENV keys. `declared` = keys a thread may share on purpose (CLAUDE_CODE_DISABLE_CRON and CLAUDE_CODE_DISABLE_AUTO_MEMORY are in both tables by design).
const SHARED = ['CLAUDE_CODE_DISABLE_CRON', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY']
export async function threadEnvCheck(h: Host, env: Env): Promise<Out> {
  const home = await homeDir(h)
  const shared = new Set([...SHARED, ...(env.declared ?? [])])
  const deskOnly = Object.keys(deskSettings().env).filter(k => !shared.has(k))
  const spawn = await threadSpawn(h, home)
  let spawnEnv: Record<string, string> = {}
  try {
    const i = spawn.argv.indexOf('--settings')
    if (i >= 0) spawnEnv = JSON.parse(spawn.argv[i + 1] ?? '{}')?.env ?? {}
  } catch {
    spawnEnv = {}
  }
  const given: Record<string, string> = { ...threadSettings().env, ...spawnEnv } // what a thread's own start and settings carry
  const userOff = await userDisablesConnectors(h, home) // the user's own refusal: lean-agent never forces connectors on against it
  const leaks = envLeaks(given, deskOnly, userOff)
  if (leaks.length) return fail(`a thread would receive desk-only settings: ${leaks.join('; ')}`, 'lean_doctor mcp shows where connectors are on; the thread start argv is built in leantools.ts threadSpawn', { label: `thread env leak (${leaks.length})` })
  // The desk's own settings env may be applied to the desk's process, and a thread started from it inherits that: seen, named, not a failure by itself (the thread probe is the proof of
  // what a thread really sees); a key a thread may share on purpose goes in `declared`.
  const inherited = deskOnly.filter(k => k !== CONNECTORS_ENV && (env.processEnv?.[k] ?? '') !== '')
  const note = inherited.length ? `; the desk's process also has ${inherited.join(', ')} (a thread started from it may inherit them: the probe shows what a thread sees)` : ''
  return pass((userOff ? `connectors are off by your own settings (declared); none of ${deskOnly.length - 1} desk-only keys is in a thread's settings` : `a thread's start carries ${CONNECTORS_ENV}=true; none of ${deskOnly.length - 1} desk-only keys is in its settings`) + note)
}

// what a thread's own start and settings (`given`) carry that only the desk should: a desk-only key, or connectors not true (unless the user's own settings turn them off)
export function envLeaks(given: Record<string, string>, deskOnly: string[], userOff: boolean): string[] {
  const leaks = deskOnly.filter(k => k !== CONNECTORS_ENV && k in given).map(k => `${k} is in a thread's settings`)
  const conn = given[CONNECTORS_ENV]
  if (!userOff && !/^(true|1|yes|on)$/i.test(String(conn ?? ''))) leaks.push(`${CONNECTORS_ENV}=${conn ?? 'not set'} for a thread (the desk has false; threads need true)`)
  return leaks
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
}

// the same start path a normal thread has (leanThread new: its folder, settings, flags, tools), on the smallest model, so it inherits what a thread inherits
export function realProbeIO(h: Host, root: string): ProbeIO {
  const out = (o: { ok: boolean; text: string; data?: unknown }) => ({ ok: o.ok, text: o.text })
  return {
    start: async (brief, needs) => {
      const o = await leanThread(h, root, { action: 'new', title: PROBE_TITLE, text: brief, model: 'haiku', effort: 'low', ...(needs.length ? { needs } : {}) })
      return { ok: o.ok, id: (o.data as { id?: string } | undefined)?.id, text: o.text }
    },
    send: async (id, text) => out(await leanThread(h, root, { action: 'send', tN: id, text })),
    close: async id => out(await leanThread(h, root, { action: 'close', tN: id })),
    tokens: async id => (await threadTotals(h).catch(() => ({}) as Record<string, number>))[id] ?? null,
    mcpList: async () => {
      const r = await h.process.run(['claude', 'mcp', 'list'], { timeoutMs: 9_000 }).catch(() => null)
      return r ? String(r.stdout || r.stderr) : ''
    },
  }
}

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

export const probeBrief = (servers: string[]): string =>
  [
    'Runtime selftest of lean-agent. A script checks your answer: do exactly these steps, nothing else (no edits, no workers).',
    servers.length
      ? `1. For EACH of these server names run ToolSearch with the name as the query, and list the tool names that start with mcp__ and belong to that server (none: an empty list): ${servers.join(' | ')}`
      : '1. (no server names to look up)',
    '2. Run in Bash: echo $ENABLE_CLAUDEAI_MCP_SERVERS',
    '3. Call lean_report with state done and as the text exactly ONE line: SELFTEST-PROBE {"env":"<the value of step 2, empty if none>","servers":{"<name>":["<tool>","<tool>"]}}',
  ].join('\n')

// The probe's answer, judged by script: each requested server must have at least one tool of ITS OWN in the thread (a name the thread made up does not count)
export async function judgeProbe(h: Host, io: ProbeIO, report: string | null, servers: string[], o: { userOff: boolean; connectors: string[]; hints: (name: string) => Promise<string> }): Promise<Item[]> {
  const items: Item[] = []
  const rep = report === null ? null : parseProbeReport(report)
  if (!rep) {
    // no report in 5 minutes is not proof of a fault (a usage limit, a question waiting for an approval, a slow model): a SKIP that says so; a report without the line is a FAIL
    items.push({ id: 'thread-probe', ...(report === null ? skip('the probe thread did not report within 5 minutes (a usage limit, a question waiting for you or a slow model?): nothing was proven about threads', 'run the selftest again later') : fail('the probe thread reported, but not the SELFTEST-PROBE line', 'run the selftest again; if it repeats, lean_doctor export', { label: 'thread probe gave no answer' })), ms: 0 })
    return items
  }
  const seen = rep.env || 'empty'
  if (/^(false|0|no|off)$/i.test(rep.env) && !o.userOff) items.push({ id: 'thread-probe', ...fail(`a thread sees ENABLE_CLAUDEAI_MCP_SERVERS=${rep.env}: the claude.ai connectors are off in threads`, 'lean_doctor mcp; the thread start must carry --settings with the variable true (leantools.ts threadSpawn)', { label: 'connectors off in threads' }), ms: 0 })
  else items.push({ id: 'thread-probe', ...pass(`the probe thread (haiku, low) ran as a normal thread and reported; it saw ENABLE_CLAUDEAI_MCP_SERVERS=${seen}`), ms: 0 })
  let list = ''
  for (const name of servers) {
    const key = Object.keys(rep.servers).find(k => k.toLowerCase() === name.toLowerCase()) ?? name
    const tools = (rep.servers[key] ?? []).filter(t => serverOf(t) !== '' && nameMatches(name, serverOf(t)))
    const what = o.connectors.some(c => nameMatches(name, c)) ? 'connector' : 'server'
    if (tools.length) {
      items.push({ id: `thread-mcp:${name}`, ...pass(`${what} ${name}: ${tools.length} tool${tools.length === 1 ? '' : 's'} in the thread (${tools[0]})`), ms: 0 })
      continue
    }
    if (!list) list = await io.mcpList().catch(() => '')
    const line = list.split('\n').find(l => nameMatches(name, l.split(':')[0]?.trim() ?? '') || l.toLowerCase().includes(name.toLowerCase()))
    items.push({ id: `thread-mcp:${name}`, ...fail(`${what} ${name} has no tools in a thread (the thread saw ENABLE_CLAUDEAI_MCP_SERVERS=${seen}; claude mcp list: ${line ? line.replace(/\s+/g, ' ').slice(0, 100) : 'not listed'}${(await o.hints(name)) ? `; ${await o.hints(name)}` : ''})`, `lean_doctor mcp shows where ${name} is configured and which scope a thread sees${what === 'connector' ? '; a connector must also be connected in the Claude app (Settings > Connectors)' : ''}`, { label: `${what} ${name} in threads` }), ms: 0 })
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

const PROBE_IDS = /^(thread-probe|thread-mcp|message-state)(:|$)/

// Called by a desk timer (every 10 s) while selftest.json says a probe runs: reads the probe's report; the answer, a timeout (5 min) or nothing yet. Returns the
// text of the one desk notice when the finished selftest has a failure.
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
    if (!rec && !blocked && !late) return { done: false, notice: null }
    let items: Item[]
    let tokens: number | null = null
    let gone = ''
    try {
      const connectors = (await scanMcp(h, home).catch(() => null))?.connectors ?? []
      const hints = async (name: string) => (await mcpScopeRows(h, home, {}).catch(() => [] as string[])).find(l => l.toLowerCase().includes(name.toLowerCase()))?.replace(/\s+/g, ' ').slice(0, 140) ?? ''
      const judged = rec || !blocked ? await judgeProbe(h, io, rec ? rec.text : null, p.servers ?? [], { userOff: await userDisablesConnectors(h, home), connectors, hints }) : [{ id: 'thread-probe', ...skip(`the probe thread is blocked (${blocked.text.replace(/\s+/g, ' ').slice(0, 100)}): nothing was proven about threads`, 'run the selftest again when the block is gone'), ms: 0 } as Item]
      const msg = await messageItem(h, home, p.id)
      tokens = await io.tokens(p.id).catch(() => null)
      gone = await removeProbe(h, io, p.id).catch(() => '')
      const probeItem = judged.find(i => i.id === 'thread-probe')
      if (probeItem) probeItem.reason += `${tokens === null ? '' : ` (the probe cost ${tokens} usage tokens)`}${gone}`
      items = [...res.items.filter(i => !PROBE_IDS.test(i.id)), ...judged, msg]
    } catch (e) {
      // whatever went wrong, the probe is finished: the file says so (never "running" for good) and the failure is the one notice
      gone = await removeProbe(h, io, p.id).catch(() => '')
      items = [...res.items.filter(i => !PROBE_IDS.test(i.id)), { id: 'thread-probe', ...fail(`the probe answer could not be judged: ${String((e as Error)?.message ?? e).slice(0, 100)}${gone}`, 'run the selftest again; if it repeats, lean_doctor export', { label: 'thread probe not judged' }), ms: 0 }]
    }
    const next: Result = { ...res, ts: now, items, summary: summaryLine(items), probe: { ...p, state: 'done', tokens, at: now } }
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
      const s = await io.start(probeBrief(servers), servers.filter(n => /^[\w.:@-]+$/.test(n)))
      if (!s.ok || !s.id) return fail(`the probe thread could not be started: ${s.text.slice(0, 140)}`, 'lean_thread list; claude --version; the selftest runs again with: run the selftest')
      started.probe = { state: 'running', version: env.version, id: s.id, startedAt: await h.clock.now(), servers }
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
    const items = [...ran.filter(i => !(i.id === 'thread-probe' && kept.length)), ...kept, ...pend]
    const result: Result = { version: env.version, ts: await h.clock.now(), items, summary: summaryLine(items), probe: probe ?? (finished ? finished.probe : sameVersion ? prev?.probe : undefined) }
    await save(h, result)
    const text = [...renderItems(items, env.verbose === true), ...(probe ? [`The probe thread ${probe.id} is running: its rows update when it reports (about a minute; at most 5 minutes). It costs a few thousand haiku tokens, once per version.`] : [])].join('\n')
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
