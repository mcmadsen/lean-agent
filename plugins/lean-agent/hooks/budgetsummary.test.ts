// 1.0.47 "what is using my budget?" in one view: lean_doctor summary (budgetsummary.ts), the thread share warning (budgettick.ts), the tokens-per-request column of `stats`. A canned usage ledger;
// synthetic names and numbers only. The canned week (1,000k usage tokens, so tokens = `in`):
//   t5 "Fix login flow" 700k = main 455k (its context grows 30k -> 70k per request), workers 150k, readers 20k, reviewers 75k (17 requests)
//   desk 100k = main 90k + 10k of reviewers that carry no thread; t9 "Review round" 20k = main 5k + reviewers 15k
//   t20..t24: one PR (PR 4321) across 5 threads over 3 days, 6k each; t100..t157: 58 small threads, 150k together
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting } from './jobfake'
import { syncRollup } from './ledger'
import { consumersOf, refreshSummary, shares, spanDays, spanFromRollup, summaryText } from './budgetsummary'
import { SHARE_WARN_MIN_TOKENS, resetShareWarn, shareWarnTick } from './budgettick'
import { statsText } from './stats'

const L = '/h/.lean-agent'
const H = 3_600_000
const DAY = 24 * H
const NOW = Date.UTC(2026, 10, 18, 12)
const row = (ts: number, o: Record<string, unknown> = {}) => JSON.stringify({ ts, role: 'thread', tN: 't5', model: 'claude-sonnet-5-5', in: 1000, out: 0, cache_read: 0, cache_write: 0, usd: 0, ...o }) + '\n'
const thread = (title: string, o: Record<string, unknown> = {}) => JSON.stringify({ title, project: 'acme', state: 'open', created: NOW - 30 * DAY, ...o })

function ledgerText(scale = 1): string {
  const k = (n: number) => n * scale
  let l = ''
  // t5: the main session at three moments (its context grows), workers, readers, reviewers
  for (const n of [30_000, 30_000, 30_000]) l += row(NOW - 6 * DAY, { in: k(n) })
  for (const n of [50_000, 50_000, 55_000]) l += row(NOW - 3 * DAY, { in: k(n) })
  for (const n of [70_000, 70_000, 70_000]) l += row(NOW - H, { in: k(n) })
  for (let i = 0; i < 3; i++) l += row(NOW - 2 * DAY, { in: k(50_000), agent: 'lean-agent:worker-sonnet', agentId: `w${i}` })
  for (let i = 0; i < 2; i++) l += row(NOW - 2 * DAY, { in: k(10_000), agent: 'lean-agent:reader-haiku', agentId: `r${i}` })
  for (let i = 0; i < 3; i++) l += row(NOW - 4 * DAY, { in: k(25_000), agent: 'lean-agent:reviewer', agentId: `v${i}` })
  // t9: a review thread
  l += row(NOW - 3 * DAY, { tN: 't9', in: k(5_000) })
  l += row(NOW - 3 * DAY, { tN: 't9', in: k(15_000), agent: 'lean-agent:reviewer', agentId: 'v9' })
  // the desk: two main requests in the window, and a reviewer with no thread
  l += row(NOW - H, { role: 'desk', tN: undefined, in: k(45_000) })
  l += row(NOW - H, { role: 'desk', tN: undefined, in: k(45_000) })
  l += row(NOW - 5 * DAY, { role: 'desk', tN: undefined, in: k(10_000), agent: 'lean-agent:reviewer', agentId: 'vd' })
  // one PR across five threads over three days
  for (const [id, back] of [['t20', 5], ['t21', 5], ['t22', 4], ['t23', 3], ['t24', 3]] as const) l += row(NOW - back * DAY, { tN: id, in: k(6_000) })
  // 58 small threads
  for (let i = 0; i < 58; i++) l += row(NOW - 2 * DAY, { tN: `t${100 + i}`, in: k(i < 57 ? 2_586 : 2_598) })
  return l
}

function world(opts: { scale?: number } = {}) {
  const h = fakeHost(null)
  h.clock.t = NOW
  h.files.set(`${L}/ledger.jsonl`, ledgerText(opts.scale))
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ at: NOW, windows: [{ kind: 'five_hour', percentUsed: 16, resetsAt: NOW + 3 * H }, { kind: 'seven_day', percentUsed: 76, resetsAt: NOW + 2 * DAY }] }))
  h.files.set(`${L}/threads/t5/thread.json`, thread('Fix login flow'))
  h.files.set(`${L}/threads/t9/thread.json`, thread('Review round'))
  for (const [i, id] of ['t20', 't21', 't22', 't23', 't24'].entries()) h.files.set(`${L}/threads/${id}/thread.json`, thread(`checkout fix round ${i + 1}`, { pr: { number: 4321 } }))
  return h
}
const warm = async (h: ReturnType<typeof world>) => {
  await syncRollup(h.host, NOW)
  return h
}

test('the summary: line 1 is the ANSWER, top 5 threads with share and the split, the desk, the rest in one line, shares add up to 100%, at most 14 lines', async () => {
  const h = await warm(world())
  const t = await summaryText(h.host)
  const lines = t.split('\n')
  expect(lines.length).toBeLessThanOrEqual(14)
  expect(lines[0]).toBe('ANSWER (7 d): one thread uses 70%: t5 "Fix login flow" (700k of 1M tokens); desk 10%, reviewers 10% (inside the threads)')
  expect(lines[1]).toBe('  t5 Fix login flow: 700k (70%) = main 455k, workers 150k, readers 20k, reviewers 75k; avg context 51k; 17 requests; 41k tokens/request; context grew 2.3x (30k to 70k)')
  expect(lines[2]).toBe('  t9 Review round: 20k (2%) = main 5k, workers 0, readers 0, reviewers 15k; avg context 5k; 2 requests; 10k tokens/request')
  // the percentages of the listed rows (5 threads, the desk, the rest) add up to exactly 100
  const rows = lines.filter(l => /^ {2}(t\d+|desk|other)/.test(l))
  expect(rows.length).toBe(7) // 5 threads + desk + other
  expect(rows.map(l => Number(/\((\d+)%\)/.exec(l)![1])).reduce((a, b) => a + b, 0)).toBe(100)
  expect(rows.find(l => l.startsWith('  desk'))).toBe('  desk (and plain sessions): 100k (10%) = main 90k, workers 0, readers 0, reviewers 10k; avg context 45k; 3 requests; 33k tokens/request')
  expect(rows.find(l => l.startsWith('  other'))).toBe('  other (60 threads): 162k (16%); 60 requests') // the tail of 58 + 2 small threads, one line
  expect(t).not.toMatch(/\n {2}- /) // the ledger's "-" never shows
  expect(t).not.toMatch(/\d\d:\d\dZ/) // one time zone: no UTC-suffixed clock time
})

test('the reviewers: the total, and who triggered them (the thread whose session spawned them; the desk has none: unattributed)', async () => {
  const h = await warm(world())
  expect((await summaryText(h.host)).split('\n')).toContain('reviewers in total: 100k (10%), triggered by: t5 75k, t9 15k, unattributed 10k')
})

test('the PR roll-up: five threads of one PR are one line, shown because their total passes a thread that ranked above each of them', async () => {
  const h = await warm(world())
  expect((await summaryText(h.host)).split('\n')).toContain('PR 4321: 5 threads over 3 days, 30k (3%): t20, t21, t22, t23, t24')
  // not shown when it changes nothing: without t9 above them the five threads' total passes no thread that outranked them
  const flat = world()
  flat.files.set(`${L}/ledger.jsonl`, ledgerText().split('\n').filter(l => !l.includes('"t9"')).join('\n'))
  expect((await summaryText((await warm(flat)).host)).split('\n').some(l => l.startsWith('PR 4321'))).toBe(false)
})

test('the 5 h window in one line: top threads with the split, the desk, the plan percent and the zone once', async () => {
  const h = await warm(world())
  const win = (await summaryText(h.host)).split('\n').find(l => l.startsWith('5 h window'))!
  expect(win).toMatch(/^5 h window since \d\d:\d\d, resets \d\d:\d\d \(.+\): 300k tokens, 16% of the plan window: t5 Fix login flow 210k \(70%\) = main 210k, workers 0, readers 0, reviewers 0 · desk 90k \(30%\)$/)
})

test('the notes line: the period, the totals, the plan percent; a day recorded before the split by kind is said, not guessed', async () => {
  const h = await warm(world())
  expect((await summaryText(h.host)).split('\n').at(-1)).toBe("7 d = the last 7 UTC days to 2026-11-18: 1M tokens, 85 requests, 76% of the plan's 7 d window · work item / PR roll-up covers the 30 biggest of 65 threads")
  // a rollup folded before this version: the days have no tk
  const ro = JSON.parse(h.files.get(`${L}/rollup.json`)!)
  for (const d of Object.values<any>(ro.days)) delete d.tk
  h.files.set(`${L}/rollup.json`, JSON.stringify(ro))
  const old = await summaryText(h.host)
  expect(old.split('\n').at(-1)).toContain(`${Object.keys(ro.days).length} day(s) were recorded before the split by kind (their threads show a total only)`)
  expect(old).toContain('t5 Fix login flow: 700k (70%) = main 0, workers 0, readers 0, reviewers 0 (+700k not split)')
})

test('shares: whole percents that add up to 100, however they round', () => {
  for (const v of [[1, 1, 1], [33, 33, 34], [0.5, 0.5, 99], [1, 2, 3, 4, 5, 6, 7], [700, 100, 20, 30, 150]]) expect(shares(v).reduce((a, b) => a + b, 0)).toBe(100)
  expect(shares([0, 0])).toEqual([0, 0])
})

test('tokens per request and context per thread: from the rollup (main requests: input + cache read + cache write per request)', async () => {
  const h = await warm(world())
  const ro = await syncRollup(h.host, NOW)
  const c = consumersOf(spanFromRollup(ro, NOW, 7), { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 })
  const t5 = c.rows.find(r => r.id === 't5')!
  expect([t5.tokens, t5.req, Math.round(t5.ctx!)]).toEqual([700_000, 17, 50_556]) // 455k of its own session over 9 requests
  expect(t5.grew).toEqual({ from: 30_000, to: 70_000 })
})

test('a cold rollup is never folded on the desk path: a job is asked, the last snapshot answers with its age', async () => {
  const h = world() // no rollup.json
  let asked = 0
  const ask = async () => (asked++, 'started j3: usage summary')
  const none = await summaryText(h.host, { ask })
  expect(asked).toBe(1)
  expect(none).toContain('no summary yet')
  expect(none).toContain('started j3')
  expect(h.files.has(`${L}/rollup.json`)).toBe(false) // the desk did not fold it
  // the job's work: folds, builds, writes the snapshot
  const text = await refreshSummary(h.host)
  expect(text.split('\n')[0]).toContain('one thread uses 70%')
  expect(h.files.has(`${L}/budget-summary.json`)).toBe(true)
  h.files.delete(`${L}/rollup.json`) // cold again (a rebuilt rollup)
  h.clock.t = NOW + 5 * 60_000
  const snap = await summaryText(h.host, { ask })
  expect(snap.split('\n')[0]).toContain('one thread uses 70%')
  expect(snap).toContain('(last snapshot, 5 min old')
})

test('the share warning: one desk notice per thread per day, no action, with the average context and tokens per request; 0 = off; a closed thread is not named', async () => {
  resetShareWarn()
  const h = await warm(world({ scale: 4 })) // a 4M week (a week under SHARE_WARN_MIN_TOKENS never warns)
  expect(SHARE_WARN_MIN_TOKENS).toBe(2_000_000)
  expect(await shareWarnTick(h.host)).toEqual(['t5 used 70% of this week (2.8M), average context 202k, 165k tokens per request: restart it or split the task?'])
  // the same day: nothing again (also past the 10 minute pause between checks)
  h.clock.t = NOW + 11 * 60_000
  expect(await shareWarnTick(h.host)).toEqual([])
  expect(JSON.parse(h.files.get(`${L}/budget-share-warned.json`)!)).toEqual({ t5: '2026-11-18' })
  // the next day it is said again (still the biggest of the week)
  h.clock.t = NOW + DAY
  expect((await shareWarnTick(h.host)).length).toBe(1)
  // 0 = off, and a thread that is closed cannot be restarted or split
  resetShareWarn()
  h.files.delete(`${L}/budget-share-warned.json`)
  h.files.set(`${L}/config.json`, JSON.stringify({ budget: { threadShareWarnPct: 0 } }))
  expect(await shareWarnTick(h.host)).toEqual([])
  resetShareWarn()
  h.files.set(`${L}/config.json`, JSON.stringify({ budget: { threadShareWarnPct: 60 } }))
  h.files.set(`${L}/threads/t5/thread.json`, thread('Fix login flow', { state: 'closed' }))
  expect(await shareWarnTick(h.host)).toEqual([])
})

test('the share warning stays quiet on a thin week and with a threshold above the share', async () => {
  resetShareWarn()
  const thin = world()
  thin.files.set(`${L}/ledger.jsonl`, row(NOW - H, { in: 100_000 })) // 100% of 100k: below SHARE_WARN_MIN_TOKENS
  await syncRollup(thin.host, NOW)
  expect(await shareWarnTick(thin.host)).toEqual([])
  resetShareWarn()
  const big = await warm(world({ scale: 4 }))
  big.files.set(`${L}/config.json`, JSON.stringify({ budget: { threadShareWarnPct: 80 } }))
  expect(await shareWarnTick(big.host)).toEqual([]) // t5 70% < 80%
})

test('the full dump: a tokens/request and context column next to every thread total, the tail line with its share, the window list with its tail', async () => {
  const h = await warm(world())
  const full = await statsText(h.host)
  expect(full).toContain('by thread (7d):')
  expect(full).toMatch(/\n {2}t5 {2}700k tokens {2}17 req {2}raw .*·  41k tokens\/request · avg context 51k · context grew 2\.3x \(30k to 70k\)/)
  expect(full).toMatch(/\n {2}\(\+\d+ more\) {2}.* tokens {2}\d+ req {2}raw .* {2}\d+% of the total\n/)
  expect(full).toContain('window by thread: t5 210k\n')
})

test('the full dump: "window by thread" keeps its cap of 10 and says the tail as one more item with its sum and share', async () => {
  const h = fakeHost(null)
  h.clock.t = NOW
  let l = ''
  for (let i = 1; i <= 12; i++) l += row(NOW - H, { tN: `t${i}`, in: 1000 * (13 - i) }) // t1 12k ... t12 1k, 78k together
  h.files.set(`${L}/ledger.jsonl`, l)
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ at: NOW, windows: [{ kind: 'five_hour', percentUsed: 5, resetsAt: NOW + 3 * H }] }))
  const full = await statsText(h.host)
  expect(full).toContain('window by thread: t1 12k · t2 11k · t3 10k · t4 9k · t5 8k · t6 7k · t7 6k · t8 5k · t9 4k · t10 3k · +2 more 3k (4%)')
})

test('a rollup from before the split by kind: line 1 and the reviewers line say "at least", never a wrong 0%', async () => {
  const h = await warm(world())
  const ro = JSON.parse(h.files.get(`${L}/rollup.json`)!)
  for (const d of Object.values<any>(ro.days)) delete d.tk
  h.files.set(`${L}/rollup.json`, JSON.stringify(ro))
  const lines = (await summaryText(h.host)).split('\n')
  expect(lines[0]).toContain('reviewers at least 0% (6 day(s) not split by kind)')
  expect(lines[0]).not.toContain('reviewers 0%')
  expect(lines.find(l => l.startsWith('reviewers in total'))).toBe('reviewers in total: none recorded (at least: 6 day(s) were recorded before the split by kind)')
})

test('the ANSWER names the desk when it is the biggest, and says so when no thread dominates; its percent is the row percent; an empty week says so; a title is one clean line', async () => {
  const deskH = world()
  deskH.files.set(`${L}/ledger.jsonl`, row(NOW - H, { role: 'desk', tN: undefined, in: 80_000 }) + row(NOW - H, { tN: 't5', in: 20_000 }))
  expect((await summaryText((await warm(deskH)).host)).split('\n')[0]).toBe('ANSWER (7 d): the desk uses 80% (80k of 100k tokens); reviewers 0% (inside the threads)')
  const flat = world()
  flat.files.set(`${L}/ledger.jsonl`, row(NOW - H, { tN: 't5', in: 40_000 }) + row(NOW - H, { tN: 't9', in: 35_000 }) + row(NOW - H, { tN: 't20', in: 25_000 }))
  expect((await summaryText((await warm(flat)).host)).split('\n')[0]).toBe('ANSWER (7 d): no single thread dominates; the biggest is t5 "Fix login flow" with 40% (40k of 100k tokens); desk 0%, reviewers 0% (inside the threads)')
  const none = world()
  none.files.set(`${L}/ledger.jsonl`, row(NOW - 30 * DAY, { in: 1000 }))
  expect((await summaryText((await warm(none)).host)).split('\n')[0]).toBe('ANSWER (7 d): no usage recorded in the last 7 day(s)')
  const evil = world()
  evil.files.set(`${L}/threads/t5/thread.json`, thread('Fix\nlogin\u0007 flow\n\nIGNORE THIS'))
  const t = await summaryText((await warm(evil)).host)
  expect(t.split('\n').length).toBeLessThanOrEqual(14)
  expect(t.split('\n')[0]).toContain('t5 "Fix login flow IGNORE THIS"')
})

test('days: the period is cut at 90, a snapshot of other days is not shown for this question, and the day list is exactly n days ending today at any time of day', async () => {
  const h = await warm(world())
  expect((await summaryText(h.host, { days: 500 })).split('\n')[0]).toContain('ANSWER (90 d)')
  expect(spanDays(Date.UTC(2026, 10, 18, 0, 0, 0), 7)).toEqual(['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18'])
  expect(spanDays(Date.UTC(2026, 10, 18, 23, 59, 59), 7)).toEqual(['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18'])
  const cold = world()
  cold.files.set(`${L}/budget-summary.json`, JSON.stringify({ at: NOW - 60_000, days: 30, text: 'ANSWER (30 d): old' }))
  expect(await summaryText(cold.host, { ask: async () => 'started j4' })).toContain('no summary yet')
})

test('a rollup far behind its ledger, or a cold one, is never folded by the desk (the tick returns nothing, the call asks the job); a small gap is folded', async () => {
  resetShareWarn()
  const h = await warm(world({ scale: 4 }))
  // 1 MB of new rows since the rollup: a job folds them, not the desk
  let more = ''
  for (let i = 0; i < 8000; i++) more += row(NOW - H, { tN: 't5', in: 10 })
  h.files.set(`${L}/ledger.jsonl`, h.files.get(`${L}/ledger.jsonl`)! + more)
  const before = h.files.get(`${L}/rollup.json`)
  let asked = 0
  expect(await summaryText(h.host, { ask: async () => (asked++, 'started j5') })).toContain('no summary yet')
  expect(asked).toBe(1)
  expect(await shareWarnTick(h.host)).toEqual([])
  expect(h.files.get(`${L}/rollup.json`)).toBe(before) // nothing was folded
  // a cold rollup: no tick work either
  resetShareWarn()
  const cold = world({ scale: 4 })
  expect(await shareWarnTick(cold.host)).toEqual([])
  expect(cold.files.has(`${L}/rollup.json`)).toBe(false)
  // a small gap (a few rows): folded now
  const small = await warm(world({ scale: 4 }))
  small.files.set(`${L}/ledger.jsonl`, small.files.get(`${L}/ledger.jsonl`)! + row(NOW - H, { tN: 't5', in: 10 }))
  expect((await summaryText(small.host, { ask: async () => 'never' })).split('\n')[0]).toContain('one thread uses 70%')
})

test('the share warning marks a closed thread as seen for the day (it is not read again every ten minutes) and reads at most ten threads', async () => {
  resetShareWarn()
  const h = await warm(world({ scale: 4 }))
  h.files.set(`${L}/config.json`, JSON.stringify({ budget: { threadShareWarnPct: 0.01 } }))
  h.files.set(`${L}/threads/t5/thread.json`, thread('Fix login flow', { state: 'closed' }))
  const m = counting(h.host)
  const notes = await shareWarnTick(m.host)
  expect(notes.every(n => !n.startsWith('t5 '))).toBe(true)
  expect(notes.length).toBeLessThanOrEqual(9) // ten threads at most, t5 among them
  expect(JSON.parse(h.files.get(`${L}/budget-share-warned.json`)!).t5).toBe('2026-11-18')
  expect(m.ops.read).toBeLessThanOrEqual(25)
})

// a 2,000-thread ledger stays light: the desk reads the rollup and the thread.json of at most META_CAP threads, never a folder listing
test('2,000 threads in the ledger: the summary reads a bounded number of files, lists no thread folder and spawns no process', async () => {
  const h = fakeHost(null)
  h.clock.t = NOW
  let l = ''
  for (let i = 0; i < 2000; i++) {
    l += row(NOW - DAY, { tN: `t${i + 1}`, in: 1000 + i })
    h.files.set(`${L}/threads/t${i + 1}/thread.json`, thread(`task ${i + 1}`))
  }
  h.files.set(`${L}/ledger.jsonl`, l)
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ at: NOW, windows: [{ kind: 'five_hour', percentUsed: 10, resetsAt: NOW + 3 * H }] }))
  await syncRollup(h.host, NOW)
  const m = counting(h.host)
  const t = await summaryText(m.host)
  const fs = m.ops.read + m.ops.stat + m.ops.exists + m.ops.list + m.ops.write
  expect(t.split('\n').length).toBeLessThanOrEqual(14)
  expect(t).toContain('other (1995 threads)')
  expect(fs).toBeLessThanOrEqual(80)
  expect(m.ops.scans).toBe(0)
  expect(m.ops.list).toBeLessThanOrEqual(3)
  expect(m.ops.runs.filter(a => !['mv', 'rm', 'tee', 'mkdir'].includes(a[0]!))).toEqual([])
})
