// 1.0.44 `/lean-agent:budget show` = lean_doctor budget: the short read (budgetshort.ts) on a canned usage ledger. Synthetic names and numbers only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { budgetShort, paceText, zoneName } from './budgetshort'
import { statsText } from './stats'

const L = '/h/.lean-agent'
const H = 3_600_000
const DAY = 24 * H
const NOW = Date.UTC(2026, 10, 18, 12) // Wed 18 Nov 2026 12:00 (the tests run with the machine's zone: only the zone-free parts are exact)
const row = (ts: number, o: Record<string, unknown> = {}) => JSON.stringify({ ts, role: 'thread', tN: 't1', model: 'claude-sonnet-5-5', in: 1000, out: 0, cache_read: 0, cache_write: 0, usd: 0, ...o }) + '\n'

// a world: the 5 h window opened 2 h ago, the 7 d window 3 days ago; threads t1..t7, the desk and a plain session
function world(opts: { windows?: boolean; age7?: number; pct7?: number } = {}) {
  const h = fakeHost(null)
  h.clock.t = NOW
  let ledger = ''
  for (let i = 1; i <= 7; i++) ledger += row(NOW - 2 * DAY, { tN: `t${i}`, in: i * 100_000 }) // t7 700k ... t1 100k, inside the 7 d window
  ledger += row(NOW - H, { role: 'desk', tN: undefined, in: 600_000 })
  ledger += row(NOW - H, { role: 'plain', tN: undefined, in: 50_000 })
  ledger += row(NOW - 30 * DAY, { in: 9_000_000 }) // outside both windows
  h.files.set(`${L}/ledger.jsonl`, ledger)
  if (opts.windows !== false) {
    const age7 = opts.age7 ?? 3 * DAY
    h.files.set(`${L}/desk/windows.json`, JSON.stringify({ at: NOW, windows: [
      { kind: 'five_hour', percentUsed: 20, resetsAt: NOW + 3 * H },
      { kind: 'seven_day', percentUsed: opts.pct7 ?? 30, resetsAt: NOW - age7 + 7 * DAY },
    ] }))
  }
  return h
}

test('the short view: at most 12 lines, both windows with used / limit / percent / reset, ONE time zone named once, the desk named desk, top 5 threads, the pace line', async () => {
  const h = world()
  const t = await budgetShort(h.host)
  const lines = t.split('\n')
  expect(lines.length).toBeLessThanOrEqual(12)
  expect(lines[0]).toBe(`usage tokens (weighted); all times ${zoneName(NOW)}`)
  expect(lines[1]).toMatch(/^5 h {2}650k of ~3\.3M \(20%\), resets (?:\w{3} )?\d\d:\d\d \(in 3h 0m\)$/) // 650k = the desk's 600k + the plain 50k in the last 5 h (no thread row today)
  expect(lines[2]).toMatch(/^7 d {2}3\.5M of ~11\.5M \(30%\), resets (Sat|Sun|Mon|Tue|Wed|Thu|Fri) \d\d:\d\d \(in 4d 0h\)$/) // 2.8M of t1-t7 + 600k desk + 50k plain = 3.45M, derived limit 3.45M / 30%
  expect(lines[3]).toMatch(/^pace 7 d: now 30%, at this pace 70% at the reset on /) // 30% after 3 of 7 days = 70%
  expect(lines[4]).toBe('top threads (7 d, 5 of 7):')
  expect(lines.slice(5, 10).map(l => l.trim().split(/\s+/)[0])).toEqual(['t7', 't6', 't5', 't4', 't3'])
  expect(lines[10]).toMatch(/^desk {2}600k {2}\d+% · plain sessions 50k$/) // "desk", never "-"
  expect(lines[11]).toBe('full dump: /lean-agent:budget stats')
  expect(t).not.toMatch(/ - /) // the ledger's "-" never shows
  expect(t).not.toMatch(/\d\d:\d\dZ/) // no UTC-suffixed time next to the local ones
  // one zone: every clock time of the view is printed by the same local formatter (a 24 h HH:MM, never a "Z" or an offset)
  expect((t.match(/\b\d\d:\d\d\b/g) ?? []).length).toBeGreaterThan(0)
})

test('the pace: now 60%, at this pace 88% at the reset; too little data is said, not guessed; no reading is said too', () => {
  const reset = NOW + 3 * DAY // the window is 4 days old (7 d - 3 d)
  const r = (pct: number, resetsAt = reset) => ({ kind: 'seven_day' as const, pct, resetsAt, stale: false })
  expect(paceText(r(50), NOW)).toMatch(/^pace 7 d: now 50%, at this pace 88% at the reset on /) // 50% after 4 of 7 days = 87.5% -> 88%
  expect(paceText(r(60), NOW)).toContain('at this pace 105% at the reset on')
  expect(paceText(r(60), NOW)).toContain('(over the limit: slow down or expect a stop)')
  expect(paceText(r(1), NOW)).toBe('pace 7 d: too little data for an estimate (window opened 4d 0h ago, 1% used; needs 6 h and 2%)')
  expect(paceText(r(30, NOW + 7 * DAY - 2 * H), NOW)).toBe('pace 7 d: too little data for an estimate (window opened 2h 0m ago, 30% used; needs 6 h and 2%)')
  expect(paceText(null, NOW)).toBe('pace 7 d: no 7 d reading from the engine yet (no estimate)')
  expect(paceText({ kind: 'seven_day', pct: 50, resetsAt: NOW - 1, stale: true }, NOW)).toBe('pace 7 d: no 7 d reading from the engine yet (no estimate)')
})

test('no engine reading and an empty ledger: the view still fits and says what is unknown; a young 7 d window says too little data', async () => {
  const bare = fakeHost(null)
  bare.clock.t = NOW
  const t = await budgetShort(bare.host)
  expect(t.split('\n').length).toBeLessThanOrEqual(12)
  expect(t).toContain('5 h  0 used in the last 5 h; the engine reports no window now')
  expect(t).toContain('7 d  0 used in the last 7 d; the engine reports no 7 d window')
  expect(t).toContain('pace 7 d: no 7 d reading from the engine yet (no estimate)')
  expect(t).toContain('top threads (7 d): none recorded')
  expect(t).toMatch(/\ndesk {2}0\n/)
  const young = await budgetShort(world({ age7: 3 * H, pct7: 1 }).host)
  expect(young).toContain('pace 7 d: too little data for an estimate (window opened 3h 0m ago, 1% used')
})

test('the full dump (stats) names the desk "desk", not "-", and its window line is in the same zone as the short view', async () => {
  const h = world()
  const full = await statsText(h.host)
  expect(full).toContain('by thread (7d):')
  expect(full).toMatch(/\n {2}desk \(and plain sessions\) {2}/)
  expect(full).not.toMatch(/\n {2}- {2}\d/)
  expect(full).toContain(`times in ${zoneName(NOW)})`)
  expect(full).not.toMatch(/since \d\d:\d\dZ/)
})
