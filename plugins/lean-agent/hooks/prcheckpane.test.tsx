// 1.0.48 (pr-check-from-overview): the thread card of the desk pane shows the PR as a link, a "Check PR" button and the last snapshot with its age, on the terminal and the desktop surface;
// a thread without a PR shows none of it; the render never runs a process and reads one file more per thread that has a PR; the button starts the job (the desk never reads the forge).
import { expect, test } from 'claude-code/testing'
import { fakeHost, ROOT, pane, templates } from './fake'
import { counting } from './jobfake'
import { openCard } from './panetools'
import { loadView, resetViewCache } from './view'
import { resetLocks } from './threads'
import { seedDoctor } from './doctorseed'
import { ownPrLine, prRowOf } from './prcheckstep'
import type { PrSnap } from './prcheck'

const SID = '11111111-2222-3333-4444-555555555555'
const PANE = pane('terminal', 30)
const GH = { host: 'github', org: 'acme', project: '', repo: 'app', id: 4321, number: 4321, url: 'https://github.com/acme/app/pull/4321', since: 1, how: 'you passed pr' }
const ADO = { host: 'azure', org: 'acme', project: 'shop', repo: 'app', id: 77, number: 77, url: 'https://dev.azure.com/acme/shop/_git/app/pullrequest/77', since: 1, how: 'it opened the PR' }
const SNAP: PrSnap = { v: 1, at: 1_000_000 - 4 * 60_000, ok: true, goodAt: 1_000_000 - 4 * 60_000, pr: 4321, url: GH.url, state: 'open', hash: 'h1', comments: 5, failed: ['build', 'unit tests'], lines: ['2 new comments, pipeline failed: build / unit tests', 'PR 4321: open', 'comments: 5', 'pipeline: failed (2 jobs)', '  build: tsc error', '  unit tests: 2 tests failed'], news: '2 new comments, pipeline failed: build / unit tests' }

function setup(on: any = null) {
  resetLocks()
  resetViewCache()
  const h = fakeHost(on)
  const f = (p: string, o: unknown) => h.files.set(`/h/.lean-agent/${p}`, typeof o === 'string' ? o : JSON.stringify(o))
  templates(h, ROOT, '# {{id}}', true)
  f('projects.json', { app: { path: '/r/app' } })
  const mk = (id: string, pr?: unknown) => f(`threads/${id}/thread.json`, { id, title: `title ${id}`, project: 'app', state: 'open', sid: id === 't1' ? SID : '', created: 1, lastWake: 0, delivered: 0, ...(pr ? { pr } : {}) })
  mk('t1', GH)
  mk('t2')
  mk('t3', ADO)
  f('threads/t1/pr-check.json', SNAP)
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://github.com/acme/app.git\n' } : { exitCode: 1, stdout: '' })
  h.claude.handler = (a: string[]) => (a[0] === 'agents' && a[1] === '--json' ? { exitCode: 0, stdout: '[]' } : { exitCode: 0, stdout: '' })
  if (on) on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  return h
}
const inDesk = async ($: any, h: any) => {
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  await seedDoctor(h, ROOT)
}
const texts = (nodes: any[]) => nodes.map(n => String(n.text ?? ''))

test('the card: a PR link (GitHub and Azure DevOps), Check PR and the last snapshot with its age, on the terminal and the desktop', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  await inDesk($, h)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as any)
    await openCard(ui, 't1')
    await openCard(ui, 't2')
    await openCard(ui, 't3')
    const links = await ui.findAll({ type: 'Link' })
    expect([...new Set(links.map((l: any) => l.props?.href))].sort()).toEqual([ADO.url, GH.url].sort()) // (1.0.60: t3's PR is also a row of My open PRs)
    expect(texts(links).some(t => t.endsWith('PR 4321'))).toBe(true) // (the terminal draws the URL beside the label when it has no hyperlinks)
    expect(texts(links).some(t => t.endsWith('PR 77'))).toBe(true)
    expect(await ui.find({ type: 'Button', key: 'pr-check-t3' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'pr-check-t2' })).toBeFalsy() // t2 has no PR: no button
    expect((await ui.find({ type: 'Button', key: 'pr-check-t1' }))?.text).toContain('Check PR')
    expect(await ui.find({ type: 'Text', text: /checked 4 min ago/ })).toBeTruthy() // the snapshot's age
    expect(await ui.find({ type: 'Text', text: /2 new comments, pipeline failed: build \/ unit tests/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /not checked yet/ })).toBeTruthy() // t3 has a PR and no snapshot yet
    await ui.unmount()
  }
})

test('the render never reads the forge: no process of any kind is started for the PR rows, one file read per', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  await inDesk($, h)
  const ui = await $.ui.mount(PANE as any)
  await openCard(ui, 't1')
  const before = h.calls.length
  expect(await ui.find({ type: 'Button', key: 'pr-check-t1' })).toBeTruthy()
  expect(h.calls.slice(before).filter(c => ['gh', 'az', 'curl', 'sh'].includes(c.argv[0]!))).toEqual([]) // drawing again starts nothing
  expect(h.calls.filter(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toEqual([]) // and nothing ever asked a forge
  const jobs = () => h.calls.filter(c => c.argv[0] === 'sh' && JSON.stringify(c.argv).includes('prcheck'))
  expect(jobs()).toHaveLength(0)
  await ui.press({ key: 'pr-check-t1' })
  expect(jobs()).toHaveLength(1) // the detached job: one process that returns at once
  expect(h.calls.some(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toBe(false)
  expect(JSON.stringify(h.calls.map(c => c.argv))).toContain('prcheck')
  await ui.unmount()
})

test('the view row of a thread with a PR: the link, the label and the snapshot; at most ONE file read and no process; a', async () => {
  const h = setup()
  const c = counting(h.host)
  const row = await prRowOf(c.host, 't1', GH)
  expect(row).toMatchObject({ url: GH.url, label: 'PR 4321', check: { ok: true, news: SNAP.news } })
  expect(row!.check!.lines).toEqual(SNAP.lines)
  expect(c.ops.runs).toEqual([])
  expect(c.ops.read + c.ops.stat + c.ops.exists + c.ops.list).toBeLessThanOrEqual(2)
  c.reset()
  expect(await prRowOf(c.host, 't2', undefined)).toBeNull()
  expect(c.ops.read + c.ops.stat + c.ops.exists + c.ops.list + c.ops.runs.length).toBe(0)
  const v = await loadView(h.host)
  expect(v.threads.find(t => t.id === 't1')!.pr).toMatchObject({ url: GH.url, label: 'PR 4321' })
  expect(v.threads.find(t => t.id === 't2')!.pr).toBeUndefined()
  expect(v.threads.find(t => t.id === 't3')!.pr).toEqual({ url: ADO.url, label: 'PR 77' })
})

// 1.0.60: My open PRs: the user's own PRs of their threads (the last check says the signed-in user created it, or the thread's push opened it), never a review
// thread's or someone else's; a completed one shows for a day; the LAST KNOWN state with its age; "Check PRs" starts ONE job, "Check" the PR check of that row
test('My open PRs: own PRs only, the last check\'s status, conflicts, comments, checks and age; Check PRs is one job', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  const f = (id: string, pr: { id?: number; how?: string }, snap?: object) => {
    h.files.set(`/h/.lean-agent/threads/${id}/thread.json`, JSON.stringify({ id, title: id, project: 'app', state: id === 't6' ? 'closed' : 'open', sid: '', created: 1, lastWake: 0, delivered: 0, pr: { ...GH, ...pr } }))
    if (snap) h.files.set(`/h/.lean-agent/threads/${id}/pr-check.json`, JSON.stringify({ ...SNAP, url: `https://github.com/acme/app/pull/${pr.id ?? 4321}`, ...snap }))
  }
  const x = (o: object = {}) => ({ x: { title: 'Fix save', draft: false, merge: 'no', pipe: 'failed', mine: true, ...o } })
  f('t1', {}, { ...x({ draft: true }), unresolved: 2 })
  f('t4', { how: 'you started a review for it', id: 5 }, x())
  f('t5', { id: 6 }, x({ mine: false }))
  f('t6', { id: 7 }, { ...x(), state: 'completed', at: 1_000_000 - 2 * 86_400_000 })
  f('t7', { id: 8 }, { ...x({ merge: 'unknown', pipe: undefined }), state: 'open', at: 1_000_000 - 3 * 3_600_000, ok: false })
  const v = await loadView(h.host)
  expect(v.prs!.map(p => p.id).sort()).toEqual(['t1', 't3', 't7'])
  const line = (id: string) => ownPrLine(id, v.prs!.find(p => p.id === id)!.row, 1_000_000)
  expect(line('t1')).toBe('PR 4321 Fix save · t1 · draft · conflicts: no · comments: 2 active / 5 · checks: failed · checked 4 min ago')
  expect(line('t3')).toBe('PR 77 · t3 · not checked yet (status, conflicts and comments are known after a check)')
  expect(line('t7')).toContain('open · conflicts: unknown · comments: ? active / 5 · checked 3 h ago (the last check failed)')
  await inDesk($, h)
  const ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Text', text: /My open PRs \(3\)/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'prs-check-t4' })).toBeFalsy()
  const jobs = () => h.calls.filter(c => c.argv[0] === 'sh' && JSON.stringify(c.argv).includes('prcheck'))
  await ui.press({ key: 'prs-check' })
  expect(jobs()).toHaveLength(1)
  expect(JSON.parse([...h.files].find(([k]) => /jobs\/j1\.args/.test(k))![1]).threads.sort()).toEqual(['t1', 't3', 't7']) // ONE job over the list
  expect(await ui.find({ type: 'Button', key: 'prs-check-t3' })).toBeTruthy() // (a row's Check is the card's pr-check of that thread: one prcheck job at a time)
  expect(h.calls.some(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toBe(false)
  await ui.unmount()
})
