// APPROVE-ALL WINDOW (1.0.67, docs/approve-all.md): the user types `/lean-agent:approve-all 30` in the desk, approves the mod's ONE question, and for that many
// minutes the ROUTINE remote writes of the threads are approved by script. This file: the kinds covered (an allow-list), the command, the question, the signed
// window, its claims. approvealltargets.ts: whose PR / work item / branch, bot commands. approveallrun.ts sends. Unsure = asked, everywhere.
// Two acts of the user open a window, and nothing else does:
//   1. the typed command (typedApproveAll, the desk's own prompt.submit event): the whole prompt is the command, stamped as the person's (humanprompts.ts), and
//      not the FIRST prompt of the process: `claude --bg "<text>"` stamps its argv prompt 'composer' too (seen live, 2.1.355). It only makes a signed offer
//   2. Approve in the offer's exact AskUserQuestion, read from the dialog's own result (bindApproveAllAnswers), within OFFER_MS
// The window's record is written once and never changed (no late write can bring an old one back); a stop, the summary and each claimed write have a key of their
// own, named after the window. Its end is absolute, read against the clock at every send.
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { isHumanPrompt } from './humanprompts'
import type { ActionKind } from './deskactions'

export const MAX_MINUTES = 480
export const CAP_DEFAULT = 100
export const BY = 'approve-all window'
const KEY = 'approveall.window'
const OFFER = 'approveall.offer'
const LATE = 'approveall.late'
export const OFFER_MS = 5 * 60_000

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
// the texts a request would post, for the lint and the bot check
const TEXT_KEY = /^(?:body|title|description|acceptanceCriteria|reproSteps)$/
export function textsOf(params: P): string[] {
  return [...Object.entries(params).filter(([k]) => TEXT_KEY.test(k)), ...Object.entries(obj(params.fields)).filter(([k]) => !/(?:assignedto|state|iteration|iterationpath|area|areapath)$/i.test(k))].map(([, v]) => v).filter((v): v is string => typeof v === 'string')
}

// ---- the window
export type Win = { id: string; start: number; until: number; minutes: number; cap: number; pins: Record<string, string> /* project -> its repository when the window opened (approvealltargets.ts originPins) */ }
const winText = (w: Win): string => `approve-all\n${w.id}\n${w.start}\n${w.until}\n${w.minutes}\n${w.cap}\n${JSON.stringify(w.pins)}`
const num = (...v: unknown[]) => v.every(Number.isFinite)
let seq = 0

// the stored window when its signature holds, live or over; an edited or unsigned one is none
async function stored(h: Host): Promise<Win | null> {
  const v = (await h.store.get(KEY).catch(() => null)) as (Win & { sig?: unknown }) | null
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !num(v.start, v.until, v.minutes, v.cap) || typeof v.sig !== 'string') return null
  const w: Win = { id: v.id, start: v.start, until: v.until, minutes: v.minutes, cap: v.cap, pins: v.pins ?? {} }
  const want = await macOf(h, winText(w), false).catch(() => '')
  return want && want === v.sig && w.until - w.start <= MAX_MINUTES * 60_000 ? w : null
}
// why the window is over before its time; an unreadable mark counts (never a send on a guess)
async function stopOf(h: Host, id: string): Promise<string | null> {
  try {
    const by = await h.store.get(`approveall.stop.${id}`)
    return typeof by === 'string' ? by : (await h.store.get(`approveall.told.${id}`)) ? 'over' : null
  } catch {
    return 'the stop mark cannot be read'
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
export async function capOf(h: Host): Promise<number> {
  const cfg = await readJson<any>(h, `${leanDir(await homeDir(h))}/config.json`, null).catch(() => null)
  const v = cfg?.actions?.approveAllMax ?? cfg?.['actions.approveAllMax']
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? Math.min(v, 1000) : CAP_DEFAULT
}

// ---- the claims: one store key per send, numbered 1, 2, 3 ..., taken BEFORE the send with "write only when unset", so two sessions never share a number.
// A claim counts all writes up to its own number: whoever passes the cap is refused, whatever the order
export type Claim = { n: number; id: string; thread: string; what: string; writes: number; ts: number }
export type Done = { ok: boolean; result: string; ts: number }
const cKey = (win: string, n: number) => `approveall.c.${win}.${n}`
const rKey = (win: string, n: number) => `approveall.r.${win}.${n}`
const claimText = (win: string, c: Claim): string => `approve-all-claim\n${win}\n${c.n}\n${c.id}\n${c.thread}\n${c.writes}\n${c.ts}`
// null = a claim is edited or cannot be read: the cap counts as reached
async function claims(h: Host, win: string, upTo = Infinity): Promise<Claim[] | null> {
  const out: Claim[] = []
  try {
    for (let n = 1; n <= upTo; n++) {
      const c = (await h.store.get(cKey(win, n))) as (Claim & { sig?: string }) | null | undefined
      if (c === undefined || c === null) return out
      if (c.n !== n || !num(c.writes, c.ts) || c.writes < 1 || c.sig !== (await macOf(h, claimText(win, c), false))) return null
      out.push(c)
    }
    return out
  } catch {
    return null
  }
}
const sum = (cs: Claim[] | null): number => (cs ? cs.reduce((n, c) => n + c.writes, 0) : Infinity)
export const usedOf = async (h: Host, w: Win): Promise<number> => Math.min(sum(await claims(h, w.id)), w.cap)
// the number of the claim, or why there is none. `win`: the window the caller looked at: another one since then is refused
export async function claimWrites(h: Host, win: string, ts: number, c: { id: string; thread: string; what: string; writes: number }): Promise<{ n: number } | { why: string }> {
  const w = await liveWindow(h)
  if (!w || w.id !== win || ts < w.start) return { why: 'the window is over' }
  const full = { why: `the window's limit of ${w.cap} writes is reached` }
  const have = await claims(h, win)
  if (!have || !h.store.add || sum(have) + c.writes > w.cap) return full
  for (let n = have.length + 1; n <= have.length + 50; n++) {
    const rec: Claim = { ...c, what: c.what.replace(/\s+/g, ' ').slice(0, 200), n, ts: await h.clock.now() }
    if (!(await h.store.add(cKey(win, n), { ...rec, sig: await macOf(h, claimText(win, rec), true) }))) continue
    if (sum(await claims(h, win, n)) > w.cap) {
      await finishClaim(h, win, n, false, 'not sent: the limit of writes was reached')
      return full
    }
    return (await liveWindow(h))?.id === win ? { n } : (await finishClaim(h, win, n, false, 'not sent: the window ended'), { why: 'the window is over' })
  }
  return full
}
export const finishClaim = (h: Host, win: string, n: number, ok: boolean, result: string): Promise<void> =>
  h.clock.now().then(ts => h.store.set(rKey(win, n), { ok, result: result.replace(/\s+/g, ' ').slice(0, 160), ts } satisfies Done)).catch(() => undefined)

const hhmm = (ts: number): string => `${new Date(ts).toISOString().slice(11, 16)} UTC`
// 'Approve-all ON: NN min left, K auto-approved' ('' = off)
export async function onLine(h: Host): Promise<string> {
  const w = await liveWindow(h)
  return w ? `Approve-all ON: ${Math.max(1, Math.ceil((w.until - (await h.clock.now())) / 60_000))} min left, ${await usedOf(h, w)} auto-approved` : ''
}
export async function windowLine(h: Host): Promise<string> {
  const w = await liveWindow(h)
  return w ? `${await onLine(h)} (until ${hhmm(w.until)}, at most ${w.cap} writes). Routine writes on the threads' own PRs and work items, asked for since ${hhmm(w.start)}, go out by themselves; for a green sha reported since then call push directly (no approve-push, no question). What still waits here is asked as always. The user stops it with /lean-agent:approve-all off` : ''
}

// ---- the end: stop (only takes power away: any caller), and ONE summary
export async function stopWindow(h: Host, by: string): Promise<boolean> {
  await h.store.set(OFFER, null).catch(() => undefined) // (a question that still waits is void too)
  const w = await liveWindow(h)
  if (w) await h.store.set(`approveall.stop.${w.id}`, by)
  return !!w
}
const LINES = 40
const LATE_MS = 10 * 60_000
type Late = { win: string; n: number; line: string; at: number }
const rowText = (c: Claim): string => `${hhmm(c.ts)} ${c.thread} ${c.what}`
const doneOf = async (h: Host, win: string, n: number): Promise<Done | null> => ((await h.store.get(rKey(win, n)).catch(() => null)) as Done | null) ?? null
const doneText = (d: Done): string => (d.ok ? d.result || 'sent' : `NOT sent or failed: ${d.result}`)
async function drop(h: Host, win: string, n: number): Promise<void> {
  for (const k of [cKey(win, n), rKey(win, n)]) await h.store.del?.(k).catch(() => undefined)
}
// the summary of a window that is over, given once ('' = none is over, or it was told). A write still on its way is listed as in progress and told by lateLines
export async function takeSummary(h: Host): Promise<string> {
  const w = await stored(h)
  if (!w || (await liveWindow(h))) return ''
  const by = await stopOf(h, w.id)
  if (by === 'over' || !h.store.add || !(await h.store.add(`approveall.told.${w.id}`, true))) return ''
  const cs = (await claims(h, w.id)) ?? []
  const rows: string[] = []
  const late: Late[] = []
  let [ok, bad] = [0, 0]
  for (const c of cs) {
    const d = await doneOf(h, w.id, c.n)
    if (d) d.ok ? ok++ : bad++
    else late.push({ win: w.id, n: c.n, line: rowText(c), at: await h.clock.now() })
    if (rows.length < LINES) rows.push(`- ${rowText(c)}: ${d ? doneText(d) : 'in progress'}`)
    if (d) await drop(h, w.id, c.n)
  }
  const prev = await h.store.get(LATE).catch(() => null)
  if (late.length) await h.store.set(LATE, [...(Array.isArray(prev) ? prev : []), ...late])
  return [`Approve-all ended (${by ? `stopped: ${by}` : `its ${w.minutes} min are over`}). ${ok} request${ok === 1 ? '' : 's'} sent${bad ? `, ${bad} not sent or failed` : ''}${late.length ? `, ${late.length} in progress (told when done)` : ''}. Every write is asked again.`, ...rows, ...(cs.length > LINES ? [`... ${cs.length - LINES} more (each thread's history.jsonl)`] : [])].join('\n')
}
// the writes a summary called "in progress" that ended since (or never said how, for 10 minutes)
export async function lateLines(h: Host): Promise<string> {
  const v = await h.store.get(LATE).catch(() => null)
  const all = Array.isArray(v) ? (v as Late[]) : []
  if (!all.length) return ''
  const now = await h.clock.now()
  const out: string[] = []
  const keep: Late[] = []
  for (const x of all) {
    const d = await doneOf(h, x.win, x.n)
    if (!d && now - x.at < LATE_MS) keep.push(x)
    else {
      out.push(`- ${x.line}: ${d ? doneText(d) : 'its outcome is not known: check the target'}`)
      await drop(h, x.win, x.n)
    }
  }
  if (out.length) await h.store.set(LATE, keep)
  return out.length ? `Approve-all, writes that were in progress when it ended:\n${out.join('\n')}` : ''
}

// ---- the question. An offer is signed, single use, valid OFFER_MS; only typedApproveAll makes one
type Offer = { id: string; minutes: number; cap: number; exp: number }
const offerText = (o: Offer): string => `approve-all-offer\n${o.id}\n${o.minutes}\n${o.cap}\n${o.exp}`
async function offerOf(h: Host): Promise<Offer | null> {
  const v = (await h.store.get(OFFER).catch(() => null)) as (Offer & { sig?: unknown }) | null
  if (!v || typeof v.id !== 'string' || !num(v.minutes, v.cap, v.exp) || (await h.clock.now()) > v.exp) return null
  const o: Offer = { id: v.id, minutes: v.minutes, cap: v.cap, exp: v.exp }
  const want = await macOf(h, offerText(o), false).catch(() => '')
  return want && want === v.sig ? o : null
}
export const COVERED = "On the threads' own PRs and work items (or ones you created), in the project's own repo: PR comments, replies and thread status, work item create / update / comment / link, PR title and description, a pipeline or workflow run of the thread's own branch without parameters, and a push of a fully green reviewed commit with its PR."
async function questionOf(h: Host, o: Offer): Promise<{ question: string; header: string; multiSelect: false; options: { label: string; description: string }[] }> {
  const code = (await macOf(h, `code\n${offerText(o)}`, false)).slice(0, 12)
  return {
    question: `Send the threads' routine remote writes WITHOUT asking you for ${o.minutes} minutes from your answer, at most ${o.cap} writes? ${COVERED} You will not see the texts before they go out. Everything else is still asked. [approve-all ${o.id}, check ${code}]`,
    header: 'Approve all',
    multiSelect: false,
    options: [
      { label: 'Approve', description: `on for ${o.minutes} minutes; stop it at any time with Stop in the pane or by typing revoke` },
      { label: 'Not now', description: 'nothing changes: every write is asked' },
    ],
  }
}
type Q = { question?: unknown }
// key order aside, the same value
const flat = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
// called by the desk's AskUserQuestion hook with the dialog's own result (register.tsx), never by a tool. Only the option Approve itself counts, no typed text
export async function bindApproveAllAnswers(h: Host, questions: unknown, answers: unknown, pins: () => Promise<Record<string, string>>): Promise<string[]> {
  const given = obj(answers)
  const notes: string[] = []
  for (const q of Array.isArray(questions) ? (questions as Q[]) : []) {
    const text = typeof q?.question === 'string' ? q.question : ''
    const id = /\[approve-all (aa\d+-\d+), check [0-9a-f]{12}\]/.exec(text)?.[1]
    if (!id) continue
    const no = (why: string) => void notes.push(`approve-all is NOT on: ${why}. The user types the command again for a new question`)
    const o = await offerOf(h)
    if (!o || o.id !== id) { no('the question expired or was answered already'); continue }
    const c = await questionOf(h, o)
    // (the whole object, alone: no other header, preview or extra key)
    if ((questions as Q[]).length !== 1 || flat({ multiSelect: false, ...q }) !== flat(c)) { no('the question the user saw was not the exact one'); continue }
    const ans = given[text]
    if (typeof ans !== 'string' || !ans.trim()) continue // (dismissed: the offer stands until it expires)
    await h.store.set(OFFER, null) // (single use; a failure throws: nothing opens)
    if (ans !== 'Approve') { no(ans === 'Not now' ? 'the user chose Not now' : 'only the option Approve turns it on'); continue }
    await stopWindow(h, 'the user started a new window')
    const old = await takeSummary(h)
    const now = await h.clock.now()
    const w: Win = { id: o.id, start: now, until: now + o.minutes * 60_000, minutes: o.minutes, cap: o.cap, pins: await pins() }
    const sig = await macOf(h, winText(w), true)
    if (!sig) { no('no key to sign the window with'); continue }
    await h.store.set(KEY, { ...w, sig })
    notes.push(`approve-all: ON for ${o.minutes} min, until ${hhmm(w.until)}, at most ${o.cap} writes. For requests made from now on. ${COVERED} For such a push call push directly: no approve-push, no question. Ask what action-list still shows and what the mod refuses, as always. Tell the user it is on and how to stop it: /lean-agent:approve-all off, or any revoke.${old ? `\n${old}` : ''}`)
  }
  return notes
}

// ---- the typed command. null = the prompt is not this command (nothing was looked at); else the line for the desk
const NAME = 'lean-agent:approve-all'
const CMD = /^\/lean-agent:approve-all(?:\s+([\s\S]*))?$/
const USAGE = `/${NAME} <minutes, at most ${MAX_MINUTES}> | off (no argument: the status)`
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
  if (o.first) return say(`NOT changed: this is the first message of this session's process, and a script can start a session with a first message. Tell the user to type the same command once more. ${await status()}`)
  const now = await h.clock.now()
  const offer: Offer = { id: `aa${now}-${++seq}`, minutes: Math.min(Number(n[1]), MAX_MINUTES), cap: await capOf(h), exp: now + OFFER_MS }
  const sig = await macOf(h, offerText(offer), true)
  if (!sig) return say('NOT changed: no key to sign the question with')
  await h.store.set(OFFER, { ...offer, sig })
  return say(`NOT on yet: it needs the user's Approve${Number(n[1]) > MAX_MINUTES ? ` (they asked for ${n[1]} minutes: the limit is ${MAX_MINUTES}; say so)` : ''}. Ask now with ONE AskUserQuestion call carrying exactly this question (valid ${OFFER_MS / 60_000} minutes; never answer for them): ${JSON.stringify([await questionOf(h, offer)])}`)
}

// A model never sends the command anywhere it could come back as somebody's message: a scheduled or sent message, a new session, a shell that starts one. null = fine
const CARRIERS = /send_?later|send_?message|spawn_?task|trigger|create_session|schedule|cron|wake_?up|^Skill$/i
// a shell segment that runs claude, also behind env settings and wrappers with their options (/usr/bin/timeout -s KILL 5 claude, bash -c "claude ...")
const WRAPS = /^(?:[A-Za-z_]\w*=.*|nohup|timeout|env|exec|command|sudo|setsid|nice|time|xargs|then|do|else|if|while|until|[!{]|(?:ba|z|da)?sh|-.*|\d+(?:\.\d+)?\w?)$/
function startsClaude(seg: string): boolean {
  let opt = false // (the word after an option may be its argument)
  for (const w of seg.split(/[\s"'$\\]+/).filter(Boolean)) {
    const b = w.slice(w.lastIndexOf('/') + 1)
    if (/^claude(?![\w-])/.test(b)) return true
    if (!opt && !WRAPS.test(w) && !WRAPS.test(b)) return false
    opt = w.startsWith('-')
  }
  return false
}
export function carriesCommand(e: unknown): string | null {
  const x = e as { tool?: unknown; action?: unknown; command?: unknown } | null
  const tool = String(x?.tool ?? '')
  if (!(CARRIERS.test(tool) || (/lean_thread$/.test(tool) && x?.action === 'schedule') || (tool === 'Bash' && String(x?.command).split(/[;&|()\n`]/).some(startsClaude)))) return null
  return JSON.stringify(x).includes(`/${NAME}`) || (tool === 'Skill' && JSON.stringify(x).includes(NAME)) ? `lean-agent: only the user types /${NAME} (in the desk's chat box): a tool call that carries it is refused` : null
}
