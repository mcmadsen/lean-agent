// Bulk retire (one lean_memory retire call takes many ids in the existing `id` field: no new tool field) and the four memory groups of the daily
// cleanup question: rules of closed threads, expired rules (a date that has passed), duplicates, unconfirmed old candidates.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addItem, expiredOn, parseIds, readItems, resetMemory, retireCandidates, retireMany, mutate } from './memory'
import { MEMORY_SPEC, memoryTool } from './memorytool'
import type { Ctx } from './memory'

const L = '/h/.lean-agent'
const DESK: Ctx = { role: 'desk', projects: ['acme'] }
const DAY = 86_400_000
const fresh = () => {
  resetMemory()
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'acme', state: 'closed' }))
  h.files.set(`${L}/threads/t2/thread.json`, JSON.stringify({ id: 't2', project: 'acme', state: 'open' }))
  return h
}
const add = (h: any, text: string, extra: Record<string, unknown> = {}) => addItem(h.host, '/h', { text, source: 'desk', ...extra } as any, DESK)
// the fake clock starts at 1_000_000 ms (1970-01-01): spec dates are relative to a clock we set
const setNow = (h: any, iso: string) => { h.clock.t = Date.parse(iso) }

test('parseIds: ids split on commas, spaces and newlines; duplicates dropped; capped at 200; bad tokens come back apart', () => {
  expect(parseIds('m4')).toEqual({ ids: ['m4'], bad: [] })
  expect(parseIds('m4, m7\nm9  m4;m10')).toEqual({ ids: ['m4', 'm7', 'm9', 'm10'], bad: [] })
  expect(parseIds('m1 oops 7 M3')).toEqual({ ids: ['m1'], bad: ['oops', '7', 'M3'] })
  const many = Array.from({ length: 250 }, (_, i) => `m${i + 1}`).join(',')
  expect(parseIds(many).ids.length).toBe(200)
  expect(parseIds(many).bad).toEqual([])
  expect(parseIds('')).toEqual({ ids: [], bad: [] })
})

test('retireMany retires every id in ONE write, reports the ones that were not retired, and never fails the rest for one', async () => {
  const h = fresh()
  for (const t of ['alpha rule one about linting', 'beta rule two about naming', 'gamma rule three about tests']) await add(h, t, { scope: 'global' })
  let writes = 0
  const orig = h.host.fs.write
  h.host.fs.write = async (p: string, t: string) => { if (p.includes('/memory/items.json')) writes++; return orig(p, t) }
  const o = await retireMany(h.host, '/h', ['m1', 'm3', 'm9', 'm1'], DESK)
  expect(o).toMatchObject({ ok: true, done: ['m1', 'm3'], failed: ['m9'] })
  expect(o.text).toContain('retired 2')
  expect(o.text).toContain('m9')
  expect(writes).toBeLessThanOrEqual(2) // one mutate = one atomic write (write temp + mv)
  const items = await readItems(h.host, '/h')
  expect(items.find(i => i.id === 'm2')?.status).toBe('active')
  expect(items.filter(i => i.status === 'retired').map(i => i.id).sort()).toEqual(['m1', 'm3'])
})

test('retireMany: a thread may only retire what it can touch; nothing at all to retire is a refusal with the way forward', async () => {
  const h = fresh()
  await add(h, 'global rule about something', { scope: 'global' })
  const T: Ctx = { role: 'thread', id: 't2', project: 'acme' }
  const o = await retireMany(h.host, '/h', ['m1'], T)
  expect(o.ok).toBe(false)
  expect(o.failed).toEqual(['m1'])
  expect((await readItems(h.host, '/h'))[0]!.status).toBe('active')
  const none = await retireMany(h.host, '/h', [], DESK)
  expect(none.ok).toBe(false)
  expect(none.text).toContain('retire needs')
})

test('lean_memory retire takes a list in the EXISTING id field (no new input field, the schema keeps its eight)', async () => {
  const h = fresh()
  for (const t of ['aaa rule uno about x', 'bbb rule dos about y', 'ccc rule tres about z']) await add(h, t, { scope: 'global' })
  expect(Object.keys(MEMORY_SPEC.inputSchema.properties)).toEqual(['action', 'text', 'id', 'scope', 'kind', 'trigger', 'output'])
  const r = await memoryTool(h.host, '/h', { action: 'retire', id: 'm1,m2\nm3' }, DESK)
  expect(r.ok).toBe(true)
  expect(r.text).toContain('retired 3')
  // the single-id answer is the old one
  const h2 = fresh()
  await add(h2, 'one rule about things', { scope: 'global' })
  const one = await memoryTool(h2.host, '/h', { action: 'retire', id: 'm1' }, DESK)
  expect(one.text).toMatch(/^retired m1 \(global\)/)
})

test('expiredOn: a date after a cue word that has passed; the day itself is still valid; a later date wins; facts and bare dates are not rules', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  expect(expiredOn('use the old API until 2026-11-30', 'rule', now)).toBe('2026-11-30')
  expect(expiredOn('use the old API until 2026-12-10', 'rule', now)).toBeNull() // today: still valid
  expect(expiredOn('use the old API until 2026-12-11', 'rule', now)).toBeNull()
  expect(expiredOn('freeze merges through 2026-01-05 and expires 2027-01-01', 'rule', now)).toBeNull() // one date is still ahead
  expect(expiredOn('valid until 2026-05-01', 'preference', now)).toBe('2026-05-01')
  expect(expiredOn('deadline: before 2026-03-03 ship the form', 'decision', now)).toBe('2026-03-03')
  expect(expiredOn('released on 2026-01-02, the API is v3', 'fact', now)).toBeNull() // no cue, and a fact
  expect(expiredOn('until 2026-01-02 the API is v3', 'fact', now)).toBeNull() // a fact is never expired by a date
  expect(expiredOn('see the 2026-01-02 incident notes', 'rule', now)).toBeNull() // a date with no cue word
  expect(expiredOn('until 2026-13-45 whatever', 'rule', now)).toBeNull() // not a date
})

test('retireCandidates: the four groups, one group per item (closed thread > expired > duplicate > unconfirmed), open threads untouched', async () => {
  const h = fresh()
  setNow(h, '2026-12-10T12:00:00Z')
  const now = h.clock.t
  await add(h, 'always run the contract tests', { scope: 'thread:t1' }) // m1: closed thread
  await add(h, 'always run the contract tests', { scope: 'thread:t2' }) // m2: open thread: stays
  await add(h, 'use the staging mirror until 2026-11-01', { scope: 'project:acme' }) // m3: expired
  await add(h, 'prefer small commits for the form work', { scope: 'project:acme' }) // m4: the original
  await mutate(h.host, '/h', s => { s.items.push({ id: 'm5', scope: 'project:acme', kind: 'rule', text: 'prefer small commits for the form work please', created: now + 1000, source: 'desk', uses: 0, lastUsed: 0, status: 'active' }) }) // a near copy
  await mutate(h.host, '/h', s => { s.items.push({ id: 'm6', scope: 'global', kind: 'rule', text: 'maybe check the lockfile first', created: now - 20 * DAY, source: 'thread', uses: 0, lastUsed: 0, status: 'candidate' }) }) // unconfirmed 20 d
  await mutate(h.host, '/h', s => { s.items.push({ id: 'm7', scope: 'global', kind: 'rule', text: 'maybe check the changelog too', created: now - 2 * DAY, source: 'thread', uses: 0, lastUsed: 0, status: 'candidate' }) }) // a young candidate: stays
  const c = await retireCandidates(h.host, '/h')
  const by = Object.fromEntries(c.map(x => [x.id, x.group]))
  expect(by).toEqual({ m1: 'closed', m3: 'expired', m5: 'duplicate', m6: 'unconfirmed' })
  expect(c.find(x => x.id === 'm3')!.why).toContain('2026-11-01')
  // the original of a duplicate pair is kept, and an item is in one group only
  expect(c.filter(x => x.id === 'm4').length).toBe(0)
  expect(new Set(c.map(x => x.id)).size).toBe(c.length)
})

test('retireCandidates for ONE scope (a scope that is full): only that scope, the four groups first', async () => {
  const h = fresh()
  setNow(h, '2026-12-10T12:00:00Z')
  await add(h, 'always run the contract tests', { scope: 'thread:t1' })
  await add(h, 'use the staging mirror until 2026-11-01', { scope: 'project:acme' })
  const c = await retireCandidates(h.host, '/h', { scope: 'project:acme' })
  expect(c.map(x => x.id)).toEqual(['m2'])
})

test('the scope-full refusal names the retire candidates of the four groups and says one call retires the list', async () => {
  const h = fresh()
  setNow(h, '2026-12-10T12:00:00Z')
  h.files.set(`${L}/config.json`, JSON.stringify({ memory: { maxPerScope: 2 } }))
  await add(h, 'use the staging mirror until 2026-11-01', { scope: 'project:acme' })
  await add(h, 'prefer small commits on the form', { scope: 'project:acme' })
  const r = await memoryTool(h.host, '/h', { action: 'add', text: 'a third and different project rule', scope: 'project:acme' }, DESK)
  expect(r.ok).toBe(false)
  expect(r.text).toContain('holds 2 of 2')
  expect(r.text).toContain('m1')
  expect(r.text).toContain('has passed') // the expired one, with its date
  expect(r.text).toContain('AskUserQuestion') // and the same refusal carries the cleanup question for that scope
})

test('expiredOn: a cue word needs its own word boundary ("standby 2026-01-01" is no cue)', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  expect(expiredOn('standby 2026-01-01 stays', 'rule', now)).toBeNull()
  expect(expiredOn('hold by 2026-01-01', 'rule', now)).toBe('2026-01-01')
})

test('nit 1: by / before / up to are deadlines only before a real date, not ordinary words', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  for (const t of ['edit it by hand', 'before merging run the tests', 'up to 5 items per page', 'by hand: 2026-01-01 is the format', 'sort by 2026-01-01 date, newest first', 'ordered by 2026-01-01 then name', 'up to 5 items, 2026-01-01 is the example date'])
    expect(expiredOn(t, 'rule', now)).toBeNull()
  expect(expiredOn('finish by 2026-01-01', 'rule', now)).toBe('2026-01-01')
  expect(expiredOn('before: 2026-01-01 freeze it', 'decision', now)).toBe('2026-01-01')
  expect(expiredOn('allowed up to 2026-01-01 only', 'rule', now)).toBe('2026-01-01')
  expect(expiredOn('finish by (2026-01-01)', 'rule', now)).toBe('2026-01-01')
  expect(expiredOn('finish by **2026-01-01**', 'rule', now)).toBe('2026-01-01')
  expect(expiredOn('by 2027-01-01', 'rule', now)).toBeNull() // still ahead
})
