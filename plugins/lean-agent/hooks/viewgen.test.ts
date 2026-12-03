// 1.0.48 review fixes 1 and 7 (view.ts viewGen, renderhost.ts drop): an older build never writes what a press cleared, and a write through a render host is not served stale.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { bigWorld, L } from './desknever'
import { loadViewCached, resetViewCache, VIEW_TTL } from './view'
import { renderHost, resetRenderMemo } from './renderhost'

const T20 = `${L}/threads/t20/thread.json` // a closed thread of the canned desk (the 5 s timer's build keeps it in closedMemo)
const closedTitle = (v: any) => v.closed.find((c: any) => c.id === 't20')?.title

test('a slow timer build that ends after a press and a fresh build writes neither the view cache nor the memos', { timeoutMs: 20_000 }, async () => {
  resetViewCache()
  const w = await bigWorld(fakeHost, 20)
  const old = w.h.files.get(T20)!
  let release: () => void = () => undefined
  const gate = new Promise<void>(r => (release = r))
  const gated: any = { ...w.h.host, fs: { ...w.h.host.fs, read: (p: string) => (p === T20 ? gate.then(() => old) : w.h.host.fs.read(p)) } }
  const slow = loadViewCached(gated, false) // (no view yet: a timer build, held at the closed thread's file)
  await new Promise(r => (globalThis as any).setTimeout(r, 20))
  w.h.files.set(T20, old.replace('thread 20', 'fresh title'))
  resetViewCache() // a button press
  const fresh = await loadViewCached(w.h.host, true)
  expect(closedTitle(fresh)).toBe('fresh title')
  release()
  const late = await slow
  expect(closedTitle(late)).toBe('thread 20') // (the slow build saw the old file)
  expect(closedTitle(await loadViewCached(w.h.host, false))).toBe('fresh title') // still the fresh view in the cache
  w.h.clock.t += VIEW_TTL + 1_000 // a timer refresh after the TTL: it reuses the closed memo, which holds the FRESH row (and not the late build's)
  w.h.files.set(T20, old.replace('thread 20', 'newest'))
  await loadViewCached(w.h.host, false)
  expect(closedTitle(await loadViewCached(w.h.host, false))).toBe('fresh title')
})

test('a write through a render host to a SLOW file drops the kept copy: the next build reads the new value', async () => {
  resetRenderMemo()
  const w = await bigWorld(fakeHost, 3)
  const path = `${L}/threads/t1/notes.md`
  w.h.files.set(path, 'old\n')
  const tally = () => ({ ops: 0, hits: 0, steps: [] })
  const a = renderHost(w.h.host, tally(), true, true)
  expect(await a.fs.read(path)).toBe('old\n')
  await new Promise(r => (globalThis as any).setTimeout(r, 5))
  const b = renderHost(w.h.host, tally(), true, true)
  expect(await b.fs.read(path)).toBe('old\n') // (kept: the reuse works)
  await b.fs.write(path, 'new\n')
  const c = renderHost(w.h.host, tally(), true, true)
  expect(await c.fs.read(path)).toBe('new\n')
})
