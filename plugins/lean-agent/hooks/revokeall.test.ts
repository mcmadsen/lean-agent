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
import { KINDS, approvalCount, approvalEntries, approvalsText, asksRevokeAll, countOf, revokeAllNow, revokeAllOrdered, scopeOfOrder } from './revokeall'
import { ownItemLine, ownLine, REVIEW_HOW } from './ownpr'
import { ownRevoked, revokeByWords } from './deskwrites'
import { readNoticeRows } from './notices'
import { loadView, resetApprovalsLog, resetViewCache } from './view'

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
  // 1.0.51: the line does not promise what the default does not do: the work item a thread was only started for (the link + Reviewing request after its PR opened) still asks once (workitemflow.test.ts)
  expect(by('own-PR default')[0]!.covers).toContain('only for a work item the thread created or its brief and branch name together')
  expect(by('own-PR default')[0]!.covers).toContain('only started for asks once')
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

// ---- 1.0.47: the pane's own-PR / own-work-item / review LINES (notices ownpr:tN:...) are entries of the list ------------------------------------------------------------
// The pane lists a line per thread ("t13 owns PR 4301 (it opened the PR): ...", "t17 reviews PR 4302 (created by Alex Doe): ...", "t22 owns work item 9001 (it created the work item): ..."). Each lives in a
// notice file and outlives what it says. Until 1.0.46 only the live thread with an ACTIVE own-PR default was counted: the others (a closed thread, a default taken back by "stop writes" or by a
// Revoke, an older PR of the thread, every work item line) were rows without an approval behind them, so the count behind "Revoke all approvals (N)" was 0 and the button was not drawn.
const PRN = (i: number) => 4300 + i
const NOTICE = (key: string) => `${L}/notices/${key}.txt`
type Canned = { keys: string[] }
// 30 lines: 10 live threads with an active default (4 opened their PR, 3 you passed, 3 review of someone else's PR), t21 with its PR and a work item line, 2 more work item lines (t22, t23: no PR),
// 8 threads that were CLOSED, 4 live ones whose default was taken back ("stop writes"), 4 older PR lines of t11
async function screenshotDesk(s: S): Promise<Canned> {
  const keys: string[] = []
  const put = (key: string, text: string) => {
    s.h.files.set(NOTICE(key), text + '\n')
    keys.push(key)
  }
  const pr = (id: number, how: string) => ({ ...PR_OWN, id, number: id, url: `https://dev.azure.com/acme/Shop%20App/_git/shop-api/pullrequest/${id}`, since: 500_000, how })
  for (let i = 11; i <= 20; i++) {
    const t = `t${i}`
    const how = i <= 14 ? 'it opened the PR' : i <= 17 ? 'you passed pr' : REVIEW_HOW
    s.th(t, { pr: pr(PRN(i), how) })
    put(`ownpr_${t}_${PRN(i)}`, ownLine(t, { id: PRN(i), how }, how === REVIEW_HOW ? 'Alex Doe' : null))
  }
  for (let i = 21; i <= 23; i++) {
    s.th(`t${i}`, i === 21 ? { pr: pr(PRN(i), 'it opened the PR'), workItems: [9000 + i] } : { workItems: [9000 + i] }) // (a work item line, with a PR of the thread or without)
    if (i === 21) put(`ownpr_t${i}_${PRN(i)}`, ownLine(`t${i}`, { id: PRN(i), how: 'it opened the PR' }))
    put(`ownpr_t${i}_wi${9000 + i}`, ownItemLine(`t${i}`, 9000 + i, 'it created the work item'))
  }
  for (let i = 24; i <= 31; i++) {
    s.th(`t${i}`, { state: 'closed', pr: pr(PRN(i), 'it opened the PR') })
    put(`ownpr_t${i}_${PRN(i)}`, ownLine(`t${i}`, { id: PRN(i), how: 'it opened the PR' }))
  }
  for (let i = 32; i <= 35; i++) {
    s.th(`t${i}`, { pr: pr(PRN(i), 'you passed pr') })
    put(`ownpr_t${i}_${PRN(i)}`, ownLine(`t${i}`, { id: PRN(i), how: 'you passed pr' }))
  }
  await s.host.store.set('action.ownpr.revoked', { t32: 600_000, t33: 600_000, t34: 600_000, t35: 600_000 }) // (taken back with "stop writes" or a Revoke: the line stayed)
  for (const id of [4001, 4002, 4003, 4004]) put(`ownpr_t11_${id}`, ownLine('t11', { id, how: 'it opened the PR' })) // (older PRs of t11: its default is for PRN(11))
  return { keys }
}

test('the desk of the screenshot: every own-PR, own-work-item and review LINE is counted, so "Revoke all approvals (N)" has its N (never 0 while the pane shows the lines)', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const base = (await approvalEntries(s.host)).filter(e => e.revocable).length // (t7's own-PR default of the setup, no line)
  const c = await screenshotDesk(s)
  expect(c.keys).toHaveLength(30)
  const es = await approvalEntries(s.host)
  const lines = es.filter(e => e.kind === 'own-PR default' && e.thread !== 't7')
  expect(lines).toHaveLength(30)
  expect(countOf(es).n).toBe(base + 30)
  expect(await approvalCount(s.host)).toBe(base + 30)
  expect(countOf(es).byThread.t11).toBe(5) // (its active default + 4 older PR lines)
  expect(countOf(es).byThread.t21).toBe(2) // (its default + its work item line)
  // what 1.0.46 counted: the live thread with an active default only (its own entry, `own:tN`); the rest were rows without an entry
  const old = lines.filter(e => e.id.startsWith('own:'))
  expect(old.map(e => e.thread).sort()).toEqual(['t11', 't12', 't13', 't14', 't15', 't16', 't17', 't18', 't19', 't20', 't21'])
  expect(lines.length - old.length).toBe(19) // (the 19 lines that had no entry: 3 work items, 8 closed threads, 4 taken back, 4 older PRs of t11)
  expect(lines.find(e => e.id === 'row:ownpr_t22_wi9022')).toMatchObject({ cats: ['workitem'], revocable: true, row: 'ownpr_t22_wi9022' })
  expect(lines.find(e => e.id === 'row:ownpr_t24_4324')!.covers).toContain('no active default behind it now')
  expect(lines.find(e => e.id === 'row:ownpr_t11_4001')!.covers).toContain('an older PR of the thread')
  // a desk with ONLY stale lines (every thread closed): the 1.0.46 count was 0, and the button was not drawn
  const s2 = setup()
  for (let i = 40; i < 43; i++) {
    s2.th(`t${i}`, { state: 'closed', pr: { ...PR_OWN, id: PRN(i), since: 500_000, how: 'it opened the PR' } })
    s2.h.files.set(NOTICE(`ownpr_t${i}_${PRN(i)}`), ownLine(`t${i}`, { id: PRN(i), how: 'it opened the PR' }) + '\n')
  }
  const stale = (await approvalEntries(s2.host)).filter(e => e.kind === 'own-PR default' && e.thread !== 't7')
  expect(stale.filter(e => e.id.startsWith('own:'))).toEqual([]) // (1.0.46: nothing)
  expect(stale).toHaveLength(3) // (1.0.47: one entry per line)
  expect(approvalsText(stale)).toContain('given: when the line was written')
  // the view hands the notices it read: the same entries
  const given = await readNoticeRows(s.host)
  expect((await approvalEntries(s.host, { notices: given })).map(e => e.id).sort()).toEqual(es.map(e => e.id).sort())
})

test('"Revoke all approvals" takes back what every line promises: the press, the typed order and "stop writes" each remove the lines; the thread is marked revoked and a PR it takes later is a new default', { timeoutMs: 20_000 }, async () => {
  // the pane's press (the user's own click)
  const s = setup()
  const c = await screenshotDesk(s)
  const n0 = (await approvalEntries(s.host)).filter(e => e.revocable).length
  const out = await revokeAllNow(s.host, { label: 'everything' }, 'user, in the pane', s.tell)
  expect(out.ok, out.text).toBe(true)
  expect(out.n).toBe(n0)
  expect(out.line).toContain(`revoked ${n0} of ${n0} approvals (everything): ${n0} own-PR defaults`)
  expect(out.line).toContain('0 threads told')
  expect(out.line).toContain('Nothing was sent now')
  expect((await readNoticeRows(s.host)).filter(r => r.key.startsWith('ownpr_'))).toEqual([]) // (every line of the pane is gone)
  expect(c.keys.every(k => !s.h.files.has(NOTICE(k)))).toBe(true)
  const rev = await ownRevoked(s.host)
  for (const t of ['t11', 't21', 't22', 't24', 't32']) expect(rev[t], t).toBeGreaterThan(0)
  expect((await approvalEntries(s.host)).filter(e => e.revocable)).toEqual([])
  expect(s.writers()).toHaveLength(0)
  // the typed order is the same list ("revoke all approvals", and lean_thread revoke-all on it)
  const s2 = setup()
  await screenshotDesk(s2)
  const m0 = (await approvalEntries(s2.host)).filter(e => e.revocable).length
  await s2.say('revoke all approvals')
  const o2 = await revokeAllOrdered(s2.host, s2.tell)
  expect(o2.ok, o2.text).toBe(true)
  expect(o2.n).toBe(m0)
  expect(o2.text).toContain(`revoked ${m0} (everything)`)
  expect((await readNoticeRows(s2.host)).filter(r => r.key.startsWith('ownpr_'))).toEqual([])
  const al = await leanThread(s2.host, ROOT, { action: 'action-list' })
  expect(al.text).not.toContain('own-PR default (')
  // "stop writes" (typed): the lines of the default it took back go too (it said so: "revoke: Revoke button or 'stop writes'")
  const s3 = setup()
  await screenshotDesk(s3)
  expect(await revokeByWords(s3.host, 'stop writes')).toBeGreaterThan(0)
  expect((await readNoticeRows(s3.host)).filter(r => r.key.startsWith('ownpr_'))).toEqual([])
  expect((await ownRevoked(s3.host))['*']).toBeGreaterThan(0)
  // a scope narrows it: one thread's lines (its default and its work item line)
  const s4 = setup()
  await screenshotDesk(s4)
  const t21 = await revokeAllNow(s4.host, { thread: 't21', label: 'of t21' }, 'user, in the pane', s4.tell)
  expect(t21.n).toBe(2)
  const left = (await readNoticeRows(s4.host)).filter(r => r.key.startsWith('ownpr_')).map(r => r.key)
  expect(left).toHaveLength(28) // (30 lines, the two of t21 are gone)
  expect(left.some(k => k.startsWith('ownpr_t21_'))).toBe(false)
  expect(left.some(k => k.startsWith('ownpr_t22_'))).toBe(true)
})

test('the view fills the count from the lines it read; when the count step fails, the error (name and message) goes ONCE to the mod log and the view says so (the pane then counts the rows it shows)', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  resetApprovalsLog()
  resetViewCache()
  await screenshotDesk(s)
  const v = await loadView(s.host)
  expect(v.errors.filter(e => e.startsWith('approvals count'))).toEqual([])
  expect(v.approvals?.n).toBe(31) // (30 lines and t7's own-PR default)
  expect(v.notices.filter(n => n.info)).toHaveLength(30)
  // the step fails (the store throws): the error is logged once, however often the view is built; v.approvals stays unset
  const bad = { ...s.host, store: { ...s.host.store, get: (k: string) => { if (k === 'action.writes.grants') throw new TypeError('the store is gone'); return s.host.store.get(k) } } } as typeof s.host
  const v1 = await loadView(bad)
  expect(v1.approvals).toBeUndefined()
  expect(v1.errors.some(e => e === 'approvals count: the store is gone')).toBe(true)
  expect(v1.notices.filter(n => n.info)).toHaveLength(30) // (the lines still come from the notices: the pane has its rows)
  await loadView(bad)
  const log = (s.h.files.get(`${L}/logs/mod-errors.jsonl`) ?? '').split('\n').filter(l => l.includes('approvals count'))
  expect(log).toHaveLength(1)
  expect(JSON.parse(log[0]!)).toMatchObject({ kind: 'error', what: 'view approvals count', message: 'TypeError: the store is gone' })
  // it works again: the next failure (a new one) is logged again
  expect((await loadView(s.host)).approvals?.n).toBe(31)
})
