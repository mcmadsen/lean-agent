// 1.0.48 (pr-check-from-overview): the thread card of the desk pane shows the PR as a link
import { expect, test } from 'claude-code/testing'
import { fakeHost, ROOT, pane, templates } from './fake'
import { counting, doJob } from './jobfake'
import { openCard } from './panetools'
import { loadView, resetViewCache } from './view'
import { resetLocks } from './threads'
import { seedDoctor } from './doctorseed'
import { ownPrLine, prRowOf } from './prcheckstep'
import { readMyPrs } from './myprs'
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
    expect(await ui.find({ type: 'Button', key: 'pr-check-t2' })).toBeFalsy() // t2 has no PR
    expect((await ui.find({ type: 'Button', key: 'pr-check-t1' }))?.text).toContain('Check PR')
    expect(await ui.find({ type: 'Text', text: /checked 4 min ago/ })).toBeTruthy() // the snapshot's age
    expect(await ui.find({ type: 'Text', text: /2 new comments, pipeline failed: build \/ unit tests/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /not checked yet/ })).toBeTruthy() // t3 has a PR and no snapshot yet
    await ui.unmount()
  }
})

test('the render never reads the forge: no process of any kind is started for the PR rows, one', { timeoutMs: 20_000 }, async ($, on) => {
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
  expect(jobs()).toHaveLength(1) // the detached job
  expect(h.calls.some(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toBe(false)
  expect(JSON.parse(h.files.get('/h/.lean-agent/jobs/j1.args.json')!)).toMatchObject({ thread: 't1', report: 'Check PR' })
  await ui.unmount()
})

test('the view row of a thread with a PR: the link, the label and the snapshot; at most ONE file', async () => {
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

// 1.0.60: My open PRs
test('My open PRs: own PRs only, the last check\'s status, conflicts, comments, checks and age', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  h.files.set('/h/.lean-agent/config.json', JSON.stringify({ pane: { myPrs: false } })) // (1.0.61: the threads' own PRs)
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
  expect(line('t7')).toContain('open · conflicts: unknown · comments: ? active / 5 · checked 3 h ago (not read: the last check failed)')
  await inDesk($, h)
  const ui = await $.ui.mount(PANE as any)
  expect((await ui.find({ type: 'Button', key: 'sec-prs' }))?.text).toBe('▾ My open PRs (3)')
  expect(await ui.find({ type: 'Button', key: 'prs-check-t4' })).toBeFalsy()
  const jobs = () => h.calls.filter(c => c.argv[0] === 'sh' && JSON.stringify(c.argv).includes('prcheck'))
  await ui.press({ key: 'prs-check' })
  expect(jobs()).toHaveLength(1)
  expect(JSON.parse([...h.files].find(([k]) => /jobs\/j1\.args/.test(k))![1]).threads.sort()).toEqual(['t1', 't3', 't7']) // ONE job over the list
  expect(await ui.find({ type: 'Button', key: 'prs-check-t3' })).toBeTruthy() // (a row's Check is the card's pr-check of that thread)
  expect(h.calls.some(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toBe(false)
  await ui.unmount()
})

// 1.0.61: the forge's list
test('My open PRs from the forge list: thread or no thread, Fix on comments / conflicts / failed', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  const row = (n: number, o: object) => ({ key: `app-${n}`, n, title: `T${n}`, draft: false, url: `https://github.com/acme/app/pull/${n}`, src: `f${n}`, tgt: 'main', project: 'app', host: 'github', mine: true, merge: 'no', active: null, comments: 1, checks: 'passed', ...o })
  h.files.set('/h/.lean-agent/my-prs.json', JSON.stringify({ v: 1, at: 1_000_000 - 60_000, more: 1, notes: [], prs: [row(4321, {}), row(9, { merge: 'yes' })] }))
  await inDesk($, h)
  const ui = await $.ui.mount(PANE as any)
  expect((await ui.find({ type: 'Button', key: 'sec-prs' }))?.text).toBe('▾ My open PRs (4)') // (2 listed, 1 more, t3's PR the list lacks)
  expect(texts(await ui.findAll({ type: 'Link' })).filter(t => t.includes(' · '))).toEqual(['PR 4321 T4321 · t1 · open · conflicts: no · comments: ? active / 1 · checks: passed · read 1 min ago', 'PR 9 T9 · no thread · open · conflicts: yes · comments: ? active / 1 · checks: passed · read 1 min ago', 'PR 77 · t3 · not checked yet'].map(t => expect.stringContaining(t)) as any)
  expect(await ui.find({ type: 'Button', key: 'prs-fix-app-4321' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'prs-check-t1' })).toBeTruthy()
  await ui.press({ key: 'prs-check' })
  expect(JSON.parse([...h.files].find(([k]) => /jobs\/j1\.args/.test(k))![1])).toMatchObject({ mine: true, threads: ['t3'], report: 'Check PRs' })
  expect(h.calls.some(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toBe(false)
  h.files.delete(`${L}/jobs/j1.json`)
  await ui.press({ key: 'prs-check-t1' })
  expect(JSON.parse(h.files.get(`${L}/jobs/j1.args.json`)!)).toMatchObject({ thread: 't1', card: true, report: 'Check' })
  await ui.press({ key: 'prs-fix-app-9' })
  const t = [...h.files].find(([k, v]) => /threads\/t\d+\/thread\.json$/.test(k) && v.includes('Fix PR 9'))
  expect(JSON.parse(t![1])).toMatchObject({ title: 'Fix PR 9', project: 'app' })
  expect(h.files.get(t![0].replace('thread.json', 'brief.md'))).toContain('Resolve the merge conflicts with main: merge origin/main into f9')
  expect([JSON.parse(t![1]).pr?.since, JSON.parse(t![1]).pr?.how]).toEqual([undefined, undefined]) // (the brief's URL is a task reference)
  expect(await ui.find({ type: 'Text', text: /Fix PR 9: started t\d+ on f9/ })).toBeTruthy()
  await ui.unmount()
})

// 1.0.69
test('Learn from PRs: on the card header while a project is registered, one job, no forge read', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  await inDesk($, h)
  let ui = await $.ui.mount(PANE as any)
  expect((await ui.find({ type: 'Button', key: 'prs-learn' }))?.text).toContain('Learn from PRs')
  await ui.press({ key: 'prs-learn' })
  expect(h.calls.filter(c => c.argv[0] === 'sh' && JSON.stringify(c.argv).includes('prlearn'))).toHaveLength(1)
  expect(h.calls.some(c => ['gh', 'az', 'curl'].includes(c.argv[0]!))).toBe(false)
  expect(await ui.find({ type: 'Text', text: /Learn from PRs: started j1/ })).toBeTruthy()
  await ui.unmount()
  h.files.set('/h/.lean-agent/projects.json', '{}')
  resetViewCache()
  ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Button', key: 'prs-check' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'prs-learn' })).toBeFalsy()
  await ui.unmount()
})

const L = '/h/.lean-agent'
// 1.0.65: the card folds
const MR = (n: number, o: object = {}) => ({ key: `app-${n}`, n, title: `T${n}`, url: `https://github.com/acme/app/pull/${n}`, project: 'app', host: 'github', mine: true, merge: 'no', active: 0, ...o })
const LIST = (...prs: object[]) => JSON.stringify({ v: 1, at: 1_000_000 - 60_000, more: 0, notes: ['web: no network'], prs })
const has = async (ui: any, key: string) => !!(await ui.find({ type: 'Button', key }))
test('My open PRs folds and stays folded: the count, Check PRs, conflicts or comments; also pane.myPrs false', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  h.files.set(`${L}/my-prs.json`, LIST(MR(4321), MR(9, { merge: 'yes' }), MR(10, { active: 2 })))
  await inDesk($, h)
  let ui = await $.ui.mount(PANE as any)
  const top = async () => [(await ui.find({ type: 'Button', key: 'sec-prs' }))?.text, await has(ui, 'prs-check'), await has(ui, 'prs-check-t1'), !!(await ui.find({ type: 'Text', text: /web: no network|^2 with conflicts or comments$/ }))?.text.startsWith('2')]
  expect(await top()).toEqual(['▾ My open PRs (4)', true, true, false])
  await ui.press({ key: 'sec-prs' })
  await ui.unmount()
  ui = await $.ui.mount(PANE as any)
  expect(await top()).toEqual(['▸ My open PRs (4)', true, false, true])
  await ui.unmount()
  h.files.set(`${L}/config.json`, '{"pane":{"myPrs":false}}')
  h.files.set(`${L}/threads/t1/pr-check.json`, JSON.stringify({ ...SNAP, x: { mine: true } }))
  resetViewCache()
  ui = await $.ui.mount(PANE as any)
  await ui.press({ key: 'sec-prs' })
  expect(await top()).toEqual(['▾ My open PRs (2)', true, true, false])
  await ui.unmount()
})
test('Check PRs and a row\'s Check drop a PR read closed (list and thread rows) for good; unreadable stays; read elsewhere: a day', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  h.files.set(`${L}/threads/t1/pr-check.json`, JSON.stringify({ ...SNAP, x: { mine: true } }))
  h.files.set(`${L}/threads/t8/thread.json`, JSON.stringify({ id: 't8', project: 'app', state: 'open', pr: { ...GH, id: 9, url: MR(9).url } }))
  h.gh.handler = a => {
    const p = a[a.length - 1]!
    const o = p === 'user' ? { login: 'u' } : /pulls\?state/.test(p) || a.includes('--paginate') ? [] : /pulls\/(4321|9)$/.test(p) ? { state: 'closed', merged: true } : {}
    return { exitCode: 0, stdout: JSON.stringify(o) }
  }
  const rows = async () => {
    resetViewCache()
    const v = await loadView(h.host)
    return [v.prs!.map(p => p.id).sort(), (await readMyPrs(h.host))?.prs.map(p => p.n), v.mine!.rows.map(p => p.n)]
  }
  await doJob(h, 'prcheck', { thread: 't1' }) // (the thread card's Check PR)
  expect((await rows())[0]).toEqual(['t1', 't3'])
  await doJob(h, 'prcheck', { mine: true, threads: ['t1', 't3'] }) // (t3: another project's PR, not read)
  expect(await rows()).toEqual([['t3'], [], []])
  resetViewCache()
  expect(ownPrLine('t3', (await loadView(h.host)).prs![0]!.row, 1_000_000)).toContain('(not read: the last check failed)')
  await doJob(h, 'prcheck', { thread: 't1' }) // (a later check from elsewhere keeps the mark)
  expect([(await rows())[0], (await loadView(h.host)).prShut]).toEqual([['t3'], ['t1']]) // (Check PRs reads it again)
  h.files.set(`${L}/my-prs.json`, LIST(MR(9), MR(10)))
  await inDesk($, h)
  const ui = await $.ui.mount(PANE as any)
  await ui.press({ key: 'prs-check-t8' })
  const args = JSON.parse([...h.files].filter(([k]) => /jobs\/j\d+\.args/.test(k)).pop()![1])
  expect(args).toMatchObject({ thread: 't8', card: true })
  await doJob(h, 'prcheck', args)
  expect(await rows()).toEqual([['t3'], [10], [10]])
  expect(await rows()).toEqual([['t3'], [10], [10]]) // (the next render too)
  // a merged Azure DevOps PR whose thread has a work item
  h.files.set(`${L}/threads/t3/thread.json`, JSON.stringify({ id: 't3', project: 'app', state: 'open', pr: ADO, workItem: { id: 55 } }))
  h.files.set(`${L}/threads/t3/pr-check.json`, JSON.stringify({ ...SNAP, pr: 77, url: ADO.url, state: 'completed', card: true }))
  expect(((await doJob(h, 'prcheck', { threads: ['t3'], card: true })) as any).result.notices[1]).toBe('PR 77 merged: press Check PR on t3 for work item 55')
  await ui.unmount()
})
