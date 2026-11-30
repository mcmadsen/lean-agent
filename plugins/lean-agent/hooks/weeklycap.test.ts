import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide } from './guard'
import { newWorkGate, reviewWindowGate, throttleLine, windowState } from './throttle'
import { leanThread } from './threads'
import { parseWeekly, shortReset, weeklyHeld, windowShort } from './weeklycap'
import { weeklyTick } from './weeklytick'
import { statsText } from './stats'

// 1.0.36 D: the 7-day cap (window.capWeeklyPct), `weekly N` per thread, and the one-line read (`lean_doctor window`)
const L = '/h/.lean-agent'
const HOUR = 3_600_000
const DAY = 24 * HOUR
const win = (h: ReturnType<typeof fakeHost>, five: number, seven: number, sevenIn = 3 * DAY) =>
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ v: 1, at: h.clock.t, windows: [{ kind: 'five_hour', percentUsed: five, resetsAt: h.clock.t + 2 * HOUR }, { kind: 'seven_day', percentUsed: seven, resetsAt: h.clock.t + sevenIn }] }))
const cfg = (h: ReturnType<typeof fakeHost>, o: unknown) => h.files.set(`${L}/config.json`, JSON.stringify(o))
const th = (h: ReturnType<typeof fakeHost>, id: string, o: Record<string, unknown> = {}) => h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'shop', state: 'open', sid: `s-${id}`, created: 1, lastWake: 0, delivered: 0, ...o }))
const row = (id: string, state: string) => ({ sid: `s-${id}`, name: id, cwd: '/x', status: state === 'working' ? 'running' : 'idle', startedAt: 1, pid: 1, id, state, waitingFor: '' })

test('windowShort: one line from the snapshot, 5h with its reset time today, 7d with the weekday', async () => {
  const h = fakeHost(null)
  expect(await windowShort(h.host)).toContain('not measured')
  win(h, 94, 65)
  const l = await windowShort(h.host)
  expect(l).toMatch(/^5h 94% \(resets \d\d:\d\d\) \| 7d 65% \(resets (?:\d\d:\d\d|[A-Z][a-z]{2} \d\d:\d\d)\)$/)
  expect(l.split('\n')).toHaveLength(1)
  // only one window in the snapshot, and a window that has reset
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ v: 1, at: 1, windows: [{ kind: 'seven_day', percentUsed: 12.4, resetsAt: h.clock.t + HOUR }] }))
  expect(await windowShort(h.host)).toMatch(/^7d 12% \(resets /)
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ v: 1, at: 1, windows: [{ kind: 'seven_day', percentUsed: 80, resetsAt: h.clock.t - 1000 }] }))
  expect(await windowShort(h.host)).toContain('passed')
  // the weekday form (a reset 3 days away) and the date form (8 days away)
  const now = new Date(2026, 10, 30, 10, 0).getTime()
  expect(shortReset(now + 2 * HOUR, now)).toBe('12:00')
  expect(shortReset(new Date(2026, 11, 3, 9, 0).getTime(), now)).toBe('Thu 09:00')
  expect(shortReset(new Date(2026, 11, 8, 9, 0).getTime(), now)).toBe('Dec 8 09:00')
})

test('lean_doctor stats starts with the short line', async () => {
  const h = fakeHost(null)
  win(h, 94, 65)
  const t = await statsText(h.host, {})
  expect(t.split('\n')[0]).toMatch(/^5h 94% \(resets .*\) \| 7d 65% \(resets .*\)$/)
  expect(t.split('\n')[1]).toContain('5h window: 94% used')
})

test('window.capWeeklyPct: none by default; AT the percent no new agent, reviewer or thread starts, urgent excepted; the 5h cap still holds urgent', async () => {
  const h = fakeHost(null)
  win(h, 20, 97)
  expect(await weeklyHeld(h.host)).toBeNull() // no cap set
  expect((await windowState(h.host)).weekly).toBeUndefined()
  expect(await newWorkGate(h.host, 'normal')).toEqual({})
  cfg(h, { window: { capWeeklyPct: 97 } })
  expect(await weeklyHeld(h.host)).toMatchObject({ pct: 97, cap: 97 })
  const gate = await newWorkGate(h.host, 'normal')
  expect(gate.refuse).toContain('window.capWeeklyPct')
  expect(gate.refuse).toContain('Nothing was created')
  expect(await newWorkGate(h.host, 'low')).toHaveProperty('refuse')
  expect(await newWorkGate(h.host, 'urgent')).toEqual({})
  expect((await reviewWindowGate(h.host, 't1', { level: 'full' })).stop).toContain('weekly cap of 97%')
  h.files.set(`${L}/threads/t2/thread.json`, JSON.stringify({ id: 't2', priority: 'urgent' }))
  expect(await reviewWindowGate(h.host, 't2', { level: 'full' })).toEqual({})
  expect(await throttleLine(h.host)).toContain('your weekly cap of 97%')
  // the guard: a thread's Agent call
  for (const [n, m] of [['worker-sonnet', 'sonnet'], ['worker-haiku', 'haiku']]) h.files.set(`/plug/agents/${n}.md`, `---\nname: ${n}\nmodel: ${m}\n---\nbody\n`)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'shop' }))
  const agent = (id: string, type: string) => decide(h.host, { role: { kind: 'thread', id }, cwd: '/r/app', root: '/plug' }, { tool: 'Agent', prompt: 'do it', description: 'a step', subagent_type: type })
  expect(await agent('t1', 'lean-agent:worker-haiku')).toContain('weekly cap of 97%')
  expect(await agent('t1', 'lean-agent:worker-sonnet')).toContain('no new agent or reviewer')
  expect(await agent('t2', 'lean-agent:worker-sonnet')).toBeNull()
  // below the cap, and after the window reset: nothing is held
  win(h, 20, 96)
  expect(await newWorkGate(h.host, 'normal')).toEqual({})
  win(h, 20, 99, -1000)
  expect(await newWorkGate(h.host, 'normal')).toEqual({})
  // config out of range = none
  win(h, 20, 99)
  cfg(h, { window: { capWeeklyPct: 150 } })
  expect(await weeklyHeld(h.host)).toBeNull()
})

test('the weekly tick: the desk is told ONCE per window, each working non-urgent thread gets ONE checkpoint message, idle and urgent ones none, a new window starts clean', async () => {
  const h = fakeHost(null)
  win(h, 20, 97)
  cfg(h, { window: { capWeeklyPct: 97 } })
  th(h, 't1'); th(h, 't2'); th(h, 't3', { priority: 'urgent' }); th(h, 't4', { state: 'parked' }); th(h, 't5', { state: 'closed' })
  const sent: { tN: string; text: string }[] = []
  const deps = { thread: async (i: any) => { if (i.action === 'send') sent.push({ tN: i.tN, text: i.text }); return { ok: true, text: 'ok' } }, agents: async () => [row('t1', 'working'), row('t2', 'idle'), row('t3', 'working'), row('t4', 'working'), row('t5', 'working')] as any }
  const first = await weeklyTick(h.host, deps)
  expect(first).toHaveLength(1)
  expect(first[0]).toContain('your cap 97%')
  expect(first[0]).toContain('Told to checkpoint: t1')
  expect(sent.map(s => s.tN)).toEqual(['t1'])
  expect(sent[0]!.text).toContain('Checkpoint')
  expect(await weeklyTick(h.host, deps)).toEqual([]) // nothing repeats
  expect(sent).toHaveLength(1)
  // t2 becomes busy later: it is told then, the desk is not told again
  deps.agents = async () => [row('t1', 'working'), row('t2', 'working')] as any
  const later = await weeklyTick(h.host, deps)
  expect(later).toEqual(['7d cap: t2 told to checkpoint'])
  expect(sent.map(s => s.tN)).toEqual(['t1', 't2'])
  // a new window (another reset time): again, once
  win(h, 20, 98, 6 * DAY)
  expect(await weeklyTick(h.host, deps)).toHaveLength(1)
  // below the cap: silent; no window measured: silent
  win(h, 20, 50)
  h.store.clear?.()
  expect(await weeklyTick(h.host, deps)).toEqual([])
})

test('budget tN weekly 97: stored on the thread, told once at the percent, parked after its report (or after 15 minutes), never reopened; weekly off removes it', async () => {
  const h = fakeHost(null)
  th(h, 't1')
  th(h, 't2', { state: 'closed', weeklyUntil: 50 })
  h.files.set('/p/templates/thread.md', '# {{id}}')
  // the desk tool: both spellings, a bad percent, off
  const set = (action: string, text: string) => leanThread(h.host, '/p', { action, tN: 't1', text })
  expect((await set('budget', 'weekly 97')).text).toContain('97%')
  expect(JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!).weeklyUntil).toBe(97)
  expect((await set('limit', 'weekly 90%')).ok).toBe(true)
  expect(JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!).weeklyUntil).toBe(90)
  expect((await set('budget', 'weekly 0')).ok).toBe(false)
  expect((await set('budget', 'weekly 101')).ok).toBe(false)
  expect((await set('budget', 'weekly')).ok).toBe(false)
  expect((await set('budget', 'weekly 97')).ok).toBe(true)
  // 5h and the plain token budget forms still work
  expect((await set('budget', '2m')).ok).toBe(true)
  expect(JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!).weeklyUntil).toBe(97)

  win(h, 20, 96)
  const sent: string[] = []
  const calls: string[] = []
  let state = 'working'
  const deps = { thread: async (i: any) => { calls.push(`${i.action} ${i.tN}`); if (i.action === 'send') sent.push(i.text); else return leanThread(h.host, '/p', i); return { ok: true, text: 'ok' } }, agents: async () => [row('t1', state), row('t2', 'working')] as any }
  expect(await weeklyTick(h.host, deps)).toEqual([]) // 96% < 97%
  win(h, 20, 97)
  const a = await weeklyTick(h.host, deps)
  expect(a).toHaveLength(1)
  expect(a[0]).toContain('t1: 7d window at 97% (its stop at 97%): told to checkpoint and report')
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Wrap up now')
  expect(calls).toEqual(['send t1'])
  // still working a minute later: not parked yet, not told again
  expect(await weeklyTick(h.host, deps)).toEqual([])
  expect(calls).toEqual(['send t1'])
  // it reported and is idle: parked, the wish is spent
  state = 'idle'
  const b = await weeklyTick(h.host, deps)
  expect(b).toHaveLength(1)
  expect(b[0]).toContain('t1: parked at the 7d window 97%')
  const t1 = JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!)
  expect(t1.state).toBe('parked')
  expect(t1.weeklyUntil).toBeUndefined()
  expect(await weeklyTick(h.host, deps)).toEqual([])
  expect(calls).toEqual(['send t1', 'weekly-park t1'])
  // the closed thread was never touched
  expect(JSON.parse(h.files.get(`${L}/threads/t2/thread.json`)!).state).toBe('closed')

  // 15 minutes of grace for a thread that keeps working
  const g = fakeHost(null)
  th(g, 't1', { weeklyUntil: 97 })
  g.files.set('/p/templates/thread.md', '# {{id}}')
  win(g, 20, 98)
  let busy = true
  const gdeps = { thread: async (i: any) => (i.action === 'send' ? { ok: true, text: 'ok' } : leanThread(g.host, '/p', i)), agents: async () => [row('t1', busy ? 'working' : 'idle')] as any }
  expect(await weeklyTick(g.host, gdeps)).toHaveLength(1)
  g.clock.t += 14 * 60_000 // (the window file keeps its reset time: the same window)
  expect(await weeklyTick(g.host, gdeps)).toEqual([])
  g.clock.t += 2 * 60_000
  expect((await weeklyTick(g.host, gdeps))[0]).toContain('parked')
  expect(JSON.parse(g.files.get(`${L}/threads/t1/thread.json`)!).state).toBe('parked')
  expect(busy).toBe(true)

  // weekly off
  const o = fakeHost(null)
  th(o, 't1', { weeklyUntil: 97 })
  expect((await leanThread(o.host, '/p', { action: 'budget', tN: 't1', text: 'weekly off' })).text).toContain('no weekly stop')
  expect(JSON.parse(o.files.get(`${L}/threads/t1/thread.json`)!).weeklyUntil).toBeUndefined()
})

test('parseWeekly: the text forms', () => {
  expect(parseWeekly('weekly 97')).toEqual({ weekly: 97 })
  expect(parseWeekly('Weekly 97%')).toEqual({ weekly: 97 })
  expect(parseWeekly('until 97% weekly')).toEqual({ weekly: 97 })
  expect(parseWeekly('97% weekly limit')).toEqual({ weekly: 97 })
  expect(parseWeekly('weekly off')).toEqual({ weekly: null })
  expect(parseWeekly('2m')).toBeNull()
  expect(parseWeekly('off')).toBeNull()
  expect(parseWeekly('')).toBeNull()
  expect(parseWeekly('weekly')).toHaveProperty('error')
  expect(parseWeekly('weekly 0')).toHaveProperty('error')
  expect(parseWeekly('weekly 150')).toHaveProperty('error')
  expect(parseWeekly('90k weekly maybe')).toHaveProperty('error')
})
