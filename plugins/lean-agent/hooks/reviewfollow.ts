// 1.0.58, by script: findings a thread could not post are kept and named to the desk; after a finished external review with nothing posted,
// the desk's question (post / vote / leave) is made here. A post or a vote is then its own request with its own Approve.
import type { Host } from './state'
import { setNotice } from './notices'
import { voteAdvice } from './prvote'

export type Unposted = { where: string; text: string; why: string; ts: number }
export const UNPOSTED_MAX = 20
const key = (thread: string) => `review.unposted.${thread}`
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
export const excerpt = (s: string, n = 80): string => (flat(s).length > n ? `${flat(s).slice(0, n - 1)}…` : flat(s))
export const unpostedText = (l: Pick<Unposted, 'where' | 'text' | 'why'>[]): string => l.map(u => `${u.where} "${excerpt(u.text)}" (${u.why})`).join('; ')

export async function unpostedOf(h: Host, thread: string): Promise<Unposted[]> {
  const v = await h.store.get(key(thread)).catch(() => undefined)
  return Array.isArray(v) ? (v as Unposted[]).filter(u => u && typeof u.where === 'string' && typeof u.text === 'string') : []
}
// kept until the desk was asked about them (a later post of the same text drops one: see `remaining`); one pane notice names them
export async function noteUnposted(h: Host, thread: string, items: Omit<Unposted, 'ts'>[]): Promise<void> {
  if (!items.length) return
  const ts = await h.clock.now()
  const have = await unpostedOf(h, thread)
  const next = [...have.filter(u => !items.some(i => i.where === u.where && i.text === u.text)), ...items.map(i => ({ ...i, ts }))].slice(-UNPOSTED_MAX)
  await h.store.set(key(thread), next).catch(() => undefined)
  await setNotice(h, `unposted-${thread}`, `${thread}: ${next.length} review finding${next.length === 1 ? '' : 's'} NOT posted: ${unpostedText(next)}`)
}
// the texts that went out (recorded at send time, never read back from a request's params: a partly done batch holds failed texts too)
const pkey = (thread: string) => `review.posted.${thread}`
export async function postedOf(h: Host, thread: string): Promise<string[]> {
  const v = await h.store.get(pkey(thread)).catch(() => undefined)
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}
export async function notePosted(h: Host, thread: string, texts: string[]): Promise<void> {
  const add = texts.map(flat).filter(Boolean)
  if (add.length) await h.store.set(pkey(thread), [...(await postedOf(h, thread)), ...add].slice(-100))
}
// a done report was handled (asked, or nothing left): both lists start over
export async function clearUnposted(h: Host, thread: string): Promise<void> {
  await h.store.set(key(thread), null).catch(() => undefined)
  await h.store.set(pkey(thread), null).catch(() => undefined)
  await setNotice(h, `unposted-${thread}`, null)
}
// the ones no text that went out carries (a later general comment quotes it)
export const remaining = (l: Unposted[], sent: string[]): Unposted[] => l.filter(u => !flat(u.text) || !sent.some(s => flat(s).includes(flat(u.text).slice(0, 60))))

export const FOLLOW = { post: 'Post the comments', vote: 'Vote only', leave: 'Leave it', general: 'Post them as one general comment', drop: 'Leave them' } as const
export type Follow = { question: string; options: string[] }
export type FollowIn = {
  thread: string
  label: string // "PR #42"
  project: string
  rec: { mode?: string; level?: string; verdicts?: string[]; counts?: Record<string, number> } | null // the review record of the reviewed sha (null: not a review thread)
  wrote: boolean // a request of this thread for a PR comment or vote was sent or waits for the user
  sent: string[] // the texts of its writes that went out (postedOf)
  unposted: Unposted[]
}
const count = (c: Record<string, number>) => Object.entries(c).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ')

// null = nothing to ask
export function followup(i: FollowIn): Follow | null {
  const left = remaining(i.unposted, i.sent)
  const notPosted = left.length ? ` Could not be posted as inline comments: ${unpostedText(left)}.` : ''
  const ext = !!i.rec && i.rec.mode === 'external' && i.rec.level === 'full' && !!i.rec.verdicts?.length
  if (ext && !i.wrote) {
    const counts = i.rec!.counts ?? {}
    const sev = Object.entries(counts).flatMap(([k, n]) => Array.from({ length: Math.max(0, Math.min(60, n)) }, () => k))
    // the PR's author is unknown here: never an approve (author = true); the unsigned verdicts can only make the vote stricter
    const wait = voteAdvice(sev, i.rec!.verdicts!.every(v => v === 'approve'), true).vote === 'wait-for-author'
    const vote = 'wait for author / request changes'
    const options = [...(sev.length ? [`${FOLLOW.post} (${sev.length})${wait ? ` and vote ${vote}` : ''}`] : []), ...(wait ? [`${FOLLOW.vote} (${vote})`] : []), `${FOLLOW.leave} (post nothing)`]
    if (options.length < 2 && !left.length) return null
    return { question: `${i.thread} finished the review of ${i.label} (${i.project}): verdict ${i.rec!.verdicts!.join('/')}, ${count(counts) || 'no open findings'}; nothing is posted on the PR yet.${notPosted} What next? (Send the answer to ${i.thread}: a post or a vote is then its own request with your Approve. Leave it: close ${i.thread}.)`, options }
  }
  if (!left.length) return null
  return { question: `${i.thread}: ${left.length} review finding${left.length === 1 ? '' : 's'} of ${i.label || 'its PR'} could not be posted: ${unpostedText(left)}. Post ${left.length === 1 ? 'it' : 'them'} as one general PR comment (no line anchor), or leave ${left.length === 1 ? 'it' : 'them'}? (Send the answer to ${i.thread}; a post is its own request with your Approve.)`, options: [FOLLOW.general, FOLLOW.drop] }
}
