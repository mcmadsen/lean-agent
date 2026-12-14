// Removing a worktree in steps that can be resumed (worktreeremove.ts): no 30 s limit, no half-removed worktree left in place.
//   1 check (listed, linked not main, not locked, nothing uncommitted)  2 move to a sibling `.removing-<name>-<n>` (a rename: the worktree is gone from
//   its place at once)  3 remove the IGNORED folders of the moved one (long, resumable)  4 `git worktree remove` of it, never --force  5 verify: `git worktree list` no longer names it and the folder is gone. A step that does not finish says so and the next call resumes it.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { EMPTY_MS, TRASH, removeWorktree, removeWorktrees, resumeRemovals } from './worktreeremove'

const REPO = '/r/acme'
const WT = '/h/.lean-agent/worktrees/acme/feat-x'

type Opt = { dirty?: string; statusFails?: boolean; locked?: boolean; moveFails?: boolean; emptyTimesOut?: boolean; removeFails?: boolean; other?: string[] }
function mk(o: Opt = {}) {
  const h = fakeHost(null)
  const listed = new Set<string>([WT, ...(o.other ?? [])])
  for (const p of listed) { h.files.set(`${p}/.git`, 'gitdir: x'); h.files.set(`${p}/src/a.ts`, 'x'); h.files.set(`${p}/node_modules/p/i.js`, 'x') }
  const log: string[] = []
  const timeouts: Record<string, number | undefined> = {}
  const emptyCalls: string[] = []
  let emptyHang = !!o.emptyTimesOut
  h.git.handler = a => {
    const dir = a[1]
    const s = a.slice(2).join(' ')
    log.push(`${dir} ${s}`)
    if (s === 'worktree list --porcelain') return { exitCode: 0, stdout: `worktree ${REPO}\nHEAD abc\nbranch refs/heads/main\n\n` + [...listed].map(p => `worktree ${p}\nHEAD abc\nbranch refs/heads/feat${o.locked && p === WT ? '\nlocked' : ''}\n`).join('\n') }
    if (s.startsWith('status --porcelain')) return o.statusFails ? { exitCode: 128, stdout: '', stderr: 'fatal: index' } : { exitCode: 0, stdout: o.dirty && dir === WT ? o.dirty : '' }
    if (a[2] === 'worktree' && a[3] === 'move') {
      if (o.moveFails) return { exitCode: 128, stdout: '', stderr: 'fatal: cannot move' }
      const [from, to] = [a[4]!, a[5]!]
      listed.delete(from); listed.add(to)
      for (const k of [...h.files.keys()]) if (k.startsWith(from + '/')) { h.files.set(to + k.slice(from.length), h.files.get(k)!); h.files.delete(k) }
      return { exitCode: 0, stdout: '' }
    }
    if (s.startsWith('ls-files --others --ignored')) return { exitCode: 0, stdout: 'node_modules/\n' }
    if (a[2] === 'worktree' && a[3] === 'remove') {
      const p = a[a.length - 1]!
      if (o.removeFails) return { exitCode: 128, stdout: '', stderr: 'fatal: nope' }
      for (const k of [...h.files.keys()]) if (k === p || k.startsWith(p + '/')) h.files.delete(k)
      listed.delete(p)
      return { exitCode: 0, stdout: '' }
    }
    return { exitCode: 0, stdout: '' }
  }
  // `rm -rf -- <trash>/node_modules`: removes it; when hanging, half of it goes and the call runs out of time (the process throws, as a killed one does)
  const realRun = h.host.process.run
  h.host.process.run = async (argv: string[], init?: any) => {
    if (argv[0] === 'rm') {
      emptyCalls.push(argv.slice(3).join(' '))
      timeouts.empty = init?.timeoutMs
      if (emptyHang) { const ks = [...h.files.keys()].filter(k => k.includes('/node_modules/')); if (ks[0]) h.files.delete(ks[0]); throw new Error('timed out') }
    }
    return realRun(argv, init)
  }
  return { h, listed, log, timeouts, emptyCalls, hang: (v: boolean) => { emptyHang = v } }
}
const exists = (w: ReturnType<typeof mk>, p: string) => [...w.h.files.keys()].some(k => k === p || k.startsWith(p + '/'))

test('the steps in order; the long step has its own long limit, never 30 s; the worktree is gone from git and from the disk', async () => {
  const w = mk()
  const r = await removeWorktree(w.h.host, REPO, WT)
  expect(r).toMatchObject({ ok: true, state: 'removed', path: WT })
  const cmds = w.log.filter(l => !l.endsWith('worktree list --porcelain'))
  expect(cmds[0]).toContain('status --porcelain')
  expect(cmds[1]).toMatch(new RegExp(`^${REPO} worktree move ${WT} ${WT.replace('feat-x', '')}${TRASH.replace('.', '\\.')}feat-x-`))
  expect(cmds[2]).toContain('status --porcelain') // again, on the moved folder, right before anything is deleted
  expect(cmds[3]).toContain('ls-files --others --ignored')
  expect(cmds[4]).toMatch(/worktree remove \/h.*\.removing-feat-x-/)
  expect(w.log.some(l => /--force|\s-f(\s|$)/.test(l))).toBe(false) // never --force
  expect(w.timeouts.empty).toBe(EMPTY_MS) // the ignored folders went with their own long limit
  expect(EMPTY_MS).toBeGreaterThan(30_000)
  expect(w.listed.size).toBe(0) // `git worktree list` no longer names it
  expect(exists(w, WT)).toBe(false) // and the folder is gone
  expect([...w.h.files.keys()].some(k => k.includes(TRASH))).toBe(false)
  expect(r.text).toContain('removed')
})

test('uncommitted work or a check that cannot answer: kept, nothing moved, never forced', async () => {
  const d = mk({ dirty: ' M src/a.ts\n' })
  const r = await removeWorktree(d.h.host, REPO, WT)
  expect(r).toMatchObject({ ok: false, state: 'kept' })
  expect(r.text).toContain('uncommitted')
  expect(exists(d, WT)).toBe(true)
  expect(d.log.some(l => /worktree (move|remove)/.test(l))).toBe(false)
  const s = mk({ statusFails: true })
  const r2 = await removeWorktree(s.h.host, REPO, WT)
  expect(r2).toMatchObject({ ok: false, state: 'kept' })
  expect(s.log.some(l => /worktree (move|remove)/.test(l))).toBe(false)
})

test('the main checkout, a locked worktree and a folder git does not list are refused before anything is touched', async () => {
  const w = mk({ locked: true })
  expect((await removeWorktree(w.h.host, REPO, WT)).state).toBe('kept')
  expect((await removeWorktree(w.h.host, REPO, REPO)).state).toBe('kept')
  expect((await removeWorktree(w.h.host, REPO, '/somewhere/else')).state).toBe('kept')
  expect(w.log.some(l => /worktree (move|remove)/.test(l))).toBe(false)
  expect(exists(w, WT)).toBe(true)
})

test('a failing move leaves the worktree exactly where it was', async () => {
  const w = mk({ moveFails: true })
  const r = await removeWorktree(w.h.host, REPO, WT)
  expect(r).toMatchObject({ ok: false, state: 'failed' })
  expect(w.listed.has(WT)).toBe(true)
  expect(exists(w, WT)).toBe(true)
  expect(w.emptyCalls).toEqual([])
})

test('emptying that runs out of time is reported as UNFINISHED, the worktree is not in its place any more, and the next call resumes it', async () => {
  const w = mk({ emptyTimesOut: true })
  const r = await removeWorktree(w.h.host, REPO, WT)
  expect(r).toMatchObject({ ok: false, state: 'unfinished' })
  expect(r.text).toContain('resumes')
  expect(exists(w, WT)).toBe(false) // nothing half-removed stands at the old path
  const left = [...w.listed].filter(p => p.includes(TRASH))
  expect(left.length).toBe(1)
  expect(w.log.some(l => /worktree remove/.test(l))).toBe(false) // not claimed removed
  w.hang(false)
  const res = await resumeRemovals(w.h.host, REPO)
  expect(res.map(x => x.state)).toEqual(['removed'])
  expect(w.listed.size).toBe(0)
  expect([...w.h.files.keys()].some(k => k.includes(TRASH))).toBe(false)
})

test('a removal that git refuses at the end is not ok, and verify says what is left', async () => {
  const w = mk({ removeFails: true })
  const r = await removeWorktree(w.h.host, REPO, WT)
  expect(r).toMatchObject({ ok: false, state: 'unfinished' })
  expect(r.text).toContain(TRASH)
  expect(r.text).toContain('nothing is forced')
})

test('resume touches only worktrees git lists whose name carries the marker; a lookalike folder git does not list is left alone', async () => {
  const keep = '/h/.lean-agent/worktrees/acme/real-work'
  const w = mk({ other: [keep] })
  w.h.files.set(`/h/.lean-agent/worktrees/acme/${TRASH}ghost-1/.git`, 'x') // marker name, but git does not list it
  w.h.files.set(`/h/.lean-agent/worktrees/acme/${TRASH}ghost-1/src/a.ts`, 'x')
  const res = await resumeRemovals(w.h.host, REPO)
  expect(res).toEqual([])
  expect(exists(w, keep)).toBe(true)
  expect(exists(w, WT)).toBe(true)
  expect(w.h.files.has(`/h/.lean-agent/worktrees/acme/${TRASH}ghost-1/src/a.ts`)).toBe(true)
})

test('removeWorktrees: one worktree that fails does not stop the others; the answer counts each state', async () => {
  const second = '/h/.lean-agent/worktrees/acme/feat-y'
  const w = mk({ other: [second], dirty: ' M a\n' }) // WT and second: dirty applies to WT only
  const r = await removeWorktrees(w.h.host, [{ repo: REPO, path: WT }, { repo: REPO, path: second }])
  expect(r.map(x => [x.path, x.state])).toEqual([[WT, 'kept'], [second, 'removed']])
  expect(w.listed.has(WT)).toBe(true)
  expect(w.listed.has(second)).toBe(false)
})
