// A FULL MEMORY SCOPE DOES NOT DROP THE ADD (1.0.56). When `lean_memory add` meets a scope at its cap, memory.ts answers with the items it would retire (expired,
// of a closed thread, a near copy, unconfirmed, then least used and oldest) and THIS module keeps the refused add and asks the user at the desk (AskUserQuestion,
// the same typed desk action as the cleanup question, cleanask.ts):
//   "Retire <id> and save"  ·  "Raise the limit to <N>"  ·  "Do not save"
// The pending add lives in the mod's own store, signed with the mod's key (a session cannot edit it); the question carries its id and check code. The answer is read from
// the dialog's own RESULT (cleanask.ts bindCleanAnswers calls bindMemFullAnswers; nothing else does): the user's Approve there is the written yes. A thread, a subagent or
// the desk's model cannot answer; single use (the pending add is consumed before anything runs).
import { homeDir } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { sha256 } from './sha'
import { addItem, isShortScope, retireMany } from './memory'
import type { FullCand, FullInfo } from './memory'
import { configTool } from './configtool'

export const KEY = 'memfull.state'
export const NO_SAVE = 'Do not save'
export const HEADER = 'Memory full'
const TTL_MS = 24 * 60 * 60 * 1000
export const RAISE_MAX = 500 // the question never offers a limit above this (the index budget, not the count, decides what a session reads)
export const raiseTo = (cap: number, scope: string): number | null => (cap >= RAISE_MAX ? null : Math.min(RAISE_MAX, cap + (isShortScope(scope) ? 12 : 20)))

export type Pending = { id: string; code: string; exp: number; scope: string; held: number; cap: number; key: string; cand: FullCand | null; raise: number | null; req: FullInfo['req'] }
const message = (json: string): string => `memfull.state\n${json}`
export async function readPending(h: Host): Promise<Pending | null> {
  const raw = (await h.store.get(KEY).catch(() => null)) as { s?: unknown; mac?: unknown } | null
  if (!raw || typeof raw.s !== 'string' || typeof raw.mac !== 'string') return null
  const want = await macOf(h, message(raw.s), false).catch(() => '')
  if (!want || want !== raw.mac) return null // unsigned, or edited: ignored
  try {
    const p = JSON.parse(raw.s)
    return p && typeof p === 'object' && typeof p.id === 'string' && typeof p.scope === 'string' && p.req && typeof p.req.text === 'string' ? (p as Pending) : null
  } catch {
    return null
  }
}
const write = async (h: Host, p: Pending | null): Promise<void> => {
  if (!p) return void (await h.store.set(KEY, null))
  const s = JSON.stringify(p)
  await h.store.set(KEY, { s, mac: await macOf(h, message(s), true) })
}
let chain: Promise<unknown> = Promise.resolve()
const exclusive = <T>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p }
export const resetMemFull = (): void => { chain = Promise.resolve() }

const short = (t: string, n: number): string => { const x = t.replace(/\s+/g, ' ').replace(/[\[\]"]/g, "'").trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x }
export type Q = { question: string; header: string; multiSelect: false; options: { label: string; description: string }[] }
export const retireLabel = (id: string): string => `Retire ${id} and save`
export const raiseLabel = (n: number): string => `Raise the limit to ${n}`
export function questionOf(p: Pending): Q {
  const options: Q['options'] = []
  if (p.cand) options.push({ label: retireLabel(p.cand.id), description: `retire ${p.cand.id} "${short(p.cand.text, 60)}" (${short(p.cand.why, 60)}), then save the new one` })
  if (p.raise) options.push({ label: raiseLabel(p.raise), description: `set ${p.key} to ${p.raise} (lean_config), then save the new one` })
  options.push({ label: NO_SAVE, description: 'save nothing; everything stays as it is' })
  return { question: `Memory ${p.scope} is full (${p.held} of ${p.cap}). Save "${short(p.req.text, 80)}" anyway? [memfull ${p.id} ${p.code}]`, header: HEADER, multiSelect: false, options }
}
export function askLine(p: Pending): string {
  return `The add was NOT saved yet: ${p.scope} is full. Ask the USER now with ONE AskUserQuestion call carrying exactly this question, the text, header and options pasted as they are: ${JSON.stringify([questionOf(p)])}. Nothing is retired, raised or saved unless the user chooses; never answer for them, never fill in answers. The mod reads their answer and does the rest.`
}

// the refused add (memory.ts addItem answered with `pend`): remember it and return the line for the desk's model. One pending add at a time: the newest replaces the older.
export async function offerFull(h: Host, info: FullInfo): Promise<string> {
  return exclusive(async () => {
    const now = await h.clock.now()
    const id = `f${[...sha256(new TextEncoder().encode(`${now}:${info.scope}:${info.req.text}`)).slice(0, 2)].map(b => b.toString(16).padStart(2, '0')).join('')}`
    const code = (await macOf(h, `memfull.code\n${id}`, true)).slice(0, 6)
    const p: Pending = { id, code, exp: now + TTL_MS, scope: info.scope, held: info.held, cap: info.cap, key: info.key, cand: info.cands[0] ?? null, raise: raiseTo(info.cap, info.scope), req: info.req }
    await write(h, p)
    return askLine(p)
  })
}

// ---- the answer (only the desk's AskUserQuestion hook, through cleanask.ts bindCleanAnswers, calls this with the dialog's own RESULT) ----------------
const labelOf = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '').trim()
export async function bindMemFullAnswers(h: Host, asked: unknown, answers: unknown): Promise<string[]> {
  if (!Array.isArray(asked) || !answers || typeof answers !== 'object') return []
  const p = await readPending(h)
  const now = await h.clock.now()
  if (!p || p.exp <= now) return []
  const c = questionOf(p)
  const a = asked.find(x => x && typeof x.question === 'string' && x.question === c.question && x.header === c.header && x.multiSelect === false && Array.isArray(x.options) && JSON.stringify(x.options.map((o: any) => [o?.label, o?.description])) === JSON.stringify(c.options.map(o => [o.label, o.description]))) as { question: string } | undefined
  if (!a) return []
  const label = labelOf((answers as Record<string, unknown>)[a.question])
  if (!c.options.some(o => o.label === label)) return [] // closed without an answer: it waits (until it expires)
  const taken = await exclusive(async () => { // single use: consumed BEFORE anything runs, so a replay does nothing
    const cur = await readPending(h)
    if (!cur || cur.id !== p.id) return false
    await write(h, null)
    return true
  })
  if (!taken) return []
  if (label === NO_SAVE) return [`memory: "Do not save": nothing was retired, raised or saved (${p.scope} stays at ${p.held} of ${p.cap})`]
  const home = await homeDir(h)
  const notes: string[] = []
  if (p.cand && label === retireLabel(p.cand.id)) {
    const r = await retireMany(h, home, [p.cand.id], { role: 'desk' })
    notes.push(`memory: ${r.text}`)
  } else if (p.raise && label === raiseLabel(p.raise)) {
    const r = await configTool(h, { action: 'set', key: p.key, value: p.raise })
    notes.push(`memory: ${r.text}`)
    if (!r.ok) return [...notes, `memory: not saved: the limit could not be raised (set ${p.key} to ${p.raise} yourself: lean_config set ${p.key} ${p.raise})`]
  }
  const o = await addItem(h, home, { ...p.req, scope: p.scope, source: 'desk' }, { role: 'desk' })
  notes.push(o.ok ? `memory: saved (${o.text})` : `memory: not saved: ${o.text}`)
  return notes
}
