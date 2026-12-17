// 1.0.56 (flow of ado-workitem-relation; the pure logic is in adorelation.test.ts). Based on the 1.0.52 parent flow spec: ado-workitem-update {parent}: re-parent through an approved action. The desk READS the item (relations, rev) and the new parent first, refuses a missing item, a loop and a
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
type Wi = { type: string; rev?: number; parents?: number[]; related?: number[] }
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
      const relations = [{ rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/x' }, ...(w.related ?? []).map(p => ({ rel: 'System.LinkTypes.Related', url: `https://dev.azure.com/acme/_apis/wit/workItems/${p}` })), ...(w.parents ?? []).map(p => ({ rel: REV, url: `https://dev.azure.com/acme/_apis/wit/workItems/${p}` }))]
      return { exitCode: 0, stdout: JSON.stringify({ id: Number(m[1]), rev: w.rev ?? 7, fields: { 'System.WorkItemType': w.type, 'System.Title': `title ${m[1]}`, 'System.TeamProject': 'Shop App' }, relations }) }
    }
    const data = /data-binary = "(.*)"/.exec(c.stdin ?? '')?.[1]
    hits.push({ method, url, body: data === undefined ? null : JSON.parse(JSON.parse(`"${data}"`)) })
    return { exitCode: 0, stdout: JSON.stringify({ id: 1, url: 'https://dev.azure.com/acme/_apis/x/1' }) }
  }
  const told: string[] = []
  const ask = (params: Record<string, unknown>) => addActionRequest(h.host, 't5', { kind: 'ado-workitem-relation', params: { ...P, ...params }, why: 'the user asked for it' })
  const go = async (id: string) => {
    expect((await answerAction(h.host, id, 'approve', 'pane')).ok).toBe(true)
    return approveAction(h.host, id, async (_t: string, text: string) => void told.push(text))
  }
  return { h, hits, reads, ask, go }
}

const TREE: Record<number, Wi | null> = {
  100: { type: 'Task', parents: [200] },
  101: { type: 'Task', parents: [] },
  200: { type: 'User Story', parents: [] },
  400: { type: 'User Story', parents: [] },
}

test('a Related link: read first, ONE question naming both items, nothing written before the answer, then ONE patch', { timeoutMs: 20_000 }, async () => {
  const w = world({ ...TREE, 102: { type: 'Bug' } })
  const r = await w.ask({ id: 100, type: 'related', target: 102 })
  expect(r.ok, r.text).toBe(true)
  expect(r.request!.text).toBe("Add Related link: #100 'title 100' (Task) <-> #102 'title 102' (Bug)")
  expect(questionOf(r.request!).question).toContain("#102 'title 102' (Bug)")
  expect(w.hits).toHaveLength(0)
  expect((await w.go(r.request!.id)).ok).toBe(true)
  expect(w.hits).toHaveLength(1)
  expect(w.hits[0]!.method).toBe('PATCH')
  expect(w.hits[0]!.body).toEqual([{ op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Related', url: 'https://dev.azure.com/acme/_apis/wit/workItems/102' } }])
})

test('a parent move needs replace; with it: test + remove + add in ONE patch, the question names old and new parent and says the iteration is not changed', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const no = await w.ask({ id: 100, type: 'parent', target: 400 })
  expect(no.ok).toBe(false)
  expect(no.text).toContain("#200 'title 200'")
  const r = await w.ask({ id: 100, type: 'parent', target: 400, replace: true })
  expect(r.ok, r.text).toBe(true)
  const q = questionOf(r.request!).question
  expect(q).toContain("Remove old parent link: #200 'title 200'")
  expect(q).toContain("under #400 'title 400'")
  expect(q).toContain('NOT changed')
  await w.go(r.request!.id)
  expect(w.hits[0]!.body).toEqual([
    { op: 'test', path: '/rev', value: 7 },
    { op: 'remove', path: '/relations/1' },
    { op: 'add', path: '/relations/-', value: { rel: REV, url: 'https://dev.azure.com/acme/_apis/wit/workItems/400' } },
  ])
})

test('already linked and a self link are refused before anything is shown; a forged relRead is overwritten', { timeoutMs: 20_000 }, async () => {
  const w = world({ ...TREE, 103: { type: 'Task', related: [101] } })
  const dup = await w.ask({ id: 103, type: 'related', target: 101 })
  expect(dup.ok).toBe(false)
  expect(dup.request).toBeUndefined()
  expect((await w.ask({ id: 101, type: 'related', target: 101 })).ok).toBe(false)
  const r = await w.ask({ id: 101, type: 'parent', target: 200, relRead: { rev: 1, at: [5], from: [9], names: ['a', 'b', 'c', 'd', 'e'] } })
  expect(r.request!.text).toContain('currently no parent')
})

test('it is always a question: no grant covers it, and it is never part of a batch', { timeoutMs: 20_000 }, async () => {
  const w = world(TREE)
  const b = await addActionRequest(w.h.host, 't5', { kind: 'batch', params: { items: [{ kind: 'ado-workitem-relation', params: { ...P, id: 101, type: 'related', target: 200 } }] }, why: 'x' })
  expect(b.ok).toBe(false)
  expect(standingEligible('ado-workitem-relation' as ActionKind, { ...P, id: 101, type: 'related', target: 200 })).toBe(false)
  expect(THREAD_KINDS()).toContain('ado-workitem-relation')
  expect(kindsText()).toContain('ado-workitem-relation')
})
