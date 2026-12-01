// The live-thread index (threadidx.ts, 1.0.41): the timers walk the open and parked threads, never every thread folder. Fake host, synthetic ids.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting } from './jobfake'
import { FALLBACK, INDEX_FILE, SMALL, buildIndex, closedCount, indexDue, liveNames, markThread, readIndex, viewNames } from './threadidx'
import { leanThread, resetLocks } from './threads'
import { firstTurnTick, noteFirstTurn, watchFile } from './firstturn'

const L = '/h/.lean-agent'
const T0 = 1_800_000_000_000

function desk(n: number, o: { live?: number; parked?: number } = {}) {
  const h = fakeHost(null)
  h.clock.t = T0
  const live = o.live ?? 3
  const parked = o.parked ?? 1
  for (let i = 1; i <= n; i++) h.files.set(`${L}/threads/t${i}/thread.json`, JSON.stringify({ id: `t${i}`, title: `x${i}`, project: 'acme', state: i <= live ? 'open' : i <= live + parked ? 'parked' : 'closed', sid: `s${i}`, created: 1, lastWake: 0, delivered: 0 }))
  return h
}

test('build: only open and parked threads are in the index, with the newest closed ones and a closed count; one scan, by the background job', async () => {
  const h = desk(500)
  expect(await indexDue(h.host)).toBe(true)
  const r = await buildIndex(h.host)
  expect(r).toEqual({ count: 4, folders: 500 })
  const idx = (await readIndex(h.host, '/h'))!
  expect(idx.ids).toEqual({ t1: 'open', t2: 'open', t3: 'open', t4: 'parked' })
  expect(idx.closed!.slice(0, 3)).toEqual(['t500', 't499', 't498'])
  expect(idx.closed!.length).toBe(60)
  expect(await closedCount(h.host, '/h')).toBe(496)
  expect(await indexDue(h.host)).toBe(false)
  h.clock.t += 7 * 3_600_000
  expect(await indexDue(h.host)).toBe(true) // the 6-hour safety net
})

test('a big desk without an index gets the newest folders only (never nothing, never every folder); a small one is listed as before; with the index there is no listing at all', async () => {
  const big = desk(SMALL + 100)
  const m = counting(big.host)
  const fb = await liveNames(m.host, '/h')
  expect(fb.length).toBe(FALLBACK)
  expect(fb[0]!.name).toBe('t200') // the newest first: that is where the live threads are
  expect(m.ops.list).toBe(1)
  const small = desk(20)
  expect((await liveNames(small.host, '/h')).length).toBe(20)
  await buildIndex(big.host)
  const m2 = counting(big.host)
  expect((await liveNames(m2.host, '/h')).map(x => x.name).sort()).toEqual(['t1', 't2', 't3', 't4'])
  expect(m2.ops.list).toBe(0)
  expect(m2.ops.read).toBe(1)
})

test('threads.ts save() keeps the index current: new, parked, closed and reopened threads move in and out; nothing is written before the index exists', async () => {
  const h = desk(0)
  resetLocks()
  h.git.handler = () => ({ exitCode: 1, stdout: '' })
  await markThread(h.host, '/h', 't7', 'open')
  expect(h.files.has(INDEX_FILE('/h'))).toBe(false) // no index yet: the first build reads every folder itself
  await buildIndex(h.host)
  await markThread(h.host, '/h', 't7', 'open')
  expect((await readIndex(h.host, '/h'))!.ids).toEqual({ t7: 'open' })
  await markThread(h.host, '/h', 't7', 'parked')
  expect((await readIndex(h.host, '/h'))!.ids).toEqual({ t7: 'parked' })
  const w0 = h.writes.length
  await markThread(h.host, '/h', 't7', 'parked')
  expect(h.writes.length).toBe(w0) // no change, no write
  await markThread(h.host, '/h', 't7', 'closed')
  const idx = (await readIndex(h.host, '/h'))!
  expect(idx.ids).toEqual({})
  expect(idx.closed).toEqual(['t7'])
  expect(idx.closedN).toBe(1)
  await markThread(h.host, '/h', 't7', 'open')
  expect((await readIndex(h.host, '/h'))!.closed).toEqual([])
  await markThread(h.host, '/h', 'x7', 'open') // not a thread id
  expect(Object.keys((await readIndex(h.host, '/h'))!.ids)).toEqual(['t7'])
  void leanThread
})

test('the pane list: the live threads, the newest closed ones and a named closed one (an unread message), never the folders before them', async () => {
  const h = desk(300)
  await buildIndex(h.host)
  const names = (await viewNames(h.host, '/h', ['t100', 'bad'])).map(x => x.name)
  expect(names).toContain('t1')
  expect(names).toContain('t300')
  expect(names).toContain('t100')
  expect(names).not.toContain('t200')
  expect(names).not.toContain('bad')
  expect(names.length).toBe(4 + 60 + 1)
})

test('the first-turn watch reads its own small index, not the thread folders: an empty one returns at once; a record is found by the index and dropped from it when done', async () => {
  const h = desk(2000)
  const m = counting(h.host)
  const deps = { agents: async () => [], send: async () => ({ ok: true, text: '' }) }
  expect(await firstTurnTick(m.host, deps as any)).toEqual([])
  expect(m.ops.list).toBe(0)
  expect(m.ops.read).toBeLessThanOrEqual(3) // home, config, the watch file
  await noteFirstTurn(h.host, 't2', { sid: 's2', text: 'go', why: 'checkpoint' })
  expect(JSON.parse(h.files.get(watchFile('/h'))!)).toEqual({ ids: ['t2'] })
  h.clock.t += 30_000
  expect(await firstTurnTick(h.host, deps as any)).toEqual([]) // not yet 90 s
  h.files.set(`${L}/threads/t2/first-turn-seen.json`, JSON.stringify({ sid: 's2', at: T0 + 20_000 }))
  expect(await firstTurnTick(h.host, deps as any)).toEqual([])
  expect(JSON.parse(h.files.get(watchFile('/h'))!)).toEqual({ ids: [] }) // it started working: no more watch
})
