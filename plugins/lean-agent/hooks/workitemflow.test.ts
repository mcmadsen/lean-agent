// A thread's create of a work item is checked against what the task already has
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addActionRequest, answerAction, approveAction, listActions, resetActions, rulesKinds } from './deskactions'
import { resetOwnTask } from './owntask'
import { recordPushPr } from './ownpr'
import { readNotices as allNotices } from './notices'
import { afterPrMerged, afterPrOpened, setOwnRunner, setWindowRunner } from './workitemflow'
import { prCheckStep } from './prcheckstep'
import { openWindow } from './approveallfake'
import './approveallrun'
import { resetLocks } from './threads'

const readNotices = async (h: any) => (await allNotices(h)).filter(n => !/ owns PR /.test(n))

const TOKEN = 'SECRET-TOKEN-0123456789'
const L = '/h/.lean-agent'
const ME = { id: 'aaaa-1111', providerDisplayName: 'Joe Example', properties: { Account: { $value: 'joe@example.test' } } }
const JOE = { id: 'aaaa-1111', displayName: 'Joe Example', uniqueName: 'joe@example.test' }
const ANN = { id: 'bbbb-2222', displayName: 'Ann Example', uniqueName: 'ann@example.test' }
const PRURL = 'https://dev.azure.com/acme/Shop%20App/_git/shop-api/pullrequest/4271'
const CREATE = { kind: 'ado-workitem-create', params: { org: 'acme', project: 'Shop App', type: 'Bug', title: 'Worker restart telemetry is missing' } }

function world(row: object = {}, cfg?: object, o: { assignee?: unknown; items?: [number, string, string][]; wiqlFails?: boolean; type?: string; states?: string[] | null } = {}) {
  resetLocks()
  resetActions()
  resetOwnTask()
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'telemetry', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, ...row }))
  if (cfg) h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  const wrote: string[] = []
  const bodies: string[] = []
  const forge = { assignee: o.assignee === undefined ? JOE : o.assignee }
  h.exec.handler = (argv, c) => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] !== 'curl') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    const url = argv.at(-1)!
    const method = argv[argv.indexOf('-X') + 1]
    const j = (v: unknown) => ({ exitCode: 0, stdout: JSON.stringify(v) })
    if (url.includes('/_apis/connectionData')) return j({ authenticatedUser: ME })
    if (url.includes('/wit/wiql')) {
      bodies.push(c.stdin ?? '')
      return o.wiqlFails ? { exitCode: 22, stdout: '', stderr: 'HTTP 500' } : j({ workItems: (o.items ?? []).map(x => ({ id: x[0] })) })
    }
    if (method === 'GET' && url.includes('/wit/workitems?ids=')) return j({ value: (o.items ?? []).map(x => ({ id: x[0], fields: { 'System.Title': x[1], 'System.State': x[2] } })) })
    if (method === 'GET' && url.includes('/wit/workitemtypes/')) return o.states === null ? { exitCode: 22, stdout: '', stderr: 'HTTP 404' } : j({ value: (o.states ?? ['New', 'Active', 'Reviewing', 'Resolved', 'Closed']).map(name => ({ name })) })
    if (method === 'GET' && url.includes('/wit/workitems/')) return j({ id: 4210, fields: { 'System.WorkItemType': o.type ?? 'Task', ...(forge.assignee === null ? {} : { 'System.AssignedTo': forge.assignee }) } })
    if (method === 'GET' && url.includes('/pullrequests/')) return j({ createdBy: JOE })
    wrote.push(`${method} ${url}`)
    return j({ id: 1, url: 'https://dev.azure.com/acme/_apis/x/1' })
  }
  return { h, wrote, bodies, ask: (a: Record<string, unknown>) => addActionRequest(h.host, 't5', { ...a, why: 'the PR needs it' }) }
}

test('create with a stored work item is REFUSED: link it instead; only the user\'s own words', async () => {
  const w = world({ workItem: { id: 4210, project: 'Shop App' } })
  const r = await w.ask(CREATE)
  expect(r.ok).toBe(false)
  expect(r.text).toBe('this task already has WI 4210: link it with ado-pr-workitem-link instead (only the user\'s own words, like "create a new work item", lift this)')
  expect(await listActions(w.h.host)).toHaveLength(0)
  w.h.store.set('desk.human.prompts', [{ text: 'ok, create a new work item for the backend part', ts: w.h.clock.t }])
  const again = await w.ask(CREATE)
  expect(again.ok).toBe(true)
  expect(again.request!.why).toContain('t5 has WI 4210; the user asked for a new work item')
})

test('create with no stored work item: the store\'s matches (same PR, same title) and the', async () => {
  // (b) another thread holds the same PR
  const w = world({ pr: { number: 4271 } })
  w.h.files.set(`${L}/threads/t2/thread.json`, JSON.stringify({ id: 't2', title: 'frontend fix', project: 'app', state: 'closed', workItem: { id: 4210 }, pr: { number: 4271 } }))
  w.h.files.set(`${L}/workitems.json`, JSON.stringify({ wi: { '4210': ['t2'] }, pr: { '4271': ['t2', 't5'] } }))
  const b = await w.ask(CREATE)
  expect(b.ok).toBe(true)
  expect(b.request!.why).toContain('a work item may be known for this task: WI 4210 (t2 has the same PR 4271): link it instead of creating one')
  expect(w.bodies).toHaveLength(0)
  // (c) the forge
  const f = world({}, undefined, { items: [[4210, 'Worker restart telemetry', 'Active'], [9811, 'Update the logo', 'New'], [9700, 'Telemetry for restart of workers', 'Active']] })
  const c = await f.ask(CREATE)
  expect(c.ok).toBe(true)
  expect(c.request!.why).toContain("no work item known for this task; closest: 4210 'Worker restart telemetry' (assigned to you, Active), 9700 'Telemetry for restart of workers' (assigned to you, Active)")
  expect(c.request!.why).not.toContain('logo')
  expect(f.bodies[0]).toContain('@Me')
  expect(f.wrote).toEqual([]) // nothing was written
  // nothing like it / no items / the read failed
  expect((await world({}, undefined, { items: [[9811, 'Update the logo', 'New']] }).ask(CREATE)).request!.why).toContain('none of your 1 active items looks like it')
  expect((await world({}, undefined, { items: [] }).ask(CREATE)).request!.why).toContain('no active work item assigned')
  expect((await world({}, undefined, { wiqlFails: true }).ask(CREATE)).request!.why).toContain('your active work items could not be read')
})

test('config workitems.lookup false: a create request reads nothing from the forge', async () => {
  const w = world({}, { workitems: { lookup: false } }, { items: [[4210, 'Worker restart telemetry', 'Active']] })
  const r = await w.ask(CREATE)
  expect(r.ok).toBe(true)
  expect(r.request!.why).toBe('the PR needs it')
  expect(w.bodies).toHaveLength(0)
})

test('after a PR is opened: ONE request (link + Reviewing), once, only for the user\'s own task', async () => {
  const w = world({ workItem: { id: 4210, project: 'Shop App' } })
  await recordPushPr(w.h.host, 't5', PRURL)
  const open = await listActions(w.h.host)
  expect(open).toHaveLength(1)
  expect(open[0]).toMatchObject({ kind: 'batch', thread: 't5', state: 'pending', writes: 2 })
  expect(open[0]!.text).toContain('1/2')
  expect(open[0]!.text).toContain('2/2')
  expect(open[0]!.text).toContain('Reviewing')
  expect(open[0]!.why).toContain('PR 4271 was opened: link it to WI 4210')
  expect(await readNotices(w.h.host)).toContainEqual(expect.stringContaining('the desk asks you to approve linking it to WI 4210 and move it to Reviewing'))
  expect(w.wrote).toEqual([])
  await recordPushPr(w.h.host, 't5', PRURL)
  expect(await listActions(w.h.host)).toHaveLength(1)
  // the state name is configurable
  const c = world({ workItem: { id: 4210, project: 'Shop App' } }, { workitems: { reviewState: 'In Review' } }, { states: ['To Do', 'In Review', 'Done'] })
  await recordPushPr(c.h.host, 't5', PRURL)
  expect((await listActions(c.h.host))[0]!.text).toContain('In Review')
})

test('after a PR is opened: config workitems.afterPr off, no stored work item, a work item that', async () => {
  const off = world({ workItem: { id: 4210 } }, { workitems: { afterPr: 'off' } })
  await recordPushPr(off.h.host, 't5', PRURL)
  expect(await listActions(off.h.host)).toHaveLength(0)
  expect(await readNotices(off.h.host)).toEqual([])
  const none = world({})
  await recordPushPr(none.h.host, 't5', PRURL)
  expect(await listActions(none.h.host)).toHaveLength(0)
  expect(await readNotices(none.h.host)).toEqual([])
  const ann = world({ workItem: { id: 4210, project: 'Shop App' } }, undefined, { assignee: ANN })
  await recordPushPr(ann.h.host, 't5', PRURL)
  expect(await listActions(ann.h.host)).toHaveLength(0)
  expect(await readNotices(ann.h.host)).toContainEqual(expect.stringContaining('t5: WI 4210 is assigned to Ann Example, not you: not moving it'))
  const unassigned = world({ workItem: { id: 4210, project: 'Shop App' } }, undefined, { assignee: null })
  await recordPushPr(unassigned.h.host, 't5', PRURL)
  expect(await listActions(unassigned.h.host)).toHaveLength(0)
  expect(await readNotices(unassigned.h.host)).toContainEqual(expect.stringContaining('WI 4210 is unassigned: not moving it'))
  // the user says so
  const said = world({ workItem: { id: 4210, project: 'Shop App' } }, undefined, { assignee: ANN })
  said.h.store.set('desk.human.prompts', [{ text: 'move WI 4210 anyway', ts: said.h.clock.t }])
  await recordPushPr(said.h.host, 't5', PRURL)
  expect(await listActions(said.h.host)).toHaveLength(1)
})

test('after a PR is opened (1.0.56): a User Story is never linked or moved; a Task or Bug only', async () => {
  const story = world({ workItem: { id: 4210, project: 'Shop App', type: 'User Story' } })
  await recordPushPr(story.h.host, 't5', PRURL)
  expect(await listActions(story.h.host)).toHaveLength(0)
  expect(await readNotices(story.h.host)).toContainEqual(expect.stringContaining('is a User Story: a PR is linked only to its own Task or Bug'))
  const read = world({ workItem: { id: 4210, project: 'Shop App' } }, undefined, { type: 'User Story' })
  await recordPushPr(read.h.host, 't5', PRURL)
  expect(await listActions(read.h.host)).toHaveLength(0)
  // Reviewing is not a state of this Task
  const task = world({ workItem: { id: 4210, project: 'Shop App', type: 'Task' } }, undefined, { states: ['To Do', 'In Progress', 'Done'] })
  await recordPushPr(task.h.host, 't5', PRURL)
  const open = await listActions(task.h.host)
  expect(open[0]).toMatchObject({ kind: 'batch', writes: 1 })
  expect(open[0]!.text).not.toContain('Reviewing')
  expect(await readNotices(task.h.host)).toContainEqual(expect.stringContaining('no state move: its type has no "Reviewing" state (To Do, In Progress, Done)'))
  const bug = world({ workItem: { id: 4210, project: 'Shop App', type: 'Bug' } }, undefined, { states: ['New', 'Active', 'Resolved', 'Closed'] })
  await recordPushPr(bug.h.host, 't5', PRURL)
  expect((await listActions(bug.h.host))[0]!.text).not.toContain('Resolved')
  const inrev = world({ workItem: { id: 4210, project: 'Shop App', type: 'Bug' } }, undefined, { states: ['New', 'In Review', 'Closed'] })
  await recordPushPr(inrev.h.host, 't5', PRURL)
  expect((await listActions(inrev.h.host))[0]!.text).toContain('In Review')
  const unknown = world({ workItem: { id: 4210, project: 'Shop App', type: 'Task' } }, undefined, { states: null })
  await recordPushPr(unknown.h.host, 't5', PRURL)
  expect((await listActions(unknown.h.host))[0]).toMatchObject({ writes: 1 })
  expect(await readNotices(unknown.h.host)).toContainEqual(expect.stringContaining('the states of its type are not known, so no state move is offered'))
})

test('after a PR is opened: a type that could not be read is asked again on the next call (the', async () => {
  const w = world({ workItem: { id: 4210, project: 'Shop App' } })
  const pr = { org: 'acme', project: 'Shop App', repo: 'shop-api', number: 4271 }
  const first = await afterPrOpened(w.h.host, 't5', pr, { item: async () => null })
  expect(first).toContain('its type could not be read')
  expect(JSON.parse(w.h.files.get(`${L}/threads/t5/thread.json`)!).afterPr).toBeUndefined()
  expect(await listActions(w.h.host)).toHaveLength(0)
  const again = await afterPrOpened(w.h.host, 't5', pr, { item: async () => ({ type: 'Task' }), states: async () => ['New', 'Reviewing', 'Done'] })
  expect(again).toContain('the desk asks you to approve linking it to WI 4210')
  expect(await listActions(w.h.host)).toHaveLength(1)
  expect(JSON.parse(w.h.files.get(`${L}/threads/t5/thread.json`)!).afterPr).toBe(4271)
})

// 1.0.60: config workitems.defaults
const DEF = { workitems: { defaults: { 'proj-a': { area: 'proj-a\\Team-A', assignedTo: 'me', priority: 3, rules: [{ type: 'Bug|Task', iteration: 'proj-a\\Current' }, { type: 'Bug', tag: 'ui', area: 'proj-a\\Team-B', parent: 'source' }] } }, mergedState: { Bug: 'Resolved' } } }
const mk = (p: object) => ({ kind: 'ado-workitem-create', params: { org: 'org-a', project: 'proj-a', title: 'user-a cannot save', ...p } })
const M = '(from config workitems.defaults):'

test('1.0.60 defaults: added to a create, marked before the value; own fields win; later rules', async () => {
  const w = world({ source: { id: 77 } }, DEF)
  const r = await w.ask(mk({ type: 'Bug', tags: 'ui', priority: 1, defaulted: ['title'] }))
  expect(r.ok, r.text).toBe(true)
  const t = r.request!.text
  for (const l of [`area ${M} proj-a\\Team-B`, `iteration ${M} proj-a\\Current`, `assignedTo ${M} joe@example.test`, `parent ${M} work item 77`, 'priority: 1\n']) expect(t).toContain(l)
  expect(t).not.toContain(`priority ${M}`)
  expect(t).not.toContain(`title ${M}`)
  const f = await world({}, DEF).ask(mk({ type: 'Issue', area: 'proj-a\\Own' }))
  expect(f.request!.text).toContain('area: proj-a\\Own\n')
  expect(f.request!.text).not.toContain('iteration')
  expect(f.request!.text).toContain(`priority ${M} 3`)
  const none = await world({}, { workitems: { defaults: { other: { area: 'other\\X' } } } }).ask(mk({ type: 'Task' }))
  expect(none.request!.text).not.toContain('from config')
  // a batch's items beside params are refused
  const b = world({}, DEF)
  const forged = mk({ type: 'Task', assignedTo: 'user-a@example.test', defaulted: ['assignedTo'] })
  expect((await addActionRequest(b.h.host, 't5', { kind: 'batch', params: {}, items: [forged] } as any)).text).toContain('items go in params.items')
  expect((await addActionRequest(b.h.host, 't5', { kind: ' batch', params: null, items: [mk({ type: 'Task', title: 'other' })] } as any)).ok).toBe(true)
  expect(rulesKinds({ kind: ' batch', items: [{ kind: 'ado-workitem-create' }] })).toBe('batch (ado-workitem-create)')
  const ok = await addActionRequest(b.h.host, 't5', { kind: 'batch', items: [mk({ type: 'Task', defaulted: ['title'] })] } as any)
  expect(ok.request!.text).toContain(`iteration ${M} proj-a\\Current`)
  expect(ok.request!.text).not.toContain(`title ${M}`)
})

test('1.0.60 the write\'s answer: a create left at the root area or unassigned is named in the', async () => {
  const w = world({}, null as any)
  const base = w.h.exec.handler
  w.h.exec.handler = (a: string[], c: any) => (a[0] === 'curl' && /workitems\/\$Task/.test(a.at(-1)!) ? { exitCode: 0, stdout: JSON.stringify({ id: 1, url: 'u1', fields: { 'System.AreaPath': 'proj-a', 'System.IterationPath': 'proj-a\\S1' } }) } : base!(a, c))
  const told: string[] = []
  const r = await w.ask(mk({ type: 'Task' }))
  await answerAction(w.h.host, r.request!.id, 'approve', 'pane')
  const s = await approveAction(w.h.host, r.request!.id, async (_t, x) => void told.push(x))
  expect(s.text).toContain('work item 1 has the generic area "proj-a" / no assignee')
  expect(told.join()).toContain('created WI 1 u1; work item 1 has the generic area')
  expect(JSON.parse(w.h.files.get(`${L}/threads/t5/thread.json`)!).wiWarn).toEqual({ 1: 'work item 1 has the generic area "proj-a" / no assignee' })
  // an update is checked only in a project with workitems.defaults
  for (const cfg of [null, DEF]) {
    const u = world({}, cfg as any)
    const b0 = u.h.exec.handler!
    u.h.exec.handler = (a: string[], c: any) => (a.includes('PATCH') ? { exitCode: 0, stdout: JSON.stringify({ id: 4210, fields: { 'System.AreaPath': 'proj-a', 'System.AssignedTo': JOE } }) } : b0(a, c))
    const q = await u.ask({ kind: 'ado-workitem-update', params: { org: 'org-a', project: 'proj-a', id: 4210, fields: { state: 'Active' } } })
    await answerAction(u.h.host, q.request!.id, 'approve', 'pane')
    expect((await approveAction(u.h.host, q.request!.id, async () => {})).text.includes('work item 4210 has the generic area')).toBe(!!cfg)
  }
})

const ROW = { workItem: { id: 4210, org: 'org-a', project: 'proj-a' }, pr: { host: 'azure', org: 'org-a', project: 'proj-a', repo: 'r', id: 12 } }
const Y = { mine: true }
const row = (w: any) => JSON.parse(w.h.files.get(`${L}/threads/t5/thread.json`)!)
test('1.0.60 after the merge: ONE update of the own Task / Bug, only what differs or is still', async () => {
  const w = world(ROW, DEF, { type: 'Bug' })
  const [out, dup] = await Promise.all([afterPrMerged(w.h.host, 't5', 12, Y), afterPrMerged(w.h.host, 't5', 12, Y)])
  expect(out).toContain('the desk asks you to approve moving WI 4210 to Resolved')
  expect(dup).toBeNull()
  const [a] = await listActions(w.h.host)
  expect(a!.text).toBe(`area ${M} proj-a\\Team-A\niteration ${M} proj-a\\Current\nstate (from config workitems.mergedState): Resolved`)
  expect(await afterPrMerged(w.h.host, 't5', 12, Y)).toBeNull()
  // the script default (a Task: Closed)
  const t = world(ROW, {}, { type: 'Task' })
  expect(await afterPrMerged(t.h.host, 't5', 12, { ...Y, states: async () => null })).toContain('could not be read')
  expect(row(t).afterMerge).toBeUndefined()
  const snap = (url: string) => t.h.files.set(`${L}/threads/t5/pr-check.json`, JSON.stringify({ v: 1, at: t.h.clock.t, ok: true, pr: 12, url, state: 'completed', lines: ['PR 12: completed'], x: { title: 'x', draft: false, merge: 'no', mine: true } }))
  snap('https://dev.azure.com/org-a/proj-a/_git/r/pullrequest/11') // a snapshot of the thread's EARLIER PR asks nothing
  expect((await prCheckStep(t.h.host, '/p', 't5')).text).not.toContain('merged')
  snap('https://dev.azure.com/org-a/proj-a/_git/r/pullrequest/12')
  expect((await prCheckStep(t.h.host, '/p', 't5')).text).toContain('moving WI 4210 to Closed')
  expect((await listActions(t.h.host))[0]!.text).toBe('state: Closed')
  // a User Story / Issue
  for (const [w2, want] of [[world(ROW, {}, { type: 'User Story' }), 'only the thread\'s own Task or Bug'], [world(ROW, {}, { type: 'Issue' }), 'is a Issue'], [world(ROW, {}, { type: 'Bug', assignee: ANN }), 'not you'], [world({ ...ROW, state: 'closed' }, {}), null], [world({ ...ROW, pr: { ...ROW.pr, how: 'you started a review for it' } }, {}), null]] as const) {
    const o = await afterPrMerged(w2.h.host, 't5', 12, Y)
    if (want) expect(o).toContain(want)
    else expect(o).toBeNull()
    expect(await listActions(w2.h.host)).toHaveLength(0)
  }
  expect(await afterPrMerged(world(ROW, {}, { type: 'Bug' }).h.host, 't5', 12, { mine: false })).toContain('the PR was not created by you')
})

test('1.0.67 the after-merge move of the mod goes out in an approve-all window', async () => {
  const w = world(ROW, DEF, { type: 'Bug' })
  w.h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  w.h.git.handler = () => ({ exitCode: 0, stdout: 'https://dev.azure.com/org-a/proj-a/_git/r\n' })
  await openWindow(w.h.host, 5)
  expect(await afterPrMerged(w.h.host, 't5', 12, Y)).toContain('WI 4210 -> Resolved (sent under approve-all')
  expect(w.wrote).toEqual([expect.stringContaining('PATCH')])
})

// (last: it replaces the runners)
test('a window send that was tried and failed is not sent again by the own-PR default', async () => {
  for (const final of [true, false]) {
    let own = 0
    setWindowRunner(async () => ({ sent: false, line: 'x', final }))
    setOwnRunner(async () => (own++, null))
    const w = world({ workItem: { id: 4210, org: 'acme', project: 'Shop App' } })
    await afterPrOpened(w.h.host, 't5', { host: 'azure', org: 'acme', project: 'Shop App', repo: 'shop-api', number: 4271 } as any, { item: async () => ({ type: 'Task' }), states: async () => ['New', 'Reviewing'] })
    expect([final, own]).toEqual([final, final ? 0 : 1])
  }
})
