// 1.0.48 (pr-check-from-overview): the thread card of the desk pane shows the PR as a link, a "Check PR" button and the last snapshot with its age, on the terminal and the desktop surface;
// a thread without a PR shows none of it; the render never runs a process and reads one file more per thread that has a PR; the button starts the job (the desk never reads the forge).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting } from './jobfake'
import { openCard } from './panetools'
import { loadView, resetViewCache } from './view'
import { resetLocks } from './threads'
import { seedDoctor } from './doctorseed'
import { prRowOf } from './prcheckstep'
import type { PrSnap } from './prcheck'

const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = decodeURIComponent(new URL('..', (import.meta as any).url).pathname).replace(/\/$/, '')
const PANE = { plugin: 'lean-agent', component: 'Pane', requestId: 'lean-agent', surface: 'terminal', props: { title: 'lean-agent', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const
const GH = { host: 'github', org: 'acme', project: '', repo: 'app', id: 4321, number: 4321, url: 'https://github.com/acme/app/pull/4321', since: 1, how: 'you passed pr' }
const ADO = { host: 'azure', org: 'acme', project: 'shop', repo: 'app', id: 77, number: 77, url: 'https://dev.azure.com/acme/shop/_git/app/pullrequest/77', since: 1, how: 'it opened the PR' }
const SNAP: PrSnap = { v: 1, at: 1_000_000 - 4 * 60_000, ok: true, goodAt: 1_000_000 - 4 * 60_000, pr: 4321, url: GH.url, state: 'open', hash: 'h1', comments: 5, failed: ['build', 'unit tests'], lines: ['2 new comments, pipeline failed: build / unit tests', 'PR 4321: open', 'comments: 5', 'pipeline: failed (2 jobs)', '  build: tsc error', '  unit tests: 2 tests failed'], news: '2 new comments, pipeline failed: build / unit tests' }

function setup(on: any = null) {
  resetLocks()
  resetViewCache()
  const h = fakeHost(on)
  const f = (p: string, o: unknown) => h.files.set(`/h/.lean-agent/${p}`, typeof o === 'string' ? o : JSON.stringify(o))
  h.files.set(`${ROOT}/opener/open-desk.sh`, '#!/bin/sh\necho open\n')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}}')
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

test('the card: a PR link (GitHub and Azure DevOps), Check PR and the last snapshot with its age, on the terminal and the desktop; no PR, no link and no button', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  await inDesk($, h)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as any)
    await openCard(ui, 't1')
    await openCard(ui, 't2')
    await openCard(ui, 't3')
    const links = await ui.findAll({ type: 'Link' })
    expect(links.map((l: any) => l.props?.href).sort()).toEqual([ADO.url, GH.url].sort())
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

test('the render never reads the forge: no process of any kind is started for the PR rows, one file read per thread that has a PR; the button starts the job only', { timeoutMs: 20_000 }, async ($, on) => {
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

test('the view row of a thread with a PR: the link, the label and the snapshot; at most ONE file read and no process; a thread without a PR costs nothing', async () => {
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
