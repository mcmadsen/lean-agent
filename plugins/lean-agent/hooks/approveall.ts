// APPROVE-ALL WINDOW (1.0.67, docs/approve-all.md): the user types `/lean-agent:approve-all 30` in the desk and, for that many minutes, the ROUTINE remote
// writes of the threads are approved by script. This file: what is covered (an allow-list), the typed command, the signed window. The sending is approveallrun.ts.
// ONLY typedApproveAll opens a window, and only from the desk's own prompt.submit event:
//   * the whole prompt is the command (nothing before or after it: text the mod, a report or a comment wrote never is)
//   * the engine stamped it as the person's (humanprompts.ts isHumanPrompt); a relay, a wake, a plugin's prompt, `claude -p` are not
//   * it is not the FIRST prompt of this process: `claude --bg "<text>"` (and a --bg --resume) stamps its argv prompt 'composer' too (seen live, 2.1.355)
// The window is signed (macOf), its end is absolute, read against the clock at every send; a stop is a key of its own, so a late count never revives it.
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { isHumanPrompt } from './humanprompts'
import type { ActionKind } from './deskactions'

export const MAX_MINUTES = 480
export const CAP_DEFAULT = 100
export const BY = 'approve-all window'
const KEY = 'approveall.window'
const STOPPED = 'approveall.stopped'
const SENT = 'approveall.sent'

// ---- what is covered. A kind that is not 'covered' here is ASKED (the lookup is `=== 'covered'`); approveall.test.ts holds the same table by hand
export const KIND_CLASS: Record<ActionKind, 'covered' | 'asked' | 'items'> = {
  'ado-pr-reply': 'covered', 'ado-pr-thread-status': 'covered', 'ado-pr-comment': 'covered', 'gh-pr-comment': 'covered', 'gh-pr-review-comment': 'covered', 'gh-pr-thread-resolve': 'covered',
  'ado-workitem-comment': 'covered', 'ado-workitem-update': 'covered', 'ado-workitem-create': 'covered', 'ado-workitem-relation': 'covered', 'ado-pr-workitem-link': 'covered',
  'ado-pr-update': 'covered', 'ado-pipeline-run': 'covered', 'gh-workflow-run': 'covered',
  'ado-pr-vote': 'asked', 'gh-pr-review': 'asked', 'ado-pr-reviewer': 'asked', 'ado-pr-label': 'asked', 'ado-pr-policy-queue': 'asked', 'ado-pr-workitem-unlink': 'asked',
  'gh-issue-create': 'asked', 'git-branch-at': 'asked', 'schedule-confirm': 'asked', 'worktree-setup': 'asked',
  batch: 'items', // every item is looked at
}
type P = Record<string, unknown>
const PR_TEXT = ['org', 'project', 'repo', 'pr', 'title', 'description']
const obj = (v: unknown): P => (v && typeof v === 'object' && !Array.isArray(v) ? (v as P) : {})
// null = covered; else why it is asked
export function askedWhy(kind: string, params: P): string | null {
  const c = Object.prototype.hasOwnProperty.call(KIND_CLASS, kind) ? KIND_CLASS[kind as ActionKind] : undefined
  if (c === 'items') {
    const items = Array.isArray(params.items) ? (params.items as { kind?: unknown; params?: unknown }[]) : []
    if (!items.length) return 'an empty batch'
    for (const it of items) {
      const why = it?.kind === 'batch' ? 'a batch in a batch' : askedWhy(String(it?.kind), obj(it?.params))
      if (why) return why
    }
    return null
  }
  if (c !== 'covered') return `${kind} is always asked`
  if (kind === 'ado-pr-update') {
    const other = Object.keys(params).filter(k => params[k] !== undefined && !PR_TEXT.includes(k))
    if (other.length) return `a PR update of ${other.join(', ')} is always asked (only title and description are covered)`
  }
  if (kind === 'ado-workitem-relation' && params.replace !== undefined && params.replace !== false) return 'replacing a parent link removes the old one: always asked'
  if (kind === 'ado-workitem-update') {
    if (params.parent !== undefined) return 'a new parent removes the old parent link: always asked'
    for (const [k, v] of [...Object.entries(params), ...Object.entries(obj(params.fields))]) if (/^(?:system\.)?state$/i.test(k) && /^(?:removed|deleted)$/i.test(String(v).trim())) return 'moving a work item to Removed is always asked'
  }
  return null
}
// the texts a request would post, for the lint (approveallrun.ts)
const TEXT_KEY = /^(?:body|title|description|acceptanceCriteria|reproSteps)$/
export function textsOf(kind: string, params: P): string[] {
  const all = kind === 'batch' && Array.isArray(params.items) ? (params.items as { params?: unknown }[]).map(x => obj(x?.params)) : [params]
  return all.flatMap(p => [...Object.entries(p).filter(([k]) => TEXT_KEY.test(k)).map(([, v]) => v), ...Object.values(obj(p.fields))]).filter((v): v is string => typeof v === 'string')
}

// ---- the window
export type Win = { id: string; start: number; until: number; minutes: number; cap: number; used: number }
const winText = (w: Win): string => `approve-all\n${w.id}\n${w.start}\n${w.until}\n${w.minutes}\n${w.cap}\n${w.used}`
let seq = 0
let gate: Promise<unknown> = Promise.resolve()
const locked = <T>(f: () => Promise<T>): Promise<T> => { const r = gate.then(f, f); gate = r.catch(() => undefined); return r }

async function put(h: Host, w: Win): Promise<boolean> {
  const sig = await macOf(h, winText(w), true)
  if (!sig) return false
  await h.store.set(KEY, { ...w, sig })
  return true
}
// the stored window when its signature holds, live or over; an edited or unsigned one is none
async function stored(h: Host): Promise<Win | null> {
  const v = (await h.store.get(KEY).catch(() => null)) as (Win & { sig?: unknown }) | null
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || ![v.start, v.until, v.minutes, v.cap, v.used].every(Number.isFinite) || typeof v.sig !== 'string') return null
  const w: Win = { id: v.id, start: v.start, until: v.until, minutes: v.minutes, cap: v.cap, used: v.used }
  const want = await macOf(h, winText(w), false).catch(() => '')
  return want && want === v.sig && w.until - w.start <= MAX_MINUTES * 60_000 ? w : null
}
async function stopOf(h: Host, id: string): Promise<string | null> {
  try {
    const s = (await h.store.get(STOPPED)) as { id?: unknown; by?: unknown } | null
    return s && s.id === id ? String(s.by ?? 'stopped') : null
  } catch {
    return 'the stop mark cannot be read' // (never a send on a guess)
  }
}
export async function liveWindow(h: Host): Promise<Win | null> {
  const w = await stored(h)
  if (!w || (await stopOf(h, w.id)) !== null) return null
  const now = await h.clock.now()
  return now >= w.start && now < w.until ? w : null
}
// does the live window reach a request made at `ts`? (made before it started: no)
export const windowCovers = async (h: Host, ts: number): Promise<boolean> => { const w = await liveWindow(h); return !!w && ts >= w.start }

// takes `writes` of the cap at the moment of the send; false = over, stopped, too old a request, or the cap is reached
export const takeWrites = (h: Host, ts: number, writes: number): Promise<boolean> =>
  locked(async () => {
    const w = await liveWindow(h)
    if (!w || ts < w.start || w.used + writes > w.cap) return false
    return put(h, { ...w, used: w.used + writes })
  })
export async function capOf(h: Host): Promise<number> {
  const cfg = await readJson<any>(h, `${leanDir(await homeDir(h))}/config.json`, null).catch(() => null)
  const v = cfg?.actions?.approveAllMax ?? cfg?.['actions.approveAllMax']
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? Math.min(v, 1000) : CAP_DEFAULT
}

// ---- what went out
export type SentRow = { win: string; ts: number; thread: string; id: string; what: string; ok: boolean; result: string }
export async function sentRows(h: Host, win: string): Promise<SentRow[]> {
  const v = await h.store.get(SENT).catch(() => null)
  return (Array.isArray(v) ? (v as SentRow[]) : []).filter(x => x && x.win === win && typeof x.what === 'string')
}
export const noteSent = (h: Host, row: Omit<SentRow, 'win' | 'ts'>): Promise<void> =>
  locked(async () => {
    const w = await stored(h)
    if (w) await h.store.set(SENT, [...(await sentRows(h, w.id)), { ...row, what: row.what.slice(0, 200), result: row.result.replace(/\s+/g, ' ').slice(0, 160), win: w.id, ts: await h.clock.now() }].slice(-1000))
  })

const hhmm = (ts: number): string => `${new Date(ts).toISOString().slice(11, 16)} UTC`
export const minutesLeft = (w: Win, now: number): number => Math.max(1, Math.ceil((w.until - now) / 60_000))
export const onLine = (w: Win, now: number): string => `Approve-all ON: ${minutesLeft(w, now)} min left, ${w.used} auto-approved`
// the pane's and action-list's line
export async function windowLine(h: Host): Promise<string> {
  const w = await liveWindow(h)
  return w ? `${onLine(w, await h.clock.now())} (until ${hhmm(w.until)}, at most ${w.cap} writes). Routine writes of requests made since ${hhmm(w.start)} go out by themselves; for a green sha reported since then call push directly (no approve-push, no question). What still waits here is asked as always. The user stops it with /lean-agent:approve-all off` : ''
}

// ---- the end: stop (only takes power away: any caller), and ONE summary
export async function stopWindow(h: Host, by: string): Promise<boolean> {
  const w = await liveWindow(h)
  if (w) await h.store.set(STOPPED, { id: w.id, by })
  return !!w
}
const LINES = 40
// the summary of a window that is over, given once ('' = none is over, or it was told)
// `graceMs`: a send another session started just before the end still gets its line
export const takeSummary = (h: Host, graceMs = 0): Promise<string> =>
  locked(async () => {
    const w = await stored(h)
    if (!w || (await liveWindow(h))) return ''
    const by = await stopOf(h, w.id)
    if (!by && (await h.clock.now()) < w.until + graceMs) return ''
    const sent = await sentRows(h, w.id)
    await h.store.set(KEY, null)
    const bad = sent.filter(s => !s.ok).length
    const rows = sent.slice(0, LINES).map(s => `- ${hhmm(s.ts)} ${s.thread} ${s.what}: ${s.ok ? s.result || 'sent' : `FAILED: ${s.result}`}`)
    return [`Approve-all ended (${by ? `stopped: ${by}` : `its ${w.minutes} min are over`}). ${sent.length - bad} request${sent.length - bad === 1 ? '' : 's'} sent (${w.used} of ${w.cap} writes)${bad ? `, ${bad} not sent or failed` : ''}. Every write is asked again.`, ...rows, ...(sent.length > LINES ? [`... ${sent.length - LINES} more (each thread's history.jsonl)`] : [])].join('\n')
  })

// ---- the typed command. null = the prompt is not this command (nothing was looked at); else the line for the desk
const CMD = /^\/lean-agent:approve-all(?:\s+([\s\S]*))?$/
const USAGE = `/lean-agent:approve-all <minutes, at most ${MAX_MINUTES}> | off (no argument: the status)`
export async function typedApproveAll(h: Host, e: unknown, o: { role: string; inApp: boolean; first: boolean }): Promise<string | null> {
  const x = e as { text?: unknown; agentId?: unknown } | null
  const m = typeof x?.text === 'string' ? CMD.exec(x.text.trim()) : null
  if (!m) return null
  const say = (s: string) => `[lean-agent] approve-all: ${s}`
  const arg = (m[1] ?? '').trim().toLowerCase()
  const status = async (): Promise<string> => (await windowLine(h)) || `off. Every remote write is asked. ${USAGE}`
  if (x!.agentId || !isHumanPrompt(e, o.inApp)) return say(`NOT changed: this text was not typed by the user in the chat box (a relayed, scheduled or scripted message never turns it on). ${await status()}`)
  if (o.role !== 'desk') return say('NOT changed: it works only in the desk session: tell the user to type it there')
  if (!arg) return say(await status())
  if (arg === 'off' || arg === 'stop') {
    const was = await stopWindow(h, 'the user typed off')
    return say((await takeSummary(h)) || (was ? 'off' : 'it was off already'))
  }
  const n = /^(\d{1,6})\s*(?:m|min|mins|minutes?)?$/.exec(arg)
  if (!n || Number(n[1]) < 1) return say(`NOT changed: "${arg.slice(0, 40)}" is no number of minutes. ${USAGE}. ${await status()}`)
  if (o.first) return say(`NOT turned on: this is the first message of this session's process, and a script can start a session with a first message. Tell the user to type the same command once more. ${await status()}`)
  const minutes = Math.min(Number(n[1]), MAX_MINUTES)
  await stopWindow(h, 'the user started a new window')
  const old = await takeSummary(h)
  const now = await h.clock.now()
  const w: Win = { id: `aa${now}-${++seq}`, start: now, until: now + minutes * 60_000, minutes, cap: await capOf(h), used: 0 }
  if (!(await put(h, w))) return say('NOT turned on: no key to sign the window with')
  await h.store.set(SENT, [])
  return [
    say(`ON for ${minutes} min, until ${hhmm(w.until)}${Number(n[1]) > MAX_MINUTES ? ` (you asked for ${n[1]}: the limit is ${MAX_MINUTES})` : ''}, at most ${w.cap} writes.`),
    'Sent without a question, for requests made from now on: PR comments, replies, thread status; work item create, update, comment, link; PR title and description; pipeline and workflow runs; a push (with its PR) of a sha with a full green review: call push directly, no approve-push, no question.',
    'Still asked: requests that already wait, merge, votes and review verdicts, reviewers, labels, unlink and delete, a push the mod refuses, public issues, settings, rules, schedules, worktree setup, expensive models. Claude Code\'s own permission prompts are not affected.',
    'Stop: /lean-agent:approve-all off, the pane\'s Stop button, or "revoke all approvals".',
    ...(old ? [old] : []),
  ].join('\n')
}
