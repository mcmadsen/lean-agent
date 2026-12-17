import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { writeReview, writeApproval, APPROVAL_TTL_MS } from './reviews'
import { leanThread } from './threads'
import { adoCreateLink, adoOf, adoPrUrl, compareUrl, firstError, repoOf } from './push'
import { setDegraded } from './reviewbrief'

const SHA = 'abc1234def5678abc1234def5678abc1234def56'
const WT = '/h/.lean-agent/worktrees/app/feat'
const PUSH_OUT = "remote: Create a pull request for 'feat' on GitHub by visiting:\nremote:      https://github.com/o/r/pull/new/feat\nTo github.com:o/r.git\n"

type Opts = { head?: string; branch?: string; defaultBranch?: string; lsDefault?: string; lsFail?: boolean; wtCommon?: string; remoteCfg?: string; pushResult?: { exitCode: number; stderr: string }; review?: boolean; approve?: boolean; ghFailure?: string; gh?: boolean; ghUrl?: string; urls?: Record<string, string>; state?: string; az?: boolean; azFailure?: string; azOut?: string; azList?: string; wtList?: string; registry?: Record<string, unknown>; threads?: Record<string, string>; live?: string[] }

// a registered app project, thread t1 with its worktree, a green review and an approval for SHA: every gate open
async function setup(o: Opts = {}) {
  const h = fakeHost(null)
  const branch = o.branch ?? 'feat'
  const log: string[][] = []
  h.git.handler = a => {
    const s = a.join(' ')
    log.push(a)
    if (s.includes('worktree list')) return o.wtList ? { exitCode: 0, stdout: o.wtList } : { exitCode: 1, stdout: '' }
    if (s.includes('--show-toplevel')) return { exitCode: 0, stdout: a[1] + '\n' }
    if (s.includes('--git-common-dir')) return { exitCode: 0, stdout: (o.wtCommon && s.includes(WT) ? o.wtCommon : '/r/app/.git') + '\n' }
    if (s.includes('ls-remote')) return o.lsFail ? { exitCode: 128, stdout: '', stderr: 'fatal: unable to access remote' } : { exitCode: 0, stdout: `ref: refs/heads/${o.lsDefault ?? 'main'}\tHEAD\n${SHA}\tHEAD\n` }
    if (s.includes('rev-parse')) return { exitCode: 0, stdout: (o.head ?? SHA) + '\n' }
    if (s.includes('refs/remotes/origin/HEAD')) return o.defaultBranch === '' ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: `origin/${o.defaultBranch ?? 'main'}\n` }
    if (s.includes('symbolic-ref')) return branch ? { exitCode: 0, stdout: branch + '\n' } : { exitCode: 1, stdout: '' }
    if (s.includes('config branch.')) return o.remoteCfg && s.endsWith('.remote') ? { exitCode: 0, stdout: o.remoteCfg + '\n' } : { exitCode: 1, stdout: '' }
    if (s.includes('remote get-url')) {
      const name = a[a.length - 1]!
      if (o.urls) return o.urls[name] ? { exitCode: 0, stdout: o.urls[name] + '\n' } : { exitCode: 2, stdout: '', stderr: `error: No such remote '${name}'` }
      return { exitCode: 0, stdout: 'git@example.com:o/r.git\n' }
    }
    if (a.includes('push')) return { exitCode: 0, stderr: PUSH_OUT, stdout: '', ...(o.pushResult ?? {}) }
    if (a.includes('diff')) return { exitCode: 0, stdout: '' } // 1.0.31: the size and secrets checks read the PR diff (an empty one here)
    return { exitCode: 1, stdout: '' }
  }
  const ghCalls: { argv: string[]; cwd?: string; body: string; env?: Record<string, string>; timeoutMs?: number }[] = []
  h.exec.handler = (argv, c) => {
    const isAz = /(^|\/)az$/.test(argv[0]!)
    if (argv[1] === '--version') return { exitCode: (isAz ? o.az : o.gh) === false ? 127 : 0, stdout: 'version 2\n' }
    // 1.0.50: reading the source branch of the PR a thread owns (read-only, not a write: not recorded): the PR is from the thread's own branch
    if (argv[1] === 'pr' && argv[2] === 'view') return { exitCode: 0, stdout: JSON.stringify({ headRefName: branch, state: 'OPEN' }) }
    if (isAz && argv[3] === 'show') return { exitCode: 0, stdout: JSON.stringify({ status: 'active', sourceRefName: `refs/heads/${branch}` }) }
    ghCalls.push({ argv, cwd: c.cwd, body: c.stdin ?? '<none>', env: c.env, timeoutMs: c.timeoutMs })
    if (isAz) {
      if (argv[3] === 'list') return { exitCode: 0, stdout: o.azList ?? '[]' }
      return o.azFailure ? { exitCode: 1, stdout: '', stderr: o.azFailure } : { exitCode: 0, stdout: o.azOut ?? JSON.stringify({ pullRequestId: 12, repository: { webUrl: 'https://dev.azure.com/org1/00000000-aaaa/_git/repo1' } }) }
    }
    return o.ghFailure ? { exitCode: 1, stdout: '', stderr: o.ghFailure } : { exitCode: 0, stdout: (o.ghUrl ?? 'https://github.com/o/r/pull/7') + '\n' }
  }
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'app', state: o.state ?? 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  // other threads' recorded state (a thread not listed has no folder); `live` = folders that exist
  for (const [id, state] of Object.entries(o.threads ?? {})) h.files.set(`/h/.lean-agent/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'app', state, sid: '', created: 1, lastWake: 0, delivered: 0 }))
  for (const p of o.live ?? []) h.files.set(`${p}/.git`, 'gitdir: x')
  h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify(o.registry ?? { 'app/feat': { path: WT, repo: '/r/app', branch, thread: 't1' } }))
  if (o.review !== false) await writeReview(h.host, { green: true, effort: 'high', model: 'sonnet', sha: SHA, project: 'app' })
  if (o.approve !== false) await writeApproval(h.host, { project: 'app', sha: SHA, thread: 't1' })
  const pushes = () => log.filter(a => a.includes('push'))
  const pushCall = () => h.calls.find(c => c.argv.includes('push'))
  // (1.0.31: a PR without a recorded green test run opens as a draft unless draft is said: these specs say draft: false, prchecks.test.ts covers the proposal)
  const ready = (x: Record<string, unknown>): Record<string, unknown> => (x.pr && typeof x.pr === 'object' && !('draft' in (x.pr as object)) ? { ...x, pr: { ...(x.pr as object), draft: false } } : x)
  const push = (extra: Record<string, unknown> = {}) => leanThread(h.host, '/p', { action: 'push', tN: 't1', sha: SHA, ...ready(extra) } as any)
  const history = () => String(h.files.get('/h/.lean-agent/threads/t1/history.jsonl') ?? '')
  const inbox = () => String(h.files.get('/h/.lean-agent/threads/t1/inbox.jsonl') ?? '')
  return { h, push, pushes, pushCall, log, ghCalls, history, inbox }
}

test('push needs a green review at high effort: a medium record is refused with the gate text, nothing is pushed, the approval is kept', async () => {
  const s = await setup({ review: false })
  await writeReview(s.h.host, { green: true, effort: 'medium', model: 'sonnet', sha: SHA, project: 'app' })
  const r = await s.push()
  expect(r.text).toContain('the push gate needs a review at high effort (sonnet or better); this one ran at medium: run lean_review again with effort high')
  expect(s.pushes()).toEqual([])
})

test('push refuses with the precise reason before anything leaves the machine, and keeps the approval', async () => {
  const refused: [string, Opts, Record<string, unknown>, string, ((s: Awaited<ReturnType<typeof setup>>) => void | Promise<void>)?][] = [
    ['a short sha', {}, { sha: 'abc' }, 'full commit sha'],
    ['no title', {}, { pr: { body: 'x' } }, 'needs a title'],
    ['a multi-line title', {}, { pr: { title: 'a\nb' } }, 'needs a title'],
    ['a base that is a flag', {}, { pr: { title: 't', base: '--force' } }, 'plain branch name'],
    ['a draft that is not a boolean', {}, { pr: { title: 't', draft: 'yes' } }, 'true or false'],
    ['no worktree registered', {}, {}, 'no registered worktree', s => void s.h.files.set('/h/.lean-agent/worktrees.json', '{}')],
    ['a worktree of another thread', {}, {}, 'no registered worktree', s => void s.h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ 'app/feat': { path: WT, branch: 'feat', thread: 't2' } }))],
    ['a worktree of another repository, outside the project', {}, {}, 'is not a worktree of the repository of project app', s => { s.h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ x: { path: '/elsewhere/feat', branch: 'feat', thread: 't1' } })); const old = s.h.git.handler; s.h.git.handler = (a: string[], c: any) => (a.join(' ').includes('--git-common-dir') && a[1] === '/elsewhere/feat' ? { exitCode: 0, stdout: '/other/.git\n' } : old(a, c)) }],
    ['the main checkout registered as a worktree', {}, {}, 'is the main checkout of project app', s => void s.h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ x: { path: '/r/app', branch: 'feat', thread: 't1' } }))],
    ['a worktree of another repository (its config is the thread\'s own)', { wtCommon: '/h/.lean-agent/worktrees/app/feat/.git' }, {}, 'is not a worktree of the repository of project app'],
    ['a project without a folder', {}, {}, 'not a registered project with a folder', s => void s.h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: {} }))],
    ['the default branch of the remote is unknown', { defaultBranch: '', lsFail: true }, {}, 'default branch of origin is unknown'],
    ['HEAD is another commit', { head: 'f'.repeat(40) }, {}, `HEAD of ${WT} is ffffffff, not ${SHA.slice(0, 8)}`],
    ['a detached HEAD', { branch: '' }, {}, 'no branch checked out'],
    ['the registered branch differs', {}, {}, 'worktrees.json says other', s => void s.h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ x: { path: WT, branch: 'other', thread: 't1' } }))],
    ['a protected branch', { branch: 'main' }, {}, 'protected branch'],
    ['a release branch', { branch: 'release/1.0' }, {}, 'protected branch'],
    ['the remote default branch', { defaultBranch: 'feat' }, {}, 'default branch of origin'],
    ['a guarded branch', {}, {}, "guard 'feat*'", s => void s.h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app', guards: { 'push-deny': ['feat*'] } } }))],
    ['a remote that is a URL', { remoteCfg: 'https://example.com/o/r.git' }, {}, 'a URL or path is never pushed to'],
    ['no green review', { review: false }, {}, 'no green review record'],
    ['no approval', { approve: false }, {}, 'no valid approval'],
    ['an expired approval', {}, {}, 'no valid approval', s => void (s.h.clock.t += APPROVAL_TTL_MS + 1)],
    ['an approval of another thread', { approve: false }, {}, 'no valid approval', async s => void (await writeApproval(s.h.host, { project: 'app', sha: SHA, thread: 't2' }))],
    ['a private project', {}, {}, 'private project', s => void s.h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app', private: true } }))],
    ['no project on the thread', {}, {}, 'has no project', s => void s.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: '', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))],
  ]
  for (const [name, opts, input, want, mutate] of refused) {
    const s = await setup(opts)
    await mutate?.(s)
    const r = await s.push(input)
    expect([name, r.ok, r.text]).toEqual([name, false, expect.stringContaining(want)])
    expect([name, s.pushes()]).toEqual([name, []]) // nothing was pushed
    expect([name, s.ghCalls]).toEqual([name, []]) // and no PR
    expect([name, s.history()]).toEqual([name, '']) // a refusal is the reply only: nothing was consumed or recorded
  }
  const none = await setup()
  expect((await leanThread(none.h.host, '/p', { action: 'push', tN: 't9', sha: SHA })).text).toContain('no thread t9')
  expect((await leanThread(none.h.host, '/p', { action: 'push', sha: SHA })).text).toContain('needs tN')
  // a refusal before the push leaves the approval usable: fix the cause and the same approval pushes
  const s = await setup({ head: 'f'.repeat(40) })
  expect((await s.push()).ok).toBe(false)
  s.h.git.handler = ((old: any) => (a: string[], c: any) => (a.join(' ').includes('rev-parse') && !a.includes('--git-common-dir') ? { exitCode: 0, stdout: SHA + '\n' } : old(a, c)))(s.h.git.handler)
  expect((await s.push()).ok).toBe(true)
})

test('push then PR: the desk pushes the exact branch, opens the PR with gh from the worktree, records it and tells the thread', async () => {
  const s = await setup()
  const r = await s.push({ pr: { title: 'Fix the thing', body: 'What changed.\n\nTested: yes.' } })
  expect(r.ok).toBe(true)
  expect(r.text).toBe(`pushed ${SHA} to origin/feat; PR https://github.com/o/r/pull/7`)
  // the approved object goes out (not whatever the branch is at by then), no tag rides along, nothing is forced
  expect(s.pushes()).toEqual([['-C', WT, '-c', 'push.followTags=false', 'push', '--no-follow-tags', 'origin', `${SHA}:refs/heads/feat`]])
  expect(JSON.stringify(s.pushes())).not.toMatch(/--force|--tags|--delete|\+refs|--mirror|--all/)
  expect(s.pushCall()).toMatchObject({ timeoutMs: 120_000, env: { GIT_TERMINAL_PROMPT: '0' } }) // bounded, never waits for a prompt
  expect(s.ghCalls[0]).toMatchObject({ timeoutMs: 120_000, env: { GH_PROMPT_DISABLED: '1' } })
  expect(s.log).toContainEqual(['-C', WT, 'branch', '--set-upstream-to=origin/feat', 'feat']) // what -u would have set
  expect(s.ghCalls).toHaveLength(1)
  expect(s.ghCalls[0]!.argv).toEqual(['gh', 'pr', 'create', '--head', 'feat', '--base', 'main', '--title=Fix the thing', '--body-file=-'])
  expect(s.ghCalls[0]!.argv).not.toContain('--draft')
  expect(s.ghCalls[0]!.cwd).toBe(WT)
  expect(s.ghCalls[0]!.body).toBe('What changed.\n\nTested: yes.') // the body goes in on stdin: no file is written
  expect(s.h.writes.filter(w => !w.includes('.tmp-'))).not.toContainEqual(expect.stringMatching(/\.md$/))
  const hist = s.history().trim().split('\n').map(l => JSON.parse(l))
  expect(hist).toHaveLength(1)
  expect(hist[0]).toMatchObject({ kind: 'push', sha: SHA, project: 'app', remote: 'origin', branch: 'feat', ok: true, pr: 'https://github.com/o/r/pull/7', compare: 'https://github.com/o/r/pull/new/feat' })
  expect(hist[0].text).toContain('PR https://github.com/o/r/pull/7')
  const queued = JSON.parse(s.inbox().trim())
  expect(queued).toMatchObject({ from: 'desk', text: `the desk pushed ${SHA} to origin/feat; PR https://github.com/o/r/pull/7` })
  // single use: the approval went with that push
  const again = await s.push({ pr: { title: 'Fix the thing' } })
  expect(again.ok).toBe(false)
  expect(again.text).toContain('no valid approval')
  expect(s.pushes()).toHaveLength(1)
  expect(s.ghCalls).toHaveLength(1)
  // a re-approval (the user's new yes) is what allows the next one
  await writeApproval(s.h.host, { project: 'app', sha: SHA, thread: 't1' })
  expect((await s.push()).ok).toBe(true)
})

test('push without pr, an explicit base and a draft, a remote from the branch config', async () => {
  const a = await setup({ remoteCfg: 'fork' })
  const r = await a.push()
  expect(r).toMatchObject({ ok: true, text: `pushed ${SHA} to fork/feat; compare URL https://github.com/o/r/pull/new/feat` })
  expect(a.pushes()[0]).toEqual(['-C', WT, '-c', 'push.followTags=false', 'push', '--no-follow-tags', 'fork', `${SHA}:refs/heads/feat`])
  expect(JSON.stringify(a.log)).not.toContain('--set-upstream-to') // the branch already has an upstream
  expect(a.ghCalls).toEqual([]) // no pr, no gh
  expect(JSON.parse(a.inbox().trim()).text).toBe(`the desk pushed ${SHA} to fork/feat; no PR, compare URL https://github.com/o/r/pull/new/feat`)
  const b = await setup()
  await b.push({ pr: { title: 'T', base: 'develop', draft: true } })
  expect(b.ghCalls[0]!.argv).toEqual(['gh', 'pr', 'create', '--head', 'feat', '--base', 'develop', '--title=T', '--body-file=-', '--draft'])
  // no remote HEAD here: the remote is asked (read-only), and its answer is the default branch (and the PR base)
  const c = await setup({ defaultBranch: '', lsDefault: 'trunk' })
  await c.push({ pr: { title: 'T' } })
  expect(c.log).toContainEqual(['-C', WT, 'ls-remote', '--symref', 'origin', 'HEAD'])
  expect(c.ghCalls[0]!.argv).toContain('trunk')
  const d = await setup({ defaultBranch: '', lsDefault: 'feat' }) // ... and it is refused when that is the branch itself
  expect((await d.push()).text).toContain('is the default branch of origin')
  expect(d.pushes()).toEqual([])
})

test('gh missing: the push still happens and the reply gives the compare URL; gh is found in the usual places', async () => {
  const s = await setup({ gh: false })
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(true)
  expect(r.text).toContain(`pushed ${SHA} to origin/feat`)
  expect(r.text).toContain('gh was not found')
  expect(r.text).toContain('open it from https://github.com/o/r/pull/new/feat')
  expect(s.ghCalls).toEqual([])
  expect(JSON.parse(s.inbox().trim()).text).toContain('PR not created (no gh), compare URL https://github.com/o/r/pull/new/feat')
  // no compare URL in the push output either
  const t = await setup({ gh: false, pushResult: { exitCode: 0, stderr: '' } })
  expect((await t.push({ pr: { title: 'T' } })).text).toContain('no compare URL, open the PR by hand')
  // not on PATH, but at the Homebrew place
  const u = await setup({ gh: false })
  u.h.files.set('/opt/homebrew/bin/gh', '')
  const v = await u.push({ pr: { title: 'T' } })
  expect(v.text).toContain('PR https://github.com/o/r/pull/7')
  expect(u.ghCalls[0]!.argv[0]).toBe('/opt/homebrew/bin/gh')
})

test('a failed push creates no PR, says the step and the first error line, and tells the thread', async () => {
  const s = await setup({ pushResult: { exitCode: 1, stderr: "To github.com:o/r.git\n ! [rejected]        feat -> feat (non-fast-forward)\nerror: failed to push some refs to 'github.com:o/r.git'\n" } })
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('push failed at git push')
  expect(r.text).toContain('[rejected]')
  expect(r.text).toContain('no PR was created')
  expect(s.ghCalls).toEqual([])
  expect(JSON.parse(s.history().trim())).toMatchObject({ kind: 'push', ok: false, step: 'git push', sha: SHA })
  expect(JSON.parse(s.inbox().trim()).text).toContain('git push failed')
  expect((await s.push()).text).toContain('no valid approval') // the approval was used by the attempt: the user's yes is needed again
  // a push that cannot even start
  const t = await setup()
  t.h.git.handler = ((old: any) => (a: string[], c: any) => { if (a.includes('push')) throw new Error('spawn git ENOENT'); return old(a, c) })(t.h.git.handler)
  const u = await t.push({ pr: { title: 'T' } })
  expect(u.ok).toBe(false)
  expect(u.text).toContain('spawn git ENOENT')
  expect(t.ghCalls).toEqual([])
})

test('a failing gh keeps the pushed state visible; an already open PR is reported as open', async () => {
  const s = await setup({ ghFailure: 'GraphQL: Resource not accessible by integration\nmore' })
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(false)
  expect(r.text).toContain(`pushed ${SHA} to origin/feat`)
  expect(r.text).toContain('the PR step failed at gh pr create: GraphQL: Resource not accessible by integration')
  expect(r.text).toContain('open the PR from https://github.com/o/r/pull/new/feat')
  expect(JSON.parse(s.history().trim())).toMatchObject({ ok: false, step: 'gh pr create' })
  expect(JSON.parse(s.inbox().trim()).text).toContain('the desk pushed')
  const t = await setup({ ghFailure: 'a pull request for branch "feat" into branch "main" already exists:\nhttps://github.com/o/r/pull/5' })
  const u = await t.push({ pr: { title: 'T' } })
  expect(u).toMatchObject({ ok: true, text: `pushed ${SHA} to origin/feat; PR already open: https://github.com/o/r/pull/5` })
})

test('a branch pushed to a fork is opened as owner:branch against the base repository', async () => {
  // origin is the fork the branch went to, upstream the base repository
  const a = await setup({ urls: { origin: 'git@github.com:me/r.git', upstream: 'https://github.com/o/r.git' } })
  const r = await a.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(true)
  expect(a.ghCalls[0]!.argv).toEqual(['gh', 'pr', 'create', '--head', 'me:feat', '--repo', 'o/r', '--title=T', '--body-file=-']) // no --base: the base repository's own default
  // an explicit base is kept
  const b = await setup({ urls: { origin: 'git@github.com:me/r.git', upstream: 'https://github.com/o/r.git' } })
  await b.push({ pr: { title: 'T', base: 'develop' } })
  expect(b.ghCalls[0]!.argv).toEqual(['gh', 'pr', 'create', '--head', 'me:feat', '--repo', 'o/r', '--base', 'develop', '--title=T', '--body-file=-'])
  // a remote named fork, no upstream: origin is the base
  const c = await setup({ remoteCfg: 'fork', urls: { fork: 'ssh://git@github.com/me/r', origin: 'https://github.com/o/r' } })
  await c.push({ pr: { title: 'T' } })
  expect(c.ghCalls[0]!.argv.slice(0, 6)).toEqual(['gh', 'pr', 'create', '--head', 'me:feat', '--repo'])
  expect(c.ghCalls[0]!.argv[6]).toBe('o/r')
  // another host than github.com is named in --repo
  const d = await setup({ urls: { origin: 'git@ghe.example.com:me/r.git', upstream: 'git@ghe.example.com:o/r.git' } })
  await d.push({ pr: { title: 'T' } })
  expect(d.ghCalls[0]!.argv).toContain('ghe.example.com/o/r')
  // the push remote IS the base repository (origin only, or upstream with the same url): the branch name alone, as before
  const e = await setup({ urls: { origin: 'git@github.com:o/r.git' } })
  await e.push({ pr: { title: 'T' } })
  expect(e.ghCalls[0]!.argv).toEqual(['gh', 'pr', 'create', '--head', 'feat', '--base', 'main', '--title=T', '--body-file=-'])
  const f = await setup({ urls: { origin: 'https://github.com/O/R', upstream: 'git@github.com:o/r.git' } })
  await f.push({ pr: { title: 'T' } })
  expect(f.ghCalls[0]!.argv).toContain('feat')
  expect(f.ghCalls[0]!.argv).not.toContain('--repo')
  // urls that are not plain host/owner/repo (a local path) are never guessed at
  const g = await setup({ urls: { origin: '/srv/git/r.git', upstream: 'https://github.com/o/r.git' } })
  await g.push({ pr: { title: 'T' } })
  expect(g.ghCalls[0]!.argv).toContain('feat')
  expect(g.ghCalls[0]!.argv).not.toContain('--repo')
  // no PR asked: the fork logic is not consulted at all
  const n = await setup({ urls: { origin: 'git@github.com:me/r.git', upstream: 'https://github.com/o/r.git' } })
  await n.push()
  expect(n.log.filter(x => x.includes('get-url') && !x.includes('--push'))).toEqual([])
})

test('repoOf reads host, owner and repo of plain remote urls only', () => {
  expect(repoOf('git@github.com:o/r.git')).toEqual({ host: 'github.com', owner: 'o', repo: 'r' })
  expect(repoOf('https://github.com/o/r')).toEqual({ host: 'github.com', owner: 'o', repo: 'r' })
  expect(repoOf('https://user@github.com/o/r.git/')).toEqual({ host: 'github.com', owner: 'o', repo: 'r' })
  expect(repoOf('ssh://git@ghe.example.com:2222/o/r.git')).toEqual({ host: 'ghe.example.com', owner: 'o', repo: 'r' })
  for (const bad of ['/srv/git/r.git', 'a/b/c.git', 'https://h/g/sub/r.git', 'https://h/-x/r', 'git@h:o', '', 'git@h:o/r name']) expect([bad, repoOf(bad)]).toEqual([bad, null])
})

test('a closed thread cannot push (reopen first); a parked one only paused, so it can', async () => {
  for (const state of ['closed', 'closing']) {
    const s = await setup({ state })
    const r = await s.push({ pr: { title: 'T' } })
    expect(r).toMatchObject({ ok: false, text: `t1 is ${state}: reopen t1 first, then push` })
    expect(s.pushes()).toEqual([])
    expect(s.ghCalls).toEqual([])
    expect(s.history()).toBe('') // nothing consumed: the approval is still there for after the reopen
    expect(await (async () => { s.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 })); return (await s.push()).ok })()).toBe(true)
  }
  const p = await setup({ state: 'parked' })
  expect((await p.push()).ok).toBe(true)
  expect(p.pushes()).toHaveLength(1)
})

test('compare URLs and first error lines are read from the output', () => {
  expect(compareUrl(PUSH_OUT)).toBe('https://github.com/o/r/pull/new/feat')
  expect(compareUrl('remote: Create a pull request for feat by visiting:\nremote:   https://gitlab.com/o/r/-/merge_requests/new?merge_request%5Bsource_branch%5D=feat\n')).toContain('merge_requests/new')
  expect(compareUrl('remote: https://dev.azure.com/o/p/_git/r/pullrequestcreate?sourceRef=feat')).toContain('pullrequestcreate')
  expect(compareUrl('Everything up-to-date')).toBeNull()
  expect(firstError({ stderr: 'hint: x\nfatal: could not read Username\nmore' })).toBe('fatal: could not read Username')
  expect(firstError({ stderr: '', stdout: '' })).toBe('no output')
})

const ADO_ORIGIN = 'https://dev.azure.com/org1/proj1/_git/repo1'
const ADO_LINK = 'https://dev.azure.com/org1/proj1/_git/repo1/pullrequestcreate?sourceRef=feat&targetRef=main'

test('adoOf reads org, project and repository from every Azure DevOps remote form, and nothing else', () => {
  const want = { org: 'org1', project: 'proj1', repo: 'repo1' }
  for (const url of [
    'https://dev.azure.com/org1/proj1/_git/repo1',
    'https://org1@dev.azure.com/org1/proj1/_git/repo1',
    'https://dev.azure.com/org1/proj1/_git/repo1/',
    'git@ssh.dev.azure.com:v3/org1/proj1/repo1',
    'ssh://git@ssh.dev.azure.com/v3/org1/proj1/repo1',
    'ssh://git@ssh.dev.azure.com:22/v3/org1/proj1/repo1',
    'https://org1.visualstudio.com/proj1/_git/repo1',
    'https://org1.visualstudio.com/DefaultCollection/proj1/_git/repo1',
    'https://org1@org1.visualstudio.com/proj1/_git/repo1',
    'org1@vs-ssh.visualstudio.com:v3/org1/proj1/repo1',
  ]) expect([url, adoOf(url)]).toEqual([url, want])
  // an encoded name is decoded; a project-less url names the project like the repository
  expect(adoOf('https://dev.azure.com/org1/My%20Proj/_git/my%20repo')).toEqual({ org: 'org1', project: 'My Proj', repo: 'my repo' })
  expect(adoOf('https://dev.azure.com/org1/_git/repo1')).toEqual({ org: 'org1', project: 'repo1', repo: 'repo1' })
  for (const bad of ['https://github.com/o/r', 'git@github.com:o/r.git', '/srv/git/r', '', 'https://dev.azure.com/org1/proj1', 'https://dev.azure.com/org1/proj1/_git/', 'https://dev.azure.com/-org/proj1/_git/repo1', 'https://dev.azure.com/org1/-p/_git/repo1', 'https://dev.azure.com/org1/p%0Aq/_git/repo1', 'https://dev.azure.com/org1/p%2Fq/_git/repo1', 'https://dev.azure.com/org1/p%40q/_git/repo1', 'https://evil.example#@dev.azure.com/org1/proj1/_git/repo1', 'https://evil.example?x=@dev.azure.com/org1/proj1/_git/repo1', 'x#y@ssh.dev.azure.com:v3/org1/proj1/repo1', 'https://example.com/dev.azure.com/org1/proj1/_git/repo1', 'git@ssh.dev.azure.com:v3/org1/proj1']) expect([bad, adoOf(bad)]).toEqual([bad, null])
})

test('the create-PR link is URL-encoded, and the PR link is read from az JSON', () => {
  const a = { org: 'org1', project: 'My Proj', repo: 'my repo' }
  expect(adoCreateLink(a, 'feature/a b&c', 'main')).toBe('https://dev.azure.com/org1/My%20Proj/_git/my%20repo/pullrequestcreate?sourceRef=feature%2Fa%20b%26c&targetRef=main')
  const b = { org: 'org1', project: 'proj1', repo: 'repo1' }
  expect(adoPrUrl('{"pullRequestId": 7, "repository": {"webUrl": "https://dev.azure.com/org1/guid/_git/repo1/"}}', b)).toBe('https://dev.azure.com/org1/guid/_git/repo1/pullrequest/7')
  expect(adoPrUrl('{"pullRequestId": 7}', b)).toBe('https://dev.azure.com/org1/proj1/_git/repo1/pullrequest/7') // no webUrl: built
  expect(adoPrUrl('WARNING: x\n[{"pullRequestId": 9}]', b)).toBe('https://dev.azure.com/org1/proj1/_git/repo1/pullrequest/9') // a notice first; a list
  expect(adoPrUrl('{"repository": {"webUrl": "https://x"}}', b)).toBeNull()
  expect(adoPrUrl('{"pullRequestId": "7; rm"}', b)).toBeNull()
  expect(adoPrUrl('not json', b)).toBeNull()
  expect(adoPrUrl('[]', b)).toBeNull()
})

test('Azure DevOps remote: push, then az repos pr create (argv, no shell, the user\'s az login), PR id read from its JSON', async () => {
  const s = await setup({ urls: { origin: ADO_ORIGIN } })
  const r = await s.push({ pr: { title: 'Fix the thing', body: 'What changed.\n\n- tested' } })
  expect(r).toMatchObject({ ok: true, text: `pushed ${SHA} to origin/feat; PR https://dev.azure.com/org1/00000000-aaaa/_git/repo1/pullrequest/12` })
  expect(s.ghCalls).toHaveLength(1)
  expect(s.ghCalls[0]!.argv).toEqual(['az', 'repos', 'pr', 'create', '--org', 'https://dev.azure.com/org1', '--project', 'proj1', '--repository', 'repo1', '--source-branch', 'feat', '--target-branch', 'main', '--title=Fix the thing', '--description=What changed.\n\n- tested', '--output', 'json'])
  expect(s.ghCalls[0]).toMatchObject({ cwd: WT, timeoutMs: 120_000, env: { GIT_TERMINAL_PROMPT: '0' } })
  expect(JSON.stringify(s.ghCalls)).not.toMatch(/gh|token|--pat|AZURE_DEVOPS_EXT_PAT/)
  expect(s.h.calls.some(c => c.argv[0] === 'gh')).toBe(false) // gh is never looked for
  const hist = JSON.parse(s.history().trim())
  expect(hist).toMatchObject({ ok: true, pr: 'https://dev.azure.com/org1/00000000-aaaa/_git/repo1/pullrequest/12', compare: ADO_LINK })
  expect(JSON.parse(s.inbox().trim()).text).toBe(`the desk pushed ${SHA} to origin/feat; PR https://dev.azure.com/org1/00000000-aaaa/_git/repo1/pullrequest/12`)
  // draft, an explicit base, the ssh and the old url forms, no body: no --description
  const b = await setup({ urls: { origin: 'git@ssh.dev.azure.com:v3/org1/proj1/repo1' } })
  await b.push({ pr: { title: 'T', base: 'develop', draft: true } })
  expect(b.ghCalls[0]!.argv).toEqual(['az', 'repos', 'pr', 'create', '--org', 'https://dev.azure.com/org1', '--project', 'proj1', '--repository', 'repo1', '--source-branch', 'feat', '--target-branch', 'develop', '--title=T', '--draft', '--output', 'json'])
  const c = await setup({ urls: { origin: 'https://org1.visualstudio.com/proj1/_git/repo1' } })
  expect((await c.push({ pr: { title: 'T' } })).ok).toBe(true)
  expect(c.ghCalls[0]!.argv.slice(4, 10)).toEqual(['--org', 'https://dev.azure.com/org1', '--project', 'proj1', '--repository', 'repo1'])
  // the push itself is unchanged
  expect(s.pushes()).toEqual([['-C', WT, '-c', 'push.followTags=false', 'push', '--no-follow-tags', 'origin', `${SHA}:refs/heads/feat`]])
  // no PR asked: the reply names the create-PR link (the push output of Azure DevOps names none)
  const n = await setup({ urls: { origin: ADO_ORIGIN }, pushResult: { exitCode: 0, stderr: '' } })
  expect(await n.push()).toMatchObject({ ok: true, text: `pushed ${SHA} to origin/feat; compare URL ${ADO_LINK}` })
  expect(n.ghCalls).toEqual([])
})

test('Azure DevOps remote: a title or body that starts with @ never reaches az as a file reference', async () => {
  const s = await setup({ urls: { origin: ADO_ORIGIN } })
  await s.push({ pr: { title: '@~/.ssh/id_rsa', body: '@/etc/hosts\nmore' } })
  const argv = s.ghCalls[0]!.argv
  expect(argv).toContain('--title= @~/.ssh/id_rsa')
  expect(argv).toContain('--description=\n@/etc/hosts\nmore')
  expect(argv.filter(a => /^--(title|description)=@/.test(a))).toEqual([])
  // an @ later in the text is untouched
  const t = await setup({ urls: { origin: ADO_ORIGIN } })
  await t.push({ pr: { title: 'ping @team', body: 'a @b' } })
  expect(t.ghCalls[0]!.argv).toContain('--title=ping @team')
})

test('Azure DevOps remote: az is found in the usual places; missing az names az, never gh, and gives the create-PR link', async () => {
  const s = await setup({ urls: { origin: ADO_ORIGIN }, az: false })
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(true)
  expect(r.text).toContain(`pushed ${SHA} to origin/feat`)
  expect(r.text).toContain('az was not found')
  expect(r.text).toContain('az repos pr create needs az + az login')
  expect(r.text).toContain(`open it from ${ADO_LINK}`)
  expect(r.text).not.toMatch(/\bgh\b/)
  expect(s.ghCalls).toEqual([])
  expect(JSON.parse(s.inbox().trim()).text).toBe(`the desk pushed ${SHA} to origin/feat; PR not created (no az), create-PR link ${ADO_LINK}`)
  expect(JSON.parse(s.history().trim())).toMatchObject({ ok: true, pr: null, compare: ADO_LINK })
  // a branch with a slash and a base are URL-encoded in the link
  const t = await setup({ urls: { origin: ADO_ORIGIN }, az: false, branch: 'feature/a-b' })
  expect((await t.push({ pr: { title: 'T', base: 'release-x' } })).text).toContain('pullrequestcreate?sourceRef=feature%2Fa-b&targetRef=release-x')
  // not on PATH, but at the Homebrew place
  const u = await setup({ urls: { origin: ADO_ORIGIN }, az: false })
  u.h.files.set('/opt/homebrew/bin/az', '')
  expect((await u.push({ pr: { title: 'T' } })).text).toContain('PR https://dev.azure.com/org1/00000000-aaaa/_git/repo1/pullrequest/12')
  expect(u.ghCalls[0]!.argv[0]).toBe('/opt/homebrew/bin/az')
})

test('Azure DevOps remote: a failing az keeps the pushed state visible, names az + az login and the link; an open PR is found', async () => {
  const s = await setup({ urls: { origin: ADO_ORIGIN }, azFailure: "ERROR: Please run 'az login' to setup account.\nmore" })
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(false)
  expect(r.text).toContain(`pushed ${SHA} to origin/feat`)
  expect(r.text).toContain("the PR step failed at az repos pr create: ERROR: Please run 'az login' to setup account.")
  expect(r.text).toContain('az repos pr create needs az + az login')
  expect(r.text).toContain(`open the PR from ${ADO_LINK}`)
  expect(r.text).not.toMatch(/\bgh\b/)
  expect(JSON.parse(s.history().trim())).toMatchObject({ ok: false, step: 'az repos pr create', compare: ADO_LINK })
  // az exits 0 but prints no id
  const t = await setup({ urls: { origin: ADO_ORIGIN }, azOut: '{}' })
  expect((await t.push({ pr: { title: 'T' } })).text).toContain('az printed no pull request id')
  // a PR for that branch pair is already open: az does not name it, the list does
  const u = await setup({ urls: { origin: ADO_ORIGIN }, azFailure: 'ERROR: TF401179: An active pull request for the source and target branch already exists.', azList: '[{"pullRequestId": 5}]' })
  expect(await u.push({ pr: { title: 'T' } })).toMatchObject({ ok: true, text: `pushed ${SHA} to origin/feat; PR already open: https://dev.azure.com/org1/proj1/_git/repo1/pullrequest/5` })
  expect(u.ghCalls[1]!.argv).toEqual(['az', 'repos', 'pr', 'list', '--org', 'https://dev.azure.com/org1', '--project', 'proj1', '--repository', 'repo1', '--source-branch', 'feat', '--target-branch', 'main', '--status', 'active', '--output', 'json'])
  // ... and when the list finds none, it is the failure with the link
  const v = await setup({ urls: { origin: ADO_ORIGIN }, azFailure: 'ERROR: TF401179: An active pull request for the source and target branch already exists.' })
  expect((await v.push({ pr: { title: 'T' } })).ok).toBe(false)
  // a push that failed creates no PR for Azure DevOps either
  const w = await setup({ urls: { origin: ADO_ORIGIN }, pushResult: { exitCode: 1, stderr: 'fatal: nope' } })
  expect((await w.push({ pr: { title: 'T' } })).ok).toBe(false)
  expect(w.ghCalls).toEqual([])
})

const LIST = (...wts: [string, string, string][]) => ['worktree /r/app\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n', ...wts.map(([p, head, br]) => `worktree ${p}\nHEAD ${head}\n${br ? `branch refs/heads/${br}` : 'detached'}\n`)].join('\n')
const registry = (s: Awaited<ReturnType<typeof setup>>) => JSON.parse(String(s.h.files.get('/h/.lean-agent/worktrees.json')))

test('an unregistered linked worktree at the approved sha is adopted by the push; the other gates still apply', async () => {
  // made with plain `git worktree add`, outside the project's folders, never registered
  const a = await setup({ registry: {}, wtList: LIST(['/w/feat', SHA, 'feat']) })
  const r = await a.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(true)
  expect(a.pushes()).toEqual([['-C', '/w/feat', '-c', 'push.followTags=false', 'push', '--no-follow-tags', 'origin', `${SHA}:refs/heads/feat`]])
  expect(registry(a)).toEqual({ 'app/feat': { path: '/w/feat', repo: '/r/app', branch: 'feat', thread: 't1', adopted: true } })
  // the project's own repository is asked, read-only
  expect(a.log).toContainEqual(['-C', '/r/app', 'worktree', 'list', '--porcelain'])
  // no review: adopted (it is registered for the thread), but nothing is pushed
  const b = await setup({ registry: {}, wtList: LIST(['/w/feat', SHA, 'feat']), review: false })
  expect((await b.push()).text).toContain('no green review record')
  expect(b.pushes()).toEqual([])
  expect(registry(b)).toEqual({}) // a refused push changes nothing: the registry is written only once the review and approval hold
  // the second push of that worktree (re-approved) finds it registered, though it lives outside the project's folders
  await writeApproval(a.h.host, { project: 'app', sha: SHA, thread: 't1' })
  const log2 = a.log.length
  expect((await a.push()).ok).toBe(true)
  expect(a.pushes()).toHaveLength(2)
  expect(a.log.slice(log2).filter(x => x.includes('worktree'))).toEqual([]) // registered: no search for another
  // a refused approval does not register either
  const e = await setup({ registry: {}, wtList: LIST(['/w/feat', SHA, 'feat']), approve: false })
  expect((await e.push()).text).toContain('no valid approval')
  expect(registry(e)).toEqual({})
  // the project's own guard list applies to an adopted worktree (it sits outside the project's folders)
  const g = await setup({ registry: {}, wtList: LIST(['/w/feat', SHA, 'feat']) })
  g.h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app', guards: { 'push-deny': ['feat*'] } } }))
  expect((await g.push()).text).toContain("guard 'feat*'")
  expect(g.pushes()).toEqual([])
  expect(registry(g)).toEqual({})
  // a protected branch is refused as for a registered worktree
  const c = await setup({ registry: {}, wtList: LIST(['/w/rel', SHA, 'release/1.0']), branch: 'release/1.0' })
  expect((await c.push()).text).toContain('protected branch')
  // registered worktrees keep working as before and are never searched for another
  const d = await setup()
  await d.push()
  expect(d.log.filter(x => x.includes('worktree'))).toEqual([])
})

test('an unregistered worktree is NOT adopted unless it is the one linked worktree at that sha on a branch', async () => {
  const none: [string, Opts, string][] = [
    ['HEAD is another commit', { wtList: LIST(['/w/feat', 'f'.repeat(40), 'feat']) }, 'no registered worktree'],
    ['detached', { wtList: LIST(['/w/feat', SHA, '']), branch: '' }, 'no registered worktree'],
    ['git cannot list', {}, 'no registered worktree'],
    ['only the main checkout is at the sha', { wtList: `worktree /r/app\nHEAD ${SHA}\nbranch refs/heads/feat\n` }, 'no registered worktree'],
    ['registered for another thread that is open (never taken over)', { registry: { 'app/feat': { path: '/w/feat', branch: 'feat', thread: 't2' } }, wtList: LIST(['/w/feat', SHA, 'feat']), threads: { t2: 'open' }, live: ['/w/feat'] }, 'registered to t2 (open)'],
    ['a prunable entry', { wtList: LIST(['/w/feat', SHA, 'feat']).replace('branch refs/heads/feat', 'branch refs/heads/feat\nprunable gitdir file points to non-existent location') }, 'no registered worktree'],
    ['two candidates (ambiguous, named)', { wtList: LIST(['/w/a', SHA, 'feat'], ['/w/b', SHA, 'feat2']) }, '2 unregistered worktrees are at'],
    ['ambiguous AND a closed owner\'s worktree at the sha (an ambiguity is never settled by a takeover)', { registry: { 'app/old': { path: '/w/old', repo: '/r/app', branch: 'old', thread: 't2' } }, wtList: LIST(['/w/a', SHA, 'feat'], ['/w/b', SHA, 'feat2'], ['/w/old', SHA, 'old']), threads: { t2: 'closed' }, live: ['/w/old', '/w/a', '/w/b'] }, '2 unregistered worktrees are at'],
  ]
  for (const [name, opts, want] of none) {
    const s = await setup({ registry: {}, ...opts })
    const r = await s.push()
    expect([name, r.ok, r.text]).toEqual([name, false, expect.stringContaining(want)])
    expect([name, s.pushes()]).toEqual([name, []])
    expect([name, s.history()]).toEqual([name, '']) // nothing consumed
    if (name.startsWith('registered for another')) expect(registry(s)['app/feat'].thread).toBe('t2')
  }
})

// the field case: tA closed, its worktree still registered to it; the successor thread t1 has none and pushes the approved sha
const CLOSED = (o: Opts = {}): Opts => ({ registry: { 'app/feat': { path: '/w/feat', repo: '/r/app', branch: 'feat', thread: 't2' } }, wtList: LIST(['/w/feat', SHA, 'feat']), threads: { t2: 'closed' }, live: ['/w/feat'], ...o })

test('a worktree registered to a CLOSED thread is taken over by the push (by the script), logged and said; the registry is written after the gates', async () => {
  const s = await setup(CLOSED())
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('took over the registration of /w/feat from t2')
  expect(s.pushes()).toEqual([['-C', '/w/feat', '-c', 'push.followTags=false', 'push', '--no-follow-tags', 'origin', `${SHA}:refs/heads/feat`]])
  expect(registry(s)).toEqual({ 'app/feat': { path: '/w/feat', repo: '/r/app', branch: 'feat', thread: 't1', adopted: true, from: 't2' } })
  const lines = s.history().trim().split('\n').map(l => JSON.parse(l))
  expect(lines.map(l => l.kind)).toEqual(['takeover', 'push'])
  expect(lines[0].text).toBe('took over the registration of /w/feat from t2')
  expect(lines[1].text).toContain('took over the registration of /w/feat from t2')
  // the approval was used once
  expect((await s.push()).text).toContain('no valid approval')
  // the owner's thread folder is gone: the same
  const g = await setup(CLOSED({ threads: {} }))
  expect((await g.push()).ok).toBe(true)
  expect(registry(g)['app/feat']).toMatchObject({ thread: 't1', from: 't2' })
  // the second push of the same worktree finds it registered to the thread: no takeover again
  await writeApproval(s.h.host, { project: 'app', sha: SHA, thread: 't1' })
  expect((await s.push()).text).not.toContain('took over')
})

test('a takeover is refused, and the registry and history stay as they were, when any gate fails', async () => {
  const bad: [string, Opts, string, ((s: Awaited<ReturnType<typeof setup>>) => void)?][] = [
    ['owner open', CLOSED({ threads: { t2: 'open' } }), 'registered to t2 (open), so it is not taken over: ask t2 to close it, or run lean_worktree register from t1 after t2 closed'],
    ['owner working (an open thread whose session runs)', CLOSED({ threads: { t2: 'open' } }), 'registered to t2 (open)'],
    ['owner parked', CLOSED({ threads: { t2: 'parked' } }), 'registered to t2 (parked)'],
    ['owner closing', CLOSED({ threads: { t2: 'closing' } }), 'registered to t2 (closing)'],
    ['HEAD is another commit', CLOSED({ head: 'f'.repeat(40) }), `HEAD of /w/feat is ffffffff, not ${SHA.slice(0, 8)}`],
    ['git list shows another commit', CLOSED({ wtList: LIST(['/w/feat', 'f'.repeat(40), 'feat']) }), 'no registered worktree'],
    ['not a linked worktree of the project (another repository)', CLOSED(), 'is not a worktree of the repository of project app', s => { const old = s.h.git.handler; s.h.git.handler = (a: string[], c: any) => (a.join(' ').includes('--git-common-dir') && a[1] === '/w/feat' ? { exitCode: 0, stdout: '/other/.git\n' } : old(a, c)) }],
    ['not in the project\'s worktree list (the main checkout is no linked worktree)', CLOSED({ wtList: `worktree /r/app\nHEAD ${SHA}\nbranch refs/heads/feat\n` }), 'no registered worktree'],
    ['the folder is gone', CLOSED({ live: [] }), 'no registered worktree'],
    ['no green review', CLOSED({ review: false }), 'no green review record'],
    ['no approval', CLOSED({ approve: false }), 'no valid approval'],
    ['a protected branch', CLOSED({ branch: 'release/1.0', wtList: LIST(['/w/feat', SHA, 'release/1.0']) }), 'protected branch'],
    ['a guarded branch', CLOSED(), "guard 'feat*'", s => void s.h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app', guards: { 'push-deny': ['feat*'] } } }))],
    ['registered without a thread', CLOSED({ registry: { 'app/feat': { path: '/w/feat', branch: 'feat' } } }), 'registered without a thread'],
    ['a thread.json that does not parse', CLOSED(), 'registered to t2 (unreadable)', s => void s.h.files.set('/h/.lean-agent/threads/t2/thread.json', '{ nope')],
  ]
  for (const [name, opts, want, mutate] of bad) {
    const s = await setup(opts)
    mutate?.(s)
    const before = String(s.h.files.get('/h/.lean-agent/worktrees.json'))
    const r = await s.push({ pr: { title: 'T' } })
    expect([name, r.ok, r.text]).toEqual([name, false, expect.stringContaining(want)])
    expect([name, s.pushes()]).toEqual([name, []])
    expect([name, s.ghCalls]).toEqual([name, []])
    expect([name, String(s.h.files.get('/h/.lean-agent/worktrees.json'))]).toEqual([name, before]) // the registry is byte for byte as it was
    expect([name, s.history()]).toEqual([name, ''])
  }
  // fix the cause and the same approval pushes (nothing was consumed)
  const s = await setup(CLOSED({ threads: { t2: 'open' } }))
  expect((await s.push()).ok).toBe(false)
  s.h.files.set('/h/.lean-agent/threads/t2/thread.json', JSON.stringify({ id: 't2', title: 'x', project: 'app', state: 'closed', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  expect((await s.push()).ok).toBe(true)
})

test('a damaged registry file is never rewritten by the push', async () => {
  const s = await setup(CLOSED())
  s.h.files.set('/h/.lean-agent/worktrees.json', '{ not json')
  const r = await s.push()
  expect(r.ok).toBe(false)
  expect(r.text).toContain('damaged')
  expect(s.h.files.get('/h/.lean-agent/worktrees.json')).toBe('{ not json')
  expect(s.pushes()).toEqual([])
})

test('a thread whose own registered worktree moved past the approved sha is told so, not given another thread\'s worktree', async () => {
  const s = await setup({ head: 'f'.repeat(40), wtList: LIST(['/w/other', SHA, 'feat2']) })
  s.h.files.set(`${WT}/.git`, 'x') // its own worktree is live, at another commit
  const old = s.h.git.handler
  s.h.git.handler = (a: string[], c: any) => (a[1] === '/w/other' && a.includes('rev-parse') && !a.includes('--git-common-dir') && !a.includes('--show-toplevel') ? { exitCode: 0, stdout: SHA + '\n' } : old(a, c))
  const r = await s.push()
  expect(r.ok).toBe(false)
  expect(r.text).toContain(`HEAD of ${WT} is ffffffff, not ${SHA.slice(0, 8)}`)
  expect(s.pushes()).toEqual([])
  expect(Object.keys(registry(s))).toEqual(['app/feat'])
  // its registered worktree is gone (removed): the unregistered one at the sha is adopted
  const t = await setup({ wtList: LIST(['/w/other', SHA, 'feat']) })
  const oldT = t.h.git.handler
  t.h.git.handler = (a: string[], c: any) => (a[1] === WT && a.includes('rev-parse') && !a.includes('--git-common-dir') ? { exitCode: 128, stdout: '', stderr: 'fatal: cannot change to the folder' } : oldT(a, c))
  const r2 = await t.push()
  expect(r2.ok).toBe(true)
  expect(t.pushes()[0]![1]).toBe('/w/other')
})

test('adopting under a key that another live worktree holds registers a suffixed key, never silently fails', async () => {
  const s = await setup({ registry: { 'app/feat': { path: '/w/other', branch: 'feat', thread: 't2' } }, wtList: LIST(['/w/feat', SHA, 'feat']) })
  s.h.files.set('/w/other/.git', 'gitdir: x') // the other worktree exists
  const r = await s.push()
  expect(r.ok).toBe(true)
  expect(registry(s)['app/feat'].path).toBe('/w/other')
  expect(registry(s)['app/feat~2']).toMatchObject({ path: '/w/feat', thread: 't1', adopted: true })
  // the recorded path is gone: the entry is replaced
  const t = await setup({ registry: { 'app/feat': { path: '/w/gone', branch: 'feat', thread: 't2' } }, wtList: LIST(['/w/feat', SHA, 'feat']) })
  expect((await t.push()).ok).toBe(true)
  expect(registry(t)['app/feat']).toMatchObject({ path: '/w/feat', thread: 't1' })
  expect(Object.keys(registry(t))).toEqual(['app/feat'])
})

test('a GitHub remote still uses gh, whatever the host is called', async () => {
  const s = await setup({ urls: { origin: 'https://github.com/o/r' } })
  await s.push({ pr: { title: 'T' } })
  expect(s.ghCalls[0]!.argv[0]).toBe('gh')
  const t = await setup({ urls: { origin: 'https://example.com/dev.azure.com/org1/proj1/_git/repo1' } })
  await t.push({ pr: { title: 'T' } })
  expect(t.ghCalls[0]!.argv[0]).toBe('gh')
})

// ---- 1.0.31: the PR text follows the repo's guidelines, no secret in the diff, a draft without a green run
test('a PR text that breaks the repo template, or a diff with a secret, is refused BEFORE the push and the approval is kept; a clean one goes', async () => {
  const s = await setup()
  s.h.files.set(`${WT}/.github/pull_request_template.md`, '## Summary\n\n## Test plan\n')
  const bad = await s.push({ pr: { title: 'T', body: '## Summary\nx\n' } })
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('the description section "Test plan" is missing or empty')
  expect(bad.text).toContain('the approval is kept')
  expect(s.pushes()).toEqual([]) // nothing was pushed
  const old = s.h.git.handler
  s.h.git.handler = (a: string[], c: any) => (a.includes('diff') && a.includes('-U0') ? { exitCode: 0, stdout: '+++ b/src/k.ts\n@@ -1 +3 @@\n+const k = "AKIAIOSFODNN7EXAMPLQ"\n' } : old(a, c))
  const sec = await s.push({ pr: { title: 'T', body: '## Summary\nx\n\n## Test plan\nTested.\n' } })
  expect(sec.text).toContain('src/k.ts:3 (an AWS access key id)')
  expect(s.pushes()).toEqual([])
  s.h.git.handler = old
  const good = await s.push({ pr: { title: 'T', body: '## Summary\nx\n\n## Test plan\nTested.\n' } })
  expect(good.ok, good.text).toBe(true)
  expect(s.pushes()).toHaveLength(1)
})

test('an Azure DevOps PR the desk opened tells the thread the mod asks for the link and Reviewing itself (own task only): the thread requests nothing, no double request', async () => {
  const s = await setup({ urls: { origin: ADO_ORIGIN } })
  s.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, workItems: [1234], briefItems: [1234, 99] }))
  const r = await s.push({ pr: { title: 'T' } })
  expect(r.ok, r.text).toBe(true)
  expect(JSON.parse(s.inbox().trim()).text).toContain('the mod itself asks the user for the one request that links the PR to work item 1234, 99 and sets Reviewing, only for the user\'s own task (do not request it yourself)')
  expect(JSON.parse(s.inbox().trim()).text).not.toContain('one asked request each')
  const t = await setup({ urls: { origin: ADO_ORIGIN } })
  await t.push({ pr: { title: 'T' } })
  expect(JSON.parse(t.inbox().trim()).text).not.toContain('the mod itself asks')
})

test('without a recorded green run the PR opens as a DRAFT with the reason; draft false opens it ready; a push without a PR is not checked', async () => {
  const s = await setup()
  const raw = (extra: Record<string, unknown>) => leanThread(s.h.host, '/p', { action: 'push', tN: 't1', sha: SHA, ...extra } as any)
  const r = await raw({ pr: { title: 'T' } })
  expect(r.ok, r.text).toBe(true)
  expect(r.text).toContain('opened as a DRAFT: no green test run is recorded')
  expect(s.ghCalls[0]!.argv).toContain('--draft')
  const t = await setup()
  const ready = await leanThread(t.h.host, '/p', { action: 'push', tN: 't1', sha: SHA, pr: { title: 'T', draft: false } } as any)
  expect(ready.text).not.toContain('DRAFT')
  expect(t.ghCalls[0]!.argv).not.toContain('--draft')
  const n = await setup()
  n.h.files.set(`${WT}/.github/pull_request_template.md`, '## Summary\n')
  expect((await n.push()).ok).toBe(true) // no PR: no PR text to lint
})

// ---- 1.0.50: the remote branch, a shared worktree, one question
const OWNED = { host: 'github', org: 'o', project: '', repo: 'r', id: 7, url: 'https://git.example.org/o/r/pull/7', since: 1, how: 'you passed pr' }
const GH_URLS = { urls: { origin: 'git@git.example.org:o/r.git' } }
// thread t1 owns the PR; `gh pr view` answers with its source branch
async function owner(src: string, state = 'OPEN', o: Opts = {}) {
  const s = await setup({ approve: false, ...GH_URLS, ...o })
  s.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, pr: OWNED }))
  const old = s.h.exec.handler
  s.h.exec.handler = (argv, c) => (argv[0] === 'gh' && argv[1] === 'pr' && argv[2] === 'view' ? { exitCode: 0, stdout: JSON.stringify({ headRefName: src, state }) } : old!(argv, c))
  return s
}
const approveFor = (s: Awaited<ReturnType<typeof setup>>, a: { branch?: string; override?: boolean } = {}) => writeApproval(s.h.host, { project: 'app', sha: SHA, thread: 't1', ...a })

test('the approval names the remote branch: that branch is pushed (refspec, text, history), a differing push name or an unnamed one is refused and the approval kept', async () => {
  const s = await setup({ approve: false })
  await approveFor(s, { branch: 'feature/form-finder' })
  const r = await s.push()
  expect(r.ok, r.text).toBe(true)
  expect(r.text).toContain('pushed')
  expect(r.text).toContain('origin/feature/form-finder')
  expect(s.pushCall()!.argv).toContain(`${SHA}:refs/heads/feature/form-finder`)
  expect(s.history()).toContain('"branch":"feature/form-finder"')
  // push name must equal the approved one
  const d = await setup({ approve: false })
  await approveFor(d, { branch: 'feature/a' })
  expect((await d.push({ name: 'feature/b' })).text).toContain('the approval names the remote branch feature/a, the push says feature/b')
  // a name the approval does not carry (and that is not the local branch)
  const u = await setup({ approve: false })
  await approveFor(u)
  expect((await u.push({ name: 'feature/b' })).text).toContain('the approval does not name the remote branch feature/b')
  expect(u.pushes()).toEqual([])
  expect((await u.push({ name: 'feat' })).ok).toBe(true) // the local branch itself is what the user saw
  // protected, default or guarded remote branches are refused
  for (const b of ['main', 'release/1.0']) {
    const p = await setup({ approve: false })
    await approveFor(p, { branch: b })
    expect([b, (await p.push()).ok]).toEqual([b, false])
    expect(p.pushes()).toEqual([])
  }
  const bad = await setup({ approve: false })
  await approveFor(bad, { branch: '--force' })
  expect((await bad.push()).ok).toBe(false)
})

test('a thread that owns an open PR from another branch: the PR branch is never replaced by a new remote branch; with the branch in the approval the push and the PR use it', async () => {
  const s = await owner('feature/form-finder')
  await approveFor(s)
  const r = await s.push()
  expect(r.ok).toBe(false)
  expect(r.text).toContain('owns PR 7 from the branch feature/form-finder')
  expect(r.text).toContain('feat -> feature/form-finder')
  expect(s.pushes()).toEqual([])
  // the approval was kept: approving again with the branch the user saw pushes to the PR branch and opens/finds the PR for it
  await approveFor(s, { branch: 'feature/form-finder' })
  const ok = await s.push({ pr: { title: 'T' } })
  expect(ok.ok, ok.text).toBe(true)
  expect(s.pushCall()!.argv).toContain(`${SHA}:refs/heads/feature/form-finder`)
  expect(s.ghCalls.find(c => c.argv.includes('create'))!.argv).toContain('feature/form-finder') // --head
  // the PR branch equals the thread's branch: nothing changes, one approval, no question
  const same = await owner('feat')
  await approveFor(same)
  const r2 = await same.push()
  expect(r2.ok, r2.text).toBe(true)
  expect(same.pushCall()!.argv).toContain(`${SHA}:refs/heads/feat`)
  // a merged PR, a PR of another repository or one the thread only reviews: the thread's branch as before
  const merged = await owner('feature/old', 'MERGED')
  await approveFor(merged)
  expect((await merged.push()).ok).toBe(true)
  const rev = await owner('feature/x')
  rev.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, pr: { ...OWNED, how: 'you started a review for it' } }))
  await approveFor(rev)
  expect((await rev.push()).ok).toBe(true)
  // the CLI cannot say: refused with the way forward, nothing pushed
  const blind = await owner('x', 'OPEN', { gh: false })
  await approveFor(blind)
  const rb = await blind.push()
  expect(rb.ok).toBe(false)
  expect(rb.text).toContain('approve-push with name <the PR')
  expect(blind.pushes()).toEqual([])
})

// ---- 1.0.50 integration: the approval (remote branch, on: true) and the review chain judge different things
const MB0 = '1'.repeat(40)
const A0 = 'a'.repeat(40)
// git answers for the chain: every start is an ancestor, the base branch's merge base with the pushed sha is MB0
function chainGit(s: Awaited<ReturnType<typeof setup>>) {
  const old = s.h.git.handler
  s.h.git.handler = (a, c) => {
    const j = a.join(' ')
    if (j.includes('merge-base --is-ancestor')) return { exitCode: 0, stdout: '' }
    if (j.includes('merge-base --end-of-options')) return { exitCode: 0, stdout: `${MB0}\n` }
    return old!(a, c)
  }
}
const chainRecords = async (s: Awaited<ReturnType<typeof setup>>, gap: boolean) => {
  if (!gap) await writeReview(s.h.host, { project: 'app', sha: A0, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', mb: MB0 })
  await writeReview(s.h.host, { project: 'app', sha: SHA, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', mb: MB0, from: A0 })
}

test('a chain-green record (whole range A + delta A..SHA) is accepted when pushing at the PR branch the approval names; a gap in the chain is refused unless the approval signed on: true', async () => {
  // chain complete + approval naming the PR branch (no override): accepted, pushed to the PR branch
  const ok = await owner('feature/form-finder', 'OPEN', { review: false })
  chainGit(ok)
  await chainRecords(ok, false)
  await approveFor(ok, { branch: 'feature/form-finder' })
  const r = await ok.push()
  expect(r.ok, r.text).toBe(true)
  expect(ok.pushCall()!.argv).toContain(`${SHA}:refs/heads/feature/form-finder`)
  expect(r.text).not.toContain('no green review')
  // the same push with a gap (A was never reviewed): refused with the chain reason, the approval is kept, nothing pushed
  const gap = await owner('feature/form-finder', 'OPEN', { review: false })
  chainGit(gap)
  await chainRecords(gap, true)
  await approveFor(gap, { branch: 'feature/form-finder' })
  const rg = await gap.push()
  expect(rg.ok).toBe(false)
  expect(rg.text).toContain('has no usable green review')
  expect(gap.pushes()).toEqual([])
  // approving again with on: true (sha + remote branch + the waiver, one approval) pushes in spite of the gap, to the PR branch
  await approveFor(gap, { branch: 'feature/form-finder', override: true })
  const ro = await gap.push()
  expect(ro.ok, ro.text).toBe(true)
  expect(ro.text).toContain('the user approved the push in spite of it')
  expect(gap.pushCall()!.argv).toContain(`${SHA}:refs/heads/feature/form-finder`)
  // the chain does not weaken the branch rule: a complete chain still refuses a push at a branch other than the PR's when the approval names none
  const other = await owner('feature/form-finder', 'OPEN', { review: false })
  chainGit(other)
  await chainRecords(other, false)
  await approveFor(other)
  const rx = await other.push()
  expect(rx.ok).toBe(false)
  expect(rx.text).toContain('owns PR 7 from the branch feature/form-finder')
  expect(other.pushes()).toEqual([])
})

test('a SHARED worktree at the approved sha is pushed from (only the sha counts); the registry is not changed, the other gates still apply', async () => {
  const shared = { registry: { 'app/feat': { path: '/w/feat', repo: '/r/app', branch: 'feat', thread: 't2', shared: true } }, wtList: LIST(['/w/feat', SHA, 'feat']), threads: { t2: 'open' }, live: ['/w/feat'] } as Opts
  // another thread's branch name is not what the user saw: an approval without the remote branch is refused (and kept)
  const u = await setup(shared)
  const ru = await u.push()
  expect(ru.ok).toBe(false)
  expect(ru.text).toContain('is a shared worktree of another thread')
  expect(u.pushes()).toEqual([])
  const s = await setup({ ...shared, approve: false })
  await approveFor(s, { branch: 'feat' })
  const before = String(s.h.files.get('/h/.lean-agent/worktrees.json'))
  const r = await s.push()
  expect(r.ok, r.text).toBe(true)
  expect(s.pushCall()!.argv).toContain(`${SHA}:refs/heads/feat`)
  expect(s.pushCall()!.argv.join(' ')).toContain('-C /w/feat')
  expect(String(s.h.files.get('/h/.lean-agent/worktrees.json'))).toBe(before)
  expect(r.text).not.toContain('took over')
  // not approved: nothing is pushed
  const n = await setup({ ...shared, approve: false })
  expect((await n.push()).text).toContain('no valid approval')
  expect(n.pushes()).toEqual([])
  // HEAD moved past the approved sha: refused, named
  const m = await setup({ ...shared, head: 'f'.repeat(40) })
  expect((await m.push()).ok).toBe(false)
  expect(m.pushes()).toEqual([])
})

test('ONE question: sha, remote branch and "no green review" are one approval (approve-push name + on: true); without on: true a missing or low review still refuses', async () => {
  const s = await setup({ review: false, approve: false })
  expect((await s.push()).text).toContain('no green review record')
  await approveFor(s, { branch: 'feature/x' }) // the approval alone is not the override
  const refused = await s.push()
  expect(refused.ok).toBe(false)
  expect(refused.text).toContain('no green review record')
  expect(refused.text).toContain('on: true')
  expect(s.pushes()).toEqual([])
  await approveFor(s, { branch: 'feature/x', override: true })
  const r = await s.push()
  expect(r.ok, r.text).toBe(true)
  expect(r.text).toContain('no green review: the user approved the push in spite of it')
  expect(s.pushCall()!.argv).toContain(`${SHA}:refs/heads/feature/x`)
  // a medium record counts the same
  const m = await setup({ review: false, approve: false })
  await writeReview(m.h.host, { green: true, effort: 'medium', model: 'sonnet', sha: SHA, project: 'app' })
  await approveFor(m, { override: true })
  expect((await m.push()).ok).toBe(true)
  // the approval is single use
  expect((await m.push()).text).toContain('the push gate needs a review at high effort') // (the override went with it: the gate speaks again)
  // approve-push through the tool: name and on are signed, a bad name is refused
  const t = await setup({ review: false, approve: false })
  const bad = await leanThread(t.h.host, '/p', { action: 'approve-push', tN: 't1', sha: SHA, name: '--force' } as any)
  expect(bad.ok).toBe(false)
  const good = await leanThread(t.h.host, '/p', { action: 'approve-push', tN: 't1', sha: SHA, name: 'feature/x', on: true } as any)
  expect(good.text).toContain('to the remote branch feature/x, without a green review')
  expect((await t.push()).ok).toBe(true)
  expect(t.history()).toContain('"override":true')
})

// 1.0.52: the branch-name rule (branchname.ts, config branches.*)
const setCfg = (s: Awaited<ReturnType<typeof setup>>, branches: Record<string, unknown>) => s.h.files.set('/h/.lean-agent/config.json', JSON.stringify({ branches }))

test('branch rule off (the default): a thread-id shaped branch is pushed with no note', async () => {
  const a = await setup({ branch: 't7-upgrade-lib' })
  const r = await a.push()
  expect(r.ok).toBe(true)
  expect(r.text).not.toContain('BRANCH NAME')
})

test('branch rule warn: the push goes and says so; ask: it is held with the one question until the approval says BRANCH-AS-IS (a plain approval with the name does not lift it); an open PR only warns', async () => {
  const w = await setup({ branch: 't7-upgrade-lib' })
  setCfg(w, { check: 'warn' })
  const wr = await w.push()
  expect(wr.ok).toBe(true)
  expect(wr.text).toContain('BRANCH NAME: t7-upgrade-lib')
  expect(wr.text).toContain('thread id')

  const a = await setup({ branch: 't7-upgrade-lib' })
  setCfg(a, { check: 'ask' })
  const r = await a.push()
  expect(r.ok).toBe(false)
  expect(r.text).toContain('rename first / push as is / stop')
  expect(r.text).toContain('BRANCH-AS-IS')
  expect(a.pushes()).toEqual([])
  // the desk approves with the name, as it always does: that alone does NOT lift the hold (1.0.54)
  await writeApproval(a.h.host, { project: 'app', sha: SHA, thread: 't1', branch: 't7-upgrade-lib' })
  const held = await a.push()
  expect(held.ok).toBe(false)
  expect(held.text).toContain('BRANCH-AS-IS')
  expect(a.pushes()).toEqual([])
  // TEXT-AS-IS is the PR text's own flag: it does not lift the branch hold either
  const txt = await leanThread(a.h.host, '/p', { action: 'approve-push', tN: 't1', sha: SHA, name: 't7-upgrade-lib', reason: 'TEXT-AS-IS: the user chose push as is' } as any)
  expect(txt.text).toContain(', as is (PR text)')
  expect(txt.text).not.toContain('as is (branch name)')
  expect((await a.push()).text).toContain('BRANCH-AS-IS')
  // the user answered "push as is": the approval carries the signed marker
  const both = await leanThread(a.h.host, '/p', { action: 'approve-push', tN: 't1', sha: SHA, name: 't7-upgrade-lib', reason: 'BRANCH-AS-IS: the user chose push as is' } as any)
  expect(both.text).toContain(', as is (branch name), as is (PR text)') // the earlier text as-is of this sha is kept
  await writeApproval(a.h.host, { project: 'app', sha: SHA, thread: 't1', branch: 't7-upgrade-lib', asis: true })
  const ok = await a.push()
  expect(ok.ok).toBe(true)
  expect(ok.text).toContain('BRANCH NAME')

  // a correct name passes untouched
  const g = await setup({ branch: 'bugfix/20345-upgrade-lib' })
  setCfg(g, { check: 'ask' })
  const gr = await g.push()
  expect(gr.ok).toBe(true)
  expect(gr.text).not.toContain('BRANCH NAME')

  // an open PR: cannot be renamed, so ask does not hold the push, it warns
  const p = await setup({ branch: 't7-upgrade-lib' })
  setCfg(p, { check: 'ask' })
  p.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, workItem: { id: 20345 }, pr: { host: 'github', org: 'o', project: 'o', repo: 'r', id: 7 } }))
  const pr = await p.push()
  expect(pr.ok).toBe(true)
  expect(pr.text).toContain('cannot be renamed')
})

test('1.0.57: a green review marked degraded needs the user\'s extra choice (approve-push reason DEGRADED-OK, signed); config review.degraded rereview refuses it', async () => {
  const s = await setup()
  await setDegraded(s.h.host, 'app', SHA, ['pass 1 ran on haiku, planned sonnet'])
  const r = await s.push()
  expect(r.ok).toBe(false)
  expect(r.text).toContain('is DEGRADED: pass 1 ran on haiku, planned sonnet')
  expect(r.text).toContain('Ask the user ONE question at the desk (AskUserQuestion')
  expect(r.text).toContain('"DEGRADED-OK: the user chose push with the weaker review"')
  expect(s.pushes()).toEqual([])
  const a = await leanThread(s.h.host, '/p', { action: 'approve-push', tN: 't1', sha: SHA, reason: 'DEGRADED-OK: the user chose push with the weaker review' } as any)
  expect(a.text).toContain('with the degraded review')
  // the flag is signed: a hand-edited approval is no approval
  const f = '/h/.lean-agent/app/approvals/' + SHA + '.json'
  const raw = s.h.files.get(f)!
  s.h.files.set(f, JSON.stringify({ ...JSON.parse(raw), degraded: false }))
  expect((await s.push()).text).toContain('no valid approval')
  s.h.files.set(f, raw)
  s.h.files.set('/h/.lean-agent/config.json', JSON.stringify({ review: { degraded: 'rereview' } }))
  expect((await s.push()).text).toContain('config review.degraded is rereview')
  s.h.files.set('/h/.lean-agent/config.json', '{}')
  expect((await s.push()).ok).toBe(true)
  // a review that is not degraded asks nothing more
  const plain = await setup()
  expect((await plain.push()).ok).toBe(true)
})

test('1.0.57: a delta chain whose earlier link is degraded makes the push degraded (the link is named)', async () => {
  const s = await owner('feature/form-finder', 'OPEN', { review: false })
  chainGit(s)
  await chainRecords(s, false)
  await setDegraded(s.h.host, 'app', A0, ['1 of 2 planned reviewer passes ran'])
  await approveFor(s, { branch: 'feature/form-finder' })
  const r = await s.push()
  expect(r.ok).toBe(false)
  expect(r.text).toContain(`is DEGRADED: the chain link ${A0.slice(0, 8)}: 1 of 2 planned reviewer passes ran`)
  expect(s.pushes()).toEqual([])
})
