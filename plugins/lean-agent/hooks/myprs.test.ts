// 1.0.61 My open PRs from the forge (myprs.ts): own open PRs only, merged with the threads, capped, read by one bounded read-only job; Fix by script. Made-up names only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { doJob } from './jobfake'
import { azureMine, fixBrief, fixPr, fixable, githubMine, mergeMine, myPrLine, readMyPrs, refreshMyPrs } from './myprs'
import type { MyFile, MyPr } from './myprs'
import type { Getter } from './prcheck'

const L = '/h/.lean-agent'
const AZ = { host: 'azure' as const, org: 'org-a', project: 'proj-a', repo: 'repo-a', name: 'app' }
const GH = { host: 'github' as const, org: 'org-b', project: '', repo: 'repo-b', name: 'web' }
const ME = { id: 'u1', unique: 'user-a@example.test', name: 'User A' }
const BY = { id: 'u1', uniqueName: 'user-a@example.test', displayName: 'User A' }
const ado = (n: number, o: object = {}) => ({ pullRequestId: n, status: 'active', title: `T${n}`, isDraft: false, sourceRefName: `refs/heads/f${n}`, targetRefName: 'refs/heads/main', mergeStatus: 'succeeded', createdBy: BY, ...o })
const url = (n: number) => `https://dev.azure.com/org-a/proj-a/_git/repo-a/pullrequest/${n}`
const pr = (n: number, o: Partial<MyPr> = {}): MyPr => ({ key: `app-${n}`, n, title: `T${n}`, draft: false, url: url(n), src: `f${n}`, tgt: 'main', project: 'app', host: 'azure', mine: true, merge: 'no', active: 0, comments: 1, checks: 'passed', ...o })

test('the forge lists: own open PRs only (drafts kept); another user\'s PR and a completed one are left out', () => {
  const a = azureMine({ value: [ado(1), ado(2, { isDraft: true }), ado(3, { createdBy: { id: 'u2', uniqueName: 'user-b@example.test' } }), ado(4, { status: 'completed' }), ado(5, { mergeStatus: 'conflicts' })] }, ME, AZ)
  expect(a.map(p => [p.n, p.draft, p.merge, p.src, p.tgt])).toEqual([[1, false, 'no', 'f1', 'main'], [2, true, 'no', 'f2', 'main'], [5, false, 'yes', 'f5', 'main']])
  expect(a[0]).toMatchObject({ key: 'app-1', url: url(1), project: 'app', mine: true })
  const g = githubMine([{ number: 7, state: 'open', draft: true, title: 'x', user: { login: 'User-A' }, head: { ref: 'f7' }, base: { ref: 'main' } }, { number: 8, state: 'open', user: { login: 'user-b' } }, { number: 9, state: 'closed', user: { login: 'user-a' } }], 'user-a', GH)
  expect(g.map(p => [p.n, p.draft, p.url])).toEqual([[7, true, 'https://github.com/org-b/repo-b/pull/7']])
  expect(githubMine([{ number: 7, state: 'open', user: { login: 'user-a' } }], '', GH)).toEqual([])
})

function world(o: { max?: number; n?: number; tick?: number } = {}) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' }, web: { path: '/r/web' } }))
  if (o.max) h.files.set(`${L}/config.json`, JSON.stringify({ pane: { myPrsMax: o.max } }))
  h.files.set(`${L}/threads/t4/thread.json`, JSON.stringify({ id: 't4', state: 'closed', pr: { host: 'azure', org: 'org-a', project: 'proj-a', repo: 'repo-a', id: 1, how: 'you passed pr' } }))
  h.files.set(`${L}/threads/t6/thread.json`, JSON.stringify({ id: 't6', state: 'open', pr: { host: 'azure', org: 'org-a', project: 'proj-a', repo: 'repo-a', id: 2, how: 'you started a review for it' } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: a.includes('/r/app') ? 'https://dev.azure.com/org-a/proj-a/_git/repo-a\n' : 'https://github.com/org-b/repo-b.git\n' } : { exitCode: 1, stdout: '' })
  const asked: string[] = []
  const get: Getter = {
    gh: async p => (asked.push(p), { ok: true, data: [] }),
    az: async u => {
      asked.push(u)
      const n = Number(/pullRequests\/(\d+)|refs%2Fpull%2F(\d+)/.exec(u)?.slice(1).find(Boolean) ?? 0)
      if (u.includes('/pullrequests?')) return { ok: true, data: { value: Array.from({ length: o.n ?? 3 }, (_, i) => ado(i + 1)) } }
      if (/pullRequests\/\d+\?/.test(u)) {
        h.clock.t += o.tick ?? 0
        return { ok: true, data: { status: n === 3 ? 'completed' : 'active', mergeStatus: n === 2 ? 'conflicts' : 'succeeded', title: `T${n}` } }
      }
      if (u.includes('/threads?')) return { ok: true, data: { value: [{ id: 1, status: 'active', comments: [{ id: 1 }] }, { id: 2, status: 'fixed', comments: [{ id: 1 }] }] } }
      if (u.includes('/build/builds?')) return { ok: true, data: { value: [{ id: 9, definition: { id: 1, name: 'ci' }, status: 'completed', result: n === 1 ? 'failed' : 'succeeded' }] } }
      return { ok: true, data: { records: [] } }
    },
  }
  return { h, asked, get, me: async (b: { host: string }) => (b.host === 'azure' ? ME : 'user-a') }
}

test('the refresh: per registered project its own repo, own active PRs, each PR check read; closed ones drop off; owning thread', async () => {
  const w = world()
  const f = await refreshMyPrs(w.h.host, { get: w.get, me: w.me })
  expect(f.prs.map(p => [p.n, p.thread ?? 'no thread', p.merge, p.active, p.comments, p.checks])).toEqual([[1, 't4', 'no', 1, 2, 'failed'], [2, 'no thread', 'yes', 1, 2, 'passed']]) // (t6 only reviews PR 2)
  expect(w.asked.filter(u => u.includes('pullrequests?'))).toEqual(['https://dev.azure.com/org-a/proj-a/_apis/git/repositories/repo-a/pullrequests?searchCriteria.status=active&searchCriteria.creatorId=u1&$top=100&api-version=7.1'])
  expect(w.asked).toContain('repos/org-b/repo-b/pulls?state=open&per_page=100')
  expect(w.h.calls.filter(c => !(c.argv[0] === 'git' && c.argv.includes('get-url')) && c.argv[0] !== 'mv').map(c => c.argv)).toEqual([]) // read-only: no git fetch or push, only the remotes (and its own file)
  expect((await readMyPrs(w.h.host))!.prs).toEqual(f.prs)
})

test('the refresh is capped (pane.myPrsMax: N more not read) and bounded in time; a login that cannot be read is a note', async () => {
  const w = world({ max: 2, n: 5 })
  const f = await refreshMyPrs(w.h.host, { get: w.get, me: w.me })
  expect([f.prs.length, f.more]).toEqual([2, 3])
  expect(w.asked.filter(u => /pullRequests\/\d+\?/.test(u))).toHaveLength(2)
  const slow = world({ n: 4, tick: 100_000 })
  const g = await refreshMyPrs(slow.h.host, { get: slow.get, me: slow.me })
  expect(g.prs.filter(p => p.why === 'not read (the refresh ran out of time)').map(p => p.n)).toEqual([3, 4]) // (not read: kept as listed)
  const none = world()
  const n = await refreshMyPrs(none.h.host, { get: none.get, me: async () => null })
  expect([n.prs, n.notes]).toEqual([[], ['app: the az login could not be read (az login)', 'web: the gh login could not be read (gh auth login)']])
})

test('the job (prcheck mine): one read of the list, its line names the count', async () => {
  const h = fakeHost(null)
  const job: any = await doJob(h, 'prcheck', { mine: true })
  expect(job.result.text).toBe('0 open PRs of yours')
  expect((await readMyPrs(h.host))!.prs).toEqual([])
})

test('the rows: the owning thread or "no thread", a newer thread check wins, a newer closed check drops it; never a review thread', () => {
  const f: MyFile = { v: 1, at: 1_000_000 - 4 * 60_000, prs: [pr(1, { thread: 't9' }), pr(2, { draft: true, merge: 'yes', active: 2, comments: 4, checks: 'failed' }), pr(3)], more: 0, notes: [] }
  const chk = (state: string, at = f.at + 1000) => ({ at, ok: true, lines: [], state, unresolved: 0, comments: 3, x: { title: 'T', draft: false, merge: 'no', pipe: 'passed' } }) as any
  const rows = mergeMine(f, [{ id: 't4', pr: { how: 'you passed pr' }, row: { url: url(1), label: 'PR 1', check: chk('open') } }, { id: 't5', pr: { how: 'you started a review for it' }, row: { url: url(2), label: 'PR 2' } }, { id: 't7', pr: {}, row: { url: url(3), label: 'PR 3', check: chk('completed') } }])
  expect(rows.map(p => myPrLine(p, f.at, 1_000_000))).toEqual(['PR 1 T1 · t4 · open · conflicts: no · comments: 0 active / 3 · checks: passed · read 4 min ago', 'PR 2 T2 · no thread · draft · conflicts: yes · comments: 2 active / 4 · checks: failed · read 4 min ago'])
  expect(myPrLine(pr(3, { active: null, checks: undefined, why: 'no network' }), f.at, f.at + 3 * 3_600_000)).toBe('PR 3 T3 · no thread · open · conflicts: no · comments: ? active / 1 · read 3 h ago (no network)')
})

test('Fix shows for active comments, conflicts or failed checks only; the brief is made by script', () => {
  expect([pr(1), pr(2, { merge: 'yes' }), pr(3, { active: 2 }), pr(4, { checks: 'failed' }), pr(5, { active: null, merge: 'unknown' })].map(fixable)).toEqual([[], ['conflicts'], ['comments'], ['checks'], []])
  const b = fixBrief(pr(2, { merge: 'yes', active: 3, checks: 'failed', failed: ['ci'] }), '/p')
  expect(b.split('\n')).toEqual([
    'PR 2 T2 (https://dev.azure.com/org-a/proj-a/_git/repo-a/pullrequest/2), project app: source branch f2, target main. Work on f2 itself, never a new branch or PR (not on it: git fetch origin f2, then the worktree skill: new app f2).',
    '- Resolve the merge conflicts with main: merge origin/main into f2, resolve every conflict, build and run the tests.',
    '- Address the 3 active review comments: read the threads in full with the ado skill (node /p/scripts/ado.mjs threads --pr 2 --status active), change the code for each; a reply or a thread status only as a lean_report action (the desk's gates apply).',
    '- Fix the failed checks (ci): read their logs first.',
    "Then run the review skill and report ready to push: the push to the PR branch goes through the desk's push gate and the user's approval at the desk; nothing is pushed, sent or resolved without it.",
  ])
  expect(fixBrief(pr(1, { merge: 'yes' }), '/p')).not.toContain('review comments')
})

test('Fix: the live or closed thread of the PR is sent the brief (a closed one reopens), no thread starts one on the source branch', async () => {
  const h = fakeHost(null)
  const own = (id: string, n: number, state: string, how = 'you passed pr') => h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, state, pr: { host: 'azure', org: 'org-a', project: 'proj-a', repo: 'repo-a', id: n, how } }))
  own('t4', 1, 'open')
  own('t5', 3, 'closed')
  own('t6', 2, 'open', 'you started a review for it')
  h.files.set(`${L}/my-prs.json`, JSON.stringify({ v: 1, at: 1, more: 0, notes: [], prs: [pr(1, { thread: 't4', active: 1 }), pr(2, { merge: 'yes' }), pr(3, { thread: 't5', checks: 'failed' }), { ...pr(4, { merge: 'yes' }), mine: false }, pr(5)] }))
  const runs: any[] = []
  const run = async (i: any) => (runs.push(i), { ok: true, text: 'ok' })
  for (const [k, t] of [['app-1', 't4'], ['app-3', undefined], ['app-2', 't6']] as const) expect((await fixPr(h.host, '/p', k, t, run)).ok).toBe(true)
  expect(runs.map(r => [r.action, r.tN, r.title, r.project, r.pr, r.onBranch])).toEqual([['send', 't4', undefined, undefined, undefined, undefined], ['send', 't5', undefined, undefined, undefined, undefined], ['new', undefined, 'Fix PR 2', 'app', url(2), 'f2']])
  expect(runs[2].text).toBe(fixBrief(pr(2, { merge: 'yes' }), '/p'))
  runs.length = 0
  expect(await fixPr(h.host, '/p', 'app-4', undefined, run)).toEqual({ ok: false, text: 'Fix: PR 4 was not created by you (the signed-in user): only your own PRs are fixed' })
  expect((await fixPr(h.host, '/p', 'app-5', undefined, run)).text).toContain('has no active comments, conflicts or failed checks')
  expect((await fixPr(h.host, '/p', 'app-9', undefined, run)).text).toContain('not in the last list')
  expect(runs).toEqual([])
})
