// 1.0.52: ado-workitem-update {parent}: re-parent through an approved action. The desk READS the item (relations, rev) and the new parent first, refuses a missing item, a loop and a
// type that cannot be a parent, and sends ONE patch: test rev, remove the old parent link(s), add the new one, then the other fields. Synthetic names and ids only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { relaxOwnTaskForSpecs } from './owntask'
relaxOwnTaskForSpecs()
import { ACTION_KINDS, THREAD_KINDS, addActionRequest, answerAction, approveAction, checkAction, kindsText, questionOf, resetActions, standingEligible } from './deskactions'
import type { ActionKind } from './deskactions'
import { allowWrites, runGranted } from './deskwrites'
import { recordHumanPrompt } from './humanprompts'
import { resetLocks } from './threads'

const L = '/h/.lean-agent'
const P = { org: 'acme', project: 'Shop App' }
type Wi = { type: string; rev?: number; parents?: number[] }
const REV = 'System.LinkTypes.Hierarchy-Reverse'

function world(items: Record<number, Wi | null>, failReads = false) {
  resetLocks()
  resetActions()
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0 }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0 } }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api\n' } : { exitCode: 1, stdout: '' })
  const hits: { method: string; url: string; body: unknown }[] = []
  const reads: string[] = []
  h.exec.handler = (argv, c) => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: 'SECRET-TOKEN-0123456789\n' }
    if (argv[0] !== 'curl') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    const url = argv.at(-1)!
    const method = argv[argv.indexOf('-X') + 1] ?? 'GET'
    const m = /\/wit\/workitems\/(\d+)\?/i.exec(url)
    if (m && url.includes('expand=relations') && method !== 'PATCH') {
      reads.push(m[1]!)
      const w = items[Number(m[1])]
      if (failReads || !w) return { exitCode: 22, stdout: '', stderr: 'HTTP 404' }
      const relations = [{ rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/x' }, ...(w.parents ?? []).map(p => ({ rel: REV, url: `https://dev.azure.com/acme/_apis/wit/workItems/${p}` }))]
      return { exitCode: 0, stdout: JSON.stringify({ id: Number(m[1]), rev: w.rev ?? 7, fields: { 'System.WorkItemType': w.type }, relations }) }
    }
    const data = /data-binary = "(.*)"/.exec(c.stdin ?? '')?.[1]
    hits.push({ method, url, body: data === undefined ? null : JSON.parse(JSON.parse(`"${data}"`)) })
    return { exitCode: 0, stdout: JSON.stringify({ id: 1, url: 'https://dev.azure.com/acme/_apis/x/1' }) }
  }
  const told: string[] = []
  const ask = (params: Record<string, unknown>) => addActionRequest(h.host, 't5', { kind: 'ado-workitem-update', params: { ...P, ...params }, why: 'the user asked for it' })
  const go = async (id: string) => {
    expect((await answerAction(h.host, id, 'approve', 'pane')).ok).toBe(true)
    return approveAction(h.host, id, async (_t: string, text: string) => void told.push(text))
  }
  return { h, hits, reads, ask, go }
}
const TREE: Record<number, Wi | null> = {
  100: { type: 'Task', parents: [200] },
  200: { type: 'User Story', parents: [300] },
  300: { type: 'Feature', parents: [] },
  310: { type: 'Feature', parents: [] },
  400: { type: 'User Story', parents: [] },
  900: { type: 'Widget', parents: [] }, // (a type the desk does not know)
}

test('a re-parent is read first, shown as "parent: old -> new" with the other fields, and sent as ONE patch: test rev, remove old link, add new link, fields', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const r = await w.ask({ id: 100, parent: 400, area: 'Shop App\\Web', state: 'Active' })
  expect(r.ok, r.text).toBe(true)
  expect(r.request!.text).toBe('parent: 200 -> 400\narea: Shop App\\Web\nstate: Active')
  expect(r.request!.headline).toContain('update work item 100')
  expect(questionOf(r.request!).question).toContain('parent: 200 -> 400')
  expect(w.hits).toHaveLength(0) // nothing written before the answer
  const done = await w.go(r.request!.id)
  expect(done.ok, done.text).toBe(true)
  expect(w.hits).toHaveLength(1)
  expect(w.hits[0]!.method).toBe('PATCH')
  expect(w.hits[0]!.body).toEqual([
    { op: 'test', path: '/rev', value: 7 },
    { op: 'remove', path: '/relations/1' }, // (index 0 is another link: the position is the one READ)
    { op: 'add', path: '/relations/-', value: { rel: REV, url: 'https://dev.azure.com/acme/_apis/wit/workItems/400' } },
    { op: 'add', path: '/fields/System.AreaPath', value: 'Shop App\\Web' },
    { op: 'add', path: '/fields/System.State', value: 'Active' },
  ])
})

test('parent alone is enough; an item with no parent shows "none -> new"; several old parent links are all removed, highest index first', { timeoutMs: 20_000 }, async () => {
  const w = world({ ...TREE, 101: { type: 'Task', parents: [] }, 102: { type: 'Task', parents: [200, 400], rev: 3 } })
  const a = await w.ask({ id: 101, parent: 200 })
  expect(a.request!.text).toBe('parent: none -> 200')
  await w.go(a.request!.id)
  expect(w.hits[0]!.body).toEqual([{ op: 'test', path: '/rev', value: 7 }, { op: 'add', path: '/relations/-', value: { rel: REV, url: 'https://dev.azure.com/acme/_apis/wit/workItems/200' } }])
  const b = await w.ask({ id: 102, parent: 300 })
  expect(b.request!.text).toBe('parent: 200, 400 -> 300')
  await w.go(b.request!.id)
  expect((w.hits[1]!.body as { op: string; path: string }[]).map(o => `${o.op} ${o.path}`)).toEqual(['test /rev', 'remove /relations/2', 'remove /relations/1', 'add /relations/-'])
})

test('a thread cannot supply what the desk reads: parentFrom / parentAt / parentRev are overwritten, and refused without parent', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const r = await w.ask({ id: 100, parent: 400, parentFrom: 999, parentAt: [0], parentRev: 1 })
  expect(r.request!.text).toBe('parent: 200 -> 400')
  await w.go(r.request!.id)
  expect((w.hits[0]!.body as unknown[]).slice(0, 2)).toMatchObject([{ op: 'test', value: 7 }, { op: 'remove', path: '/relations/1' }])
  expect((await w.ask({ id: 100, state: 'Active', parentFrom: 200 })).ok).toBe(false)
  expect(checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 100, parent: 400 } }).ok).toBe(false) // never read: not signed
})

test('the same parent is a no-op message; a missing item, a missing parent and an unreadable item are refused before anything is shown', { timeoutMs: 20_000 }, async () => {
  const w = world({ ...TREE, 500: null })
  const same = await w.ask({ id: 100, parent: 200 })
  expect(same.ok).toBe(false)
  expect(same.text).toContain('already under 200')
  expect(same.request).toBeUndefined()
  const noItem = await w.ask({ id: 500, parent: 200 })
  expect(noItem.ok).toBe(false)
  expect(noItem.text).toContain('could not read work item 500')
  const noParent = await w.ask({ id: 100, parent: 501 })
  expect(noParent.ok).toBe(false)
  expect(noParent.text).toContain('could not read work item 501')
  const blind = world(TREE, true)
  expect((await blind.ask({ id: 100, parent: 400 })).ok).toBe(false)
  for (const bad of [0, -3, 1.5, 'x', null]) expect((await w.ask({ id: 100, parent: bad })).ok).toBe(false)
})

test('a loop is refused: the item itself, or a new parent below the item', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const self = await w.ask({ id: 200, parent: 200 })
  expect(self.ok).toBe(false)
  expect(self.text).toContain('itself')
  const below = await w.ask({ id: 300, parent: 100 }) // 100 is under 200 under 300
  expect(below.ok).toBe(false)
  expect(below.text).toContain('below work item 300')
})

test('a type that cannot be a parent is refused; an unknown type is allowed and says it was not checked', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const task = await w.ask({ id: 400, parent: 100 }) // a Task over a User Story
  expect(task.ok).toBe(false)
  expect(task.text).toContain('cannot be the parent')
  const feat = await w.ask({ id: 310, parent: 400 }) // a User Story over a Feature
  expect(feat.ok).toBe(false)
  const fine = await w.ask({ id: 200, parent: 310 })
  expect(fine.request!.text).toBe('parent: 300 -> 310')
  const unknown = await w.ask({ id: 400, parent: 900 })
  expect(unknown.ok, unknown.text).toBe(true)
  expect(unknown.request!.text).toContain('parent: none -> 900')
  expect(unknown.request!.text).toContain('type not checked')
})

test('a parent is never part of a batch, never standing, never covered by a grant', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const b = await addActionRequest(w.h.host, 't5', { kind: 'batch', params: { items: [{ kind: 'ado-workitem-update', params: { ...P, id: 100, parent: 400 } }, { kind: 'ado-workitem-update', params: { ...P, id: 101, state: 'Active' } }] } })
  expect(b.ok).toBe(false)
  expect(b.text).toContain('its own request')
  expect(standingEligible('ado-workitem-update', { ...P, id: 100, fields: { state: 'Closed' }, parent: 400, parentFrom: 200, parentAt: [1], parentRev: 7 })).toBe(false)
  expect(await recordHumanPrompt(w.h.host, { text: 'update work item 100 and move it', wait: false, origin: { kind: 'composer' } })).toBe(true)
  const g = await allowWrites(w.h.host, 't5', { workitem: 100 }, ['update'])
  expect(g.ok, g.text).toBe(true)
  const r = await w.ask({ id: 100, parent: 400 })
  expect(r.ok, r.text).toBe(true)
  expect(await runGranted(w.h.host, r.request!.id)).toBeNull() // asked
  expect(w.hits).toHaveLength(0)
})

test('a thread learns the fields of every kind in one step: kind "help" answers with the action table, nothing is asked', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  for (const k of ['help', 'Help', '?', 'fields']) {
    const r = await addActionRequest(w.h.host, 't5', { kind: k, params: {} })
    expect(r.ok).toBe(false)
    expect(r.request).toBeUndefined()
    expect(r.text).toContain(kindsText()) // generated from ACTION_KINDS, never typed by hand
    expect(r.text).toContain('ado-workitem-update {org, project, id, parent?')
    for (const kind of THREAD_KINDS()) expect(r.text).toContain(`${kind} {${ACTION_KINDS[kind as ActionKind]}}`)
  }
})

test('a pair of old-link positions that repeats is refused (it would remove whatever moved into the slot)', () => {
  const c = checkAction({ kind: 'ado-workitem-update', params: { ...P, id: 100, parent: 400, parentFrom: [200, 300], parentAt: [3, 3], parentRev: 7 } })
  expect(c.ok).toBe(false)
})
