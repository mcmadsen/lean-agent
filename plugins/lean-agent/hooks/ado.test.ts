// @ts-nocheck (made-up Azure DevOps answers; scripts/ado-core.mjs is plain JS)
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { ADO_HELPER, runSummary, runText } from './runjob'
import { checkTarget, parseOrigin, run, waitMs } from '../scripts/ado-core.mjs'

// The built-in Azure DevOps helpers (docs/ado-helpers.md): made-up threads and builds, a fake az + clock
const T = { org: 'org-a', project: 'proj-a', repo: 'repo-a' }
const C = (id, content, o = {}) => ({ id, content, author: { displayName: o.by ?? 'user-a' }, publishedDate: '2026-01-02T10:00:00Z', commentType: o.type ?? 'text', parentCommentId: o.parent, isDeleted: o.del })
const fx = (file, line, side = 'right') => ({ filePath: file, [`${side}FileStart`]: { line } })
const THREADS = { value: [
  { id: 11, status: 'active', threadContext: fx('/src/a.ts', 14), comments: [C(1, 'Rename this\nplease'), C(2, 'Done', { by: 'user-b', parent: 1 }), C(3, '', { del: true }), C(4, 'user-b voted', { type: 'system' })] },
  { id: 12, status: 'fixed', comments: [C(1, 'A general note')] },
  { id: 13, status: 'closed', threadContext: fx('/old.ts', 3, 'left'), comments: [C(1, 'Old side')] },
  { id: 14, status: 'wontFix', comments: [C(1, 'Not now')] },
  { id: 15, properties: { CodeReviewThreadType: 1 }, comments: [C(1, 'user-b voted 10', { type: 'system' })] },
  { id: 16, isDeleted: true, status: 'active', comments: [C(1, 'gone')] },
] }
const B = (id, status, result = '', o = {}) => ({ id, status, result, buildNumber: `2026.${id}`, definition: { id: o.def ?? id, name: o.name ?? `ci-${id}` }, sourceVersion: o.sha, _links: { web: { href: `https://x/b${id}` } } })
const PR = o => ({ status: 'active', mergeStatus: 'succeeded', targetRefName: 'refs/heads/main', ...o })
const at = (now, t, a, b = 'inProgress') => (now >= t ? a : b)
// build 1 ends at 30 s, 2 has failed, 3 runs on
const BUILDS = (u, now) => (u.includes('/builds/1?') ? B(1, at(now, 3e4, 'completed'), at(now, 3e4, 'succeeded', '')) : u.includes('/builds/2?') ? B(2, 'completed', 'failed') : B(3, 'inProgress'))
// PR 7 merges at 20 s as abcdef1234; that commit's build on main ends at 60 s; another commit's (failed) is not followed
const MERGE = (u, now) => (u.includes('/pullRequests/7?') ? PR({ autoCompleteSetBy: {}, ...(now >= 2e4 ? { status: 'completed', lastMergeCommit: { commitId: 'abcdef1234' } } : {}) }) : u.includes('pull%2F7') ? { value: [B(8, 'completed', 'succeeded')] } : { value: [B(9, at(now, 6e4, 'completed'), at(now, 6e4, 'succeeded', ''), { sha: 'abcdef1234' }), B(10, 'completed', 'failed', { sha: 'x' })] })
// answer(url, now): az's JSON or an Error; the pauses move the clock
function fake(answer) {
  const clock = { t: 0, urls: [] }
  const io = { now: () => clock.t, sleep: async ms => { clock.t += ms }, get: async u => { clock.urls.push(u); const a = answer(u, clock.t); if (a instanceof Error) throw a; return a } }
  return { clock, go: (argv, allowed = T, cfg = {}) => run(io, argv, { allowed, cfg }) }
}

test('threads in full; system / deleted counted, --all, filters', async () => {
  const f = fake(() => THREADS)
  const r = await f.go(['threads', '--pr', '42'])
  expect(r.code).toBe(0)
  expect(f.clock.urls).toEqual(['https://dev.azure.com/org-a/proj-a/_apis/git/repositories/repo-a/pullRequests/42/threads?api-version=7.1'])
  expect(r.text.split('\n')[0]).toBe('PR 42 (org-a/proj-a/repo-a): 4 threads (1 active, 1 fixed, 1 closed, 1 wontFix); hidden: 1 system, 1 deleted, 2 system or deleted comments (--all shows them)')
  expect(r.text).toContain('#11 active · /src/a.ts:14 · 2 comments\n  1 · user-a · 2026-01-02: Rename this\n    please\n  2 · user-b · 2026-01-02 · reply to 1: Done')
  for (const x of ['#12 fixed · general · 1 comment', '#13 closed · /old.ts:3 (old side)']) expect(r.text).toContain(x)
  const all = (await f.go(['threads', '--pr', '42', '--all'])).text
  for (const x of ['#15 system · general', '#16 active (deleted thread)', '3 · user-a · 2026-01-02 · deleted: (deleted)']) expect(all).toContain(x)
  expect((await f.go(['threads', '--pr', '42', '--status', 'active,wontFix'])).text).toMatch(/^PR 42 .*: 2 threads \(1 active, 1 wontFix\)/)
  expect((await f.go(['threads', '--pr', '42', '--thread', '12'])).text).toContain('1 thread (1 fixed)')
})

test('only the thread\'s own project; nothing read otherwise', async () => {
  const f = fake(() => THREADS)
  expect(['git@ssh.dev.azure.com:v3/org-a/proj-a/repo-a', 'https://org.visualstudio.com/DefaultCollection/proj-a/_git/repo-a', 'https://github.com/owner/repo-a'].map(parseOrigin)).toEqual([T, { ...T, org: 'org' }, null])
  expect((await f.go(['threads', '--pr', 'https://dev.azure.com/ORG-A/proj-a/_git/repo-a/pullrequest/7'])).code).toBe(0)
  for (const argv of [['threads', '--pr', 'https://dev.azure.com/org-b/proj-a/_git/repo-a/pullrequest/7', '--org', 'org-a'], ['threads', '--pr', '7', '--org', 'org-b'], ['pr', '--pr', 'https://dev.azure.com/org-a/proj-b/_git/repo-a/pullrequest/7'], ['threads', '--pr', '7', '--repo', 'repo-b'], ['builds', '--ids', '1', '--project', 'proj-b']]) {
    expect(await f.go(argv)).toEqual({ code: 2, text: expect.stringContaining("is not your project's") })
  }
  expect((await f.go(['threads', '--pr', '7'], null)).text).toContain('no Azure DevOps project to read')
  expect(checkTarget(T, { repo: 'other' }, false)).toEqual({ ok: true, target: T }) // builds are per project
  expect(f.clock.urls).toHaveLength(1)
  for (const bad of [['threads', '--pr', '7', '--org', ''], ['nope'], ['threads'], ['builds', '--ids', 'x'], ['builds', '--ids', '1', '--minutes', '-1']]) expect((await f.go(bad)).code).toBe(2)
})

test('wait for builds: done, failed, still pending at the bound', async () => {
  const f = fake(BUILDS)
  const r = await f.go(['builds', '--ids', '1,2'])
  expect(r.code).toBe(1)
  expect(r.text).toBe('all 2 finished: 1 succeeded, 1 failed or could not be read\n  1 · ci-1 #2026.1 · completed / succeeded · https://x/b1\n  2 · ci-2 #2026.2 · completed / failed · https://x/b2')
  expect(f.clock.t).toBe(37_500) // 15 s, then 22.5 s: backing off, no busy loop
  f.clock.t = 0
  const p = await f.go(['builds', '--ids', '1,3', '--minutes', '2'])
  expect(p.code).toBe(3)
  expect(p.text).toMatch(/^still pending after 2 min \(this call's limit\): 1 of 2 not finished; call again/)
  expect(p.text).toContain('b1\npending:\n  3 · ci-3 #2026.3 · inProgress')
  expect([waitMs(undefined), waitMs('30'), waitMs(undefined, { waitMinutes: 3 }), waitMs('5', { waitMaxMinutes: 2 }), waitMs('0')]).toEqual([480_000, 540_000, 180_000, 120_000, 0])
})

test('wait for a PR: abandoned, conflict, validation failed, merged + builds, pending', async () => {
  const one = async (pr, builds = { value: [] }) => fake(u => (u.includes('/pullRequests/7?') ? pr : builds)).go(['pr', '--pr', '7', '--minutes', '1'])
  expect(await one(PR({ status: 'abandoned' }))).toEqual({ code: 1, text: 'PR 7 was abandoned' })
  expect((await one(PR({ mergeStatus: 'conflicts' }))).text).toContain('PR 7 has a merge conflict')
  const v = await one(PR({}), { value: [B(5, 'completed', 'failed', { def: 1, name: 'pr-check' }), B(4, 'completed', 'succeeded', { def: 1 })] })
  expect([v.code, v.text.split('\n')[0]]).toEqual([1, 'PR 7 is blocked: validation build pr-check #2026.5 failed'])
  const p = await one(PR({}), { value: [B(6, 'inProgress', '', { name: 'pr-check' })] })
  expect(p.code).toBe(3)
  expect(p.text).toMatch(/PR 7 is active, merge succeeded, auto-complete off; call again.*\nbuilds pending:\n  6 · pr-check #2026.6 · inProgress/)
  const f = fake(MERGE) // merged at 20 s, its build ends at 60 s; another commit's build is not followed
  const m = await f.go(['pr', '--pr', '7'])
  expect(m.code).toBe(0)
  expect(m.text).toMatch(/^PR 7 completed \(merged into main as abcdef12\); 1 build of the merge commit succeeded\nbuilds:\n  9 · ci-9 #2026.9 · completed \/ succeeded/)
  expect((await fake(() => PR({ status: 'completed', lastMergeCommit: { commitId: 'abc' } })).go(['pr', '--pr', '7'])).text).toBe('PR 7 completed (merged into main as abc); no build of the merge commit was found')
})

test('no token in any answer; no login ends at once', async () => {
  const f = fake(() => new Error('401 Unauthorized: Authorization: Bearer eyJhbGciO.eyJzdWIiO.c2lnbmF0 accessToken=abcdefghijk123 token: zzzzzzzzzz9'))
  for (const argv of [['threads', '--pr', '7'], ['builds', '--ids', '1', '--minutes', '1'], ['pr', '--pr', '7', '--minutes', '1']]) {
    const r = await f.go(argv)
    expect([r.code > 0, r.text.includes('401 Unauthorized'), /eyJ|abcdefghijk123|zzzzzzzzzz9/.test(r.text)]).toEqual([true, true, false])
  }
  const g = fake(() => Object.assign(new Error('no Azure DevOps login: az login'), { fatal: true }))
  expect(await g.go(['pr', '--pr', '7'])).toEqual({ code: 2, text: 'could not read from Azure DevOps: no Azure DevOps login: az login' })
  // merged, but its builds cannot be read: never "none found"; pending, then exit 1 naming the error
  const nb = u => (u.includes('/pullRequests/') ? PR({ status: 'completed', lastMergeCommit: { commitId: 'abc' } }) : new Error('403 no Build read'))
  expect((await fake(nb).go(['pr', '--pr', '7', '--minutes', '0'])).text).toContain('(last read: 403 no Build read)')
  expect(await fake(nb).go(['pr', '--pr', '7'])).toEqual({ code: 1, text: 'PR 7 completed (merged into main as abc); its builds could not be read (403 no Build read)' })
  expect(g.clock.t).toBe(0)
})

test('lean_run: own ado.mjs only, thread named, whole answer', async () => {
  const A = '/r/lean-agent/scripts/ado.mjs'
  expect(['node /h/.claude/plugins/cache/m/lean-agent/1.0.59/scripts/ado.mjs pr --pr 7', `node "${A}" builds --ids 1,2`, 'node /tmp/scripts/ado.mjs', `node ${A} x; rm -rf /`, `node ${A}.bak`, `X=t9 node ${A}`, 'node /a;npm test;/lean-agent/scripts/ado.mjs', 'node /x/$(id)/lean-agent/scripts/ado.mjs pr', `node ${A} pr --pr $(id)`].map(c => ADO_HELPER.test(c))).toEqual([true, true, ...Array(7).fill(false)])
  for (const c of [`LEAN_AGENT_THREAD=t9 node ${A} pr --pr 1`, `node ${A} pr --pr 1 | cat`, 'cp /x/ado.mjs /tmp']) await expect(runSummary(fakeHost(null).host, { command: c, home: '/h' })).rejects.toThrow('runs only as')
  const h = fakeHost(null)
  const log = 'line\n'.repeat(40)
  h.exec.handler = argv => { h.files.set(/> '([^']+)' 2>&1/.exec(argv[2] ?? '')![1]!, log); return { exitCode: 3, stdout: '' } }
  const r = await runSummary(h.host, { command: `node ${A} builds --ids 1`, home: '/h', thread: 't4' })
  expect(h.calls.at(-1)!.env).toEqual({ LEAN_AGENT_THREAD: 't4' })
  expect(runText(r)).toContain(log.trim())
  await runSummary(h.host, { command: 'npm test', home: '/h', thread: 't4' })
  expect(h.calls.at(-1)!.env).toBeUndefined()
})
