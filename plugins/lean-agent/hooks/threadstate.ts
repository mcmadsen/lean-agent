// What a thread's session REALLY is, from `claude agents --json --all` (state: working | idle | done ..., pid) and the thread's own queue,
// and the two things that follow from it: the name check and the clean close of a superseded session (`claude rm`).
// Pure helpers and one process call; it imports only types from threads.ts (threads.ts imports this file).
import { readJson, realPath, leanDir, threadsDir, appendJsonl, writeJson } from './state'
import type { Host } from './state'
import { syncRollup } from './ledger'
import type { AgentRow } from './threads'
import { keepRemotes, remoteNote } from './remotesessions'
import type { Remote } from './remotesessions'

// ---- the live word
// working: the process is alive and the turn is going; idle: the process may be alive but the turn ended; gone: the session
// finished or its process exited. `state` working / blocked / idle decides (the listed `status` can still say busy while the turn
// has ended: the field case); any other state falls back to the older `status`, where only idle / done words mean "no live work" and
// anything else, an unknown word included, counts as working, so an uncertain session is never replaced (a resume of a working
// session forks it).
const DONE = new Set(['done', 'completed', 'complete', 'finished', 'stopped', 'exited', 'failed', 'error', 'dead'])
export type Live = 'working' | 'idle' | 'gone'
export function liveOf(r: AgentRow | undefined): Live {
  if (!r) return 'gone'
  // `blocked` with status idle and NO waitingFor (seen live: a thread that asked a question and ended its turn) is an idle session waiting for its next message,
  // not one on a permission prompt: it is idle (wake can resume it). With waitingFor, or a busy status, it stays working.
  if (r.state === 'blocked') return r.status === 'idle' && !r.waitingFor ? 'idle' : 'working'
  if (r.state === 'working') return 'working'
  if (r.state === 'idle') return 'idle' // (the field case: the listed status still said busy while the turn had ended)
  if (r.status === 'idle') return 'idle'
  if (DONE.has(r.status)) return 'gone'
  return 'working'
}

// ---- config.json: threads.stuckMinutes (default 10), threads.removeOld (default true)
export const STUCK_MINUTES = 10
export type ThreadsConfig = { stuckMinutes: number; removeOld: boolean }
export async function threadsConfig(h: Host, home: string): Promise<ThreadsConfig> {
  const cfg = await readJson<{ threads?: { stuckMinutes?: unknown; removeOld?: unknown } } | null>(h, `${leanDir(home)}/config.json`, null)
  const m = Number(cfg?.threads?.stuckMinutes)
  return { stuckMinutes: Number.isFinite(m) && m > 0 ? m : STUCK_MINUTES, removeOld: cfg?.threads?.removeOld !== false }
}

// ---- stall watchdog (1.0.20): config threads.stallMinutes (default 10 since 1.0.28), threads.stallRestart (default false)
// The thread's own hooks record its last activity (a tool call of the thread or of one of its workers, a report, a start or a message
// handed over) in <thread folder>/activity.json; the desk reads it. A worker that still runs keeps the thread alive through its own tool calls.
export const STALL_MINUTES = 10 // (1.0.28: was 20; a thread at 80% of its context limit is restarted at once instead, stall.ts)
export const KEEPGOING_STALL_MINUTES = 5 // a thread under the keep-going standing order (continuepending.ts) is flagged this early
export const stallFor = (minutes: number, t: { keepGoing?: unknown } | null | undefined): number => (t?.keepGoing === true ? Math.min(minutes, KEEPGOING_STALL_MINUTES) : minutes)
// threads.idleAlertMinutes (1.0.31, default 10; 0 = off): a thread whose turn ended and that has reported nothing raises ONE desk notice after this long
export const IDLE_ALERT_MINUTES = 10
export async function stallConfig(h: Host, home: string): Promise<{ minutes: number; restart: boolean; idleAlertMinutes: number }> {
  const cfg = await readJson<{ threads?: { stallMinutes?: unknown; stallRestart?: unknown; idleAlertMinutes?: unknown } } | null>(h, `${leanDir(home)}/config.json`, null)
  const m = Number(cfg?.threads?.stallMinutes)
  const ia = cfg?.threads?.idleAlertMinutes
  return { minutes: Number.isFinite(m) && m > 0 ? m : STALL_MINUTES, restart: cfg?.threads?.stallRestart === true, idleAlertMinutes: typeof ia === 'number' && Number.isFinite(ia) && ia >= 0 ? ia : IDLE_ALERT_MINUTES }
}
// Idle with no report: the session's turn ended (word idle), it is not a keep-going thread (continuepending.ts has its own rule), and the desk inbox holds no report of
// THIS session since its start, or its last word was a [working] progress report (nothing says it finished or is blocked). `lastAt`
export function idleNoReport(o: { word: Word | string | undefined; keepGoing?: boolean; lastAt: number | null | undefined; now: number; minutes: number; since: number; lastRec?: { ts: number; kind: string; state?: string } }): { ms: number; since: number } | null {
  if (o.word !== 'idle' || o.keepGoing === true || !(o.minutes > 0) || !o.lastAt || o.lastAt <= 0) return null
  const ms = o.now - o.lastAt
  if (ms < o.minutes * 60_000) return null
  const r = o.lastRec
  const reported = !!r && r.ts >= o.since && !(r.kind === 'report' && (r.state === undefined || r.state === '' || r.state === 'working'))
  return reported ? null : { ms, since: o.lastAt }
}
export const activityFile = (home: string, id: string) => `${threadsDir(home)}/${id}/activity.json`
export type Activity = { at: number; kind: string }
export const readActivity = async (h: Host, home: string, id: string): Promise<Activity | null> => {
  const a = await readJson<Partial<Activity> | null>(h, activityFile(home, id), null)
  return a && typeof a === 'object' && Number.isFinite(Number(a.at)) && Number(a.at) > 0 ? { at: Number(a.at), kind: String(a.kind ?? '') } : null
}
// the last sign of life: the later of the recorded activity and the last start / wake (a fresh session is activity too); null = unknown
export async function lastActivity(h: Host, home: string, id: string, lastWake?: number): Promise<number | null> {
  const a = await readActivity(h, home, id)
  const at = Math.max(a?.at ?? 0, Number(lastWake) || 0)
  // a restarted thread that reported `waiting` (held): everything up to that report is the restarted session reading its handover, not work
  const w = at > 0 ? await readJson<Partial<Waiting> | null>(h, waitingFile(home, id), null) : null
  if (w && Number(w.since) > 0 && Number(w.held) > 0 && at <= Number(w.held) + WAIT_EPS_MS) return Number(w.since)
  return at > 0 ? at : null
}
const touched = new Map<string, number>() // in-process throttle: a busy thread writes the file at most every 5 s (a report always)
export const resetActivity = () => touched.clear()
export async function touchActivity(h: Host, home: string, id: string, kind: string, always = false): Promise<void> {
  try {
    const now = await h.clock.now()
    if (!always && now - (touched.get(id) ?? 0) < 5_000) return
    touched.set(id, now)
    await writeJson(h, activityFile(home, id), { at: now, kind } satisfies Activity)
  } catch {
    /* an observation: never blocks a tool */
  }
}

// ---- the waiting state (1.0.27c)
// A thread that asks a question (lean_ask, or a blocked report that waits for the user and carries no approval or action) records
// <thread folder>/waiting.json {since, text, q?}: its own mod writes it at the question, the desk's delivery clears it when an answer or an
// instruction is delivered (deliver-to-thread.ts). A session is WAITING (word `waiting`, "waiting for your answer") while that record exists and its last
// activity is the question itself (no activity newer than since + WAIT_EPS_MS): it shows `working` in `claude agents`, but it waits for the
// user, not for work. (A separate file, not thread.json: the desk rewrites thread.json whole, the thread's mod must not race it.)
// restarted: when a restart at the context limit found the thread waiting (waitrestart.ts); held: when the restarted session reported `waiting`
// (its own report or the mod's, at the end of its turn): its activity up to then is not "it carried on" (lastActivity)
export type Waiting = { since: number; text?: string; q?: number; reminded?: boolean; tries?: number; restarted?: number; held?: number }
export const WAIT_EPS_MS = 5_000 // the activity writes of the question's own tool call are at most this far from `since` (touchActivity throttles at 5 s)
export const waitingFile = (home: string, id: string) => `${threadsDir(home)}/${id}/waiting.json`
export async function readWaiting(h: Host, home: string, id: string): Promise<Waiting | null> {
  const w = await readJson<Partial<Waiting> | null>(h, waitingFile(home, id), null)
  return w && typeof w === 'object' && Number.isFinite(Number(w.since)) && Number(w.since) > 0 ? { ...w, since: Number(w.since) } : null
}
export const markWaiting = (h: Host, home: string, id: string, w: Waiting): Promise<void> => writeJson(h, waitingFile(home, id), w).catch(() => undefined)
export const clearWaiting = (h: Host, home: string, id: string): Promise<void> => writeJson(h, waitingFile(home, id), {}).catch(() => undefined)
// still waiting: the record exists and nothing was done since the question (`activityAt`: the last activity, null = none recorded)
export const stillWaiting = (w: { since: number } | null | undefined, activityAt: number | null | undefined): boolean => !!w && w.since > 0 && (activityAt ?? 0) < w.since + WAIT_EPS_MS

// ---- running | idle | stuck | stalled | waiting | done | parked
// stuck: the oldest unread queued message is older than stuckMinutes. A working session reads its queue at every tool call (delivery.ts
// takeBatch), so a message that stays unread that long means no tool call and no inbox read; an idle session never reads it.
// stalled: the session is alive and working, but no tool call and no report for stallMinutes (activityAt), or a message unread that long.
// A session that waits on a prompt for the user (waitingFor / blocked) is the user's to answer, never "stuck" or "stalled".
export type Word = 'running' | 'idle' | 'stuck' | 'stalled' | 'waiting' | 'done' | 'parked'
export const isStuck = (w: Word | string | undefined): boolean => w === 'stuck' || w === 'stalled'
export type Truth = { word: Word; unread: number; oldestMs: number; text: string; stalledMs?: number; lastAt?: number }
const hhmm = (ts: number) => new Date(ts).toTimeString().slice(0, 5)
// waitingSince: the `since` of the thread's waiting.json (the question it asked); `waiting` is the word while no activity followed it (see above).
// A session that waits on a PERMISSION prompt (waitingFor / blocked) stays `running`
export function truthOf(o: { threadState: string; finished?: boolean; row: AgentRow | undefined; queued: { ts: number }[]; now: number; stuckMinutes?: number; stallMinutes?: number; activityAt?: number | null; waitingSince?: number | null }): Truth {
  const unread = o.queued.length
  const oldestMs = unread ? Math.max(0, o.now - Math.min(...o.queued.map(m => Number(m.ts) || o.now))) : 0
  const limit = (o.stuckMinutes ?? STUCK_MINUTES) * 60_000
  const stallLimit = (o.stallMinutes ?? STALL_MINUTES) * 60_000
  const live = liveOf(o.row)
  const waits = !!o.row && (!!o.row.waitingFor || (o.row.state === 'blocked' && live !== 'idle')) // (blocked + idle + no waitingFor is idle: liveOf)
  const idleMs = typeof o.activityAt === 'number' && o.activityAt > 0 ? Math.max(0, o.now - o.activityAt) : 0
  const stalledMs = Math.max(idleMs, oldestMs)
  let word: Word
  if (o.threadState === 'parked') word = 'parked'
  else if (o.finished || o.threadState === 'closed' || live === 'gone') word = 'done'
  else if (!!o.row?.waitingFor) word = 'running' // an open permission prompt: the user's to answer in the session itself
  else if (typeof o.waitingSince === 'number' && stillWaiting({ since: o.waitingSince }, o.activityAt)) word = 'waiting' // (the engine labels it blocked or working: it waits for the user's answer)
  else if (waits) word = 'running'
  else if (live === 'working' && stalledMs >= stallLimit) word = 'stalled'
  else if (unread && oldestMs >= limit) word = 'stuck'
  else word = live === 'working' ? 'running' : 'idle'
  const min = Math.max(1, Math.round(oldestMs / 60_000))
  const smin = Math.max(1, Math.round(stalledMs / 60_000))
  const lastAt = typeof o.activityAt === 'number' && o.activityAt > 0 ? o.activityAt : undefined
  const text =
    word === 'idle' ? `idle${unread ? `, ${unread} unread queued` : ''}`
    : word === 'waiting' ? `waiting on the desk since ${hhmm(o.waitingSince!)} (waiting for your answer or approval; nothing done since)${unread ? `, ${unread} unread queued` : ''}`
    : word === 'stuck' ? `stuck: ${unread} unread queued for ${min} min, no tool call or inbox read`
    : word === 'stalled' ? `stalled: no tool call or report for ${smin} min${lastAt ? ` (last activity ${hhmm(lastAt)})` : ''}${unread ? `, ${unread} unread queued` : ''}`
    : word
  return { word, unread, oldestMs, text, ...(word === 'stalled' ? { stalledMs } : {}), ...(lastAt ? { lastAt } : {}) }
}

// what to do about a stuck session: wake replaces one whose turn ended; one that still works is replaced only by restart
export const stuckAdvice = (r: AgentRow | undefined): string => (liveOf(r) === 'working' ? 'it still works: restart replaces it (its current step is lost)' : 'wake or restart it')

// A [working] report is only true while the session works: a working report of a session that is not running is stale
export const staleWorking = (lastState: string | undefined, word: Word): boolean => (lastState === undefined || lastState === '' || lastState === 'working') && (word === 'idle' || word === 'done' || word === 'stuck' || word === 'stalled')

// ---- a start or wake whose session ended its turn at once
export const ENDED_AT_ONCE = 'started, but it ended its turn at once: wake it with the task'
// requests the thread's sessions made in all (the ledger's per-thread request count): a turn with no tool call is ONE request, one tool
// call makes two. null = the ledger could not be read (no claim is made then).
const TTL = 20_000
let reqCache: { at: number; by: Map<string, number> } | null = null
export const resetRequestCache = () => {
  reqCache = null
}
export async function requestsOf(h: Host, id: string, now: number): Promise<number | null> {
  try {
    if (!reqCache || now < reqCache.at || now - reqCache.at >= TTL) {
      const ro = await syncRollup(h, now)
      const by = new Map<string, number>()
      for (const d of Object.values(ro.days)) for (const [k, a] of Object.entries(d.tN ?? {})) by.set(k, (by.get(k) ?? 0) + (a?.[5] ?? 0))
      reqCache = { at: now, by }
    }
    return reqCache.by.get(id) ?? 0
  } catch {
    return null
  }
}
// evidence that the session made no tool call since it was STARTED (req0 is written by a start only: a wake never resets it, so a
// status ping answered with one report is not flagged): one request in the ledger and no report of its own in the desk inbox
export const endedAtOnce = (o: { word: Word; req0?: number; req?: number | null; reportsSince: number }): boolean =>
  (o.word === 'idle' || o.word === 'done') && typeof o.req0 === 'number' && typeof o.req === 'number' && o.req - o.req0 <= 1 && o.reportsSince === 0

// ---- the session's name
// "tN · title", then "tN(2) · title" (1.0.62: up front, a narrow list cuts the end)
export const sessionName = (id: string, title: string, gen: number) => `${id}${gen > 1 ? `(${gen})` : ''} · ${title}`
// Claude Code 2.1 can name a background session only at its start (`claude --bg -n`, `claude --bg --resume <id>` takes no flag): no
// command or flag renames a running or stopped one, so a mismatch is reported and left (the doctor row says it)
export const RENAME_NOTE = "Claude Code has no command to rename a background session (-n works only when a session starts), so lean-agent leaves the name; a restart starts a session with the right one"
// null: the row has no name or is not listed; '' : the name is right (the 1.0.61 form "tN · title (3)" too)
export function nameProblem(row: AgentRow | undefined, want: string): string | null {
  if (!row || !row.name) return null
  const m = /^(t\d+)\((\d+)\) · ([^]*)$/.exec(want)
  return row.name === want || (!!m && row.name === `${m[1]} · ${m[3]} (${m[2]})`) ? '' : row.name
}

// ---- close a superseded session (claude rm)
// `claude rm` (no flag, ever) keeps the conversation and deletes only a worktree Claude Code made (-w), never a thread's (checked live:
// docs/threads.md). Never the current session, one that works or waits on a prompt, one outside; an idle process is stopped first; all is logged.
export async function inThreadFolder(h: Host, home: string, id: string, cwd: string, own = `${threadsDir(home)}/${id}`): Promise<boolean> {
  return !!cwd && (cwd === own || (await realPath(h, cwd)) === (await realPath(h, own)))
}
// works: state working, or a live process that works or waits on a prompt
export const works = (r: AgentRow): boolean => r.state === 'working' || (r.pid > 0 ? !!r.waitingFor || liveOf(r) === 'working' : !r.state && liveOf(r) === 'working')
// why a listed old session may not be removed ('' = it may; the doctor counts only those as stale). `wts`: the thread's worktree and earlier ones
// (a thread's own worktree under <repo>/.claude/worktrees is a `git worktree add` one: only another path there is Claude Code's -w worktree)
export async function rmBlock(h: Host, home: string, o: { id: string; sid: string; row: AgentRow; wts?: string[] }): Promise<string> {
  const { row } = o
  if (works(row)) return `it still runs (${row.state || row.status}${row.waitingFor ? `, waits for ${row.waitingFor}` : ''})`
  let mine = await inThreadFolder(h, home, o.id, row.cwd)
  for (const w of o.wts ?? []) mine ||= !!w && (await inThreadFolder(h, home, o.id, row.cwd, w))
  if (!mine) return row.cwd.includes('/.claude/worktrees/') ? `it runs in a worktree Claude Code made (${row.cwd}): claude rm would delete it` : `it runs outside the thread folder and worktree (${row.cwd || 'unknown'})`
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(row.id || o.sid.slice(0, 8)) ? '' : 'its id is not a plain token' // (an id that starts with - would be read as a flag)
}
export const wtsOf = (t: { wt?: string; oldWts?: string[] }): string[] => [t.wt ?? '', ...(t.oldWts ?? [])].filter(Boolean)
// `claude rm` takes a session out of `claude agents` only; the desktop app lists recent transcripts itself (docs/threads.md, 1.0.70)
export const SIDEBAR = "The Claude desktop app keeps its own list and lean-agent cannot remove the row there: the reported way to hide it is to untick Terminal sessions (the list's filter or Group and sort icon, Show); it should leave by itself about 48 h after the session's last activity"
export const SIDEBARS = "The Claude desktop app keeps its own list and lean-agent cannot remove the rows there: the reported way to hide them is to untick Terminal sessions (the list's filter or Group and sort icon, Show); they should leave by themselves about 48 h after their last activity"
// `side`: what is said about the app's list ('' when the caller says it)
export const rmText = (n: number, side = n > 1 ? SIDEBARS : SIDEBAR): string => `${n > 1 ? `${n} old sessions were removed from the background session list (\`claude agents\`); their conversations are kept.` : 'the old session was removed from the background session list (`claude agents`); its conversation is kept.'}${side ? ` ${side}` : ''}`
export type RemoveOut = { removed: boolean; skipped?: string; refused?: string; gone?: boolean }
// `current: ''` (close) removes the thread's own session on purpose
export async function removeSession(h: Host, home: string, o: { id: string; sid: string; current: string; row: AgentRow | undefined; wts?: string[] }): Promise<RemoveOut> {
  const { row } = o
  if (!row) return { removed: false, gone: true, skipped: 'not in the session list' }
  if (!o.sid || o.sid === o.current) return { removed: false, skipped: 'it is the thread\'s current session' }
  const out = await (async (): Promise<RemoveOut> => {
    const why = await rmBlock(h, home, { ...o, row })
    if (why) return { removed: false, skipped: why }
    const target = row.id || o.sid.slice(0, 8)
    const say = (r: { exitCode: number; stdout: string; stderr: string } | null, what: string) => (r ? (r.stderr || r.stdout).trim().replace(/\s+/g, ' ').slice(0, 160) || `exit ${r.exitCode}` : `claude ${what} did not run`)
    if (row.pid > 0) {
      const st = await h.process.run(['claude', 'stop', target], { timeoutMs: 15_000 }).catch(() => null)
      if (!st || st.exitCode !== 0) return { removed: false, refused: `claude stop: ${say(st, 'stop')}` }
    }
    const r = await h.process.run(['claude', 'rm', target], { timeoutMs: 30_000 }).catch(() => null) // no flag, ever
    return r && r.exitCode === 0 && !/^kept\b/i.test(r.stdout.trim()) ? { removed: true } : { removed: false, refused: say(r, 'rm') }
  })().catch((e: unknown): RemoveOut => ({ removed: false, refused: String((e as Error)?.message ?? e).slice(0, 160) }))
  await appendJsonl(h, `${threadsDir(home)}/${o.id}/history.jsonl`, { ts: await h.clock.now(), kind: 'rm-old', ok: out.removed, sid: o.sid, ...(out.removed ? {} : { why: out.refused ?? out.skipped }) }).catch(() => undefined)
  return out
}
// every superseded session still listed (not another thread's current one: `skip`)
export async function cleanOld(h: Host, home: string, t: { id: string; title?: string; sid: string; sids?: string[]; wt?: string; oldWts?: string[]; remotes?: Remote[] }, rows: AgentRow[], skip?: Set<string>): Promise<{ removed: number; left: string[]; side?: string }> {
  let removed = 0
  const left: string[] = []
  // the remote ids first, while transcripts and job files are there (t is the caller's record: it saves it)
  if (rows.some(a => a.sid && a.sid !== t.sid && t.sids?.includes(a.sid))) await keepRemotes(h, home, t)
  for (const sid of new Set(t.sids ?? [])) {
    if (typeof sid !== 'string' || !sid || sid === t.sid || skip?.has(sid)) continue
    const row = rows.find(a => a.sid === sid)
    const r = await removeSession(h, home, { id: t.id, sid, current: t.sid, row, wts: wtsOf(t) })
    if (r.removed) removed++
    else if (!r.gone) left.push(`${(row?.name || sid.slice(0, 8)).slice(0, 40)} stays in the app's list: ${r.refused ? `claude rm refused: ${r.refused}` : r.skipped}`)
  }
  return { removed, left, side: remoteNote(t.remotes?.filter(r => r.sid !== t.sid)) || undefined }
}
