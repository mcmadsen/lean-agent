// 1.0.41 remote-write-outcome-to-thread: a thread is told the OUTCOME of every remote write that is SENT (a grant at once, an Approve, a hold that ended): in the reply of its own call
// when the send happened inside it, else as ONE internal message (never reopens a closed thread); action-list shows each executed request's result; a create with the title of one
// this thread made in the last 24 h is refused with its id (the user's "create another" lifts it once). Synthetic ids only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { relaxOwnTaskForSpecs } from './owntask'
relaxOwnTaskForSpecs() // these specs test the writes, not whose task it is (owntask.test.ts does)
import { actionListText, addActionRequest, answerAction, approveAction, resetActions, resultOfSend, setOutcomeTeller } from './deskactions'
import { allowWrites, runGranted } from './deskwrites'
import { recordHumanPrompt } from './humanprompts'
import { threadTool } from './delivery'
import { cancelHeld, holdsTick } from './sendhold'
import { leanThread, resetLocks } from './threads'
import { dupCreate } from './dupcreate'

const TOKEN = 'SECRET-TOKEN-0123456789'
const ROOT = '/p'
const L = '/h/.lean-agent'
const T5 = `${L}/threads/t5`
const SCOPE_PR = { org: 'acme', project: 'Shop App', repo: 'shop-api', pr: 42, thread: 7 }
const WI = { org: 'acme', project: 'Shop App', type: 'Task' }
const URL4210 = 'https://dev.azure.com/acme/_apis/wit/workItems/4210'
const create = (title: string) => ({ kind: 'ado-workitem-create', params: { ...WI, title } })

type Reply = { exitCode: number; stdout: string; stderr?: string }
function setup(o: { hold?: number; state?: string } = {}) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  setOutcomeTeller(null)
  h.clock.t = 50_000_000
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  h.files.set(`${T5}/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: o.state ?? 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0 }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: o.hold ?? 0 } }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api\n' } : { exitCode: 1, stdout: '' })
  const canned: { write: Reply } = { write: { exitCode: 0, stdout: JSON.stringify({ id: 4210, url: URL4210 }) } }
  h.exec.handler = argv => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] === 'curl') {
      const url = argv.at(-1)!
      if (url.includes('/wit/wiql')) return { exitCode: 0, stdout: JSON.stringify({ workItems: [] }) }
      return canned.write
    }
    return { exitCode: 127, stdout: '', stderr: 'unknown' }
  }
  const told: string[] = []
  const say = (text: string) => recordHumanPrompt(h.host, { text, wait: false, origin: { kind: 'composer' } })
  const writers = () => h.calls.filter(c => c.argv[0] === 'curl' && !c.argv.at(-1)!.includes('/wiql'))
  const inbox = () => h.files.get(`${T5}/inbox.jsonl`) ?? ''
  const tell = (thread: string, text: string) => leanThread(h.host, ROOT, { action: 'send', tN: thread, text, internal: true }).then(() => void told.push(text))
  return { h, host: h.host, canned, told, say, writers, inbox, tell }
}
type S = ReturnType<typeof setup>
const grantNew = async (s: S) => {
  expect(await s.say('create a task for the flaky test')).toBe(true)
  const o = await allowWrites(s.host, 't5', { workitem: 'new' })
  expect(o.ok, o.text).toBe(true)
}
const grantPr = async (s: S) => {
  expect(await s.say('please fix the comments on PR 42')).toBe(true)
  const o = await allowWrites(s.host, 't5', { pr: 42 })
  expect(o.ok, o.text).toBe(true)
}
const reportCreate = (s: S, title: string) => threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'creating the work item', action: create(title) })
// a request the user approves by hand, then sent by the desk
const approve = async (s: S, a: { kind: string; params: Record<string, unknown> }, withTell = true) => {
  const made = await addActionRequest(s.host, 't5', { ...a, why: 'x' })
  if (!made.ok) return { made, out: null as null | Awaited<ReturnType<typeof approveAction>> }
  expect((await answerAction(s.host, made.request!.id, 'approve', 'pane')).ok).toBe(true)
  return { made, out: await approveAction(s.host, made.request!.id, withTell ? s.tell : undefined) }
}

test('a grant that sends a create at once: the reply carries the id and url of the new work item, and NO separate message goes (one outcome, once)', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  setOutcomeTeller(s.tell)
  await grantNew(s)
  const rep = await reportCreate(s, 'Fix the flaky login test')
  expect(rep.ok, rep.text).toBe(true)
  expect(s.writers()).toHaveLength(1)
  expect(rep.text).toMatch(/Outcome: Request a\d+-\d+ \(ado-workitem-create\) was sent at \d\d:\d\d:\d\d UTC: created WI 4210 https:\/\/dev\.azure\.com\/acme\/_apis\/wit\/workItems\/4210/)
  expect(rep.text).not.toContain("waits for the user's Approve")
  expect(s.told).toEqual([])
  expect(s.inbox()).not.toContain('was sent at')
  expect(JSON.stringify(rep)).not.toContain(TOKEN)
  // the desk sees it in action-list, with the time: not only "executed: sent at"
  const list = await actionListText(s.host)
  expect(list).toMatch(/ado-workitem-create · executed: sent at 1970-\d\d-\d\d \d\d:\d\d UTC · created WI 4210 https:\/\/dev\.azure\.com\/acme\/_apis\/wit\/workItems\/4210/)
  expect(list).toContain('the thread is told of every one')
  expect(list).not.toContain('the thread was told of each that was not sent')
  // the history entry keeps the result line, as before
  expect(s.h.files.get(`${T5}/history.jsonl`)).toContain('id 4210 https://')
})

test('an Approve later: the message carries the outcome (id, url), once, and the thread\'s message list shows it once', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const { made, out } = await approve(s, create('Fix the flaky login test'))
  expect(out!.ok, out!.text).toBe(true)
  expect(s.told).toHaveLength(1)
  expect(s.told[0]).toMatch(new RegExp(`^Request ${made.request!.id} \\(ado-workitem-create\\) was sent at \\d\\d:\\d\\d:\\d\\d UTC: created WI 4210 ${URL4210.replace(/[./]/g, '\\$&')}`))
  const msgs = await leanThread(s.host, ROOT, { action: 'messages', tN: 't5' })
  expect(msgs.ok, msgs.text).toBe(true)
  expect(msgs.text.split('created WI 4210').length - 1).toBe(1)
  expect((await approveAction(s.host, made.request!.id, s.tell)).ok).toBe(false) // one approval, one send, one message
  expect(s.told).toHaveLength(1)
})

test('a failed send: the thread is told the status and the first 200 chars of the service\'s message; an inline caller gets it in the reply, not as a message', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const why = `TF401320: Rule Error for field Acceptance Criteria. Error code: Required. ${'x'.repeat(260)}`
  s.canned.write = { exitCode: 22, stdout: JSON.stringify({ message: why }), stderr: 'curl: (22) The requested URL returned error: 400' }
  const a = await approve(s, create('First try'))
  expect(a.out!.ok).toBe(false)
  expect(s.told).toHaveLength(1)
  expect(s.told[0]).toContain('HTTP 400: TF401320: Rule Error for field Acceptance Criteria')
  expect(s.told[0]).toContain('server refused it')
  expect(s.told[0]).toContain(`${'x'.repeat(20)}`)
  expect(s.told[0]!.length).toBeLessThan(700) // (a rule error on a field adds the field help, 1.0.56)
  expect(await actionListText(s.host)).toContain('failed')
  // the same failure inside the thread's own call (a grant sends it at once): the reply says it, nothing is queued
  const t = setup()
  setOutcomeTeller(t.tell)
  await grantNew(t)
  t.canned.write = s.canned.write
  const rep = await reportCreate(t, 'Second try')
  expect(rep.text).toContain('HTTP 400: TF401320')
  expect(rep.text).toContain('Nothing was written')
  expect(t.told).toEqual([])
  expect(t.inbox()).toBe('')
})

test('a kind without an id says "sent: ok"; a comment keeps its id and url; the result is in action-list', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  setOutcomeTeller(s.tell)
  await grantPr(s)
  s.canned.write = { exitCode: 0, stdout: '{}' }
  const rep = await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'thread 7 is fixed', action: { kind: 'ado-pr-thread-status', params: { org: 'acme', project: 'Shop App', repo: 'shop-api', pr: 42, thread: 7, status: 'fixed' } } })
  expect(rep.ok, rep.text).toBe(true)
  expect(rep.text).toMatch(/Outcome: Request a\d+-\d+ \(ado-pr-thread-status\) was sent at \d\d:\d\d:\d\d UTC: sent: ok/)
  expect(await actionListText(s.host)).toContain('executed: sent at')
  expect(await actionListText(s.host)).toContain('· sent: ok')
  expect(s.told).toEqual([])
  expect(resultOfSend('ado-pr-reply', 'id 9 https://dev.azure.com/acme/x')).toBe('id 9 https://dev.azure.com/acme/x')
  expect(resultOfSend('ado-workitem-create', 'id 4210')).toBe('created WI 4210')
  expect(resultOfSend('gh-issue-create', 'https://github.com/acme/shop-api/issues/5')).toBe('created issue https://github.com/acme/shop-api/issues/5')
})

test('a thread that closed is told in its inbox and never reopened', { timeoutMs: 20_000 }, async () => {
  const s = setup({ state: 'closed' })
  const { out } = await approve(s, create('Fix the flaky login test'))
  expect(out!.ok, out!.text).toBe(true)
  expect(s.inbox()).toContain('created WI 4210')
  expect(JSON.parse(s.h.files.get(`${T5}/thread.json`)!).state).toBe('closed')
})

test('a hold that ends: the grant sends it and the thread is told the outcome by message; a cancelled hold is told as before and no outcome follows', { timeoutMs: 20_000 }, async () => {
  const s = setup({ hold: 30 })
  setOutcomeTeller(s.tell)
  await grantPr(s)
  const body = { ...SCOPE_PR, body: 'Fixed in the next commit.' }
  const a = await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'replying', action: { kind: 'ado-pr-reply', params: body } })
  expect(a.text).toContain('held 30 s')
  expect(s.writers()).toHaveLength(0)
  expect(s.told).toEqual([])
  s.h.clock.t += 31_000
  s.canned.write = { exitCode: 0, stdout: JSON.stringify({ id: 88, url: 'https://dev.azure.com/acme/_apis/x/88' }) }
  const notes = await holdsTick(s.host, { run: async id => runGranted(s.host, id), tell: s.tell })
  expect(notes.length).toBe(1)
  expect(s.writers()).toHaveLength(1)
  expect(s.told).toHaveLength(1)
  expect(s.told[0]).toMatch(/was sent at \d\d:\d\d:\d\d UTC: id 88 https:\/\/dev\.azure\.com\/acme\/_apis\/x\/88/)
  // a second one, cancelled by the desk inside its window: told it was cancelled, never an outcome
  const b = await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'replying again', action: { kind: 'ado-pr-reply', params: { ...body, body: 'A second note.' } } })
  expect(b.text).toContain('held 30 s')
  const id = /action-cancel (a\d+-\d+)/.exec(b.text)![1]!
  expect((await cancelHeld(s.host, id, s.tell, { who: 'desk', reason: 'wrong wording' })).ok).toBe(true)
  expect(s.told).toHaveLength(2)
  expect(s.told[1]).toContain('was cancelled by the desk before sending: wrong wording')
  s.h.clock.t += 40_000
  expect(await holdsTick(s.host, { run: async i => runGranted(s.host, i), tell: s.tell })).toEqual([])
  expect(s.told).toHaveLength(2)
  expect(s.writers()).toHaveLength(1)
})

test('duplicate guard: the same title this thread created in the last 24 h is refused with the id; another title is allowed; the typed words lift it once', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const first = await approve(s, create('Fix the flaky login test'))
  expect(first.out!.ok, first.out!.text).toBe(true)
  const id1 = first.made.request!.id
  // the same title (spaces and case do not matter), the same thread: refused before it is shown
  const again = await addActionRequest(s.host, 't5', { ...create('  fix the FLAKY   login test '), why: 'x' })
  expect(again).toMatchObject({ ok: false })
  expect(again.text).toBe(`${id1} already created WI 4210 (same title) ${URL4210}: use it, or say 'create another' in the chat (a duplicate is only made when you ask for one)`)
  expect(await actionListText(s.host)).toContain('no request waits for the user') // the refused one was never stored
  // the very same text again is refused the same way (not as "already sent")
  expect((await addActionRequest(s.host, 't5', { ...create('Fix the flaky login test'), why: 'x' })).text).toContain('already created WI 4210')
  // another title is allowed
  expect((await addActionRequest(s.host, 't5', { ...create('Document the login retry'), why: 'x' })).ok).toBe(true)
  // another thread has its own record
  s.h.files.set(`${L}/threads/t6/thread.json`, JSON.stringify({ id: 't6', title: 'y', project: 'app', state: 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0 }))
  expect((await addActionRequest(s.host, 't6', { ...create('Fix the flaky login test'), why: 'x' })).ok).toBe(true)
  // the user's typed words lift it ONCE
  s.h.clock.t += 1000
  expect(await s.say('create another one please')).toBe(true)
  s.h.clock.t += 1000
  const lifted = await addActionRequest(s.host, 't5', { ...create('Fix the flaky login test'), why: 'x' })
  expect(lifted.ok, lifted.text).toBe(true)
  expect(await answerAction(s.host, lifted.request!.id, 'approve', 'pane')).toMatchObject({ ok: true })
  expect((await approveAction(s.host, lifted.request!.id, s.tell)).ok).toBe(true)
  const third = await addActionRequest(s.host, 't5', { ...create('fix the flaky login test'), why: 'x' })
  expect(third.ok).toBe(false)
  expect(third.text).toContain('already created WI 4210')
  // older than 24 h: allowed again
  s.h.clock.t += 25 * 3_600_000
  expect((await addActionRequest(s.host, 't5', { ...create('Fix the flaky login test'), why: 'x' })).ok).toBe(true)
})

test('dupCreate: only the two create kinds, only an executed request with a result, only the same thread', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const now = await s.host.clock.now()
  const row = (over: Record<string, unknown> = {}) => ({ id: 'a1-1', thread: 't5', kind: 'ado-workitem-create', params: { title: 'Same' }, exit: { kind: 'executed', ts: now - 1000, result: 'created WI 7 https://x/7' }, ...over })
  expect((await dupCreate(s.host, 't5', 'ado-workitem-create', { title: 'same' }, [row()], now)).refuse).toContain('a1-1 already created WI 7 (same title) https://x/7')
  expect(await dupCreate(s.host, 't5', 'ado-workitem-update', { title: 'same' }, [row()], now)).toEqual({})
  expect(await dupCreate(s.host, 't5', 'ado-workitem-create', { title: 'same' }, [row({ exit: { kind: 'denied', ts: now - 1000 } })], now)).toEqual({})
  expect(await dupCreate(s.host, 't5', 'ado-workitem-create', { title: 'same' }, [row({ exit: { kind: 'executed', ts: now - 1000 } })], now)).toEqual({})
  expect(await dupCreate(s.host, 't6', 'ado-workitem-create', { title: 'same' }, [row()], now)).toEqual({})
  expect((await dupCreate(s.host, 't5', 'gh-issue-create', { title: 'same' }, [row({ kind: 'gh-issue-create', exit: { kind: 'executed', ts: now - 1000, result: 'created issue https://github.com/acme/x/issues/5' } })], now)).refuse).toContain('already created issue (same title) https://github.com/acme/x/issues/5')
})

test('a send that did not go out is told ONCE per request, however many times it is tried; a typed "create another" from before the create does not lift the guard', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  s.canned.write = { exitCode: 22, stdout: '', stderr: 'curl: (22) The requested URL returned error: 503 Service Unavailable' }
  const made = await addActionRequest(s.host, 't5', { ...create('Flaky one'), why: 'x' })
  expect((await answerAction(s.host, made.request!.id, 'approve', 'pane')).ok).toBe(true)
  expect((await approveAction(s.host, made.request!.id, s.tell)).ok).toBe(false)
  expect((await approveAction(s.host, made.request!.id, s.tell)).ok).toBe(false)
  expect(s.told.filter(t => t.includes('NOT sent yet'))).toHaveLength(1)
  // a "create another" typed BEFORE the create it would lift does not count
  const now = await s.host.clock.now()
  await s.say('create another one')
  const row = { id: 'a1-1', thread: 't5', kind: 'ado-workitem-create', params: { title: 'Same' }, exit: { kind: 'executed', ts: now + 1000, result: 'created WI 7 https://x/7' } }
  expect((await dupCreate(s.host, 't5', 'ado-workitem-create', { title: 'same' }, [row], now + 2000)).refuse).toContain('already created WI 7')
  // meant for another thread: does not lift it either
  s.h.clock.t = now + 5000
  await s.say('create another one for t6 please')
  expect((await dupCreate(s.host, 't5', 'ado-workitem-create', { title: 'same' }, [row], now + 6000)).refuse).toContain('already created WI 7')
})
