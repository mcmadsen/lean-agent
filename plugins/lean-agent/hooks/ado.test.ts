import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { ADO_HELPER, runSummary, runText } from './runjob'
import { checkTarget, parseOrigin, threadLines, waitMs } from '../scripts/ado-core.mjs'
import { B, PR, T, THREADS, fake } from './adofake.mjs'

// The built-in Azure DevOps helpers (scripts/ado-core.mjs, docs/ado-helpers.md): fake az answers by URL, a fake clock the pauses move (adofake.mjs)

test('threads in full: status, file:line or general, each comment; system and deleted counted (--all shows them), filters', async () => {
  const f = fake(() => THREADS)
  const r = await f.go(['threads', '--pr', '42'])
  expect(r.code).toBe(0)
  expect(f.clock.urls).toEqual(['https://dev.azure.com/org-a/proj-a/_apis/git/repositories/repo-a/pullRequests/42/threads?api-version=7.1'])
  expect(r.text.split('\n')[0]).toBe('PR 42 (org-a/proj-a/repo-a): 4 threads (1 active, 1 fixed, 1 closed, 1 wontFix); hidden: 1 system, 1 deleted, 2 system or deleted comments (--all shows them)')
  expect(r.text).toContain('#11 active · /src/a.ts:14 · 2 comments\n  1 · user-a · 2026-01-02: Rename this\n    please\n  2 · user-b · 2026-01-02 · reply to 1: Done')
  expect(r.text).toContain('#12 fixed · general · 1 comment')
  expect(r.text).toContain('#13 closed · /old.ts:3 (old side)')
  const all = (await f.go(['threads', '--pr', '42', '--all'])).text
  expect(all).toContain('#15 system · general')
  expect(all).toContain('#16 active (deleted thread)')
  expect(all).toContain('3 · user-a · 2026-01-02 · deleted: (deleted)')
  expect((await f.go(['threads', '--pr', '42', '--status', 'active,wontFix'])).text).toMatch(/^PR 42 .*: 2 threads \(1 active, 1 wontFix\)/)
  expect((await f.go(['threads', '--pr', '42', '--thread', '12'])).text).toContain('1 thread (1 fixed)')
  expect(threadLines(THREADS).split('\n')[0]).toBe('11 · active · Rename this please')
})

test('only the thread\'s own project: another org / project / repo, a foreign PR link, no remote: refused, nothing read', async () => {
  const f = fake(() => THREADS)
  expect(parseOrigin('git@ssh.dev.azure.com:v3/org-a/proj-a/repo-a')).toEqual(T)
  expect(parseOrigin('https://org-a.visualstudio.com/DefaultCollection/proj-a/_git/repo-a')).toEqual(T)
  expect(parseOrigin('https://github.com/org-a/repo-a')).toBeNull()
  expect((await f.go(['threads', '--pr', 'https://dev.azure.com/ORG-A/proj-a/_git/repo-a/pullrequest/7'])).code).toBe(0)
  for (const argv of [['threads', '--pr', '7', '--org', 'org-b'], ['pr', '--pr', 'https://dev.azure.com/org-a/proj-b/_git/repo-a/pullrequest/7'], ['threads', '--pr', '7', '--repo', 'repo-b'], ['builds', '--ids', '1', '--project', 'proj-b']]) {
    const r = await f.go(argv)
    expect([r.code, r.text]).toEqual([2, expect.stringContaining("is not your project's")])
  }
  expect((await f.go(['threads', '--pr', '7'], null)).text).toContain('no Azure DevOps project to read')
  expect(checkTarget(T, { repo: 'other' }, false)).toEqual({ ok: true, target: T }) // builds are per project
  expect(f.clock.urls).toHaveLength(1)
  for (const bad of [['nope'], ['threads'], ['builds', '--ids', 'x'], ['builds', '--ids', '1', '--minutes', '-1']]) expect((await f.go(bad)).code).toBe(2)
})

test('wait for builds: name, state, link; a failed run; still pending at the bound lists done and not done', async () => {
  const f = fake((u, now) => (u.includes('/builds/1?') ? B(1, now >= 30_000 ? 'completed' : 'inProgress', now >= 30_000 ? 'succeeded' : '') : u.includes('/builds/2?') ? B(2, 'completed', 'failed') : B(3, 'inProgress')))
  const r = await f.go(['builds', '--ids', '1,2'])
  expect(r.code).toBe(1)
  expect(r.text).toBe('all 2 finished: 1 succeeded, 1 failed or could not be read\n  1 · ci-1 #2026.1 · completed / succeeded · https://x/b1\n  2 · ci-2 #2026.2 · completed / failed · https://x/b2')
  expect(f.clock.t).toBe(37_500) // 15 s, then 22.5 s: backing off, no busy loop
  f.clock.t = 0
  const p = await f.go(['builds', '--ids', '1,3', '--minutes', '2'])
  expect(p.code).toBe(3)
  expect(p.text).toMatch(/^still pending after 2 min \(this call's limit\): 1 of 2 not finished; call again/)
  expect(p.text).toContain('done:\n  1 · ci-1')
  expect(p.text).toContain('pending:\n  3 · ci-3 #2026.3 · inProgress')
  expect([waitMs(undefined), waitMs('30'), waitMs(undefined, { waitMinutes: 3 }), waitMs('5', { waitMaxMinutes: 2 }), waitMs('0')]).toEqual([480_000, 540_000, 180_000, 120_000, 0])
})

test('wait for a PR: abandoned, conflict, failed validation build end it; merged, then the merge commit\'s builds; pending', async () => {
  const one = async (pr: any, builds: any = { value: [] }) => fake(u => (u.includes('/pullRequests/7?') ? pr : builds)).go(['pr', '--pr', '7', '--minutes', '1'])
  expect(await one(PR({ status: 'abandoned' }))).toEqual({ code: 1, text: 'PR 7 was abandoned' })
  expect((await one(PR({ mergeStatus: 'conflicts' }))).text).toContain('PR 7 has a merge conflict')
  const v = await one(PR({}), { value: [B(5, 'completed', 'failed', { def: 1, name: 'pr-check' }), B(4, 'completed', 'succeeded', { def: 1 })] })
  expect([v.code, v.text.split('\n')[0]]).toEqual([1, 'PR 7 is blocked: validation build pr-check #2026.5 failed'])
  const p = await one(PR({}), { value: [B(6, 'inProgress', '', { name: 'pr-check' })] })
  expect(p.code).toBe(3)
  expect(p.text).toContain('PR 7 is active, merge succeeded, auto-complete off; call again')
  expect(p.text).toContain('builds pending:\n  6 · pr-check #2026.6 · inProgress')
  // merged at 20 s, its build ends at 60 s; another commit's build is not followed
  const f = fake((u, now) => (u.includes('/pullRequests/7?') ? PR(now >= 20_000 ? { status: 'completed', lastMergeCommit: { commitId: 'abcdef1234' }, autoCompleteSetBy: { id: 'x' } } : { autoCompleteSetBy: { id: 'x' } }) : u.includes('refs%2Fpull%2F7%2Fmerge') ? { value: [B(8, 'completed', 'succeeded')] } : { value: [B(9, now >= 60_000 ? 'completed' : 'inProgress', now >= 60_000 ? 'succeeded' : '', { sha: 'abcdef1234' }), B(10, 'completed', 'failed', { sha: 'other' })] }))
  const m = await f.go(['pr', '--pr', '7'])
  expect(m.code).toBe(0)
  expect(m.text.split('\n').slice(0, 3)).toEqual(['PR 7 completed (merged into main as abcdef12); 1 build of the merge commit succeeded', 'builds:', '  9 · ci-9 #2026.9 · completed / succeeded · https://x/b9'])
  expect((await fake(() => PR({ status: 'completed', lastMergeCommit: { commitId: 'abc' } })).go(['pr', '--pr', '7'])).text).toBe('PR 7 completed (merged into main as abc); no build of the merge commit was found')
})

test('no token in any answer: az errors scrubbed (bearer, JWT, token=), named, not retried forever', async () => {
  const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLWEifQ.c2lnbmF0dXJlLXNpZ24'
  const f = fake(() => new Error(`401 Unauthorized: Authorization: Bearer ${jwt} accessToken=abcdefghijk123 token: zzzzzzzzzz9`))
  for (const argv of [['threads', '--pr', '7'], ['builds', '--ids', '1', '--minutes', '1'], ['pr', '--pr', '7', '--minutes', '1']]) {
    const r = await f.go(argv)
    expect(r.code).not.toBe(0)
    expect(r.text).toContain('401 Unauthorized')
    for (const s of [jwt, 'abcdefghijk123', 'zzzzzzzzzz9', 'eyJ']) expect(r.text).not.toContain(s)
  }
})

test('lean_run: the plugin\'s own ado.mjs only, the thread named, the whole answer (no 15-line digest)', async () => {
  for (const c of ['node /h/.claude/plugins/cache/mkt/lean-agent/1.0.59/scripts/ado.mjs threads --pr 7', 'node "/r/lean-agent/plugins/lean-agent/scripts/ado.mjs" builds --ids 1,2']) expect(ADO_HELPER.test(c)).toBe(true)
  for (const c of ['node /tmp/scripts/ado.mjs threads', 'node /r/lean-agent/scripts/ado.mjs x; rm -rf /', 'node /r/lean-agent/scripts/ado.mjs.bak', 'LEAN_AGENT_THREAD=t9 node /r/lean-agent/scripts/ado.mjs pr --pr 1']) expect(ADO_HELPER.test(c)).toBe(false)
  const h = fakeHost(null)
  const log = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
  h.exec.handler = (argv: string[]) => { h.files.set(/> '([^']+)' 2>&1/.exec(argv[2] ?? '')![1]!, log); return { exitCode: 3, stdout: '' } }
  const r = await runSummary(h.host, { command: 'node /r/lean-agent/scripts/ado.mjs builds --ids 1', home: '/h', thread: 't4' })
  expect(h.calls.at(-1)!.env).toEqual({ LEAN_AGENT_THREAD: 't4' })
  expect(runText(r)).toContain('line 0\nline 1\n')
  await runSummary(h.host, { command: 'npm test', home: '/h', thread: 't4' })
  expect(h.calls.at(-1)!.env).toBeUndefined()
})
