// DUPLICATE-CREATE GUARD (1.0.41, remote-write-outcome-to-thread): a thread that did not get the outcome of its create asks for it again and makes a duplicate. A request of
// `ado-workitem-create` / `gh-issue-create` whose title (normalised) is the title of a work item / issue the SAME thread created successfully in the last 24 h is refused BEFORE it
// is shown or sent, with the id of the one that exists. The user's own typed words ("create another", "create a second one") lift it ONCE (the prompt is marked used).
// Reads the request records (the executed ones carry their result line: deskactions.ts RequestExit.result); writes only the "used" mark of the typed words.
import { recentPrompts } from './humanprompts'
import type { Host } from './state'

export const SAME_TITLE_MS = 24 * 3_600_000
const USED = 'dup.lifted' // the ts of the newest typed prompt that already lifted the guard once
export const GUARDED_KINDS = ['ado-workitem-create', 'gh-issue-create']
const ANOTHER = /\b(?:create|make|open|add)\s+(?:another|a\s+second|one\s+more|a\s+duplicate)\b/i
const PLACE = ['org', 'project', 'repo']
type Row = { id: string; thread: string; kind: string; params: Record<string, unknown>; exit?: { kind: string; ts: number; result?: string } }

const namesOtherThread = (text: string, thread: string): boolean => [...text.matchAll(/(?<![\w-])t\d{1,9}(?![\w-])/gi)].some(m => m[0].toLowerCase() !== thread)
export const normTitle = (s: unknown): string => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

// -> { refuse } (the text for the thread), or { lift } (the typed prompt that allows this one: mark it used once the request is stored), or {}
export async function dupCreate(h: Host, thread: string, kind: string, params: Record<string, unknown>, all: Row[], now: number): Promise<{ refuse?: string; lift?: number }> {
  if (!GUARDED_KINDS.includes(kind)) return {}
  const title = normTitle(params.title)
  if (!title) return {}
  const same = all
    .filter(r => r.thread === thread && r.kind === kind && r.exit?.kind === 'executed' && typeof r.exit.result === 'string' && r.exit.result.startsWith('created ') && now - r.exit.ts <= SAME_TITLE_MS && normTitle(r.params?.title) === title && PLACE.every(k => normTitle(r.params?.[k]) === normTitle(params[k]))) // (the same place: another project or repository is another item)
    .sort((a, b) => b.exit!.ts - a.exit!.ts)[0]
  if (!same) return {}
  const used = Number(await h.store.get(USED).catch(() => 0)) || 0
  const typed = (await recentPrompts(h).catch(() => [])).filter(p => p.ts > Math.max(used, same.exit!.ts) && ANOTHER.test(p.text) && namesOtherThread(p.text, thread) === false).sort((a, b) => b.ts - a.ts)[0] // (newer than the create it lifts; not meant for another thread)
  if (typed) return { lift: typed.ts }
  const m = /^created (WI \d+|issue)(?: (\S+))?$/.exec(same.exit!.result!.trim())
  const what = m ? `${m[1]} (same title)${m[2] ? ` ${m[2]}` : ''}` : `${same.exit!.result!.replace(/^created /, '')} (same title)`
  return { refuse: `${same.id} already created ${what}: use it, or say 'create another' in the chat (a duplicate is only made when you ask for one)` }
}
export async function markLifted(h: Host, ts: number): Promise<void> {
  await h.store.set(USED, ts).catch(() => undefined)
}
