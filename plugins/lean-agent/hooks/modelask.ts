// The desk asks the user about a request for an expensive model (opus / fable): the same shape as the remote-write question (deskactions.ts questionOf).
// Pure: the canonical question, the run plan of a review ask ("1 opus and 5 sonnet runs"), and the open-approval notice. The answer is read from the
import type { ModelRequest } from './expensive'
import { REVIEW_PER_SESSION } from './reviewplan'

export const MODEL_APPROVE = 'Approve'
export const MODEL_DENY = 'Deny'
export const MODEL_SONNET = 'Use sonnet instead'
export const MODEL_HEADER = /\[model request (m\d{1,16}-\d{1,9}), check ([0-9a-f]{12})\]/
export const REVIEW_PER_REVIEW = 4

// a short, stable code over what the user is shown (not a secret: the id names a request that only the mod's store can hold)
export function modelCheck(r: Pick<ModelRequest, 'id' | 'thread' | 'model' | 'effort' | 'reason' | 'action' | 'runs' | 'usage'>): string {
  const s = [r.id, r.thread, r.model, r.effort ?? '', r.reason, r.action, r.runs ?? '', r.usage ?? ''].join('\u0001')
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0
    b = Math.imul(b + s.charCodeAt(i), 0x85ebca6b) >>> 0
  }
  return (a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')).slice(0, 12)
}

export type ModelQuestion = { question: string; options: { label: string; description: string }[] }
export function modelQuestion(r: ModelRequest): ModelQuestion {
  const who = r.thread === 'desk' ? 'the desk' : r.thread
  const lines = [
    `Allow ${r.family} for ${who}? [model request ${r.id}, check ${modelCheck(r)}]`,
    '---',
    `Model: ${r.model}`,
    `Effort: ${r.effort ?? 'the usual'}`,
    `Thread: ${r.thread}`,
    `Expected usage: ${r.usage ?? `more than a sonnet run (${r.family} is weighted higher); no estimate for this request`}`,
    ...(r.runs ? [`Runs: ${r.runs}`] : []),
    `Why: ${r.reason}`,
    '---',
    `Approve lets ${who} use ${r.family} (until it closes, at most 24 h). Nothing runs on ${r.family} before your answer.`,
  ]
  const sonnet = r.action === 'review' ? 'restart the review with the sonnet passes (no opus / fable pass)' : r.thread === 'desk' ? 'nothing changes for the desk (it stays on its model)' : `start ${who} on sonnet`
  return {
    question: lines.join('\n'),
    options: [
      { label: MODEL_APPROVE, description: `allow ${r.family} for ${who}; the mod records your yes and goes on` },
      { label: MODEL_DENY, description: `no ${r.family}; ${who} is told` },
      { label: MODEL_SONNET, description: sonnet },
    ],
  }
}
// the line a reply gives the desk: paste the question exactly, with these options
// a deduped request the user already denied: no question is offered again
export const deniedAskLine = (r: ModelRequest): string => `The user already denied ${r.family} for ${r.thread} (request ${r.id}): there is no question to ask. Do not start ${r.family} and do not use another model in its place; report it to the desk.`
export const modelAskLine = (r: ModelRequest): string => {
  const q = modelQuestion(r)
  return `Ask the user NOW with AskUserQuestion (header "${r.family} approval", one question, paste it exactly): ${JSON.stringify(q.question)}\noptions (exactly these labels): ${q.options.map(o => `${o.label}: ${o.description}`).join(' | ')}\nThe user's Approve there is the written yes (the mod records it by script). Do not start ${r.family} yourself and do not use another model in its place.`
}

// ---- the run plan of a review ask ---------------------------------------------------------------------------------------------------------------
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
export type RunMix = { model: string; n: number }[]
// "1 opus and 5 sonnet runs", "one opus pass + three sonnet", "2x sonnet": counts per family. [] = the words give no counts.
export function parseRuns(text: unknown): RunMix {
  const t = String(text ?? '').toLowerCase()
  const out: RunMix = []
  const words = Object.keys(NUM).filter(w => w.length > 2).join('|')
  for (const m of t.matchAll(new RegExp(`(?:^|[^\\w.])(\\d{1,2}|${words})\\s*(?:x\\s*)?(haiku|sonnet|opus|fable)\\b`, 'g'))) {
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : NUM[m[1]!]
    if (!n) continue
    const hit = out.find(x => x.model === m[2])
    if (hit) hit.n += n
    else out.push({ model: m[2]!, n })
  }
  return out
}
export type RunPlan = { asked: number; runs: number; mix: RunMix; limit: string; text: string }
// What really runs: at most `perReview` passes in one review (and a session runs `perSession` outside the subagent cap). The expensive passes are kept first, the
export function runPlan(mix: RunMix, perReview = REVIEW_PER_REVIEW, perSession = REVIEW_PER_SESSION): RunPlan {
  const asked = mix.reduce((n, x) => n + x.n, 0)
  const say = (m: RunMix) => m.map(x => `${x.n} ${x.model}`).join(' + ')
  if (!asked) return { asked: 0, runs: 0, mix: [], limit: '', text: '' }
  const order = [...mix].sort((a, b) => Number(/opus|fable/.test(b.model)) - Number(/opus|fable/.test(a.model)))
  let left = Math.min(asked, perReview)
  const kept: RunMix = []
  for (const x of order) {
    const n = Math.min(x.n, left)
    if (n > 0) kept.push({ model: x.model, n })
    left -= n
  }
  const runs = kept.reduce((n, x) => n + x.n, 0)
  if (asked <= perReview) return { asked, runs, mix: kept, limit: '', text: `You asked for ${asked} reviewer run${asked === 1 ? '' : 's'} (${say(mix)}): all ${asked} run (limit: ${perReview} per review, ${perSession} per session).` }
  return { asked, runs, mix: kept, limit: 'per review', text: `You asked for ${asked} reviewer runs (${say(mix)}), but one review runs at most ${perReview} reviewer passes (limit per review; ${perSession} per session), so ${runs} will run: ${say(kept)}. The other ${asked - runs} do not run in this review; ask for a second review if you want them.` }
}

// ---- the notice for an approval that stays open ------------------------------------------------------------------------------------------------
export type OpenAsk = { id: string; thread: string; what: string; since: number }
// the asks open for at least `afterMs` that were not named yet (ids in `noticed`)
export const dueAsks = (open: OpenAsk[], now: number, afterMs: number, noticed: ReadonlySet<string>): OpenAsk[] => open.filter(o => o.since > 0 && now - o.since >= afterMs && !noticed.has(o.id))
export const askNotice = (o: OpenAsk, now: number): string => `${o.thread} has waited ${Math.max(1, Math.round((now - o.since) / 60_000))} min for your answer to ${o.id}: ${o.what}. Ask the user now with AskUserQuestion (lean_thread action-list has the question word for word)`
