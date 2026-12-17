// ONE memory store (1.0.31): what the user told the agents to remember, kept by script, shown by script, never written to CLAUDE.md or a project's rule files.
//   file:   ~/.lean-agent/memory/items.json (the mod's private store, outside every repo; the guard keeps model writes out of ~/.lean-agent)
//   scopes: desk | global | project:<name> | thread:<tN> | task:<id>      kinds: rule | fact | decision | preference | correction
// The model only writes the text; scripts decide the scope (when they can), refuse secrets and long texts, merge near-duplicates, cap each scope and
// choose what is shown (memoryindex.ts: the index, the relevant reminders, the triggers). Old notes (memory/notes.jsonl, `lean_remember` before 1.0.31)
// are imported once, newest first, up to the cap per scope; the file itself stays.
import { leanDir, readJson, readJsonl, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { readConfig } from './budget'
import { retireText } from './forgewrite'
import { recentPrompts } from './humanprompts'
import { harnessProblem, tagFragment } from './harnesstext'

export const KINDS = ['rule', 'fact', 'decision', 'preference', 'correction'] as const
export const TRIGGERS = ['after-commit', 'after-step', 'before-push', 'on-pr-open', 'keyword'] as const
export type Kind = (typeof KINDS)[number]
export type Source = 'user-typed' | 'desk' | 'thread' | 'script'
export type Status = 'active' | 'candidate' | 'retired'
export type Item = { id: string; scope: string; kind: Kind; text: string; created: number; source: Source; uses: number; lastUsed: number; status: Status; trigger?: string; output?: string; shown?: boolean; note?: string }
type Store = { next: number; items: Item[] }

export const TEXT_MAX = 200
// 1.0.56: the cap follows the token budget (a line of the index is ~16 tokens for a typical 45-char order, 55 for a full 200-char one: 40 typical orders = ~700 tokens)
export const MAX_PER_SCOPE = 40 // config memory.maxPerScope: desk, always (global), a project; set explicitly it applies to EVERY scope kind
export const MAX_PER_THREAD = 12 // config memory.maxPerThread: a thread or a task (short-lived)
export const INDEX_TOKENS = 800 // config memory.indexTokens
export const RELEVANT_TOKENS = 300 // config memory.relevantTokens
export const RETIRED_KEPT = 40
export const tok = (s: string): number => Math.ceil(s.length / 4)
export const INDEX_KINDS: readonly Kind[] = ['rule', 'preference', 'correction'] // what the index lists; facts and decisions are found by words (find) or by relevance

// who is asking: the user at the prompt, the desk, or a thread (a thread may only remember for itself, its project or a task)
export type Ctx = { role: 'desk' | 'thread'; id?: string; project?: string; tasks?: string[]; projects?: string[] }
export type FullCand = { id: string; text: string; why: string }
// a refused add because the scope is full: everything the desk needs to ask (memoryfull.ts) and to save after the answer
export type FullInfo = { scope: string; held: number; cap: number; key: string; cands: FullCand[]; req: { text: string; kind?: string; trigger?: string; output?: string } }
export type Out = { ok: boolean; text: string; id?: string; ask?: boolean; item?: Item; full?: string /* the scope that refused an add because it is full */; pend?: FullInfo }

export type MemConfig = { maxPerScope: number; maxPerThread: number; indexTokens: number; relevantTokens: number; autoCapture: boolean }
export async function memConfig(h: Host, home: string): Promise<MemConfig> {
  const m = ((await readConfig(h, home).catch(() => ({}))) as { memory?: Record<string, unknown> })?.memory ?? {}
  const n = (v: unknown, d: number, min: number) => (Number.isFinite(Number(v)) && Number(v) >= min ? Math.round(Number(v)) : d)
  const opt = (v: unknown): number | undefined => (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.round(Number(v)) : undefined)
  // memory.maxPerScope set in the file (an old 12 too) is the override for all scopes; memory.maxPerThread is the more specific one for a thread / task
  return { maxPerScope: opt(m.maxPerScope) ?? MAX_PER_SCOPE, maxPerThread: opt(m.maxPerThread) ?? opt(m.maxPerScope) ?? MAX_PER_THREAD, indexTokens: n(m.indexTokens, INDEX_TOKENS, 50), relevantTokens: n(m.relevantTokens, RELEVANT_TOKENS, 50), autoCapture: m.autoCapture !== false }
}
export const isShortScope = (scope: string): boolean => scope.startsWith('thread:') || scope.startsWith('task:')
export const capOf = (cfg: Pick<MemConfig, 'maxPerScope' | 'maxPerThread'>, scope: string): number => (isShortScope(scope) ? cfg.maxPerThread : cfg.maxPerScope)
export const capKey = (scope: string): string => (isShortScope(scope) ? 'memory.maxPerThread' : 'memory.maxPerScope')

// ---- the store -------------------------------------------------------------------------------------------------------------------
const file = (home: string) => `${leanDir(home)}/memory/items.json`
let chain: Promise<unknown> = Promise.resolve()
export const resetMemory = (): void => {
  chain = Promise.resolve()
}

async function load(h: Host, home: string): Promise<Store> {
  const s = await readJson<Store | null>(h, file(home), null)
  if (s && Array.isArray(s.items)) return { next: Number(s.next) > 0 ? Number(s.next) : s.items.length + 1, items: s.items.filter(x => x && typeof x.id === 'string' && typeof x.text === 'string') }
  // first use: the notes `lean_remember` kept before the single store (a thread's note stays that thread's; a project's note stays the project's)
  const cfg = await memConfig(h, home)
  const rows = (await readJsonl<{ ts?: number; from?: string; project?: string; text?: string }>(h, `${leanDir(home)}/memory/notes.jsonl`)).filter(n => n && typeof n.text === 'string' && n.text.trim())
  const out: Store = { next: 1, items: [] }
  const per = new Map<string, number>()
  for (const n of [...rows].reverse()) {
    const scope = n.project?.trim() ? `project:${n.project.trim()}` : /^t\d+$/.test(n.from ?? '') ? `thread:${n.from}` : ''
    const text = flat(retireText(n.text!))
    if (!scope || !validScope(scope) || text.length > TEXT_MAX || refuseText(text)) continue
    if ((per.get(scope) ?? 0) >= capOf(cfg, scope)) continue
    per.set(scope, (per.get(scope) ?? 0) + 1)
    out.items.unshift({ id: '', scope, kind: 'fact', text, created: Number(n.ts) || 0, source: 'thread', uses: 0, lastUsed: 0, status: 'active' })
  }
  for (const it of out.items) it.id = `m${out.next++}`
  if (rows.length) await writeJson(h, file(home), out)
  return out
}

// one writer at a time (the desk and several threads share the file): read, change, write
export async function mutate<R>(h: Host, home: string, fn: (s: Store, now: number) => R | Promise<R>, write = true): Promise<R> {
  const run = async (): Promise<R> => {
    const s = await load(h, home)
    const r = await fn(s, await h.clock.now())
    if (write) {
      const live = s.items.filter(i => i.status !== 'retired')
      const dead = s.items.filter(i => i.status === 'retired').slice(-RETIRED_KEPT)
      s.items = [...live, ...dead].sort((a, b) => idNum(a.id) - idNum(b.id))
      await writeJson(h, file(home), s)
    }
    return r
  }
  const p = chain.then(run, run)
  chain = p.catch(() => undefined)
  return p
}
export const readItems = async (h: Host, home: string): Promise<Item[]> => (await load(h, home)).items
const idNum = (id: string): number => Number(id.slice(1)) || 0

// ---- text rules ------------------------------------------------------------------------------------------------------------------
export const flat = (s: string): string => s.replace(/\s+/g, ' ').trim()
const SECRET = [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bAKIA[0-9A-Z]{12,}/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/, /\b(password|passwd|pwd|secret|token|api[_ -]?key|apikey|credential|client[_ -]?secret|bearer)s?\b\s*(is|are|=|:)\s*\S{4,}/i, /\b(?![0-9a-f]+\b)[A-Za-z0-9]{32,}\b/]
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/
const HOME_PATH = /(?:^|[\s"'`(=:])(?:\/home\/[^\s/]+|\/Users\/[^\s/]+|\/root\b|[A-Za-z]:\\Users\\[^\s\\]+)/
// null = fine; else why the text is refused (never echoes the match)
export function refuseText(text: string): string | null {
  if (!text.trim()) return 'nothing to remember: the text is empty'
  if (text.length > TEXT_MAX) return `${text.length} characters, the limit is ${TEXT_MAX}: shorten it`
  if (SECRET.some(r => r.test(text))) return 'looks like a secret (token, key, password): never stored; keep it out of memory'
  if (EMAIL.test(text)) return 'contains an email address: never stored (personal data)'
  if (HOME_PATH.test(text)) return 'contains a path in a home folder: never stored; write ~/... instead'
  if (tagFragment(text)) return 'contains a terminal / harness tag (<bash-stdout>, <system-reminder> ...): that is app text, not a rule; say the rule in your own words'
  return null
}

export const validScope = (s: string): boolean => /^(desk|global|project:[A-Za-z0-9._-]{1,60}|thread:t\d+|task:[A-Za-z0-9._#:-]{1,60})$/.test(s)
const STOP = new Set('the and for you your that this with from have has had are was were not but all any can will would should could into onto than then them they their there here what when where which while about after before over under also just only more most some such very been being does did done use used using make made get got let its our out one two per via too off its'.split(' '))
export function words(s: string): Set<string> {
  const out = new Set<string>()
  for (const w of s.toLowerCase().split(/[^a-z0-9_#~./-]+/)) {
    const t = w.replace(/^[./-]+|[./-]+$/g, '').replace(/(?<=[a-z]{3})s$/, '')
    if (t.length >= 3 && !STOP.has(t)) out.add(t)
  }
  return out
}
export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const w of a) if (b.has(w)) n++
  return n / Math.min(a.size, b.size)
}
const NEG = /\b(never|not|don'?t|do not|stop|no longer|avoid|without)\b/i

// A rule that would LOOSEN a safety rule (permissions, approvals, pushes, sends) is never captured on its own: it needs the user's explicit command.
export function loosensSafety(text: string): boolean {
  const t = text.toLowerCase()
  if (/\b(never|don'?t|do not|must not|shouldn'?t|not)\b.{0,50}\bwithout (asking|approval|permission|confirm\w*|review|checking|my ok)/.test(t)) return false // "never push without asking" tightens
  return [
    /\b(don'?t|do not|never|no need to|stop|quit)\s+(ask|asking|wait|waiting|confirm|confirming|check|checking)\b/,
    /\bwithout (asking|approval|permission|confirm\w*|review|checking|my ok)/,
    /\b(auto[- ]?(approve|merge|push|send|accept|allow)|always (approve|allow|accept|push|send|merge)|bypass|skip (the )?(review|approval|permission|check|guard|gate)|allow (all|everything)|full (access|permission)|dangerously|yolo|disable (the )?(guard|check|review|approval|permission))\b/,
    /\b(push|merge|send|post|reply|comment|deploy|delete|approve)\b.{0,40}\b(on your own|by yourself|yourself|automatically|whenever you like)\b/,
  ].some(r => r.test(t))
}

export function guessKind(text: string): Kind {
  const t = text.toLowerCase()
  if (/\b(no,? i said|i told you|that'?s wrong|that is wrong|not what i (asked|said|meant))\b/.test(t)) return 'correction'
  if (/\b(prefer|rather|i like|i want|i'd like|my style)\b/.test(t) && !/\b(always|never)\b/.test(t)) return 'preference'
  if (/\b(decided|we chose|we picked|chose to|because|the reason|instead of)\b/.test(t)) return 'decision'
  // a declarative sentence about how things are ("the staging database resets at night") is a fact; everything else the user says to remember is an order
  const declarative = /^(the|a|an|our|my|this|that|these|those)\b/.test(t) && /\b(is|are|was|were|uses|runs|lives|resets|needs|has|have|means|called|named|stored|located)\b/.test(t)
  if (declarative && !/\b(always|never|must|should|from now on|going forward|whenever|every time|don'?t|do not|keep|stay)\b/.test(t)) return 'fact'
  return 'rule'
}
const HABIT = /\b(always|never|from now on|going forward|whenever|every time|don'?t|do not|after (a|an|every|each|the) |before (a|an|every|each|the) |when (a|an|the) )\b/i

export type ScopeGuess = { scope: string } | { ask: string }
export function guessScope(text: string, ctx: Ctx): ScopeGuess {
  const named = /\bthread (t\d+)\b|\b(t\d+)\b/i.exec(text)
  if (ctx.role === 'thread') return { scope: `thread:${ctx.id}` }
  if (named) return { scope: `thread:${(named[1] ?? named[2])!.toLowerCase()}` }
  const proj = (ctx.projects ?? []).find(p => new RegExp(`(^|[^a-z0-9])${p.replace(/[^a-z0-9]/gi, '.')}([^a-z0-9]|$)`, 'i').test(text))
  if (proj) return { scope: `project:${proj}` }
  if (HABIT.test(text)) return { scope: 'global' } // a user's habit sentence reaches every thread
  return { ask: 'for this thread, this project or always? Call again with scope: thread:<tN>, project:<name> or global (desk: the desk only)' }
}

const where = (scope: string, ctx: Ctx): string | null => {
  if (!validScope(scope)) return `scope "${scope.slice(0, 40)}" is not one of desk | global | project:<name> | thread:<tN> | task:<id>`
  if (ctx.role === 'thread') {
    if (scope === `thread:${ctx.id}` || scope.startsWith('task:') || (ctx.project && scope === `project:${ctx.project}`)) return null
    return `a thread remembers for itself (thread:${ctx.id}), its project or a task; for ${scope} ask the desk (the user's words decide what reaches every thread)`
  }
  return null
}
const tilde = (p: string, home: string): string => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p)
export const ageText = (now: number, ts: number): string => {
  const d = Math.floor(Math.max(0, now - ts) / 86_400_000)
  return d < 1 ? 'today' : `${d}d`
}

// ---- add -------------------------------------------------------------------------------------------------------------------------
export type AddReq = { text: string; scope?: string; kind?: string; trigger?: string; output?: string; source: Source; status?: 'active' | 'candidate'; viaCommand?: boolean /* the user typed the remember command */; auto?: boolean /* captured by script from a typed prompt: a loosening text is only ever a candidate */ }
export async function addItem(h: Host, home: string, req: AddReq, ctx: Ctx): Promise<Out> {
  const text = flat(req.text ?? '')
  const bad = refuseText(text)
  if (bad) return { ok: false, text: `not remembered: ${bad}` }
  const app = req.auto ? harnessProblem(text) : null // an automatic capture never keeps app text (harnesstext.ts)
  if (app) return { ok: false, text: `not remembered: ${app}` }
  const kind = (req.kind ?? '') as Kind
  if (req.kind && !KINDS.includes(kind)) return { ok: false, text: `kind must be one of ${KINDS.join(', ')}` }
  const trig = (req.trigger ?? '').trim()
  if (trig && !TRIGGERS.includes(trig as (typeof TRIGGERS)[number]) && !/^keyword:[\w.-]{2,30}$/.test(trig)) return { ok: false, text: `trigger must be one of ${TRIGGERS.join(', ')} (keyword:<word> names the word)` }
  const output = req.output ? flat(tilde(req.output, home)) : ''
  if (output && (output.length > TEXT_MAX || SECRET.some(r => r.test(output)) || EMAIL.test(output) || HOME_PATH.test(output))) return { ok: false, text: 'not remembered: the output path is too long, or holds a secret, an email or a home-folder path (write ~/...)' }
  let scope = (req.scope ?? '').trim()
  if (!scope) {
    const g = guessScope(text, ctx)
    if ('ask' in g) return { ok: false, ask: true, text: g.ask }
    scope = g.scope
  }
  const wrong = where(scope, ctx)
  if (wrong) return { ok: false, text: `not remembered: ${wrong}` }
  if (scope.startsWith('thread:') && ctx.role !== 'thread' && !(await h.fs.exists(`${threadsDir(home)}/${scope.slice(7)}/thread.json`).catch(() => false))) return { ok: false, text: `not remembered: no thread ${scope.slice(7)}` }
  let status: 'active' | 'candidate' = req.status ?? 'active'
  const source: Source = req.source
  if (loosensSafety(text)) {
    if (req.source === 'thread') return { ok: false, text: 'not remembered: it would loosen a safety rule (permissions, approvals, pushes, sends); a thread cannot add that: ask the user to say it with /lean-agent:remember' }
    if (!req.viaCommand && (req.auto || !(await userCommanded(h, text)))) {
      if (req.source !== 'script' && !req.auto) return { ok: false, text: 'not remembered: it would loosen a safety rule (permissions, approvals, pushes, sends). Only the user\'s own typed command keeps it: ask the user to type /lean-agent:remember <the same text> in the chat box (a desk or thread add is always refused for such a text)' }
      status = 'candidate'
    }
  }
  const cfg = await memConfig(h, home)
  const k: Kind = kind || (trig ? 'rule' : guessKind(text))
  const mine = words(text)
  return mutate(h, home, async (s, now) => {
    const here = s.items.filter(i => i.scope === scope && i.status !== 'retired')
    const dup = here.find(i => mine.size >= 2 && overlap(mine, words(i.text)) >= 0.7)
    if (dup) {
      dup.text = text
      if (req.kind) dup.kind = kind
      if (trig) dup.trigger = trig
      if (output) dup.output = output
      if (dup.status === 'candidate' && status === 'active') dup.status = 'active'
      return { ok: true, id: dup.id, item: dup, text: `already remembered as ${dup.id}: updated` } as Out
    }
    const cap = capOf(cfg, scope)
    if (here.length >= cap) {
      const cands = fullCandidates(here, now, await closedThreadScopes(h, home, here))
      const shown = cands.slice(0, 3).map(c => `${c.id} "${c.text.slice(0, 50)}" (${c.why})`).join('; ')
      const key = capKey(scope)
      const pend: FullInfo = { scope, held: here.length, cap, key, cands, req: { text, ...(req.kind ? { kind: req.kind } : {}), ...(trig ? { trigger: trig } : {}), ...(output ? { output } : {}) } }
      return { ok: false, full: scope, pend, text: `not remembered yet: ${scope} holds ${here.length} of ${cap} items. Retire one (lean_memory retire <id>; first choices: ${shown}) or raise the limit (config ${key}, lean_config set ${key} <n>); nothing is dropped silently.` } as Out
    }
    const item: Item = { id: `m${s.next++}`, scope, kind: k, text, created: now, source, uses: 0, lastUsed: 0, status, ...(trig ? { trigger: trig } : {}), ...(output ? { output } : {}) }
    s.items.push(item)
    return { ok: true, id: item.id, item, text: status === 'candidate' ? `${item.id} kept as a candidate (${scope}): ${loosensSafety(text) ? 'it loosens a safety rule: only the user\'s /lean-agent:remember command activates it' : 'the user confirms or drops it'}` : `remembered as ${item.id} (${scope}, ${k}${trig ? `, ${trig}` : ''})` } as Out
  })
}

// the user's own typed words ask for this text to be remembered (a recent prompt that starts with the remember command, or says "remember", and overlaps the text)
async function userCommanded(h: Host, text: string): Promise<boolean> {
  const mine = words(text)
  return (await recentPrompts(h).catch(() => [])).some(p => /(^|\s)(\/(lean-agent:)?remember|remember)\b/i.test(p.text.slice(0, 80)) && overlap(mine, words(p.text)) >= 0.6)
}

// ---- retire / edit / confirm -----------------------------------------------------------------------------------------------------
const ID = /^m\d+$/
const canTouch = (i: Item, ctx: Ctx): boolean => ctx.role === 'desk' || i.scope === `thread:${ctx.id}` || i.scope.startsWith('task:') || (!!ctx.project && i.scope === `project:${ctx.project}`)
export async function retireItem(h: Host, home: string, id: string, ctx: Ctx): Promise<Out> {
  if (!ID.test(id)) return { ok: false, text: 'retire needs an id like m4' }
  return mutate(h, home, (s, now) => {
    const i = s.items.find(x => x.id === id)
    if (!i || i.status === 'retired') return { ok: false, text: `no active item ${id}` } as Out
    if (!canTouch(i, ctx)) return { ok: false, text: `${id} is not yours to retire` } as Out
    i.status = 'retired'
    i.note = `retired ${new Date(now).toISOString().slice(0, 10)}`
    return { ok: true, id, text: `retired ${id} (${i.scope}): "${i.text.slice(0, 60)}"` } as Out
  })
}
// ---- retire many in one call (1.0.52) ---------------------------------------------------------------------------------------------
// `lean_memory retire` takes the ids in the existing `id` field, separated by commas, spaces or newlines (no new tool input field). One mutate = one write.
export const MAX_RETIRE = 200
export function parseIds(text: string): { ids: string[]; bad: string[] } {
  const ids: string[] = []
  const bad: string[] = []
  for (const t of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    if (ID.test(t)) { if (!ids.includes(t) && ids.length < MAX_RETIRE) ids.push(t) } else if (!bad.includes(t)) bad.push(t)
  }
  return { ids, bad }
}
export async function retireMany(h: Host, home: string, ids: string[], ctx: Ctx): Promise<{ ok: boolean; text: string; done: string[]; failed: string[] }> {
  const want = [...new Set(ids)].filter(i => ID.test(i)).slice(0, MAX_RETIRE)
  if (!want.length) return { ok: false, text: 'retire needs ids like m4 (several: m4,m7,m9)', done: [], failed: [] }
  return mutate(h, home, (s, now) => {
    const done: string[] = []
    const failed: string[] = []
    for (const id of want) {
      const i = s.items.find(x => x.id === id)
      if (!i || i.status === 'retired' || !canTouch(i, ctx)) { failed.push(id); continue }
      i.status = 'retired'
      i.note = `retired ${new Date(now).toISOString().slice(0, 10)}`
      done.push(id)
    }
    const text = `retired ${done.length}${done.length ? ` (${done.join(', ')})` : ''}${failed.length ? `; not retired ${failed.length}: ${failed.join(', ')} (no such active item, or not yours to retire)` : ''}`
    return { ok: done.length > 0, text, done, failed }
  })
}

export async function editItem(h: Host, home: string, id: string, textIn: string, ctx: Ctx, source: Source = 'desk'): Promise<Out> {
  const text = flat(textIn ?? '')
  const bad = ID.test(id) ? refuseText(text) : 'edit needs an id like m4 and the new text'
  if (bad) return { ok: false, text: `not changed: ${bad}` }
  if (loosensSafety(text) && !(await userCommanded(h, text))) return { ok: false, text: 'not changed: the new text would loosen a safety rule; only the user\'s /lean-agent:remember <text> keeps that' }
  return mutate(h, home, s => {
    const i = s.items.find(x => x.id === id)
    if (!i || i.status === 'retired') return { ok: false, text: `no active item ${id}` } as Out
    if (!canTouch(i, ctx)) return { ok: false, text: `${id} is not yours to edit` } as Out
    i.text = text
    i.source = source === 'script' ? i.source : source
    return { ok: true, id, item: i, text: `${id} edited (${i.scope})` } as Out
  })
}
export async function confirmItem(h: Host, home: string, id: string): Promise<Out> {
  if (!ID.test(id)) return { ok: false, text: 'confirm needs an id like m4' }
  const first = (await readItems(h, home)).find(x => x.id === id)
  if (first && loosensSafety(first.text) && !(await namedByUser(h, id, first.text))) return { ok: false, text: `${id} would loosen a safety rule: it needs the user's own words ("confirm ${id}") or /lean-agent:remember with that text` }
  return mutate(h, home, s => {
    const i = s.items.find(x => x.id === id)
    if (!i || i.status !== 'candidate') return { ok: false, text: `${id} is not a candidate` } as Out
    i.status = 'active'
    return { ok: true, id, text: `${id} is active (${i.scope})` } as Out
  })
}
async function namedByUser(h: Host, id: string, text: string): Promise<boolean> {
  return (await userCommanded(h, text)) || (await recentPrompts(h).catch(() => [])).some(p => new RegExp(`\\b(confirm|yes|keep|activate)\\b[^.\\n]{0,20}\\b${id}\\b`, 'i').test(p.text))
}

// ---- read ------------------------------------------------------------------------------------------------------------------------
const order = (scope: string): number => (scope === 'desk' ? 0 : scope === 'global' ? 1 : scope.startsWith('project:') ? 2 : scope.startsWith('task:') ? 3 : 4)
export function itemLine(i: Item, now: number): string {
  return `${i.id} ${i.kind}${i.status === 'candidate' ? ' [candidate]' : ''}: ${i.text}${i.trigger ? ` · ${i.trigger}` : ''}${i.output ? ` → ${i.output}` : ''} · uses ${i.uses} · ${ageText(now, i.created)} · source ${i.source}`
}
export async function listItems(h: Host, home: string, scope = '', ctx: Ctx = { role: 'desk' }): Promise<string> {
  const now = await h.clock.now()
  const all = (await readItems(h, home)).filter(i => i.status !== 'retired' && (ctx.role === 'desk' || visible(i.scope, ctx)))
  const want = scope.trim()
  const pick = want && want !== 'all' ? all.filter(i => i.scope === want || i.scope.startsWith(`${want}:`) || (want === 'thread' && i.scope.startsWith('thread:'))) : all
  if (!pick.length) return want && want !== 'all' ? `nothing remembered for ${want}` : 'nothing remembered yet'
  const scopes = [...new Set(pick.map(i => i.scope))].sort((a, b) => order(a) - order(b) || a.localeCompare(b, undefined, { numeric: true }))
  return scopes.map(sc => `${sc} (${pick.filter(i => i.scope === sc).length})\n${pick.filter(i => i.scope === sc).map(i => `  ${itemLine(i, now)}`).join('\n')}`).join('\n')
}

// which scopes a session sees: the desk its own and the user's habits; a thread its own, its project's, its tasks' and the habits. Never another thread's.
export function visible(scope: string, ctx: Ctx): boolean {
  if (scope === 'global') return true
  if (ctx.role === 'desk') return scope === 'desk'
  return scope === `thread:${ctx.id}` || (!!ctx.project && scope === `project:${ctx.project}`) || (scope.startsWith('task:') && (ctx.tasks ?? []).includes(scope.slice(5)))
}
// the specificity rank: thread > task > project > global (the desk's own first on the desk)
export const rankOf = (scope: string): number => (scope === 'desk' || scope.startsWith('thread:') ? 0 : scope.startsWith('task:') ? 1 : scope.startsWith('project:') ? 2 : 3)

export async function findItems(h: Host, home: string, q: string, ctx: Ctx = { role: 'desk' }): Promise<string> {
  const w = words(q)
  if (!w.size) return 'find needs words'
  const now = await h.clock.now()
  const hits = (await readItems(h, home)).filter(i => i.status !== 'retired' && (ctx.role === 'desk' ? true : visible(i.scope, ctx)) && [...w].some(x => words(`${i.text} ${i.scope} ${i.kind}`).has(x)))
  if (!hits.length) return `nothing remembered matches "${q.slice(0, 60)}"`
  const top = hits.sort((a, b) => [...w].filter(x => words(b.text).has(x)).length - [...w].filter(x => words(a.text).has(x)).length || b.created - a.created).slice(0, 10)
  await touch(h, home, top.map(i => i.id))
  return top.map(i => `${i.scope} · ${itemLine(i, now)}`).join('\n')
}
export async function getItem(h: Host, home: string, id: string, ctx: Ctx = { role: 'desk' }): Promise<string> {
  const i = (await readItems(h, home)).find(x => x.id === id)
  if (!i || i.status === 'retired' || (ctx.role !== 'desk' && !visible(i.scope, ctx))) return `no item ${id}`
  await touch(h, home, [id])
  return `${i.id} · ${i.scope} · ${i.kind} · ${i.status} · source ${i.source} · uses ${i.uses + 1}\n${i.text}${i.trigger ? `\ntrigger: ${i.trigger}` : ''}${i.output ? `\noutput: ${i.output}` : ''}`
}
// a use: an item that was found, fetched, reminded or triggered (the index lists it without counting)
export async function touch(h: Host, home: string, ids: string[]): Promise<void> {
  if (!ids.length) return
  await mutate(h, home, (s, now) => {
    for (const i of s.items) if (ids.includes(i.id)) {
      i.uses++
      i.lastUsed = now
    }
  }).catch(() => undefined)
}

// ---- the four cleanup groups (1.0.52): rules of closed threads, expired rules, duplicates, unconfirmed old candidates --------------------------------
export type Group = 'closed' | 'expired' | 'duplicate' | 'unconfirmed'
export const GROUPS: readonly Group[] = ['closed', 'expired', 'duplicate', 'unconfirmed']
export type RetireCand = { id: string; scope: string; text: string; group: Group; why: string }
export const CANDIDATE_DAYS = 7 // a candidate nobody confirmed for this long (the same rule as prune)
// the plain cues may sit up to 12 non-word characters before the date; by / before / up to are also ordinary words ("sort by 2026-01-01 date", "by hand: 2026-01-01
// format"), so they count only when the date follows at once ("by 2026-01-01", "before: 2026-01-01") and no sorting / grouping word leads into them
const DATE_CUE = /\b(?:(?:until|till|through|thru|expires?|expiry|expiring|valid\s+(?:to|until|through)|no\s+later\s+than|deadline)\W{0,12}|(?<!\b(?:sort(?:ed)?|order(?:ed)?|group(?:ed)?|key(?:ed)?|index(?:ed)?|filter(?:ed)?|split|named|prefixed)\s+)(?:before|by|up\s+to)[\s:(*~_"'-]{1,4})(\d{4})-(\d{2})-(\d{2})(?!\d)/gi
const DATED_KINDS: readonly Kind[] = ['rule', 'preference', 'correction', 'decision'] // a fact with a date ("released 2026-01-02") is history, not an order that lapses
// the date a rule says it holds until, when ALL its dated cues are before today (the day itself still counts); null when it has none, or one is still ahead
export function expiredOn(text: string, kind: Kind, now: number): string | null {
  if (!DATED_KINDS.includes(kind)) return null
  const ld = new Date(now)
  const today = `${ld.getFullYear()}-${String(ld.getMonth() + 1).padStart(2, '0')}-${String(ld.getDate()).padStart(2, '0')}` // the user's own calendar day
  const dates: string[] = []
  for (const m of text.matchAll(DATE_CUE)) {
    const iso = `${m[1]}-${m[2]}-${m[3]}`
    const d = new Date(`${iso}T00:00:00Z`)
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) dates.push(iso)
  }
  if (!dates.length) return null
  const last = dates.sort().at(-1)!
  return last < today ? last : null
}
export async function closedThreadScopes(h: Host, home: string, items: Item[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const sc of new Set(items.map(i => i.scope).filter(x => x.startsWith('thread:')))) {
    if ((await readJson<{ state?: string } | null>(h, `${threadsDir(home)}/${sc.slice(7)}/thread.json`, null))?.state === 'closed') out.add(sc)
  }
  return out
}
// pure: one group per item, closed thread > expired > duplicate > unconfirmed. Of near-identical items of one scope (the add's own 0.7 overlap, the same
// polarity) the one kept is the active one, then the used one, then the oldest; the others are the duplicates.
export function groupItems(items: Item[], now: number, closed: ReadonlySet<string>): RetireCand[] {
  const live = items.filter(i => i.status !== 'retired')
  const out = new Map<string, RetireCand>()
  const put = (i: Item, group: Group, why: string) => { if (!out.has(i.id)) out.set(i.id, { id: i.id, scope: i.scope, text: i.text, group, why }) }
  for (const i of live) if (closed.has(i.scope)) put(i, 'closed', `its thread ${i.scope.slice(7)} is closed`)
  for (const i of live) { const d = expiredOn(i.text, i.kind, now); if (d) put(i, 'expired', `its date ${d} has passed`) }
  const rank = (i: Item) => [i.status === 'active' ? 0 : 1, -i.uses, i.created, idNum(i.id)]
  const keep: Item[] = []
  for (const i of [...live].filter(x => !out.has(x.id)).sort((a, b) => { const x = rank(a), y = rank(b); for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return x[k]! - y[k]!; return 0 })) {
    const w = words(i.text)
    const twin = keep.find(k => k.scope === i.scope && w.size >= 2 && overlap(w, words(k.text)) >= 0.7 && NEG.test(k.text) === NEG.test(i.text))
    if (twin) put(i, 'duplicate', `a near copy of ${twin.id}`)
    else keep.push(i)
  }
  for (const i of live) {
    const idle = Math.floor((now - Math.max(i.lastUsed, i.created)) / 86_400_000)
    if (i.status === 'candidate' && idle >= CANDIDATE_DAYS) put(i, 'unconfirmed', `a candidate for ${idle} days nobody confirmed`)
  }
  return [...out.values()].sort((a, b) => idNum(a.id) - idNum(b.id))
}
// the items of a full scope to offer for retirement, the first one best: expired (a date that passed), of a closed thread, a near copy, an unconfirmed candidate,
// then the least used and the oldest. Pure; nothing is retired here.
export function fullCandidates(here: Item[], now: number, closed: ReadonlySet<string>): FullCand[] {
  const grouped = new Map(groupItems(here, now, closed).map(c => [c.id, c]))
  const order: Record<Group, number> = { expired: 0, closed: 1, duplicate: 2, unconfirmed: 3 }
  const rank = (i: Item): number => { const g = grouped.get(i.id); return g ? order[g.group] : 4 }
  return [...here].sort((a, b) => rank(a) - rank(b) || a.uses - b.uses || a.created - b.created || idNum(a.id) - idNum(b.id))
    .map(i => ({ id: i.id, text: i.text, why: grouped.get(i.id)?.why ?? `used ${i.uses}x, ${i.created ? `kept ${ageText(now, i.created)}` : 'oldest'}` }))
}
export async function retireCandidates(h: Host, home: string, o: { scope?: string } = {}): Promise<RetireCand[]> {
  const items = (await readItems(h, home)).filter(i => i.status !== 'retired' && (!o.scope || i.scope === o.scope))
  return groupItems(items, await h.clock.now(), await closedThreadScopes(h, home, items))
}

// ---- prune: suggestions only -----------------------------------------------------------------------------------------------------
export const PRUNE_DAYS = 30
export async function pruneSuggestions(h: Host, home: string): Promise<string> {
  const now = await h.clock.now()
  const items = (await readItems(h, home)).filter(i => i.status !== 'retired')
  const out: string[] = []
  const groups = new Map(groupItems(items, now, await closedThreadScopes(h, home, items)).map(c => [c.id, c]))
  for (const i of items) {
    const idle = Math.floor((now - Math.max(i.lastUsed, i.created)) / 86_400_000)
    const newer = items.find(j => j !== i && j.scope === i.scope && j.created > i.created && j.status === 'active' && overlap(words(i.text), words(j.text)) >= 0.5 && NEG.test(i.text) !== NEG.test(j.text))
    let why = ''
    if (newer) why = `contradicted by the newer ${newer.id} ("${newer.text.slice(0, 50)}")`
    else if (i.status === 'candidate' && idle >= 7) why = `a candidate for ${idle} days nobody confirmed`
    else if (!INDEX_KINDS.includes(i.kind) && i.uses === 0 && idle >= PRUNE_DAYS) why = `a ${i.kind} never used in ${idle} days`
    else if (i.scope.startsWith('thread:') && (await readJson<{ state?: string } | null>(h, `${threadsDir(home)}/${i.scope.slice(7)}/thread.json`, null))?.state === 'closed') why = `its thread ${i.scope.slice(7)} is closed`
    else if (groups.has(i.id)) why = groups.get(i.id)!.why // expired (a date that has passed) or a near copy of another item
    if (why) out.push(`retire ${i.id} (${i.scope}): "${i.text.slice(0, 60)}": ${why}`)
  }
  return out.length ? `${out.length} to consider (nothing was changed; lean_memory retire <id> does it):\n${out.join('\n')}` : 'nothing to prune'
}
