// 1.0.56: ado-workitem-relation {id, type related | parent | child, target, replace?}: pure logic with injected reads (org-a, proj-a, ids 12 / 34 / 56 are made up).
import { expect, test } from 'claude-code/testing'
import { readRelation, relationPart } from './adorelation'
import { ACTION_KINDS, checkAction } from './deskactions'

const REV = 'System.LinkTypes.Hierarchy-Reverse'
const REL = 'System.LinkTypes.Related'
const FWD = 'System.LinkTypes.Hierarchy-Forward'
type Wi = { type: string; title?: string; rev?: number; project?: string; rels?: [string, number][] }
const world = (items: Record<number, Wi>, log: string[] = []) => async (url: string): Promise<unknown | null> => {
  const n = Number(/workitems\/(\d+)\?/i.exec(url)?.[1])
  log.push(url)
  const w = items[n]
  if (!w) return null
  return { id: n, rev: w.rev ?? 7, fields: { 'System.WorkItemType': w.type, 'System.Title': w.title ?? `title ${n}`, 'System.TeamProject': w.project ?? 'proj-a' }, relations: [{ rel: 'ArtifactLink', url: 'vstfs:///x' }, ...(w.rels ?? []).map(([rel, id]) => ({ rel, url: `https://dev.azure.com/org-a/_apis/wit/workItems/${id}` }))] }
}
const P = { org: 'org-a', project: 'proj-a' }
const run = async (items: Record<number, Wi>, p: Record<string, unknown>) => {
  const r = await readRelation(world(items), { ...P, ...p })
  if (!('params' in r)) return r
  const c = relationPart(r.params, 'org-a')
  return { read: r.params, part: c }
}

test('related add: one add op, rel Related, url on the same org, text names both items', async () => {
  const r: any = await run({ 12: { type: 'Task', title: 'Fix login' }, 34: { type: 'Bug', title: 'Login fails' } }, { id: 12, type: 'related', target: 34 })
  expect(r.part.ops).toEqual([{ op: 'add', path: '/relations/-', value: { rel: REL, url: 'https://dev.azure.com/org-a/_apis/wit/workItems/34' } }])
  expect(r.part.text).toBe("Add Related link: #12 'Fix login' (Task) <-> #34 'Login fails' (Bug)")
})
test('related already linked is a no-op; self, bad ids, bad type refused', async () => {
  const it = { 12: { type: 'Task', rels: [[REL, 34]] as [string, number][] }, 34: { type: 'Bug' } }
  expect(await run(it, { id: 12, type: 'related', target: 34 })).toHaveProperty('noop')
  for (const p of [{ id: 12, type: 'related', target: 12 }, { id: 0, type: 'related', target: 3 }, { id: 'x', type: 'related', target: 3 }, { id: 12, type: 'blocks', target: 34 }, { id: 12, type: 'related', target: 34, replace: true }]) expect(await run(it, p)).toHaveProperty('error')
})
test('a target in another project or an unreadable one is refused', async () => {
  expect(await run({ 12: { type: 'Task' }, 34: { type: 'Bug', project: 'proj-b' } }, { id: 12, type: 'related', target: 34 })).toHaveProperty('error')
  expect(await run({ 12: { type: 'Task' } }, { id: 12, type: 'related', target: 34 })).toHaveProperty('error')
})
test('parent add (no parent yet): test rev + add Hierarchy-Reverse', async () => {
  const r: any = await run({ 12: { type: 'Task', title: 'T', rev: 9 }, 56: { type: 'User Story', title: 'S' } }, { id: 12, type: 'parent', target: 56 })
  expect(r.part.ops).toEqual([{ op: 'test', path: '/rev', value: 9 }, { op: 'add', path: '/relations/-', value: { rel: REV, url: 'https://dev.azure.com/org-a/_apis/wit/workItems/56' } }])
  expect(r.part.text).toContain("Move #12 'T' (Task) under #56 'S' (User Story) (currently no parent)")
})
test('second parent without replace is refused naming the current parent', async () => {
  const r: any = await run({ 12: { type: 'Task', rels: [[REV, 40]] }, 40: { type: 'User Story', title: 'Old story' }, 56: { type: 'User Story' } }, { id: 12, type: 'parent', target: 56 })
  expect(r.error).toContain("#40 'Old story'")
  expect(r.error).toContain('replace: true')
})
test('parent replace: test + remove at the right index + add, in one patch; text names old and new, iteration untouched', async () => {
  const r: any = await run({ 12: { type: 'Task', title: 'T', rev: 3, rels: [[REL, 34], [REV, 40]] }, 40: { type: 'User Story', title: 'Old' }, 56: { type: 'User Story', title: 'New' } }, { id: 12, type: 'parent', target: 56, replace: true })
  // (index 0 is the ArtifactLink, 1 the Related, 2 the old parent)
  expect(r.part.ops).toEqual([{ op: 'test', path: '/rev', value: 3 }, { op: 'remove', path: '/relations/2' }, { op: 'add', path: '/relations/-', value: { rel: REV, url: 'https://dev.azure.com/org-a/_apis/wit/workItems/56' } }])
  expect(r.part.text).toContain("Remove old parent link: #40 'Old'")
  expect(r.part.text).toContain("Move #12 'T' (Task) under #56 'New' (User Story) (currently under #40 'Old')")
  expect(r.part.text).toContain('NOT changed')
})
test('parent replace with no existing parent just adds; the same parent is a no-op', async () => {
  const r: any = await run({ 12: { type: 'Task' }, 56: { type: 'User Story' } }, { id: 12, type: 'parent', target: 56, replace: true })
  expect(r.part.ops.map((o: any) => o.op)).toEqual(['test', 'add'])
  expect(await run({ 12: { type: 'Task', rels: [[REV, 56]] }, 56: { type: 'User Story' } }, { id: 12, type: 'parent', target: 56 })).toHaveProperty('noop')
})
test('a loop is refused (parent of an ancestor, child above its parent) and a bad type pair too', async () => {
  const items = { 12: { type: 'User Story', rels: [[REV, 40]] as [string, number][] }, 40: { type: 'Feature', rels: [[REV, 56]] as [string, number][] }, 56: { type: 'Epic' } }
  expect(((await run(items, { id: 56, type: 'parent', target: 12 })) as any).error).toContain('loop')
  expect(((await run(items, { id: 12, type: 'child', target: 56 })) as any).error).toContain('loop')
  expect(((await run({ 12: { type: 'Epic' }, 56: { type: 'Task' } }, { id: 12, type: 'parent', target: 56 })) as any).error).toContain('cannot be the parent')
})
test('child add: Hierarchy-Forward; a target that has a parent is refused naming it; already a child is a no-op', async () => {
  const r: any = await run({ 12: { type: 'User Story', title: 'S' }, 34: { type: 'Task', title: 'T' } }, { id: 12, type: 'child', target: 34 })
  expect(r.part.ops).toEqual([{ op: 'add', path: '/relations/-', value: { rel: FWD, url: 'https://dev.azure.com/org-a/_apis/wit/workItems/34' } }])
  expect(r.part.text).toBe("Add child: #34 'T' (Task) under #12 'S' (User Story)")
  expect(((await run({ 12: { type: 'User Story' }, 34: { type: 'Task', rels: [[REV, 40]] }, 40: { type: 'User Story', title: 'Other' } }, { id: 12, type: 'child', target: 34 })) as any).error).toContain("#40 'Other'")
  expect(await run({ 12: { type: 'User Story', rels: [[FWD, 34]] }, 34: { type: 'Task' } }, { id: 12, type: 'child', target: 34 })).toHaveProperty('noop')
})
test('the url never comes from the caller; relRead from a thread is refused or overwritten', async () => {
  const forged = { ...P, id: 12, type: 'parent', target: 56, relRead: { rev: 1, at: [], from: [], names: ['a', 'b', 'c', 'd'] } }
  expect(relationPart({ ...forged, relRead: undefined }, 'org-a')).toHaveProperty('error')
  const r: any = await readRelation(world({ 12: { type: 'Task', rev: 4 }, 56: { type: 'User Story' } }), forged)
  expect(r.params.relRead.rev).toBe(4)
  expect(relationPart({ ...forged, relRead: { rev: 1, at: [1], from: [], names: ['a', 'b', 'c', 'd'] } }, 'org-a')).toHaveProperty('error')
})
test('the kind is in the table; checkAction needs the desk read; no batch', () => {
  expect(Object.keys(ACTION_KINDS)).toContain('ado-workitem-relation')
  expect(checkAction({ kind: 'ado-workitem-relation', params: { ...P, id: 12, type: 'related', target: 34 } }).ok).toBe(false)
  const b = checkAction({ kind: 'batch', params: { items: [{ kind: 'ado-workitem-relation', params: { ...P, id: 12, type: 'related', target: 34 } }] } })
  expect(b.ok).toBe(false)
})
