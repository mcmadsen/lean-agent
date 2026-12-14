// 1.0.52: the typed desk action git-branch-at (gitlocal.ts): a thread whose own permission check blocked `git switch -c` asks the DESK; the user answers the desk's one
// question, the DESK runs the git command itself. Params are checked, the folder must be a worktree registered to the asking thread, an existing branch is never touched,
// nothing is ever pushed, and the ask text never sends the user to a terminal. Canned git output ONLY. Synthetic names.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { ACTION_KINDS, addActionRequest, approveAction, bindAnswers, checkAction, questionOf, resetActions } from './deskactions'
import { resetLocks } from './threads'

const L = '/h/.lean-agent'
const WT = '/h/.lean-agent/worktrees/app/t5-fix'
const SHA = '0123456789abcdef0123456789abcdef01234567'
const GOOD = { dir: WT, branch: 'fix/probe-1', at: SHA }

function setup(o: { branches?: string[]; commits?: string[]; registry?: unknown; notWt?: boolean; fail?: boolean; filter?: boolean; other?: boolean } = {}) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  h.clock.t = 1_000_000
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0 } }))
  h.files.set(`${L}/worktrees.json`, JSON.stringify(o.registry ?? { 'app/t5-fix': { path: WT, repo: '/r/app', branch: 't5-fix', thread: 't5' } }))
  h.files.set(`${WT}/.git`, 'gitdir: x')
  const branches = new Set(o.branches ?? [])
  const commits = new Set(o.commits ?? [SHA])
  h.git.handler = a => {
    const s = a.slice(2).join(' ').replace(/^(-c \S+ )+/, '')
    if (s.includes('--show-toplevel')) return o.notWt ? { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' } : { exitCode: 0, stdout: `${a[1]}\n` }
    if (s.includes('--git-common-dir')) return { exitCode: 0, stdout: (o.other ? '/other/.git' : '/r/app/.git') + '\n' }
    if (s.startsWith('config --get-regexp')) return o.filter ? { exitCode: 0, stdout: 'filter.x.smudge cat\n' } : { exitCode: 1, stdout: '' }
    if (s.startsWith('check-ref-format --branch')) return { exitCode: /\s\./.test(s) || s.includes('..') ? 1 : 0, stdout: '' }
    if (s.startsWith('show-ref --verify')) return { exitCode: branches.has(a[a.length - 1]!.replace('refs/heads/', '')) ? 0 : 1, stdout: '' }
    if (s.startsWith('rev-parse --verify')) {
      const want = a[a.length - 1]!.replace('^{commit}', '')
      const hit = [...commits].find(c => c.startsWith(want))
      return hit ? { exitCode: 0, stdout: hit + '\n' } : { exitCode: 128, stdout: '', stderr: 'fatal: Needed a single revision' }
    }
    if (s.startsWith('switch') || s.startsWith('branch')) return o.fail ? { exitCode: 128, stdout: '', stderr: 'fatal: boom' } : { exitCode: 0, stdout: '' }
    return { exitCode: 1, stdout: '' }
  }
  const told: string[] = []
  const tell = async (_t: string, text: string) => void told.push(text)
  const mutating = () => h.calls.map(c => c.argv.join(' ')).filter(c => /^git -C \S+ (?:-c \S+ )*(switch|branch|checkout|push|fetch|worktree|reset|clean|update-ref)\b/.test(c))
  return { h, host: h.host, told, tell, mutating }
}
type S = ReturnType<typeof setup>
const make = (s: S, params: Record<string, unknown>, thread = 't5') => addActionRequest(s.host, thread, { kind: 'git-branch-at', params, why: 'the fix needs its own branch' })
const approve = async (s: S, v: NonNullable<Awaited<ReturnType<typeof make>>['request']>) => {
  const q = questionOf(v)
  const qq = { question: q.question, options: q.options.map(o => ({ label: o.label, description: o.description })) }
  await bindAnswers(s.host, [qq], { [qq.question]: 'Approve' }, s.tell)
  return approveAction(s.host, v.id, s.tell)
}

test('git-branch-at is in the one table, a thread kind, and takes only dir, branch, at, checkout', () => {
  expect(Object.keys(ACTION_KINDS)).toContain('git-branch-at')
  expect(checkAction({ kind: 'git-branch-at', params: GOOD }).ok).toBe(true)
  expect(checkAction({ kind: 'git-branch-at', params: { ...GOOD, checkout: false } }).ok).toBe(true)
  const c = checkAction({ kind: 'git-branch-at', params: { ...GOOD, remote: 'origin' } })
  expect(c.ok).toBe(false)
  if (!c.ok) expect(c.text).toMatch(/unknown param/)
})

test('refused params: branch charset, sha shape, dir shape, push-like fields', () => {
  const bad: Record<string, unknown>[] = [
    { ...GOOD, branch: '' },
    { ...GOOD, branch: '-D' },
    { ...GOOD, branch: 'a b' },
    { ...GOOD, branch: 'a..b' },
    { ...GOOD, branch: 'a;rm -rf x' },
    { ...GOOD, branch: 'x.lock' },
    { ...GOOD, branch: 'x/' },
    { ...GOOD, branch: 'a$(x)' },
    { ...GOOD, at: 'main' },
    { ...GOOD, at: 'HEAD~1' },
    { ...GOOD, at: 'abc12' },
    { ...GOOD, at: '--force' },
    { ...GOOD, dir: 'relative/path' },
    { ...GOOD, dir: '/h/../etc' },
    { ...GOOD, dir: '' },
    { ...GOOD, checkout: 'yes' },
    { branch: 'x', at: SHA },
  ]
  for (const params of bad) expect(checkAction({ kind: 'git-branch-at', params }).ok, JSON.stringify(params)).toBe(false)
  expect(checkAction({ kind: 'batch', params: { items: [{ kind: 'git-branch-at', params: GOOD }] } }).ok).toBe(false)
})

test('a valid request is asked once at the desk: the text says a yes here is enough, pushes nothing, and sends nobody to a terminal or into the thread', async () => {
  const s = setup()
  const r = await make(s, GOOD)
  expect(r.ok, r.text).toBe(true)
  const q = questionOf(r.request!)
  const all = `${q.question}\n${q.options.map(o => o.description).join('\n')}`
  expect(all).toContain('fix/probe-1')
  expect(all).toContain(WT)
  expect(all).toMatch(/pushes nothing/)
  expect(all).toMatch(/yes here at the desk is enough/i)
  expect(all).not.toMatch(/terminal|run (it|the command) yourself|open t5|open the thread/i)
  expect(q.options.map(o => o.label)).toEqual(['Approve', 'Deny', 'Edit first']) // no standing grant for this kind
  expect(s.mutating()).toEqual([]) // nothing runs before the answer
})

test('Approve: the desk itself runs git switch -c at the verified full sha, and tells the thread; never a push', async () => {
  const s = setup()
  const r = await make(s, { ...GOOD, at: SHA.slice(0, 10) })
  const done = await approve(s, r.request!)
  expect(done.ok, done.text).toBe(true)
  const m = s.mutating()
  expect(m).toEqual([`git -C ${WT} -c core.hooksPath=/dev/null -c core.fsmonitor=false switch --no-track -c fix/probe-1 ${SHA}`])
  expect(s.h.calls.filter(c => c.argv[0] === 'git').map(c => c.argv.slice(3).join(' ')).join('\n')).not.toMatch(/\bpush\b|--force|\s-f\b|\s-D\b|\s-B\b|\s-C\b|\bfetch\b/)
  expect(done.text).toMatch(/fix\/probe-1/)
  expect(s.told.join('\n')).toMatch(/fix\/probe-1/)
})

test('checkout false creates the branch without switching to it', async () => {
  const s = setup()
  const r = await make(s, { ...GOOD, checkout: false })
  await approve(s, r.request!)
  expect(s.mutating()).toEqual([`git -C ${WT} -c core.hooksPath=/dev/null -c core.fsmonitor=false branch --no-track fix/probe-1 ${SHA}`])
})

test('Deny runs nothing', async () => {
  const s = setup()
  const r = await make(s, GOOD)
  const q = questionOf(r.request!)
  await bindAnswers(s.host, [{ question: q.question, options: q.options }], { [q.question]: 'Deny' }, s.tell)
  expect(s.mutating()).toEqual([])
})

test('refused before anything is shown: not a registered folder, another thread\'s worktree, not a worktree, existing branch, missing commit', async () => {
  const elsewhere = await make(setup(), { ...GOOD, dir: '/h/some/other/folder' })
  expect(elsewhere.ok).toBe(false)
  expect(elsewhere.text).toMatch(/not a worktree registered to t5/)
  const theirs = await make(setup({ registry: { 'app/t5-fix': { path: WT, repo: '/r/app', branch: 't5-fix', thread: 't9' } } }), GOOD)
  expect(theirs.ok).toBe(false)
  expect(theirs.text).toMatch(/not a worktree registered to t5/)
  const plain = await make(setup({ notWt: true }), GOOD)
  expect(plain.ok).toBe(false)
  expect(plain.text).toMatch(/not a git worktree/)
  const exists = setup({ branches: ['fix/probe-1'] })
  const e = await make(exists, GOOD)
  expect(e.ok).toBe(false)
  expect(e.text).toMatch(/already exists/)
  expect(exists.mutating()).toEqual([])
  const gone = await make(setup({ commits: [] }), GOOD)
  expect(gone.ok).toBe(false)
  expect(gone.text).toMatch(/no commit/)
  const desk = await make(setup(), GOOD, 't0')
  expect(desk.ok).toBe(false)
})

test('a branch that appears between the ask and the Approve is never overwritten', async () => {
  const s = setup()
  const r = await make(s, GOOD)
  const was = s.h.git.handler
  s.h.git.handler = (a, c) => (a.slice(2).join(' ').startsWith('show-ref --verify') ? { exitCode: 0, stdout: '' } : was(a, c))
  const done = await approve(s, r.request!)
  expect(done.ok).toBe(false)
  expect(s.mutating()).toEqual([])
})

test('a git failure is reported to the thread without pretending it worked', async () => {
  const s = setup({ fail: true })
  const r = await make(s, GOOD)
  const done = await approve(s, r.request!)
  expect(done.ok).toBe(false)
  expect(done.text).toMatch(/boom|failed/)
})

test('the card and the request carry the FULL sha, even when the thread gave an abbreviation', async () => {
  const s = setup()
  const r = await make(s, { ...GOOD, at: SHA.slice(0, 9) })
  expect(r.ok, r.text).toBe(true)
  expect(questionOf(r.request!).question).toContain(SHA)
  expect((r.request as unknown as { params?: { at?: string } }).params?.at ?? SHA).toBe(SHA)
})

test('hooks and fsmonitor of the thread-controlled repository never run; a configured git filter refuses the checkout but not checkout: false', async () => {
  const f = setup({ filter: true })
  const no = await make(f, GOOD)
  expect(no.ok).toBe(false)
  expect(no.text).toMatch(/filter/)
  const yes = await make(setup({ filter: true }), { ...GOOD, checkout: false })
  expect(yes.ok, yes.text).toBe(true)
  const s = setup()
  const r = await make(s, GOOD)
  await approve(s, r.request!)
  expect(s.h.calls.map(c => c.argv.join(' ')).filter(c => / switch /.test(c))[0]).toContain('-c core.hooksPath=/dev/null -c core.fsmonitor=false')
})

test('a folder that is now a worktree of another repository is refused', async () => {
  const r = await make(setup({ other: true }), GOOD)
  expect(r.ok).toBe(false)
  expect(r.text).toMatch(/not a worktree of the repository it was registered for/)
})
