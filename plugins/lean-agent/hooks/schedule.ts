// SCHEDULES (docs/schedule.md): an adopted script, or a recurring thread, that the desk's mod starts on a clock. ONE core for both:
// the next run, a missed run (it runs ONCE at the next wake or start, never once per missed day), the state, pause / resume / run-now / remove,
// ONE desk notice per run, the rows of the pane and of lean_doctor. MOD-ONLY: the mod's 60 s timer and a check at the session start; nothing is
// installed in launchd or cron, so nothing runs while the mod is not running (the next start catches up, once).
//   * script: run BY SCRIPT (no model, no thread) through scripts/schedule-run.mjs, a detached node process with a minimal environment
//     (PATH, HOME, LANG, TZ and the variables the user set for this schedule in config.json `schedule.env`; the session's environment is never inherited),
//     a timeout (config schedule.timeoutMinutes) and capped tails. The record of every run is ~/.lean-agent/runs/<name>/<run>.json.
//   * thread: a FRESH thread with the brief the user approved, through lean_thread `new`; closed when it reports done; one run in flight; the usage
//     window's hold applies (a held slot runs once when the window allows); a token cap per run (config schedule.threadTokens).
// Trust: the state is in the mod's own signed store (a session cannot edit it). A schedule runs only what the USER confirmed: the adopted file's hash
// (script) or the hash of the brief, model, effort and needs (thread). A new adopted version, an edited brief or a changed time pauses it and asks
// again; the confirmation is ONE typed desk request (kind schedule-confirm, deskactions.ts) that the user answers at the desk (Approve); a tool call can never confirm,
// run now, or resume a schedule that stopped itself. The pane shows the rows and may pause or remove one (that only takes power away).
import { homeDir, leanDir, mkdirp, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { hashText } from './recipe'
import { adoptedScript } from './scripts'
import { holdWarning } from './windows'
import { threadTotals } from './budgetthread'
import { startArgv } from '../scripts/bgjob-core.mjs'
import { DEFAULT_TIMEOUT_MIN, FAILS_TO_PAUSE, dueSlot, offsetAt, minimalEnv, nextRun, parseSpec, whenText } from '../scripts/schedule-core.mjs'
import type { When } from '../scripts/schedule-core.mjs'

export type Kind = 'script' | 'thread'
export type Status = 'asking' | 'active' | 'paused'
export type Last = { slot: number; at: number; ok: boolean; exit: number | null; text: string; report: string | null; run?: string }
export type Item = {
  kind: Kind
  name: string
  when: When
  project: string
  args: string // script
  brief: string // thread
  needs: string[]
  model: string
  effort: string
  status: Status
  why: string // why it is paused or asks
  hash: string // what the user confirmed (the script's sha256 / the thread's definition hash)
  want: string // what it asks about now (the hash it will run once the user confirms)
  since: number // the moment of the confirmation: slots before it are not due
  lastSlot: number // the newest slot that was run, skipped or failed: never run again
  fails: number // consecutive
  created: number
  last?: Last
  running?: { slot: number; started: number; run: string; out: string; tid?: string }
  runNow?: number // the moment a run now was approved (good for 10 minutes)
  held?: number // the slot a window hold was announced for
}
type State = { v: 1; items: Item[] }
export type Out = { ok: boolean; text: string; data?: unknown }

// deskactions.ts imports this module (the Approve runs scheduleApply) and registers the way a request is made here (a cycle of imports would read its constants too early)
export type Requester = (h: Host, params: Record<string, unknown>, why: string) => Promise<{ ok: boolean; text: string; id?: string }>
let requester: Requester | null = null
export const setScheduleRequester = (f: Requester | null): void => { requester = f }
const KEY = 'schedule.state'
const MAX_ITEMS = 20
const KEEP_RUNS = 30
const GRACE_MS = 90_000
export const TICK_MS = 60_000
export const THREAD_GUARD = 'Scheduled run: no standing approval. Every remote write (PR reply or comment, work item, push, message) needs the user\'s normal approval; do not retry a failed call in a loop; report when done.'
const err = (text: string): Out => ({ ok: false, text })
const one = (s: unknown) => String(s ?? '').replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim()
const slug = (s: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(s)
const idOf = (kind: Kind, name: string) => `${kind}:${name}`

// ---- the signed state ---------------------------------------------------------------------------------------------------------------------------
const message = (json: string) => `${KEY}\n${json}`
export async function readState(h: Host): Promise<State> {
  const raw = (await h.store.get(KEY).catch(() => null)) as { s?: unknown; mac?: unknown } | null
  if (!raw || typeof raw.s !== 'string' || typeof raw.mac !== 'string') return { v: 1, items: [] }
  const want = await macOf(h, message(raw.s), false).catch(() => '')
  if (!want || want !== raw.mac) return { v: 1, items: [] } // unsigned or edited: ignored
  try {
    const s = JSON.parse(raw.s)
    return s && s.v === 1 && Array.isArray(s.items) ? (s as State) : { v: 1, items: [] }
  } catch {
    return { v: 1, items: [] }
  }
}
async function writeState(h: Host, st: State): Promise<void> {
  const s = JSON.stringify(st)
  await h.store.set(KEY, { s, mac: await macOf(h, message(s), true) })
  // a plain copy for people and scripts to read (information only: the signed copy decides)
  const home = await homeDir(h)
  await writeJson(h, `${leanDir(home)}/schedules.json`, st).catch(() => undefined)
}
let chain: Promise<unknown> = Promise.resolve()
const exclusive = <T,>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p }
export const resetSchedule = (): void => { chain = Promise.resolve() }

// ---- config -------------------------------------------------------------------------------------------------------------------------------------
export type Cfg = { timeoutMs: number; threadMs: number; threadTokens: number; env: Record<string, Record<string, string>> }
export async function scheduleConfig(h: Host, home: string): Promise<Cfg> {
  const c = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const get = (k: string): unknown => c?.[`schedule.${k}`] ?? c?.schedule?.[k]
  const num = (k: string, d: number, max: number): number => { const n = Number(get(k)); return Number.isFinite(n) && n >= 1 ? Math.min(max, n) : d }
  const e = get('env')
  return { timeoutMs: num('timeoutMinutes', DEFAULT_TIMEOUT_MIN, 600) * 60_000, threadMs: num('threadMinutes', 60, 1440) * 60_000, threadTokens: num('threadTokens', 300_000, 20_000_000), env: e && typeof e === 'object' && !Array.isArray(e) ? (e as Cfg['env']) : {} }
}
// the zone of the clock: the TZ of the mod's environment when it names a real zone, else the machine's own ('')
const zoneOf = async (h: Host, tz?: string): Promise<string> => {
  const z = tz ?? (await h.env.get('TZ').catch(() => undefined)) ?? ''
  try { if (z) new Intl.DateTimeFormat('en-US', { timeZone: z }) } catch { return '' }
  return z
}

// ---- what the user confirms ---------------------------------------------------------------------------------------------------------------------
const defHash = (i: Pick<Item, 'kind' | 'when' | 'args' | 'brief' | 'needs' | 'model' | 'effort' | 'project'>, scriptSha: string): string =>
  hashText(JSON.stringify(i.kind === 'script' ? ['script', scriptSha, i.args, i.when] : ['thread', i.project, i.brief, [...i.needs].sort(), i.model, i.effort, i.when]))

// ---- the tool (lean_script schedule / lean_thread schedule) ------------------------------------------------------------------------------------------
const VERBS = ['list', 'pause', 'resume', 'run-now', 'remove']
export type Req = { kind: Kind; name: string; spec: string; reason?: string; project?: string; brief?: string; needs?: string[]; model?: string; effort?: string; confirm?: boolean; sha?: string }
export async function scheduleTool(h: Host, r: Req, o: { now?: number; tz?: string } = {}): Promise<Out> {
  return exclusive(async () => {
    const now = o.now ?? (await h.clock.now())
    const tz = await zoneOf(h, o.tz)
    const st = await readState(h)
    const spec = one(r.spec)
    const verb = spec.split(' ')[0]!.toLowerCase()
    const mine = st.items.filter(i => i.kind === r.kind)
    if (verb === 'list' || (!spec && !r.name)) return { ok: true, text: rowsText(mine, now, tz) || `no scheduled ${r.kind}s`, data: mine.map(i => rowOf(i, now, tz)) }
    if (!slug(r.name)) return err(`name the ${r.kind === 'script' ? 'adopted script' : 'schedule'} (letters, digits . _ -)`)
    const it = st.items.find(i => i.kind === r.kind && i.name === r.name)
    if (VERBS.includes(verb)) {
      if (!it) return err(`no scheduled ${r.kind} ${r.name}`)
      if (verb === 'remove') {
        st.items = st.items.filter(i => i !== it)
        await writeState(h, st)
        return { ok: true, text: `${r.kind} schedule ${r.name} removed${it.running ? ' (the run in progress finishes; nothing starts again)' : ''}` }
      }
      if (verb === 'pause') {
        it.status = 'paused'
        it.runNow = undefined
        it.why = one(r.reason) || 'paused by the user'
        await writeState(h, st)
        return { ok: true, text: `${r.name} paused: ${it.why}` }
      }
      if (verb === 'run-now') {
        if (it.status !== 'active') return err(`${r.name} is ${it.status}: ${it.why || 'confirm it first'}`)
        if (it.running) return err(`${r.name} is still running: no second run`)
        return await ask(h, it, 'run-now', await currentHash(h, it), tz) // a run the user did not schedule: the user's Approve at the desk, then it runs at the next tick
      }
      // resume: a schedule that stopped itself (3 failures) or whose definition changed asks the user at the desk; a plain pause by the user is lifted at once
      const cur = await currentHash(h, it)
      if (it.status === 'active') return { ok: true, text: `${r.name} is already active` }
      if (cur === null) return err(`${r.name}: ${it.kind === 'script' ? 'the script is no longer adopted and intact' : 'unknown'}: nothing to resume`)
      if (it.status === 'asking') return await ask(h, it, 'confirm', cur, tz) // it waits for the user's Approve: nothing here lifts it
      if (cur !== it.hash || it.fails >= FAILS_TO_PAUSE) return await ask(h, it, cur !== it.hash ? 'confirm' : 'resume', cur, tz)
      it.status = 'active'
      it.why = ''
      await writeState(h, st)
      return { ok: true, text: `${r.name} active: ${whenText(it.when)}, next ${when(nextRun(it.when, now, tz, it.since), tz)}` }
    }
    // add (or replace): the schedule is not live until the user confirms it
    const p = parseSpec(spec, { every: r.kind === 'thread', args: r.kind === 'script' })
    if (!p.ok) return err(`schedule ${r.name}: ${p.why}`)
    if (!it && st.items.length >= MAX_ITEMS) return err(`at most ${MAX_ITEMS} schedules: remove one first`)
    let draft: Item = { kind: r.kind, name: r.name, when: p.when, project: one(r.project), args: p.args, brief: '', needs: [], model: '', effort: '', status: 'asking', why: '', hash: it?.hash ?? '', want: '', since: now, lastSlot: now, fails: it?.fails ?? 0, created: it?.created ?? now, ...(it?.last ? { last: it.last } : {}), ...(it?.running ? { running: it.running } : {}) }
    let sha = ''
    if (r.kind === 'script') {
      const a = await adoptedScript(h, r.name)
      if (!a) return err(`no adopted script ${r.name}: only an adopted script is scheduled`)
      if (!a.intact || a.meta.state === 'needs-update') return err(`${r.name} is ${a.intact ? 'marked needs-update' : `edited, unaudited (${a.why})`}: update or roll it back first`)
      draft.project = a.meta.project
      sha = a.meta.sha256
    } else {
      const brief = String(r.brief ?? '').trim()
      if (brief.length < 20 || brief.length > 8000) return err('schedule a thread with its brief in text (20 to 8000 characters)')
      if (!draft.project) return err('name the project')
      draft = { ...draft, brief, needs: [...new Set((r.needs ?? []).map(one).filter(Boolean))].slice(0, 8), model: ['haiku', 'sonnet', 'opus'].includes(String(r.model)) ? String(r.model) : 'sonnet', effort: ['low', 'medium', 'high'].includes(String(r.effort)) ? String(r.effort) : 'medium' }
      if (draft.model === 'opus') return err('a scheduled thread never runs on opus: use sonnet or haiku')
    }
    draft.want = defHash(draft, sha)
    draft.why = it ? 'definition changed' : 'new schedule'
    draft.status = it?.status === 'active' && it.hash === draft.want ? 'active' : 'asking'
    if (draft.status === 'active') draft = { ...it!, ...draft, hash: it!.hash, since: it!.since, lastSlot: it!.lastSlot, fails: it!.fails, why: '' }
    st.items = [...st.items.filter(i => i !== it), draft]
    await writeState(h, st)
    if (draft.status === 'active') return { ok: true, text: `${r.name} unchanged: still ${whenText(draft.when)}` }
    return await ask(h, draft, 'confirm', draft.want, tz)
  })
}
// ONE typed desk request (schedule-confirm): the user's Approve at the desk is the written yes. Nothing is live, started or lifted until it is approved.
const VERB_TEXT: Record<string, string> = { confirm: 'start it on its clock', 'run-now': 'run it now, once', resume: 'resume it' }
function showText(it: Item, verb: string, hash: string, run: string): string {
  const head = `${it.kind === 'script' ? 'Scheduled script' : 'Scheduled thread'} ${it.name}, ${whenText(it.when)}: ${VERB_TEXT[verb]}${it.why ? ` (${it.why})` : ''}.`
  return it.kind === 'script'
    ? `${head}\nIt runs BY SCRIPT, no model and no thread, only the adopted file (sha256 ${hash.slice(0, 12)}): ${run}${it.args ? ` (args: ${it.args})` : ''}. A minimal environment (PATH, HOME, LANG, TZ and the variables you set for it in config), a time limit, one run per slot, no retry; 3 failures in a row pause it.`
    : `${head}\nA FRESH thread starts with exactly this brief (project ${it.project}, ${it.model} / ${it.effort}${it.needs.length ? `, needs ${it.needs.join(', ')}` : ''}), no standing approval for remote writes, one run at a time, a token cap; 3 failures in a row pause it.\n---\n${it.brief}`
}
async function ask(h: Host, it: Item, verb: 'confirm' | 'run-now' | 'resume', hash: string | null, tz: string): Promise<Out> {
  if (!hash) return err(`${it.name} cannot run: ${it.kind === 'script' ? 'the script is no longer adopted and intact' : 'unknown'}`)
  const a = it.kind === 'script' ? await adoptedScript(h, it.name) : null
  if (!requester) return err(`${it.name}: the desk's request path is not loaded`)
  const r = await requester(h, { key: idOf(it.kind, it.name), verb, hash, show: showText(it, verb, a?.meta.sha256 ?? hash, a?.run ?? '') }, `schedule ${it.name}`)
  if (!r.ok || !r.id) return err(`${it.name}: the request for the user's Approve could not be made: ${r.text.slice(0, 200)}`)
  return { ok: true, text: `${it.kind} schedule ${it.name} (${whenText(it.when)}) is NOT live: request ${r.id} waits for the user's Approve (nothing runs until then). At the desk call lean_thread action-list, ask the user its question word for word (AskUserQuestion), then approve-action ${r.id} only after they chose Approve`, data: { id: r.id } }
}
// what the user's Approve does (called by deskactions.ts `send`, only after the Approve): checked against what is stored NOW, never against what the model says
export async function scheduleApply(h: Host, p: { key: string; verb: string; hash: string }): Promise<{ ok: boolean; text: string }> {
  return exclusive(async () => {
    const st = await readState(h)
    const it = st.items.find(i => idOf(i.kind, i.name) === p.key)
    if (!it) return { ok: false, text: `schedule ${p.key} no longer exists: nothing was started` }
    const cur = await currentHash(h, it)
    if (cur === null || cur !== p.hash) return { ok: false, text: `${p.key} changed since the question was shown (a new adopted version, a new brief or a new time): nothing was started; ask again` }
    const now = await h.clock.now()
    if (p.verb === 'run-now') {
      if (it.status !== 'active' || it.running) return { ok: true, text: `${it.name} is ${it.running ? 'still running' : it.status}: no run was started (the Approve is spent)` }
      it.runNow = now
      await writeState(h, st)
      return { ok: true, text: `${it.name} runs at the next tick (within a minute); its slots stay as they were` }
    }
    if (p.verb === 'confirm') { it.hash = cur; it.since = now; it.lastSlot = Math.max(it.lastSlot, now) } // nothing before the confirmation is a missed run
    it.want = cur
    it.status = 'active'
    it.why = ''
    it.fails = 0
    await writeState(h, st)
    return { ok: true, text: `${it.name} is live: ${whenText(it.when)}, next ${when(nextRun(it.when, now, await zoneOf(h)), await zoneOf(h))}` }
  })
}
// the hash of what the schedule would run now; null when it cannot run (a script that is no longer adopted and intact)
async function currentHash(h: Host, it: Item): Promise<string | null> {
  if (it.kind === 'thread') return defHash(it, '')
  const a = await adoptedScript(h, it.name)
  if (!a || !a.intact || a.meta.state === 'needs-update') return null
  return defHash(it, a.meta.sha256)
}

// ---- rows (the pane, lean_doctor) ---------------------------------------------------------------------------------------------------------------
export type Row = { key: string; kind: Kind; name: string; when: string; next: number | null; state: 'ok' | 'failed' | 'paused' | 'asking' | 'running' | 'held' | 'not run yet'; last: string; why: string; status: Status; line: string }
const pad = (n: number) => String(n).padStart(2, '0')
function when(t: number, tz: string): string {
  const d = new Date(t + offsetAt(tz, t))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}
export function rowOf(i: Item, now: number, tz: string): Row {
  const due = i.status === 'active' ? dueSlot(i.when, now, i.lastSlot, i.since, tz) : null
  const state: Row['state'] = i.status === 'asking' ? 'asking' : i.status === 'paused' ? 'paused' : i.running ? 'running' : i.held ? 'held' : !i.last ? 'not run yet' : i.last.ok ? 'ok' : 'failed'
  const row = {
    key: idOf(i.kind, i.name), kind: i.kind, name: i.name, when: whenText(i.when), state, status: i.status, why: i.why,
    next: i.status === 'active' ? (due !== null ? now : nextRun(i.when, now, tz, i.since)) : null,
    last: i.last ? `${i.last.ok ? 'ok' : 'failed'} ${when(i.last.at, tz)}: ${i.last.text}` : 'never run',
  }
  return { ...row, line: rowLine(row, tz) }
}
const rowLine = (r: Omit<Row, 'line'>, tz: string): string => `${r.kind} ${r.name} · ${r.when} · ${r.state}${r.why && r.state !== 'ok' ? ` (${r.why})` : ''} · next ${r.next ? when(r.next, tz) : 'none'} · last ${r.last}`
const rowsText = (items: Item[], now: number, tz: string): string => items.map(i => rowLine(rowOf(i, now, tz), tz)).join('\n')
export async function scheduleRows(h: Host, now?: number, tz?: string): Promise<Row[]> {
  const t = now ?? (await h.clock.now())
  const z = await zoneOf(h, tz)
  return (await readState(h)).items.map(i => rowOf(i, t, z)).sort((a, b) => a.key.localeCompare(b.key))
}
// the doctor's rows: a paused, failed or asking schedule is a FIX row (the user decides), the others are ok
export async function scheduleDoctorRows(h: Host, now?: number, tz?: string): Promise<{ ok: boolean; text: string }[]> {
  const z = await zoneOf(h, tz)
  return (await scheduleRows(h, now, z)).map(r => ({ ok: !['paused', 'failed', 'asking'].includes(r.state), text: `schedule ${rowLine(r, z)}` }))
}

// ---- notices ------------------------------------------------------------------------------------------------------------------------------------
const dur = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`)
export function noticeText(i: Pick<Item, 'kind' | 'name'>, r: { ok: boolean; exit: number | null; timedOut?: boolean; durationMs: number; report: string | null; reason?: string; tid?: string }, paused: boolean): string {
  const what = i.kind === 'script' ? `scheduled script ${i.name}` : `scheduled thread ${i.name}${r.tid ? ` (${r.tid})` : ''}`
  const how = r.ok ? 'ok' : `failed (${r.reason ? r.reason : r.timedOut ? 'timed out and was killed' : r.exit === null ? 'no exit code' : `exit ${r.exit}`})`
  return `${what}: ${how} in ${dur(r.durationMs)}, report: ${r.report ?? 'none'}${paused ? `. Paused after ${FAILS_TO_PAUSE} failures in a row: look at ~/.lean-agent/runs/${i.name}, then resume it` : ''}`
}

// ---- the tick -----------------------------------------------------------------------------------------------------------------------------------
export type Deps = {
  root: string
  now?: number
  tz?: string
  startThread: (i: Item, brief: string) => Promise<Out> // lean_thread new
  endThread: (tid: string, how: 'close' | 'park') => Promise<Out>
}
const runsDir = (home: string, name: string) => `${leanDir(home)}/runs/${name}`
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

// Returns the desk notices (ONE per finished run, one when a slot is held, one when a changed definition asks again). Idempotent: the session start
// and the 60 s timer call it; a missed slot is due until it is handled, and then it is handled once.
export async function scheduleTick(h: Host, d: Deps): Promise<string[]> {
  return exclusive(async () => {
    const st = await readState(h)
    if (!st.items.length) return []
    const home = await homeDir(h)
    const now = d.now ?? (await h.clock.now())
    const tz = await zoneOf(h, d.tz)
    const cfg = await scheduleConfig(h, home)
    const notes: string[] = []
    let dirty = false
    for (const it of st.items) {
      try {
        if (it.running) {
          const done = await finish(h, d, it, home, now, cfg)
          if (done) { notes.push(done); dirty = true }
        }
        if (it.status !== 'active') continue
        if (it.runNow && now - it.runNow > 600_000) it.runNow = undefined // an approved run now that could not start in 10 minutes is dropped
        const forced = !!it.runNow
        const slot = forced ? now : dueSlot(it.when, now, it.lastSlot, it.since, tz)
        if (slot === null) continue
        if (it.running) { // overlap guard: the slot is skipped, not queued behind the run
          if (!forced) it.lastSlot = slot
          it.runNow = undefined
          dirty = true
          continue
        }
        const prevSlot = it.lastSlot
        if (!forced) it.lastSlot = slot // one run per slot, whatever happens (an error below included): a failure is not retried
        // the definition must still be what the user confirmed
        const cur = await currentHash(h, it)
        if (cur !== it.hash) {
          it.status = 'asking'
          it.want = cur ?? ''
          it.why = cur === null ? (it.kind === 'script' ? 'the script is no longer adopted and intact' : 'unknown') : 'a new version was adopted: confirm it again'
          it.runNow = undefined
          const q = cur === null ? null : await ask(h, it, 'confirm', cur, tz)
          notes.push(`schedule ${it.name} paused: ${it.why}. ${q ? q.text : 'It cannot run until the script is adopted again'}`)
          dirty = true
          continue
        }
        if (it.kind === 'thread') {
          const hold = await holdWarning(h, home).catch(() => '')
          if (hold) { // held, not failed: runs once when the window allows
            it.lastSlot = prevSlot // held, not spent
            if (it.held !== slot) { it.held = slot; dirty = true; notes.push(`scheduled thread ${it.name} is held: ${hold.slice(0, 200)}. It runs once when the window allows`) }
            continue
          }
        }
        it.runNow = undefined
        it.held = undefined
        dirty = true
        await start(h, d, it, home, now, slot, tz, cfg, notes)
      } catch (e) {
        it.running = undefined
        failed(it, now, it.lastSlot, now, `the mod could not run it: ${one((e as Error)?.message).slice(0, 120)}`, notes) // counted, said once, never retried
        dirty = true
      }
    }
    if (dirty) await writeState(h, st)
    return notes
  })
}

async function start(h: Host, d: Deps, it: Item, home: string, now: number, slot: number, tz: string, cfg: Cfg, notes: string[]): Promise<void> {
  const run = `${it.name}-${stamp(now)}`
  const dir = runsDir(home, it.name)
  const out = `${dir}/${run}.json`
  if (it.kind === 'thread') {
    const r = await d.startThread(it, `${it.brief}\n\n${THREAD_GUARD}`)
    const tid = String((r.data as { id?: unknown } | undefined)?.id ?? '')
    if (!r.ok || !/^t\d+$/.test(tid)) return failed(it, now, slot, now, `the thread did not start: ${one(r.text).slice(0, 120)}`, notes)
    it.running = { slot, started: now, run, out, tid }
    return
  }
  const a = await adoptedScript(h, it.name)
  if (!a) return failed(it, now, slot, now, 'the script is gone', notes)
  await mkdirp(h, dir)
  const env = minimalEnv({ PATH: await h.env.get('PATH'), HOME: await h.env.get('HOME'), LANG: await h.env.get('LANG'), TZ: await h.env.get('TZ') } as any, (cfg.env[it.name] ?? {}) as Record<string, unknown>, tz)
  if (!env.HOME) env.HOME = home
  const spec = `${dir}/${run}.spec.json`
  await writeJson(h, spec, { id: run, cmd: `${a.run}${it.args ? ` ${it.args}` : ''}`, cwd: env.HOME, env, timeoutMs: cfg.timeoutMs, args: it.args, out })
  it.running = { slot, started: now, run, out }
  const r = await h.process.run(startArgv({ log: `${dir}/${run}.runner.log`, script: `${d.root}/scripts/schedule-run.mjs`, args: [spec] }), { timeoutMs: 10_000 }).catch(() => ({ exitCode: 1, stdout: '', stderr: 'did not start' }))
  if (r.exitCode !== 0) {
    it.running = undefined
    failed(it, now, slot, now, 'the runner did not start', notes)
  }
}

function failed(it: Item, now: number, slot: number, started: number, text: string, notes: string[]): void {
  it.fails += 1
  const pause = it.fails >= FAILS_TO_PAUSE
  if (pause) { it.status = 'paused'; it.why = `${FAILS_TO_PAUSE} failures in a row` }
  it.last = { slot, at: now, ok: false, exit: null, text, report: null }
  notes.push(noticeText(it, { ok: false, exit: null, durationMs: now - started, report: null, reason: text }, pause))
}

// a run that has an end: its record (script) or its thread's end (thread). Returns the notice, or '' while it goes on.
async function finish(h: Host, d: Deps, it: Item, home: string, now: number, cfg: Cfg): Promise<string> {
  const run = it.running!
  let rec: { ok: boolean; exit: number | null; timedOut?: boolean; durationMs: number; report: string | null; reason?: string; tid?: string } | null = null
  if (it.kind === 'script') {
    const r = await readJson<any>(h, run.out, null)
    if (r && typeof r === 'object' && 'ok' in r) rec = { ok: r.ok === true, exit: typeof r.exit === 'number' ? r.exit : null, timedOut: r.timedOut === true, durationMs: Number(r.durationMs) || now - run.started, report: typeof r.report === 'string' ? r.report : null }
    else if (now - run.started > cfg.timeoutMs + GRACE_MS) rec = { ok: false, exit: null, durationMs: now - run.started, report: null, reason: 'the run was lost (the machine or the mod restarted)' }
  } else if (run.tid) {
    const t = await readJson<any>(h, `${threadsDir(home)}/${run.tid}/thread.json`, null)
    const used = (await threadTotals(h).catch(() => ({}) as Record<string, number>))[run.tid] ?? 0
    const base = { durationMs: now - run.started, report: `lean_thread report ${run.tid}`, tid: run.tid }
    if (!t) rec = { ...base, ok: false, exit: null, report: null, reason: 'the thread is gone' }
    else if (t.finished === true) { rec = { ...base, ok: true, exit: 0 }; await d.endThread(run.tid, 'close').catch(() => undefined) }
    else if (t.state === 'closed') rec = { ...base, ok: false, exit: null, report: null, reason: 'it was closed before it reported' }
    else if (used >= cfg.threadTokens) { rec = { ...base, ok: false, exit: null, reason: `stopped at the token cap of ${cfg.threadTokens}` }; await d.endThread(run.tid, 'park').catch(() => undefined) }
    else if (now - run.started > cfg.threadMs) { rec = { ...base, ok: false, exit: null, reason: `stopped after ${dur(cfg.threadMs)}` }; await d.endThread(run.tid, 'park').catch(() => undefined) }
  }
  if (!rec) return ''
  it.running = undefined
  it.fails = rec.ok ? 0 : it.fails + 1
  const pause = !rec.ok && it.fails >= FAILS_TO_PAUSE
  if (pause) { it.status = 'paused'; it.why = `${FAILS_TO_PAUSE} failures in a row` }
  const text = rec.ok ? `ok in ${dur(rec.durationMs)}` : rec.reason ?? (rec.timedOut ? 'timed out and was killed' : `exit ${rec.exit}`)
  it.last = { slot: run.slot, at: now, ok: rec.ok, exit: rec.exit, text, report: rec.report, run: run.run }
  if (it.kind === 'script') await prune(h, home, it.name).catch(() => undefined)
  return noticeText(it, rec, pause)
}

// the newest KEEP_RUNS runs stay (record, spec and runner log of a run share its prefix)
async function prune(h: Host, home: string, name: string): Promise<void> {
  const dir = runsDir(home, name)
  const files = (await h.fs.list(dir).catch(() => [])).map(f => f.name)
  const base = (f: string) => f.replace(/(?:\.spec\.json|\.runner\.log|\.json)$/, '')
  const runs = [...new Set(files.map(base))].sort()
  const old = runs.slice(0, Math.max(0, runs.length - KEEP_RUNS))
  if (!old.length) return
  await h.process.run(['rm', '-f', '--', ...files.filter(f => old.includes(base(f))).map(f => `${dir}/${f}`)], { timeoutMs: 10_000 })
}
