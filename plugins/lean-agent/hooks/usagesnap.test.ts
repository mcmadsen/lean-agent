// 1.0.48 review fix 2 (usage.ts rowsSinceX): the render's snapshot of the rows serves only a window that starts at or after the one it was read for; the 5 h total never counts a 7 d row set.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { resetSnaps } from './ledger'
import { rowsSinceX, windowUsage } from './usage'

const L = '/h/.lean-agent'
const HOUR = 3_600_000
const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 18, 12)
const row = (o: Record<string, unknown>) => JSON.stringify({ ts: NOW - 60_000, role: 'thread', tN: 't1', agent: 'main', model: 'claude-sonnet-5-5', in: 1000, usd: 0.5, ...o })
function world() {
  resetSnaps()
  const h = fakeHost(null)
  h.clock.t = NOW
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', state: 'open', sid: 's1', created: NOW - 30 * DAY }))
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ v: 1, at: NOW, windows: [{ kind: 'five_hour', percentUsed: 1, resetsAt: NOW + 2 * HOUR }, { kind: 'seven_day', percentUsed: 65, resetsAt: NOW + 48 * HOUR }] })) // the window began at NOW - 3 h
  h.files.set(`${L}/ledger.jsonl`, [{ ts: NOW - 2 * DAY, in: 9000 }, { ts: NOW - 2 * HOUR, in: 1000 }, { ts: NOW - 30 * 60_000, in: 500 }].map(row).join('\n') + '\n')
  return h
}
const render = (h: ReturnType<typeof fakeHost>) => ({ ...h.host, renderOnly: true })

test('a 7 d read as the last non-render call does not become the 5 h window total: only the rows of the 5 h window count', async () => {
  const h = world()
  await rowsSinceX(h.host, NOW - 7 * DAY) // (a tick or the /lean-agent:budget text: the newest snapshot is now the 7 d one)
  expect((await windowUsage(render(h))).total.tokens).toBe(1500) // not 10 500
})

test('no snapshot for the window in the render (evicted from the 64 keys, or one for a later start): the window\'s own rows, never another window\'s', async () => {
  const h = world()
  await rowsSinceX(h.host, NOW - 7 * DAY)
  resetSnaps() // (the oldest key dropped from the bounded map)
  expect((await rowsSinceX(render(h), NOW - 3 * HOUR)).rows.map(r => r.ts)).toEqual([NOW - 2 * HOUR, NOW - 30 * 60_000])
  expect((await windowUsage(render(h))).total.tokens).toBe(1500)
  await rowsSinceX(h.host, NOW - HOUR) // a snapshot for a LATER start cannot answer an earlier one
  expect((await rowsSinceX(render(h), NOW - 3 * HOUR)).rows.map(r => r.ts)).toEqual([NOW - 2 * HOUR, NOW - 30 * 60_000])
  expect((await windowUsage(render(h))).total.tokens).toBe(1500)
  expect((await rowsSinceX(render(h), NOW - HOUR)).rows.map(r => r.ts)).toEqual([NOW - 30 * 60_000]) // its own key still answers
})
