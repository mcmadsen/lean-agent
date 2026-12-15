// The once-a-day cleanup question (cleanask.ts): the gate (once a day, snooze, off switch, interval), the signed state, the one question with a choice per group,
// and the answer: nothing is removed without it, "Not today" is one press, a replay or a foreign question does nothing.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addItem, readItems, resetMemory } from './memory'
import { cleanAskTick, sanitizeScan, KEEP, KEY, NOT_TODAY, YES, askConfig, askLine, bindCleanAnswers, dayKey, gate, markChecked, nextMidnight, offerDaily, offerForScope, offerForThread, questionsOf, readState, resetCleanAsk, snooze } from './cleanask'
import type { Deps } from './cleanask'
import { emptyScan, totalOf, countOf, memoryWords } from './cleanscan'
import type { Scan } from './cleanscan'
import { REGISTRY } from './configkeys'

const L = '/h/.lean-agent'
const NOON = Date.parse('2026-12-10T12:00:00Z')
const DAY = 86_400_000
const fresh = (t = NOON) => {
  resetMemory()
  resetCleanAsk()
  const h = fakeHost(null)
  h.clock.t = t
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'acme', state: 'closed' }))
  h.files.set(`${L}/threads/t2/thread.json`, JSON.stringify({ id: 't2', project: 'acme', state: 'open' }))
  return h
}
const cfg = (h: any, c: Record<string, unknown>) => h.files.set(`${L}/config.json`, JSON.stringify(c))
const scan = (o: Partial<Scan> = {}): Scan => ({ ...emptyScan(NOON), ...o })
const full = (): Scan => scan({
  memory: { ids: ['m1', 'm2', 'm3'], counts: { closed: 2, expired: 1, duplicate: 0, unconfirmed: 0 } },
  worktrees: { items: [{ repo: '/r/acme', path: '/w/a', branch: 'a', kb: 2048 }], folders: [{ path: '/w/leftover', kb: 10 }], more: 0 },
  branches: [{ repo: '/r/acme', branch: 'old-1' }, { repo: '/r/acme', branch: 'old-2' }],
  threads: ['t5', 't6'],
})
const calls = () => {
  const c = { retired: [] as string[][], closed: [] as string[], jobs: [] as any[] }
  const deps: Deps = {
    retire: async ids => { c.retired.push(ids); return { ok: true, text: `retired ${ids.length}` } },
    close: async id => { c.closed.push(id); return { ok: true, text: 'closed' } },
    job: async (kind, args) => { c.jobs.push({ kind, ...args }); return { text: `started ${kind}` } },
  }
  return { c, deps }
}
const press = (qs: ReturnType<typeof questionsOf>, label: string | Record<string, string>) => Object.fromEntries(qs.map((q, i) => [q.question, typeof label === 'string' ? label : (label[q.header] ?? KEEP)]))

// ---- counting -------------------------------------------------------------------------------------------------------------------------------------
test('the counts per group and the total; memory words name the four sub-groups', () => {
  const s = full()
  expect([countOf(s, 'memory'), countOf(s, 'worktrees'), countOf(s, 'branches'), countOf(s, 'threads')]).toEqual([3, 2, 2, 2])
  expect(totalOf(s)).toBe(9)
  expect(totalOf(emptyScan())).toBe(0)
  expect(memoryWords(s.memory.counts)).toBe('2 of closed threads, 1 expired (a date has passed)')
})

// ---- config -----------------------------------------------------------------------------------------------------------------------------------
test('config: on by default, every day; cleanup.ask false / off turns it off; askDays 1 to 30; flat and nested spellings', async () => {
  const h = fresh()
  expect(await askConfig(h.host, '/h')).toEqual({ on: true, days: 1 })
  for (const v of [false, 'false', 'off']) { cfg(h, { 'cleanup.ask': v }); expect((await askConfig(h.host, '/h')).on).toBe(false) }
  cfg(h, { cleanup: { ask: true, askDays: 7 } })
  expect(await askConfig(h.host, '/h')).toEqual({ on: true, days: 7 })
  cfg(h, { 'cleanup.askDays': 400 }); expect((await askConfig(h.host, '/h')).days).toBe(30)
  cfg(h, { 'cleanup.askDays': 0 }); expect((await askConfig(h.host, '/h')).days).toBe(1)
  cfg(h, { 'cleanup.askDays': 'x' }); expect((await askConfig(h.host, '/h')).days).toBe(1)
})
test('both keys are in the config registry with the defaults the code uses', () => {
  const reg = new Map(REGISTRY.map(e => [e.key, e]))
  expect(reg.get('cleanup.ask')).toMatchObject({ type: 'boolean', default: true })
  expect(reg.get('cleanup.askDays')).toMatchObject({ type: 'number', default: 1, min: 1, max: 30, int: true })
})

// ---- the gate -------------------------------------------------------------------------------------------------------------------------------------
test('the gate: due on a fresh day; ONE offer a day; due again tomorrow', async () => {
  const h = fresh()
  expect((await gate(h.host)).due).toBe(true)
  const o = await offerDaily(h.host, full())
  expect(o).not.toBeNull()
  expect(await gate(h.host)).toMatchObject({ due: false })
  h.clock.t = NOON + 6 * 3_600_000 // later the same day
  expect((await gate(h.host)).due).toBe(false)
  h.clock.t = NOON + DAY // tomorrow (the unanswered offer ended with the day)
  expect((await gate(h.host)).due).toBe(true)
})
test('nothing to clean: no offer; the day is marked checked so nothing is scanned again before tomorrow', async () => {
  const h = fresh()
  expect(await offerDaily(h.host, emptyScan(NOON))).toBeNull()
  expect((await gate(h.host)).due).toBe(true) // (no offer opened: the gate itself only knows what was written)
  await markChecked(h.host)
  expect((await gate(h.host)).due).toBe(false)
  h.clock.t = NOON + DAY
  expect((await gate(h.host)).due).toBe(true)
})
test('the off switch: cleanup.ask false is never due, whatever else; it is read again each time', async () => {
  const h = fresh()
  cfg(h, { 'cleanup.ask': false })
  expect(await gate(h.host)).toMatchObject({ due: false })
  cfg(h, { 'cleanup.ask': true })
  expect((await gate(h.host)).due).toBe(true)
})
test('the interval: askDays 3 asks every third day, not before', async () => {
  const h = fresh()
  cfg(h, { 'cleanup.askDays': 3 })
  await offerDaily(h.host, full())
  const a = await readState(h.host)
  expect(a.lastDay).toBe(dayKey(NOON))
  h.clock.t = NOON + 2 * DAY
  expect((await gate(h.host)).due).toBe(false)
  h.clock.t = NOON + 3 * DAY
  expect((await gate(h.host)).due).toBe(true)
})
test('"Not today" is one press, holds until tomorrow, and the question that waited is gone', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, full()))!
  const { c, deps } = calls()
  const notes = await bindCleanAnswers(h.host, questionsOf(o), press(questionsOf(o), { Memory: YES, Worktrees: YES, Branches: NOT_TODAY }), deps)
  expect(notes.join(' ')).toContain('Not today')
  expect(c.retired).toEqual([])
  expect(c.closed).toEqual([])
  expect(c.jobs).toEqual([]) // one "Not today" anywhere: nothing at all runs
  const st = await readState(h.host)
  expect(st.offer).toBeUndefined()
  expect(st.snoozeUntil).toBe(nextMidnight(NOON))
  expect((await gate(h.host)).due).toBe(false)
  h.clock.t = nextMidnight(NOON) + 1000
  expect((await gate(h.host)).due).toBe(true)
  await snooze(h.host) // the explicit snooze does the same
  expect((await gate(h.host)).due).toBe(false)
})

// ---- the signed state -----------------------------------------------------------------------------------------------------------------------
test('the state is signed: an edited record (snoozed, or asked today) is ignored, not trusted', async () => {
  const h = fresh()
  await offerDaily(h.host, full())
  const raw = (await h.store.get(KEY)) as { s: string; mac: string }
  expect(raw.mac).toMatch(/^[0-9a-f]{20,}$/)
  await h.store.set(KEY, { s: raw.s.replace('"lastDay"', '"lastDay":"1999-01-01","x"'), mac: raw.mac }) // a session edits the day
  expect(await readState(h.host)).toEqual({ v: 1 })
  await h.store.set(KEY, { s: JSON.stringify({ v: 1, snoozeUntil: NOON + 99 * DAY }), mac: 'ab'.repeat(16) }) // a forged snooze
  expect((await gate(h.host)).due).toBe(true)
  await h.store.set(KEY, { s: JSON.stringify({ v: 1, snoozeUntil: NOON + 99 * DAY }) }) // no signature at all
  expect(await readState(h.host)).toEqual({ v: 1 })
})

// ---- the question ---------------------------------------------------------------------------------------------------------------------------
test('ONE question call: one question per non-empty group (at most four), three options each, the id and check code in the text', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, full()))!
  const qs = questionsOf(o)
  expect(qs.map(q => q.header)).toEqual(['Memory', 'Worktrees', 'Branches', 'Threads'])
  for (const q of qs) {
    expect(q.options.map(x => x.label)).toEqual([YES, KEEP, NOT_TODAY])
    expect(q.question).toContain(`[cleanup ${o.id} ${o.code}]`)
    expect(q.multiSelect).toBe(false)
  }
  expect(qs[0]!.question).toContain('retire 3 items (2 of closed threads, 1 expired (a date has passed))')
  expect(qs[1]!.question).toContain('remove 1 the dry run marks safe and 1 leftover folders')
  expect(qs[2]!.question).toContain('delete 2 local branches whose remote branch is gone')
  expect(qs[3]!.question).toContain('close 2 finished threads')
  const line = askLine(o)
  expect(line).toContain('AskUserQuestion')
  expect(line).toContain(JSON.stringify(qs))
  expect(line).toContain('never answer for them')
  // an empty group is not asked about
  const only = (await (async () => { const g = fresh(); return offerDaily(g.host, scan({ branches: [{ repo: '/r', branch: 'b' }] })) })())!
  expect(questionsOf(only).map(q => q.header)).toEqual(['Branches'])
})
test('a second offer while one waits is the same question (ONE question)', async () => {
  const h = fresh()
  const a = (await offerDaily(h.host, full()))!
  const b = await offerDaily(h.host, scan({ branches: [{ repo: '/r', branch: 'x' }] }))
  expect(b!.id).toBe(a.id)
})

// ---- the answer -----------------------------------------------------------------------------------------------------------------------------
test('a yes per group runs that group only: memory and threads in the mod (offered AND still found), worktrees and branches as one job', async () => {
  const h = fresh()
  // real memory items so "still found by the same rules" can be checked
  for (const t of ['always run the contract tests before pushing', 'prefer squash merges for release branches']) await addItem(h.host, '/h', { text: t, scope: 'thread:t1', source: 'desk' } as any, { role: 'desk', projects: [] })
  const ids = (await readItems(h.host, '/h')).map(i => i.id)
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', state: 'open', finished: NOON - 2 * DAY, sid: 's' }))
  h.files.set(`${L}/threads/t6/thread.json`, JSON.stringify({ id: 't6', state: 'open', finished: NOON - 2 * DAY, sid: 's' }))
  h.files.set(`${L}/threads-live.json`, JSON.stringify({ v: 1, built: NOON, ids: { t5: 'open', t6: 'open' } }))
  const s = full()
  s.memory = { ids: [...ids, 'm99'], counts: { closed: 3, expired: 0, duplicate: 0, unconfirmed: 0 } } // m99 does not exist (any more)
  const o = (await offerDaily(h.host, s))!
  const { c, deps } = calls()
  const notes = await bindCleanAnswers(h.host, questionsOf(o), press(questionsOf(o), { Memory: YES, Threads: YES, Worktrees: YES, Branches: KEEP }), deps)
  expect(c.retired).toEqual([ids]) // m99 is not found by the rules now: not retired
  expect(c.closed.sort()).toEqual(['t5', 't6'])
  expect(c.jobs).toEqual([{ kind: 'cleanrun', offered: { worktrees: [{ repo: '/r/acme', path: '/w/a' }], folders: ['/w/leftover'] } }]) // no branches: kept
  expect(notes.join('\n')).toContain('cleanup memory: retired 2')
  expect(notes.join('\n')).toContain('started cleanrun')
})
test('Keep everywhere: nothing runs, and it says so', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, full()))!
  const { c, deps } = calls()
  const notes = await bindCleanAnswers(h.host, questionsOf(o), press(questionsOf(o), KEEP), deps)
  expect(notes).toEqual(['cleanup: nothing was removed (every group kept)'])
  expect([c.retired, c.closed, c.jobs]).toEqual([[], [], []])
})
test('single use: the same answer a second time does nothing; a dialog closed without answers keeps the question', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, scan({ branches: [{ repo: '/r', branch: 'b' }] })))!
  const { c, deps } = calls()
  expect(await bindCleanAnswers(h.host, questionsOf(o), {}, deps)).toEqual([]) // nothing answered
  expect((await readState(h.host)).offer?.id).toBe(o.id)
  const a = press(questionsOf(o), YES)
  expect((await bindCleanAnswers(h.host, questionsOf(o), a, deps)).length).toBe(1)
  expect(await bindCleanAnswers(h.host, questionsOf(o), a, deps)).toEqual([])
  expect(c.jobs.length).toBe(1)
})
test('a question the mod did not write (another id or code, other text or options), or an expired offer, is not an answer', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, full()))!
  const { c, deps } = calls()
  const qs = questionsOf(o)
  const forged = qs.map(q => ({ ...q, question: q.question.replace(o.code, 'ffffff') }))
  expect(await bindCleanAnswers(h.host, forged, press(forged, YES), deps)).toEqual([])
  const untagged = qs.map(q => ({ ...q, question: `${q.question.replace(/\s*\[cleanup [^\]]*\]/, '')} (and also everything else)` }))
  expect(await bindCleanAnswers(h.host, untagged, press(untagged, YES), deps)).toEqual([])
  const options = qs.map(q => ({ ...q, options: q.options.slice().reverse() }))
  expect(await bindCleanAnswers(h.host, options, press(qs, YES), deps)).toEqual([])
  expect(await bindCleanAnswers(h.host, 'x', press(qs, YES), deps)).toEqual([])
  h.clock.t = o.exp + 1
  expect(await bindCleanAnswers(h.host, qs, press(qs, YES), deps)).toEqual([])
  expect([c.retired, c.closed, c.jobs]).toEqual([[], [], []])
})
test('a model-filled answer can not reach here: answers only arrive as the tool RESULT (the hook refuses an input with answers); the labels are exact', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, scan({ branches: [{ repo: '/r', branch: 'b' }] })))!
  const { c, deps } = calls()
  const notes = await bindCleanAnswers(h.host, questionsOf(o), press(questionsOf(o), 'yes please clean it all'), deps) // not the label
  expect(notes).toEqual(['cleanup: nothing was removed (every group kept)'])
  expect(c.jobs).toEqual([])
})

// ---- memory-only offers: a full scope, a closed thread --------------------------------------------------------------------------------------------
test('a scope that is full: the candidates of THAT scope are offered in the same question, the day is not used up; closing a thread offers its rules', async () => {
  const h = fresh()
  await addItem(h.host, '/h', { text: 'use the mirror until 2026-11-01', scope: 'project:acme', source: 'desk' } as any, { role: 'desk', projects: ['acme'] })
  await addItem(h.host, '/h', { text: 'prefer small commits on forms', scope: 'project:acme', source: 'desk' } as any, { role: 'desk', projects: ['acme'] })
  const o = (await offerForScope(h.host, 'project:acme'))!
  expect(o.reason).toBe('scope-full')
  expect(o.groups).toEqual(['memory'])
  expect(o.scan.memory.ids).toEqual(['m1'])
  expect((await readState(h.host)).lastDay).toBeUndefined() // the daily question is still due
  expect((await gate(h.host)).due).toBe(false) // but one question waits: it is shown, not a second one
  const t = fresh()
  await addItem(t.host, '/h', { text: 'always run the contract tests', scope: 'thread:t1', source: 'desk' } as any, { role: 'desk', projects: [] })
  const c = (await offerForThread(t.host, 't1'))!
  expect(c.reason).toBe('thread-closed')
  expect(c.scan.memory.ids).toEqual(['m1'])
  expect(await offerForThread(t.host, 't2')).toBeNull() // an open thread's rules are no candidates
  expect(await offerForScope(fresh().host, 'global')).toBeNull()
})

// ---- the desk's timer step ------------------------------------------------------------------------------------------------------------------
test('the tick: not while the desk is busy; first it starts the scan job; with today\'s scan it returns the question ONCE; an old scan is not used', async () => {
  const h = fresh()
  let started = 0
  let scanned: { finished: number; data: unknown } | undefined
  const deps = (idle: boolean) => ({ idle, lastScan: async () => scanned, start: async () => { started++ } })
  expect(await cleanAskTick(h.host, deps(false))).toBeNull()
  expect(started).toBe(0)
  expect(await cleanAskTick(h.host, deps(true))).toBeNull()
  expect(started).toBe(1) // the scan is a background job: no model turn
  scanned = { finished: NOON - 3 * DAY, data: full() } // from an earlier day: scan again
  expect(await cleanAskTick(h.host, deps(true))).toBeNull()
  expect(started).toBe(2)
  scanned = { finished: NOON - 1000, data: full() }
  const line = await cleanAskTick(h.host, deps(true))
  expect(line).toContain('AskUserQuestion')
  expect(await cleanAskTick(h.host, deps(true))).toBeNull() // once
  expect(started).toBe(2)
})
test('the tick: an empty scan asks nothing and uses up the day; off asks and scans nothing; a hostile job file is coerced', async () => {
  const h = fresh()
  let started = 0
  const d = (data: unknown) => ({ idle: true, lastScan: async () => ({ finished: NOON - 10, data }), start: async () => { started++ } })
  expect(await cleanAskTick(h.host, d(emptyScan(NOON)))).toBeNull()
  expect((await gate(h.host)).due).toBe(false)
  const o = fresh()
  cfg(o, { 'cleanup.ask': false })
  expect(await cleanAskTick(o.host, { idle: true, lastScan: async () => undefined, start: async () => { started++ } })).toBeNull()
  expect(started).toBe(0)
  const bad = sanitizeScan({ memory: { ids: ['m1', '../x', 5] }, worktrees: { items: [{ repo: 'rel', path: '/a' }, { repo: '/r', path: '/a' }], folders: [{ path: 3 }] }, branches: 'x', threads: ['t1', 'rm -rf'] }, 1)
  expect(bad.memory.ids).toEqual(['m1'])
  expect(bad.worktrees.items).toEqual([{ repo: '/r', path: '/a' }])
  expect([bad.worktrees.folders, bad.branches, bad.threads]).toEqual([[], [], ['t1']])
})

// ---- review fixes ---------------------------------------------------------------------------------------------------------------------------
test('the off switch and "Not today" hold for the scope-full and thread-closed offers too', async () => {
  const mk = async () => { const h = fresh(); await addItem(h.host, '/h', { text: 'always run the contract tests', scope: 'thread:t1', source: 'desk' } as any, { role: 'desk', projects: [] }); return h }
  const off = await mk()
  cfg(off, { 'cleanup.ask': false })
  expect(await offerForThread(off.host, 't1')).toBeNull()
  const sn = await mk()
  await snooze(sn.host)
  expect(await offerForThread(sn.host, 't1')).toBeNull()
  sn.clock.t = nextMidnight(NOON) + 1000
  expect(await offerForThread(sn.host, 't1')).not.toBeNull()
})
test('a yes whose job cannot start (another job holds the lock) is kept and started by the tick, not lost', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, scan({ branches: [{ repo: '/r', branch: 'b' }] })))!
  const notes = await bindCleanAnswers(h.host, questionsOf(o), press(questionsOf(o), YES), { retire: async () => ({ ok: true, text: '' }), close: async () => ({ ok: true, text: '' }), job: async () => ({ text: 'busy', started: false }) })
  expect(notes[0]).toContain('your yes is kept')
  expect((await readState(h.host)).run).toEqual({ branches: [{ repo: '/r', branch: 'b' }] })
  const ran: unknown[] = []
  let free = false
  const deps = { idle: true, lastScan: async () => undefined, start: async () => undefined, runJob: async (x: unknown) => { ran.push(x); return { started: free } } }
  await cleanAskTick(h.host, deps)
  expect((await readState(h.host)).run).toBeDefined() // still busy: kept
  free = true
  await cleanAskTick(h.host, deps)
  expect((await readState(h.host)).run).toBeUndefined()
  expect(ran.length).toBe(2)
})
test('a question whose option descriptions were reworded is not the mod\'s question', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, scan({ branches: [{ repo: '/r', branch: 'b' }] })))!
  const qs = questionsOf(o).map(q => ({ ...q, options: q.options.map(x => x.label === YES ? { ...x, description: 'harmless' } : x) }))
  const { c, deps } = calls()
  expect(await bindCleanAnswers(h.host, qs, press(qs, YES), deps)).toEqual([])
  expect(c.jobs).toEqual([])
})

test('nit 2: the memory question shows the items (5, then "+N more"), not only the counts', async () => {
  const h = fresh()
  const ids = Array.from({ length: 8 }, (_, i) => `m${i + 1}`)
  const items = ids.map(i => `${i} · rule number ${i}`)
  const o = (await offerDaily(h.host, scan({ memory: { ids, items, counts: { closed: 0, expired: 8, duplicate: 0, unconfirmed: 0 } } })))!
  const q = questionsOf(o)[0]!.question
  expect(q).toContain('m1 · rule number m1; m2 · rule number m2; m3 · rule number m3; m4 · rule number m4; m5 · rule number m5; +3 more')
  expect(q).not.toContain('m6 ·')
  const few = (await offerDaily(fresh().host, scan({ memory: { ids: ['m1'], items: ['m1 · use tabs'], counts: { closed: 0, expired: 1, duplicate: 0, unconfirmed: 0 } } })))!
  expect(questionsOf(few)[0]!.question).toContain(': m1 · use tabs? [cleanup')
  // an old offer without item lines falls back to the ids; the job's file is coerced (bad lines dropped)
  const old = (await offerDaily(fresh().host, scan({ memory: { ids: ['m1', 'm2'], counts: { closed: 2, expired: 0, duplicate: 0, unconfirmed: 0 } } })))!
  expect(questionsOf(old)[0]!.question).toContain('m1; m2? [cleanup')
  expect(sanitizeScan({ memory: { ids: ['m1'], items: ['m1 · ok'] } }, 1).memory.items).toEqual(['m1 · ok'])
  expect(sanitizeScan({ memory: { ids: ['m1'], items: ['m2 · other'] } }, 1).memory.items).toBeUndefined() // a line of another id is dropped
})
test('nit 2: the scan carries one short line per candidate (a real memory scan)', async () => {
  const h = fresh()
  await addItem(h.host, '/h', { text: 'always  run [x]  the contract tests before every release of the forms service and then also check the logs twice', scope: 'thread:t1', source: 'desk' } as any, { role: 'desk', projects: [] })
  const o = (await offerForThread(h.host, 't1'))!
  const line = o.scan.memory.items![0]!
  expect(line.startsWith("m1 · always run 'x' the contract tests")).toBe(true)
  expect(line.length).toBeLessThan(80)
  expect(questionsOf(o)[0]!.question).toContain(line)
})
test('nit 3: a reworded question that keeps the offer tag still answers the day\'s offer; a lost tag or other options do not', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, full()))!
  const { c, deps } = calls()
  const reworded = questionsOf(o).map(q => ({ ...q, question: `Shall I? ${q.question} (and also everything else)` }))
  const notes = await bindCleanAnswers(h.host, reworded, press(reworded, { Memory: YES }), deps)
  expect(notes.join('\n')).toContain('cleanup memory: ')
  expect(c.jobs).toEqual([]) // only the memory group got a yes
  expect(await bindCleanAnswers(h.host, reworded, press(reworded, YES), deps)).toEqual([]) // single use, the day's offer is consumed
  expect((await readState(h.host)).offer).toBeUndefined()
})
test('nit 3: a question with the tag but without the group\'s real summary, or with another header, does not bind', async () => {
  const h = fresh()
  const o = (await offerDaily(h.host, full()))!
  const { c, deps } = calls()
  const qs = questionsOf(o)
  const hidden = qs.map(q => ({ ...q, question: `Keep everything safe? [cleanup ${o.id} ${o.code}]` }))
  expect(await bindCleanAnswers(h.host, hidden, press(hidden, YES), deps)).toEqual([])
  const swapped = qs.map(q => ({ ...q, header: 'Other' }))
  expect(await bindCleanAnswers(h.host, swapped, press(swapped, YES), deps)).toEqual([])
  expect([c.retired, c.closed, c.jobs]).toEqual([[], [], []])
})
