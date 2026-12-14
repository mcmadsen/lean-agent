// ONE up-front plan for a review (1.0.50). Before, a big review met separate stops, each a new question and a new prepare: the cost above review.askAboveTokens,
// the range ("looks wrong" / the forge's file count), the held-while-throttled review, and (never said) that a thread's reviewer passes are exempt from the subagent cap only
// REVIEW_PER_SESSION per session, so 46 passes need restarts. Now `prepare` collects every confirmable limit and, when there is one, answers with ONE plan: range, areas, passes,
// usage tokens, restarts, and the limits. The user answers once; `confirm: true` covers all of them. The plan is remembered (mod store); a later prepare whose plan differs
// (another range, area count or cost class) is a new plan and is asked once more. Limits that no yes lifts (weekly cap, 5h cap) are not part of it.
import type { Host } from './state'
import { fmtTokens } from './formatusage'

export const REVIEW_PER_SESSION = 6 // reviewer passes a session runs outside the subagent cap (guard.ts REVIEW_EXEMPT)
export const restartsFor = (passes: number): number => Math.max(0, Math.ceil(passes / REVIEW_PER_SESSION) - 1)

export type Plan = { project: string; mb: string; head: string; files: number; lines: number; commits?: number; areas: number; passes: number; tokens: number; limits: string[]; from?: string /* 1.0.52: a delta plan: the sha it starts at (mb is then that sha) */; why?: string /* a full range: why no cheaper delta, and what would avoid it */; routes?: string[] /* the other routes, each with its cost */; reviewer?: string /* 1.0.52: the reviewer the user asked for, when it is above the default (model and effort): the one yes covers it */ }
const key = (thread: string) => `review.plan.${thread}`
// the part of a plan the user's yes is about: where, how many areas and passes, and the size class of the cost (a change of a few percent is the same plan)
export const fingerprint = (p: Pick<Plan, 'mb' | 'head' | 'areas' | 'passes' | 'tokens'>): string => `${p.mb}|${p.head}|${p.areas}|${p.passes}|${Math.ceil(p.tokens / 1_000_000)}M`

// a limit's own text without its "ask the user ..." instructions: the plan carries the one instruction
const core = (l: string): string => l.replace(/^prepare: /, '').replace(/\s*(Ask the user|Do NOT confirm|Never confirm|Nothing was computed|Only if the user|Go on only)[^]*$/, '').trim()

export function planText(p: Plan, changed: boolean): string {
  const r = restartsFor(p.passes)
  const sum = `${p.from ? 'DELTA since ' : 'range '}${p.mb.slice(0, 8)}..${p.head.slice(0, 8)}${p.from ? ' only' : ''} (${p.files} files / ${p.lines} lines${p.commits ? `, ${p.commits} commits` : ''}), ${p.areas} area${p.areas === 1 ? '' : 's'}, ${p.passes} reviewer pass${p.passes === 1 ? '' : 'es'}${p.reviewer ? ` on ${p.reviewer} (asked by the user, above the default sonnet / high: it costs more than the estimate)` : ''}, ~${fmtTokens(p.tokens)} usage tokens, ${r} restart${r === 1 ? '' : 's'} of this thread (it runs ${REVIEW_PER_SESSION} reviewer passes per session outside the subagent cap)`
  const extra = [p.from ? `Only since..head is reviewed (the delta), not the whole range.` : '', p.why ? `FULL RANGE because ${p.why}` : '', ...(p.routes ?? []).map(x => `Other route: ${x}`)].filter(Boolean)
  const q = `Review plan for ${p.project}: ${sum}.${p.why ? ` Full range because ${p.why}.` : ''} Limits: ${p.limits.map(core).join(' | ')}. Start it?`
  return `prepare: NOT started: ONE PLAN, ONE QUESTION${changed ? ' (the plan changed since the user said yes: this one needs a new answer)' : ''}.\nPLAN: ${sum}.${extra.length ? `\n${extra.join('\n')}` : ''}\nWhy it stops (every limit, all lifted by the same yes):\n${p.limits.map(l => `- ${core(l)}`).join('\n')}\nAsk the user NOW, once: lean_ask ${JSON.stringify(q.slice(0, 900))} with options ["yes, start","no, skip"]. After the yes run prepare again with confirm: true and the SAME ref, base and level: that one yes covers the cost, the range check, the forge file count, a held review and the ${r} restart${r === 1 ? '' : 's'}; do not ask again and do not restart for any of them (a changed base or head, area count or cost class prints a NEW plan). After a no, skip the review. Never confirm on your own.`
}

// null = go on (nothing to ask, or the user's yes is for exactly this plan); a string = prepare's reply. `confirm`: the call said confirm: true.
// The forge's file-count stop ("wrong range") is lifted only by a yes to a plan that LISTED it for this very range: `forge` marks a plan that carries it. A bare confirm with no stored plan
// keeps its 1.0.49 meaning for the cost and range limits, never for this one. `scoped` (an area pass of a confirmed review) carries the parent plan's range (mb, head): a confirmed plan of
// that range covers it without a new question (its areas, passes and cost are the parent's), an unconfirmed one is judged like any prepare.
const rangeOf = (p: Pick<Plan, 'mb' | 'head'>): string => `${p.mb}|${p.head}`
export async function planStop(h: Host, thread: string, p: Plan & { forge?: boolean; scoped?: boolean }, confirm: boolean): Promise<string | null> {
  if (!p.limits.length) return null
  const get = async (k: string): Promise<string> => ((await h.store.get(k).catch(() => undefined)) as string | undefined) ?? ''
  const range = rangeOf(p)
  if (p.scoped && (await get(`${key(thread)}.ok`)) === range) return null
  const fp = fingerprint(p)
  const asked = await get(key(thread))
  const forgeOk = !p.forge || (await get(`${key(thread)}.forge`)) === range // the stored plan (the one the user was asked) listed the forge limit for this range
  if (confirm && (!asked || asked === fp) && forgeOk) {
    await h.store.set(`${key(thread)}.ok`, range).catch(() => undefined) // the user's yes for this range: its area passes are not asked again
    return null // the yes is for this very plan, or no plan was asked before (a confirm made first keeps its 1.0.49 meaning: the call itself is the user's word)
  }
  await h.store.set(key(thread), fp).catch(() => undefined)
  await h.store.set(`${key(thread)}.forge`, p.forge ? range : '').catch(() => undefined)
  return planText(p, confirm && !!asked)
}
