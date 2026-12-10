// 1.0.52: the user asks for a reviewer model and effort ("review PR 12 on fable at xhigh", "model=opus effort=high"). A script reads the words (never a model), so the
// same sentence always means the same review. No new tool field: the ask travels in the `model` input of lean_review prepare as "<model>[:<effort>]" ("fable:xhigh",
// "opus@high", "xhigh"), and a review thread keeps the words it was started with in its marker (reviewkind.ts). Pure functions; the rules that use them live in
// reviewtool.ts (prepare), reviewrisk.ts (the effort) and reviews.ts (the push gate).
import { modelFamily } from './models'

export type AskEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const ASK_EFFORTS: readonly AskEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export type ReviewAsk = { model?: string; effort?: AskEffort }
export const effortRank = (e: string): number => ASK_EFFORTS.indexOf(e as AskEffort)
// the shipped reviewer: sonnet at high (agents/reviewer.md); anything above either is "above the default" and costs more
export const DEFAULT_REVIEW = { model: 'sonnet', effort: 'high' } as const
const FAMILIES = ['haiku', 'sonnet', 'opus', 'fable']
const EFFORT_WORD = 'xhigh|x-high|extra[- ]high|maximum|max|high|medium|med|low'
const EFFORT_LIST = 'low, medium, high, xhigh, max'

export function effortOf(word: unknown): AskEffort | null {
  const w = String(word ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (w === 'low' || w === 'medium' || w === 'high' || w === 'xhigh' || w === 'max') return w
  if (w === 'med') return 'medium'
  if (w === 'x-high' || w === 'extra high' || w === 'extra-high') return 'xhigh'
  if (w === 'maximum') return 'max'
  return null
}
// the alias the Agent call takes (haiku | sonnet | opus | fable); `claude-fable-5-2` and `claude-opus-5-5` are the ids of the aliases. null = not a known family.
export function modelOf(word: unknown): string | null {
  const w = String(word ?? '').trim().toLowerCase()
  const f = modelFamily(w)
  return FAMILIES.includes(f) && /^(?:[a-z0-9.]*\.)?(?:claude-)?(?:\d+(?:[-.]\d+)*-)?(haiku|sonnet|opus|fable)(?:-\d[\w.]*)*$/.test(w) ? f : null
}

// ---- natural words ------------------------------------------------------------------------------------------------------------------------------------
// A model is named by a cue word ("on fable", "with opus", "using claude-fable-5-2", "model: opus"), a key (model=opus), a pair ("opus high") or a full id; an effort by a key,
// by the word "effort" after a cue ("at max effort", ", x-high effort") or before the value ("effort high"), by "at <effort>" that ends the clause, or by a pair after the model. A bare "opus", a "high level
// overview", "fable.ts at high risk" are topics, not requests. Two different models or efforts are an error, never a guess.
const MODEL_TOKEN = '(?:claude-)?(?:\\d+(?:[-.]\\d+)*-)?(haiku|sonnet|opus|fable)(?:-\\d[\\w.]*)*(?![\\w-]|\\.\\w)'
export function parseReviewAsk(text: unknown): ReviewAsk & { bad?: string } {
  const t = ` ${String(text ?? '').toLowerCase()} `
  const out: ReviewAsk & { bad?: string } = {}
  // keys: `=` is strict (an unknown value is named), `:` only counts when the value is one we know (prose says "model: the reviewer")
  const key = (name: string, strict: (v: string) => string | null | undefined): string | undefined => {
    for (const m of t.matchAll(new RegExp(`(?:^|[\\s,;(])(?:review\\.)?${name}\\s*(=|:)\\s*([\\w.-]+)`, 'g'))) {
      if (m[2] === 'auto') continue // auto = no ask
      const v = strict(m[2]!)
      if (v) return v
      if (m[1] === '=') { out.bad = name === 'model' ? `model "${m[2]}" is not one of ${FAMILIES.join(', ')}` : `effort "${m[2]}" is not one of ${EFFORT_LIST}`; return undefined }
    }
    return undefined
  }
  const km = key('model', v => modelOf(v))
  const ke = key('effort', v => effortOf(v))
  if (out.bad) return { bad: out.bad }
  const models: string[] = []
  const efforts: string[] = []
  const add = (list: string[], v: string | null) => { if (v && !list.includes(v)) list.push(v) }
  {
    for (const m of t.matchAll(new RegExp(`\\b(?:on|with|using|use|via|by|model)\\s+(?:the\\s+)?${MODEL_TOKEN}`, 'g'))) add(models, modelOf(m[1]))
    for (const m of t.matchAll(/\bclaude-(?:\d+(?:[-.]\d+)*-)?(haiku|sonnet|opus|fable)(?:-\d[\w.]*)*(?![\w-]|\.\w)/g)) add(models, modelOf(m[1]))
    for (const m of t.matchAll(new RegExp(`\\b${MODEL_TOKEN}\\s+(?:at\\s+)?(${EFFORT_WORD})(?![\\w-])(?=\\s*(?:[,.;:!?)]|$|\\b(?:and|on|with|for|please|effort)\\b))`, 'g'))) { add(models, modelOf(m[1])); add(efforts, effortOf(m[2]!)) }
  }
  {
    for (const m of t.matchAll(new RegExp(`(?:\\b(?:at|with|using|use|in|on)\\s+|[,;:]\\s*)(${EFFORT_WORD})\\s+(?:effort|reasoning|thinking)\\b`, 'g'))) add(efforts, effortOf(m[1]))
    for (const m of t.matchAll(new RegExp(`\\b(?:effort|reasoning|thinking)\\s+(?:at\\s+|of\\s+|to\\s+)?(${EFFORT_WORD})(?![\\w-])(?!\\s+\\d)`, 'g'))) add(efforts, effortOf(m[1]))
    for (const m of t.matchAll(new RegExp(`\\bat\\s+(${EFFORT_WORD})(?=\\s*(?:[,.;:!?)]|$|\\b(?:and|on|with|for|please|effort)\\b))`, 'g'))) add(efforts, effortOf(m[1]))
  }
  if (km && models.some(x => x !== km)) return { bad: `the request names two models (${[km, ...models.filter(x => x !== km)].join(', ')}): say one` }
  if (ke && efforts.some(x => x !== ke)) return { bad: `the request names two efforts (${[ke, ...efforts.filter(x => x !== ke)].join(', ')}): say one` }
  if (km) out.model = km
  else if (models.length > 1) return { bad: `the request names two models (${models.join(', ')}): say one` }
  else if (models[0]) out.model = models[0]
  if (ke) out.effort = ke as AskEffort
  else if (efforts.length > 1) return { bad: `the request names two efforts (${efforts.join(', ')}): say one` }
  else if (efforts[0]) out.effort = efforts[0] as AskEffort
  return out
}

// ---- the `model` input of lean_review prepare ---------------------------------------------------------------------------------------------------------
// "fable", "claude-fable-5-2", "fable:xhigh", "opus@high", "opus high", "xhigh" (an effort alone), ":max". null = no ask (empty, "auto", not a string); an unknown name
// is passed through as before (expensive.ts treats a name it cannot read as expensive); a word that is neither a model nor an effort after a model is an error.
export function parseModelInput(v: unknown): ReviewAsk | { error: string } | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || s.toLowerCase() === 'auto') return null
  const out: ReviewAsk = {}
  for (const w of s.split(/[\s:@]+/).filter(Boolean)) {
    const e = effortOf(w)
    const m = modelOf(w)
    if (e && !out.effort) out.effort = e
    else if (m && !out.model) out.model = m
    else if (!out.model && !out.effort && !e) out.model = w.slice(0, 80) // an unknown name, first
    else return { error: `effort "${w.slice(0, 20)}" is not one of ${EFFORT_LIST}` }
  }
  return out
}

// the `model` input spelling of an ask ("fable:xhigh"), what the brief and the thread's marker carry
export const askKey = (a: ReviewAsk): string => [a.model, a.effort].filter(Boolean).join(a.model && a.effort ? ':' : '')
// the words the reply and the plan use
export const askSays = (a: ReviewAsk): string => `${a.model ?? 'the default model'} ${a.effort ? `at ${a.effort} effort` : 'at the usual effort'}`.replace('the default model at the usual effort', 'the default review')
export const isAboveDefault = (a: ReviewAsk): boolean => (!!a.model && modelRank(a.model) > modelRank(DEFAULT_REVIEW.model)) || (!!a.effort && effortRank(a.effort) > effortRank(DEFAULT_REVIEW.effort))
export const ABOVE_DEFAULT = `above the default (${DEFAULT_REVIEW.model}, ${DEFAULT_REVIEW.effort}): it costs more than the usage estimate says (the estimate counts earlier ${DEFAULT_REVIEW.model} passes)`

// ---- the runner ceiling ---------------------------------------------------------------------------------------------------------------------------------
// The reviewer is a read-only runner: the user's `readers.model` / `readers.effort` ceiling (runnerpref.ts, per job `check`) caps what an ASKED review may use. A refusal names the
// ceiling and the way out; nothing is lowered to fit, nothing is started.
export const modelRank = (m: string): number => { const f = modelFamily(m); return f === 'haiku' ? 0 : f === 'sonnet' ? 1 : 2 } // opus, fable and a name nobody knows rank above sonnet
export function ceilingRefusal(pref: { model?: string; effort?: string }, a: ReviewAsk): string | null {
  const over: string[] = []
  if (a.model && pref.model && modelRank(a.model) > modelRank(pref.model)) over.push(`${a.model} is above your readers.model ceiling (${pref.model})`)
  if (a.effort && pref.effort && effortRank(a.effort) > effortRank(pref.effort)) over.push(`${a.effort} is above your readers.effort ceiling (${pref.effort})`)
  if (!over.length) return null
  return `${over.join(' and ')}: the reviewer is a read-only runner and your preference caps runners (config readers.model / readers.effort, per job readers.modelByJob.check / readers.effortByJob.check). The review was not started and not lowered to fit: it would not be the review you asked for. To have it, raise the ceiling (lean_config set readers.model ${a.model ?? '<model>'} / readers.effort ${a.effort ?? '<effort>'}), or ask for a review within it`
}
