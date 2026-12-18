// 1.0.48 (pr-check-from-overview): the PR link, the READ-ONLY check of a PR (canned forge answers, both forges), "new since the last check", one line per kind of failure, the refusal for
// another project's PR, and the typed step (the last snapshot, a job started, the forge never read by the desk).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { doJob } from './jobfake'
import { blockOf, failSnap, forgeGetter, prLabelOf, prUrlOf, readSnap, runPrCheck, snapAge, whyOf } from './prcheck'
import type { Getter } from './prcheck'
import { ownPrLine, prCheckStep, prRowOf } from './prcheckstep'
import { leanThread } from './threads'

const L = '/h/.lean-agent'
const GH_PR = { host: 'github', org: 'acme', project: '', repo: 'app', id: 4321, number: 4321, url: 'https://github.com/acme/app/pull/4321', since: 1, how: 'you passed pr' }
const ADO_PR = { host: 'azure', org: 'acme', project: 'shop floor', repo: 'app', id: 4321, number: 4321, url: 'x', since: 1, how: 'it opened the PR' }

function world(pr: unknown, origin = 'https://github.com/acme/app.git') {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, ...(pr ? { pr } : {}) }))
  const gits: string[][] = []
  h.git.handler = a => {
    gits.push(a)
    return a.includes('get-url') ? { exitCode: 0, stdout: origin + '\n' } : { exitCode: 1, stdout: '' }
  }
  return { h, gits }
}

// ---- canned forge answers
type GH = { state?: string; merged?: boolean; mergeable?: boolean; comments?: number; checks?: unknown[]; statuses?: unknown[] }
const github = (o: GH = {}): { get: Getter; asked: string[] } => {
  const asked: string[] = []
  const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: from + i }))
  return {
    asked,
    get: {
      az: async () => ({ ok: false, why: 'unused' }),
      gh: async path => {
        asked.push(path)
        if (/\/pulls\/4321$/.test(path)) return { ok: true, data: { state: o.state ?? 'open', merged: o.merged ?? false, mergeable: o.mergeable ?? true, mergeable_state: o.mergeable === false ? 'dirty' : 'clean', head: { sha: 'abc123' } } }
        if (path.endsWith('/pulls/4321/comments')) return { ok: true, data: ids(o.comments ?? 0) }
        if (path.endsWith('/issues/4321/comments')) return { ok: true, data: [] }
        if (path.endsWith('/pulls/4321/reviews')) return { ok: true, data: [{ id: 900, body: '' }] } // an approval with no text: no comment
        if (path.includes('/check-runs')) return { ok: true, data: { check_runs: o.checks ?? [{ name: 'build', status: 'completed', conclusion: 'success' }] } }
        if (path.includes('/status')) return { ok: true, data: { state: 'success', statuses: o.statuses ?? [] } }
        return { ok: false, why: `unexpected ${path}` }
      },
    },
  }
}
const FAILED = [
  { name: 'build', status: 'completed', conclusion: 'success' },
  { name: 'unit tests', status: 'completed', conclusion: 'failure', output: { title: 'tests', summary: 'FAIL src/a.test.ts: expected 2, got 3\nmore lines' } },
  { name: 'lint', status: 'completed', conclusion: 'timed_out', output: { summary: '' } },
]

type ADO = { status?: string; merge?: string; failed?: boolean; unresolved?: boolean }
const azure = (o: ADO = {}): Getter => ({
  gh: async () => ({ ok: false, why: 'unused' }),
  az: async url => {
    if (url.includes('/pullRequests/4321/threads')) return { ok: true, data: { value: [{ id: 1, status: o.unresolved === false ? 'fixed' : 'active', comments: [{ id: 1, commentType: 'text' }] }, { id: 2, status: 'fixed', comments: [{ id: 1, commentType: 'text' }, { id: 2, commentType: 'text', isDeleted: true }] }, { id: 3, comments: [{ id: 1, commentType: 'system' }] }] } }
    if (/\/pullRequests\/4321\?/.test(url)) return { ok: true, data: { status: o.status ?? 'active', mergeStatus: o.merge ?? 'succeeded' } }
    if (url.includes('/build/builds?')) return { ok: true, data: { value: [{ id: 77, status: 'completed', result: o.failed ? 'failed' : 'succeeded', definition: { id: 5, name: 'ci' } }, { id: 60, status: 'completed', result: 'failed', definition: { id: 5, name: 'ci' } }] } }
    if (url.includes('/builds/77/timeline')) return { ok: true, data: { records: [{ id: 'j1', type: 'Job', name: 'build', result: 'failed', issues: [] }, { type: 'Task', parentId: 'j1', name: 'Run', result: 'failed', issues: [{ type: 'error', message: '##[error]tsc: error TS2322 in a.ts\nmore' }] }, { id: 'j2', type: 'Job', name: 'unit tests', result: 'failed', issues: [{ type: 'error', message: '2 tests failed' }] }, { id: 'j3', type: 'Job', name: 'lint', result: 'succeeded' }] } }
    return { ok: false, why: `unexpected ${url}` }
  },
})

test('the PR link: GitHub and Azure DevOps from the recorded PR, the stored URL as a fallback, nothing without a PR', () => {
  expect(prUrlOf(GH_PR)).toBe('https://github.com/acme/app/pull/4321')
  expect(prUrlOf(ADO_PR)).toBe('https://dev.azure.com/acme/shop%20floor/_git/app/pullrequest/4321')
  expect(prUrlOf({ url: 'https://github.com/acme/lib/pull/9' })).toBe('https://github.com/acme/lib/pull/9') // another org's PR is shown (the check refuses it)
  expect(prUrlOf({ number: 12, url: 'javascript:alert(1)' })).toBeNull()
  expect(prUrlOf({ url: 'https://example.com/pull/9' })).toBeNull()
  expect(prUrlOf(undefined)).toBeNull()
  expect(prUrlOf({})).toBeNull()
  expect(prLabelOf(GH_PR)).toBe('PR 4321')
  expect(prLabelOf({})).toBe('')
})

test('check, GitHub: new comments and a failed pipeline (failing job and its first error line, at most 5), a', async () => {
  const { h } = world(GH_PR)
  const f = github({ comments: 2, checks: FAILED })
  const r = await runPrCheck(h.host, 't5', { get: f.get })
  expect(r.ok).toBe(true)
  expect(r.snap!.lines).toEqual(['first check: pipeline failed: unit tests / lint', 'PR 4321: open', 'comments: 2', 'pipeline: failed (2 jobs)', '  unit tests: FAIL src/a.test.ts: expected 2, got 3', '  lint: timed_out'])
  expect(r.snap!.news).toContain('pipeline failed')
  expect(r.text.split('\n').length).toBeLessThanOrEqual(10)
  expect(r.text.split('\n')[0]).toBe('checked just now')
  expect(f.asked.every(p => p.startsWith('repos/acme/app/'))).toBe(true) // GETs of this repository only
  expect(await readSnap(h.host, 't5')).toMatchObject({ v: 1, ok: true, pr: 4321, state: 'open', comments: 2 })
})

test('check, Azure DevOps: unresolved threads (system and deleted comments left out), a merge conflict, the', async () => {
  const { h } = world(ADO_PR, 'https://dev.azure.com/acme/shop%20floor/_git/app')
  const r = await runPrCheck(h.host, 't5', { get: azure({ merge: 'conflicts', failed: true }), mine: async () => true })
  expect(r.snap!.x).toEqual({ title: '', draft: false, merge: 'yes', pipe: 'failed', mine: true }) // 1.0.60: kept for the pane's own-PR list
  // a creator read that fails keeps what the last check of THIS PR knew; a failed check of ANOTHER PR keeps nothing of the old one
  expect((await runPrCheck(h.host, 't5', { get: azure({}), mine: async () => undefined })).snap!.x!.mine).toBe(true)
  expect((await runPrCheck(h.host, 't5', { get: azure({}), mine: async () => false })).snap!.x!.mine).toBe(false)
  expect(failSnap({ ...r.snap!, url: 'old' }, { at: 1, pr: 9, url: 'new' }, 'x')).toEqual({ v: 1, at: 1, ok: false, why: 'check failed: x', pr: 9, url: 'new', lines: ['check failed: x'] })
  expect(ownPrLine('t5', { url: 'u', label: 'PR 9', check: { at: 1, lines: [], ok: true, state: 'open', conflict: false, x: { title: 'a\u001b[1m\nb', draft: false, merge: 'no' } } }, 1)).toContain('PR 9 a [1m b · t5 · open · conflicts: no')
  expect(ownPrLine('t5', { url: 'u', label: 'PR 9', check: { at: 1, lines: [], ok: true, state: 'open', conflict: false } }, 1)).toContain('conflicts: no')
  expect(r.snap!.lines).toEqual(['first check: pipeline failed: build / unit tests, merge conflict, 1 unresolved thread', 'PR 4321: open, merge conflict', 'comments: 2, 1 unresolved thread', 'pipeline: failed (2 jobs)', '  build: tsc: error TS2322 in a.ts', '  unit tests: 2 tests failed'])
  expect(r.snap!.failed).toEqual(['build', 'unit tests'])
})

test('check: at most 5 failed jobs are named', async () => {
  const { h } = world(GH_PR)
  const many = Array.from({ length: 8 }, (_, i) => ({ name: `job${i}`, status: 'completed', conclusion: 'failure', output: { summary: `boom ${i}` } }))
  const r = await runPrCheck(h.host, 't5', { get: github({ checks: many }).get })
  expect(r.snap!.lines.filter(l => l.startsWith('  '))).toHaveLength(5)
  expect(r.snap!.lines).toContain('pipeline: failed (8 jobs)')
  expect(r.snap!.lines[0]).toContain('job0 / job1 / job2 / job3 / job4 / 3 more')
  expect(r.text.split('\n').length).toBeLessThanOrEqual(10)
})

test('check: a completed PR and an abandoned one show their state and read no pipeline; a conflict and an', async () => {
  const done = world(GH_PR)
  const merged = github({ state: 'closed', merged: true })
  expect((await runPrCheck(done.h.host, 't5', { get: merged.get })).snap!.lines).toEqual(['first check', 'PR 4321: completed', 'comments: 0'])
  expect(merged.asked.some(p => p.includes('check-runs'))).toBe(false)
  const aband = world(ADO_PR, 'https://dev.azure.com/acme/shop%20floor/_git/app')
  expect((await runPrCheck(aband.h.host, 't5', { get: azure({ status: 'abandoned', unresolved: false }) })).snap!.lines[1]).toBe('PR 4321: abandoned')
  const conflict = world(GH_PR)
  expect((await runPrCheck(conflict.h.host, 't5', { get: github({ mergeable: false }).get })).snap!.lines.slice(0, 2)).toEqual(['first check: merge conflict', 'PR 4321: open, merge conflict'])
  const green = world(GH_PR)
  const g = await runPrCheck(green.h.host, 't5', { get: github().get })
  expect(g.snap!.lines).toEqual(['first check', 'PR 4321: open', 'comments: 0', 'pipeline: passed'])
  expect(g.snap!.news).toBeUndefined()
})

test('new since the last check: the hash tells; the same PR says "no change", a new comment and a new failure are named', async () => {
  const { h } = world(GH_PR)
  const first = await runPrCheck(h.host, 't5', { get: github({ comments: 3 }).get })
  h.clock.t += 60_000
  const same = await runPrCheck(h.host, 't5', { get: github({ comments: 3 }).get })
  expect(same.snap!.hash).toBe(first.snap!.hash)
  expect(same.snap!.lines[0]).toBe('no change since the last check')
  expect(same.snap!.news).toBeUndefined()
  h.clock.t += 60_000
  const more = await runPrCheck(h.host, 't5', { get: github({ comments: 5, checks: FAILED }).get })
  expect(more.snap!.hash).not.toBe(first.snap!.hash)
  expect(more.snap!.lines[0]).toBe('2 new comments, pipeline failed: unit tests / lint')
  expect(more.snap!.news).toBe('2 new comments, pipeline failed: unit tests / lint')
  h.clock.t += 60_000
  const again = await runPrCheck(h.host, 't5', { get: github({ comments: 5, checks: FAILED }).get })
  expect(again.snap!.lines[0]).toBe('no change since the last check') // the failure is not news twice
})

test('a forge call that fails is ONE line by kind, never a throw, no token in it; the last good check stays', async () => {
  const kinds: [string, number, string, RegExp][] = [
    ['GitHub', 4, 'gh: To get started with GitHub CLI, please run: gh auth login', /^not logged in to GitHub \(gh auth login\)$/],
    ['GitHub', 1, 'error connecting to api.github.com: could not resolve host', /^no network/],
    ['GitHub', 1, 'gh: API rate limit exceeded for user (HTTP 403)', /^GitHub rate limit reached/],
    ['GitHub', 1, 'gh: Not Found (HTTP 404)', /404/],
    ['GitHub', 127, 'gh: command not found', /^gh is not installed$/],
    ['Azure DevOps', 22, 'curl: (22) The requested URL returned error: 401', /^not logged in to Azure DevOps \(az login\)$/],
    ['Azure DevOps', 6, 'curl: (6) Could not resolve host: dev.azure.com', /^no network/],
    ['Azure DevOps', 22, 'curl: (22) The requested URL returned error: 429', /rate limit/],
    ['Azure DevOps', 22, 'curl: (22) returned error: 403', /403/],
    ['GitHub', 1, 'something odd happened\nwith Bearer abcdefghijklmnop12345', /^GitHub read failed: something odd happened with Bearer \*\*\*$/],
  ]
  for (const [forge, code, text, want] of kinds) {
    const w = whyOf(forge as 'GitHub', code, text)
    expect(w).toMatch(want)
    expect(w.includes('\n')).toBe(false)
    expect(w).not.toContain('abcdefghijklmnop')
  }
  const { h } = world(GH_PR)
  const ok = await runPrCheck(h.host, 't5', { get: github({ comments: 1 }).get })
  h.clock.t += 120_000
  const bad = await runPrCheck(h.host, 't5', { get: { az: async () => ({ ok: false, why: 'x' }), gh: async () => ({ ok: false, why: 'no network (the forge could not be reached)' }) } })
  expect(bad.ok).toBe(false)
  expect(bad.snap!.lines).toEqual(['check failed: no network (the forge could not be reached)'])
  expect(bad.snap).toMatchObject({ ok: false, hash: ok.snap!.hash, goodAt: ok.snap!.at })
  expect(bad.text).toContain('last good check 2 min ago')
  h.clock.t += 60_000
  const after = await runPrCheck(h.host, 't5', { get: github({ comments: 1 }).get })
  expect(after.snap!.lines[0]).toBe('no change since the last check') // compared with the last good check, not with the failure
})

test('the real getter: gh api (GET) and curl with the token on stdin, never in an argument; gh failing is a', async () => {
  const { h } = world(GH_PR)
  let ghFail = true
  h.gh.handler = a => {
    expect(a[0]).toBe('api')
    expect(a.join(' ')).not.toMatch(/-X|--method|--input|-f |-F /) // a read: no method, no body
    return ghFail ? { exitCode: 4, stdout: '', stderr: 'gh auth login' } : { exitCode: 0, stdout: JSON.stringify({ state: 'open', merged: false, mergeable: true, head: { sha: 'abc' } }) }
  }
  const failed = await runPrCheck(h.host, 't5')
  expect(failed.snap!.lines).toEqual(['check failed: not logged in to GitHub (gh auth login)'])
  ghFail = false
  const g = forgeGetter(h.host)
  expect(await g.gh('repos/acme/app/pulls/4321')).toMatchObject({ ok: true })
  // Azure DevOps: the bearer token reaches curl on stdin only
  const a = world(ADO_PR, 'https://dev.azure.com/acme/shop%20floor/_git/app')
  const argvs: string[][] = []
  let stdin = ''
  a.h.exec.handler = (argv, c) => {
    argvs.push(argv)
    if (argv[0] === 'az') return { exitCode: 0, stdout: 'SECRET-TOKEN-123\n' }
    stdin = String((c as any)?.init?.stdin ?? '')
    return { exitCode: 22, stdout: '', stderr: 'curl: (22) The requested URL returned error: 401 SECRET-TOKEN-123' }
  }
  const r = await runPrCheck(a.h.host, 't5')
  expect(r.snap!.lines).toEqual(['check failed: not logged in to Azure DevOps (az login)'])
  expect(JSON.stringify(r)).not.toContain('SECRET-TOKEN')
  expect(argvs.some(x => x.join(' ').includes('SECRET-TOKEN'))).toBe(false)
  expect(argvs.filter(x => x[0] === 'curl').every(x => !x.includes('-X') && !x.includes('POST') && !x.includes('PATCH'))).toBe(true)
  void stdin
})

test('a PR of another project is shown but the check refuses it in one line, and asks the forge nothing; no PR, no check', async () => {
  const other = world({ ...GH_PR, org: "acme", repo: "lib", url: 'https://github.com/acme/lib/pull/4321' })
  const f = github()
  const r = await runPrCheck(other.h.host, 't5', { get: f.get })
  expect(r.ok).toBe(false)
  expect(r.snap!.lines).toHaveLength(1)
  expect(r.snap!.lines[0]).toContain('check failed: not checked: this URL points at acme/lib, not the project of t5 (acme/app)')
  expect(f.asked).toEqual([])
  expect((await prRowOf(other.h.host, 't5', { ...GH_PR, org: "acme", repo: "lib" }))!.url).toBe('https://github.com/acme/lib/pull/4321') // the link is still shown
  const none = world(undefined)
  expect((await runPrCheck(none.h.host, 't5', { get: f.get })).text).toBe('t5 has no PR to check')
  expect(await prRowOf(none.h.host, 't5', undefined)).toBeNull()
  expect((await runPrCheck(none.h.host, 'nope')).ok).toBe(false)
})

test('the typed step: no PR is refused; with a PR it starts the detached job and shows the last snapshot; a', async () => {
  const { h } = world(GH_PR)
  const noPr = world(undefined)
  const bad = await leanThread(noPr.h.host, '/p', { action: 'pr-check', tN: 't5' } as any)
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('has no PR to check')
  expect((await leanThread(h.host, '/p', { action: 'pr-check', tN: 'x' } as any)).ok).toBe(false)
  const started = await leanThread(h.host, '/p', { action: 'pr-check', tN: 't5' } as any)
  expect(started.ok).toBe(true)
  expect(started.text).toMatch(/^no check yet: started j\d+: new check/)
  expect(h.calls.filter(c => c.argv[0] === 'sh')).toHaveLength(1) // the one detached start; gh, curl and az are never run by the desk
  expect(h.calls.some(c => ['gh', 'curl', 'az'].includes(c.argv[0]!))).toBe(false)
  // the job runs (in the specs: in process) and writes the snapshot; the step then returns the same block
  h.gh.handler = a => {
    if (/pulls\/4321$/.test(a[a.length - 1]!)) return { exitCode: 0, stdout: JSON.stringify({ state: 'open', merged: false, mergeable: true, head: { sha: 'abc' } }) }
    if (/\/status/.test(a[a.length - 1]!)) return { exitCode: 0, stdout: JSON.stringify({ state: 'pending', statuses: [] }) }
    if (a.includes('--paginate') && !/check-runs/.test(a[a.length - 1]!)) return { exitCode: 0, stdout: '[]' }
    return { exitCode: 0, stdout: JSON.stringify({ total_count: 1, check_runs: [{ name: 'build', status: 'completed', conclusion: 'failure', output: { summary: 'compile error' } }] }) }
  }
  const job: any = await doJob(h, 'prcheck', { thread: 't5' })
  expect(job.state ?? job.job?.state ?? 'done').toMatch(/done|ok/)
  const snap = await readSnap(h.host, 't5')
  expect(snap!.lines).toEqual(['first check: pipeline failed: build', 'PR 4321: open', 'comments: 0', 'pipeline: failed (1 job)', '  build: compile error'])
  const shown = await prCheckStep(h.host, '/p', 't5')
  expect(shown.text.split('\n')).toEqual(['checked just now (the forge was not asked again)', ...snap!.lines])
  expect(shown.text.split('\n').length).toBeLessThanOrEqual(10)
  h.clock.t += 5 * 60_000
  const later = await leanThread(h.host, '/p', { action: 'pr-check', tN: 't5' } as any)
  expect(later.text.split('\n')[0]).toMatch(/^checked 5 min ago \(started j\d+: new check, ask pr-check t5 again in a minute\)$/)
  expect(later.text.split('\n').slice(1)).toEqual(snap!.lines) // the same block as the card shows
})

test('the block: the age line first, never over 10 lines or 160 characters; the age words', () => {
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i} ${'x'.repeat(200)}`)
  const b = blockOf({ v: 1, at: 0, ok: true, pr: 1, url: 'u', lines } as any, 4 * 60_000)
  expect(b).toHaveLength(10)
  expect(b[0]).toBe('checked 4 min ago')
  expect(b.every(l => l.length <= 160)).toBe(true)
  expect(snapAge(0, 20_000)).toBe('checked just now')
  expect(snapAge(0, 3 * 3_600_000)).toBe('checked 3 h ago')
  expect(snapAge(0, 3 * 86_400_000)).toBe('checked 3 d ago')
})

// 1.0.48 review fix 3: every page of the check runs, startup_failure / action_required / cancelled count as failing, and the legacy commit statuses are read
const runOf = (name: string, conclusion: string | null, status = 'completed') => ({ name, status, conclusion })
const page = (runs: unknown[]) => JSON.stringify({ total_count: 150, check_runs: runs })
async function ghLines(checkPages: string, status: unknown = { state: 'pending', statuses: [] }) {
  const { h } = world(GH_PR)
  h.gh.handler = a => {
    const path = a[a.length - 1]!
    if (/pulls\/4321$/.test(path)) return { exitCode: 0, stdout: JSON.stringify({ state: 'open', merged: false, mergeable: true, head: { sha: 'abc' } }) }
    if (/check-runs/.test(path)) return { exitCode: 0, stdout: a.includes('--paginate') ? checkPages : page([]) } // (an unpaginated ask would see no run at all)
    if (/\/status/.test(path)) return { exitCode: 0, stdout: JSON.stringify(status) }
    return { exitCode: 0, stdout: '[]' }
  }
  return (await runPrCheck(h.host, 't5')).snap!.lines
}

test('check, GitHub: a failing run on page 2 is found (gh api --paginate), the pipeline is not "passed"', async () => {
  const p1 = page(Array.from({ length: 100 }, (_, i) => runOf(`ok${i}`, 'success')))
  const p2 = page([runOf('deploy', 'failure')])
  const lines = await ghLines(p1 + p2)
  expect(lines).toContain('pipeline: failed (1 job)')
  expect(lines).toContain('  deploy: failure')
})

test('check, GitHub: startup_failure, action_required and cancelled are failing (cancelled decided: it never', async () => {
  const lines = await ghLines(page([runOf('build', 'success'), runOf('a', 'startup_failure'), runOf('b', 'action_required'), runOf('c', 'cancelled')]))
  expect(lines).toContain('pipeline: failed (3 jobs)')
  expect(lines).toEqual(expect.arrayContaining(['  a: startup_failure', '  b: action_required', '  c: cancelled']))
})

test('check, GitHub: a failed legacy commit status fails the pipeline; a pending one is running; a success is', async () => {
  const green = page([runOf('build', 'success')])
  expect(await ghLines(green, { state: 'failure', statuses: [{ context: 'ci/legacy', state: 'failure', description: 'build broke' }] })).toEqual(expect.arrayContaining(['pipeline: failed (1 job)', '  ci/legacy: build broke']))
  expect(await ghLines(green, { state: 'pending', statuses: [{ context: 'ci/legacy', state: 'pending' }] })).toContain('pipeline: running')
  expect(await ghLines(green, { state: 'success', statuses: [{ context: 'ci/legacy', state: 'success' }] })).toContain('pipeline: passed')
  expect(await ghLines(page([]), { state: 'pending', statuses: [{ context: 'ci/legacy', state: 'error', description: '' }] })).toContain('pipeline: failed (1 job)') // statuses alone, no check run
  expect(await ghLines(page([]))).toContain('pipeline: none found')
})
