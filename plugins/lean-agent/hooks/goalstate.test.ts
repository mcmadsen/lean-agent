import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { leanThread, resetLocks } from './threads'
import { chase } from './chaser'
import { loadView, needsOf } from './view'
import { goalLine, goalState, parseBrief, parseVerdict } from './goalstate'

const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = '/p'
const GOALS = '/h/.lean-agent/goals.json'

function setup() {
  resetLocks()
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/config.json', '{"handover":{"mode":"full"}}')
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.claude.handler = (a: string[]) => {
    if (a[0] === '--bg') return { exitCode: 0, stdout: `started ${SID}\n` }
    if (a[0] === 'agents') return { exitCode: 0, stdout: '[]' }
    return { exitCode: 0, stdout: '' }
  }
  const call = (i: any) => leanThread(h.host, ROOT, i.action === 'list' ? { verbose: true, ...i } : i)
  const goals = () => JSON.parse(h.files.get(GOALS) ?? '{}')
  return { h, call, goals }
}

// ---- parsing (pure) ----
test('goal derived from a goal line, else the title, else the first sentence of the brief; done when from a line or a section', () => {
  expect(parseBrief('Some context.\ngoal: ship the login fix\nmore', 'fix login').goal).toBe('ship the login fix')
  expect(parseBrief('fix the login bug. Then tidy.', 'fix login').goal).toBe('fix login')
  expect(parseBrief('Fix the login bug. Then tidy up the tests.', '').goal).toBe('Fix the login bug.')
  expect(parseBrief('x', 'a  very\nlong '.repeat(40)).goal.length).toBeLessThanOrEqual(160)
  expect(parseBrief('goal: a\ndone when: tests pass and the PR is open', 't').doneWhen).toBe('tests pass and the PR is open')
  expect(parseBrief('do it\n\n## Done when\n- tests pass\n- docs updated\n\n## Notes\nother', 't').doneWhen).toBe('tests pass; docs updated')
  expect(parseBrief('do it', 't').doneWhen).toBeUndefined()
})

test('the verdict line: reached, partly, not reached; the last one wins; markdown is ignored; no line is null', () => {
  expect(parseVerdict('merged\ngoal: reached - 12 tests pass')).toEqual({ verdict: 'reached', evidence: '12 tests pass' })
  expect(parseVerdict('x\n**goal: partly** - docs missing')).toEqual({ verdict: 'partly', evidence: 'docs missing' })
  expect(parseVerdict('goal: not reached: the API refuses us\n')).toEqual({ verdict: 'not reached', evidence: 'the API refuses us' })
  expect(parseVerdict('goal: reached - a\ntext\ngoal: partly - b')?.verdict).toBe('partly')
  expect(parseVerdict('goal: reached')).toEqual({ verdict: 'reached', evidence: '' })
  expect(parseVerdict('goal: reached.')?.verdict).toBe('reached')
  expect(parseVerdict('goal: reached (9 specs pass)')).toEqual({ verdict: 'reached', evidence: '9 specs pass' })
  expect(parseVerdict('goal: reached, tests pass')).toEqual({ verdict: 'reached', evidence: 'tests pass' })
  expect(parseVerdict('goal: partly reached')?.verdict).toBe('partly')
  expect(parseVerdict('we reached the goal: reached it')).toBeNull()
  expect(parseVerdict('all done')).toBeNull()
  expect(parseVerdict('goal: unverified')).toBeNull() // the mod's own word, never a thread's claim
})

test('goalState: no verdict is open; a reminder that was not answered is unverified once the session ended', () => {
  expect(goalState(undefined)).toBe('open')
  expect(goalState({ text: 'a', ts: 1 })).toBe('open')
  expect(goalState({ text: 'a', ts: 1, reminded: 5 })).toBe('open')
  expect(goalState({ text: 'a', ts: 1, reminded: 5 }, true)).toBe('unverified')
  expect(goalState({ text: 'a', ts: 1, verdict: 'partly' })).toBe('partly')
  expect(goalLine({ text: 'a', ts: 1, verdict: 'not reached', evidence: 'no CI' })).toBe('goal not reached - no CI')
})

// ---- creation, own goal ----
test('a new thread gets a derived goal (flagged) and its done-when; goals.json keeps its old shape for the other entries', async () => {
  const { h, call, goals } = setup()
  h.files.set(GOALS, JSON.stringify({ t9: { text: 'other', ts: 5 } }))
  expect((await call({ action: 'new', title: 'fix login', text: 'fix it\ngoal: users can log in again\ndone when: the e2e login spec passes' })).ok).toBe(true)
  expect(goals().t1).toEqual({ text: 'users can log in again', ts: h.clock.t, derived: true, doneWhen: 'the e2e login spec passes' })
  expect(goals().t9).toEqual({ text: 'other', ts: 5 })
  await call({ action: 'new', title: 'second one', text: 'just do the thing' })
  expect(goals().t2.text).toBe('second one')
  expect(goals().t2.derived).toBe(true)
})

test('a thread that sets its own goal (lean_goal) or the desk (goal-set) replaces the derived one and keeps the done-when', async () => {
  const { h, call, goals } = setup()
  await call({ action: 'new', title: 'a', text: 'brief\ndone when: green' })
  expect((await threadTool(h.host, 't1', 'lean_goal', { update: 'my own goal' })).ok).toBe(true)
  expect(goals().t1.text).toBe('my own goal')
  expect(goals().t1.derived).toBeUndefined()
  expect(goals().t1.doneWhen).toBe('green')
  await call({ action: 'new', title: 'b', text: 'brief' })
  expect((await call({ action: 'goal-set', tN: 't2', text: 'desk goal' })).ok).toBe(true)
  expect(goals().t2).toMatchObject({ text: 'desk goal' })
  expect(goals().t2.derived).toBeUndefined()
})

// ---- the verdict at the end ----
const report = (h: any, text: string, state = 'done') => threadTool(h.host, 't1', 'lean_report', { text, state })

test('a done report with a verdict line is recorded; reached clears the chase and the chaser leaves it alone', async () => {
  const { h, call, goals } = setup()
  await call({ action: 'new', title: 'a', text: 'brief' })
  const g = goals()
  g.t1.chased = 5
  h.files.set(GOALS, JSON.stringify(g))
  const r = await report(h, 'built it\ngoal: reached - all 9 specs pass')
  expect(r.ok).toBe(true)
  expect(r.text).not.toContain('Goal reminder')
  expect(goals().t1).toMatchObject({ verdict: 'reached', evidence: 'all 9 specs pass' })
  expect(goals().t1.chased).toBeUndefined()
  expect(goalState(goals().t1)).toBe('reached')
  h.clock.t += 5 * 60 * 60_000
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', state: 'open', sid: 's' }))
  expect(await chase(h.host, async () => undefined)).toEqual([])
})

test('a done report without the line gets ONE reminder; the second without it records unverified; partly / not reached are kept', async () => {
  const { h, call, goals } = setup()
  await call({ action: 'new', title: 'a', text: 'brief\ndone when: green' })
  const first = await report(h, 'all done')
  expect(first.ok).toBe(true)
  expect(first.text).toContain('Goal reminder (once')
  expect(first.text).toContain('done when: green')
  expect(goalState(goals().t1)).toBe('open')
  const second = await report(h, 'all done, really')
  expect(second.text).not.toContain('Goal reminder')
  expect(goals().t1.verdict).toBe('unverified')
  // new work after the done report clears it; a later done with "partly" is kept as partly
  await report(h, 'next step', 'working')
  expect(goals().t1.verdict).toBeUndefined()
  expect(goals().t1.reminded).toBeUndefined()
  await report(h, 'did half\ngoal: partly - the docs are missing')
  expect(goals().t1).toMatchObject({ verdict: 'partly', evidence: 'the docs are missing' })
  await report(h, 'gave up\ngoal: not reached - no access')
  expect(goals().t1.verdict).toBe('not reached')
})

test('a thread without an entry (older than this feature) gets one derived from its brief at the done report', async () => {
  const { h, call, goals } = setup()
  await call({ action: 'new', title: 'old one', text: 'brief' })
  h.files.set(GOALS, '{}')
  const r = await report(h, 'finished')
  expect(r.text).toContain('Goal reminder (once')
  expect(goals().t1).toMatchObject({ text: 'old one', derived: true })
})

test('finish with the reminder unanswered records unverified; the list names the goal state per thread; a done thread with partly stays open', async () => {
  const { h, call, goals } = setup()
  await call({ action: 'new', title: 'a', text: 'brief' })
  expect((await call({ action: 'list' })).text).toContain('goal open')
  await report(h, 'all done')
  await call({ action: 'finish', tN: 't1' })
  expect(goals().t1.verdict).toBe('unverified')
  expect((await call({ action: 'list' })).text).toContain('goal unverified')
  await call({ action: 'new', title: 'b', text: 'brief' })
  await threadTool(h.host, 't2', 'lean_report', { text: 'half\ngoal: partly - tests missing', state: 'done' })
  const l = (await call({ action: 'list' })).text
  expect(l).toContain('goal partly')
  expect(JSON.parse(h.files.get('/h/.lean-agent/threads/t2/thread.json')!).state).toBe('open')
})

test('closing a thread names the goal state', async () => {
  const { h, call } = setup()
  await call({ action: 'new', title: 'a', text: 'brief' })
  await report(h, 'did half\ngoal: not reached - blocked by review')
  const r = await call({ action: 'close', tN: 't1' })
  expect(r.text).toContain('goal cleared (goal not reached - blocked by review)')
})

// ---- the desk's attention list and the pane row ----
test('a done thread with goal partly / not reached / unverified is in the attention list with the goal text; reached and open are not', () => {
  const row = (id: string, goalState: string, goalLine: string) => ({ id, title: id, goalState, goalLine, goalText: 'users can log in again', recTs: 7, lastReport: 'x' }) as any
  const needs = needsOf({ threads: [row('t1', 'partly', 'goal partly - docs missing'), row('t2', 'reached', 'goal reached'), row('t3', 'open', 'goal open'), row('t4', 'unverified', 'goal unverified')], openQuestions: [], scripts: { candidates: 0, adopted: 0, needsUpdate: 0, waiting: [] }, desk: {} as any })
  const goal = needs.filter(n => n.kind === 'goal')
  expect(goal.map(n => n.thread)).toEqual(['t1', 't4'])
  expect(goal[0]!.text).toContain('goal partly - docs missing')
  expect(goal[0]!.text).toContain('users can log in again')
})

test('the pane row carries the goal state per thread, from goals.json', async () => {
  const { h, call } = setup()
  await call({ action: 'new', title: 'a', text: 'brief' })
  await threadTool(h.host, 't1', 'lean_report', { text: 'half\ngoal: partly - x', state: 'done' })
  const v = await loadView(h.host)
  expect(v.threads.find(t => t.id === 't1')).toMatchObject({ goalState: 'partly', goalText: 'a' })
  expect(v.goals.find(g => g.id === 't1')).toMatchObject({ state: 'partly' })
})

test('the chaser leaves a derived goal alone and still chases a goal the thread or desk set itself', async () => {
  const { h, call } = setup()
  await call({ action: 'new', title: 'a', text: 'brief' })
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', state: 'open', sid: 's' }))
  h.clock.t += 2 * 60 * 60_000
  expect(await chase(h.host, async () => undefined)).toEqual([])
  await call({ action: 'goal-set', tN: 't1', text: 'own' })
  h.clock.t += 2 * 60 * 60_000
  expect(await chase(h.host, async () => undefined)).toEqual(['t1'])
})

test('a new session on a finished thread clears the verdict: the goal is open again and has no card', async () => {
  const { h, call, goals } = setup()
  await call({ action: 'new', title: 'a', text: 'brief' })
  await report(h, 'half\ngoal: partly - x')
  await call({ action: 'finish', tN: 't1' })
  expect(goals().t1.verdict).toBe('partly')
  const sent = await call({ action: 'restart', tN: 't1', text: 'carry on' })
  expect(sent.ok).toBe(true)
  expect(goals().t1.verdict).toBeUndefined()
  expect(goalState(goals().t1)).toBe('open')
})
