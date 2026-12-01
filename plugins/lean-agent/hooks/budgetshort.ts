// 1.0.44: `/lean-agent:budget show` (lean_doctor `budget`): the SHORT read, at most 12 lines, in ONE time zone (the machine's local one, named once in the first line):
//   both plan windows (5 h and 7 d): used / limit / percent / reset time, the 7 d pace, the top 5 threads by tokens (7 d), the desk under its own name.
// The full dump (`/lean-agent:budget stats` = lean_doctor `stats`) is the old behaviour. By script, no model. Numbers are usage tokens (weighted, usage.ts); the plan's own limit is not
// known in tokens: it is DERIVED = used / percent the engine reports ("~5.7M"), so it moves a little with every reading and is marked with a "~".
import { fmtTokens } from './formatusage'
import { reading, shortReset } from './weeklycap'
import { rowsSinceX, splitRows, threadCreated, weightsOf, windowUsage } from './usage'
import type { Reading } from './weeklycap'
import type { Host } from './state'

const DAY = 86_400_000
const WEEK = 7 * DAY
export const PACE_MIN_AGE_MS = 6 * 3_600_000 // a 7 d window younger than this has too little data for a pace
export const PACE_MIN_PCT = 2
export const SHORT_THREADS = 5

// "Europe/Copenhagen, CET" (the zone of this machine, named once); "local time" when the runtime does not know it
export function zoneName(at: number): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    const abbr = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date(at)).find(p => p.type === 'timeZoneName')?.value
    return tz && abbr && abbr !== tz ? `${tz}, ${abbr}` : tz || abbr || 'local time'
  } catch {
    return 'local time'
  }
}
// local "HH:MM" (the full dump uses it too, so that a window's start and reset read in the same zone as the short view)
export const localHm = (ts: number): string => `${String(new Date(ts).getHours()).padStart(2, '0')}:${String(new Date(ts).getMinutes()).padStart(2, '0')}`

const dur = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m >= 2880) return `${Math.floor(m / 1440)}d ${Math.round((m % 1440) / 60)}h`
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}
const pctText = (n: number | null): string => (n === null ? '' : `${Math.round(n)}%`)

// "1.5M of ~5.7M (26%), resets 19:10 (in 3h 20m)": the limit is derived from the engine's percent (needs at least 1 %)
function windowText(used: number, pct: number | null, resetsAt: number, now: number, rolling = false): string {
  const limit = pct !== null && pct >= 1 ? ` of ~${fmtTokens((used / pct) * 100)}` : ''
  const p = pct !== null ? ` (${pctText(pct)})` : ''
  if (rolling) return `${fmtTokens(used)} used in the last 5 h; the engine reports no window now: no limit, percent or reset known`
  return `${fmtTokens(used)}${limit}${p}, resets ${shortReset(resetsAt, now)} (in ${dur(resetsAt - now)})${limit || pct === null ? '' : '; limit unknown below 1%'}`
}

// the pace of the 7 d window: linear from the window's start. Says so when there is too little data (a young window, or under 2 %).
export function paceText(r: Reading | null, now: number): string {
  if (!r || r.stale || !r.resetsAt) return 'pace 7 d: no 7 d reading from the engine yet (no estimate)'
  const elapsed = Math.min(WEEK, now - (r.resetsAt - WEEK))
  if (elapsed < PACE_MIN_AGE_MS || r.pct < PACE_MIN_PCT) return `pace 7 d: too little data for an estimate (window opened ${dur(Math.max(0, elapsed))} ago, ${Math.round(r.pct)}% used; needs 6 h and 2%)`
  const proj = Math.min(999, Math.round(r.pct / (elapsed / WEEK)))
  return `pace 7 d: now ${Math.round(r.pct)}%, at this pace ${proj}% at the reset on ${shortReset(r.resetsAt, now)}${proj > 100 ? ' (over the limit: slow down or expect a stop)' : ''}`
}

export async function budgetShort(h: Host): Promise<string> {
  const now = await h.clock.now()
  const out: string[] = [`usage tokens (weighted); all times ${zoneName(now)}`]
  const u = await windowUsage(h).catch(() => null)
  out.push(`5 h  ${u ? windowText(u.total.tokens, u.pct, u.resetsAt, now, u.rolling) : 'unreadable (the ledger could not be read)'}`)
  const seven = await reading(h, 'seven_day').catch(() => null)
  const live = seven && !seven.stale && seven.resetsAt ? seven : null
  const start7 = live ? live.resetsAt - WEEK : now - WEEK
  const w = await weightsOf(h)
  const read7 = await rowsSinceX(h, start7).catch(() => ({ rows: [], reached: true }))
  const rows = read7.rows.filter(r => r.ts <= now + 60_000)
  const split = splitRows(rows, w, await threadCreated(h, rows.filter(r => r.role === 'thread').map(r => r.tN)).catch(() => ({})))
  out.push(`7 d  ${read7.reached || !rows.length ? '' : '(ledger read incomplete, at least) '}${live ? windowText(split.total.tokens, live.pct, live.resetsAt, now) : `${fmtTokens(split.total.tokens)} used in the last 7 d; the engine reports no 7 d window: no limit, percent or reset known`}`)
  out.push(paceText(seven, now))
  const total = split.total.tokens
  const top = Object.entries(split.byThread).sort((a, b) => b[1].tokens - a[1].tokens || a[0].localeCompare(b[0]))
  out.push(top.length ? `top threads (7 d${top.length > SHORT_THREADS ? `, ${SHORT_THREADS} of ${top.length}` : ''}):` : 'top threads (7 d): none recorded')
  for (const [id, t] of top.slice(0, SHORT_THREADS)) out.push(`  ${id}  ${fmtTokens(t.tokens)}${total > 0 ? `  ${Math.round((t.tokens / total) * 100)}%` : ''}`)
  const desk = split.byRole.desk?.tokens ?? 0
  const plain = split.byRole.plain?.tokens ?? 0
  out.push(`desk  ${fmtTokens(desk)}${total > 0 ? `  ${Math.round((desk / total) * 100)}%` : ''}${plain > 0 ? ` · plain sessions ${fmtTokens(plain)}` : ''}`)
  out.push('full dump: /lean-agent:budget stats')
  return out.join('\n')
}
