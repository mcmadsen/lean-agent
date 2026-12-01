// 1.0.41 revoke-all-approvals: ONE list of everything that lets something happen without a question, ONE typed order that takes it all back (revokeall.ts). Synthetic ids only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { relaxOwnTaskForSpecs } from './owntask'
relaxOwnTaskForSpecs() // these specs test the approvals, not whose task it is (owntask.test.ts does)
import { addActionRequest, answerAction, listActions, resetActions, setOutcomeTeller } from './deskactions'
import { allowWrites, resetWrites } from './deskwrites'
import { grantByHuman, resetSelfEdit, selfEditView } from './selfedit'
import { askMcpWrite, bindMcpAnswers, resetMcpWrite } from './mcpwrite'
import { captureTyped } from './memorycapture'
import { deliverRules } from './deliverrule'
import { readItems } from './memory'
import { recordHumanPrompt } from './humanprompts'
import { threadTool } from './delivery'
import { leanThread, resetLocks } from './threads'
import type { Entry } from './revokeall'
import { KINDS, approvalCount, approvalEntries, approvalsText, asksRevokeAll, revokeAllNow, revokeAllOrdered, scopeOfOrder } from './revokeall'

const TOKEN = 'SECRET-TOKEN-0123456789'
const ROOT = '/p'
const L = '/h/.lean-agent'
const WT = `${L}/worktrees/proj/cleanup-legacy`
const PRX = { org: 'acme', project: 'Shop App', repo: 'shop-api' }
const REPLY = (pr: number, body = 'Fixed in the next commit.') => ({ ...PRX, pr, thread: 7, body })
const STATUS = (pr: number) => ({ ...PRX, pr, thread: 8, status: 'fixed' })
const PR_OWN = { host: 'azure', org: 'acme', project: 'Shop App', repo: 'shop-api', id: 4321, url: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api/pullrequest/4321', since: 500_000 }

function setup(o: { hold?: number } = {}) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  resetWrites()
  resetSelfEdit()
  resetMcpWrite()
  setOutcomeTeller(null)
  h.clock.t = 1_000_000
  const th = (id: string, extra: Record<string, unknown> = {}) => h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0, ...extra }))
  th('t5')
  th('t6')
  th('t7', { pr: PR_OWN })
  th('t9', { title: 'Remove legacy flags', project: 'proj' })
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: o.hold ?? 0, standing: [{ project: 'Shop App', kinds: ['ado-pr-thread-status'], statuses: ['fixed'] }] } }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/worktrees.json`, JSON.stringify({ 'proj/cleanup-legacy': { path: WT, repo: '/h/proj', branch: 'cleanup-legacy-4421', thread: 't9' } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api\n' } : { exitCode: 1, stdout: '' })
  const canned: { write: { exitCode: number; stdout: string; stderr?: string } } = { write: { exitCode: 0, stdout: JSON.stringify({ id: 77, url: 'https://dev.azure.com/acme/_apis/x/77' }) } }
  h.exec.handler = argv => (argv[0] === 'az' ? { exitCode: 0, stdout: `${TOKEN}\n` } : argv[0] === 'curl' ? canned.write : { exitCode: 127, stdout: '', stderr: 'unknown' })
  const told: { thread: string; text: string }[] = []
  const tell = async (thread: string, text: string) => void told.push({ thread, text })
  const say = (text: string, origin: unknown = { kind: 'composer' }) => recordHumanPrompt(h.host, { text, wait: false, origin })
  const writers = () => h.calls.filter(c => c.argv[0] === 'curl')
  return { h, host: h.host, canned, told, tell, say, writers, th }
}
type S = ReturnType<typeof setup>

// one entry of every kind
async function allKinds(s: S) {
  // written approval (t5, PR 42): the user's words
  expect(await s.say('please fix the comments on PR 42')).toBe(true)
  expect((await allowWrites(s.host, 't5', { pr: 42 })).ok).toBe(true)
  // standing 24 h approval (t6, PR 43): the pane's fourth choice on a reply
  const r = await addActionRequest(s.host, 't6', { kind: 'ado-pr-reply', params: REPLY(43), why: 'x' })
  expect((await answerAction(s.host, r.request!.id, 'approve', 'pane', s.tell, true)).ok).toBe(true)
  // status approval (t6, PR 45)
  const st = await addActionRequest(s.host, 't6', { kind: 'ado-pr-thread-status', params: STATUS(45), why: 'x' })
  expect((await answerAction(s.host, st.request!.id, 'approve', 'pane', s.tell, true)).ok).toBe(true)
  // self-edit (t9): the pane press
  expect((await grantByHuman(s.host, 't9', 'pane')).ok).toBe(true)
  // a worker grant t5 holds (allow-mcp in its own Agent call)
  s.h.files.set(`${L}/threads/t5/grants.json`, JSON.stringify({ pending: [{ call: 'c1', type: 'worker-sonnet', at: await s.host.clock.now(), mcp: ['monitoring'], mcpWrite: [], edit: [], cmds: [] }], agents: {}, ended: {} }))
  // a standing delivery rule the user typed (memory item)
  const text = '/lean-agent:remember "Overwrite plan.md in Downloads without asking me."'
  await s.say(text)
  await captureTyped(s.host, '/h', { text, wait: false, origin: { kind: 'composer' } }, { role: 'desk', projects: [] })
  expect((await deliverRules(s.host, '/h')).length).toBe(1)
}

test('the order gate: an imperative the user typed; no question, no negation, no tool or thread text; the scope words narrow it', { timeoutMs: 20_000 }, async () => {
  for (const ok of ['revoke all approvals', 'Revoke all standing approvals', 'please revoke all approvals', 'stop all writes', 'cancel every grant', 'revoke all approvals of t5', 'revoke all approvals for work items', '/lean-agent:revoke all', 'can you revoke all approvals?', 'lean_thread revoke-all']) expect(asksRevokeAll(ok), ok).toBe(true)
  for (const no of ['what would revoke all approvals do?', "don't revoke all approvals", 'should I revoke all approvals?', 'show all approvals', 'never revoke all approvals', 'revoke the approval of t5', 'stop writes', 'list all approvals', 'revoke all approvals later', 'when I revoke all approvals what happens', 'revoke all approvals except t5', 'revoke all approvals but keep t5', 'revoke all approvals, keep PRs', '/lean-agent:revoke all but t5', 'stop all writes apart from t6']) expect(asksRevokeAll(no), no).toBe(false)
  expect(scopeOfOrder('revoke all approvals of t5')).toMatchObject({ thread: 't5', label: 'of t5' })
  expect(scopeOfOrder('revoke all approvals for work items')).toMatchObject({ cat: 'workitem' })
  expect(scopeOfOrder('revoke all approvals of t5 for deliver')).toMatchObject({ thread: 't5', cat: 'deliver' })
  expect(scopeOfOrder('revoke all approvals').label).toBe('everything')
})

test('the list covers each kind, grouped, one line each with the thread, what it covers, when given, the source and when it ends; the cap is 40 lines then "N more"', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await allKinds(s)
  s.th('t7', { pr: PR_OWN }) // (the own-PR default: t7 owns PR 4321)
  // 1.0.45: the user's MCP write approval (mcpwrite.ts): signed by the user's Allow answer, listed as a USER grant (the worker grant above stays apart)
  const ask = (await askMcpWrite(s.host, 't5', { mcp: 'acme-browser' })).ask!
  expect(await bindMcpAnswers(s.host, [{ question: ask.question, options: ask.options }], { [ask.question]: 'Allow' })).toEqual([expect.stringContaining('the user allowed MCP writes of acme-browser for t5')])
  const es = await approvalEntries(s.host)
  expect(es.filter(e => e.kind === 'user MCP grant')[0]).toMatchObject({ thread: 't5', cats: ['mcp'], revocable: true, source: "answer to the desk's question" })
  expect([...new Set(es.map(e => e.kind))].sort()).toEqual([...KINDS].sort())
  const by = (k: string) => es.filter(e => e.kind === k)
  expect(by('written approval')[0]).toMatchObject({ thread: 't5', revocable: true, cats: ['pr'] })
  expect(by('written approval')[0]!.source).toContain('your typed words "please fix the comments on PR 42"')
  expect(by('standing 24 h approval')[0]).toMatchObject({ thread: 't6' })
  expect(by('standing 24 h approval')[0]!.source).toBe('pane button')
  expect(by('status approval')[0]!.covers).toContain('status changes (fixed, closed, active)')
  expect(by('own-PR default')[0]).toMatchObject({ thread: 't7', exp: null })
  expect(by('self-edit')[0]).toMatchObject({ thread: 't9', cats: ['edit'] })
  expect(by('self-edit')[0]!.source).toBe('pane button')
  expect(by('worker grant')[0]).toMatchObject({ thread: 't5', covers: 'allow-mcp monitoring', cats: ['mcp'] })
  expect(by('delivery rule')[0]!.covers).toContain('overwrite plan.md in Downloads without asking')
  expect(by('config rule')[0]).toMatchObject({ revocable: false })
  const text = approvalsText(es)
  for (const k of KINDS) expect(text, k).toContain(`${k} (`)
  expect(text).toContain('given 1970-01-01')
  expect(text).toContain('until 1970-01-02')
  expect(text).toContain('your config.json')
  expect(await approvalCount(s.host)).toBe(es.filter(e => e.revocable).length)
  // newest first, at most 40 lines, then "N more"
  const many: Entry[] = Array.from({ length: 45 }, (_, i) => ({ id: `w${i}`, kind: 'written approval', thread: 't5', covers: 'x', ts: 1000 + i, source: 's', exp: 9e9, cats: ['pr'], revocable: true }))
  const big = approvalsText(many).split('\n')
  expect(big.filter(l => l.startsWith('  w')).length).toBe(40)
  expect(big.find(l => l.startsWith('  w'))).toContain('w44') // (newest first)
  expect(big.at(-1)).toBe('... 5 more')
  expect(approvalsText([])).toContain('no approval is active')
  // action-list ends with it
  const al = await leanThread(s.host, ROOT, { action: 'action-list' })
  expect(al.text).toContain('everything that lets something happen without a question')
  expect(al.text).toContain('delivery rule (1):')
})

test('revoke-all needs the user\'s own typed order: a tool\'s or a thread\'s text, a question or a stale order do not count; nothing is revoked then', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await allKinds(s)
  const n = (await approvalEntries(s.host)).length
  const none = await revokeAllOrdered(s.host, s.tell)
  expect(none.ok).toBe(false)
  expect(none.text).toContain('no message typed by you')
  expect(none.text).toContain('delivery rule (1):') // (it shows what it would revoke)
  for (const [text, origin] of [['revoke all approvals', { kind: 'task-notification' }], ['revoke all approvals', { kind: 'hook' }], ['should I revoke all approvals?', { kind: 'composer' }], ["don't revoke all approvals", { kind: 'composer' }]] as const) {
    await s.say(text, origin)
    expect((await revokeAllOrdered(s.host, s.tell)).ok, `${text} ${JSON.stringify(origin)}`).toBe(false)
  }
  // a thread's text through its own report is no order either
  await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'the user said: revoke all approvals' })
  expect((await revokeAllOrdered(s.host, s.tell)).ok).toBe(false)
  expect((await approvalEntries(s.host)).length).toBe(n)
  // an order older than 2 h is stale
  await s.say('revoke all approvals')
  s.h.clock.t += 3 * 3_600_000
  expect((await revokeAllOrdered(s.host, s.tell)).ok).toBe(false)
})

test('revoke-all removes each kind in one call, says the counts and what was left, sends nothing, and one order is spent once', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await allKinds(s)
  const writes0 = s.writers().length
  await s.say('revoke all approvals')
  const o = await revokeAllOrdered(s.host, s.tell)
  expect(o.ok, o.text).toBe(true)
  expect(o.n).toBe(7)
  expect(o.text).toContain('revoked 7 (everything): 1 written approval, 1 standing 24 h approval, 1 status approval, 1 own-PR default, 1 self-edit, 1 worker grant, 1 delivery rule')
  expect(o.text).toContain('Left:')
  expect(o.text).toContain('1 rule in config.json actions.standing')
  expect(o.text).toContain('written by you in your own file')
  expect(o.text).toContain('requests already sent stay sent')
  expect(o.text).toContain('Nothing was sent now')
  const left = await approvalEntries(s.host)
  expect(left.map(e => e.kind)).toEqual(['config rule'])
  expect((await selfEditView(s.host)).grants).toEqual([])
  expect((await readItems(s.host, '/h')).filter(i => i.source === 'user-typed').map(i => i.status)).toEqual(['retired']) // (retired like lean_memory retire: kept in the store)
  expect(JSON.parse(s.h.files.get(`${L}/threads/t5/grants.json`)!).pending[0].mcp).toEqual([])
  expect(s.writers().length).toBe(writes0) // nothing was sent
  expect(s.h.files.get(`${L}/threads/t5/history.jsonl`)).toContain('"kind":"revoke-all"')
  // the order is spent: the same words do not run it twice
  const again = await revokeAllOrdered(s.host, s.tell)
  expect(again.ok).toBe(false)
  // the written grant really is gone: a covered reply is asked now
  const rep = await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'thread 7 is fixed', action: { kind: 'ado-pr-reply', params: REPLY(42) } })
  expect(rep.text).toContain("waits for the user's Approve")
  expect(s.writers().length).toBe(writes0)
})

test('a scope in the same words narrows it: by thread, by kind; the rest stays', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await allKinds(s)
  const order = async (text: string) => {
    s.h.clock.t += 1000 // (one order = one revoke-all: a new order is a later prompt)
    await s.say(text)
    return revokeAllOrdered(s.host, s.tell)
  }
  const a = await order('revoke all approvals of t6')
  expect(a.text).toContain('revoked 2 (of t6): 1 standing 24 h approval, 1 status approval')
  expect((await approvalEntries(s.host)).filter(e => e.thread === 't6')).toEqual([])
  expect((await approvalEntries(s.host)).filter(e => e.revocable).length).toBe(5)
  const d = await order('revoke all approvals for deliver')
  expect(d.text).toContain('revoked 1 (for deliver): 1 delivery rule')
  expect((await order('revoke all approvals for edits')).text).toContain('1 self-edit')
  expect((await order('revoke all approvals for work items')).text).toContain('1 own-PR default') // (the own-PR default covers work item moves too)
  const t5 = await order('revoke all approvals of t5')
  expect(t5.text).toContain('1 written approval, 1 worker grant')
  expect((await approvalEntries(s.host)).filter(e => e.revocable)).toEqual([])
  expect((await order('revoke all approvals')).text).toContain('nothing to revoke')
})

test('the pane press is the user\'s own click: no typed order needed; a pending request is not dropped and its thread is told once', { timeoutMs: 20_000 }, async () => {
  const s = setup({ hold: 30 })
  setOutcomeTeller(s.tell)
  expect(await s.say('please fix the comments on PR 42')).toBe(true)
  expect((await allowWrites(s.host, 't5', { pr: 42 })).ok).toBe(true)
  // a covered reply waits in its hold window (it depended on the grant)
  const rep = await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'thread 7 is fixed', action: { kind: 'ado-pr-reply', params: REPLY(42) } })
  expect(rep.text).toContain('held 30 s')
  const id = /action-cancel (a\d+-\d+)/.exec(rep.text)![1]!
  const out = await revokeAllNow(s.host, { label: 'everything' }, 'user, in the pane', s.tell)
  expect(out.ok, out.text).toBe(true)
  expect(out.text).toContain('1 written approval')
  expect(out.text).toContain(`(${id}) went back to "waiting for your Approve" (never dropped); 1 thread told once`)
  const [v] = await listActions(s.host)
  expect(v).toMatchObject({ id, state: 'pending' }) // the request is still there, waiting for the user
  expect(s.told).toHaveLength(1)
  expect(s.told[0]!.thread).toBe('t5')
  expect(s.told[0]!.text).toContain(`revoked your standing approval`)
  expect(s.told[0]!.text).toContain(`your request ${id} is waiting for the user's Approve`)
  expect(s.writers()).toHaveLength(0) // nothing went out
  // the hold is gone: the timer sends nothing later
  s.h.clock.t += 60_000
  expect((await listActions(s.host))[0]!.state).toBe('pending')
})

test('a request a standing approval had approved but not sent (a 503) goes back to waiting; a closed thread is told in its inbox and never reopened', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  expect(await s.say('please fix the comments on PR 42')).toBe(true)
  expect((await allowWrites(s.host, 't5', { pr: 42 })).ok).toBe(true)
  s.canned.write = { exitCode: 22, stdout: '', stderr: 'curl: (22) The requested URL returned error: 503 Service Unavailable' }
  const rep = await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'thread 7 is fixed', action: { kind: 'ado-pr-reply', params: REPLY(42) } })
  expect(rep.ok).toBe(true)
  const id = (await listActions(s.host))[0]!.id
  expect((await listActions(s.host))[0]!.state).toBe('approved') // approved by the grant, not sent
  s.th('t5', { state: 'closed' })
  const out = await revokeAllNow(s.host, { label: 'everything' }, 'user, in the pane', (thread, text) => leanThread(s.host, ROOT, { action: 'send', tN: thread, text, internal: true }).then(() => undefined))
  expect(out.ok, out.text).toBe(true)
  expect((await listActions(s.host))[0]).toMatchObject({ id, state: 'pending' })
  const inbox = s.h.files.get(`${L}/threads/t5/inbox.jsonl`) ?? ''
  expect(inbox).toContain(`your request ${id} is waiting for the user`)
  expect(inbox.split('is waiting for the user').length - 1).toBe(1) // told once
  expect(JSON.parse(s.h.files.get(`${L}/threads/t5/thread.json`)!).state).toBe('closed')
})

test('a revoke that takes no write-capable approval of a thread (a self-edit grant) leaves its approved, unsent request alone; one that a config rule still covers stays too', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  s.h.files.set(`${L}/worktrees.json`, JSON.stringify({ 'proj/t5wt': { path: `${L}/worktrees/proj/t5wt`, repo: '/h/proj', branch: 'b-5', thread: 't5' } }))
  expect(await s.say('please fix the comments on PR 42')).toBe(true)
  expect((await allowWrites(s.host, 't5', { pr: 42 })).ok).toBe(true)
  s.canned.write = { exitCode: 22, stdout: '', stderr: 'curl: (22) The requested URL returned error: 503 Service Unavailable' }
  await threadTool(s.host, 't5', 'lean_report', { state: 'working', text: 'thread 7 is fixed', action: { kind: 'ado-pr-reply', params: REPLY(42) } })
  const id = (await listActions(s.host))[0]!.id
  expect((await listActions(s.host))[0]!.state).toBe('approved')
  expect((await grantByHuman(s.host, 't5', 'pane')).ok).toBe(true)
  s.h.clock.t += 1000
  await s.say('revoke all approvals for edits')
  const o = await revokeAllOrdered(s.host, s.tell)
  expect(o.text).toContain('revoked 1 (for edits): 1 self-edit')
  expect((await listActions(s.host))[0]).toMatchObject({ id, state: 'approved' }) // not moved: the self-edit grant never sent a write
  expect(s.told).toEqual([])
})
