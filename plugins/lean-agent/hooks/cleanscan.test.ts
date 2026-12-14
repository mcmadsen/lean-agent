// What the daily question counts (cleanscan.ts) and what a yes removes (runCleanup): the four groups by the rules that already exist, nothing weaker.
import { expect, test } from 'claude-code/testing'
import { addItem, resetMemory } from './memory'
import { runCleanup, scanCleanup, totalOf } from './cleanscan'
import { DAY, L, NOW, world } from './cleanworld'

type W = ReturnType<typeof world>
const DESK = { role: 'desk' as const, projects: ['acme'] }
// branches of /r/acme: `for-each-ref` answers the list below; `branch -d` is recorded, and refuses the ones named in `refuse`
function branches(w: W, rows: [string, string, string?][], refuse: string[] = []) {
  const base = w.h.git
  const orig = base.handler
  const deleted: string[][] = []
  base.handler = (a, c) => {
    const s = a.slice(2).join(' ')
    if (a[1] === '/r/acme' && s.startsWith('for-each-ref --format=%(refname:short)%09%(upstream:track)%09%(HEAD)')) return { exitCode: 0, stdout: rows.map(([n, t, head]) => `${n}\t${t}\t${head ?? ' '}`).join('\n') + '\n' }
    if (a[1] === '/r/acme' && a[2] === 'branch') { deleted.push(a.slice(2)); return refuse.includes(a[a.length - 1]!) ? { exitCode: 1, stdout: '', stderr: 'error: not fully merged' } : { exitCode: 0, stdout: '' } }
    return orig(a, c)
  }
  return deleted
}
const thread = (w: W, id: string, o: Record<string, unknown>) => w.h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'acme', sid: '', created: 1, lastWake: 0, delivered: 0, ...o }))
const reg = (w: W, add: Record<string, unknown>) => w.h.files.set(`${L}/worktrees.json`, JSON.stringify({ ...JSON.parse(w.h.files.get(`${L}/worktrees.json`) ?? '{}'), ...add }))

function build() {
  resetMemory()
  const w = world({
    wts: [{ name: 'safe', thread: 't9' }, { name: 'safe2', thread: 't9' }, { name: 'dirty', thread: 't9', dirty: 2 }, { name: 'open', thread: 't1' }],
    threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY }, t1: 'open' },
  })
  w.h.host.fs.write(`${L}/x`, '') // (touch: the fake fs is ready)
  return w
}

test('the four groups are counted by the existing rules: safe worktrees (not dirty, not an open thread\'s), gone-remote branches (not checked out, not main, not an open thread\'s), finished threads (a day), memory candidates', async () => {
  const w = build()
  const gone = branches(w, [['old-1', '[gone]'], ['old-2', '[gone]'], ['still', ''], ['main', '[gone]'], ['cur', '[gone]', '*'], ['safe', '[gone]'], ['mine', '[gone]'], ['theirs', '[gone]']])
  reg(w, { 'acme/mine': { path: '/nowhere', repo: '/r/acme', branch: 'mine', thread: 't1' }, 'acme/theirs': { path: '/nowhere2', repo: '/r/acme', branch: 'theirs', thread: 't9' } })
  thread(w, 't5', { state: 'open', finished: NOW - 2 * DAY })
  thread(w, 't6', { state: 'open', finished: NOW - 2 * 3_600_000 }) // finished two hours ago: not yet
  thread(w, 't7', { state: 'open', finished: NOW - 2 * DAY, keep: true }) // keeps its session on purpose
  thread(w, 't8', { state: 'closed', finished: NOW - 2 * DAY })
  thread(w, 't4', { state: 'open' }) // never finished
  w.h.files.set(`${L}/threads-live.json`, JSON.stringify({ v: 1, built: NOW, ids: { t1: 'open', t4: 'open', t5: 'open', t6: 'open', t7: 'open' } }))
  await addItem(w.h.host, '/h', { text: 'always run the contract tests before pushing', scope: 'thread:t9', source: 'desk' } as any, DESK)
  await addItem(w.h.host, '/h', { text: 'prefer squash merges for release work', scope: 'global', source: 'desk' } as any, DESK)
  const s = await scanCleanup(w.h.host, { forge: false })
  expect(s.worktrees.items.map(x => x.path.split('/').pop()).sort()).toEqual(['safe', 'safe2'])
  expect(s.branches.map(b => b.branch).sort()).toEqual(['old-1', 'old-2', 'theirs']) // not still (has a remote), main (a default), cur (checked out), safe (a worktree has it), mine (an open thread's)
  expect(s.threads).toEqual(['t5'])
  expect(s.memory.ids).toEqual(['m1'])
  expect(s.memory.counts).toMatchObject({ closed: 1 })
  expect(totalOf(s)).toBe(2 + 3 + 1 + 1)
  expect(gone).toEqual([]) // counting deletes nothing
  expect(w.removedCalls().length).toBe(0)
})

test('nothing to clean is a total of 0 (no question)', async () => {
  const w = world({ wts: [{ name: 'dirty', thread: 't9', dirty: 1 }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  branches(w, [['b', '']])
  expect(totalOf(await scanCleanup(w.h.host, { forge: false }))).toBe(0)
})

test('a yes removes only what was offered AND the rules still find: one safe worktree of two, never a branch that is not gone any more, git branch -d only', async () => {
  const w = build()
  const deleted = branches(w, [['old-1', '[gone]'], ['old-2', '[gone]'], ['old-3', '']], ['old-2'])
  const r = await runCleanup(w.h.host, {
    worktrees: [{ repo: '/r/acme', path: `${L}/worktrees/acme/safe` }, { repo: '/r/acme', path: `${L}/worktrees/acme/dirty` }], // the second is dirty: never safe
    branches: [{ repo: '/r/acme', branch: 'old-1' }, { repo: '/r/acme', branch: 'old-2' }, { repo: '/r/acme', branch: 'old-3' }, { repo: '/r/acme', branch: 'ghost' }],
  })
  expect(deleted).toEqual([['branch', '-d', '--', 'old-1'], ['branch', '-d', '--', 'old-2']]) // old-3 has a remote again, ghost does not exist
  expect(deleted.flat().some(x => x === '-D' || /force/.test(x))).toBe(false)
  expect(r.text).toContain('deleted 1 (old-1)')
  expect(r.text).toContain('kept 1')
  expect(r.text).toContain('2 no longer match')
  expect(r.ok).toBe(false) // a refusal is not a clean run
  const removedPaths = w.h.files
  expect([...removedPaths.keys()].some(k => k.startsWith(`${L}/worktrees/acme/safe/`))).toBe(false) // safe is gone from the disk
  expect([...removedPaths.keys()].some(k => k.startsWith(`${L}/worktrees/acme/safe2/`))).toBe(true) // safe2 was not offered: it stays
  expect([...removedPaths.keys()].some(k => k.startsWith(`${L}/worktrees/acme/dirty/`))).toBe(true)
  expect(r.text).toContain('removed 1 worktree')
})

test('nothing offered, nothing done', async () => {
  const w = build()
  expect((await runCleanup(w.h.host, {})).text).toBe('nothing to do')
  expect(w.removedCalls().length).toBe(0)
})
