// THE ONCE-A-DAY CLEANUP QUESTION (1.0.52, docs/cleanup.md "The daily question"). lean-agent asks whether to clean up instead of waiting until the user thinks of it
// or a limit is hit: ONE question a day, at the desk's first quiet moment, only when there is something to clean, with one choice per group:
//   memory (rules of closed threads, expired rules, duplicates, unconfirmed old candidates) · worktrees (the ones the dry run marks safe, and leftover folders) ·
//   local branches whose remote branch is gone · finished threads that are still open.
// Counting, candidate lists and the removal are scripts (cleanscan.ts); no model turn is used for them. The desk's model only shows the question (AskUserQuestion).
//   * The day's state (last asked, snoozed until, the question that waits) is in the mod's own store, signed with the mod's key: a session cannot edit it, and a
//     record that does not verify is ignored. Config: `cleanup.ask` (false = never asks), `cleanup.askDays` (days between two questions).
//   * Nothing is removed without the answer. The answer is read from the dialog's own RESULT by bindCleanAnswers (the desk's AskUserQuestion hook calls it, and
//     nothing else does; a spec reads the sources to keep it so). A thread, a subagent or the desk's model cannot answer: an `answers` field in the call is refused
//     by the hook, and only the question the mod wrote (its id and check code) is recognised.
//   * "Not today" in any of the questions = nothing is removed and the question is not asked again until the next day (one press).
//   * What a yes removes is what the SAME rules find now AND was offered: memory retire and the closing of threads run in the mod, the worktrees (resumable steps,
//     worktreeremove.ts) and the branches (git branch -d, never -D) in a background job.
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { sha256 } from './sha'
import { GROUP_KEYS, countOf, emptyScan, finishedOpenThreads, memoryWords, scanMemory, totalOf } from './cleanscan'
import type { GroupKey, Offered, Scan } from './cleanscan'
import { fmtKb } from './worktreeprune'
import { bindMemFullAnswers } from './memoryfull'

export const KEY = 'cleanask.state'
export const YES = 'Clean up'
export const KEEP = 'Keep'
export const NOT_TODAY = 'Not today'
const DAY_MS = 86_400_000

// ---- config -----------------------------------------------------------------------------------------------------------------------------------
export type AskCfg = { on: boolean; days: number }
export async function askConfig(h: Host, home: string): Promise<AskCfg> {
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const get = (k: string): unknown => cfg?.[`cleanup.${k}`] ?? cfg?.cleanup?.[k]
  const a = get('ask')
  const t = typeof a === 'string' ? a.trim().toLowerCase() : a
  const d = Number(get('askDays'))
  return { on: !(a === false || t === 'false' || t === 'off' || t === 'no'), days: Number.isFinite(d) && d >= 1 ? Math.min(30, Math.floor(d)) : 1 }
}

// ---- days (the user's own calendar day) -------------------------------------------------------------------------------------------------------
const pad = (n: number): string => String(n).padStart(2, '0')
export const dayKey = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
export const nextMidnight = (ms: number): number => { const d = new Date(ms); d.setHours(24, 0, 0, 0); return d.getTime() }
const dayNum = (key: string): number => { const [y = 0, m = 1, d = 1] = key.split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS) }

// ---- the signed state ---------------------------------------------------------------------------------------------------------------------------
export type Offer = { id: string; code: string; at: number; exp: number; reason: 'daily' | 'scope-full' | 'thread-closed'; scan: Scan; groups: GroupKey[]; note?: string }
export type State = { v: 1; lastDay?: string; lastAsk?: number; snoozeUntil?: number; offer?: Offer; run?: Offered } // run: a yes whose job could not start yet (another job holds the lock): started by the tick
const message = (json: string): string => `cleanask.state\n${json}`
export async function readState(h: Host): Promise<State> {
  const raw = (await h.store.get(KEY).catch(() => null)) as { s?: unknown; mac?: unknown } | null
  if (!raw || typeof raw.s !== 'string' || typeof raw.mac !== 'string') return { v: 1 }
  const want = await macOf(h, message(raw.s), false).catch(() => '')
  if (!want || want !== raw.mac) return { v: 1 } // unsigned, or edited: ignored
  try {
    const s = JSON.parse(raw.s)
    return s && typeof s === 'object' && s.v === 1 ? (s as State) : { v: 1 }
  } catch {
    return { v: 1 }
  }
}
async function writeState(h: Host, st: State): Promise<void> {
  const s = JSON.stringify(st)
  await h.store.set(KEY, { s, mac: await macOf(h, message(s), true) })
}
let chain: Promise<unknown> = Promise.resolve()
const exclusive = <T>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p }
export const resetCleanAsk = (): void => { chain = Promise.resolve() }

// ---- the gate: is a question due now? -------------------------------------------------------------------------------------------------------------
export type Gate = { due: boolean; why: string }
export async function gate(h: Host, now?: number): Promise<Gate> {
  const t = now ?? (await h.clock.now())
  const cfg = await askConfig(h, await homeDir(h))
  if (!cfg.on) return { due: false, why: 'off (cleanup.ask is false)' }
  const st = await readState(h)
  if (st.snoozeUntil && st.snoozeUntil > t) return { due: false, why: 'snoozed: "Not today" holds until tomorrow' }
  if (st.offer && st.offer.exp > t) return { due: false, why: `question ${st.offer.id} waits for the user's answer` }
  if (st.lastDay && dayNum(dayKey(t)) - dayNum(st.lastDay) < cfg.days) return { due: false, why: st.lastDay === dayKey(t) ? 'asked or checked today' : `asked ${st.lastDay} (every ${cfg.days} days)` }
  return { due: true, why: 'due' }
}
// a scan that found nothing uses up the day: nothing is scanned again before tomorrow
export async function markChecked(h: Host): Promise<void> {
  await exclusive(async () => { const st = await readState(h); await writeState(h, { ...st, lastDay: dayKey(await h.clock.now()) }) })
}
export async function snooze(h: Host): Promise<void> {
  await exclusive(async () => {
    const now = await h.clock.now()
    const st = await readState(h)
    await writeState(h, { ...st, offer: undefined, lastDay: dayKey(now), lastAsk: now, snoozeUntil: nextMidnight(now) })
  })
}

// ---- the question ----------------------------------------------------------------------------------------------------------------------------
const TITLE: Record<GroupKey, string> = { memory: 'Memory', worktrees: 'Worktrees', branches: 'Branches', threads: 'Threads' }
export type Q = { question: string; header: string; multiSelect: false; options: { label: string; description: string }[] }
const ITEMS_SHOWN = 5
const itemsShown = (m: Scan['memory']): string => { const l = (m.items?.length === m.ids.length ? m.items : m.ids) ?? []; return `${l.slice(0, ITEMS_SHOWN).join('; ')}${l.length > ITEMS_SHOWN ? `; +${l.length - ITEMS_SHOWN} more` : ''}` }
const shown = (ids: string[], n = 6): string => `${ids.slice(0, n).join(', ')}${ids.length > n ? `, +${ids.length - n}` : ''}`
export function questionsOf(o: Offer): Q[] {
  const tag = `[cleanup ${o.id} ${o.code}]`
  const s = o.scan
  const opts = (yes: string): Q['options'] => [{ label: YES, description: yes }, { label: KEEP, description: 'leave this group as it is' }, { label: NOT_TODAY, description: 'remove nothing; ask again tomorrow' }]
  const text: Record<GroupKey, () => { q: string; yes: string }> = {
    memory: () => ({ q: `Memory: retire ${s.memory.ids.length} items (${memoryWords(s.memory.counts)}): ${itemsShown(s.memory)}? ${tag}`, yes: 'retire exactly these items in one go (they stay in the retired list)' }),
    worktrees: () => {
      const kb = [...s.worktrees.items, ...s.worktrees.folders].reduce((n, x) => n + (x.kb ?? 0), 0)
      return { q: `Worktrees: remove ${s.worktrees.items.length} the dry run marks safe and ${s.worktrees.folders.length} leftover folders${kb ? ` (${fmtKb(kb)})` : ''}? ${tag}`, yes: 'removed in resumable steps in the background; branches are kept; anything dirty or in use stays' }
    },
    branches: () => ({ q: `Branches: delete ${s.branches.length} local branches whose remote branch is gone? ${tag}`, yes: 'git branch -d: only branches git sees as merged go, the others stay' }),
    threads: () => ({ q: `Threads: close ${s.threads.length} finished threads that are still open (${shown(s.threads)})? ${tag}`, yes: 'closes them like "close tN" (the notes and the branch stay)' }),
  }
  return o.groups.filter(g => countOf(s, g) > 0).map(g => { const t = text[g](); return { question: t.q, header: TITLE[g], multiSelect: false as const, options: opts(t.yes) } })
}
export function askLine(o: Offer): string {
  const qs = questionsOf(o)
  const why = o.reason === 'daily' ? 'The daily cleanup question is due (the desk is quiet).' : o.reason === 'scope-full' ? `A memory add was refused because a scope is full: ${o.note ?? ''}` : `A thread was closed: ${o.note ?? ''}`
  return `${why} Ask the USER now with ONE AskUserQuestion call carrying exactly these ${qs.length} question(s), the text, header and options pasted as they are: ${JSON.stringify(qs)}. Nothing is removed unless the user presses ${YES}; never answer for them, never fill in answers, and do not ask again today whatever they press. The mod reads their answer and does the rest (counts, rules and removal are scripts).`
}

// ---- opening an offer -------------------------------------------------------------------------------------------------------------------------
const hex6 = (s: string): string => [...sha256(new TextEncoder().encode(s)).slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 6)
async function open(h: Host, scan: Scan, reason: Offer['reason'], note?: string): Promise<Offer | null> {
  const groups = GROUP_KEYS.filter(g => countOf(scan, g) > 0)
  if (!groups.length) return null
  return exclusive(async () => {
    const now = await h.clock.now()
    const st = await readState(h)
    if (reason !== 'daily' && (!(await askConfig(h, await homeDir(h))).on || (st.snoozeUntil ?? 0) > now)) return null // the off switch and "Not today" hold for these offers too
    if (st.offer && st.offer.exp > now) return st.offer // ONE question: the one that waits is shown again, not a second one
    const id = `c${hex6(`${now}:${groups.join()}:${totalOf(scan)}`).slice(0, 4)}`
    const code = (await macOf(h, `cleanask.code\n${id}`, true)).slice(0, 6)
    const offer: Offer = { id, code, at: now, exp: nextMidnight(now), reason, scan, groups, ...(note ? { note } : {}) }
    await writeState(h, { ...st, offer, ...(reason === 'daily' ? { lastDay: dayKey(now), lastAsk: now } : {}) })
    return offer
  })
}
// the daily one: from a finished scan job
export const offerDaily = (h: Host, scan: Scan): Promise<Offer | null> => open(h, scan, 'daily')
// the memory add that was refused because its scope is full: the candidates of THAT scope, in the same question (the day is not used up)
export async function offerForScope(h: Host, scope: string): Promise<Offer | null> {
  const memory = await scanMemory(h, await homeDir(h), scope)
  if (!memory.ids.length) return null
  return open(h, { ...(await emptyScanAt(h)), memory }, 'scope-full', `${scope} is full, ${memory.ids.length} of its items are cleanup candidates`)
}
// a closed thread: its rules, straight away
export async function offerForThread(h: Host, id: string): Promise<Offer | null> {
  const memory = await scanMemory(h, await homeDir(h), `thread:${id}`)
  if (!memory.ids.length) return null
  return open(h, { ...(await emptyScanAt(h)), memory }, 'thread-closed', `${id} closed, ${memory.ids.length} rule(s) of it are left`)
}
const emptyScanAt = async (h: Host): Promise<Scan> => emptyScan(await h.clock.now())

// ---- the answer (only the desk's AskUserQuestion hook calls this, with the dialog's own RESULT) -----------------------------------------------------
export type Deps = {
  retire: (ids: string[]) => Promise<{ ok: boolean; text: string }>
  close: (id: string) => Promise<{ ok: boolean; text: string }>
  job: (kind: 'cleanrun', args: { offered: Offered }) => Promise<{ text: string; started?: boolean }>
}
const labelOf = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '').trim()
// the full-memory-scope question (memoryfull.ts) is answered through the same dialog hook; the cleanup question below is untouched
export async function bindCleanAnswers(h: Host, asked: unknown, answers: unknown, deps: Deps): Promise<string[]> {
  return [...(await bindMemFullAnswers(h, asked, answers).catch(() => [])), ...(await bindCleanOnly(h, asked, answers, deps))]
}
async function bindCleanOnly(h: Host, asked: unknown, answers: unknown, deps: Deps): Promise<string[]> {
  if (!Array.isArray(asked) || !answers || typeof answers !== 'object') return []
  const st = await readState(h)
  const o = st.offer
  const now = await h.clock.now()
  if (!o || o.exp <= now) return []
  const canon = questionsOf(o)
  // keyed on the offer (its id and check code, the group's header, the exact options) and the real summary of the group (counts and items), not on the words around it: a question with a prefix or suffix still answers the day's offer, one that hides what a Yes removes does not
  const same = (a: any, c: Q) => a && typeof a.question === 'string' && a.question.includes(`[cleanup ${o.id} ${o.code}]`) && a.question.includes(c.question.slice(0, c.question.lastIndexOf(' [cleanup '))) && Array.isArray(a.options) && a.header === c.header && a.multiSelect === false && JSON.stringify(a.options.map((x: any) => [x?.label, x?.description])) === JSON.stringify(c.options.map(x => [x.label, x.description]))
  const seen = canon.map(c => ({ c, a: asked.find(a => same(a, c)) as { question: string } | undefined })).filter(x => x.a)
  const got = seen.map(({ c, a }) => ({ c, label: labelOf((answers as Record<string, unknown>)[a!.question]) })).filter(x => x.label)
  if (!got.length) return [] // nothing was answered (dialog closed): the question stays until the day ends
  const taken = await exclusive(async () => { // single use: the offer is consumed BEFORE anything runs, so a replay does nothing
    const cur = await readState(h)
    if (!cur.offer || cur.offer.id !== o.id) return false
    await writeState(h, { ...cur, offer: undefined })
    return true
  })
  if (!taken) return []
  if (got.some(x => x.label === NOT_TODAY)) {
    await snooze(h)
    return [`cleanup: "Not today": nothing was removed, the question comes back tomorrow (cleanup.ask false turns it off)`]
  }
  const notes: string[] = []
  const home = await homeDir(h)
  const yes = new Set(got.filter(x => x.label === YES).map(x => canon.indexOf(x.c)).map(i => o.groups.filter(g => countOf(o.scan, g) > 0)[i]!))
  if (yes.has('memory')) {
    const fresh = new Set((await scanMemory(h, home)).ids)
    const ids = o.scan.memory.ids.filter(i => fresh.has(i))
    const r = ids.length ? await deps.retire(ids) : { ok: false, text: 'nothing of it matches the rules any more' }
    notes.push(`cleanup memory: ${r.text}`)
  }
  if (yes.has('threads')) {
    const fresh = new Set(await finishedOpenThreads(h, home, now))
    const out: string[] = []
    for (const id of o.scan.threads.filter(t => fresh.has(t))) out.push(`${id}: ${(await deps.close(id)).ok ? 'closed' : 'not closed'}`)
    notes.push(`cleanup threads: ${out.length ? out.join(', ') : 'none of them is still finished and open'}`)
  }
  const offered: Offered = {
    ...(yes.has('worktrees') ? { worktrees: o.scan.worktrees.items.map(w => ({ repo: w.repo, path: w.path })), folders: o.scan.worktrees.folders.map(f => f.path) } : {}),
    ...(yes.has('branches') ? { branches: o.scan.branches } : {}),
  }
  if (offered.worktrees || offered.branches) {
    const j = await deps.job('cleanrun', { offered })
    if (j.started === false) { // another background job holds the lock: the yes is kept and the tick starts the removal when it is free
      await exclusive(async () => { await writeState(h, { ...(await readState(h)), run: offered }) })
      notes.push('cleanup: your yes is kept; another background job is running, the removal starts by itself when it is done (nothing else is needed)')
    } else notes.push(`cleanup: ${j.text}`)
  }
  if (!notes.length) notes.push('cleanup: nothing was removed (every group kept)')
  return notes
}

// ---- the desk's timer step: the first quiet moment of the day -----------------------------------------------------------------------------------
// Never trusts the job's file: the scan is coerced to the known shape (strings, caps), and what a yes removes is derived again from the rules anyway.
const strs = (v: unknown, max = 200): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 400).slice(0, max) : [])
export function sanitizeScan(x: any, at: number): Scan {
  const s = emptyScan(at)
  if (!x || typeof x !== 'object') return s
  s.memory.ids = strs(x.memory?.ids).filter(i => /^m\d+$/.test(i))
  const its = strs(x.memory?.items, 200)
  if (its.length === s.memory.ids.length && its.every((l, i) => l.startsWith(`${s.memory.ids[i]} · `) && l.length < 120)) s.memory.items = its // a line belongs to the id at its index, else the ids are shown
  for (const g of ['closed', 'expired', 'duplicate', 'unconfirmed'] as const) s.memory.counts[g] = Math.max(0, Math.floor(Number(x.memory?.counts?.[g]) || 0))
  const objs = (v: unknown): any[] => (Array.isArray(v) ? v.filter(o => o && typeof o === 'object').slice(0, 200) : [])
  const abs = (p: unknown): p is string => typeof p === 'string' && p.startsWith('/') && p.length < 400
  s.worktrees.items = objs(x.worktrees?.items).filter(o => abs(o.repo) && abs(o.path)).map(o => ({ repo: o.repo, path: o.path, ...(typeof o.branch === 'string' ? { branch: o.branch } : {}), ...(Number.isFinite(o.kb) ? { kb: Number(o.kb) } : {}) }))
  s.worktrees.folders = objs(x.worktrees?.folders).filter(o => abs(o.path)).map(o => ({ path: o.path, ...(Number.isFinite(o.kb) ? { kb: Number(o.kb) } : {}) }))
  s.worktrees.more = Math.max(0, Math.floor(Number(x.worktrees?.more) || 0))
  s.branches = objs(x.branches).filter(o => abs(o.repo) && typeof o.branch === 'string' && o.branch.length < 200).map(o => ({ repo: o.repo, branch: o.branch }))
  s.threads = strs(x.threads).filter(t => /^t\d+$/.test(t))
  return s
}
export type TickDeps = { runJob?: (offered: Offered) => Promise<{ started?: boolean }>; idle: boolean; lastScan: () => Promise<{ finished: number; data: unknown } | undefined>; start: () => Promise<unknown> }
// returns the line for the desk (the question to show), or null. At most one per day: opening the offer writes the day.
export async function cleanAskTick(h: Host, d: TickDeps): Promise<string | null> {
  if (!d.idle) return null // only at a quiet moment
  const kept = (await readState(h)).run
  if (kept && d.runJob) { // a yes that waited for the job lock
    const r = await d.runJob(kept)
    if (r.started !== false) await exclusive(async () => { const { run: _x, ...rest } = await readState(h); await writeState(h, rest as State) })
  }
  const now = await h.clock.now()
  if (!(await gate(h, now)).due) return null
  const last = await d.lastScan()
  const dayStart = nextMidnight(now) - DAY_MS
  if (!last || last.finished < dayStart) { await d.start(); return null } // the scan runs as a background job (no model turn, the desk stays free)
  const scan = sanitizeScan(last.data, last.finished)
  const o = await offerDaily(h, scan)
  if (!o) { await markChecked(h); return null }
  return askLine(o)
}
