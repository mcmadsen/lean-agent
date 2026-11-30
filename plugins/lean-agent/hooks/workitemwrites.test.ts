// Work item writes (1.0.38): more fields, one write for assignee + state, the thread's own created items, one batch across work items, "me", the pending cap and what counts against which
// limit. Canned az / curl answers (no real Azure DevOps was reached); synthetic names (acme, WI 4210, t5).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addActionRequest, actionListText, answerAction, approveAction, checkAction, listActions, questionOf, resetActions } from './deskactions'
import { resetOwnTask } from './owntask'
import { createdRows, setBudgetReader } from './wilimits'
import { NAMED_FIELDS, SAFE_FIELDS, htmlOf, pathOf } from './wifields'
import { resetLocks } from './threads'

const TOKEN = 'SECRET-TOKEN-0123456789'
const L = '/h/.lean-agent'
const ME = { id: 'aaaa-1111', providerDisplayName: 'Joe Example', properties: { Account: { $value: 'joe@example.test' } } }
const ANN = { id: 'bbbb-2222', displayName: 'Ann Example', uniqueName: 'ann@example.test' }
const P = { org: 'acme', project: 'Shop App' }
const IDENTITIES = [
  { id: 'aaaa-1111', providerDisplayName: 'Joe Example', properties: { Account: { $value: 'joe@example.test' }, Mail: { $value: 'joe@example.test' } } },
  { id: 'bbbb-2222', providerDisplayName: 'Ann Example', properties: { Account: { $value: 'ann@example.test' }, Mail: { $value: 'ann@example.test' } } },
]

type Hit = { method: string; url: string; body: unknown }
function world(cfg?: object, o: { assignees?: Record<number, unknown>; identityFails?: boolean } = {}) {
  resetLocks()
  resetActions()
  resetOwnTask()
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  if (cfg) h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  const assignees: Record<number, unknown> = { ...(o.assignees ?? {}) }
  const hits: Hit[] = []
  const reads: string[] = []
  let next = 5001
  h.exec.handler = (argv, c) => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] !== 'curl') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    const url = argv.at(-1)!
    const method = argv[argv.indexOf('-X') + 1]!
    const j = (v: unknown) => ({ exitCode: 0, stdout: JSON.stringify(v) })
    if (url.includes('/_apis/connectionData')) {
      reads.push('me')
      return j({ authenticatedUser: ME })
    }
    if (url.includes('/wit/wiql')) return j({ workItems: [] }) // (the create check's read of the user's active items)
    if (url.includes('vssps.dev.azure.com') && url.includes('/_apis/identities')) {
      reads.push('identities')
      if (o.identityFails) return { exitCode: 22, stdout: '', stderr: 'HTTP 500' }
      const want = decodeURIComponent(/filterValue=([^&]*)/.exec(url)![1]!).toLowerCase()
      return j({ count: 0, value: IDENTITIES.filter(i => [i.properties.Account.$value, i.providerDisplayName.toLowerCase()].includes(want)) })
    }
    if (method === 'GET' && /\/wit\/workitems\/\d+\?fields=System\.AssignedTo/.test(url)) {
      reads.push('wi')
      const id = Number(/workitems\/(\d+)/.exec(url)![1])
      return j({ id, fields: assignees[id] === undefined ? {} : { 'System.AssignedTo': assignees[id] } })
    }
    const data = /data-binary = "(.*)"/.exec(c.stdin ?? '')?.[1]
    const body = data === undefined ? null : JSON.parse(JSON.parse(`"${data}"`))
    hits.push({ method, url, body })
    if (method === 'POST' && url.includes('/wit/workitems/$')) return j({ id: next++, url: 'https://dev.azure.com/acme/_apis/wit/workItems/x' })
    return j({ id: 1, url: 'https://dev.azure.com/acme/_apis/x/1' })
  }
  const told: string[] = []
  const tell = async (_t: string, text: string) => void told.push(text)
  const ask = (a: Record<string, unknown>) => addActionRequest(h.host, 't5', { ...a, why: 'the user asked for it' })
  return { h, hits, reads, assignees, told, tell, ask }
}
type W = ReturnType<typeof world>
const upd = (id: number, fields: Record<string, unknown>) => ({ kind: 'ado-workitem-update', params: { ...P, id, fields } })
const cmt = (id: number, body = 'Looks fine.') => ({ kind: 'ado-workitem-comment', params: { ...P, id, body } })
const task = (title: string, more: Record<string, unknown> = {}) => ({ kind: 'ado-workitem-create', params: { ...P, type: 'Task', title, ...more } })
const go = async (w: W, id: string) => {
  expect((await answerAction(w.h.host, id, 'approve', 'pane')).ok).toBe(true)
  return approveAction(w.h.host, id, w.tell)
}
const ok = async (w: W, a: Record<string, unknown>) => {
  const r = await w.ask(a)
  expect(r.ok, r.text).toBe(true)
  return r.request!
}
const body = (w: W, i: number) => w.hits[i]!.body as { op: string; path: string; value: unknown }[]

test('update takes every field of the table in ONE patch: HTML for text, the project first in a path, "me" resolved, severity and a story point field', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const r = await ok(w, upd(4210, { title: 'A better title', description: 'Line one\n\nPara <b> & two\nsecond line', acceptanceCriteria: 'Given x\nThen y', area: 'Shop App\\Web', iteration: '/Shop App/Sprint 3/', assignedTo: 'me', state: 'Active', tags: 'a; b', priority: 2, severity: 'high', 'Microsoft.VSTS.Scheduling.StoryPoints': 5 }))
  // the card shows every field, the HTML as it is sent
  expect(r.text).toContain('iteration: Shop App\\Sprint 3')
  expect(r.text).toContain('assignedTo: joe@example.test')
  expect(r.text).toContain('acceptanceCriteria (HTML): <div>Given x<br>Then y</div>')
  expect(r.text).toContain('severity: 2 - High')
  const done = await go(w, r.id)
  expect(done.ok, done.text).toBe(true)
  expect(w.hits).toHaveLength(1)
  expect(w.hits[0]!.method).toBe('PATCH')
  expect(body(w, 0)).toEqual([
    { op: 'add', path: '/fields/System.Title', value: 'A better title' },
    { op: 'add', path: '/fields/System.Description', value: '<div>Line one</div><div>Para &lt;b&gt; &amp; two<br>second line</div>' },
    { op: 'add', path: '/fields/Microsoft.VSTS.Common.AcceptanceCriteria', value: '<div>Given x<br>Then y</div>' },
    { op: 'add', path: '/fields/System.AreaPath', value: 'Shop App\\Web' },
    { op: 'add', path: '/fields/System.IterationPath', value: 'Shop App\\Sprint 3' },
    { op: 'add', path: '/fields/System.AssignedTo', value: 'joe@example.test' },
    { op: 'add', path: '/fields/System.State', value: 'Active' },
    { op: 'add', path: '/fields/System.Tags', value: 'a; b' },
    { op: 'add', path: '/fields/Microsoft.VSTS.Common.Priority', value: 2 },
    { op: 'add', path: '/fields/Microsoft.VSTS.Common.Severity', value: '2 - High' },
    { op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.StoryPoints', value: 5 },
  ])
  // the named fields may be given flat as well; they are kept in `fields`
  const flat = checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, state: 'Closed', iteration: 'Shop App\\Sprint 4' } })
  expect(flat.ok && flat.params.fields).toEqual({ iteration: 'Shop App\\Sprint 4', state: 'Closed' })
})

test('a create has the same fields: the acceptance criteria are their OWN field, never folded into the description', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const r = await ok(w, task('Add the filter', { description: 'The shop needs a filter.', acceptanceCriteria: '- it filters\n- it is fast', iteration: 'Shop App\\Sprint 3', area: 'Shop App', priority: 1, assignedTo: 'me', parent: 4200, fields: { 'Microsoft.VSTS.Scheduling.OriginalEstimate': 3 } }))
  await go(w, r.id)
  const ops = body(w, 0)
  expect(ops.find(o => o.path === '/fields/Microsoft.VSTS.Common.AcceptanceCriteria')?.value).toBe('<div>- it filters<br>- it is fast</div>')
  expect(ops.find(o => o.path === '/fields/System.Description')?.value).toBe('<div>The shop needs a filter.</div>')
  expect(ops.find(o => o.path === '/fields/System.IterationPath')?.value).toBe('Shop App\\Sprint 3')
  expect(ops.find(o => o.path === '/fields/System.AssignedTo')?.value).toBe('joe@example.test')
  expect(ops.find(o => o.path === '/fields/Microsoft.VSTS.Scheduling.OriginalEstimate')?.value).toBe(3)
  expect(ops.some(o => o.path === '/relations/-')).toBe(true)
})

test('what is not allowed is refused with the list: an unknown field, a path of another project, an Iteration node, a script, a bad number', () => {
  const upd1 = (fields: Record<string, unknown>) => checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields } })
  const bad = (fields: Record<string, unknown>): string => {
    const c = upd1(fields)
    return c.ok ? 'ACCEPTED' : c.text
  }
  const unknown = bad({ 'System.History': 'x' })
  expect(unknown).toContain('field "System.History" is not allowed. Allowed:')
  for (const f of [...NAMED_FIELDS.map(x => x.name), ...SAFE_FIELDS.map(x => x.ref)]) expect(unknown).toContain(f)
  expect(bad({ 'Custom.Secret': 'x' })).toContain('is not allowed')
  expect(bad({ iteration: 'Other\\Sprint 3' })).toContain('must start with the project name "Shop App"')
  expect(bad({ iteration: 'Shop App\\Iteration\\Sprint 3' })).toContain('must not contain the "Iteration" node')
  expect(bad({ area: 'Shop App\\\\Web' })).toContain('no empty part')
  expect(bad({ area: 'Shop App\\We*b' })).toContain('character Azure DevOps does not allow')
  expect(bad({ description: '<div>hi</div><script>alert(1)</script>' })).toContain('script')
  expect(bad({ description: '<img src=x onerror=alert(1)>' })).toContain('event handler')
  expect(bad({ priority: 9 })).toContain('priority must be a whole number from 1 to 4')
  expect(bad({ severity: 'huge' })).toContain('severity must be 1 to 4')
  expect(bad({})).toContain('at least one field')
  expect(bad({ state: 'Active', 'System.State': 'Closed' })).toContain('given twice')
  expect(upd1({ state: 'Active' }).ok).toBe(true)
  // the pure helpers
  expect(pathOf('\\Shop App\\Sprint 3\\', 'Shop App', 'iteration')).toEqual({ path: 'Shop App\\Sprint 3' })
  expect(pathOf('shop app/Sprint 3', 'Shop App', 'iteration')).toEqual({ path: 'Shop App\\Sprint 3' })
  expect(htmlOf('<p>already</p>')).toEqual({ html: '<p>already</p>', converted: false })
  expect(htmlOf('a < b & c')).toEqual({ html: '<div>a &lt; b &amp; c</div>', converted: true })
})

test('the Azure DevOps text rules run on description and acceptance criteria too (a "#123" is a work item link there)', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const r = await ok(w, upd(4210, { description: 'See #123 for the background.' }))
  expect(r.notes?.join(' ')).toContain('#123')
  const c = await ok(w, task('T', { acceptanceCriteria: 'Fixes #456' }))
  expect(c.notes?.join(' ')).toContain('#456')
})

test('the failing sequence of the field report: create, assign, state: the thread\'s own created item is allowed; another unassigned one and one assigned to Ann are refused', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const created = await ok(w, task('The task'))
  expect((await go(w, created.id)).ok).toBe(true)
  expect(await createdRows(w.h.host)).toMatchObject([{ id: 5001, org: 'acme', project: 'Shop App', thread: 't5' }])
  // assign it (one request), then move its state (another): both are asked, neither is refused although the item is unassigned
  const assign = await ok(w, upd(5001, { assignedTo: 'me' }))
  expect((await go(w, assign.id)).ok).toBe(true)
  const state = await w.ask(upd(5001, { state: 'Active' }))
  expect(state.ok, state.text).toBe(true)
  // an item the thread did not create stays refused, with the reason and what is allowed
  const other = await w.ask(upd(4999, { state: 'Active' }))
  expect(other).toMatchObject({ ok: false, text: 'WI 4999 is unassigned: not moving it; items this thread created are allowed' })
  // someone else's item stays refused, a created one too
  w.assignees[4998] = ANN
  w.assignees[5001] = ANN
  expect((await w.ask(upd(4998, { state: 'Active' }))).text).toBe('WI 4998 is assigned to Ann Example, not you: not moving it; items this thread created are allowed')
  expect((await w.ask(upd(5001, { state: 'Closed' }))).ok).toBe(false)
  // a comment is no move
  expect((await w.ask(cmt(4999))).ok).toBe(true)
})

test('assignee and state in ONE write: the item counts as the user\'s because that very write assigns it; the same for the state of an item assigned to someone else', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const r = await ok(w, upd(4210, { assignedTo: 'me', state: 'Active' }))
  const done = await go(w, r.id)
  expect(done.ok, done.text).toBe(true)
  expect(body(w, 0)).toEqual([{ op: 'add', path: '/fields/System.AssignedTo', value: 'joe@example.test' }, { op: 'add', path: '/fields/System.State', value: 'Active' }])
  // assigning Ann's item to the user and moving it in one go is no way around the rule
  w.assignees[4211] = ANN
  expect((await w.ask(upd(4211, { assignedTo: 'me', state: 'Active' }))).text).toContain('WI 4211 is assigned to Ann Example, not you: not moving it')
  // assigning an item to Ann and moving it in the same write is refused too
  expect((await w.ask(upd(4212, { assignedTo: 'ann@example.test', state: 'Active' }))).text).toBe('WI 4212 is assigned to ann@example.test (by this request), not you: not moving it')
})

test('ONE approval for a batch across work items: items apply in order, a later item sees the assignment of an earlier one, the question has one line per item grouped by work item', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const items = [upd(4210, { assignedTo: 'me' }), upd(4210, { state: 'Active' }), upd(4211, { iteration: 'Shop App\\Sprint 3', area: 'Shop App\\Web' }), cmt(4212, 'Done in WI 4210.'), task('New child', { parent: 4200, iteration: 'Shop App\\Sprint 3' })]
  const r = await ok(w, { kind: 'batch', items })
  expect(r.items).toHaveLength(5)
  expect(r.target).not.toBe('')
  const q = questionOf(r).question
  expect(q).toContain('WI 4210 (2)')
  expect(q).toContain('1. update: assignedTo joe@example.test')
  expect(q).toContain('2. update: state Active')
  expect(q).toContain('3. update: area Shop App\\Web, iteration Shop App\\Sprint 3')
  expect(q).toContain('4. comment: "Done in WI 4210."')
  expect(q).toContain('5. create: "New child" -> iteration Shop App\\Sprint 3, parent work item 4200')
  expect(await listActions(w.h.host)).toHaveLength(1) // ONE request, ONE question
  const done = await go(w, r.id)
  expect(done.ok, done.text).toBe(true)
  expect(w.hits.map(x => `${x.method} ${x.url.split('/_apis/')[1]!.split('?')[0]}`)).toEqual(['PATCH wit/workitems/4210', 'PATCH wit/workitems/4210', 'PATCH wit/workitems/4211', 'POST wit/workItems/4212/comments', 'POST wit/workitems/$Task'])
  expect(await createdRows(w.h.host)).toMatchObject([{ id: 5001 }])
  // the other order is refused: the state comes before the assignment
  const w2 = world()
  const bad = await w2.ask({ kind: 'batch', items: [upd(4210, { state: 'Active' }), upd(4210, { assignedTo: 'me' })] })
  expect(bad).toMatchObject({ ok: false, text: 'WI 4210 is unassigned: not moving it; items this thread created are allowed' })
})

test('a batch is ONE org and project and work item writes only; the size is config actions.batchWorkItems (default 30, at most 60)', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const many = (n: number) => Array.from({ length: n }, (_, i) => cmt(1000 + i))
  expect((await w.ask({ kind: 'batch', items: many(30) })).ok).toBe(true)
  const over = await w.ask({ kind: 'batch', items: many(31) })
  expect(over.ok).toBe(false)
  expect(over.text).toContain('at most 30 work item writes')
  const small = world({ actions: { batchWorkItems: 2 } })
  expect((await small.ask({ kind: 'batch', items: many(3) })).text).toContain('at most 2 work item writes')
  const big = world({ actions: { batchWorkItems: 60 } })
  expect((await big.ask({ kind: 'batch', items: many(60) })).ok).toBe(true)
  const w2 = world()
  const other = await w2.ask({ kind: 'batch', items: [cmt(1), { kind: 'ado-workitem-comment', params: { org: 'acme', project: 'Other', id: 2, body: 'x' } }] })
  expect(other.text).toContain('another organisation or project')
  const org = await w2.ask({ kind: 'batch', items: [cmt(1), { kind: 'ado-workitem-comment', params: { org: 'zeta', project: 'Shop App', id: 2, body: 'x' } }] })
  expect(org.text).toContain('another organisation or project')
  // never a PR and a work item write in one batch
  const mixed = await w2.ask({ kind: 'batch', items: [cmt(1), { kind: 'ado-pr-comment', params: { ...P, repo: 'shop-api', pr: 9, body: 'A remark.' } }] })
  expect(mixed.ok).toBe(false)
  expect(mixed.text).toContain('another target')
  // the verify step of a stored request still accepts what the config allowed
  const c = checkAction({ kind: 'batch', params: { items: many(60) } }, { batchWorkItems: 60 })
  expect(c.ok).toBe(true)
})

test('at most actions.maxPending requests wait (default 10); the refusal says how many wait and suggests one batch', { timeoutMs: 20_000 }, async () => {
  const w = world()
  for (let i = 1; i <= 10; i++) expect((await w.ask(cmt(i))).ok).toBe(true)
  const eleventh = await w.ask(cmt(11))
  expect(eleventh.ok).toBe(false)
  expect(eleventh.text).toContain('already has 10 of 10 requests waiting')
  expect(eleventh.text).toContain('ONE batch')
  expect(eleventh.text).toContain('actions.maxPending')
  const two = world({ actions: { maxPending: 2 } })
  expect((await two.ask(cmt(1))).ok).toBe(true)
  expect((await two.ask(cmt(2))).ok).toBe(true)
  expect((await two.ask(cmt(3))).text).toContain('already has 2 of 2 requests waiting')
  const out = world({ actions: { maxPending: 99 } }) // out of range: the default
  for (let i = 1; i <= 10; i++) await out.ask(cmt(i))
  expect((await out.ask(cmt(11))).ok).toBe(false)
})

test('assign to me: "me" and "@me" are the signed-in Azure DevOps identity (read once per session); an address that is no identity fails BEFORE the request is shown', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const a = await ok(w, upd(4210, { assignedTo: 'me' }))
  expect(a.notes).toContain("assignedTo 'me' is joe@example.test, the signed-in Azure DevOps identity")
  await ok(w, upd(4211, { assignedTo: '@ME' }))
  expect(w.reads.filter(x => x === 'me')).toHaveLength(1)
  // the signed-in account itself needs no lookup
  await ok(w, upd(4212, { assignedTo: 'JOE@example.test' }))
  expect(w.reads).not.toContain('identities')
  // a display name or an address of another identity is looked up, and the account name is what is sent
  const ann = await ok(w, upd(4213, { assignedTo: 'Ann Example' }))
  expect(ann.text).toContain('assignedTo: ann@example.test')
  expect(w.reads).toContain('identities')
  // not an identity: refused with a plain message, nothing shown, nothing sent
  const w2 = world()
  const none = await w2.ask(upd(4210, { assignedTo: 'nobody@elsewhere.test' }))
  expect(none.ok).toBe(false)
  expect(none.text).toContain("no Azure DevOps identity matches 'nobody@elsewhere.test': use 'me' or the uniqueName")
  expect(await listActions(w2.h.host)).toHaveLength(0)
  expect(w2.hits).toHaveLength(0)
  // inside a batch, and in a create
  expect((await w2.ask({ kind: 'batch', items: [cmt(1), upd(4210, { assignedTo: 'nobody@elsewhere.test' })] })).ok).toBe(false)
  expect((await w2.ask(task('T', { assignedTo: 'nobody@elsewhere.test' }))).text).toContain('no Azure DevOps identity matches')
  // the lookup cannot be done: said so, nothing shown
  const w3 = world(undefined, { identityFails: true })
  const down = await w3.ask(upd(4210, { assignedTo: 'ann@example.test' }))
  expect(down.ok).toBe(false)
  expect(down.text).toContain("could not look up 'ann@example.test'")
  expect(await listActions(w3.h.host)).toHaveLength(0)
})

test('every Azure DevOps write reply and the action list say what counts against which limit', { timeoutMs: 20_000 }, async () => {
  const w = world()
  setBudgetReader(async () => ({ used: 12, cap: 40 }))
  try {
    const r = await w.ask(upd(4210, { tags: 'x' }))
    expect(r.text).toContain('create budget: 12 of 40 writes used (only create kinds count); updates, comments and votes do not count against it; pending: 1 of 10')
    expect(await actionListText(w.h.host)).toContain('limits: create budget: 12 of 40 writes used (only create kinds count); updates, comments and votes do not count against it; pending: 1 of 10')
    const sent = await go(w, r.request!.id)
    expect(sent.text).toContain('create budget: 12 of 40 writes used (only create kinds count); updates, comments and votes do not count against it; pending: 0 of 10')
    expect(w.told.join(' ')).toContain('updates, comments and votes do not count against it')
  } finally {
    setBudgetReader(null)
  }
  const none = world()
  expect((await none.ask(cmt(5))).text).toContain('create budget: no standing create approval (every create is asked); updates, comments and votes do not count against it; pending: 1 of 10')
  // a GitHub write says nothing of it
  const gh = await none.ask({ kind: 'gh-pr-comment', params: { repo: 'acme/shop', pr: 7, body: 'A remark.' } })
  expect(gh.text).not.toContain('create budget')
})

test('review fixes: text rules run on a batch; every spelling of assignedTo is resolved or refused; continueOnError never goes with a state change; no HTML mention; severity as a number', { timeoutMs: 20_000 }, async () => {
  const w = world()
  const b = await ok(w, { kind: 'batch', items: [task('T', { description: 'See #123 for the background.' }), upd(4210, { acceptanceCriteria: 'Fixes #456' })] })
  expect(b.notes?.join(' ')).toContain('#123')
  expect(b.notes?.join(' ')).toContain('#456')
  // the reference name and another case are the same field: resolved, or refused before anything is shown
  const sys = await ok(w, upd(4211, { 'System.AssignedTo': 'me' }))
  expect(sys.text).toContain('assignedTo: joe@example.test')
  const w2 = world()
  expect((await w2.ask(upd(4211, { AssignedTo: 'nobody@elsewhere.test' }))).text).toContain('no Azure DevOps identity matches')
  expect((await w2.ask(task('T', { fields: { 'System.AssignedTo': 'nobody@elsewhere.test' } }))).text).toContain('no Azure DevOps identity matches')
  expect(await listActions(w2.h.host)).toHaveLength(0)
  // a state may depend on the assignment before it: such a batch always stops at the first failure
  const cont = await w2.ask({ kind: 'batch', continueOnError: true, items: [upd(4210, { assignedTo: 'me' }), upd(4210, { state: 'Active' })] })
  expect(cont.ok).toBe(false)
  expect(cont.text).toContain('continueOnError is not allowed in a batch that changes a state')
  expect(checkAction({ kind: 'batch', continueOnError: true, items: [cmt(1), cmt(2)] }).ok).toBe(true)
  // an HTML mention notifies without a visible @name; entities hide a scheme
  const bad = (description: string) => {
    const c = checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { description } } })
    return c.ok ? 'ACCEPTED' : c.text
  }
  expect(bad('<a href="#" data-vss-mention="version:2.0,aaaa"></a>')).toContain('script')
  expect(bad('<a href="&#106;avascript:alert(1)">x</a>')).toContain('script')
  expect(bad('<div>plain</div>')).toBe('ACCEPTED')
  const sev = checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { severity: 2 } } })
  expect(sev.ok && sev.params.fields).toEqual({ severity: '2 - High' })
})
