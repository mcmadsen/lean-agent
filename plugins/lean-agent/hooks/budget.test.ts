import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { costUsd, record, summarize } from './budget'
import { dayOf, syncRollup } from './ledger'
import { allTimeUsage, rawOfAgg, usageTokens } from './usage'

const U = { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000 }

test('prices by model family from the four token counts (the estimate behind the optional', () => {
  expect(costUsd('claude-haiku-5-5', U)).toBe(3.675) // U's prompt is over 100K
  expect(costUsd('claude-sonnet-5-6', U)).toBe(14.6)
  expect(costUsd('claude-opus-5-6', U)).toBe(29.2)
  expect(costUsd('claude-fable-5-2', U)).toBe(58.2)
  expect(costUsd('unknown-model', { input_tokens: 1_000_000 })).toBe(2)
  expect(costUsd('x', null)).toBe(0)
})

test('older ids keep their own price', () => {
  const of = (m: string) => costUsd(`claude-${m}`, U)
  expect(['haiku-4-5-20251001', 'sonnet-4-6', 'sonnet-4-20250514', 'sonnet-5', 'sonnet-5-20260101'].map(of)).toEqual([7.35, 22.05, 22.05, 14.7, 14.7])
  expect(['opus-4-20250514', 'opus-4-1', 'opus-4-8', 'opus-5[1m]', 'opus-5-5'].map(of)).toEqual([110.25, 110.25, 36.75, 36.75, 29.2])
  expect(['fable-5', 'fable-5-1', 'fable-5-2'].map(of)).toEqual([73.5, 72.75, 58.2])
})

test('Claude 3 ids, opus-4-0 and mythos', () => {
  const of = (m: string) => costUsd(`claude-${m}`, U)
  expect(['3-haiku-20240307', '3-5-haiku-20241022', 'haiku-3-5', '3-7-sonnet-20250219', 'sonnet-3-5', '3-opus-20240229', 'opus-3'].map(of)).toEqual([7.35, 7.35, 7.35, 22.05, 22.05, 36.75, 36.75])
  expect(['opus-4-0', 'mythos-5', 'mythos-5-1', 'mythos-5-2'].map(of)).toEqual([110.25, 73.5, 72.75, 58.2])
})

test('Haiku 5.5: a prompt (input + cache read + cache write) over 100K pays the higher tier', () => {
  const u = { input_tokens: 50_000, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 10_000, output_tokens: 10_000 }
  expect(costUsd('haiku', u)).toBe(0.01165)
  expect(costUsd('haiku', { ...u, input_tokens: 50_001 })).toBe(0.058251)
})

test('record appends a ledger row with the four token counts (and the usd estimate); a null', async () => {
  const h = fakeHost(null)
  await record(h.host, { role: 'thread', tN: 't1', agentId: 'a1', agent: 'worker-haiku' }, 'haiku', { input_tokens: 1_000_000 })
  await record(h.host, { role: 'desk' }, 'sonnet', { input_tokens: 1_000_000 })
  h.clock.t += 2 * 86_400_000
  await record(h.host, { role: 'desk' }, 'sonnet', { output_tokens: 1_000_000 })
  expect(await record(h.host, { role: 'desk' }, 'sonnet', null)).toBeNull()
  const rows = h.files.get('/h/.lean-agent/ledger.jsonl')!.trim().split('\n').map(l => JSON.parse(l))
  expect(rows).toHaveLength(3)
  expect(rows[0]).toMatchObject({ role: 'thread', tN: 't1', agentId: 'a1', agent: 'worker-haiku', model: 'haiku', in: 1_000_000, usd: 0.5 })
  expect(rows[1].tN).toBeUndefined() // the desk's row carries no thread id: it can never count for a thread
  expect(await h.host.store.get('ledger-today')).toBeUndefined() // the daily USD cache of 1.0.33 is gone
})

test('the rollup keeps the tokens per day: weighted = input + 1.25 cache write + 0.1 cache read', async () => {
  const h = fakeHost(null)
  await record(h.host, { role: 'desk' }, 'sonnet', { input_tokens: 1000, cache_creation_input_tokens: 1000, cache_read_input_tokens: 10_000, output_tokens: 100 })
  const day = (await syncRollup(h.host)).days[dayOf(h.clock.t)]!
  expect(rawOfAgg(day.t)).toEqual({ input: 1000, cacheWrite: 1000, cacheRead: 10_000, output: 100 })
  expect(usageTokens(rawOfAgg(day.t))).toBe(1000 + 1250 + 1000 + 500)
  expect((await allTimeUsage(h.host)).total.tokens).toBe(3750)
})

test('summarize groups by model, agent and thread', () => {
  const r = (o: any) => ({ ts: 10, role: 'thread', model: 'haiku', in: 0, out: 0, cache_read: 0, cache_write: 0, usd: 1, ...o })
  const s = summarize([r({ tN: 't1' }), r({ tN: 't1', agent: 'worker-haiku' }), r({ role: 'desk', model: 'sonnet', usd: 2 }), r({ ts: 1 })], 5)
  expect(s.total).toBe(4)
  expect(s.byModel).toEqual({ haiku: 2, sonnet: 2 })
  expect(s.byAgent).toEqual({ main: 3, 'worker-haiku': 1 })
  expect(s.byThread).toEqual({ t1: 2, desk: 2 })
})

test('stats merge both spellings of an agent type into one line', () => {
  const r = (o: any) => ({ ts: 10, role: 'thread', model: 'haiku', in: 0, out: 0, usd: 1, ...o })
  expect(summarize([r({ agent: 'lean-agent:worker-haiku' }), r({ agent: 'worker-haiku' })], 0).byAgent).toEqual({ 'worker-haiku': 2 })
})
