// The desk pane's data (design 2.5): read straight from the files, never throws; every failure becomes a line in `errors`.
import { homeDir, leanDir, readJson, readJsonl, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { NEEDS_LOOK, goalLine, goalState } from './goalstate'
import type { GoalEntry, GoalState } from './goalstate'
import { viewNames } from './threadidx'
import { approvalOf, deskState, unconsumed } from './delivery'
import { answerInfo, answerText } from './msgstate'
import { liveApproval } from './approvals'
import { denialCard, noPromptText, sessionAlive } from './denial'
import { selfEditView } from './selfedit'
import { deliverRules, ruleLine } from './deliverrule'
import { approvalEntries, countOf } from './revokeall'
import { recordMod } from './modlog'
import type { SelfEditView } from './selfedit'
import type { DeskRec } from './delivery'
import { openQuestions } from './extras'
import { ruleCount } from './threadrules'
import { peekNotice, readNoticeRows, readNotices } from './notices'
import { dayOf } from './ledger'
import { NOTICE_SET, deskModelStatus, deskModelText, readDeskModel, readDeskSwitch } from './deskmodel'
import { costBadge, costLine, spendNumbers, spendText, threadCostsToday, windowLine } from './stats'
import type { Spend, ThreadCost } from './stats'
import { deskText } from './formatusage'
import { isRunning, isWorking, needsYou } from './threads'
import { permissionText, readPermission } from './permwait'
import { agentsSnapshot, resetSnapshotMemo } from './agentsnap'
import { renderHost, resetRenderMemo, tallied, tallyLabel } from './renderhost'
import type { RenderTally } from './renderhost'
import { noteRender } from './slowphase'
import { ENDED_AT_ONCE, endedAtOnce, isStuck, lastActivity, readWaiting, requestsOf, staleWorking, stallConfig, stallFor, stuckAdvice, threadsConfig, truthOf } from './threadstate'
import type { Word } from './threadstate'
import { endDue, idleNoReportMs, noReportChip } from './endnudge'
import { readSynth, synthDisplay } from './synthline'
import { isLimitRow, pausedRec, readLimit } from './limits'
import type { AgentRow, Thread } from './threads'
import { deskChoice } from './models'
import { isExpensiveModel, listRequests } from './expensive'
import type { ModelRequest } from './expensive'
import { listActions, standingView } from './deskactions'
import { holdsView } from './sendhold'
import type { Held } from './sendhold'
import type { ActionView, StandingView } from './deskactions'
import { writesView } from './deskwrites'
import type { WritesView } from './deskwrites'
import { contextSize, deskAutoOn, deskNote, deskTokens } from './deskcompact'
import { autoGuard } from './deskauto'
import { greenReview, reviewFile } from './reviews'
import type { Review } from './reviews'
import { slugOk } from './rules'
import { agentsText } from './guard'
import { ctxOf, threadLimits } from './threadcontext'
import { RESTARTING_TEXT, isRestarting } from './contextstop'
import type { Level } from './threadcontext'

export type GoalTone = 'working' | 'waiting' | 'stuck' | 'quiet'
export type GoalRow = { id: string; text: string; ts: number; tone: GoalTone; state: GoalState; doneWhen?: string; derived?: boolean }
export type AnswerRow = { n: number; rec: DeskRec; unread: boolean }
// the review record of the commit a thread's last report names: green (a signed green record), red (a record that is not green), none
export type Verdict = 'green' | 'red' | 'none'
// working: the session is busy or reports state working (never closed from the pane); done: the thread's LAST record is a done report
// (a later question or progress makes it not done); asking: its last record is a question or one is unread; needsYou: the session
// waits on a prompt nobody answers (open it in the app)
// lastReport: the last report or question as one flat line; branch / sha: what its last reports name (and the review record knows);
// review: the verdict of that sha; cost: usage tokens in the current window; ready: done, a green review, and the report does not say it was pushed; recTs: when
// the last record was written (an event's identity)
// live: what the session really is (threadstate.ts truthOf): running (alive and working) | idle (turn ended, `unread` queued messages) | stuck
// (queued unread for threads.stuckMinutes, no tool call or inbox read) | done | parked; liveNote: the card's extra line (unread count, a stale
// [working] report, a start that ended its turn at once)
export type ThreadRow = { goalState?: GoalState; goalText?: string; goalLine?: string; finishing?: boolean; restarting?: boolean /* hard-stopped at the context limit, the mod restarts it */; id: string; title: string; model?: string; effort?: string; state: string; run: 'running' | 'idle' | 'parked'; live?: Word; unread?: number; liveNote?: string; last: string; resumable: boolean; working: boolean; done: boolean; asking: boolean; blocked: boolean; needsYou: boolean; pausedUntil?: number; finished?: boolean; ctx?: string; ctxLevel?: Level /* "ctx 108k/120k" and its level (threadcontext.ts), only for an open thread with a recorded size */; keep?: boolean; keepGoing?: boolean /* the standing order "keep going" (continuepending.ts) */; rules?: number /* standing rules of this thread (threadrules.ts): the pane says "N rules" */; approval?: string; pending?: string /* "waiting for your Approve: reply to thread 7": a request for a remote write waits (the thread's state stays working, 1.0.28) */; denial?: string /* the reason category of a classifier denial: no permission prompt exists (denial.ts) */; lastReport: string; branch?: string; sha?: string; pr?: PrRow /* the thread's PR link and its last "Check PR" snapshot (prcheck.ts) */; review: Verdict; cost: number; costBadge?: string; costLine?: string /* "window 48k tokens (reviews 12k, restarts 3k)" */; costOver?: boolean; ready: boolean; recTs: number; agents?: string; blockedDismissed?: boolean /* its blocked report is the one the user dismissed */; waitId?: string /* which prompt wait (session + what it waits for), for Dismiss */; permWait?: string /* "tN waits for your permission: <command> (open the thread to allow or deny)" (permwait.ts) */; stallId?: string /* which stall (the last wake), for Dismiss */; noReport?: string /* "idle, no report 12 min": the turn ended with no report (endnudge.ts); a chip, and needs-you in the sort */; synth?: boolean /* lastReport is a script-made line from the last tool result (synthline.ts) */; activity?: number /* ms of its last event: the later of its last report, its recorded activity, its last wake and its newest queued message (the pane sorts by it) */ }
export type ClosedRow = { id: string; title: string; model?: string; effort?: string /* as recorded on the thread (the card's model chip) */; last: string; activity: number /* ms of its last sign of life (closedAt, last record, last wake) */; cost: number /* usage tokens in the current window */ }
import { listProjects } from './projects'
import type { ProjectRow } from './projects'
import { scriptCounts, waitingScripts } from './scripts'
import { scheduleRows } from './schedule'
import type { Row as ScheduleRow } from './schedule'
import type { Waiting } from './scripts'
// one thing that waits for the user (the pane's first section, and what a toast is made of). key: the event's identity (a toast is shown
// once per key); notify: false = shown in the pane, never a toast
// model: a request for an expensive model (Approve / Deny, expensive.ts); deskmodel: the desk runs an expensive model and the mod could not
// switch it (red)
// action: a thread's request for the desk to send a typed remote write (deskactions.ts): Approve / Deny presses in the pane, or the desk's question
// dk: what Dismiss records and the view hides by (dismissstore.ts); every card has one
// "waiting for your Approve: reply to thread 7" (and how many more): the badge a thread with a pending request wears while its state stays working
export const pendingText = (r: Pick<ActionView, 'headline'>, n = 1): string => `waiting for your Approve: ${r.headline.replace(/\s+/g, ' ').replace(/\s*\([^)]*\)\s*$/, '').slice(0, 70)}${n > 1 ? ` (+${n - 1})` : ''}`
export type NeedKind ='goal' | 'approval' | 'denial' | 'question' | 'push' | 'blocked' | 'script' | 'context' | 'model' | 'deskmodel' | 'action' | 'stalled'
export type NeedRow = { key: string; kind: NeedKind; thread?: string; text: string; notify: boolean; script?: Waiting; request?: ModelRequest; action?: ActionView; dk?: DItem }
// one thread's inbox: unread rows first, then at most READ_SHOWN read ones (`read` holds every read row that is not archived)
// a line at the top of the pane that comes from a notice file (budget alert, restart that gave up, old-desk reminder, ...); budget: an alert, not an error
export type NoticeRow = { key: string; text: string; dk: DItem; budget?: boolean; warn?: boolean /* a heads-up, nothing is broken (the rules cap, the old desk, the restart guard): amber, one line */; info?: boolean /* information only (1.0.32): a standing own-PR / own-work-item grant. Never an error, the pane lists it under Standing approvals */; thread?: string /* the thread an info notice is about (its Revoke button) */ }
export type InboxGroup = { from: string; title: string; unread: AnswerRow[]; read: AnswerRow[]; newest: number }
export type DeskInfo = { context: number; limit: number; model: string; effort: string; note: string; restarting?: boolean /* the context is at the automatic restart level and the guard allows one: the desk restarts itself (deskauto.ts) */ }
export type View = { schedules: ScheduleRow[]; scripts: { candidates: number; adopted: number; needsUpdate: number; waiting: Waiting[] }; projects: ProjectRow[]; goals: GoalRow[]; answers: AnswerRow[]; inbox: InboxGroup[]; archived: number; needs: NeedRow[]; openQuestions: { q: number; from?: string; question?: string }[]; unread: number; total: number; threads: ThreadRow[]; closed: ClosedRow[]; budget: string; spend: Spend | null; window: string; desk: DeskInfo; errors: string[]; dismissed: NeedRow[] /* cards the user dismissed (hidden from `needs`, not counted) */; notices: NoticeRow[]; dismissedNotices: NoticeRow[]; deskModel?: string; deskModelRed?: string; deskModelSet?: string; deskModelStatus?: string /* which case applies, in words (deskmodel.ts deskModelStatus) */; modelRequests: ModelRequest[]; actionRequests?: ActionView[]; standing?: StandingView /* active grants and recent standing sends (deskactions.ts) */; holds?: Held[] /* covered replies in their hold window (sendhold.ts) */; writes?: WritesView /* the user's written approvals and what was sent under them (deskwrites.ts) */; selfEdit?: SelfEditView /* the threads the user let edit their worktree themselves (selfedit.ts) */; deliverRules?: { id: string; line: string }[] /* the user's standing delivery rules (deliverrule.ts) */; approvals?: { n: number; byThread: Record<string, number> } /* everything that lets something happen without a question that can be revoked at once (revokeall.ts) */ }
export const ANSWERS_MAX = 200 // rows the view hands the pane (it draws only what is unfolded)
export const CLOSED_MAX = 40
export const ARCHIVE_MS = 7 * 86_400_000 // a read inbox row older than this is hidden in the pane (it stays in inbox.jsonl)
export const ACTION_CARD_MAX = 400 // a write request longer than this is not approved in the pane (the desk question shows all of it)
export const READ_SHOWN = 5 // read rows drawn per thread until "show all"
export const OVER_PCT = 80 // the desk context bar turns yellow, and Restart desk appears beside it, from here

// ---- a thread's one-word state and its colour (theme keys) ----------------------------------------------------------------
export type StateWord = 'parked' | 'paused' | 'restarting' | 'waiting' | 'waiting for answer' | 'approval' | 'blocked' | 'asking' | 'stuck' | 'stalled' | 'working' | 'done (finishing)' | 'done' | 'idle'
export const stateOf = (t: ThreadRow): { word: StateWord; color: string } => {
  if (t.run === 'parked') return { word: 'parked', color: 'inactive' }
  if (t.pausedUntil) return { word: 'paused', color: 'warning' }
  if (t.restarting) return { word: 'restarting', color: 'warning' } // never a red state that asks the user to act: the mod restarts it
  if (t.live === 'waiting') return { word: 'waiting for answer', color: 'warning' } // it asked a question and did nothing since (threadstate.ts); the engine's `blocked` label is not a prompt
  if (t.needsYou) return { word: 'waiting', color: 'warning' }
  if (t.approval) return { word: 'approval', color: 'warning' }
  if (t.blocked) return { word: 'blocked', color: 'error' }
  if (t.asking) return { word: 'asking', color: 'warning' }
  if (t.live === 'stuck') return { word: 'stuck', color: 'error' }
  if (t.live === 'stalled') return { word: 'stalled', color: 'error' } // alive and working, no tool call or report for threads.stallMinutes (stall.ts)
  if (t.finishing) return { word: 'done (finishing)', color: 'inactive' } // reported done, the session only waits for a background worker's notification
  if (t.working) return { word: 'working', color: 'success' }
  if (t.done || t.finished) return { word: 'done', color: 'inactive' }
  return { word: 'idle', color: 'inactive' }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

// ---- the branch and the commit a thread's reports name, and the review record of that commit --------------------------------
const SHA = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g // (a word of hex letters only is not taken for a commit)
const BRANCH_STRONG = [/\bbranch\b\s*[:=]\s*[`'"]?([^\s`'",;)]+)/i, /\bbranch\s+[`'"]([^`'"\s]+)[`'"]/i]
const BRANCH_WEAK = /\bbranch\s+([\w]+[/-][\w./-]*)/i // (`branch fix/x`, never `branch is ready`)
export const branchIn = (text: string): string | undefined => {
  for (const re of BRANCH_STRONG) {
    const m = re.exec(text)
    if (m?.[1] && /[\w]/.test(m[1])) return m[1].replace(/[.:]+$/, '')
  }
  return BRANCH_WEAK.exec(text)?.[1]?.replace(/[.:]+$/, '')
}
export const shasIn = (text: string): string[] => text.match(SHA) ?? []
const NOT_PUSHED = /\b(?:not\s+(?:yet\s+)?pushed|unpushed|not\s+been\s+pushed|pushed\s*[:=]\s*(?:no|false))\b/i
// does the report say the branch is on the remote? ("not pushed", "unpushed", "pushed: no" say it is not)
export const claimsPushed = (text: string): boolean => !NOT_PUSHED.test(text) && /\bpushed\b/i.test(text)

// reviews/<sha>.json per project, listed once per load
type Reviews = Map<string, string[]>
async function reviewShas(h: Host, home: string, project: string, cache: Reviews): Promise<string[]> {
  const hit = cache.get(project)
  if (hit) return hit
  const names = (await h.fs.list(`${leanDir(home)}/${project}/reviews`).catch(() => [])).map(e => e.name).filter(n => /^[0-9a-f]{7,64}\.json$/.test(n)).map(n => n.slice(0, -5))
  cache.set(project, names)
  return names
}
async function reviewOf(h: Host, home: string, project: string, sha: string, cache: Reviews): Promise<{ verdict: Verdict; branch?: string; full?: string }> {
  if (!slugOk(project)) return { verdict: 'none' }
  const full = (await reviewShas(h, home, project, cache)).find(s => s.startsWith(sha))
  if (!full) return { verdict: 'none' }
  const rec = await readJson<Partial<Review> | null>(h, reviewFile(home, project, full), null)
  const green = await greenReview(h, project, full).catch(() => false)
  return { verdict: green ? 'green' : 'red', branch: typeof rec?.branch === 'string' && rec.branch ? rec.branch : undefined, full }
}

// ---- the inbox: grouped by thread, unread first, old read rows archived ----------------------------------------------------
export const archivedRow = (a: AnswerRow, now: number): boolean => !a.unread && now - (a.rec.ts || 0) > ARCHIVE_MS
export function groupInbox(answers: AnswerRow[], now: number, titles: Map<string, string>): { groups: InboxGroup[]; archived: number } {
  let archived = 0
  const by = new Map<string, InboxGroup>()
  for (const a of answers) {
    if (archivedRow(a, now)) {
      archived++
      continue
    }
    const g = by.get(a.rec.from) ?? { from: a.rec.from, title: titles.get(a.rec.from) ?? '', unread: [], read: [], newest: 0 }
    ;(a.unread ? g.unread : g.read).push(a)
    g.newest = Math.max(g.newest, a.n)
    by.set(a.rec.from, g)
  }
  for (const g of by.values()) {
    g.unread.sort((x, y) => y.n - x.n)
    g.read.sort((x, y) => y.n - x.n)
  }
  // groups with something unread first, then the one with the newest row
  return { groups: [...by.values()].sort((x, y) => Number(y.unread.length > 0) - Number(x.unread.length > 0) || y.newest - x.newest), archived }
}

import { STALE_MS } from './chaser'
import { dismissedKeys, dismissedTs, dkey } from './dismissstore'
import type { DItem } from './dismissstore'
import { prRowOf } from './prcheckstep'
import type { PrRow } from './prcheckstep'
export { STALE_MS }
const ID = /^t\d+$/

const lastLine = (t: string) => t.split('\n').map(s => s.trim()).filter(Boolean).pop() ?? ''

// The pane refreshes every 5 s: `claude agents` and the whole-ledger sum are cached for a while (a pressed button
// drops the cache so its result shows at once).
const BUDGET_TTL = 60_000
let budgetCache: { at: number; spend: Spend | null } | null = null
let viewCache: { at: number; view: View } | null = null
let viewGen = 0 // 1.0.48: bumped by a press (resetViewCache) and by every fresh build; a build writes viewCache, closedMemo and slowMemo only while its generation is the current one
export const resetViewCache = () => {
  resetSnapshotMemo() // (a pressed button: the next view asks for a fresh listing; it never waits for it)
  budgetCache = null
  viewCache = null
  viewGen++ // (a build still running was started before the press: it writes none of the caches, see loadViewCached)
  viewFlight = null
  closedMemo.clear()
  resetRenderMemo()
}
// 1.0.48: a CLOSED thread's thread.json and notes.md, kept between builds for CLOSED_TTL (the newest 40 closed rows cost 80 reads per build); a press drops them (resetViewCache)
const CLOSED_TTL = 20_000 // (a thread reopened by a tool shows as closed for at most this long on a timer refresh)
const closedMemo = new Map<string, { at: number; t: Thread; notes: string }>()
// The view the pane's refresh (every 5 s) and the 15 s toast tick share: built at most every VIEW_TTL, not once per ask. A pressed button drops it (resetViewCache).
export const VIEW_TTL = 8_000
let viewFlight: Promise<View> | null = null
let flightReuse = false
// `fresh`: build it now (a mount, a button press, a resize: the user asked); the pane's 5 s timer refresh and the toast tick take the cached one. Either way the result is kept.
// 1.0.43: a view built by a timer's refresh (not a mount, a press or a resize) never WAITS for the rebuild: the cold build is about 490 engine calls (1.5 s at 3 ms each: the render's budget is 50 ms),
// so a view up to STALE_VIEW_MS old is shown at once and the rebuild runs on in the background (the 5 s refresh shows it); only a mount, a press, a resize or no view at all waits for one.
export const STALE_VIEW_MS = 60_000
export async function loadViewCached(h: Host, fresh = false): Promise<View> {
  const now = Number(await h.clock.now())
  const have = viewCache && now >= viewCache.at ? now - viewCache.at : Infinity
  if (!fresh && have < VIEW_TTL) return viewCache!.view
  const build = (): Promise<View> => {
    if (viewFlight && fresh && flightReuse) viewFlight = null // (a press or a mount does not join a timer build that reuses kept files)
    if (!viewFlight) {
      flightReuse = !fresh
      if (fresh) viewGen++ // (a timer build that is still running is now older than this one: it must not overwrite what this one keeps)
      const gen = viewGen
      const alive = () => gen === viewGen
      const mine: Promise<View> = (viewFlight = loadView(h, { snapshot: true, reuse: !fresh, alive }).then(view => (alive() && (viewCache = { at: now, view }), view)).finally(() => { if (viewFlight === mine) viewFlight = null }))
    }
    return viewFlight
  }
  if (!fresh && have < STALE_VIEW_MS) {
    void build().catch(() => undefined) // (loadView never throws: every failure is a line in `errors`)
    return viewCache!.view
  }
  return build()
}

// today, 7 days and today's usd per thread from the rollup; null when there is no ledger.
async function loadBudget(h: Host, home: string): Promise<Spend | null> {
  const now = await h.clock.now()
  if (budgetCache && now - budgetCache.at < BUDGET_TTL && now >= budgetCache.at) return budgetCache.spend
  const spend = await spendNumbers(h)
  budgetCache = { at: now, spend }
  return spend
}

// The pane's own read marker (never the desk's inbox-read.json): rows below `upTo` plus single acked rows.
type PaneAck = { upTo: number; ns: number[] }
const paneAckFile = (home: string) => `${deskState(home)}/pane-ack.json`
async function paneAck(h: Host, home: string): Promise<PaneAck> {
  const a = await readJson<Partial<PaneAck>>(h, paneAckFile(home), {})
  return { upTo: Number(a.upTo) || 0, ns: Array.isArray(a.ns) ? a.ns.filter(x => Number.isInteger(x)) : [] }
}

let approvalsLogged = '' // the last failure of the approvals count that went to the mod's log (one line per distinct failure)
export const resetApprovalsLog = (): void => {
  approvalsLogged = ''
}
// `snapshot` (the pane's render and the toast tick, through loadViewCached): the usage ledger is read from memory only (ledger.ts snapshot), no process, every file at most once (renderhost.ts)
// `reuse` (only the 5 s timer's refresh): the closed rows and the slow files of a live card kept up to a minute / 30 s are not read again (renderhost.ts SLOW_TTL, CLOSED_TTL)
export async function loadView(h0: Host, o: { snapshot?: boolean; reuse?: boolean; alive?: () => boolean } = {}): Promise<View> {
  const tally: RenderTally = { ops: 0, hits: 0, steps: [] }
  const h = renderHost(h0, tally, o.snapshot === true, o.reuse === true, o.alive)
  const t0 = Date.now()
  const v: View = { window: '', schedules: [], scripts: { candidates: 0, adopted: 0, needsUpdate: 0, waiting: [] }, projects: [], goals: [], answers: [], inbox: [], archived: 0, needs: [], openQuestions: [], unread: 0, total: 0, threads: [], closed: [], budget: 'n/a', spend: null, desk: { context: 0, limit: 0, model: '', effort: '', note: '' }, errors: [], dismissed: [], notices: [], dismissedNotices: [], modelRequests: [] }
  const guard = async (what: string, f: () => Promise<void>) => {
    try {
      await tallied(tally, what, f)
    } catch (e) {
      v.errors.push(`${what}: ${String((e as Error)?.message ?? e).slice(0, 160)}`)
    }
  }
  let home = ''
  await guard('home', async () => {
    home = await homeDir(h)
  })
  if (!home) return v
  await guard('projects', async () => {
    v.projects = (await listProjects(h)).rows
  })
  await guard('schedules', async () => {
    v.schedules = await scheduleRows(h)
  })
  await guard('scripts', async () => {
    v.scripts = { ...(await scriptCounts(h)), waiting: await waitingScripts(h) }
  })
  const now = await h.clock.now().catch(() => Date.now())
  const recs: DeskRec[] = []
  let read = 0
  await guard('answers', async () => {
    recs.push(...(await readJsonl<DeskRec>(h, `${deskState(home)}/inbox.jsonl`)))
    read = (await readJson<{ n: number }>(h, `${deskState(home)}/inbox-read.json`, { n: 0 })).n || 0
    v.total = recs.length
    const pa = await paneAck(h, home)
    const isUnread = (n: number) => n >= pa.upTo && !pa.ns.includes(n)
    v.unread = recs.filter((_, n) => isUnread(n)).length
    const all = recs.map((rec, n) => ({ n, rec, unread: isUnread(n) }))
    v.archived = all.filter(a => archivedRow(a, now)).length // (counted over every record, not only the ones handed on)
    v.answers = all
      .filter(a => !archivedRow(a, now))
      .sort((a, b) => Number(b.unread) - Number(a.unread) || b.n - a.n)
      .slice(0, ANSWERS_MAX)
  })
  await guard('questions', async () => { v.openQuestions = await openQuestions(h) })
  const rows = new Map<string, { run: boolean; working: boolean; needsYou: boolean; limit: boolean; agent: AgentRow }>()
  let agentsOk = true
  await guard('agents', async () => {
    // 1.0.43: the snapshot a detached refresh keeps (agentsnap.ts), never a `claude agents` of the render's own (2 to 4 s in the field, every 30 to 60 s while the pane was open)
    // the render reads the snapshot; the 10 s delivery sweep and the 15 s tick keep it fresh. Only when there is NO usable listing (none yet, older than a minute, failed) the render asks once
    // for a refresh: ONE detached low-priority sh that returns at once (the recovery case; a desk with a snapshot never spawns from here)
    let snap = await agentsSnapshot(h, o.snapshot !== true)
    if (!snap.rows && o.snapshot === true) snap = await agentsSnapshot(h, true)
    if (!snap.rows) {
      agentsOk = false
      throw new Error(snap.state === 'failed' ? `claude agents exited ${snap.exit}` : snap.state === 'none' ? 'the sessions listing is being read (refresh started)' : 'the sessions listing is older than a minute')
    }
    for (const a of snap.rows) rows.set(a.sid, { run: isRunning(a), working: isWorking(a), needsYou: needsYou(a), limit: isLimitRow(a), agent: a })
  })
  const asking = new Set<string>()
  const unreadFrom = new Set(v.answers.filter(a => a.unread).map(a => a.rec.from))
  const owner = new Map<string, string>() // tN -> last record text
  const lastRec = new Map<string, DeskRec>() // tN -> its last record (report or question)
  const recsOf = new Map<string, DeskRec[]>() // tN -> its records, oldest first
  for (const r of recs.slice(read)) if (r.kind === 'ask') asking.add(r.from)
  for (const r of recs) {
    owner.set(r.from, r.text)
    lastRec.set(r.from, r)
    const mine = recsOf.get(r.from)
    if (mine) mine.push(r)
    else recsOf.set(r.from, [r])
  }
  // usage first: a thread card shows the usage tokens the thread's own sessions used in the current window
  let costs: Record<string, ThreadCost> = {}
  await guard('budget', async () => {
    v.spend = await loadBudget(h, home)
    v.budget = v.spend ? spendText(v.spend) : 'n/a'
    v.window = await windowLine(h) // the plan windows (windows.ts), one line under the header
    costs = await threadCostsToday(h, v.spend).catch(() => ({}) as Record<string, ThreadCost>) // the card's badge: the window's usage tokens, "!" over its soft budget
  })
  const reviews: Reviews = new Map()
  await guard('threads', async () => {
    const stuckMinutes = (await threadsConfig(h, home)).stuckMinutes // (once per refresh, not per thread)
    const stallMinutes = (await stallConfig(h, home)).minutes
    const idleAlertMinutes = (await stallConfig(h, home)).idleAlertMinutes
    const ctxLimits = await threadLimits(h)
    // the live threads, the newest closed ones and the closed ones with an unread message (threadidx.ts): never every folder, and never a read of a closed thread the list does not show
    const ents = await viewNames(h, home, unreadFrom)
    for (const e of ents.filter(x => ID.test(x.name)).sort((a, b) => Number(b.name.slice(1)) - Number(a.name.slice(1)))) {
      const kept = closedMemo.get(e.name)
      const fresh = o.reuse === true && kept && now >= kept.at && now - kept.at < CLOSED_TTL ? kept : null
      const t = fresh ? fresh.t : await readJson<Thread | null>(h, `${threadsDir(home)}/${e.name}/thread.json`, null)
      if (!t) continue
      const notes = fresh ? fresh.notes : ((await h.fs.read(`${threadsDir(home)}/${e.name}/notes.md`).catch(() => '')) as string)
      if (t.state === 'closed') {
        if (!fresh && o.snapshot === true && (o.alive?.() ?? true)) {
          if (closedMemo.size > 300) closedMemo.clear()
          closedMemo.set(e.name, { at: now, t, notes: typeof notes === 'string' ? notes : '' })
        }
        // a closed thread is a row of the pane's list (1.0.32): the newest CLOSED_MAX, and always one that still has an unread message (nothing unread is lost)
        if (v.closed.length < CLOSED_MAX || unreadFrom.has(t.id)) v.closed.push({ id: t.id, title: t.title, last: lastLine(typeof notes === 'string' ? notes : '') || owner.get(t.id) || '', activity: Math.max(Number(t.closedAt) || 0, lastRec.get(t.id)?.ts ?? 0, Number(t.lastWake) || 0, Number(t.created) || 0), cost: v.spend?.byThread[t.id] ?? 0, ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}) })
        continue
      }
      const ag = t.sid ? rows.get(t.sid) : undefined
      const running = !!ag?.run
      const lr = lastRec.get(t.id)
      // blocked by the usage limit with a known reset (and the desk's auto-resume not given up): paused, not "needs you", not working
      const paused = t.state === 'open' && ag?.limit ? pausedRec(await readLimit(h, home, t.id), t.sid, now) : null
      // the branch and the commit its latest reports name, and that commit's review record (newest report first)
      let branch: string | undefined
      let sha: string | undefined
      let review: Verdict = 'none'
      let full: string | undefined
      // the NEWEST report that names a commit decides: a newer commit without a review record is "no review", never an older commit's verdict
      for (const r of [...(recsOf.get(t.id) ?? [])].reverse()) {
        if (r.kind !== 'report') continue
        branch ??= branchIn(r.text)
        const named = shasIn(r.text)
        if (!named.length) continue
        for (const c of named) {
          const o = await reviewOf(h, home, t.project, c, reviews)
          if (!o.full) continue
          full = o.full
          sha = o.full.slice(0, 7)
          review = o.verdict
          branch = o.branch ?? branch
          break
        }
        break
      }
      const isDone = !!lr && lr.kind === 'report' && lr.state === 'done'
      // the desk's push is recorded in the thread's history (push.ts), not in the desk inbox: a pushed commit is not "ready to push"
      const pushed = isDone && review === 'green' && !!full && (await readJsonl<{ kind?: string; ok?: boolean; sha?: string }>(h, `${threadsDir(home)}/${t.id}/history.jsonl`).catch(() => [])).some(x => x?.kind === 'push' && x.ok === true && typeof x.sha === 'string' && x.sha.length >= 7 && full!.startsWith(x.sha))
      const used = await agentsText(h, home, t.id).catch(() => '') // "agents 3/4" when config.json agents.cap is set
      // running | idle (N unread queued) | stuck | done | parked: from the session's own state and the queue; an unreadable listing says nothing
      const queued = (await unconsumed(h, home, t.id)).msgs
      const actAt = t.state === 'open' && t.sid ? await lastActivity(h, home, t.id, t.lastWake) : null
      const truth = truthOf({ threadState: t.state, finished: typeof t.finished === 'number' && t.finished > 0, row: t.sid ? ag?.agent : undefined, queued, now, stuckMinutes, stallMinutes: stallFor(stallMinutes, t), activityAt: actAt, waitingSince: (await readWaiting(h, home, t.id))?.since ?? null })
      const stale = agentsOk && !!lr && lr.kind === 'report' && staleWorking(lr.state, truth.word)
      const mine = recsOf.get(t.id) ?? []
      // "idle, no report N min" (1.0.32): the turn ended with no final report (endnudge.ts) or nothing reported since the start (threadstate.ts idleNoReport) and nothing it waits for:
      // a chip on the card and "needs you" in the pane's sort. A synthesised last line (synthline.ts) is display only: it never counts as a report.
      const idleOpen = agentsOk && t.state === 'open' && !!t.sid
      const noRepMs = !idleOpen || idleAlertMinutes <= 0 ? null : (await endDue(h, home, t, { word: truth.word, now, minutes: idleAlertMinutes, recs: mine }))?.ms ?? (await idleNoReportMs(h, home, t, { word: truth.word, lastAt: actAt, now, minutes: idleAlertMinutes, lastRec: lr }))
      const synth = idleOpen ? await readSynth(h, home, t.id, { idle: truth.word === 'idle', lastReportTs: lr?.ts ?? 0 }) : null
      const ended = agentsOk && t.state === 'open' && !!t.sid && t.lastWake > 0 && (truth.word === 'idle' || truth.word === 'done') && typeof t.req0 === 'number' && endedAtOnce({ word: truth.word, req0: t.req0, req: await requestsOf(h, t.id, now), reportsSince: mine.filter(r => r.ts >= t.lastWake).length })
      // an answer to its question (msgstate.ts): the question / blocked report older than it is ANSWERED (not "asking", not blocked), and while the thread has not read it the row says so
      const ans = t.state === 'open' && t.sid ? await answerInfo(h, home, t.id) : { lastAt: 0, last: null, open: null }
      const lastAskTs = Math.max(0, ...mine.filter(r => r.kind === 'ask').map(r => r.ts))
      const liveNote = !agentsOk || t.state !== 'open' || !t.sid ? '' : [answerText(ans.open, now), truth.word === 'idle' && truth.unread ? `${truth.unread} unread queued: wake or restart it` : '', isStuck(truth.word) ? `${truth.text}: ${stuckAdvice(ag?.agent)}` : '', stale ? 'its last [working] report is stale: the session is not running' : '', ended ? ENDED_AT_ONCE : ''].filter(Boolean).join(' · ')
      const apv0 = lr && t.state === 'open' ? await liveApproval(h, t.id, approvalOf(lr), lr.ts, !!ag?.working && !paused).catch(() => approvalOf(lr)) : '' // a blocked report that still waits for the user's yes (approvals.ts)
      // "needs your yes in its own session" only when a prompt is really open there (`claude agents --json`: waitingFor / blocked). A classifier or rule denial has none:
      // the card says so and offers the real options instead of an Open button (denial.ts)
      const noPrompt = agentsOk && !!t.sid && !!ag && sessionAlive(ag.agent) && !ag.needsYou // (a stopped session, after "Open tN" stopped its idle process, says nothing about a prompt)
      const den = lr && lr.kind === 'report' && lr.state === 'blocked' && t.state === 'open' ? await denialCard(h, t.id, { blocked: true, approval: apv0, noPrompt, reportTs: lr.ts, working: !!ag?.working && !paused, text: lr.text }).catch(() => null) : null
      const apv = den ? '' : apv0
      const isBlocked = !!lr && lr.kind === 'report' && lr.state === 'blocked' && !(t.state === 'open' && approvalOf(lr) && !apv && !den) && !(ans.lastAt > lr.ts)
      const dts = isBlocked ? await dismissedTs(h, home, t.id) : 0
      const cv = t.state === 'open' && t.sid ? await ctxOf(h, home, t, ctxLimits).catch(() => null) : null
      // hard-stopped at the context limit and the mod will restart it (its marker is pending: a give-up drops it): "restarting", amber, nothing for the user to do
      // (1.0.30: also a thread that checkpointed itself: its checkpoint record names this session and the restart has not happened yet)
      const restarting = (await isRestarting(h, home, t).catch(() => false)) || (t.state === 'open' && !!t.sid && (await readJson<{ reason?: string; sid?: string } | null>(h, `${threadsDir(home)}/${t.id}/checkpoint.json`, null).catch(() => null))?.sid === t.sid && !isDone)
      v.threads.push({
        ...(restarting ? { restarting: true } : {}),
        ...(cv && cv.tokens !== undefined ? (restarting ? { ctx: `${cv.text} · ${RESTARTING_TEXT}`, ctxLevel: 'warn' as Level } : { ctx: cv.text, ctxLevel: cv.level }) : {}), // (an unknown size says nothing on the card)
        ...(t.keep === true ? { keep: true } : {}),
        ...(t.keepGoing === true ? { keepGoing: true } : {}),
        ...((await ruleCount(h, home, t.id)) ? { rules: await ruleCount(h, home, t.id) } : {}), // "N rules": the thread's standing rules (threadrules.ts), text only
        ...(agentsOk && t.sid ? { live: truth.word } : {}), // (no listing, or no session yet: nothing is claimed)
        unread: truth.unread,
        ...(liveNote ? { liveNote } : {}),
        ...(used ? { agents: used } : {}),
        lastReport: synth ? synthDisplay(synth) : flat(lr?.text ?? '') || flat(lastLine(typeof notes === 'string' ? notes : '')),
        ...(synth ? { synth: true } : {}),
        ...(noRepMs !== null ? { noReport: noReportChip(noRepMs) } : {}),
        ...(branch ? { branch } : {}),
        ...(sha ? { sha } : {}),
        ...(await prRowOf(h, t.id, t.pr).then(p => (p ? { pr: p } : {}), () => ({}))), // 1.0.48: the PR link and the last "Check PR" snapshot (one file read for a thread that has a PR)
        review,
        cost: v.spend?.byThread[t.id] ?? 0,
        ...(costs[t.id] ? { costBadge: costBadge(costs[t.id]!), costLine: costLine(costs[t.id]!), costOver: costs[t.id]!.over } : {}),
        ready: t.state === 'open' && isDone && review === 'green' && !pushed && !claimsPushed(lr?.text ?? ''),
        recTs: lr?.ts ?? 0,
        activity: Math.max(lr?.ts ?? 0, actAt ?? 0, Number(t.lastWake) || 0, Number(t.created) || 0, ...queued.map(m => Number(m.ts) || 0)),
        id: t.id,
        title: t.title,
        model: t.model,
        effort: t.effort,
        state: t.state,
        run: t.state === 'parked' ? 'parked' : running ? 'running' : 'idle',
        last: lastLine(typeof notes === 'string' ? notes : '') || owner.get(t.id) || '',
        resumable: t.state === 'open' && !running && agentsOk,
        ...(isDone && agentsOk && truth.word === 'running' && ag?.agent.status === 'idle' ? { finishing: true } : {}), // the last report is done and the session's status is idle: it only finishes (a pending background worker)
        working: (!!ag?.working && !paused) || !agentsOk, // an unreadable listing is never "not working": nothing is closed on a guess
        done: isDone,
        asking: !(lastAskTs > 0 && ans.lastAt > lastAskTs) && (asking.has(t.id) || lr?.kind === 'ask'),
        ...(isBlocked ? (dts >= lr!.ts ? { blocked: false, blockedDismissed: true } : { blocked: true }) : { blocked: false }), // not once its approval ended: it carried on; not once the user dismissed THIS report (a newer blocked one shows again)
        needsYou: !!ag?.needsYou && !paused,
        ...(ag?.needsYou && !paused ? { waitId: `${t.sid}:${ag.agent.waitingFor || ag.agent.state}` } : {}),
        ...(ag?.needsYou && !paused ? await permWaitField(h, home, t.id) : {}), // the command it asks about (permwait.ts), read for a waiting thread only
        ...(isStuck(truth.word) && agentsOk && t.state === 'open' && t.sid ? { stallId: String(t.lastWake) } : {}),
        ...(apv ? { approval: apv } : {}),
        ...(den ? { denial: den.category } : {}),
        ...(paused ? { pausedUntil: paused.resetAt } : {}),
        ...(typeof t.finished === 'number' && t.finished > 0 ? { finished: true } : {}), // reported done and was stopped: the next message starts a new session
      })
    }
  })
  await guard('goals', async () => {
    const goals = await readJson<Record<string, GoalEntry>>(h, `${leanDir(home)}/goals.json`, {})
    const live = new Set(v.threads.filter(t => t.run === 'running').map(t => t.id))
    for (const [id, g] of Object.entries(goals)) {
      if (!g || typeof g.text !== 'string') continue
      const tone: GoalTone = asking.has(id) ? 'waiting' : live.has(id) ? 'working' : now - (g.ts || 0) > STALE_MS ? 'stuck' : 'quiet'
      const row = v.threads.find(t => t.id === id)
      const state = goalState(g, !!row?.finished)
      if (row) Object.assign(row, { goalState: state, goalText: g.text, goalLine: goalLine(g, !!row.finished) })
      v.goals.push({ id, text: g.text, ts: g.ts || 0, tone, state, ...(g.doneWhen ? { doneWhen: g.doneWhen } : {}), ...(g.derived ? { derived: true } : {}) })
    }
    v.goals.sort((a, b) => b.ts - a.ts)
  })
  // the desk runs a model other than its pin and the mod could not change it: one top row says what to pick (not also a red notice line)
  let deskModelNote = ''
  let deskRuns = ''
  await guard('desk model', async () => {
    const m = await readDeskModel(h)
    if (m) {
      v.deskModel = deskModelText(m)
      deskModelNote = v.deskModel
      deskRuns = m.running
      if (isExpensiveModel(m.running)) v.deskModelRed = v.deskModel // an expensive desk the mod could not switch: a red row in "Needs you", not a header line
    }
    const st = await deskModelStatus(h)
    if (st) v.deskModelStatus = st.text
    if (!m) {
      const sw = await readDeskSwitch(h)
      if (sw?.user) deskRuns = sw.user // chosen by hand: the chip says what it runs, not the pin
    }
  })
  // requests for an expensive model (a thread's own `lean_thread` call, the guard's refusal, a review): Approve / Deny in "Needs you"
  await guard('model requests', async () => {
    const open = new Set(v.threads.map(t => t.id))
    v.modelRequests = (await listRequests(h)).filter(r => r.thread === 'desk' || open.has(r.thread))
  })
  // thread requests for a typed remote write (reply to a PR thread, work item update ...): pending or approved and not yet sent
  await guard('action requests', async () => {
    const open = new Set(v.threads.map(t => t.id))
    v.actionRequests = (await listActions(h)).filter(r => open.has(r.thread))
    // the badge on the thread's row: a pending request does not block the thread (it stays `working`)
    for (const t of v.threads) {
      const p = v.actionRequests.find(r => r.thread === t.id && r.state === 'pending')
      if (p) t.pending = pendingText(p, v.actionRequests.filter(r => r.thread === t.id && r.state === 'pending').length)
    }
  })
  // the user's standing approvals: the lines "sent under your standing approval: ..." and their Revoke buttons
  await guard('standing approvals', async () => {
    const s = await standingView(h)
    v.standing = { ...s, grants: s.grants.filter(g => v.threads.some(t => t.id === g.thread)) }
  })
  // covered replies waiting in their hold window (sendhold.ts): the exact text, the countdown, Send now / Cancel
  await guard('held sends', async () => {
    v.holds = (await holdsView(h)).filter(x => v.threads.some(t => t.id === x.thread))
  })
  // the user's written approvals (deskwrites.ts): the instruction a grant rests on, the writes sent under it, each with a Revoke button
  await guard('written approvals', async () => {
    const w = await writesView(h)
    v.writes = { ...w, grants: w.grants.filter(g => v.threads.some(t => t.id === g.thread)) }
  })
  // the threads the user let edit their worktree themselves (selfedit.ts): a line each with a Revoke button
  await guard('self-edit grants', async () => {
    const s = await selfEditView(h)
    v.selfEdit = { grants: s.grants.filter(g => v.threads.some(t => t.id === g.thread)) }
  })
  // the user's standing delivery rules (deliverrule.ts): a memory item each, with a Revoke button (the memory retire path)
  await guard('standing delivery rules', async () => {
    v.deliverRules = (await deliverRules(h, home)).map(r => ({ id: r.id, line: ruleLine(r) }))
  })
  // the count behind the Health card's "Revoke all approvals (N)" and a thread card's "revoke this thread's approvals" (revokeall.ts; this view is cached: the list is read once per refresh)
  // 1.0.47: the notices are read ONCE (the own-PR lines among them are entries of the list: a line is an approval the press takes back); when the step fails, the error is written ONCE to the
  // mod's log (name and message) and v.approvals stays unset: the pane then counts the rows it shows, so the button never goes silently
  const noticeFiles = await readNoticeRows(h)
  await guard('approvals count', async () => {
    try {
      v.approvals = countOf(await approvalEntries(h, { notices: noticeFiles }))
      approvalsLogged = ''
    } catch (e) {
      const msg = `${String((e as Error)?.name ?? 'Error')}: ${String((e as Error)?.message ?? e).slice(0, 160)}`
      if (msg !== approvalsLogged) {
        approvalsLogged = msg
        await recordMod(h, { kind: 'error', sid: '', event: 'view', what: 'view approvals count', message: msg, version: '' }).catch(() => undefined)
      }
      throw e
    }
  })
  // the header chip (the pinned model and effort, or what it really runs when that is another) and the context bar
  // (the model lookup is guarded on its own: the size, the limit and the "cannot compact" note, with its Restart desk button, never depend on it)
  let pin: { model: string; effort: string } = { model: '', effort: '' }
  await guard('desk model pin', async () => {
    pin = await deskChoice(h, home)
  })
  await guard('desk', async () => {
    const ctx = contextSize()
    const limit = await deskTokens(h)
    const restarting = limit > 0 && ctx >= Math.floor((limit * 95) / 100) && (await deskAutoOn(h)) && (await autoGuard(h)) === null // (only with desk.autoRestart true: by default the desk goes on above its limit until Restart desk is pressed)
    v.desk = { context: ctx, limit, model: deskRuns || pin.model, effort: deskRuns ? '' : pin.effort, note: deskNote(), ...(restarting ? { restarting } : {}) }
  })
  // what the mod set is information, not an error: a dim line at the top, not a red one (and not counted in a thread's status line)
  const setNote = await peekNotice(h, NOTICE_SET)
  if (setNote) v.deskModelSet = setNote
  const day = dayOf(now)
  const allNotices: NoticeRow[] = noticeFiles.filter(n => n.text !== deskModelNote && n.text !== setNote).map(n => ({ key: n.key, text: n.text, dk: noticeDk(n.key, n.text, day), ...(BUDGET_KEY.test(n.key) ? { budget: true } : {}), ...(WARN_KEY.test(n.key) ? { warn: true } : {}), ...noticeInfo(n.key) }))
  // the inbox by thread, read rows older than a week hidden (they stay in inbox.jsonl)
  v.inbox = groupInbox(v.answers, now, new Map([...v.closed, ...v.threads].map(t => [t.id, t.title] as const))).groups
  // the user's Dismiss (dismissstore.ts): the card goes from `needs` (and from every count) until a newer item of its kind has another id
  const all = needsOf(v)
  const gone = await dismissedKeys(h, home, ['desk', ...v.threads.map(t => t.id), ...all.map(n => n.dk?.thread ?? ''), ...allNotices.map(n => n.dk.thread)].filter(Boolean)).catch(() => new Set<string>())
  v.needs = all.filter(n => !(n.dk && gone.has(dkey(n.dk))))
  v.dismissed = all.filter(n => n.dk && gone.has(dkey(n.dk)))
  v.notices = allNotices.filter(n => !gone.has(dkey(n.dk)))
  v.dismissedNotices = allNotices.filter(n => gone.has(dkey(n.dk)))
  noteRender(tallyLabel('render view', tally, Date.now() - t0), t0, Date.now()) // (the slow log names the whole build: "render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s)")
  return v
}

// a notice's dismiss identity: a restart that gave up belongs to its thread; a budget alert is also bound to the day (the next day's is a new one);
// the text is the rest (a new threshold or a changed finding has other text, so it shows again)
const BUDGET_KEY = /^budget/
const WARN_KEY = /^(rules-cap|old-desk|desk-autorestart-guard)$/
// 1.0.32: "t5 owns PR 4321 ..." (ownpr.ts) and "t5 linked its PR to work item ..." (workitemflow.ts) tell the user about a standing grant or an action that
// went out: INFORMATION, never an error. The file name is the notice key with ':' turned into '_' (notices.ts), so the thread is the second part.
const INFO_KEY = /^(ownpr|wipr)[_:](t\d+)[_:]/
export const noticeInfo = (key: string): { info: true; thread: string } | Record<string, never> => {
  const m = INFO_KEY.exec(key)
  return m ? { info: true, thread: m[2]! } : {}
}
const noticeDk = (key: string, text: string, day: string): DItem => {
  const m = /^restart-(t\d+)$/.exec(key)
  if (m) return { thread: m[1]!, kind: 'restart', id: text }
  return { thread: 'desk', kind: key === 'old-desk' ? 'olddesk' : 'notice', id: `${key}${BUDGET_KEY.test(key) ? `@${day}` : ''}:${text}` }
}

// what waits for the user, in the order the pane draws it: approvals, questions, ready reports, blocked threads, scripts, the desk's size
export function needsOf(v: Pick<View, 'threads' | 'openQuestions' | 'scripts' | 'desk'> & Partial<Pick<View, 'modelRequests' | 'deskModelRed' | 'actionRequests'>>): NeedRow[] {
  const out: NeedRow[] = []
  const title = (id: string) => v.threads.find(t => t.id === id)?.title ?? ''
  // the desk itself runs an expensive model that the mod could not switch away from: first, red
  if (v.deskModelRed) out.push({ key: `deskmodel:${v.deskModelRed.slice(0, 80)}`, kind: 'deskmodel', text: v.deskModelRed, notify: true, dk: { thread: 'desk', kind: 'deskmodel', id: v.deskModelRed.slice(0, 80) } })
  // a request for an expensive model: the user's Approve is the only way it runs (expensive.ts); a denied one stays until dismissed
  for (const r of v.modelRequests ?? []) {
    const what = `${r.model}${r.effort ? `/${r.effort}` : ''}`
    const who = r.thread === 'desk' ? 'the desk' : r.thread
    const text =
      r.state === 'denied'
        ? `${who}: ${what} was denied (${flat(r.reason).slice(0, 120)}); nothing runs on ${r.family}. Start it on sonnet instead?`
        : r.origin === 'tool'
          ? `${who} asks to run on ${what} (${r.family} is not sonnet or haiku, so it needs your approval): ${flat(r.reason).slice(0, 200)}`
          : `${who} was refused ${r.family} and reported blocked: ${flat(r.reason).slice(0, 200)}. Approve it to let ${who} go on, or deny it.`
    out.push({ key: `model:${r.id}:${r.state}`, kind: 'model', ...(r.thread !== 'desk' ? { thread: r.thread } : {}), text, notify: r.state === 'pending', request: r, dk: { thread: r.thread, kind: 'model', id: `${r.id}:${r.state}` } })
  }
  // a thread's request for a remote write: the exact text is on the card; the thread's own "blocked" row is not shown on top of it
  const asking = new Set((v.actionRequests ?? []).map(r => r.thread))
  for (const r of v.actionRequests ?? []) {
    const text = r.state === 'approved' ? `${r.thread}: you approved "${r.headline}" (request ${r.id}); the desk has not sent it yet` : r.items?.length ? `${r.thread} wants to ${r.headline}` : `${r.thread} wants to ${r.headline}: ${r.text.length > ACTION_CARD_MAX ? `${r.text.slice(0, ACTION_CARD_MAX - 1)}…` : r.text}` // a review batch: the pane draws its numbered one-liners; a text too long for the card: the pane says where it is approved
    out.push({ key: `action:${r.id}:${r.state}`, kind: 'action', thread: r.thread, text: [r.fallback ? `${text}\n${r.fallback}` : text /* this kind failed twice: a command for your own shell (actionfallback.ts) */, ...(r.state === 'pending' && r.notes?.length ? [`Azure DevOps text check (adotext.ts): ${r.notes.join('; ')}`] : [])].join('\n'), notify: r.state === 'pending', action: r, dk: { thread: r.thread, kind: 'action', id: `${r.id}:${r.state}` } })
  }
  // a thread that reported done with its goal partly / not reached / unverified is not settled: it stays open and is named here with the goal text
  for (const t of v.threads) if (t.goalState && NEEDS_LOOK(t.goalState)) out.push({ key: `goal:${t.id}:${t.goalState}:${t.recTs}`, kind: 'goal', thread: t.id, text: `${t.id} reported done, ${t.goalLine ?? `goal ${t.goalState}`}: ${flat(t.goalText ?? '').slice(0, 160)}. Send it on, or close it`, notify: false, dk: { thread: t.id, kind: 'goal', id: `${t.goalState}:${t.recTs}` } })
  for (const t of v.threads) if (t.approval) out.push({ key: `approval:${t.id}:${t.recTs}`, kind: 'approval', thread: t.id, text: `${t.id} needs your yes in its own session: ${t.approval}`, notify: true, dk: { thread: t.id, kind: 'approval', id: String(t.recTs) } })
  // a classifier / rule denial: NO permission prompt exists, so no Open button: the real options (the pane draws the buttons)
  for (const t of v.threads) if (t.denial !== undefined && !t.approval && !asking.has(t.id)) out.push({ key: `denial:${t.id}:${t.recTs}`, kind: 'denial', thread: t.id, text: `${noPromptText(t.id, t.denial)} ${t.lastReport ? `It said: ${t.lastReport.slice(0, 120)}` : ''}`.trim(), notify: true, dk: { thread: t.id, kind: 'blocked', id: String(t.recTs) } })
  for (const q of v.openQuestions) out.push({ key: `ask:${q.q}`, kind: 'question', thread: q.from, text: `${q.from ?? 'desk'} asks: ${flat(q.question ?? '')}`, notify: true, dk: { thread: q.from ?? 'desk', kind: 'question', id: String(q.q) } })
  for (const t of v.threads) if (t.ready) out.push({ key: `push:${t.id}:${t.sha}`, kind: 'push', thread: t.id, text: `${t.id} ${title(t.id) ? `${flat(title(t.id)).slice(0, 60)} ` : ''}is ready to push (${t.sha}${t.branch ? ` on ${t.branch}` : ''}, review green): ask the desk to push`, notify: true, dk: { thread: t.id, kind: 'ready', id: String(t.recTs) } })
  for (const t of v.threads) {
    if (t.approval || t.denial !== undefined || asking.has(t.id) || t.run === 'parked' || t.pausedUntil || t.restarting) continue // (a thread that restarts itself is a quiet "restarting" chip, not a card)
    if (t.needsYou && t.live !== 'waiting') out.push({ key: `waiting:${t.id}`, kind: 'blocked', thread: t.id, text: t.permWait ?? `${t.id} waits on a prompt in its own session`, notify: true, dk: { thread: t.id, kind: 'prompt', id: t.waitId ?? '0' } })
    else if (t.blocked || t.blockedDismissed) out.push({ key: `blocked:${t.id}:${t.recTs}`, kind: 'blocked', thread: t.id, text: `${t.id} is blocked: ${t.lastReport.slice(0, 160)}`, notify: true, dk: { thread: t.id, kind: 'blocked', id: String(t.recTs) } })
    else if (t.stallId !== undefined) out.push({ key: `stalled:${t.id}:${t.stallId}`, kind: 'stalled', thread: t.id, text: `${t.id} is ${t.live}: ${t.liveNote || 'no progress'}`, notify: false, dk: { thread: t.id, kind: 'stalled', id: t.stallId } })
  }
  for (const w of v.scripts.waiting.slice(0, 8)) out.push({ key: `script:${w.name}:${w.update ?? ''}`, kind: 'script', text: `${w.name}${w.update ? ` ${w.update}` : ''} (${w.project}) waits for you: ${flat(w.why).slice(0, 80)}`, notify: false, script: w, dk: { thread: 'desk', kind: 'script', id: `${w.name}:${w.update ?? ''}:${w.sha.slice(0, 12)}` } })
  // (the desk's context is NOT a card any more, 1.0.30: the header has its one row, with the one instruction)
  return out
}

// the card text of a thread that waits on a prompt: the command the thread's own mod recorded (permwait.ts), {} when none was recorded
async function permWaitField(h: Host, home: string, id: string): Promise<{ permWait?: string }> {
  const w = await readPermission(h, home, id).catch(() => null)
  return w ? { permWait: permissionText(id, w) } : {}
}

// Pane ack: one row (its index) or all; moves only the pane's marker, so the desk's delivery is unaffected.
export async function ackRows(h: Host, which: number | 'all'): Promise<void> {
  const home = await homeDir(h)
  const total = (await readJsonl(h, `${deskState(home)}/inbox.jsonl`)).length
  const a = await paneAck(h, home)
  if (which === 'all') await writeJson(h, paneAckFile(home), { upTo: total, ns: [] } satisfies PaneAck)
  else if (Number.isInteger(which) && which >= 0 && which < total && !a.ns.includes(which)) await writeJson(h, paneAckFile(home), { upTo: a.upTo, ns: [...a.ns, which] } satisfies PaneAck)
}

// A thread's status line: its id, the window's usage tokens, lines in its inbox it has not seen.
export async function threadStatus(h: Host, id: string): Promise<string> {
  const home = await homeDir(h)
  const n = (await unconsumed(h, home, id)).msgs.length
  const sp = await loadBudget(h, home)
  const b = sp ? deskText(sp) : 'usage n/a'
  const setNote = await peekNotice(h, NOTICE_SET)
  const notes = (await readNotices(h)).filter(n => n !== setNote).length
  return `${id} · ${b} · ${n} unread${notes ? ` · ⚠ ${notes} notice${notes > 1 ? 's' : ''} (see the desk pane)` : ''}`
}
