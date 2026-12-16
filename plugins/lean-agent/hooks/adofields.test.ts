// Custom work item fields (1.0.56): config ado.extraFields, the guard, the approval text, the PATCH body, and the reply to a TF401320 rule error. Canned curl answers (no real Azure DevOps
// was reached); synthetic names (org-a, proj-a, Custom.ProductArea, Custom.Team, WI 4210, t5).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addActionRequest, answerAction, approveAction, checkAction, resetActions } from './deskactions'
import { resetOwnTask } from './owntask'
import { extraOf, protectedWhy } from './wifields'
import { fieldHelp, isRuleError, ruleFields } from './adofieldhelp'
import { resetLocks } from './threads'

const TOKEN = 'SECRET-TOKEN-0123456789'
const L = '/h/.lean-agent'
const P = { org: 'org-a', project: 'proj-a' }
const EXTRA = { ado: { extraFields: ['Custom.ProductArea', 'Custom.Team'] } }
const RULE = '{"message":"TF401320: Rule Error for field Product Area. Error code: Required, InvalidNotEmpty.","typeKey":"RuleValidationException"}'
const TYPE_FIELDS = { count: 2, value: [{ name: 'Product Area', referenceName: 'Custom.ProductArea', allowedValues: ['Web', 'Mobile', 'Backend'] }, { name: 'Title', referenceName: 'System.Title' }] }

type Hit = { method: string; url: string; body: unknown }
function world(cfg: object | null, o: { patch?: { exitCode: number; stdout: string; stderr?: string }; lookup?: boolean } = {}) {
  resetLocks()
  resetActions()
  resetOwnTask()
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  if (cfg) h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  const hits: Hit[] = []
  const reads: string[] = []
  h.exec.handler = (argv, c) => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] !== 'curl') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    const url = argv.at(-1)!
    const method = argv[argv.indexOf('-X') + 1]!
    const j = (v: unknown) => ({ exitCode: 0, stdout: JSON.stringify(v) })
    if (url.includes('/_apis/connectionData')) return j({ authenticatedUser: { id: 'aaaa-1111', providerDisplayName: 'Joe Example', properties: { Account: { $value: 'joe@example.test' } } } })
    if (method === 'GET' && /\/wit\/workitems\/\d+\?fields=System\.AssignedTo/.test(url)) return j({ id: 4210, fields: { 'System.AssignedTo': 'joe@example.test' } })
    if (url.includes('/wit/wiql')) return j({ workItems: [] })
    if (method === 'GET' && /\/wit\/workitems\/\d+\?fields=System\.WorkItemType/.test(url)) { reads.push('type'); return j({ id: 4210, fields: { 'System.WorkItemType': 'Bug' } }) }
    if (method === 'GET' && /\/wit\/workitemtypes\/Bug\/fields\?/.test(url)) { reads.push(url); return o.lookup === false ? { exitCode: 22, stdout: '', stderr: 'HTTP 404' } : j(TYPE_FIELDS) }
    const data = /data-binary = "(.*)"/.exec(c.stdin ?? '')?.[1]
    hits.push({ method, url, body: data === undefined ? null : JSON.parse(JSON.parse(`"${data}"`)) })
    if (o.patch && method === 'PATCH') return { stderr: 'curl: (22) The requested URL returned error: 400', ...o.patch }
    return j({ id: 5001, url: 'https://dev.azure.com/org-a/_apis/wit/workItems/x' })
  }
  const told: string[] = []
  const tell = async (_t: string, text: string) => void told.push(text)
  return { h, hits, reads, told, tell, ask: (a: Record<string, unknown>) => addActionRequest(h.host, 't5', { ...a, why: 'the user asked for it' }) }
}
const upd = (fields: Record<string, unknown>) => ({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields } })
const mk = (fields: Record<string, unknown>) => ({ kind: 'ado-workitem-create', params: { ...P, type: 'Bug', title: 'Crash on save', fields } })
const send = async (w: ReturnType<typeof world>, a: Record<string, unknown>) => {
  const r = await w.ask(a)
  expect(r.ok, r.text).toBe(true)
  expect((await answerAction(w.h.host, r.request!.id, 'approve', 'pane')).ok).toBe(true)
  return approveAction(w.h.host, r.request!.id, w.tell)
}
const withList = (list: string[]) => ({ extraFields: list })
const upd1 = (fields: Record<string, unknown>, list: string[] = ['Custom.ProductArea']) => checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields } }, withList(list))
const msg = (c: ReturnType<typeof checkAction>): string => (c.ok ? 'ACCEPTED' : c.text)

test('an allow-listed custom field passes on update and create, in the approval text, with the right op and path in the PATCH / POST body', { timeoutMs: 20_000 }, async () => {
  const w = world(EXTRA)
  const r = await w.ask(upd({ state: 'Active', 'Custom.ProductArea': 'Web' }))
  expect(r.ok, r.text).toBe(true)
  expect(r.request!.text).toContain('Custom.ProductArea (custom field): Web') // the desk's question shows each custom field with its value
  expect((await answerAction(w.h.host, r.request!.id, 'approve', 'pane')).ok).toBe(true)
  expect((await approveAction(w.h.host, r.request!.id, w.tell)).ok).toBe(true)
  expect(w.hits[0]!.method).toBe('PATCH')
  expect(w.hits[0]!.body).toEqual([{ op: 'add', path: '/fields/System.State', value: 'Active' }, { op: 'add', path: '/fields/Custom.ProductArea', value: 'Web' }])
  const w2 = world(EXTRA)
  const done = await send(w2, mk({ 'Custom.Team': 'Platform', 'Custom.ProductArea': 'Mobile' }))
  expect(done.ok, done.text).toBe(true)
  expect(w2.hits.at(-1)!.body).toEqual([{ op: 'add', path: '/fields/System.Title', value: 'Crash on save' }, { op: 'add', path: '/fields/Custom.Team', value: 'Platform' }, { op: 'add', path: '/fields/Custom.ProductArea', value: 'Mobile' }])
  // numbers and booleans go as they are
  const n = upd1({ 'Custom.ProductArea': 3 })
  expect(n.ok && n.plan.body).toBe('[{"op":"add","path":"/fields/Custom.ProductArea","value":3}]')
  const b = upd1({ 'Custom.ProductArea': true })
  expect(b.ok && b.plan.body).toBe('[{"op":"add","path":"/fields/Custom.ProductArea","value":true}]')
})

test('a field that is not allow-listed is refused naming ado.extraFields; with the default (empty) list nothing custom goes', async () => {
  const c = upd1({ 'Custom.ProductArea': 'Web' }, [])
  expect(msg(c)).toContain('config ado.extraFields')
  expect(msg(c)).toContain('"Custom.ProductArea"')
  expect(msg(upd1({ 'Custom.Other': 'x' }))).toContain('config ado.extraFields')
  const w = world(null)
  const r = await w.ask(upd({ 'Custom.ProductArea': 'Web' }))
  expect(r.ok).toBe(false)
  expect(r.text).toContain('ado.extraFields')
  expect(w.hits).toHaveLength(0)
  // the guard never extends the list: the write is checked again against the config before it is sent (the list was emptied after the request)
  const w2 = world(EXTRA)
  const q = await w2.ask(upd({ 'Custom.ProductArea': 'Web' }))
  expect(q.ok).toBe(true)
  w2.h.files.set(`${L}/config.json`, JSON.stringify({ ado: { extraFields: [] } }))
  await answerAction(w2.h.host, q.request!.id, 'approve', 'pane')
  await approveAction(w2.h.host, q.request!.id, w2.tell)
  expect(w2.hits).toHaveLength(0)
})

test('the prefix form needs an explicit entry, and malformed list entries are ignored', () => {
  expect(msg(upd1({ 'Custom.Team': 'x' }, ['Custom.ProductArea']))).toContain('ado.extraFields')
  expect(upd1({ 'Custom.Team': 'x' }, ['Custom.*']).ok).toBe(true)
  expect(msg(upd1({ 'Other.Team': 'x' }, ['Custom.*']))).toContain('ado.extraFields')
  expect(extraOf(['Custom.A', 'custom.a', 'Custom.*', '../x', 'Custom/A', '*', '', 7, 'System.*x'])).toEqual(['Custom.A', 'Custom.*'])
  expect(extraOf('Custom.A, Custom.B')).toEqual(['Custom.A', 'Custom.B'])
})

test('system and read-only fields are refused even when listed, so are links and URLs', () => {
  for (const f of ['System.Id', 'System.Rev', 'System.History', 'System.WorkItemType', 'System.TeamProject', 'System.AuthorizedAs', 'System.CreatedBy', 'System.CreatedDate', 'System.ChangedBy', 'System.ChangedDate', 'System.Parent', 'System.Watermark', 'Microsoft.VSTS.Common.ClosedBy', 'Microsoft.VSTS.Common.StateChangeDate', 'Custom.RepoUrl', 'Custom.RelatedLink']) {
    const m = msg(upd1({ [f]: 'x' }, [f, 'System.*', 'Microsoft.VSTS.*', 'Custom.*']))
    expect(m, f).toContain('refused even if listed')
  }
  expect(protectedWhy('Custom.ProductArea')).toBeNull()
})

test('a malformed reference name is refused: path, JSON-patch and other tricks', () => {
  for (const f of ['Custom/ProductArea', '/fields/Custom.X', 'Custom..X', 'Custom.', '.Custom', 'Custom.Pro duct', 'Custom.X/../System.Id', 'relations/-.x', 'Custom.1X'])
    expect(msg(upd1({ [f]: 'x' }, ['Custom.*'])), f).toMatch(/not a reference name|is not allowed|refused/)
  expect(msg(upd1({ 'Custom/ProductArea': 'x' }, ['Custom.*']))).toContain('not a reference name')
})

test('values: text, numbers and booleans only, with a length cap; the picklist value is passed as given', () => {
  expect(upd1({ 'Custom.ProductArea': 'x'.repeat(1001) }).ok).toBe(false)
  expect(upd1({ 'Custom.ProductArea': 'x'.repeat(1000) }).ok).toBe(true)
  for (const v of ['', '   ', { a: 1 }, ['a'], null, 'a\u0000b', 'a‮b', Number.NaN, Number.POSITIVE_INFINITY, 1e20]) expect(upd1({ 'Custom.ProductArea': v }).ok, String(v)).toBe(false)
  const c = upd1({ 'Custom.ProductArea': '  Web & Co <b>  ' })
  expect(c.ok && c.plan.body).toBe('[{"op":"add","path":"/fields/Custom.ProductArea","value":"Web & Co <b>"}]') // (not HTML-converted: trimmed only)
})

test('the fixed field list behaves as before: unknown short names, System.* and the table', () => {
  const c = checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { state: 'Active', 'Microsoft.VSTS.Scheduling.StoryPoints': 5 } } })
  expect(c.ok && c.plan.body).toBe('[{"op":"add","path":"/fields/System.State","value":"Active"},{"op":"add","path":"/fields/Microsoft.VSTS.Scheduling.StoryPoints","value":5}]')
  expect(msg(checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { bogus: 'x' } } }))).toContain('is not allowed. Allowed:')
  expect(msg(checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { 'System.History': 'x' } } }))).toContain('is not allowed. Allowed:')
})

test('a 400 TF401320 on the send is turned into a message naming the field and its allowed values (and says how to allow-list when the lookup does not answer)', { timeoutMs: 20_000 }, async () => {
  const w = world(null, { patch: { exitCode: 22, stdout: RULE } })
  const done = await send(w, { kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { state: 'Active' } } })
  expect(done.ok).toBe(false)
  expect(done.text).toContain('Custom.ProductArea ("Product Area") is required for this transition of a Bug')
  expect(done.text).toContain('Allowed values: Web | Mobile | Backend')
  expect(done.text).toContain('config ado.extraFields')
  expect(done.text).toContain('TF401320: Rule Error for field Product Area')
  expect(w.told.join('\n')).toContain('Custom.ProductArea')
  expect(w.reads.some(r => r.includes('$expand=allowedValues'))).toBe(true)
  const w2 = world(null, { patch: { exitCode: 22, stdout: RULE }, lookup: false })
  const d2 = await send(w2, { kind: 'ado-workitem-update', params: { ...P, id: 4210, fields: { state: 'Active' } } })
  expect(d2.text).toContain('"Product Area" (reference name not read)')
  expect(d2.text).toContain('config ado.extraFields')
  expect(d2.text).toContain('TF401320') // (in the HTTP status text)
  expect(d2.text).not.toContain('Allowed values')
})

test('ruleFields / isRuleError / fieldHelp read the server text, cap the values, and a non-rule error says nothing extra', async () => {
  expect(ruleFields('TF401320: Rule Error for field Product Area. Error code: Required, InvalidNotEmpty.')).toEqual([{ field: 'Product Area', code: 'Required, InvalidNotEmpty' }])
  expect(isRuleError('TF401320: Rule Error for field X.')).toBe(true)
  expect(isRuleError('TF401444: no access')).toBe(false)
  const many = { value: [{ name: 'Product Area', referenceName: 'Custom.ProductArea', allowedValues: Array.from({ length: 40 }, (_, i) => `v${i}`) }] }
  const rd = { gh: async () => null, az: async () => many } as never
  const t = await fieldHelp(rd, 'ado-workitem-create', { type: 'Bug' }, 'https://dev.azure.com/org-a/proj-a/_apis/wit/workitems/$Bug?api-version=7.1', 'TF401320: Rule Error for field Product Area. Error code: InvalidListValue.')
  expect(t).toContain('got a value the server does not accept')
  expect(t).toContain('(and 15 more)')
  expect(await fieldHelp(rd, 'ado-workitem-create', { type: 'Bug' }, 'https://dev.azure.com/org-a/_apis/wit/workitems/$Bug', 'no field here')).toBe('')
})

test('field help: prose is not a field name, a standard field is not sent to ado.extraFields, and an auth error is no rule error', async () => {
  expect(ruleFields('the field is required.')).toEqual([])
  expect(isRuleError('Authentication required for field access.')).toBe(false)
  const rd = { gh: async () => null, az: async () => null } as never
  const t = await fieldHelp(rd, 'ado-workitem-update', { id: 1 }, 'https://dev.azure.com/org-a/proj-a/_apis/wit/workitems/1', 'TF401320: Rule Error for field System.AreaPath. Error code: Required.')
  expect(t).toContain('standard field')
  expect(t).not.toContain('Allow-list')
})
