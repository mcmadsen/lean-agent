// A full memory scope (memoryfull.ts): the defaults follow the token budget, a full scope keeps the add and asks the user at the desk (retire one and save / raise the
// limit / do not save), each answer does its one thing by script, the reply names the config key, the doctor line warns at 80%. Synthetic names throughout.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { INDEX_TOKENS, MAX_PER_SCOPE, MAX_PER_THREAD, TEXT_MAX, addItem, capOf, memConfig, readItems, resetMemory, tok } from './memory'
import type { Ctx } from './memory'
import { INDEX_HEAD, indexLine, memoryIndex } from './memoryindex'
import { memoryTool } from './memorytool'
import { NO_SAVE, bindMemFullAnswers, questionOf, raiseLabel, readPending, resetMemFull, retireLabel } from './memoryfull'
import { bindCleanAnswers, resetCleanAsk } from './cleanask'
import { memoryFill, memoryRow } from './memorydoctor'

const L = '/h/.lean-agent'
const DESK: Ctx = { role: 'desk', projects: ['acme'] }
const NOON = Date.parse('2026-12-10T12:00:00Z')
const fresh = (cap?: number) => {
  resetMemory()
  resetMemFull()
  resetCleanAsk()
  const h = fakeHost(null)
  h.clock.t = NOON
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'acme', state: 'open' }))
  if (cap) h.files.set(`${L}/config.json`, JSON.stringify({ memory: { maxPerScope: cap } }))
  return h
}
// distinct orders (the add merges near copies): "w3a w3b ..." of the wanted length
const order = (n: number, len = 40): string => { let s = ''; for (let k = 0; s.length < len; k++) s += `w${n}x${k} `; return s.trim().slice(0, len) }
const add = async (h: any, text: string, scope: string, extra: Record<string, unknown> = {}) => {
  h.clock.t += 1000
  return addItem(h.host, '/h', { text, scope, source: 'desk', kind: 'rule', ...extra } as any, DESK)
}
const fill = async (h: any, scope: string, n: number, len = 40) => { for (let k = 1; k <= n; k++) expect((await add(h, order(k, len), scope)).ok).toBe(true) }
const noDeps = { retire: async () => ({ ok: true, text: '' }), close: async () => ({ ok: true, text: '' }), job: async () => ({ text: '' }) }
const press = async (h: any, label: string) => {
  const p = (await readPending(h.host))!
  const q = questionOf(p)
  return bindCleanAnswers(h.host, [q], { [q.question]: label }, noDeps)
}
const active = async (h: any) => (await readItems(h.host, '/h')).filter(i => i.status === 'active')

test('defaults: 40 per desk / always / project scope, 12 per thread or task, an index of 800 tokens', async () => {
  const h = fresh()
  const c = await memConfig(h.host, '/h')
  expect([MAX_PER_SCOPE, MAX_PER_THREAD, INDEX_TOKENS]).toEqual([40, 12, 800])
  expect(['desk', 'global', 'project:acme'].map(s => capOf(c, s))).toEqual([40, 40, 40])
  expect(['thread:t1', 'task:4711'].map(s => capOf(c, s))).toEqual([12, 12])
})

test('old config values are honoured: memory.maxPerScope is the override for every scope, memory.maxPerThread the more specific one for threads and tasks', async () => {
  const h = fresh()
  h.files.set(`${L}/config.json`, JSON.stringify({ memory: { maxPerScope: 12 } }))
  let c = await memConfig(h.host, '/h')
  expect(['desk', 'project:acme', 'thread:t1', 'task:9'].map(s => capOf(c, s))).toEqual([12, 12, 12, 12])
  h.files.set(`${L}/config.json`, JSON.stringify({ memory: { maxPerScope: 60, maxPerThread: 5 } }))
  c = await memConfig(h.host, '/h')
  expect(['desk', 'thread:t1'].map(s => capOf(c, s))).toEqual([60, 5])
  h.files.set(`${L}/config.json`, JSON.stringify({ memory: { maxPerThread: 3 } }))
  c = await memConfig(h.host, '/h')
  expect(['desk', 'thread:t1'].map(s => capOf(c, s))).toEqual([40, 3])
})

test('the budget: a full scope of 40 typical orders is all in the index; a full scope of 200-character orders is cut inside the budget and says how many', async () => {
  const h = fresh()
  const typical = 'run the linter and the unit tests before every commit'.slice(0, 45)
  for (let k = 1; k <= 40; k++) expect((await add(h, `${order(k, 12)} ${typical}`.slice(0, 45), 'desk')).ok).toBe(true)
  const ix = await memoryIndex(h.host, '/h', DESK)
  ;(globalThis as any).console?.log(`memory index for 40 typical orders: ${ix.tokens} tokens of ${INDEX_TOKENS}`)
  expect(ix.shown).toHaveLength(40)
  expect(ix.tokens).toBeLessThanOrEqual(INDEX_TOKENS)
  const g = fresh()
  await fill(g, 'desk', 40, TEXT_MAX)
  const line = indexLine((await readItems(g.host, '/h'))[0]!)
  const full = await memoryIndex(g.host, '/h', DESK)
  ;(globalThis as any).console?.log(`memory index for 40 orders of ${TEXT_MAX} characters: ${tok(line) + 1} tokens a line, ${full.tokens} tokens of ${INDEX_TOKENS}, ${full.shown.length} shown`)
  expect(full.tokens).toBeLessThanOrEqual(INDEX_TOKENS)
  expect(tok(INDEX_HEAD) + 40 * (tok(line) + 1)).toBeGreaterThan(INDEX_TOKENS) // a full scope of the longest orders does not fit whole: the budget cuts it, never the count
  expect(full.more).toBe(40 - full.shown.length)
  expect(full.text).toContain(`+${full.more} more`)
})

test('a full scope keeps the add: the candidates (expired first), the config key, and the desk question with the three options', async () => {
  const h = fresh(3)
  await add(h, 'use tabs in the form code zulu', 'desk')
  await add(h, 'freeze the release branch until 2026-01-05 yankee', 'desk') // a date that has passed
  await add(h, 'answer in short sentences xray', 'desk')
  const r = await memoryTool(h.host, '/h', { action: 'add', text: 'name branches fix/<id>-<slug> whiskey', scope: 'desk' })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('desk holds 3 of 3')
  expect(r.text).toContain('memory.maxPerScope') // never a dead end: the key is named
  expect(r.text).toContain('m2 "freeze the release') // the expired one is the first choice
  expect(r.text).toContain('AskUserQuestion')
  const p = (await readPending(h.host))!
  expect(p.cand?.id).toBe('m2')
  const q = questionOf(p)
  expect(q.header).toBe('Memory full')
  expect(q.options.map(o => o.label)).toEqual(['Retire m2 and save', 'Raise the limit to 23', 'Do not save'])
  expect(r.text).toContain(JSON.stringify(q.options[0]!.label))
  expect(await active(h)).toHaveLength(3) // nothing changed yet
})

test('without a date, the least used and then the oldest is offered; a thread scope names memory.maxPerThread and raises by 12', async () => {
  const h = fresh(2)
  await add(h, 'first alpha rule', 'desk')
  await add(h, 'second bravo rule', 'desk')
  const items = await readItems(h.host, '/h')
  items[1]!.uses = 0
  items[0]!.uses = 4
  h.files.set(`${L}/memory/items.json`, JSON.stringify({ next: 3, items }))
  const r = await memoryTool(h.host, '/h', { action: 'add', text: 'third charlie rule', scope: 'desk' })
  expect((await readPending(h.host))!.cand?.id).toBe('m2')
  expect(r.text).toContain('m2')
  const t = fresh()
  await fill(t, 'thread:t1', 12)
  const o = await memoryTool(t.host, '/h', { action: 'add', text: order(99), scope: 'thread:t1' })
  expect(o.text).toContain('thread:t1 holds 12 of 12')
  expect(o.text).toContain('memory.maxPerThread')
  expect(questionOf((await readPending(t.host))!).options.map(x => x.label)).toContain(raiseLabel(24))
})

test('answer "Retire <id> and save": the candidate is retired, the add is saved', async () => {
  const h = fresh(3)
  await fill(h, 'desk', 3)
  await memoryTool(h.host, '/h', { action: 'add', text: 'a brand new standing order lima', scope: 'desk', kind: 'rule' })
  const p = (await readPending(h.host))!
  const notes = await press(h, retireLabel(p.cand!.id))
  expect(notes.join(' ')).toContain(`retired 1 (${p.cand!.id})`)
  expect(notes.join(' ')).toContain('saved')
  const live = await active(h)
  expect(live).toHaveLength(3)
  expect(live.some(i => i.text === 'a brand new standing order lima' && i.scope === 'desk')).toBe(true)
  expect(live.some(i => i.id === p.cand!.id)).toBe(false)
  expect(await readPending(h.host)).toBe(null)
})

test('answer "Raise the limit to N": the config is written (memory.maxPerScope) and the add is saved', async () => {
  const h = fresh(3)
  await fill(h, 'project:acme', 3)
  await memoryTool(h.host, '/h', { action: 'add', text: 'a brand new standing order lima', scope: 'project:acme', kind: 'rule' })
  const notes = await press(h, raiseLabel(23))
  expect(notes.join(' ')).toContain('saved')
  expect(JSON.parse(h.files.get(`${L}/config.json`)!).memory.maxPerScope).toBe(23)
  expect((await memConfig(h.host, '/h')).maxPerScope).toBe(23)
  expect(await active(h)).toHaveLength(4)
})

test('answer "Do not save": nothing is retired, raised or saved', async () => {
  const h = fresh(3)
  await fill(h, 'desk', 3)
  const before = h.files.get(`${L}/config.json`)
  await memoryTool(h.host, '/h', { action: 'add', text: 'a brand new standing order lima', scope: 'desk', kind: 'rule' })
  const notes = await press(h, NO_SAVE)
  expect(notes.join(' ')).toContain('nothing was retired, raised or saved')
  expect(await active(h)).toHaveLength(3)
  expect(h.files.get(`${L}/config.json`)).toBe(before)
  expect(await readPending(h.host)).toBe(null)
})

test('only the dialog answers: a changed question, an answer outside the options, a replay and an edited store do nothing', async () => {
  const h = fresh(3)
  await fill(h, 'desk', 3)
  await memoryTool(h.host, '/h', { action: 'add', text: 'a brand new standing order lima', scope: 'desk', kind: 'rule' })
  const p = (await readPending(h.host))!
  const q = questionOf(p)
  expect(await bindMemFullAnswers(h.host, [{ ...q, question: `${q.question} (changed)` }], { [`${q.question} (changed)`]: retireLabel(p.cand!.id) })).toEqual([])
  expect(await bindMemFullAnswers(h.host, [{ ...q, options: q.options.slice(1) }], { [q.question]: raiseLabel(23) })).toEqual([])
  expect(await bindMemFullAnswers(h.host, [q], { [q.question]: 'Retire m1 and save everything' })).toEqual([])
  expect(await bindMemFullAnswers(h.host, [q], {})).toEqual([])
  expect(await active(h)).toHaveLength(3)
  expect((await press(h, NO_SAVE)).length).toBe(1)
  expect(await bindMemFullAnswers(h.host, [q], { [q.question]: retireLabel(p.cand!.id) })).toEqual([]) // single use
  // an edited pending add (a session writes the store) does not verify
  await memoryTool(h.host, '/h', { action: 'add', text: 'another brand new standing order mike', scope: 'desk', kind: 'rule' })
  const raw = (await h.host.store.get('memfull.state')) as { s: string; mac: string }
  await h.host.store.set('memfull.state', { ...raw, s: raw.s.replace('mike', 'oscar') })
  expect(await readPending(h.host)).toBe(null)
})

test('a thread add into a full scope names the candidates and the key; it cannot ask (only the desk does)', async () => {
  const { rememberTool } = await import('./memorytool')
  const h = fresh(2)
  await fill(h, 'thread:t1', 2)
  const r = await rememberTool(h.host, '/h', 't1', { text: 'a third standing order nine' })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('thread:t1 holds 2 of 2')
  expect(r.text).toContain('memory.maxPerThread')
  expect(r.text).not.toContain('AskUserQuestion')
  expect(await readPending(h.host)).toBe(null)
})

test('doctor: one line with the items per scope against the cap and the index budget used; a warning from 80% of either', async () => {
  const h = fresh()
  await fill(h, 'desk', 5)
  let f = await memoryFill(h.host, '/h')
  expect(f.line).toContain('desk 5/40')
  expect(f.line).toMatch(/index \d+\/800 tokens \(\d+%\)/)
  expect(f.warn).toEqual([])
  expect(f.line.split('\n')).toHaveLength(1)
  expect((await memoryRow(h.host, '/h'))?.ok).toBe(true)
  const g = fresh(10)
  await fill(g, 'desk', 8)
  f = await memoryFill(g.host, '/h')
  expect(f.warn[0]).toContain('desk 8/10')
  expect(f.line).toContain('WARN at 80%')
  expect(f.line).toContain('memory.maxPerScope')
  expect((await memoryRow(g.host, '/h'))?.ok).toBe(false)
  const x = fresh()
  await fill(x, 'desk', 24, TEXT_MAX) // 24 orders of 200 characters: the desk's index needs well over 80% of 800
  expect((await memoryFill(x.host, '/h')).warn.some(w => w.startsWith('index '))).toBe(true)
})
