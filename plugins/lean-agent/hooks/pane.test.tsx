import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { openCard, openHeader, openSessions, openToolbar, toolbarLine, toolbarTitle } from './panetools'
import { ackRows, loadView, resetViewCache, threadStatus } from './view'
import { deskClaudeMd, resetLocks } from './threads'
import { hashText } from './recipe'
import { seedDoctor } from './doctorseed'

const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = decodeURIComponent(new URL('..', (import.meta as any).url).pathname).replace(/\/$/, '')
const PANE = {
  plugin: 'lean-agent',
  component: 'Pane',
  requestId: 'lean-agent',
  surface: 'terminal',
  props: { title: 'lean-agent', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

let cur: ReturnType<typeof fakeHost> | null = null
function setup(on: any = null, rows: any[] = []) {
  resetLocks()
  resetViewCache()
  const h = (cur = fakeHost(on))
  const f = (p: string, o: unknown) => h.files.set(`/h/.lean-agent/${p}`, typeof o === 'string' ? o : JSON.stringify(o))
  // what the setup copies from the plugin: with these a press of "Set up lean-agent" finishes the setup (see setUp)
  h.files.set(`${ROOT}/opener/open-desk.sh`, '#!/bin/sh\necho open\n')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}}')
  f('goals.json', { t1: { text: 'ship it', ts: 1_000_000 }, t2: { text: 'old goal', ts: 1 } })
  f('desk/inbox.jsonl', [{ ts: 1, from: 't1', kind: 'report', text: 'first done' }, { ts: 2, from: 't2', kind: 'ask', text: 'which db?' }].map(r => JSON.stringify(r)).join('\n') + '\n')
  f('threads/t1/thread.json', { id: 't1', title: 'one', project: 'p', state: 'open', sid: SID, created: 1, lastWake: 0, delivered: 0 })
  f('threads/t1/notes.md', 'a\n\nlast note\n')
  f('threads/t2/thread.json', { id: 't2', title: 'two', project: 'p', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 })
  f('threads/t3/thread.json', { id: 't3', title: 'gone', project: 'p', state: 'closed', sid: '', created: 1, lastWake: 0, delivered: 0 })
  h.claude.handler = (a: string[]) => {
    if (a[0] === 'agents' && a[1] === '--json') return { exitCode: 0, stdout: JSON.stringify(rows) }
    if (a[0] === '--bg') return { exitCode: 0, stdout: `started ${SID}\n` }
    return { exitCode: 0, stdout: '' }
  }
  if (on) on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  return h
}
// 1.0.32: a card's other actions (Resume, Close, Restart, Start) and its messages are on its unfolded part: a tap on the title unfolds it (kept across mounts)
// (1.0.35: the session cards are inside the Sessions card; openCard unfolds that first, once)
const openMore = (ui: any, id: string) => openCard(ui, id)
// the fake home is not set up (the doctor finds the desk folder missing: a finding, so Health is unfolded and counts it): one press of "Set up lean-agent" so Health starts quiet
const setUp = async (ui: any) => {
  if (await ui.find({ type: 'Button', key: 'setup' })) await ui.press({ key: 'setup' })
}
// the Health card is folded on startup: one press unfolds it (kept across mounts)
const openHealth = async (ui: any) => {
  const b = await ui.find({ type: 'Button', key: 'sec-health' })
  if (b && String(b.text).startsWith('▸')) await ui.press({ key: 'sec-health' })
}
// a pane test runs in the desk unless it says otherwise
// (1.0.43: the pane shows the rows of a doctor check JOB, not a check of its own render: the spec leaves them where the job would, from the world as it is when the desk has started)
const inDesk = async ($: any, cwd = '/h/lean-agent-desk') => {
  await $.session.start({ cwd, surface: 'desktop', isInteractive: true } as any)
  if (cur) await seedDoctor(cur, ROOT)
}

test('view: goals by tone, answers unread first, threads with state and last line', async () => {
  const h = setup(null, [{ sessionId: SID, name: 'x', cwd: '/x', status: 'busy', startedAt: 1 }])
  const v = await loadView(h.host)
  expect(v.errors).toEqual([])
  expect(v.goals.find(g => g.id === 't1')?.tone).toBe('working')
  expect(v.goals.find(g => g.id === 't2')?.tone).toBe('waiting') // an unread question from t2
  expect(v.unread).toBe(2)
  expect(v.answers[0]!.rec.from).toBe('t2') // newest unread first
  expect(v.threads.map(t => t.id)).toEqual(['t2', 't1']) // closed t3 is hidden
  const t1 = v.threads.find(t => t.id === 't1')!
  expect([t1.run, t1.last, t1.resumable]).toEqual(['running', 'last note', false])
  expect(v.threads.find(t => t.id === 't2')!.resumable).toBe(true)
})

test('view: the scripts line counts candidates and adopted scripts', async () => {
  const h = setup()
  const meta = (status: string) => JSON.stringify({ name: 'n', sha256: 'x', status })
  expect((await loadView(h.host)).scripts).toEqual({ candidates: 0, adopted: 0, needsUpdate: 0, waiting: [] })
  h.files.set('/h/.lean-agent/scripts/candidates/a/meta.json', meta('candidate'))
  h.files.set('/h/.lean-agent/scripts/candidates/b/meta.json', meta('rejected'))
  h.files.set('/h/.lean-agent/scripts/c/meta.json', meta('adopted'))
  h.files.set('/h/.lean-agent/p/scripts/d/meta.json', meta('adopted'))
  expect((await loadView(h.host)).scripts).toEqual({ candidates: 1, adopted: 2, needsUpdate: 2, waiting: [] }) // adopted scripts without their files are not intact
})

test('view: ack one row and ack all move the read marker', async () => {
  const h = setup()
  await ackRows(h.host, 0)
  expect((await loadView(h.host)).unread).toBe(1)
  await ackRows(h.host, 'all')
  expect((await loadView(h.host)).unread).toBe(0)
})

test('view: a failing claude shows an error and still lists threads', async () => {
  const h = setup()
  h.claude.handler = () => ({ exitCode: 2, stdout: '' })
  const v = await loadView(h.host)
  expect(v.errors.join()).toContain('claude agents exited 2')
  expect(v.threads.length).toBe(2)
  expect(v.threads.every(t => !t.resumable)).toBe(true)
})

test('view: no HOME gives an error row, not a throw', async () => {
  const h = setup()
  h.host.env.get = async () => undefined
  expect((await loadView(h.host)).errors[0]).toContain('HOME')
})

test('thread status line: id, budget, unread inbox', async () => {
  const h = setup()
  h.files.set('/h/.lean-agent/threads/t1/inbox.jsonl', '{"ts":1,"text":"hi"}\n')
  expect(await threadStatus(h.host, 't1')).toBe('t1 · usage n/a · 1 unread')
})

test('pane renders on every surface; Resume presses one claude --bg --resume', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  await inDesk($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as any)
    if (surface === 'terminal') expect(await ui.find({ type: 'Button', key: 'card-t1' })).toBeFalsy() // 1.0.35: the session cards are inside the folded Sessions card
    await openSessions(ui)
    expect((await ui.find({ type: 'Button', key: 'card-t1' }))?.text).toContain('t1 one')
    if (surface === 'terminal') expect(await ui.find({ type: 'Text', text: /^(?!selftest).*1\.0\.50/s })).toBeFalsy() // (the selftest's grey Health row names the version too) the version line is on the unfolded header card (the fold is kept across mounts)
    await openHeader(ui)
    expect(await ui.find({ type: 'Text', text: /1\.0\.50/ })).toBeTruthy()
    await ui.unmount()
  }
  const ui = await $.ui.mount(PANE as any)
  await openMore(ui, 't1')
  await ui.press({ key: 'resume-t1' })
  const resumes = h.claudeCalls().filter((a: string[]) => a.includes('--resume'))
  expect(resumes.length).toBe(1)
  expect(resumes[0]).toContain(SID)
  await ui.unmount()
})

test('pane shows the error instead of going blank', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on)
  h.claude.handler = () => ({ exitCode: 3, stdout: '' })
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  expect((await ui.find({ type: 'Text', text: /error: agents/ }))?.text).toContain('exited 3')
  await ui.unmount()
})

test('view: the pane ack never moves the desk marker, and one row acks only itself', async () => {
  const h = setup()
  await ackRows(h.host, 1)
  expect((await loadView(h.host)).answers.find(a => a.n === 0)!.unread).toBe(true)
  expect(h.files.has('/h/.lean-agent/desk/inbox-read.json')).toBe(false)
})

test('view: the usage header sums the window\'s usage tokens from ledger rows: with the engine\'s snapshot "window 1.5k tokens (1%) · 7d 65%", without one the rolling 5 h; no dollar figure', async () => {
  const h = setup()
  h.files.set('/h/.lean-agent/ledger.jsonl', JSON.stringify({ ts: h.clock.t, role: 'desk', model: 'x', in: 1000, out: 100, cache_read: 0, cache_write: 0, usd: 1.5 }) + '\n')
  expect((await loadView(h.host)).budget).toBe('last 5h 1.5k tokens') // 1000 + 5 x 100: no window is known
  resetViewCache()
  h.files.set('/h/.lean-agent/desk/windows.json', JSON.stringify({ v: 1, at: h.clock.t, windows: [{ kind: 'five_hour', percentUsed: 1, resetsAt: h.clock.t + 3_600_000 }, { kind: 'seven_day', percentUsed: 65, resetsAt: 0 }] }))
  const v = await loadView(h.host)
  expect(v.budget).toBe('window 1.5k tokens (1%) · 7d 65%')
  expect(v.budget).not.toContain('$')
})

test('view and pane: an open question shows until an answer row closes it', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  const q = (o: unknown) => JSON.stringify(o) + '\n'
  h.files.set('/h/.lean-agent/questions.jsonl', q({ ts: 1, from: 't1', question: 'which db?' }) + q({ ts: 2, from: 't2', question: 'which cache?' }))
  h.files.set('/h/.lean-agent/answers.jsonl', q({ ts: 3, q: 2, thread: 't2', text: 'redis' }))
  const v = await loadView(h.host)
  expect(v.openQuestions.map(x => [x.q, x.from, x.question])).toEqual([[1, 't1', 'which db?']])
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Text', text: /t1 asks: which db\?/ })).toBeFalsy() // on t1's card, folded (inside the folded Sessions card)
  expect(await ui.find({ type: 'Text', text: /^\d+ needs you$/ })).toBeTruthy() // the question is never invisible: the Sessions line says it waits
  await openMore(ui, 't1')
  expect((await ui.find({ type: 'Text', text: /t1 asks: which db\?/ }))?.text).toBeTruthy() // 1.0.32: there is no "Needs you" section, the question is on its thread's card
  expect(await ui.find({ type: 'Text', text: /which cache/ })).toBeFalsy()
  await ui.unmount()
})

test('1.0.35 no More card: projects and scripts (and goals) are not drawn in the pane any more; the view still holds them (name, private, open threads, stale rules; hidden private ones left out) for lean_thread projects', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ p: { path: '/w/p' }, secret: { path: '/w/s', private: true } }))
  h.files.set('/h/.lean-agent/p/learn.json', JSON.stringify({ sha: 'a', areas: { ui: { globs: ['ui/**'], sha: 'a', lines: 5, stale: 'x' } } }))
  h.files.set('/h/.lean-agent/config.json', JSON.stringify({ private: 'off' }))
  await inDesk($)
  const v = await loadView(h.host)
  expect(v.projects.map(p => [p.name, p.private, p.threads, p.stale])).toEqual([['p', false, 2, 1]])
  const ui = await $.ui.mount(PANE as any)
  for (const re of [/More \(/, /Projects/, /Goals/]) expect(await ui.find({ type: 'Button', text: re })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'sec-more' })).toBeFalsy()
  await openHeader(ui) // not in the unfolded header card either: each has its own tool
  await openSessions(ui)
  for (const re of [/p · open/, /Scripts: /, /rule area\(s\) stale/, /secret/, /ship it/]) expect(await ui.find({ type: 'Text', text: re })).toBeFalsy()
  await ui.unmount()
})

test('pane thread card shows the thread\'s model/effort badge', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'one', project: 'p', state: 'open', sid: SID, created: 1, lastWake: 0, delivered: 0, model: 'opus', effort: 'high' }))
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await openSessions(ui)
  expect(await ui.findAll({ type: 'Text', text: 'opus/high' })).toHaveLength(1) // 1.0.35: the chip on line 2 of the folded card
  await openMore(ui, 't1')
  expect(await ui.findAll({ type: 'Text', text: 'opus/high' })).toHaveLength(2) // ... and in full in the unfolded card
  await ui.unmount()
})

// ---- fold / unfold, answers, close / reopen ----------------------------------------------------------------------------------
const rec = (o: unknown) => JSON.stringify(o) + '\n'
const thr = (h: any, id: string, o: Record<string, unknown> = {}) => h.files.set(`/h/.lean-agent/threads/${id}/thread.json`, JSON.stringify({ id, title: `title ${id}`, project: 'p', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, ...o }))
const SID_OF = (n: number) => `0000000${n}-2222-3333-4444-555555555555`

test('1.0.32 the pane is ONE list of sessions (open and closed) with Health and More folded; the state survives a remount', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  await inDesk($)
  let ui = await $.ui.mount(PANE as any)
  // a missing setup is a finding and is never hidden; the desk's static baseline (deskbaseline.ts) has already made the desk folder's settings.json without the connectors
  // variable, so "MCP desk: ... ENABLE_CLAUDEAI_MCP_SERVERS=(not set)" is the second finding; the one press of Set up writes it and both go
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▾ Health: 2 findings/ })).toBeTruthy()
  await setUp(ui)
  expect(await toolbarTitle(ui)).toContain('Sessions (3)') // t1, t2 and the closed t3 in one list
  expect(await toolbarLine(ui)).toContain('2 unread') // the total (a chip on the Sessions line); the messages are on the cards (t1, t2), there is no global inbox
  expect(await ui.find({ type: 'Button', text: /Inbox \(/ })).toBeFalsy()
  for (const old of [/▾ Threads/, /▸ Closed/, /▾ Goals/, /More \(/]) expect(await ui.find({ type: 'Button', text: old })).toBeFalsy() // no sections of their own, no More card
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▸ Health: all good/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'card-t1' })).toBeFalsy() // the session cards are inside the folded Sessions card
  await openSessions(ui)
  expect(await ui.find({ type: 'Button', key: 'card-t1' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /ship it/ })).toBeFalsy() // a goal is on its thread's unfolded card only
  await openMore(ui, 't1')
  expect(await ui.find({ type: 'Text', text: /ship it/ })).toBeTruthy()
  await ui.unmount()
  ui = await $.ui.mount(PANE as any) // redraw: still unfolded (the Sessions card and the card)
  expect(await ui.find({ type: 'Button', text: /▾ Sessions \(3\)/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /ship it/ })).toBeTruthy()
  await ui.press({ key: 'sec-toolbar' }) // a second tap folds the Sessions card: the cards are gone
  expect(await ui.find({ type: 'Button', key: 'card-t1' })).toBeFalsy()
  void h
  await ui.unmount()
})

test('1.0.31 inbox on the card: folded by default with a "N new" chip, one press unfolds the rows, one press folds again, ack of one row acks only it and never moves the desk marker', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  const long = 'x'.repeat(260) + ' THE-END' // longer than a card's last-report line (200) and an inbox row's (70)
  const rows = Array.from({ length: 12 }, (_, n) => ({ ts: h.clock.t - (12 - n) * 1000, from: n % 2 ? 't1' : 't2', kind: 'report', text: n === 11 ? long : `report ${n}`, state: 'working' }))
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', rows.map(rec).join(''))
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  const rowsDrawn = async () => (await ui.findAll({ type: 'Button', text: /^[▸▾] (● )?(\? )?(report|x)/ })).length
  expect(await toolbarLine(ui)).toContain('12 unread') // the one total
  await openSessions(ui) // the cards (and their chips) are inside the Sessions card
  expect(await ui.find({ type: 'Button', text: /Inbox \(/ })).toBeFalsy() // every sender has a card: no global section
  expect(await ui.find({ type: 'Text', text: 'Nothing from the threads yet.' })).toBeFalsy()
  expect(await ui.findAll({ type: 'Button', text: '6 new' })).toHaveLength(2) // a chip on each collapsed card, nothing hidden silently
  expect(await rowsDrawn()).toBe(0) // folded by default, even with unread rows
  expect(await ui.find({ type: 'Button', key: 'inbox-toggle-t1' })).toBeFalsy() // the toggle is on the unfolded card
  await openMore(ui, 't1')
  expect((await ui.find({ type: 'Button', key: 'inbox-toggle-t1' }))?.text).toBe('Show messages')
  await ui.press({ key: 'inbox-toggle-t1' })
  expect((await ui.find({ type: 'Button', key: 'inbox-toggle-t1' }))?.text).toBe('Hide messages')
  expect(await rowsDrawn()).toBe(6) // t1's unread rows only
  expect(await ui.find({ type: 'Text', text: /THE-END/ })).toBeFalsy() // cut at one line
  await ui.press({ key: 'row-11' })
  expect(await ui.find({ type: 'Text', text: /THE-END/ })).toBeTruthy() // the full report text
  await ui.press({ key: 'row-11' })
  await ui.press({ key: 'ack-11' }) // one row: only it
  expect(await toolbarLine(ui)).toContain('11 unread')
  expect(await ui.find({ type: 'Button', text: '5 new' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: '6 new' })).toBeTruthy() // t2's chip is untouched
  expect(await ui.find({ type: 'Button', key: 'ack-11' })).toBeFalsy() // read: no ack button, dimmed, after the unread rows
  expect(await ui.find({ type: 'Button', key: 'row-11' })).toBeTruthy()
  expect(h.files.has('/h/.lean-agent/desk/inbox-read.json')).toBe(false) // the pane ack never moves the desk marker
  await ui.press({ key: 'inbox-toggle-t1' }) // fold again: nothing acked by folding
  expect(await rowsDrawn()).toBe(0)
  expect(await ui.find({ type: 'Button', text: '5 new' })).toBeTruthy()
  // ack per card: one press reads all of t2's rows, t1's stay
  await openMore(ui, 't2')
  await ui.press({ key: 'ack-card-t2' })
  expect(await toolbarLine(ui)).toContain('5 unread')
  expect(await ui.find({ type: 'Button', text: '6 new' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', text: '5 new' })).toBeTruthy()
  await ui.unmount()
})

test('1.0.32 a chip "N new" on a collapsed card unfolds the card and its messages in one tap', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', rec({ ts: h.clock.t, from: 't2', kind: 'report', text: 'only on a card', state: 'working' }))
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Button', key: 'inbox-toggle-t2' })).toBeFalsy() // collapsed
  expect(await ui.find({ type: 'Button', key: 'new-t2' })).toBeFalsy() // (the chip is on the card, inside the folded Sessions card)
  await openSessions(ui)
  await ui.press({ key: 'new-t2' })
  expect((await ui.find({ type: 'Button', key: 'inbox-toggle-t2' }))?.text).toBe('Hide messages')
  expect(await ui.find({ type: 'Button', text: /only on a card/ })).toBeTruthy()
  await ui.unmount()
})

test('1.0.32 messages: a thread with nothing unread has no chip; its read rows are behind the toggle; a message from a CLOSED thread is on that thread\'s row; one from a sender with NO thread (desk) is in Health, not in an inbox section', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', [{ ts: h.clock.t - 3000, from: 't1', kind: 'report', text: 'already seen', state: 'working' }, { ts: h.clock.t - 2000, from: 'desk', kind: 'report', text: 'system notice a', state: 'working' }, { ts: h.clock.t - 1000, from: 't3', kind: 'report', text: 'from a closed thread', state: 'working' }, { ts: h.clock.t - 500, from: 't99', kind: 'report', text: 'from an unknown id', state: 'working' }].map(rec).join(''))
  h.files.set('/h/.lean-agent/desk/pane-ack.json', JSON.stringify({ upTo: 1, ns: [] })) // the first row (t1's) is read
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await setUp(ui)
  await openSessions(ui)
  expect(await ui.findAll({ type: 'Button', text: /^\d+ new$/ })).toHaveLength(1) // t1: read only, t2: nothing: no chip; the closed t3 has one
  expect((await ui.find({ type: 'Button', key: 'new-t3' }))?.text).toBe('1 new') // on the CLOSED thread's row
  expect(await ui.find({ type: 'Text', text: '[closed]' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /Inbox \(/ })).toBeFalsy() // no global inbox
  expect(await ui.find({ type: 'Button', text: /system notice a|from an unknown id/ })).toBeFalsy() // folded in Health
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▸ Health: 2 findings/ })).toBeTruthy() // desk and t99 have no thread: two unread groups wait in Health
  await ui.press({ key: 'new-t3' }) // the chip unfolds the closed row and its messages
  expect(await ui.find({ type: 'Button', text: /from a closed thread/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'reopen-t3' })).toBeTruthy()
  await openMore(ui, 't1')
  expect((await ui.find({ type: 'Button', key: 'inbox-toggle-t1' }))?.text).toBe('Show messages')
  expect(await ui.find({ type: 'Button', key: 'inbox-toggle-t2' })).toBeFalsy() // nothing at all: no toggle
  await openMore(ui, 't2')
  expect(await ui.find({ type: 'Button', key: 'inbox-toggle-t2' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', text: /already seen/ })).toBeFalsy() // t1's read rows: behind its toggle
  await openHealth(ui)
  expect(await ui.find({ type: 'Button', text: /▸ desk .*\(1 unread\)/ })).toBeTruthy() // the groups, folded
  expect(await ui.find({ type: 'Button', text: /▸ t99 \(1 unread\)/ })).toBeTruthy()
  await ui.press({ key: 'grp-btn-desk' })
  expect(await ui.find({ type: 'Button', text: /system notice a/ })).toBeTruthy()
  await ui.press({ key: 'ack-all' })
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▾ Health: all good/ })).toBeTruthy() // nothing unread any more
  expect(await ui.find({ type: 'Button', key: 'new-t3' })).toBeFalsy()
  await ui.unmount()
})

test('1.0.32 messages: a message from an unknown sender is never lost: it is a finding in Health, with its own rows; once every row belongs to a card Health has no message group', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', rec({ ts: h.clock.t, from: 't2', kind: 'report', text: 'only on a card', state: 'working' }))
  await inDesk($)
  let ui = await $.ui.mount(PANE as any)
  await setUp(ui)
  expect(await ui.find({ type: 'Button', text: /Inbox \(/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Nothing from the threads yet|Nothing unread/ })).toBeFalsy()
  expect(await toolbarLine(ui)).toContain('1 unread')
  await openSessions(ui)
  expect(await ui.find({ type: 'Button', text: '1 new' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /Health: all good/ })).toBeTruthy()
  await ui.unmount()
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', rec({ ts: h.clock.t, from: 'mod', kind: 'report', text: 'a note from the mod itself', state: 'working' }))
  ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Button', text: /^\d+ new$/ })).toBeFalsy() // no card carries it
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▸ Health: 1 finding$/ })).toBeTruthy()
  await openHealth(ui)
  await ui.press({ key: 'grp-btn-mod' })
  expect(await ui.find({ type: 'Button', text: /a note from the mod itself/ })).toBeTruthy()
  await ui.unmount()
})

test('1.0.32 a card with a need wears an amber border; the need (here a question) is on the card, unfolded on a tap', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/questions.jsonl', rec({ ts: 1, from: 't2', question: 'which cache?' }))
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Text', text: /t2 asks: which cache\?/ })).toBeFalsy() // folded: no Needs-you section any more
  expect(await ui.find({ type: 'Text', text: /^1 needs you$/ })).toBeTruthy() // t2 waits for an answer: never invisible, though the cards are inside the folded Sessions card
  await openSessions(ui)
  expect(await ui.findAll({ type: 'Button', text: '1 new' })).toHaveLength(2) // a chip on each card (t1, t2); the rows are behind the toggle
  const amber = (await ui.findAll({ type: 'Box' })).filter((b: any) => b.props?.borderColor === 'warning')
  expect(amber.length).toBeGreaterThan(0) // t2 waits for an answer
  await ui.press({ key: 'new-t2' })
  expect((await ui.find({ type: 'Text', text: /t2 asks: which cache\?/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /\? which db\?/ })).toBeTruthy()
  await ui.unmount()
})

test('inbox: at most the last 5 read rows per thread, "show all" expands; read rows older than 7 days are archived (still in the file)', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  const day = 86_400_000
  // t2: 9 read rows from the last days; t1: 2 read rows 8 days old, 1 unread row
  const rows = [
    ...Array.from({ length: 9 }, (_, n) => ({ ts: h.clock.t - (10 - n) * 60_000, from: 't2', kind: 'report', text: `recent ${n}`, state: 'working' })),
    { ts: h.clock.t - 8 * day, from: 't1', kind: 'report', text: 'old a', state: 'working' },
    { ts: h.clock.t - 8 * day, from: 't1', kind: 'report', text: 'old b', state: 'working' },
    { ts: h.clock.t - 1000, from: 't1', kind: 'report', text: 'fresh', state: 'working' },
  ]
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', rows.map(rec).join(''))
  h.files.set('/h/.lean-agent/desk/pane-ack.json', JSON.stringify({ upTo: 11, ns: [] })) // the first 11 rows are read, "fresh" is not
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  expect(await toolbarLine(ui)).toContain('1 unread')
  await openSessions(ui)
  expect(await ui.find({ type: 'Button', text: '1 new' })).toBeTruthy() // t1's chip: the 2 old read rows are archived, not even counted
  await ui.press({ key: 'new-t1' }) // the chip unfolds the card and its messages
  expect(await ui.find({ type: 'Button', text: /old a/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', text: /fresh/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /recent/ })).toBeFalsy() // t2 is folded
  await openMore(ui, 't2')
  await ui.press({ key: 'inbox-toggle-t2' }) // nothing unread: no chip, the toggle still opens its read rows
  const drawn = async () => (await ui.findAll({ type: 'Button', text: /recent/ })).length
  expect(await drawn()).toBe(5) // the last 5 read rows
  expect(await ui.find({ type: 'Button', text: /recent 8/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /recent 3/ })).toBeFalsy()
  await ui.press({ key: 'answers-more-t2' })
  expect(await drawn()).toBe(9)
  await ui.press({ key: 'answers-less-t2' })
  expect(await drawn()).toBe(5)
  // ack all: the unread row is read; the read rows stay in the file
  await ui.press({ key: 'ack-all' })
  expect(await ui.find({ type: 'Button', text: /\d+ new/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /unread/ })).toBeFalsy()
  expect(h.files.get('/h/.lean-agent/desk/inbox.jsonl')!.split('\n').filter(Boolean)).toHaveLength(12)
  await ui.unmount()
})

test('a script waiting for the desk shows Adopt / Reject; each is two-step, Reject drops it, Adopt adopts through decide and logs the user\'s decision', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  const text = 'print(1)\n'
  const sha = hashText(text)
  const waiting = (name: string) => {
    const dir = `/h/.lean-agent/scripts/candidates/${name}`
    h.files.set(`${dir}/${name}.py`, text)
    h.files.set(`${dir}/meta.json`, JSON.stringify({ name, purpose: 'Print one', run: 'python3 {script}', inputs: ['none'], outputs: ['stdout'], project: 'global', author: 't1', created: 1, sha256: sha, file: `${name}.py`, status: 'audited', audit: { ts: 1, by: 't1', sha, claimed: 'adopt', verdict: 'adapt', reads: [], writes: [], network: true, deletes: false, secrets: false, hardcoded: [], deterministic: true, errorsHandled: true, generalises: true, changes: ['mod: it uses the network'], blockers: ['uses the network'], reason: '', waits: true } }))
  }
  waiting('keep')
  waiting('drop')
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await setUp(ui)
  expect(await ui.find({ type: 'Text', text: /Needs you/ })).toBeFalsy() // 1.0.32: no such section; a script has no thread card, so it waits in Health
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▸ Health: 2 findings/ })).toBeTruthy() // highlighted: two things wait for the user
  expect(await ui.find({ type: 'Button', key: 'health-chip', text: '2 fixes' })).toBeTruthy() // and the header chip says so
  await ui.press({ key: 'health-chip' }) // a tap on the chip opens Health
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▾ Health: 2 findings/ })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /needs you$/ }))?.text).toBe('1 needs you') // only t2's question: a script is no session, the Sessions line does not count it (Health and the header's fix chip do)
  expect(await ui.find({ type: 'Text', text: /keep \(global\) waits for you: uses the network/ })).toBeTruthy()
  await ui.press({ key: 'sr-drop' })
  expect(await ui.find({ type: 'Button', text: /Confirm reject drop/ })).toBeTruthy()
  expect(JSON.parse(h.files.get('/h/.lean-agent/scripts/candidates/drop/meta.json')!).status).toBe('audited') // armed only
  await ui.press({ key: 'sr-drop' })
  expect(JSON.parse(h.files.get('/h/.lean-agent/scripts/candidates/drop/meta.json')!).status).toBe('rejected')
  await ui.press({ key: 'sa-keep' })
  expect(h.files.has('/h/.lean-agent/scripts/keep/meta.json')).toBe(false) // armed only
  await ui.press({ key: 'sa-keep' })
  expect(JSON.parse(h.files.get('/h/.lean-agent/scripts/keep/meta.json')!).status).toBe('adopted')
  const log = h.files.get('/h/.lean-agent/scripts/decisions.jsonl')!
  expect(log).toContain('"value":"adopt"')
  expect(log).toContain('"value":"reject"')
  await ui.unmount()
})

test('a carried refresh waits with its scope next to what was accepted, says "refresh: confirm the scope", and Adopt (confirm scope) is two presses', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  const t1 = 'print(1)\n'
  const t2 = 'print(2)\n'
  const dir = '/h/.lean-agent/scripts/keep'
  const audit = { ts: 1, by: 't1', sha: hashText(t2), claimed: 'adapt', verdict: 'adapt', reads: ['/srv/in.csv'], writes: ['stdout'], network: true, deletes: false, secrets: false, hardcoded: [], deterministic: true, errorsHandled: true, generalises: true, changes: [], blockers: ['uses the network'], reason: '', waits: true, carried: ['uses the network'] }
  h.files.set(`${dir}/keep.py`, t1)
  h.files.set(`${dir}/run`, t1)
  h.files.set(`${dir}/v2/keep.py`, t2)
  h.files.set(`${dir}/meta.json`, JSON.stringify({ name: 'keep', purpose: 'Print one', run: 'python3 {script}', inputs: ['none'], outputs: ['stdout'], project: 'global', author: 't1', created: 1, sha256: hashText(t1), file: 'keep.py', status: 'adopted', current: 'v1', decision: { value: 'adopt', by: 'user', reason: 'x', ts: 1, overrode: ['uses the network'] }, audit: { ...audit, sha: hashText(t1), waits: undefined, carried: undefined }, pending: { v: 'v2', file: 'keep.py', sha256: hashText(t2), author: 't1', ts: 2, purpose: 'Print one', run: 'python3 {script}', audit } }))
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await setUp(ui)
  await ui.press({ key: 'health-chip' })
  expect(await ui.find({ type: 'Text', text: /keep v2 \(global\) waits for you: refresh: confirm the scope/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /network yes, deletes no, reads \/srv\/in\.csv, writes stdout; accepted for v1: uses the network/ })).toBeTruthy() // the scope next to what was accepted
  expect(await ui.find({ type: 'Button', key: 'sa-keep', text: 'Adopt (confirm scope)' })).toBeTruthy()
  await ui.press({ key: 'sa-keep' })
  expect(await ui.find({ type: 'Button', key: 'sa-keep', text: /Confirm adopt keep: I checked the scope/ })).toBeTruthy()
  expect(JSON.parse(h.files.get(`${dir}/meta.json`)!).current).toBe('v1') // armed only
  await ui.press({ key: 'sa-keep' })
  expect(JSON.parse(h.files.get(`${dir}/meta.json`)!).current).toBe('v2')
  await ui.unmount()
})

test('Close is two-step (arm, confirm within 10 s); it closes through lean_thread close, clears the goal, and the row moves to Closed with Reopen', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await openMore(ui, 't2')
  await ui.press({ key: 'close-t2' })
  expect(await ui.find({ type: 'Button', text: /Confirm close t2/ })).toBeTruthy()
  expect(JSON.parse(h.files.get('/h/.lean-agent/threads/t2/thread.json')!).state).toBe('open') // armed only
  h.clock.t += 11_000 // the confirm lapses
  await ui.unmount()
  const ui2 = await $.ui.mount(PANE as any)
  expect(await ui2.find({ type: 'Button', text: /Confirm close t2/ })).toBeFalsy()
  await openMore(ui2, 't2')
  await ui2.press({ key: 'close-t2' })
  await ui2.press({ key: 'close-t2' })
  expect(JSON.parse(h.files.get('/h/.lean-agent/threads/t2/thread.json')!).state).toBe('closed')
  expect(JSON.parse(h.files.get('/h/.lean-agent/goals.json')!).t2).toBeUndefined()
  expect(await ui2.findAll({ type: 'Text', text: '[closed]' })).toHaveLength(2) // t2 joins t3: the same list, one quiet row each
  expect(await ui2.find({ type: 'Text', text: /^closed (just now|\d+ min ago)$/ })).toBeTruthy() // with its age: the close time is recorded
  await openMore(ui2, 't2')
  await ui2.press({ key: 'reopen-t2' }) // a fresh session: claude --bg, never --resume
  const calls = h.claudeCalls()
  expect(calls.some((a: string[]) => a[0] === '--bg')).toBe(true)
  expect(calls.some((a: string[]) => a.includes('--resume'))).toBe(false)
  expect(JSON.parse(h.files.get('/h/.lean-agent/threads/t2/thread.json')!).state).toBe('open')
  await ui2.unmount()
})

test('a working thread has no Close (a busy label); needs-you shows for a session waiting on a prompt', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [{ sessionId: SID, name: 'x', cwd: '/x', status: 'busy', state: 'working', startedAt: 1, waitingFor: 'permission prompt' }])
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await openMore(ui, 't1')
  await openMore(ui, 't2')
  expect(await ui.find({ type: 'Button', key: 'close-t1' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /t1 waits on a prompt in its own session/ })).toBeTruthy() // the need card on its unfolded card
  expect(await ui.find({ type: 'Text', text: /^waiting for you: open it in the app/ })).toBeFalsy() // 1.0.33: the same fact is not said twice
  expect(await ui.find({ type: 'Text', text: /^busy$/ })).toBeFalsy() // no second word for "working"
  expect(await ui.find({ type: 'Button', key: 'close-t2' })).toBeTruthy() // an idle one still offers it
  void h
  await ui.unmount()
})

test('a session waiting on a prompt gets no Close; arming one Close then pressing another re-arms without closing either; a thread that turned busy between the presses is not closed', { timeoutMs: 20_000 }, async ($, on) => {
  const rows: any[] = [{ sessionId: SID, name: 'x', cwd: '/x', status: 'idle', state: 'done', startedAt: 1, waitingFor: 'permission prompt' }]
  const h = setup(on, rows)
  thr(h, 't4', { sid: SID_OF(4) })
  rows.push({ sessionId: SID_OF(4), name: 'y', cwd: '/y', status: 'idle', state: 'done', startedAt: 1 })
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  for (const id of ['t1', 't2', 't4']) await openMore(ui, id)
  expect(await ui.find({ type: 'Button', key: 'close-t1' })).toBeFalsy() // needs you: not offered
  expect(await ui.find({ type: 'Text', text: /waits on a prompt|waiting for you/ })).toBeTruthy()
  const st = (id: string) => JSON.parse(h.files.get(`/h/.lean-agent/threads/${id}/thread.json`)!).state
  await ui.press({ key: 'close-t2' })
  await ui.press({ key: 'close-t4' }) // another button: arms t4, t2 is not closed
  expect([st('t2'), st('t4')]).toEqual(['open', 'open'])
  expect(await ui.find({ type: 'Button', text: /Confirm close t4/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /Confirm close t2/ })).toBeFalsy()
  rows[1].status = 'busy' // t4 turns busy before the second press
  rows[1].state = 'working'
  resetViewCache()
  await ui.press({ key: 'close-t4' })
  expect(st('t4')).toBe('open') // re-checked at the second press: nothing live is stopped
  expect(h.claudeCalls().some((a: string[]) => a[0] === 'stop')).toBe(false)
  await ui.unmount()
})

test('Close all done: 2+ done threads, two-step, closes only done ones that are not working; blocked, asking and progress stay', { timeoutMs: 20_000 }, async ($, on) => {
  const rows = [{ sessionId: SID_OF(4), name: 'x', cwd: '/x', status: 'busy', state: 'working', startedAt: 1 }]
  const h = setup(on, rows)
  for (const [id, n] of [['t4', 4], ['t5', 5], ['t6', 6], ['t7', 7], ['t8', 8]] as const) thr(h, id, { sid: SID_OF(n) })
  h.files.set('/h/.lean-agent/desk/inbox.jsonl', [
    { ts: 1, from: 't4', kind: 'report', text: 'merged', state: 'done' }, // done but its session is working
    { ts: 2, from: 't5', kind: 'report', text: 'merged', state: 'done' },
    { ts: 3, from: 't6', kind: 'report', text: 'merged', state: 'done' },
    { ts: 4, from: 't7', kind: 'report', text: 'stuck', state: 'blocked' },
    { ts: 5, from: 't8', kind: 'report', text: 'merged', state: 'done' },
    { ts: 6, from: 't8', kind: 'ask', text: 'one more thing?' }, // a later question: not done any more
    { ts: 7, from: 't1', kind: 'report', text: 'halfway', state: 'working' },
  ].map(rec).join(''))
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  expect(await ui.find({ type: 'Button', text: /^Close all done/ })).toBeFalsy() // on the unfolded toolbar card
  await openToolbar(ui)
  expect(await ui.find({ type: 'Button', text: /^Close all done \(2\)$/ })).toBeTruthy() // t5 and t6 (t4 is working)
  await ui.press({ key: 'close-done' })
  expect(await ui.find({ type: 'Button', text: /Confirm close all done \(2\)/ })).toBeTruthy()
  const st = (id: string) => JSON.parse(h.files.get(`/h/.lean-agent/threads/${id}/thread.json`)!).state
  expect(['t4', 't5', 't6', 't7', 't8', 't1', 't2'].map(st)).toEqual(['open', 'open', 'open', 'open', 'open', 'open', 'open'])
  await ui.press({ key: 'close-done' })
  expect(['t4', 't5', 't6', 't7', 't8', 't1', 't2'].map(st)).toEqual(['open', 'closed', 'closed', 'open', 'open', 'open', 'open'])
  expect(await ui.find({ type: 'Button', text: /Close all done/ })).toBeFalsy()
  await ui.unmount()
})

// ---- restart buttons -----------------------------------------------------------------------------------------------
const NEW_SID = '99999999-8888-7777-6666-555555555555'
const T1_DIR = '/h/.lean-agent/threads/t1'
// rows with a process in the thread's own folder; `claude stop` ends it; `--bg` starts NEW_SID
function restartable(h: any, rows: any[]) {
  h.claude.handler = (a: string[]) => {
    if (a[0] === 'agents' && a[1] === '--json') return { exitCode: 0, stdout: JSON.stringify(rows) }
    if (a[0] === '--bg') return { exitCode: 0, stdout: `started ${NEW_SID}\n` }
    if (a[0] === 'stop') {
      for (const r of rows) r.pid = 0
      return { exitCode: 0, stdout: '' }
    }
    return { exitCode: 0, stdout: '' }
  }
}

test('every open thread has Restart; it is two-step; the confirmed press stops the session and starts a NEW one with the handover', { timeoutMs: 20_000 }, async ($, on) => {
  const rows = [{ sessionId: SID, name: 'x', cwd: T1_DIR, status: 'idle', state: 'done', startedAt: 1, pid: 42, id: 'abcd1234' }]
  const h = setup(on, rows)
  restartable(h, rows)
  thr(h, 't5', { state: 'parked' })
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  for (const id of ['t1', 't2', 't5']) await openMore(ui, id)
  expect(await ui.find({ type: 'Button', key: 'restart-t1' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'restart-t2' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'restart-t5' })).toBeFalsy() // parked: not open
  await ui.press({ key: 'restart-t1' })
  expect(await ui.find({ type: 'Button', text: /^Confirm restart t1$/ })).toBeTruthy() // an idle thread: no warning
  expect(h.claudeCalls().some((a: string[]) => a[0] === '--bg' || a[0] === 'stop')).toBe(false) // armed only
  await ui.press({ key: 'restart-t1' })
  const calls = h.claudeCalls()
  expect(calls.filter((a: string[]) => a[0] === 'stop').length).toBe(1)
  const bg = calls.filter((a: string[]) => a[0] === '--bg')
  expect(bg.length).toBe(1)
  expect(calls.some((a: string[]) => a.includes('--resume'))).toBe(false)
  expect(bg[0]![bg[0]!.length - 1]).toContain('Restarted from the pane.')
  expect(JSON.parse(h.files.get('/h/.lean-agent/threads/t1/thread.json')!).sid).toBe(NEW_SID)
  expect(await ui.find({ type: 'Text', text: /t1 restarted as a new session/ })).toBeTruthy()
  await ui.unmount()
})

test('Restart of a working thread warns that the current step is lost, and still restarts it on the second press', { timeoutMs: 20_000 }, async ($, on) => {
  const rows = [{ sessionId: SID, name: 'x', cwd: T1_DIR, status: 'busy', state: 'working', startedAt: 1, pid: 42, id: 'abcd1234' }]
  const h = setup(on, rows)
  restartable(h, rows)
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await openMore(ui, 't1')
  expect(await ui.find({ type: 'Button', key: 'close-t1' })).toBeFalsy() // a working thread cannot be closed ...
  await ui.press({ key: 'restart-t1' }) // ... but it can be restarted
  expect(await ui.find({ type: 'Button', text: /^Confirm restart t1 \(it is working: the current step is lost\)$/ })).toBeTruthy()
  expect(h.claudeCalls().some((a: string[]) => a[0] === 'stop')).toBe(false)
  await ui.press({ key: 'restart-t1' })
  expect(h.claudeCalls().filter((a: string[]) => a[0] === 'stop').length).toBe(1)
  expect(h.claudeCalls().filter((a: string[]) => a[0] === '--bg').length).toBe(1)
  await ui.unmount()
})

test('a finished thread is ONE row (chip done, Open); the "next message starts a new session" line is on its expand, not on every card', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  thr(h, 't6', { finished: 5 })
  await inDesk($)
  const ui = await $.ui.mount(PANE as any)
  await openSessions(ui)
  expect(await ui.find({ type: 'Text', text: /finished: the next message starts a new session/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: '[done]' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'view-t6' })).toBeTruthy()
  for (const k of ['restart-t6', 'close-t6', 'start-t6']) expect(await ui.find({ type: 'Button', key: k })).toBeFalsy() // behind "more"
  await openMore(ui, 't6')
  expect(await ui.find({ type: 'Text', text: /finished: the next message starts a new session/ })).toBeTruthy()
  for (const k of ['restart-t6', 'close-t6']) expect(await ui.find({ type: 'Button', key: k })).toBeTruthy()
  await ui.unmount()
})

// A desk request that reports `n` tokens of context (the plugin notes it for its compaction and the pane's bar). The hook is registered
// before the test first touches `$` (an engine rule): call deskFeed(on) first, then `await feed($, n)` once the desk is started.
function deskFeed(on: any) {
  let tokens = 0
  on('turn.step', async function* (_: any, e: any) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { model: e.model, input_tokens: tokens, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as any
  })
  return async ($: any, n: number) => {
    tokens = n
    const st = $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 1 } as any)
    for (;;) if ((await st.next()).done) break
  }
}

test('Restart desk (1.0.33): one tap, no second confirm; the handover is written, then the new desk opens and the notice says so; a failed open names the handover file', { timeoutMs: 20_000 }, async ($, on) => {
  const feed = deskFeed(on)
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/config.json', JSON.stringify({ desk: { contextLimit: 100_000 }, handover: { mode: 'full' } })) // (the default is 200k since 1.0.33 and the core handover since 1.0.31)
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  await inDesk($)
  await feed($, 85_000) // 85 % of the limit
  const DESKPANE = { ...PANE, surface: 'desktop' } as const
  let ui = await $.ui.mount(DESKPANE as any)
  await setUp(ui)
  expect((await ui.find({ type: 'Button', key: 'health-chip' }))?.text).toBe('1 fix') // the Health row (folded) says what to do; the header chip is the fix count, never "restart desk"
  expect((await ui.find({ type: 'Button', key: 'restart-desk' }))?.text).toBe('Restart desk') // always on the header line, folded
  expect(h.files.has('/h/.lean-agent/desk/handover.md')).toBe(false)
  const opened = () => h.calls.filter((c: any) => c.argv[0] === 'open')
  expect(opened()).toHaveLength(0)
  let handoverWhenOpened = false
  h.opener.handler = () => { handoverWhenOpened = h.files.has('/h/.lean-agent/desk/handover.md'); return { exitCode: 0, stdout: '' } }
  await ui.press({ key: 'restart-desk' }) // ONE tap
  const md = h.files.get('/h/.lean-agent/desk/handover.md')!
  expect(md).toContain('# Desk handover')
  expect(md).toContain('ship it') // the goals
  expect(opened().map((c: any) => c.argv)).toEqual([['open', 'claude://code/new?folder=%2Fh%2Flean-agent-desk']]) // the deep link, not `claude --desktop`
  expect(handoverWhenOpened).toBe(true) // the handover first, then the link
  expect(h.claudeCalls().some((a: string[]) => a[0] === '--desktop')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /New desk opened with the handover: close this one/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'restart-desk' })).toBeFalsy() // the 60 s floor: a dim line instead of the button
  expect(await ui.find({ type: 'Text', text: /^restart in \d+ s$/ })).toBeTruthy() // 1.0.35: short on purpose (the header line has little room)
  expect(await ui.find({ type: 'Text', text: /next restart possible/ })).toBeFalsy()
  await ui.unmount()
  // the open fails: the handover is there and the notice says where
  h.clock.t += 61_000
  h.opener.handler = () => ({ exitCode: 1, stdout: '', stderr: 'no app' })
  ui = await $.ui.mount(DESKPANE as any)
  await ui.press({ key: 'restart-desk' })
  expect(await ui.find({ type: 'Text', text: /handover\.md/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Could not open the Claude app: no app; start a new session in ~\/lean-agent-desk by hand/ })).toBeTruthy()
  await ui.unmount()
})

// (deskcompact.test.ts covers the compaction states; here the desk's context size comes from a request, as in a real session)
test('header card: the Restart desk button is always on its line (under the limit too), folded and unfolded; the bar and the figure follow the desk context; over the limit the Health row and a quiet header chip say so and the desk goes on (it never restarts by itself), and the click works', { timeoutMs: 20_000 }, async ($, on) => {
  const feed = deskFeed(on)
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/config.json', JSON.stringify({ desk: { contextLimit: 100_000 } })) // (the default is 200k since 1.0.33)
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  await inDesk($)
  const DESKPANE = { ...PANE, surface: 'desktop' } as const
  let ui = await $.ui.mount(DESKPANE as any)
  await setUp(ui)
  expect(String((await ui.find({ type: 'Button', key: 'sec-header' }))?.text)).not.toMatch(/desk \d/) // nothing was asked yet: no context figure on the folded line
  expect((await ui.find({ type: 'Button', key: 'restart-desk' }))?.text).toBe('Restart desk') // no context figure yet: still there
  await openHeader(ui)
  expect(await ui.find({ type: 'Text', text: /desk context: known after the next request/ })).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'restart-desk' }))?.text).toBe('Restart desk') // unfolded: a normal button
  await ui.unmount()
  await feed($, 40_000)
  ui = await $.ui.mount(DESKPANE as any)
  expect(await ui.find({ type: 'Text', text: /40k of 100k/ })).toBeTruthy() // (the header is still unfolded from above: the fold is kept across mounts) the bar is on the unfolded card
  await ui.press({ key: 'sec-header' }) // fold it
  expect((await ui.find({ type: 'Button', key: 'sec-header' }))?.text).toMatch(/desk 40k\/100k$/) // the folded line
  expect(await ui.find({ type: 'Text', text: /40k of 100k/ })).toBeFalsy()
  await openHeader(ui)
  expect(await ui.find({ type: 'Button', key: 'restart-desk' })).toBeTruthy() // under 80 %: still the button
  expect(await ui.find({ type: 'Text', text: /Needs you/ })).toBeFalsy()
  await ui.unmount()
  await feed($, 85_000)
  ui = await $.ui.mount(DESKPANE as any)
  await ui.press({ key: 'sec-header' }) // fold it again
  expect((await ui.find({ type: 'Button', key: 'sec-header' }))?.text).toMatch(/desk 85k\/100k$/)
  expect((await ui.find({ type: 'Button', key: 'health-chip' }))?.text).toBe('1 fix')
  expect(await ui.find({ type: 'Button', key: 'sec-health', text: /▸ Health: 1 finding/ })).toBeTruthy() // highlighted, folded
  expect(await ui.find({ type: 'Text', text: /restart the desk \(context 85k of 100k/ })).toBeFalsy()
  await ui.press({ key: 'health-chip' }) // a tap on the chip opens Health
  expect(await ui.find({ type: 'Text', text: 'desk context 85k of 100k: press Restart desk when it suits you (the handover is ready)' })).toBeTruthy() // ONE line, no button of its own
  expect(await ui.findAll({ type: 'Button', key: 'restart-desk' })).toHaveLength(1)
  await ui.unmount()
  // over the limit (1.0.33: a warning level only, the desk goes on): the same ONE amber finding in its own words, a quiet chip in the header line, nothing red, no "restarting"; the button stays
  await feed($, 105_000)
  ui = await $.ui.mount(DESKPANE as any)
  expect((await ui.find({ type: 'Button', key: 'sec-header' }))?.text).toMatch(/^▸ lean-agent · desk 105k of 100k - Restart desk/)
  await openHealth(ui)
  expect(await ui.find({ type: 'Text', text: /Needs you/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: 'above its limit (105k of 100k): press Restart desk when it suits you (the handover is ready)' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /restarting the desk|opens by itself|over its limit|\/compact/ })).toBeFalsy()
  expect((await ui.findAll({ type: 'Text' })).some((t: any) => t.props?.color === 'error' || t.props?.color === 'red')).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'restart-desk' })).toBeTruthy()
  // the user's click above the limit works exactly as built: the handover is written and a new desk is opened
  await ui.press({ key: 'restart-desk' })
  expect(h.files.get('/h/.lean-agent/desk/handover.md')).toContain('# Desk handover')
  expect(h.calls.filter((c: any) => c.argv[0] === 'open')).toHaveLength(1)
  await ui.unmount()
})

test('desk.autoRestart true brings the old pane rows back: over the limit the ONE row says "restarting the desk" (a new session opens by itself); the guard holds it back with the plain finding and the button still restarts at once', { timeoutMs: 20_000 }, async ($, on) => {
  const feed = deskFeed(on)
  const h = setup(on, [])
  h.files.set('/h/.lean-agent/config.json', JSON.stringify({ desk: { contextLimit: 100_000, autoRestart: true } }))
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  await inDesk($)
  const DESKPANE = { ...PANE, surface: 'desktop' } as const
  await feed($, 105_000)
  let ui = await $.ui.mount(DESKPANE as any)
  await setUp(ui)
  await openHealth(ui)
  expect(await ui.find({ type: 'Text', text: 'restarting the desk (context 105k of 100k): a new session opens by itself' })).toBeTruthy()
  await ui.unmount()
  h.files.set('/h/.lean-agent/desk/auto-restarts.json', JSON.stringify({ runs: [{ at: h.clock.t - 300_000, kind: 'context', text: 'context 100k' }] }))
  resetViewCache()
  ui = await $.ui.mount(DESKPANE as any)
  await openHealth(ui)
  expect(await ui.find({ type: 'Text', text: 'above its limit (105k of 100k): press Restart desk when it suits you (the handover is ready)' })).toBeTruthy()
  await ui.press({ key: 'restart-desk' })
  expect(h.files.get('/h/.lean-agent/desk/handover.md')).toContain('# Desk handover')
  await ui.unmount()
})

test('a USER restart ignores the automatic guards (the 30 min gap, the per-day count) and keeps one floor: no restart within 60 s of the last one, with a dim "next restart possible in N s" instead of the button; the command obeys the same floor', { timeoutMs: 20_000 }, async ($, on) => {
  const feed = deskFeed(on)
  const h = setup(on, [])
  on('command.run', () => ({}))
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  // 12 automatic restarts in the last 24 h, the last one 5 min ago: an automatic one is refused by both guards
  h.files.set('/h/.lean-agent/desk/auto-restarts.json', JSON.stringify({ runs: Array.from({ length: 12 }, (_, n) => ({ at: h.clock.t - 300_000 - n * 60_000, kind: 'context', text: 'context' })) }))
  await inDesk($)
  await feed($, 40_000)
  const DESKPANE = { ...PANE, surface: 'desktop' } as const
  let ui = await $.ui.mount(DESKPANE as any)
  await ui.press({ key: 'restart-desk' }) // ONE tap: the handover and the new desk, whatever the automatic guards say
  expect(h.files.get('/h/.lean-agent/desk/handover.md')).toContain('# Desk handover')
  expect(h.calls.filter((c: any) => c.argv[0] === 'open')).toHaveLength(1)
  expect(JSON.parse(h.files.get('/h/.lean-agent/desk/auto-restarts.json')!).runs).toHaveLength(12) // a user restart is not counted against the automatic ones
  // the floor: the button is a dim line now, the command refuses with the same words, nothing more opens
  expect(await ui.find({ type: 'Button', key: 'restart-desk' })).toBeFalsy()
  expect((await ui.find({ type: 'Text', text: /^restart in \d+ s$/ }))?.text).toBe('restart in 60 s') // the header's short form (1.0.35)
  const r: any = await $.command.run({ command: 'lean-agent-restart-desk', surface: 'desktop' } as any)
  expect(JSON.stringify(r)).toContain('next restart possible in')
  expect(h.calls.filter((c: any) => c.argv[0] === 'open')).toHaveLength(1)
  await ui.unmount()
  h.clock.t += 30_000
  ui = await $.ui.mount(DESKPANE as any)
  expect((await ui.find({ type: 'Text', text: /^restart in \d+ s$/ }))?.text).toBe('restart in 30 s') // the countdown
  await ui.unmount()
  h.clock.t += 31_000 // 61 s: the floor is over
  ui = await $.ui.mount(DESKPANE as any)
  expect((await ui.find({ type: 'Button', key: 'restart-desk' }))?.text).toBe('Restart desk')
  await ui.press({ key: 'restart-desk' })
  expect(h.calls.filter((c: any) => c.argv[0] === 'open')).toHaveLength(2)
  await ui.unmount()
})

test('the /lean-agent-restart-desk command does the same in the desk, and refuses elsewhere', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  on('command.run', () => ({}))
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  await inDesk($)
  const r: any = await $.command.run({ command: 'lean-agent-restart-desk', surface: 'desktop' } as any)
  expect(JSON.stringify(r)).toContain('New desk opened with the handover: close this one')
  expect(h.files.has('/h/.lean-agent/desk/handover.md')).toBe(true)
  expect(h.calls.some((c: any) => c.argv[0] === 'open' && c.argv[1] === 'claude://code/new?folder=%2Fh%2Flean-agent-desk')).toBe(true)
  expect(h.claudeCalls().some((a: string[]) => a[0] === '--desktop')).toBe(false)
})

test('a new desk session start serves the handover: it is renamed, so a later desk does not find a stale one', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  h.files.set('/h/.lean-agent/desk/handover.md', '# Desk handover (written earlier)')
  await inDesk($)
  expect(h.files.has('/h/.lean-agent/desk/handover.md')).toBe(false)
  const moved = [...h.files.keys()].filter(k => /\/desk\/handover-read-.+\.md$/.test(k))
  expect(moved).toHaveLength(1)
  expect(h.files.get(moved[0]!)).toBe('# Desk handover (written earlier)')
})

test('a desk session start whose own id is not known leaves a handover that names its writer', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  const md = '# Desk handover (written earlier)\n\n<!-- lean-agent: written-by-session sess-A -->\n'
  h.files.set('/h/.lean-agent/desk/handover.md', md)
  await inDesk($)
  expect(h.files.get('/h/.lean-agent/desk/handover.md')).toBe(md)
  expect([...h.files.keys()].some(k => k.includes('handover-read-'))).toBe(false)
})

test('through the real session start: the writer\'s own start (same id) leaves the handover, another desk session consumes it', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  let sid = 'sess-A'
  on('session.id', () => ({ value: sid }))
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  const md = '# Desk handover (written earlier)\n\n<!-- lean-agent: written-by-session sess-A -->\n'
  h.files.set('/h/.lean-agent/desk/handover.md', md)
  await inDesk($) // session A starts again (resume, reload)
  expect(h.files.get('/h/.lean-agent/desk/handover.md')).toBe(md)
  sid = 'sess-B'
  await inDesk($) // a new desk session B
  expect(h.files.has('/h/.lean-agent/desk/handover.md')).toBe(false)
  expect([...h.files.keys()].filter(k => /\/desk\/handover-read-.+\.md$/.test(k))).toHaveLength(1)
})

test('the restart command writes the handover with the id of the session that ran it', { timeoutMs: 20_000 }, async ($, on) => {
  const h = setup(on, [])
  on('command.run', () => ({}))
  on('session.id', () => ({ value: 'sess-A' }))
  h.files.set('/h/lean-agent-desk/CLAUDE.md', 'desk')
  await inDesk($)
  await $.command.run({ command: 'lean-agent-restart-desk', surface: 'desktop' } as any)
  expect(String(h.files.get('/h/.lean-agent/desk/handover.md')).trimEnd().endsWith('<!-- lean-agent: written-by-session sess-A -->')).toBe(true)
})

test('the desk guide tells a new desk session to read desk/handover.md (the restart path relies on it)', async () => {
  const h = fakeHost(null)
  // the template's own line, as templates/front-desk.md has it
  h.files.set('/p/templates/front-desk.md', 'At the start of a session read `{{lean}}/desk/handover.md` if it exists and is newer than your session')
  const md = await deskClaudeMd(h.host, '/p')
  expect(md).toContain('read `/h/.lean-agent/desk/handover.md` if it exists')
})
