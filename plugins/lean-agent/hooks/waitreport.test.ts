// 1.0.44: a thread that only says it still waits does not wake the desk again and again (repeatreport.ts: the wait RUN, one forward per 30 minutes, the counters).
// Synthetic names and numbers only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { WAIT_THROTTLE_MS, isNews, isWaitText, noNewFact, reportStatsFile } from './repeatreport'
import { leanThread, resetLocks } from './threads'

const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = '/p'
const L = '/h/.lean-agent'
const MIN = 60_000

function setup() {
  resetLocks()
  const h = fakeHost(null)
  h.files.set(`${L}/config.json`, '{"handover":{"mode":"full"}}')
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.claude.handler = (a: string[]) => (a[0] === '--bg' ? { exitCode: 0, stdout: `started ${SID}\n` } : a[0] === 'agents' && a[1] === '--json' ? { exitCode: 0, stdout: '[]' } : { exitCode: 0, stdout: '' })
  const inbox = () => (h.files.get(`${L}/desk/inbox.jsonl`) ?? '').split('\n').filter(Boolean).length
  const rep = (state: string, text: string, extra: object = {}) => threadTool(h.host, 't1', 'lean_report', { state, text, ...extra })
  const stats = () => JSON.parse(h.files.get(reportStatsFile('/h', 't1')) ?? '{}')
  return { h, inbox, rep, stats, list: () => leanThread(h.host, ROOT, { action: 'list' }) }
}

test('which texts are waits, and what is a fact: pure functions', () => {
  for (const t of ['Still waiting for a worker.', 'Nothing removed yet.', 'no change, worker w2 running', 'not finished yet', 'Still running, nothing new', 'awaiting the reviewer']) expect(isWaitText(t), t).toBe(true)
  for (const t of ['Worker finished 3 of 5 files.', 'Opened PR 4321.', 'x'.repeat(300) + ' waiting']) expect(isWaitText(t), t).toBe(false)
  const run = { words: ['worker'], nums: [] as string[] }
  expect(isNews(run, 'Waiting for the worker since 14:09 (w7)')).toBe(false) // the clock and a worker id are no fact
  expect(isNews(run, 'Waiting for the worker; error 500')).toBe(true) // an error word, a number
  expect(isNews(run, 'Waiting for the worker; 3 of 5 removed')).toBe(true) // a number the run did not have
  expect(isNews(run, 'Waiting for the worker; the branch merged')).toBe(true) // a news word
  expect(isNews(run, 'Waiting for the worker, deploy pipeline, staging cluster, rollout')).toBe(true) // more than 2 new words
})

test('the measuring script and the mod share one rule (noNewFact): a canned sequence of one thread', () => {
  const seq = ['Waiting for a worker (w3), since 14:02.', 'Nothing removed yet.', 'Nothing removed yet, worker w4 running.', 'Removed 3 of 5 worktrees.', 'Waiting for the reviewer.']
  expect(seq.slice(1).map((t, i) => noNewFact(seq[i]!, t))).toEqual([true, false, false, false]) // (two new words, "worker running", are more than one)
  expect(noNewFact('Still waiting: 4 of 10 tests passed', 'Still waiting: 5 of 10 tests passed')).toBe(false) // digits differ: progress, though the normalised texts are equal
  expect(noNewFact('Still waiting: 4 of 10 tests passed', 'still waiting: 4 of 10 tests passed (14:20)')).toBe(true)
  for (const fail of ['Still waiting, the build was rejected', 'Still waiting, the worker looks stuck', 'Still waiting, it was cancelled']) expect(noNewFact('Still waiting for the worker', fail), fail).toBe(false)
  expect(noNewFact('Still waiting for worker w3 (13:42).', 'still WAITING for worker w9 (09:05)')).toBe(true) // the same modulo the clock and digits
})

test('a wait run: waiting phrases that differ are held for 30 minutes, then ONE goes through; the card counts them', async () => {
  const s = setup()
  await leanThread(s.h.host, ROOT, { action: 'new', title: 'a', text: 'brief' })
  s.h.clock.t += MIN
  const a = await s.rep('working', 'Waiting for a worker (w3), since 14:02.')
  expect(a.text).toContain('reported to the desk')
  expect(s.inbox()).toBe(1)
  s.h.clock.t += 2 * MIN
  const b = await s.rep('working', 'Nothing removed yet.') // another wording, another target: the old rule did not catch it
  expect(b.text).toContain('NOT sent to the desk')
  expect(b.text).toContain('1 similar report')
  s.h.clock.t += 10 * MIN
  const c = await s.rep('working', 'Nothing removed yet, worker still running at 14:20')
  expect(c.text).toContain('2 similar reports')
  s.h.clock.t += 15 * MIN // 27 minutes after the forwarded one
  expect((await s.rep('working', 'no change')).text).toContain('NOT sent')
  expect(s.inbox()).toBe(1)
  expect((await s.list()).text).toMatch(/t1 waiting for worker since \d\d:\d\d \(3 repeats\)/)
  s.h.clock.t += 4 * MIN // 31 minutes: the throttle is over: one goes through
  const d = await s.rep('working', 'Still waiting, nothing removed yet.')
  expect(d.text).toContain('reported to the desk')
  expect(s.inbox()).toBe(2)
  s.h.clock.t += MIN
  expect((await s.rep('working', 'still waiting')).text).toContain('NOT sent') // the next 30 minutes start
  expect(s.inbox()).toBe(2)
  expect((await s.list()).text).toMatch(/waiting for worker since \d\d:\d\d \(4 repeats\)/) // the run kept its start and count
  expect(WAIT_THROTTLE_MS).toBe(30 * MIN)
  // the counters: 2 forwarded, 4 held
  const st = s.stats()
  expect(st).toMatchObject({ forwarded: 2, held: 4 })
  expect(st.heldChars).toBeGreaterThan(40)
})

test('the very same wait text is held for 30 minutes too, then one goes through; the same words with another number never wait', async () => {
  const s = setup()
  await leanThread(s.h.host, ROOT, { action: 'new', title: 'a', text: 'brief' })
  s.h.clock.t += MIN
  await s.rep('working', 'Still waiting for the worker.')
  s.h.clock.t += 10 * MIN
  expect((await s.rep('working', 'Still waiting for the worker.')).text).toContain('NOT sent')
  s.h.clock.t += 25 * MIN // 35 minutes after the forwarded one
  expect((await s.rep('working', 'Still waiting for the worker.')).text).toContain('reported to the desk')
  expect(s.inbox()).toBe(2)
  await s.rep('working', 'Still waiting: 4 of 10 tests passed')
  s.h.clock.t += MIN
  expect((await s.rep('working', 'Still waiting: 5 of 10 tests passed')).text).toContain('reported to the desk')
})

test('a fact, a question, another state, blocked, done, an error or `important` always goes through, inside the 30 minutes too', async () => {
  const s = setup()
  await leanThread(s.h.host, ROOT, { action: 'new', title: 'a', text: 'brief' })
  s.h.clock.t += MIN
  await s.rep('working', 'Waiting for a worker.')
  let n = 1
  const through = async (state: string, text: string, extra: object = {}) => {
    s.h.clock.t += MIN
    const r = await s.rep(state, text, extra)
    expect(r.text, text).toContain('reported to the desk')
    expect(s.inbox(), text).toBeGreaterThan(n) // (a prose request also writes its own question row)
    n = s.inbox()
  }
  await through('working', 'Waiting for a worker; it hit an error in step 2.') // an error word and a number
  await through('working', 'Nothing removed yet: 3 of 5 branches gone.') // a number that is no clock time
  await through('working', 'Nothing removed yet: 4 of 5 branches gone.') // the same words, one digit more: progress
  await through('working', 'Waiting for a worker, the build was rejected') // a failure word the table has
  await through('working', 'Waiting for the worker, may I use the old branch name?') // a question
  await through('working', 'Waiting for a worker.', { important: true })
  await through('waiting', 'Waiting for a worker.') // another state
  await through('blocked', 'Waiting for a worker.')
  await through('working', 'Waiting for a worker.') // the state changed back: a new run
  await through('done', 'Waiting for a worker.')
})
