// 1.0.35: a thread that reports "still waiting for the worker" again and again must not reach the desk again and again (field: repeated waiting reports, partly asked for
// by a desk instruction). By script, no model: a `working` / `waiting` report whose normalised text equals the thread's previous report, or that names the SAME WAIT TARGET
// ("waiting for the worker") in a short text, is RECORDED here (a counter and the time of the first one) and NOT written to the desk's inbox or sent to the desk. The thread is
// told so in its tool result. The list shows "waiting for worker since 13:42 (3 repeats)" while nothing else happened since (threads.ts list, waitLine).
// Never deduplicated: done, blocked, a report with an approval, an action request, `important`, a question mark, or a state that changed.
// 1.0.44 (waitwords.ts holds the words): a wait RUN: a short plain waiting report with no new fact ("nothing removed yet" after "waiting for a worker") is held while the previous
// report was a wait too, and ONE waiting report goes through per WAIT_THROTTLE_MS (30 minutes); the card keeps counting. Every report is also counted in report-stats.json
// (forwarded, held, characters held), the data of scripts/waiting-reports.mjs.
import { threadsDir, readJson, writeJson } from './state'
import type { Host } from './state'
import { SHORT, WAIT_THROTTLE_MS, isNews, isWaitText, normText, numsOf, wordsOf } from './waitwords'
export { WAIT_THROTTLE_MS, isNews, isWaitText, noNewFact, normText } from './waitwords'

const WAIT_LINE_MAX_MS = 6 * 3_600_000 // a wait line older than this is not shown

export type LastReport = { state: string; norm: string; target: string; since: number; last: number; repeats: number; wait?: boolean; fwd?: number; words?: string[]; nums?: string[] }
export const lastReportFile = (home: string, id: string) => `${threadsDir(home)}/${id}/last-report.json`
// the counters of one thread (the data of scripts/waiting-reports.mjs): forwarded / held reports and the characters held, since `since`
export type ReportStats = { since: number; forwarded: number; held: number; heldChars: number }
export const reportStatsFile = (home: string, id: string) => `${threadsDir(home)}/${id}/report-stats.json`
async function countReport(h: Host, home: string, id: string, ts: number, held: boolean, chars: number): Promise<void> {
  const file = reportStatsFile(home, id)
  const s = await readJson<ReportStats | null>(h, file, null)
  const cur: ReportStats = s && typeof s.forwarded === 'number' && typeof s.held === 'number' ? s : { since: ts, forwarded: 0, held: 0, heldChars: 0 }
  await writeJson(h, file, held ? { ...cur, held: cur.held + 1, heldChars: (cur.heldChars || 0) + chars } : { ...cur, forwarded: cur.forwarded + 1 })
}
const REPEATABLE = new Set(['working', 'waiting'])

const TARGET = /\b(?:still\s+|currently\s+)?(?:waiting|awaiting|waits)\s+(?:for|on)\s+(?:the\s+|a\s+|an\s+|my\s+|its\s+)?([a-z][a-z0-9 _-]{0,40}?)(?=\s*(?:[.,;:!?(\n]|$)|\s+(?:to|before|until|since|so|and|but|then|which)\b)/i
// "waiting for the worker to finish" -> "worker"; '' when the text names none
export function waitTarget(text: string): string {
  const m = TARGET.exec(text.trim().replace(/\s+/g, ' '))
  return m ? normText(m[1]!).replace(/#/g, '').replace(/\s+/g, ' ').trim() : ''
}
export const sameReport = (prev: LastReport | null, state: string, text: string): boolean => {
  if (!prev || prev.state !== state || !REPEATABLE.has(state)) return false
  const norm = normText(text)
  if (norm && norm === prev.norm) return !(prev.nums && numsOf(text).some(n => !prev.nums!.includes(n))) // (digits are # in norm: a number the run did not have is progress)
  const target = waitTarget(text)
  return !!target && target === prev.target && text.trim().length <= SHORT && !isNews(prev, text) // (1.0.44: "waiting for the worker; it hit an error" names the same target and is news)
}
// the machine's local time, like the budget view (1.0.44: it was UTC, next to local times elsewhere)
const hhmm = (ts: number) => `${String(new Date(ts).getHours()).padStart(2, '0')}:${String(new Date(ts).getMinutes()).padStart(2, '0')}`

// null = a new report: it was noted and goes on to the desk as before; else the sentence for the thread (it was a repeat: recorded, not forwarded)
export async function noteReport(h: Host, home: string, id: string, rep: { state: string; text: string; ts: number; plain: boolean }): Promise<string | null> {
  try {
    const file = lastReportFile(home, id)
    const prev = await readJson<LastReport | null>(h, file, null)
    const state = rep.state
    const known = prev && typeof prev.norm === 'string' ? prev : null
    const wait = REPEATABLE.has(state) && isWaitText(rep.text)
    const union = (p: LastReport | null): string[] => [...new Set([...(p?.words ?? []), ...wordsOf(rep.text)])].slice(0, 60)
    const unionNums = (p: LastReport | null): string[] => [...new Set([...(p?.nums ?? []), ...numsOf(rep.text)])].slice(0, 20)
    // (a repeat of a WAIT report is held only inside the 30 minutes; the one after goes through below, like any waiting report)
    if (rep.plain && sameReport(known, state, rep.text) && !(known?.wait && rep.ts - (known.fwd ?? known.since) >= WAIT_THROTTLE_MS)) {
      const repeats = (prev!.repeats || 0) + 1
      await writeJson(h, file, { ...prev!, last: rep.ts, repeats })
      await countReport(h, home, id, rep.ts, true, rep.text.length).catch(() => undefined)
      return `recorded, NOT sent to the desk again: the same ${state} report as before (${repeats} repeat${repeats > 1 ? 's' : ''} since ${hhmm(prev!.since)}). The desk sees "waiting${prev!.target ? ` for ${prev!.target}` : ''} since ${hhmm(prev!.since)} (${repeats} repeat${repeats > 1 ? 's' : ''})" in its list. Do not report the same wait again: do other work or end your turn, and report when something changes.`
    }
    // a wait run: the previous report was a wait of the same state and this one brings no fact (isNews)
    const run = rep.plain && wait && known && known.wait === true && known.state === state && !isNews(known, rep.text) ? known : null
    if (run && rep.ts - (run.fwd ?? run.since) < WAIT_THROTTLE_MS) {
      const repeats = (run.repeats || 0) + 1
      await writeJson(h, file, { ...run, last: rep.ts, repeats, words: union(run), nums: unionNums(run) })
      await countReport(h, home, id, rep.ts, true, rep.text.length).catch(() => undefined)
      return `recorded, NOT sent to the desk: you still wait and nothing new was said (${repeats} similar report${repeats > 1 ? 's' : ''} since ${hhmm(run.since)}). The desk's card says "waiting${run.target ? ` for ${run.target}` : ''} since ${hhmm(run.since)} (${repeats} repeat${repeats > 1 ? 's' : ''})"; one waiting report goes through per ${WAIT_THROTTLE_MS / 60_000} minutes, and a changed state, a question, blocked, done or an error always does. Do other work or end your turn, and report when something changes.`
    }
    // goes through: a new report, or the one waiting report of this 30 minutes (it keeps the run's start and count, so the card still says "since")
    await writeJson(h, file, {
      state, norm: normText(rep.text), target: REPEATABLE.has(state) ? waitTarget(rep.text) || run?.target || '' : '',
      since: run ? run.since : rep.ts, last: rep.ts, repeats: run ? run.repeats || 0 : 0,
      ...(wait ? { wait: true, fwd: rep.ts, words: union(run), nums: unionNums(run) } : {}),
    } satisfies LastReport)
    await countReport(h, home, id, rep.ts, false, rep.text.length).catch(() => undefined)
    return null
  } catch {
    return null // never in the way of a report
  }
}

// the list's word for a thread whose last report was a wait, with nothing done since: "waiting for worker since 13:42 (3 repeats)", else ''
export async function waitLine(h: Host, home: string, id: string): Promise<string> {
  try {
    const r = await readJson<LastReport | null>(h, lastReportFile(home, id), null)
    if (!r || !REPEATABLE.has(r.state) || !(r.target || r.repeats > 0 || r.wait)) return ''
    // (not tied to the thread's activity: a worker it waits for makes tool calls that count as the thread's own; its next different report ends this line)
    if ((await h.clock.now()) - r.last > WAIT_LINE_MAX_MS) return ''
    return `waiting${r.target ? ` for ${r.target}` : ''} since ${hhmm(r.since)}${r.repeats > 0 ? ` (${r.repeats} repeat${r.repeats > 1 ? 's' : ''})` : ''}`
  } catch {
    return ''
  }
}
