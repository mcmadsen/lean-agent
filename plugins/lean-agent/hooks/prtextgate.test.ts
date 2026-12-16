// 1.0.56: the PR text gate (prtextgate.ts + prchecks.ts + the description-update request): the mention syntax by host, no parent story, config prs.checkText off | warn | ask (ask holds the push,
// "push as is" lifts it), prs.requiredText, and a Task the thread creates becoming its work item. Canned thread rows and git output; made-up names and ids.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { createChecks } from './prchecks'
import { checkActionText } from './adotext'
import { changesOf, workItemsOf } from './approvalview'
import { AB } from './prmention'
import { createCheck } from './workitemflow'
import { recordCreated } from './wilimits'
import { adoptCreated, contextFor, gatePrText, prsConfigOf } from './prtextgate'

const L = '/h/.lean-agent'
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const ADO = 'https://dev.azure.com/org-a/proj-a/_git/repo-a'
const GH = 'git@github.com:org-a/repo-a.git'
const ROW = { id: 't1', title: 'fix the export', project: 'app', state: 'open', workItem: { id: 12, org: 'org-a', project: 'proj-a', type: 'Task' }, source: { id: 34, org: 'org-a', project: 'proj-a', type: 'User Story' } }
const TYPES: Record<number, { type: string; parent?: number }> = { 12: { type: 'Task', parent: 34 }, 34: { type: 'User Story' }, 56: { type: 'Task' }, 78: { type: 'Feature' } }
const read = async (_o: string, _p: string, id: number) => TYPES[id] ?? null

function world(origin: string, cfg: object = {}, row: object = ROW) {
  const h = fakeHost(null)
  h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify(row))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: `${origin}\n` } : a.includes('refs/remotes/origin/HEAD') ? { exitCode: 0, stdout: 'origin/main\n' } : a.includes('rev-parse') ? { exitCode: 0, stdout: SHA + '\n' } : { exitCode: 1, stdout: '' })
  return h
}
const IN = (h: ReturnType<typeof world>, body: string, extra: object = {}) => ({ dir: '/r', project: 'app', thread: 't1', sha: SHA, remote: 'origin', base: 'main', title: 'Fix the export', body, draft: false, readItem: read, ...extra })

test('config: prs.checkText defaults to warn, prs.requiredText to none; nested or flat; junk is ignored', () => {
  expect(prsConfigOf(null)).toEqual({ checkText: 'warn', requiredText: [] })
  expect(prsConfigOf({ prs: { checkText: 'ask', requiredText: ['Work item: {workItem}', 3, ''] } })).toEqual({ checkText: 'ask', requiredText: ['Work item: {workItem}'] })
  expect(prsConfigOf({ 'prs.checkText': 'off' }).checkText).toBe('off')
  expect(prsConfigOf({ prs: { checkText: 'loud' } }).checkText).toBe('warn')
})

test('context: the own item, the parent read from the item and the source are parents; the types of mentioned items are read', async () => {
  const h = world(ADO)
  const { mc, rc } = await contextFor(h.host, 't1', 'ado', ['see #56 and #78'], read)
  expect(mc.own).toBe(12)
  expect(mc.parents).toEqual([34])
  expect(mc.types).toMatchObject({ 12: 'Task', 56: 'Task', 78: 'Feature' })
  expect(rc.source).toBe('https://dev.azure.com/org-a/proj-a/_workitems/edit/34')
})

test('warn (default): the prefixed form in an Azure DevOps PR, the parent story and an unrelated item are warnings with the fix; the text goes out as written', async () => {
  const h = world(ADO)
  const r = await createChecks(h.host, IN(h, `Related work items: ${AB}12, #34, #56`))
  expect(r.ok).toBe(true)
  const n = r.ok ? r.notes.join('\n') : ''
  expect(n).toContain('is GitHub syntax: on Azure DevOps a work item is #12 (write #12)')
  expect(n).toContain('#34 is the parent (or source) of this thread\'s work item 12')
  expect(n).toContain('#56 is not this thread\'s work item (12)')
  expect(r.ok && r.body).toBeUndefined()
})

test('the prefixed form stays for a GitHub repository (and a bare #id there is a GitHub issue: untouched); a parent is still flagged', async () => {
  const h = world(GH)
  const ok = await createChecks(h.host, IN(h, `Fixes ${AB}12 and #99`))
  expect(ok.ok && ok.notes.join('\n')).not.toContain('PR text check')
  const bad = await createChecks(h.host, IN(h, `Fixes ${AB}34`))
  expect(bad.ok && bad.notes.join('\n')).toContain('PR text check')
})

test('off: nothing is checked', async () => {
  const h = world(ADO, { prs: { checkText: 'off' } })
  const r = await createChecks(h.host, IN(h, `x ${AB}12 #34`))
  expect(r.ok && r.notes.join('\n')).not.toContain('PR text check')
})

test('ask: the push is held with the corrected text; "push as is" (the signed flag) lifts it; a clean text is not held', async () => {
  const h = world(ADO, { prs: { checkText: 'ask' } })
  const held = await createChecks(h.host, IN(h, `Intro\n\nRelated work items: ${AB}12, #34`))
  expect(held.ok).toBe(false)
  const t = !held.ok ? held.text : ''
  expect(t).toContain('Nothing was pushed (prs.checkText is ask; the approval is kept)')
  expect(t).toContain('AskUserQuestion')
  expect(t).toContain('BODY:\nIntro\n\nRelated work items: #12')
  expect(t).not.toContain('#34\n')
  expect(t).toContain('TEXT-AS-IS')
  expect(t).not.toContain('pane')
  const lifted = await createChecks(h.host, IN(h, `Intro\n\nRelated work items: ${AB}12, #34`, { asis: true }))
  expect(lifted.ok).toBe(true)
  expect(lifted.ok && lifted.notes.join('\n')).toContain('the user chose push as is')
  expect((await createChecks(h.host, IN(h, 'Intro\n\nRelated work items: #12'))).ok).toBe(true)
})

test('required text: a missing line is a finding (ask holds it); the corrected body holds it; the source is a link, never a mention', async () => {
  const h = world(ADO, { prs: { checkText: 'ask', requiredText: ['Work item: {workItem}', 'Report: {source}'] } })
  const held = await createChecks(h.host, IN(h, 'Intro'))
  expect(held.ok).toBe(false)
  const t = !held.ok ? held.text : ''
  expect(t).toContain('the description does not hold the required line "Work item: #12"')
  expect(t).toContain('BODY:\nIntro\n\nWork item: #12\nReport: https://dev.azure.com/org-a/proj-a/_workitems/edit/34')
  const ok = await createChecks(h.host, IN(h, 'Intro\n\nWork item: #12\nReport: https://dev.azure.com/org-a/proj-a/_workitems/edit/34'))
  expect(ok.ok).toBe(true)
})

test('a description update request: warn lists the findings and keeps the text; ask puts the corrected text in the request so Approve applies it; a title-only update asks no required text', async () => {
  const params = { org: 'org-a', project: 'proj-a', repo: 'repo-a', pr: 7, description: `Work item ${AB}12 and #34` }
  const w = world(ADO)
  const a = await checkActionText(w.host, 't1', 'ado-pr-update', params)
  expect((a.params as typeof params).description).toBe(params.description)
  expect(a.findings.every(f => f.did === 'warned')).toBe(true)
  expect(a.findings.map(f => f.what).join('\n')).toContain('GitHub syntax')
  expect(a.findings.map(f => f.what).join('\n')).toContain('parent (or source)')
  // (the work item reader is the real one here: no login in the fake, so only the syntax and the source are known)
  const k = world(ADO, { prs: { checkText: 'ask', requiredText: ['Work item: {workItem}'] } })
  const b = await checkActionText(k.host, 't1', 'ado-pr-update', params)
  expect((b.params as typeof params).description).toBe('Work item #12 and\n\nWork item: #12')
  expect(b.findings.filter(f => /GitHub syntax|parent/.test(f.what)).map(f => f.did)).toEqual(['converted', 'converted'])
  const c = await checkActionText(k.host, 't1', 'ado-pr-update', { org: 'org-a', project: 'proj-a', repo: 'repo-a', pr: 7, title: 'New title' })
  expect(c.findings).toEqual([])
})

test('the approval card: the prefixed spelling is not a native link on Azure DevOps; both spellings of one id are one item; the finding names the fix', () => {
  expect(workItemsOf(`${AB}12, #12 and !77, #34`)).toEqual(['#12', '#34'])
  const cur = { title: 't', description: 'Related work items: #12', draft: false, target: 'main', status: 'active', at: 1 }
  const c = changesOf({ description: `Related work items: ${AB}12` }, cur)
  expect(c.parts.join('\n')).not.toContain('work items removed')
  expect(c.parts.join('\n')).not.toContain('work items added')
  expect(c.parts.join('\n')).toContain('GitHub syntax, not a work item link on Azure DevOps (write #12)')
})

test('a Task or Bug the thread creates becomes its work item; the Story stays as source; a Story does not; the same item again changes nothing', async () => {
  const h = fakeHost(null)
  const row = { id: 't1', title: 'x', project: 'app', state: 'open', workItem: { id: 34, org: 'org-a', project: 'proj-a' }, task: 'wi-34' }
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify(row))
  const get = () => JSON.parse(h.files.get(`${L}/threads/t1/thread.json`)!)
  await adoptCreated(h.host, 't1', [{ id: 90, org: 'org-a', project: 'proj-a', type: 'User Story' }])
  expect(get().workItem.id).toBe(34)
  await adoptCreated(h.host, 't1', [{ id: 12, org: 'org-a', project: 'proj-a', type: 'Task', parent: 34 }])
  expect(get().workItem).toEqual({ id: 12, org: 'org-a', project: 'proj-a', type: 'Task' })
  expect(get().source).toEqual({ id: 34, org: 'org-a', project: 'proj-a' })
  expect(get().task).toBe('wi-12')
  await adoptCreated(h.host, 't1', [{ id: 13, org: 'org-a', project: 'proj-a', type: 'Bug' }])
  expect(get().workItem.id).toBe(13)
  expect(get().source.id).toBe(34)
  // a Task replacing a Task keeps the Story as source
  await adoptCreated(h.host, 't1', [{ id: 14, org: 'org-a', project: 'proj-a', type: 'Task' }])
  expect(get().source.id).toBe(34)
  // no work item before: the parent of the new item is the source
  h.files.set(`${L}/threads/t2/thread.json`, JSON.stringify({ id: 't2', title: 'y', project: 'app', state: 'open' }))
  await adoptCreated(h.host, 't2', [{ id: 15, org: 'org-a', project: 'proj-a', type: 'Task', parent: 34 }])
  const t2 = JSON.parse(h.files.get(`${L}/threads/t2/thread.json`)!)
  expect(t2.workItem).toMatchObject({ id: 15, type: 'Task' })
  expect(t2.source).toMatchObject({ id: 34 })
})

test('gatePrText: no thread row, host other: no findings and no throw', async () => {
  const h = fakeHost(null)
  expect((await gatePrText(h.host, 'tX', 'ado', { title: `a ${AB}1`, body: '' }, { read })).res.findings.map(f => f.code)).toEqual(['ab-on-ado'])
  expect((await gatePrText(h.host, 'tX', 'other', { title: `a ${AB}1`, body: '' })).res.findings).toEqual([])
})

test('a thread whose work item it created itself may still create further items; one it was given (the Story) still refuses a create', async () => {
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', workItem: { id: 34, org: 'org-a', project: 'proj-a' }, task: 'wi-34' }))
  const p = { org: 'org-a', project: 'proj-a', type: 'Task', title: 'Another part' }
  expect((await createCheck(h.host, 't1', p)).refuse).toContain('already has WI 34')
  await recordCreated(h.host, 't1', 'org-a', 'proj-a', [12])
  await adoptCreated(h.host, 't1', [{ id: 12, org: 'org-a', project: 'proj-a', type: 'Task', parent: 34 }])
  expect((await createCheck(h.host, 't1', p)).refuse).toBeUndefined()
})
