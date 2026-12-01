// The words of a "still waiting" report, pure and without imports (repeatreport.ts uses them, and so does scripts/waiting-reports.mjs, which loads this file alone).
// 1.0.44 (field: three threads sent "waiting for a worker" / "nothing removed yet" again and again, each one a desk turn): a short plain report that only says it still
// waits (WAIT_PHRASES) and brings no fact is held while the thread's previous report was such a wait too, unless WAIT_THROTTLE_MS passed since the last one that was forwarded:
// then ONE goes through (the batch, the card says how many were held). A fact = a word of NEWS_WORDS not seen in the run so far (failed, merged, ready ...), a number other
// than a clock time or a worker id that was not in the run, or more than NOVEL_MAX words the run did not have.
export const WAIT_THROTTLE_MS = 30 * 60_000
export const SHORT = 240 // a wait counts only in a short, plain report: progress text around it is news
const NOVEL_MAX = 1
const WAIT_PHRASES = [
  /\b(?:still\s+|currently\s+)?(?:waiting|awaiting|waits)\b/i,
  /\bnothing\s+(?:\w+\s+){0,2}(?:yet|so far|new|changed)\b/i,
  /\bno\s+(?:change|changes|news|update|updates|progress|result|results)\b/i,
  /\b(?:not|isn't|hasn't|haven't|no)\s+(?:\w+\s+){0,2}(?:yet|started|finished|returned)\b/i,
  /\bstill\s+(?:running|working|in progress|pending|queued|nothing)\b/i,
]
const NEWS_WORDS = new Set(['failed', 'fail', 'fails', 'error', 'errors', 'ready', 'done', 'finished', 'completed', 'merged', 'pushed', 'opened', 'created', 'found', 'passed', 'green', 'red', 'denied', 'approved', 'conflict', 'conflicts', 'timeout', 'crashed', 'refused', 'blocked', 'unblocked', 'stuck', 'hung', 'broken', 'rejected', 'cancelled', 'canceled', 'killed', 'missing', 'lost', 'unreachable', 'stalled', 'limit', 'quota', 'aborted', 'crash', 'oom', 'cannot', 'unable', 'wrong', 'succeeded', 'success', 'resolved', 'arrived', 'came'])
const STOP = new Set(['the', 'a', 'an', 'for', 'on', 'of', 'to', 'in', 'is', 'are', 'it', 'its', 'my', 'and', 'but', 'so', 'still', 'waiting', 'awaiting', 'waits', 'nothing', 'yet', 'no', 'not', 'new', 'change', 'changes', 'changed', 'news', 'update', 'updates', 'progress', 'result', 'results', 'far', 'currently', 'now', 'again', 'since', 'with', 'has', 'have', 'been', 'was', 'will', 'then', 'that', 'this'])
const CLOCK = /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:z|utc|am|pm)?\b|\bw\d+\b|\bt\d+\b/gi

// lower case, digits as #, punctuation out, words joined by one space: "Still waiting for worker w3 (13:42)." == "still waiting for worker w# #:#"
export function normText(text: string): string {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/[^\p{L}\p{N}# ]+/gu, ' ').replace(/\s+/g, ' ').trim()
}
export const isWaitText = (text: string): boolean => text.trim().length <= SHORT && WAIT_PHRASES.some(re => re.test(text))
export const wordsOf = (text: string): string[] => [...new Set(normText(text.replace(CLOCK, ' ')).split(' ').filter(w => w.length >= 3 && w !== '#' && !STOP.has(w)))].slice(0, 60)
export const numsOf = (text: string): string[] => [...new Set((text.replace(CLOCK, ' ').match(/\b\d+\b/g) ?? []))].slice(0, 20)
// true when `text` carries something the run so far (prev.words / prev.nums, the union of the held reports) did not say
export function isNews(prev: { words?: string[]; nums?: string[] }, text: string): boolean {
  const have = new Set(prev.words ?? [])
  const novel = wordsOf(text).filter(w => !have.has(w))
  if (novel.some(w => NEWS_WORDS.has(w))) return true
  const nums = new Set(prev.nums ?? [])
  if (numsOf(text).some(n => !nums.has(n))) return true
  return novel.length > NOVEL_MAX
}
// is `text` a report with no new fact after `prevText` (the same text modulo the clock and digits, or two short waits that differ by no fact)?
export const noNewFact = (prevText: string, text: string): boolean => {
  const n = normText(text)
  // the same words AND the same numbers ("4 of 10 passed" -> "5 of 10 passed" is progress, though normText turns digits into #)
  if (n && n === normText(prevText)) return numsOf(prevText).join(',') === numsOf(text).join(',')
  return isWaitText(text) && isWaitText(prevText) && !isNews({ words: wordsOf(prevText), nums: numsOf(prevText) }, text)
}
