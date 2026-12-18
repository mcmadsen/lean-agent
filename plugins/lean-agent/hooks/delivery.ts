// Delivery desk <-> threads (design 2.3). Pure helpers over a Host; register.tsx wires them to the engine.
// Desk -> thread: threads/tN/inbox.jsonl (a line's id is its 1-based position). The thread reads lines past
// max(thread.json.delivered, consumed.json.n) and marks them consumed, so each line is delivered once.
// Thread -> desk: desk/inbox.jsonl (reports, questions), read marker desk/inbox-read.json.
import { appendJsonl, atomicWrite, deskDir, homeDir, leanDir, readJson, readJsonl, realPath, threadsDir, writeJson } from './state'
import { liveNames } from './threadidx'
import type { Host } from './state'
import type { Inbox, Thread } from './threads'
import { MAX_EXPLORERS, checkRules, checkStale, recordRule, rulesStats, slugOk, verifyRules } from './rules'
import { syncWithScripts } from './rulelines'
import { readConfig } from './budget'
import { rememberTool } from './memorytool'
import { markWaiting, readWaiting } from './threadstate'
import { answerInfo, clearUnverified, markMsgRead } from './msgstate'
import { PROSE_REPLY, proseRequest } from './proserequest'
import { REVIEW_EXTRA_PROPS, reviewTool } from './reviewtool'
import { lessonLines } from './reviewlessons'
import { dupSummary, prPlanTool, retireUpstreamed } from './rulespr'
import { fillProfile, profileText } from './profile'
import { readRegistry, registerOwn, staleEntriesCapped } from './worktreereg'
import { ANALYSE_CAP, GIT_MS, deadlineAt } from './heavy'
import { pruneAuthorize, pruneDryRun, pruneWorktreesFix } from './worktreeprune'
import { askJob, busyText } from './bgjob'
import { notePending } from './approvals'
import { approvalGuidance } from './gitlocal'
import { blockedTruth } from './denial'
import { COMMENT_KINDS, THREAD_KINDS, VOTE_KINDS, addActionRequest, rows as actionRows, runStanding } from './deskactions'
import { clearUnposted, followup, unpostedOf } from './reviewfollow'
import { markerOf, reviewedBy } from './reviewkind'
import { readReview } from './reviews'
import { runGranted } from './deskwrites'
import { runOwnPr } from './ownpr'
import { logRefusal } from './feedback'
import { missingOutputs, notDoneText } from './donecheck'
import { noteReport } from './repeatreport'
import { digestable, digestText, partLines, partsOf, pointerText, prepareDigest, reportChars, sentenceCut } from './reportdigest'
import type { Digest } from './reportdigest'
import { noteGoalReport, ownGoal } from './goalstate'
import type { GoalEntry } from './goalstate'

const tdir = (home: string, id: string) => `${threadsDir(home)}/${id}`
export const deskState = (home: string) => `${leanDir(home)}/desk`

// read-then-mark runs one at a time per key (the mod is one process), so overlapping calls never hand over the same lines
const tails = new Map<string, Promise<unknown>>()
function serial<T>(key: string, f: () => Promise<T>): Promise<T> {
  const run = (tails.get(key) ?? Promise.resolve()).then(f, f)
  tails.set(key, run.catch(() => undefined))
  return run
}

// every writer of goals.json (lean_goal, the desk's goal-set/-clear, the chaser) reads and writes under this one lock
export const goalsLocked = <T>(f: () => Promise<T>): Promise<T> => serial('goals', f)

export type Consumed = { n: number }
export const WAKE_MARK = /<!--\s*lean:n=(\d+)\s*-->/

export const wakeMark = (n: number) => `<!-- lean:n=${n} -->`

async function consumedN(h: Host, home: string, id: string): Promise<number> {
  const c = await readJson<Consumed>(h, `${tdir(home, id)}/consumed.json`, { n: 0 })
  return Number.isFinite(c.n) ? c.n : 0
}

export async function markConsumed(h: Host, home: string, id: string, n: number): Promise<void> {
  const was = await consumedN(h, home, id)
  if (n > was) {
    await writeJson(h, `${tdir(home, id)}/consumed.json`, { n } satisfies Consumed)
    await markMsgRead(h, home, id, was, n) // msgstate.ts: the messages became "consumed" at this time
    await writeJson(h, `${tdir(home, id)}/delivered-at.json`, { at: await h.clock.now() }).catch(() => undefined) // when the desk last delivered anything (sendhold.ts)
  }
}

// Lines the session has not seen yet, with the count to mark once they are handed over.
export async function unconsumed(h: Host, home: string, id: string): Promise<{ msgs: Inbox[]; upTo: number }> {
  const t = await readJson<Thread | null>(h, `${tdir(home, id)}/thread.json`, null)
  const all = await readJsonl<Inbox>(h, `${tdir(home, id)}/inbox.jsonl`)
  const from = Math.max(t?.delivered ?? 0, await consumedN(h, home, id))
  return { msgs: all.slice(from), upTo: all.length }
}

const render = (msgs: Inbox[]) => msgs.map(m => `[lean-agent] message from ${m.from || 'the desk'}: ${m.text}`).join('\n')

// Thread side, after a tool call: the batch as extra context, marked consumed first (once only).
// `defer` (1.0.35): the 1.0.33 rule for every route, not only a wake prompt: a message is consumed once the model ANSWERED a request that carried it. The lines are handed
// out now (once: `handed` remembers how far in this process) and `defer(upTo)` tells the caller which position the next answered request makes consumed (register.tsx wakeAt);
// without `defer` they are marked at once (the old path, the specs).
const handed = new Map<string, number>()
export const resetHanded = (): void => handed.clear()
export async function takeBatch(h: Host, id: string, o: { defer?: (upTo: number) => void } = {}): Promise<string | null> {
  return serial(`batch:${id}`, async () => {
    const home = await homeDir(h)
    const un = await unconsumed(h, home, id)
    let { msgs } = un
    const { upTo } = un
    if (o.defer) msgs = msgs.slice(Math.max(0, (handed.get(id) ?? 0) - (upTo - msgs.length))) // (what an earlier call of this process already handed out)
    if (!msgs.length) return null
    if (o.defer) {
      handed.set(id, upTo)
      o.defer(upTo)
    } else await markConsumed(h, home, id, upTo)
    return render(msgs)
  })
}

// The inbox position a wake / direct-send prompt names (its lines are in the prompt), or null. 1.0.33 (field: "consumed, read 0 s after sending" on threads whose turn then ended at once): the
// thread's mod no longer marks them consumed when the prompt ARRIVES (the model may never see it: an error ended the turn), but when the model has answered the prompt's turn
// (register.tsx turn.step with usage, or a tool call that takes a batch); until then they stay "delivered".
export const wakeUpTo = (prompt: unknown): number | null => {
  const m = typeof prompt === 'string' ? WAKE_MARK.exec(prompt) : null
  return m ? Number(m[1]) : null
}
// Thread side, a prompt: a wake prompt names its inbox position; those lines are already in the prompt. (Kept for the specs and the old path; the mod uses wakeUpTo + markConsumed.)
export async function consumeWake(h: Host, id: string, prompt: string): Promise<boolean> {
  const m = WAKE_MARK.exec(prompt)
  if (!m) return false
  await markConsumed(h, await homeDir(h), id, Number(m[1]))
  return true
}

// ---- thread -> desk
// approval: a blocked thread's exact command or action that Claude Code's permission check denied. 1.0.52: the user is never sent to a terminal or into the thread: the desk
// asks ONE question itself (gitlocal.ts approvalGuidance: a covered command goes through the typed action, any other is "not supported as a desk action" with the alternatives)
// action: a request for the desk to send one of the typed remote writes (deskactions.ts) once the user said yes at the desk
export type DeskAction = { id: string; kind: string; headline: string }
export type DeskRec = { ts: number; from: string; kind: 'report' | 'ask'; text: string; state?: string; options?: string[]; superseded?: boolean; approval?: string; action?: DeskAction; report?: string /* a question the mod made from the prose of this report (proserequest.ts) */; prose?: boolean; requeued?: string /* a mod row that puts an open item back to the desk (waitrestart.ts) */; answered?: { at: number; id: string } /* set when the row is read (never stored): the desk already sent the thread an answer after it (msgstate.ts) */ }
export const APPROVAL_MAX = 300
export const approvalOf = (r: DeskRec): string => (r.kind === 'report' && r.state === 'blocked' && typeof r.approval === 'string' ? r.approval.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, APPROVAL_MAX) : '')
export const approvalHint = (r: DeskRec): string => (approvalOf(r) ? approvalGuidance(r.from, approvalOf(r)) : '')
// what the desk is told about a thread's `action` request: ask the HUMAN with the question from action-list, then approve-action
export const actionHint = (r: { kind: 'report' | 'ask'; state?: string; from: string; action?: DeskAction }): string =>
  r.kind === 'report' && r.action && /^a\d+-\d+$/.test(r.action.id) ? ` [${r.from} asks the desk to send: ${r.action.headline.replace(/\s+/g, ' ').slice(0, 160)} (request ${r.action.id}). Run lean_thread action-list, ask the USER with AskUserQuestion using the question it prints (it names the exact text), and only after their Approve call lean_thread approve-action ${r.action.id}. Never approve it yourself]` : ''
export type Tool = { name: string; description: string; inputSchema: unknown }

// what a done report should carry so a fresh session can take over: the fields a text does not mention (a heuristic on words)
const HANDOVER_FIELDS: [string, RegExp][] = [
  ['the branch', /\bbranch\b/i],
  ['the worktree path', /worktree|\/worktrees\//i],
  ['the last commit', /\bcommit|\b[0-9a-f]{7,40}\b/i],
  ['pushed or not', /\bpush(ed)?\b/i],
  ['the open items', /\bopen (items?|questions?)\b|\bnothing (is )?(left|open)\b|\bremaining\b|\bleft to do\b/i],
  ['the next step', /\bnext\b/i],
]
export const handoverGaps = (text: string): string[] => HANDOVER_FIELDS.filter(([, re]) => !re.test(text)).map(([w]) => w)

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required })
// Tools a thread uses in one kind of run only (a learn, a rules PR, a comparison, a worktree): their schemas stay behind ToolSearch, so they add
// nothing to the request of every other thread (1.0.26). The skills that use them say to load them first.
export const DEFERRED_THREAD_TOOLS = new Set(['lean_profile', 'lean_rules', 'lean_compare', 'lean_worktree'])
export const THREAD_TOOLS: Tool[] = [
  {
    name: 'lean_review',
    description: 'The strict review\'s script side: prepare (brief, reviewer; replaces the earlier prepare), status (is sha green?), reset-prepare (drops stale areas), merge (two runs), record (the verdict the push gate reads; green is refused with the reason), decline, lessons / learn / lessons-list|rm|undo|verify|check|repair, prs (comments of recent PRs).',
    inputSchema: obj({
      action: { type: 'string', enum: ['prepare', 'status', 'reset-prepare', 'merge', 'record', 'decline', 'lessons', 'learn', 'lessons-list', 'lessons-rm', 'lessons-undo', 'lessons-verify', 'lessons-check', 'lessons-repair', 'prs'] },
      project: { type: 'string' },
      sha: { type: 'string', description: 'record: the full HEAD sha reviewed' },
      base: { type: 'string', description: 'prepare, record, lessons: base branch or sha' },
      head: { type: 'string', description: 'prepare, lessons: default HEAD' },
      branch: { type: 'string', description: 'the branch under review' },
      since: { type: 'string', description: 'prepare, record: the last reviewed sha' },
      green: { type: 'boolean', description: 'record: ask for a green record (checked)' },
      review: { type: 'object', description: 'record: the reviewer\'s JSON block as written' },
      second: { type: 'array', items: { type: 'object', properties: { symbol: { type: 'string' }, candidate: { type: 'string' } } }, description: 'record: second-opinion candidates' },
      reviews: { type: 'array', items: { type: 'object' }, description: 'record, merge: the two runs\' JSON blocks' },
      model: { type: 'string', description: 'prepare, record: reviewer model' },
      passes: { type: 'number' },
      ...REVIEW_EXTRA_PROPS,
      findings: { type: 'array', items: { type: 'string' }, description: 'record without review: open findings (never green)' },
      all: { type: 'boolean', description: 'decline: every branch' },
      kind: { type: 'string', description: 'decline: finding category' },
      symbol: { type: 'string', description: 'decline: the symbol' },
      path: { type: 'string', description: 'decline: the file (with text)' },
      text: { type: 'string', description: 'decline: the finding\'s wording (with path)' },
      why: { type: 'string', description: 'decline: the user\'s reason' },
      repo: { type: 'string', description: 'lessons*, learn: absolute path of the checkout' },
      paths: { type: 'array', items: { type: 'string' }, description: 'lessons: changed paths' },
      goal: { type: 'string', description: 'lessons: the change\'s goal' },
      budget: { type: 'number', description: 'lessons: tokens' },
      checklist: { type: 'array', items: {}, description: 'learn: lines (a string, or {text, area|file|paths|broad})' },
      helpers: { type: 'array', items: { type: 'object' }, description: 'learn: {name, where, what}' },
      replace: { type: 'array', items: { type: 'object' }, description: 'learn: corrections {old, new}' },
      source: { type: 'string', description: 'learn: where the lines come from' },
      which: { type: 'string', description: 'lessons-rm: number or piece of the text' },
      apply: { type: 'boolean', description: 'lessons-verify: remove the flagged lines' },
      pr: { type: 'number', description: 'prs: one PR number' },
      last: { type: 'number', description: 'prs: how many completed PRs (default 10, max 30)' },
    }, ['project']),
  },
  { name: 'lean_report', description: 'Report progress or the result to the desk. state: working | blocked | done | waiting (only when restarted while the desk holds your open question). Never report a checkpoint or your context size: the mod does it. A request that needs the user\'s answer or approval goes out as lean_ask or lean_report with `action`, never as plain prose in a working report. A done report is the handover for whoever continues (branch, worktree, last commit, pushed or not, open items, next step) and ends this session.', inputSchema: obj({ text: { type: 'string' }, state: { type: 'string', enum: ['working', 'blocked', 'done', 'waiting'] }, superseded: { type: 'boolean', description: 'true: a later message from the user supersedes the brief (say which in text)' }, important: { type: 'boolean', description: 'true: a working report the desk should see at once' }, approval: { type: 'string', description: 'blocked only: the exact command a permission prompt denied' }, action: { type: 'object', description: 'blocked only: a write the DESK runs after the user said yes (kinds, params: your guide); the result comes as a message', properties: { kind: { type: 'string', enum: THREAD_KINDS() }, params: { type: 'object' }, items: { type: 'array', description: 'batch: up to 10 {kind, params} (60 PR comments)', items: { type: 'object' } }, continueOnError: { type: 'boolean' }, why: { type: 'string', description: 'one line: why' } }, required: ['kind'] } }, ['text']) },
  { name: 'lean_ask', description: 'Ask the user a question through the desk, with optional answer options.', inputSchema: obj({ question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } }, ['question']) },
  { name: 'lean_goal', description: 'Update the goal this thread serves (one line).', inputSchema: obj({ update: { type: 'string' } }, ['update']) },
  { name: 'lean_remember', description: 'Remember a rule, fact, decision, preference or correction (max 200 chars, no secrets). scope: project:<name> | task:<id> (default this thread). trigger: after-commit | after-step | before-push | on-pr-open; output: path to update.', inputSchema: obj({ text: { type: 'string' }, scope: { type: 'string' }, kind: { type: 'string' }, trigger: { type: 'string' }, output: { type: 'string' } }, ['text']) },
  { name: 'lean_compare', description: 'Compare a project clean vs as a thread (the compare skill): mode task (costs money: only when the brief says so), overhead, history.', inputSchema: obj({ project: { type: 'string' }, mode: { type: 'string', enum: ['task', 'overhead', 'history'] }, task: { type: 'string', description: 'task mode: the read-only task' }, model: { type: 'string' }, maxUsd: { type: 'number', description: 'task mode: cap per run' } }, ['mode']) },
  {
    name: 'lean_rules',
    description: 'Learned project rules (the learn and rules-pr skills have the flow): check, sync, stale, record, verify, stats, pr-plan, retire-upstreamed.',
    inputSchema: obj({
      action: { type: 'string', enum: ['sync', 'stale', 'record', 'stats', 'check', 'verify', 'pr-plan', 'retire-upstreamed'] },
      project: { type: 'string' },
      repo: { type: 'string', description: 'absolute path of the checkout (sync, stale, verify; default for pr-plan: the project path)' },
      area: { type: 'string', description: 'record: the area; verify: only this rule' },
      globs: { type: 'array', items: { type: 'string' }, description: 'record: paths the area covers' },
      sha: { type: 'string' },
      lines: { type: 'number', description: 'record: ignored (counted)' },
      relies: { type: 'array', items: { type: 'string' }, description: 'record: files and symbols the rule relies on' },
      covered_by: { type: 'string', description: 'record: the repo doc that covers this area' },
      all: { type: 'boolean', description: 'sync: every worktree of the project' },
      verbose: { type: 'boolean', description: 'sync: every path, as JSON' },
      ref: { type: 'string', description: 'pr-plan, retire-upstreamed: git ref to read (e.g. origin/main)' },
      apply: { type: 'boolean', description: 'retire-upstreamed: really retire (default: dry run)' },
      min_sessions: { type: 'number', description: 'pr-plan' },
      min_days: { type: 'number', description: 'pr-plan' },
      min_gaps: { type: 'number', description: 'pr-plan' },
      window_days: { type: 'number', description: 'pr-plan' },
    }, ['action']),
  },
  {
    name: 'lean_profile',
    description: 'The project profile (the learn skill): show, fill.',
    inputSchema: obj({ action: { type: 'string', enum: ['show', 'fill'] }, project: { type: 'string', description: 'default: this thread\'s project' } }, ['action']),
  },
  {
    name: 'lean_worktree',
    description: 'The worktree registry (the worktree skill): register this thread\'s worktree (the desk\'s push needs it), list, prune (dry run of the project\'s cleanup), prune-confirm (removes the safe ones).',
    inputSchema: obj({ action: { type: 'string', enum: ['register', 'list', 'prune', 'prune-confirm'] }, path: { type: 'string', description: 'register: absolute path of the worktree' }, project: { type: 'string', description: 'default: this thread\'s project' }, shared: { type: 'boolean', description: 'register: another thread may use it too' } }, ['action']),
  },
]

// the follow-up question of a done report (reviewfollow.ts); null = none
async function doneFollowup(h: Host, id: string, now: number): Promise<{ question: string; options: string[] } | null> {
  const marker = await markerOf(h, id).catch(() => null)
  const seen = marker ? await reviewedBy(h, id).catch(() => null) : null
  const rec = seen ? await readReview(h, seen.project, seen.sha).catch(() => null) : null
  const unposted = await unpostedOf(h, id)
  if (!rec && !unposted.length) return null
  const PR = [...COMMENT_KINDS, ...VOTE_KINDS]
  const mine = (await actionRows(h).catch(() => [])).filter(r => r.thread === id)
  const writes = (r: { kind: string; params: Record<string, unknown> }) => PR.includes(r.kind) || (r.kind === 'batch' && Array.isArray(r.params.items) && r.params.items.some((it: any) => PR.includes(String(it?.kind))))
  const wrote = mine.some(r => writes(r) && (r.exit ? r.exit.kind === 'executed' : now <= r.exp))
  const sent = mine.filter(r => r.exit?.kind === 'executed').map(r => JSON.stringify(r.params).replace(/\\n|\s+/g, ' '))
  return followup({ thread: id, label: marker ? (/^#?\d+$/.test(marker.ref) ? `PR #${marker.ref.replace('#', '')}` : marker.ref) : '', project: marker?.project ?? '', rec, wrote, sent, unposted })
}

// ---- thread -> desk, direct
// The inbox stays the source of truth (pane, dedupe, fallback). On top of it a done / blocked report and every question is ALSO
// sent to the desk's session with `$.session.send` (an idle desk starts a turn for it; a busy one reads it at its next step). The line
// carries a hidden row key; the desk's `session.receive` hook reads it and marks that inbox row delivered, so the next prompt does not
// hand it over a second time. No desk session id known, or a refused send: the inbox alone, and the tool result says so.
export type Send = (sid: string, text: string) => Promise<{ isDelivered: boolean; reason?: string } | void>
export const deskFile = (home: string) => `${leanDir(home)}/desk.json`
const DELIVERED = (home: string) => `${deskState(home)}/inbox-delivered.json`
const ROW_KEY = /<!--\s*lean:r=(\d+):(t\d+):(report|ask)\s*-->\s*$/ // the LAST thing on the line: text a thread wrote can never carry it there
const oneLine = (s: string, n: number) => (s.replace(/\s+/g, ' ').trim().length > n ? s.replace(/\s+/g, ' ').trim().slice(0, n - 1) + '…' : s.replace(/\s+/g, ' ').trim())
// A REPORT longer than this is sent cut. The full text is first written to its own file, desk/reports/<ts>-<from>-<kind>.md (plain lines the
// desk can Read; the inbox is one JSON line per row), and the cut line names that file and carries the row key too: the row counts as
// delivered and the full report is NOT handed over a second time at the next prompt (a long done report used to arrive twice). The
// pane's Answers list still shows it. When the file cannot be written the cut line has no key and the row stays unread (nothing is lost).
// A question is cut only far past that (ASK_MAX, the real question may be its last sentence), by the same file and pointer; its options
// are clamped to OPTIONS_MAX characters in the line (the file has them all).
export const DIRECT_MAX = 1500
export const ASK_MAX = 8000
const OPTIONS_MAX = 1000
export const reportFile = (home: string, r: { ts: number; from: string; kind: 'report' | 'ask' }) => `${deskState(home)}/reports/${r.ts}-${r.from}-${r.kind}.md` // (the kind: a report and a question of one thread in one millisecond never share a file)

// The desk's CURRENT session id, looked up when desk.json has none or the send says the recorded one is gone (a desk restart, a resume, an
// older mod that never recorded it): the live session `claude agents --json` lists in the desk folder (the newest when several). '' = none.
// `cached`: the lookup for a send with NO recorded id: a miss is remembered for a minute (every report would otherwise run `claude agents`
// again while no desk is live); the lookup after a refusal is never cached.
export const DESK_MISS_MS = 60_000
export async function liveDeskSid(h: Host, home: string, cached = false): Promise<string> {
  const missAt = cached ? await h.store.get('desk-sid-miss').catch(() => undefined) : undefined
  if (typeof missAt === 'number') {
    const now = await h.clock.now()
    if (now >= missAt && now - missAt < DESK_MISS_MS) return ''
  }
  const sid = await lookupDeskSid(h, home)
  if (cached && !sid) await h.store.set('desk-sid-miss', await h.clock.now()).catch(() => undefined)
  return sid
}
async function lookupDeskSid(h: Host, home: string): Promise<string> {
  const r = await h.process.run(['claude', 'agents', '--json'], { timeoutMs: 20_000 }).catch(() => null)
  if (!r || r.exitCode !== 0) return ''
  let v: any
  try {
    v = JSON.parse(r.stdout)
  } catch {
    return ''
  }
  const list: any[] = Array.isArray(v) ? v : Array.isArray(v?.agents) ? v.agents : Array.isArray(v?.sessions) ? v.sessions : []
  const desk = await realPath(h, deskDir(home))
  const rows: { sid: string; at: number }[] = []
  for (const a of list) {
    const sid = String(a?.sessionId ?? a?.session_id ?? '')
    if (!sid || /^(stopped|exited|dead|failed|error)$/i.test(String(a?.status ?? ''))) continue
    const cwd = typeof a?.cwd === 'string' ? a.cwd.replace(/(.)\/+$/, '$1') : ''
    if (cwd && (cwd === desk || (await realPath(h, cwd)) === desk)) rows.push({ sid, at: Number(a?.startedAt ?? a?.started_at ?? 0) || 0 })
  }
  return rows.sort((a, b) => b.at - a.at)[0]?.sid ?? ''
}

// the text of a full-text file (a report or a question, with its options)
export const reportBody = (rec: { from: string; kind: 'report' | 'ask'; state?: string; text: string; options?: string[] }) =>
  rec.kind === 'ask' ? `# Question from ${rec.from}\n\n${rec.text.trim()}\n${rec.options?.length ? `\nOptions:\n${rec.options.map(o => `- ${o}`).join('\n')}\n` : ''}` : `# Report from ${rec.from} (${rec.state ?? 'progress'})\n\n${rec.text.trim()}\n`

export async function recordDeskSid(h: Host, sid: string): Promise<void> {
  if (!sid) return
  const home = await homeDir(h)
  const cur = await readJson<{ sid?: string }>(h, deskFile(home), {})
  if (cur?.sid !== sid) await writeJson(h, deskFile(home), { ...(cur && typeof cur === 'object' ? cur : {}), sid })
}

// The line sent to the desk. `cut`: a report longer than DIRECT_MAX (cut, with a pointer). `keyed`: the line carries the row key, so the
// row may be marked delivered: always, except a cut report whose full text has no file (`file` = the display path of the written
// file; none = it could not be written).
// `dg`: the digest form (reportdigest.ts): a plain report longer than dg.chars is sent as its first dg.chars characters cut at a sentence end,
// the structured parts (dg.parts, one line each) and the file pointer; a question, an approval request and a blocked report are never digested.
export function directLine(r: { ts: number; from: string; kind: 'report' | 'ask'; state?: string; text: string; options?: string[]; approval?: string; action?: DeskAction }, file?: string, dg?: { chars: number; parts?: string[] }): { line: string; cut: boolean; keyed: boolean } {
  const flat = r.text.replace(/\s+/g, ' ').trim().replace(/<!--|-->/g, '‹comment›') // no comment marker of a thread's can pose as the key
  const dig = !!dg && digestable(r, dg.chars)
  const max = r.kind === 'ask' ? ASK_MAX : DIRECT_MAX
  const opts = r.options?.length ? r.options.join(' | ') : ''
  const textCut = dig || flat.length > max
  const cut = textCut || opts.length > OPTIONS_MAX // (the ONE place that decides: tellDesk asks directLine, then writes the file)
  const keyed = !cut || !!file
  const head = `[lean-agent] ${r.from} ${r.kind === 'ask' ? 'asking' : r.state === 'done' ? 'done' : r.state === 'blocked' ? 'blocked' : 'progress'}: `
  const tail = `${opts ? ` [options: ${opts.length > OPTIONS_MAX ? `${opts.slice(0, OPTIONS_MAX - 1).replace(/[\ud800-\udbff]$/, '')}…` : opts}]` : ''}${approvalHint(r)}${actionHint(r)}${r.kind === 'report' && r.state === 'done' ? ` (close ${r.from} when nothing is left)` : ''}`
  const pointer = file ? `(cut: the full text is in ${file}: Read it; the pane's Answers list has it too)` : '(cut: the full report is in the desk inbox / pane)'
  const body = dig ? `${sentenceCut(flat, dg!.chars)} ${pointerText(r.from, file)}${partLines(dg!.parts ?? [])}` : textCut ? `${flat.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}… ${pointer}` : cut ? `${flat} ${pointer}` : flat
  return { line: `${head}${body}${tail}${keyed ? ` <!-- lean:r=${r.ts}:${r.from}:${r.kind} -->` : ''}`, cut, keyed }
}

// desk/reports/ is pruned when a new full-text file is written, at most once an hour: files older than 30 days (by the time in the file
// name), then everything past the newest 500. Only files this module names (`<ts>-t<N>-<report|ask>.md`); never the file just written;
// never an error to the send.
export const REPORT_DAYS = 30
export const REPORT_KEEP = 500
export const REPORT_PRUNE_MS = 3_600_000
export async function pruneReports(h: Host, home: string, keep: string): Promise<number> {
  try {
    const now = await h.clock.now()
    const last = await h.store.get('reports-prune.t')
    if (typeof last === 'number' && now >= last && now - last < REPORT_PRUNE_MS) return 0
    await h.store.set('reports-prune.t', now)
    const dir = `${deskState(home)}/reports`
    const files = (await h.fs.list(dir)).flatMap(f => (f.kind === 'file' && /^\d+-t\d+-(?:report|ask)\.md$/.test(f.name) ? [{ path: `${dir}/${f.name}`, ts: Number(f.name.slice(0, f.name.indexOf('-'))) }] : [])).sort((a, b) => b.ts - a.ts)
    const drop = files.filter((f, i) => (i >= REPORT_KEEP || f.ts < now - REPORT_DAYS * 86_400_000) && f.path !== keep).map(f => f.path)
    for (let i = 0; i < drop.length; i += 50) await h.process.run(['rm', '-f', ...drop.slice(i, i + 50)])
    return drop.length
  } catch {
    return 0
  }
}

async function setKey(h: Host, home: string, key: string, on: boolean): Promise<void> {
  await serial('reports', async () => {
    const cur = await readJson<{ keys?: string[] }>(h, DELIVERED(home), {})
    const keys = (Array.isArray(cur?.keys) ? cur.keys : []).filter(k => k !== key)
    await writeJson(h, DELIVERED(home), { keys: (on ? [...keys, key] : keys).slice(-500) })
  })
}

// '' = nothing to add to the tool result (not sent on purpose); else the sentence to append.
// The row is marked delivered BEFORE the send (a desk that reads its inbox meanwhile must not hand it over a second time) and
// unmarked again if the send fails or is refused.
async function tellDesk(h: Host, home: string, send: Send | undefined, rec: { ts: number; from: string; kind: 'report' | 'ask'; state?: string; text: string; options?: string[]; approval?: string; action?: DeskAction }, important: boolean): Promise<string> {
  if (!send) return ''
  const worth = rec.kind === 'ask' || rec.state === 'done' || rec.state === 'blocked' || important
  if (!worth) return ''
  let sid = (await readJson<{ sid?: string }>(h, deskFile(home), {}))?.sid
  let renewed = false // the desk's session id was looked up now (none recorded, or the recorded one was refused)
  if (!sid) {
    sid = await liveDeskSid(h, home, true)
    if (sid) {
      await recordDeskSid(h, sid).catch(() => undefined)
      renewed = true
    }
  }
  if (!sid) return ' (the desk session id is not known yet: it reads this from its inbox)'
  // a long text: its full text goes to its own file first (the cut line points at it, by absolute path). `from` must be a thread id: it
  // is part of the file name. No file (bad name, write failed): the cut line is unkeyed and the row stays unread.
  const chars = await reportChars(h)
  const dg = digestable(rec, chars) ? { chars, parts: await partsOf(h, home, rec.from) } : undefined // the desk gets a digest, not the full text (reportdigest.ts)
  const first = directLine(rec, undefined, dg)
  let file: string | undefined
  if (first.cut && /^t\d+$/.test(rec.from)) {
    const path = reportFile(home, rec)
    file = await atomicWrite(h, path, reportBody(rec)).then(() => path, () => undefined)
    if (file) await pruneReports(h, home, file)
  }
  const { line, cut, keyed } = file ? directLine(rec, file, dg) : first
  const key = `${rec.ts}:${rec.from}:${rec.kind}`
  try {
    if (keyed) await setKey(h, home, key, true)
    let r = await send(sid, line)
    // refused ("no live session on this machine has id ..."): the desk was restarted since it recorded its id. Look up its current session
    // once, keep that id for every thread, and send again; no live desk = the refusal stands and the inbox has the row.
    if (r && r.isDelivered === false && !renewed) {
      const live = await liveDeskSid(h, home)
      if (live && live !== sid) {
        await recordDeskSid(h, live).catch(() => undefined)
        sid = live
        renewed = true
        r = await send(live, line)
      }
    }
    if (r && r.isDelivered === false) {
      if (keyed) await setKey(h, home, key, false)
      // refused: nothing points at the file, and the unread row hands the full text over at the next prompt (a send that THREW may have
      // reached the desk, so its file stays for the pruning)
      if (file) await h.process.run(['rm', '-f', file]).catch(() => undefined)
      return ` (direct send to the desk refused: ${oneLine(String(r.reason ?? 'no reason'), 120)}; it reads this from its inbox)`
    }
    const moved = renewed ? ' [the desk had a new session: found it and sent there]' : ''
    return (!cut ? ' (also sent to the desk)' : keyed ? ' (sent to the desk cut short; the full report is in a file the desk can read, and is not handed over again)' : ' (sent to the desk cut short; the full report is in its inbox and is handed over at its next prompt)') + moved
  } catch (e) {
    if (keyed) await setKey(h, home, key, false).catch(() => undefined)
    return ` (direct send to the desk failed: ${oneLine(String((e as Error)?.message ?? e), 120)}; it reads this from its inbox)`
  }
}

// Desk side, a delivery from our own plugin arrived: its row is delivered, so no prompt hands it over again (idempotent: the sender
// marked it before sending).
export async function markDelivered(h: Host, text: string): Promise<boolean> {
  const m = ROW_KEY.exec(text)
  if (!m) return false
  const home = await homeDir(h)
  const k = `${m[1]}:${m[2]}:${m[3]}`
  if (!(await deliveredKeys(h, home)).has(k)) await setKey(h, home, k, true)
  return true
}
async function deliveredKeys(h: Host, home: string): Promise<Set<string>> {
  const cur = await readJson<{ keys?: string[] }>(h, DELIVERED(home), {})
  return new Set(Array.isArray(cur?.keys) ? cur.keys : [])
}
const keyOf = (r: DeskRec) => `${r.ts}:${r.from}:${r.kind}`

// ---- a report that could not be written
// The record of the last one is written with `fs.write` (no process is spawned: the failure was usually that) and shown by the doctor.
export type ReportFailure = { ts: number; thread: string; error: string; text: string }
const FAILURE = (home: string) => `${leanDir(home)}/report-failure.json`
const msgOf = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, ' ').trim().slice(0, 300)
// null = written; else the exact error(s)
async function writeReport(h: Host, home: string, rec: DeskRec): Promise<string | null> {
  const file = `${deskState(home)}/inbox.jsonl`
  try {
    await appendJsonl(h, file, rec)
    return null
  } catch (e1) {
    // only a spawn that was refused is tried again (with the home folder as cwd): any other failure may have written the line already
    if (!/ENOENT|spawn|is gone/i.test(msgOf(e1))) return msgOf(e1)
    const homed: Host = { ...h, process: { run: (argv, init) => h.process.run(argv, { ...init, cwd: home }) } }
    try {
      await appendJsonl(homed, file, rec)
      return null
    } catch (e2) {
      const a = msgOf(e1)
      const b = msgOf(e2)
      return a === b ? a : `${a}; again with the home folder: ${b}`
    }
  }
}
// one record per thread (a failure of one thread never hides another's), kept 24 h
export const FAILURE_KEEP_MS = 24 * 3_600_000
async function failures(h: Host, home: string): Promise<Record<string, ReportFailure>> {
  const f = await readJson<Record<string, ReportFailure> | null>(h, FAILURE(home), null)
  return f && typeof f === 'object' && !Array.isArray(f) ? f : {}
}
async function noteReportFailure(h: Host, home: string, f: ReportFailure): Promise<void> {
  try {
    await h.fs.write(FAILURE(home), JSON.stringify({ ...(await failures(h, home)), [f.thread]: { ...f, text: f.text.slice(0, 500) } }) + '\n')
  } catch {
    /* the thread has the text and the error either way */
  }
}
async function clearReportFailure(h: Host, home: string, thread: string): Promise<void> {
  try {
    const all = await failures(h, home)
    if (all[thread]) {
      delete all[thread]
      await h.fs.write(FAILURE(home), JSON.stringify(all) + '\n')
    }
  } catch {
    /* best effort */
  }
}
// the failures of the last 24 h, oldest first (the doctor shows them)
export async function reportFailures(h: Host): Promise<ReportFailure[]> {
  const now = await h.clock.now()
  return Object.values(await failures(h, await homeDir(h)))
    .filter(f => f && typeof f.thread === 'string' && typeof f.error === 'string' && typeof f.ts === 'number' && now - f.ts < FAILURE_KEEP_MS)
    .sort((a, b) => a.ts - b.ts)
}

export async function threadTool(h: Host, id: string, name: string, i: any, send?: Send, root?: string): Promise<{ ok: boolean; text: string }> {
  try {
    const home = await homeDir(h)
    const ts = await h.clock.now()
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    if (name === 'lean_report') {
      if (!str(i.text)) return { ok: false, text: 'lean_report needs text' }
      // a done report counts only when every output file it names exists (donecheck.ts): checked by script, before anything is written or sent
      if (str(i.state) === 'done') {
        const gone = await missingOutputs(h, str(i.text))
        if (gone.length) {
          const text = notDoneText(gone)
          await logRefusal(h, { role: 'thread', rule: 'done-output-missing', text: text.slice(0, 200), tool: 'lean_report', thread: id })
          return { ok: false, text }
        }
      }
      // A report is never lost: a failed write is tried once more with the user's home as the working folder (a session whose own folder
      // is gone makes every spawn fail); when that fails too the thread gets the text back with the exact error, to paste to the user
      // an `action` is a typed remote write for the DESK to send after the user's yes (deskactions.ts): checked against the fixed table first,
      // so a bad kind or param refuses the whole call (nothing is reported) and the thread fixes it
      let action: DeskAction | undefined
      let standing = '' // set when a standing approval sent the request: the report is a progress note, not a block
      let standingFail = ''
      let outcomeText = '' // the outcome of a request a grant sent inside this call (id, url, status): in the reply, never also a message
      if (i.action !== undefined) {
        // a pending request does NOT block the thread (1.0.28): the report goes out as `working` with the request on the desk's Needs-you card; the result arrives as a message
        if (str(i.state) === 'done') return { ok: false, text: 'lean_report action: a done report ends the session, the request would wait for nobody. Report state working with the action, carry on with other steps, and finish after the result message' }
        const made = await addActionRequest(h, id, i.action)
        if (!made.ok) {
          await logRefusal(h, { role: 'thread', rule: /^action kind /.test(made.text) ? 'action-unknown-kind' : 'action-refused', text: made.text.slice(0, 200), tool: 'lean_report', thread: id })
          return { ok: false, text: `lean_report action refused: ${made.text}` }
        }
        // the user's standing approval (a grant from the card / the question, or a rule in config.json) that covers EVERY write of the request: the
        // mod sends it at once (deskactions.ts runStanding) and nothing is left for the user to answer
        // (then the user's WRITTEN instruction, a grant of `lean_thread allow-writes`: deskwrites.ts runGranted, the same executor)
        // (then the own-PR default of 1.0.28, ownpr.ts: a reply, a link or its own work item's state on the PR the thread owns, by script, no question)
        // (1.0.41: inline = this call's reply carries the outcome of the send (id, url, status), and no separate message goes: one outcome, once)
        const std = (await runStanding(h, made.request!.id, true).catch(() => null)) ?? (await runGranted(h, made.request!.id, true).catch(() => null)) ?? (await runOwnPr(h, made.request!.id, true).catch(() => null))
        if (std?.outcome) outcomeText = std.outcome
        if (std?.sent) standing = std.line
        else {
          if (std) standingFail = std.line
          action = { id: made.request!.id, kind: made.request!.kind, headline: made.request!.headline }
        }
      }
      const approval0 = !action && str(i.state) === 'blocked' ? str(i.approval).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, APPROVAL_MAX) : '' // only a blocked report can wait for the user's yes
      // a classifier / rule denial has no permission prompt (denial.ts): the mod rewrites the thread's "press Open" into what is true and drops the approval
      const truth = !action && !standing && str(i.state) === 'blocked' ? await blockedTruth(h, id, str(i.text), approval0).catch(() => null) : null
      const approval = truth ? truth.approval : approval0
      const rText = standing ? `${str(i.text)}\n(${standing})` : truth?.category || truth?.guard ? truth.text : str(i.text) // (1.0.45: truth.guard = lean-agent's own guard refused the worker: its wording and step, denial.ts)
      const rState = standing || action ? 'working' : str(i.state) || 'working' // (a request waiting for the user is no "blocked": the thread goes on with what does not need it)
      const rec = { ts, from: id, kind: 'report', text: rText, state: rState, ...(i.superseded === true ? { superseded: true } : {}), ...(approval ? { approval } : {}), ...(action ? { action } : {}) } satisfies DeskRec
      // 1.0.35 (repeatreport.ts): the same "still waiting" report as the previous one is recorded and not forwarded to the desk again
      const again = await noteReport(h, home, id, { state: rState, text: rText, ts, plain: !action && !standing && !approval && i.important !== true && i.superseded !== true && !rText.includes('?') })
      if (again) return { ok: true, text: again }
      const failed = await writeReport(h, home, rec)
      if (failed) {
        await noteReportFailure(h, home, { ts, thread: id, error: failed, text: rec.text })
        return { ok: false, text: `lean_report FAILED: the desk did NOT get this report (${failed}). Paste the text below to the user in your final message, and say the report failed.${outcomeText ? `\nThe write itself went out: ${outcomeText}` : ''}\n--- report (${rec.state}) ---\n${rec.text}` }
      }
      await clearUnverified(h, home, id) // the new session has reported: what it records is its own again (msgstate.ts)
      await clearReportFailure(h, home, id)
      if (rState === 'blocked' && !approval && !action) await markWaiting(h, home, id, { since: ts, text: rText.slice(0, 300) }) // a blocked report with a question for the user (no approval or action card)
      if (rState === 'waiting') { // restarted while it waited (waitrestart.ts): the desk has the open item; the thread's word stays `waiting` from the original time
        const w = await readWaiting(h, home, id)
        await markWaiting(h, home, id, { ...(w ?? {}), since: w?.since ?? ts, text: w?.text ?? rText.slice(0, 300), held: ts })
      }
      if (approval) await notePending(h, id, ts).catch(() => undefined) // the card lasts until this session makes its next tool call (approvals.ts)
      const isDone = str(i.state) === 'done'
      const missing = isDone ? handoverGaps(str(i.text)) : []
      const goalNote = await noteGoalReport(h, home, id, rState, str(i.text), ts).catch(() => '') // the goal verdict line of a done report (goalstate.ts); never fails the report
      let sent = await tellDesk(h, home, send, { ts, from: id, kind: 'report', state: rState, text: rText, ...(approval ? { approval } : {}), ...(action ? { action } : {}) }, i.important === true || !!action) // (a request for the user's Approve reaches the desk at once, though the state is working)
      // a request to the user in the PROSE of the report (no action, no lean_ask): the mod makes the question item and the waiting record (proserequest.ts)
      const prose = await proseRequest(h, home, id, { text: rText, state: rState, ts, hasAction: !!action, hasApproval: !!approval, standing: !!standing }).catch(() => null)
      if (prose) {
        await tellDesk(h, home, send, { ts, from: id, kind: 'ask', text: prose.question }, true)
        sent += `\n${PROSE_REPLY}`
      }
      // 1.0.58: a finished external review with nothing posted, or findings that could not be posted: the desk's next question, made here (reviewfollow.ts)
      const fu = isDone ? await doneFollowup(h, id, ts).catch(() => null) : null
      if (fu) {
        await appendJsonl(h, `${leanDir(home)}/questions.jsonl`, { ts, from: id, question: fu.question, options: fu.options, answered: false })
        await appendJsonl(h, `${deskState(home)}/inbox.jsonl`, { ts, from: id, kind: 'ask', text: fu.question, options: fu.options } satisfies DeskRec)
        await clearUnposted(h, id)
        await tellDesk(h, home, send, { ts, from: id, kind: 'ask', text: fu.question, options: fu.options }, true)
        sent += ' The mod asks the user at the desk what to post (comments / vote / leave); the answer comes as a message.'
      }
      const base = missing.length >= 3 ? `reported to the desk${sent}. Reminder: a done report is the handover (the next session of this thread starts from it): also say ${missing.join(', ')}.` : `reported to the desk${sent}`
      const waits = standing ? ` ${standing}: nothing waits for the user, carry on.${outcomeText ? ` Outcome: ${outcomeText}` : ''}` : action ? `${outcomeText ? ` Outcome: ${outcomeText}` : standingFail ? ` ${standingFail}.` : ''} Request ${action.id} (${action.headline}) waits for the user's Approve at the desk (your state stays working). Carry on with the other steps that do not need it (queue a run, tidy notes) and end your turn only when nothing else is left: the desk messages you the result, or "denied" (then continue without it). Do not try the write yourself.` : ''
      const over = 'This session is over once your turn ends (a later message starts a new session from this report): finish only what is left, then stop.'
      return { ok: true, text: isDone ? `${base}${base.endsWith('.') ? ' ' : '. '}${goalNote ? `${goalNote} ` : ''}${over}` : `${base}${waits ? (base.endsWith('.') ? '' : '.') + waits : ''}` }
    }
    if (name === 'lean_ask') {
      if (!str(i.question)) return { ok: false, text: 'lean_ask needs a question' }
      const options = Array.isArray(i.options) ? i.options.filter((x: unknown) => typeof x === 'string') : undefined
      await appendJsonl(h, `${leanDir(home)}/questions.jsonl`, { ts, from: id, question: str(i.question), options, answered: false })
      await appendJsonl(h, `${deskState(home)}/inbox.jsonl`, { ts, from: id, kind: 'ask', text: str(i.question), options } satisfies DeskRec)
      await markWaiting(h, home, id, { since: ts, text: str(i.question).slice(0, 300), q: ts }) // the thread now waits for the answer (its state word `waiting`, threadstate.ts)
      const sent = await tellDesk(h, home, send, { ts, from: id, kind: 'ask', text: str(i.question), options }, true)
      return { ok: true, text: `question sent${sent}; the answer arrives as a desk message` }
    }
    if (name === 'lean_review') {
      const project = str(i.project) || (await readJson<Partial<Thread>>(h, `${tdir(home, id)}/thread.json`, {})).project || ''
      return reviewTool(h, project, i, id, root)
    }
    if (name === 'lean_goal') {
      if (!str(i.update)) return { ok: false, text: 'lean_goal needs update' }
      await goalsLocked(async () => {
        const goals = await readJson<Record<string, GoalEntry>>(h, `${leanDir(home)}/goals.json`, {})
        goals[id] = ownGoal(goals[id], str(i.update), ts) // replaces a derived goal (goalstate.ts)
        await writeJson(h, `${leanDir(home)}/goals.json`, goals)
      })
      return { ok: true, text: 'goal updated' }
    }
    if (name === 'lean_remember') {
      if (!str(i.text)) return { ok: false, text: 'lean_remember needs text' }
      return rememberTool(h, home, id, i) // the one memory store (memory.ts): scripts decide scope, refusals, dedup and the cap
    }
    if (name === 'lean_rules') {
      const th = await readJson<Partial<Thread>>(h, `${tdir(home, id)}/thread.json`, {})
      const project = str(i.project) || (th.project ?? '')
      if (!slugOk(project)) return { ok: false, text: 'lean_rules needs a project name' }
      const repo = str(i.repo)
      if (i.action === 'stats') return { ok: true, text: JSON.stringify(await rulesStats(h, project)) }
      if (i.action === 'check') {
        const lim = Number(((await readConfig(h, home)) as any)?.learn?.maxExplorers)
        return { ok: true, text: [...(await checkRules(h, project, Number.isInteger(lim) && lim > 0 ? lim : MAX_EXPLORERS)).lines, ...(await lessonLines(h, project, true).catch(() => [] as string[])), ...(await dupSummary(h, project).catch(() => [] as string[]))].join('\n') }
      }
      if (i.action === 'pr-plan' || i.action === 'retire-upstreamed') {
        if (repo && !repo.startsWith('/')) return { ok: false, text: `${i.action} needs repo as an absolute path (or none: the registered project path is used)` }
        const given = { repo: repo || undefined, ref: str(i.ref) || undefined }
        if (i.action === 'retire-upstreamed') return retireUpstreamed(h, project, { ...given, apply: i.apply === true })
        const n = (v: unknown) => (typeof v === 'number' ? v : undefined)
        return prPlanTool(h, project, { ...given, minSessions: n(i.min_sessions), minDays: n(i.min_days), minGaps: n(i.min_gaps), windowDays: n(i.window_days) })
      }
      if (i.action === 'record') {
        if (!str(i.area) || !Array.isArray(i.globs) || !str(i.sha)) return { ok: false, text: 'record needs area, globs and sha' }
        if (str(i.area) !== '_project' && !slugOk(str(i.area))) return { ok: false, text: 'record: the area must be a plain name (letters, digits, . _ -)' }
        const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)
        const covered = str(i.covered_by) || str(i.coveredBy) || str(i['covered-by'])
        const text = await recordRule(h, project, str(i.area), { globs: strs(i.globs) ?? [], sha: str(i.sha), lines: typeof i.lines === 'number' ? i.lines : undefined, relies: strs(i.relies), coveredBy: covered || undefined })
        return { ok: !text.startsWith('NOT recorded'), text } // (a rule that repeats an always-loaded file is refused: rules.ts)
      }
      if (!repo.startsWith('/')) return { ok: false, text: `${i.action} needs repo (an absolute path)` }
      if (i.action === 'sync') {
        // the adopted scripts' rule lines are rebuilt first (rulelines.ts), then every checkout asked for is synced (1.0.6's all / verbose)
        const r = await syncWithScripts(h, project, repo, i.all === true)
        return { ok: true, text: i.verbose === true ? JSON.stringify(r.detail) : r.lines.join('\n') }
      }
      if (i.action === 'stale') return { ok: true, text: JSON.stringify(await checkStale(h, project, repo)) }
      if (i.action === 'verify') return { ok: true, text: (await verifyRules(h, project, repo, str(i.area) || undefined)).lines.join('\n') }
      return { ok: false, text: `unknown lean_rules action ${String(i.action)}` }
    }
    if (name === 'lean_worktree') {
      const th = await readJson<Partial<Thread>>(h, `${tdir(home, id)}/thread.json`, {})
      if (i.action === 'list') {
        const { reg, damaged } = await readRegistry(h, home)
        if (damaged) return { ok: false, text: 'worktrees.json is not a JSON object (damaged)' }
        const looked = await staleEntriesCapped(h, ANALYSE_CAP, GIT_MS, await deadlineAt(h)) // (git per entry: at most 40 per call, 5 s each, 20 s in all; the rest are listed unchecked)
        const stale = new Map(looked.stale.map(s => [s.key, s.why]))
        const rows = Object.entries(reg).map(([k, e]) => `${k} | ${typeof e?.path === 'string' ? e.path : '?'} | ${typeof e?.thread === 'string' ? e.thread : '-'} | ${stale.has(k) ? `STALE: ${stale.get(k)}` : 'ok'}`)
        if (looked.more) rows.push(`(${looked.more} entries were not asked of git: ${ANALYSE_CAP} are checked per call and 20 s in all, so their "ok" is unchecked; partial)`)
        return { ok: true, text: rows.length ? rows.join('\n') : 'no worktrees registered' }
      }
      if (i.action === 'prune' || i.action === 'prune-confirm') {
        // bulk cleanup of the project's worktrees (worktreeprune.ts): a dry run unless prune-confirm; only the SAFE ones, never a branch
        const pp = th.project ?? '' // the thread's OWN project only (the project parameter is for register)
        if (!slugOk(pp)) return { ok: false, text: 'lean_worktree prune needs a project name (this thread has none)' }
        const o = { project: pp, self: tdir(home, id) }
        // with the plugin root (always, in the mod) the analysis and the removal are BACKGROUND JOBS (bgjob.ts): the call answers at once; without it (a spec) they run here
        if (i.action === 'prune' && root) return { ok: true, text: (await askJob(h, { root, version: '', kind: 'worktrees', args: o, key: `project:${pp}` })).text }
        if (i.action === 'prune') return { ok: true, text: (await pruneDryRun(h, o)).text }
        // removing needs the user's own typed order (recorded by the desk), the same gate as lean_doctor prune-worktrees: without it nothing is removed
        if (root) {
          const busy = await busyText(h)
          if (busy) return { ok: false, text: busy }
          const g = await pruneAuthorize(h)
          return g.ok ? { ok: true, text: (await askJob(h, { root, version: '', kind: 'prune', args: o, reuse: false })).text } : { ok: false, text: g.text }
        }
        const r = await pruneWorktreesFix(h, o)
        return { ok: r.ok, text: r.text }
      }
      if (i.action !== 'register') return { ok: false, text: `unknown lean_worktree action ${String(i.action)}` }
      const project = str(i.project) || (th.project ?? '')
      if (!slugOk(project)) return { ok: false, text: 'lean_worktree register needs a project name (this thread has none)' }
      const r = await registerOwn(h, home, { project, path: str(i.path), thread: id, shared: i.shared === true })
      return { ok: r.ok, text: r.text }
    }
    if (name === 'lean_profile') {
      const own = (await readJson<Partial<Thread>>(h, `${tdir(home, id)}/thread.json`, {})).project ?? ''
      const project = str(i.project) || own
      if (!slugOk(project)) return { ok: false, text: 'lean_profile needs a project name (this thread has none)' }
      if (project !== own && i.action === 'fill') return { ok: false, text: `lean_profile fill changes this thread's own project${own ? ` (${own})` : ' (this thread has none)'} only: ask the desk for ${project}` }
      if (i.action === 'fill') return await fillProfile(h, home, project)
      if (i.action === 'show') return { ok: true, text: await profileText(h, home, project) }
      return { ok: false, text: `unknown lean_profile action ${String(i.action)}` }
    }
    return { ok: false, text: `unknown tool ${name}` }
  } catch (e) {
    return { ok: false, text: `${name} failed: ${String((e as Error)?.message ?? e).slice(0, 200)}` }
  }
}

// ---- desk side
// `from` is the real read pointer (rows before it were handed over); recs skips rows the desk already got as a direct message
export async function unreadReports(h: Host): Promise<{ recs: DeskRec[]; upTo: number; from: number }> {
  const home = await homeDir(h)
  const all = await readJsonl<DeskRec>(h, `${deskState(home)}/inbox.jsonl`)
  const read = (await readJson<{ n: number }>(h, `${deskState(home)}/inbox-read.json`, { n: 0 })).n || 0
  const got = await deliveredKeys(h, home) // rows the desk already received as a direct message
  const recs = all.slice(read).filter(r => !got.has(keyOf(r)))
  // a question (or a blocked report that waits for the user) the desk already answered: marked, so it is not asked again (1.0.31; field: a stale row looked live)
  const answers = new Map<string, Awaited<ReturnType<typeof answerInfo>>>()
  for (const r of recs) {
    if (!(r.kind === 'ask' || (r.kind === 'report' && r.state === 'blocked')) || !/^t\d+$/.test(r.from)) continue
    if (!answers.has(r.from)) answers.set(r.from, await answerInfo(h, home, r.from).catch(() => ({ lastAt: 0, last: null, open: null })))
    const a = answers.get(r.from)!
    if (a.last && a.lastAt > r.ts) r.answered = { at: a.lastAt, id: a.last.id }
  }
  return { recs, upTo: all.length, from: read }
}

export async function markRead(h: Host, upTo: number): Promise<void> {
  await writeJson(h, `${deskState(await homeDir(h))}/inbox-read.json`, { n: upTo })
}

// a done report carries the hint that closing is the desk's job (a thread cannot close itself)
export const renderReports = (recs: DeskRec[], dg?: Digest) =>
  recs.map(r => `[lean-agent] ${r.kind === 'ask' ? 'question' : 'report'} from ${r.from}${r.state ? ` (${r.state})` : ''}${r.superseded ? ' [brief superseded by a later user message]' : ''}${r.answered ? ` [answered by the desk at ${new Date(r.answered.at).toTimeString().slice(0, 5)} (${r.answered.id}): already settled, do not ask the user again]` : ''}: ${dg && digestable(r, dg.chars) ? digestText(r, dg) : r.text}${r.options?.length ? ` [options: ${r.options.join(' | ')}]` : ''}${approvalHint(r)}${actionHint(r)}${r.kind === 'report' && r.state === 'done' ? ` (close ${r.from} when nothing is left)` : ''}`).join('\n')

// ---- relay to an idle desk
// $.prompt.submit starts a desk turn of its own once the session is idle. Only what needs the user or ends a thread is worth a
// turn: a question, or a report that is done or blocked; `working` progress waits for the user's next message.
export const RELAY_GAP_MS = 60_000
export const BUSY_MAX_MS = 15 * 60_000 // a turn that never reported its end (aborted) stops blocking the relay after this
export const worthRelay = (recs: DeskRec[]) => recs.some(r => !r.answered && (r.kind === 'ask' || r.state === 'done' || r.state === 'blocked'))
export const RELAY_LEAD = '[lean-agent] Threads reported while you were idle. Relay this to the user now: ask each question with AskUserQuestion and send the answer to its thread (not an approval: see its hint); when a thread is done and the user needs nothing more, close it and clear its goal.'

// One relay: hands ALL unread reports to `submit` (marked read first; marked unread again if the submit is refused). Returns whether it
// submitted. `busy` (a desk turn runs) and `last` (the previous relay, ms) debounce it. Never for progress alone.
export async function relayReports(h: Host, o: { busy: boolean; last: number; submit: (text: string) => Promise<unknown> }): Promise<boolean> {
  if (o.busy) return false
  return serial('reports', async () => {
    if ((await h.clock.now()) - o.last < RELAY_GAP_MS) return false
    const { recs, upTo, from } = await unreadReports(h)
    if (!worthRelay(recs)) return false
    const was = from // a refused submit rewinds to the real pointer (delivered rows are not part of recs)
    const text = `${RELAY_LEAD}\n${renderReports(recs, await prepareDigest(h, recs).catch(() => undefined))}` // (the digest: its files are written before anything is marked)
    await markRead(h, upTo)
    Promise.resolve()
      .then(() => o.submit(text))
      // refused: they show again at the next prompt, unless something was marked read meanwhile (then nothing is rewound: no repeats)
      .catch(() => serial('reports', async () => { if ((await readJson<{ n: number }>(h, `${deskState(await homeDir(h))}/inbox-read.json`, { n: 0 })).n === upTo) await markRead(h, was); else redo.push(...recs) }).catch(() => undefined))
    return true
  })
}

let redo: DeskRec[] = [] // relayed reports whose submit was refused after the marker had moved on: handed over with the next ones

// Desk busy (a tool call) or the user typing: hand over pending reports once.
export async function takeReports(h: Host): Promise<string | null> {
  return serial('reports', async () => {
    const { recs, upTo } = await unreadReports(h)
    const back = redo.splice(0)
    if (!recs.length && !back.length) return null
    await markRead(h, upTo)
    const all = [...back, ...recs]
    return renderReports(all, await prepareDigest(h, all).catch(() => undefined))
  })
}

// The desk's 10 s sweep: threads with unconsumed messages that are not running are woken (wake itself refuses a
// running thread and a second wake inside 30 s). Returns the ids it tried.
export async function sweep(h: Host, wake: (id: string) => Promise<unknown>): Promise<string[]> {
  const home = await homeDir(h)
  const tried: string[] = []
  let ents: { name: string }[] = []
  try {
    ents = await liveNames(h, home)
  } catch {
    return tried
  }
  for (const e of ents.filter(x => /^t\d+$/.test(x.name))) {
    const t = await readJson<Thread | null>(h, `${tdir(home, e.name)}/thread.json`, null)
    if (!t || t.state !== 'open' || !t.sid) continue
    if ((await unconsumed(h, home, e.name)).msgs.length) {
      tried.push(e.name)
      await wake(e.name)
    }
  }
  return tried
}
