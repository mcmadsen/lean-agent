// 1.0.45 mcp-write-grant-by-user: a worker's MCP write (opening a tab of a browser server) is refused by the guard until the USER allows it through the desk's
// allow-mcp-write question. The user's Allow answer signs the grant the guard reads; a brief line, a thread's report or a text relay of the yes never does.
// Made-up names only (acme-browser, acme-tracker, t5, PR 4321).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide, parseGrants, recordGrant } from './guard'
import { askMcpWrite, bindMcpAnswers, dropMcpWriteGrants, mcpUserWrite, mcpWriteView, resetMcpWrite, revokeMcpByWords, revokeMcpWrite } from './mcpwrite'
import { approvalEntries, approvalsText, requestedMcpText, revokeAllNow } from './revokeall'
import { blockedTruth, denialCard, noteDenialRec } from './denial'
import { guardRefusalRec } from './guardrefusal'
import { mcpDecision } from './mcpgrant'
import { leanThread, resetLocks, unusedField } from './threads'
import { resetActions } from './deskactions'
import { resetWrites } from './deskwrites'

const L = '/h/.lean-agent'
const ROOT = '/p'
const TAB = 'mcp__acme-browser__tabs_create_mcp'
const OTHER = 'mcp__acme-tracker__create_issue'
const READ = 'mcp__acme-browser__read_page'
const BRIEF = 'job: check\nallow-mcp: acme-browser\nallow-mcp-write: acme-browser\nopen a tab, read the form fields, close it'

function setup() {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  resetWrites()
  resetMcpWrite()
  h.clock.t = 1_000_000
  for (const id of ['t5', 't6']) h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0 }))
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  const told: { thread: string; text: string }[] = []
  const tell = async (thread: string, text: string) => void told.push({ thread, text })
  const run = (thread: string, agentId: string, tool: string, agentType = 'lean-agent:worker-sonnet') => decide(h.host, { role: { kind: 'thread', id: thread } as const, cwd: '/r/app', agentType, agentId }, { tool })
  const brief = (thread: string, text = BRIEF, agentType = 'lean-agent:worker-sonnet') => recordGrant(h.host, { kind: 'thread', id: thread }, `c-${thread}`, agentType, parseGrants(text))
  // the desk asks, the USER answers Allow in the dialog (the tool's own result)
  const allow = async (thread: string, target: Record<string, unknown>, kinds?: string[], answer = 'Allow') => {
    const o = await askMcpWrite(h.host, thread, target, kinds)
    expect(o.ok, o.text).toBe(true)
    const q = o.ask!
    return bindMcpAnswers(h.host, [{ question: q.question, options: q.options }], { [q.question]: answer }, tell)
  }
  return { h, told, tell, run, brief, allow }
}

test('the guard refuses a worker\'s browser write with no grant, and its text names the exact step', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5')
  const why = (await s.run('t5', 'w1', TAB))!
  expect(why).toContain('allow-mcp-write is not honoured by a worker alone') // (the brief line is a request)
  expect(why).toContain("ask the desk for the user's approval: lean_report blocked with need: allow-mcp-write acme-browser")
  expect(why).toContain('the desk records it with its allow-mcp-write action after the user says yes')
  expect(why).toContain('A text relay of the yes does not count')
  // a brief that only reads: the same step
  await s.brief('t6', 'job: check\nallow-mcp: acme-browser\nlook', 'lean-agent:reader-mcp')
  expect(await s.run('t6', 'r1', TAB, 'lean-agent:reader-mcp')).toContain('looks like a write tool')
  expect(await s.run('t6', 'r1', TAB, 'lean-agent:reader-mcp')).toContain('need: allow-mcp-write acme-browser')
  expect(await s.run('t5', 'w1', READ)).toBeNull() // a read tool of the granted server goes through as before
})

test('a grant of the user lets exactly that server\'s write tools through, for that thread only, until it expires, and not after a revoke', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5', 'job: check\nallow-mcp: acme-browser, acme-tracker\nopen a tab')
  await s.brief('t6', 'job: check\nallow-mcp: acme-browser, acme-tracker\nopen a tab')
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
  const notes = await s.allow('t5', { mcp: 'acme-browser' })
  expect(notes[0]).toContain('the user allowed MCP writes of acme-browser for t5 until 1970-01-01 02:16 UTC') // (2 h from 1 000 000 ms)
  expect(s.told).toEqual([{ thread: 't5', text: expect.stringContaining('the user allowed MCP writes of acme-browser for t5 until 1970-01-01 02:16 UTC') }]) // the thread's inbox line
  expect(await s.run('t5', 'w1', TAB)).toBeNull() // exactly tabs_create (a write) of that server, for t5
  expect(await s.run('t5', 'w1', 'mcp__acme-browser__form_input_mcp')).toBeNull() // every write tool of the server (no tools list)
  expect(await s.run('t5', 'w1', READ)).toBeNull()
  expect(await s.run('t5', 'w1', OTHER)).toContain('allow-mcp-write') // not another server's write
  expect(await s.run('t5', 'w1', 'mcp__acme-trackerx__create_issue')).toContain('not granted') // not a server whose name merely starts the same
  expect(await s.run('t6', 'w2', TAB)).toContain('allow-mcp-write') // not another thread
  expect((await mcpUserWrite(s.h.host, 't6', TAB))).toBeNull()
  // not after expiry
  s.h.clock.t += 2 * 3_600_000 + 1
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
  // not after a revoke
  s.h.clock.t = 1_000_000
  expect((await s.allow('t5', { mcp: 'acme-browser' }))[0]).toContain('allowed MCP writes')
  expect(await s.run('t5', 'w1', TAB)).toBeNull()
  expect((await revokeMcpWrite(s.h.host, { thread: 't5' })).n).toBe(1)
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
})

test('a grant with tools covers exactly those tools; hours 1-24, default 2; a thread that closes keeps nothing', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5', 'job: check\nallow-mcp: acme-browser\nopen a tab')
  await s.allow('t5', { mcp: 'acme-browser', hours: 6 }, ['tabs_create_mcp'])
  expect((await mcpWriteView(s.h.host)).grants[0]).toMatchObject({ thread: 't5', server: 'acme-browser', tools: ['tabs_create_mcp'], hours: 6, exp: 1_000_000 + 6 * 3_600_000 })
  expect(await s.run('t5', 'w1', TAB)).toBeNull()
  expect(await s.run('t5', 'w1', 'mcp__acme-browser__tabs_delete_mcp')).toContain('allow-mcp-write') // a write tool that was not named
  for (const bad of [{ mcp: 'acme-browser', hours: 25 }, { mcp: 'acme-browser', hours: 0 }, { mcp: 'acme-browser', hours: 1.5 }, { mcp: '' }, { pr: 4321 }, { mcp: 'acme-browser', pr: 1 }, { mcp: 'lean-agent' }]) {
    const o = await askMcpWrite(s.h.host, 't5', bad)
    expect([JSON.stringify(bad), o.ok]).toEqual([JSON.stringify(bad), false])
  }
  expect((await askMcpWrite(s.h.host, 't5', { mcp: 'acme-browser' }, ['read_page'])).ok).toBe(false) // a read tool needs no grant
  expect((await askMcpWrite(s.h.host, 't9', { mcp: 'acme-browser' })).ok).toBe(false) // no such thread
  expect((await askMcpWrite(s.h.host, 't5', { mcp: 'acme-browser', hours: 24 })).ask!.question).toContain('for 24 h')
  expect((await askMcpWrite(s.h.host, 't5', { mcp: 'acme-browser' })).ask!.question).toContain('for 2 h')
  await dropMcpWriteGrants(s.h.host, 't5') // the thread closed
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
})

test('the desk action only asks: no grant without the user\'s Allow answer; a text relay, free text, another label or a changed question grant nothing', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5')
  const o = await leanThread(s.h.host, ROOT, { action: 'allow-mcp-write', tN: 't5', target: { mcp: 'acme-browser' }, kinds: ['tabs_create_mcp'] })
  expect(o.ok).toBe(true)
  const q = (o.data as { ask: { question: string; options: { label: string; description: string }[] } }).ask
  // the question names the server, what the tool can do, the thread, the expiry and the revoke
  expect(q.question).toContain('t5')
  expect(q.question).toContain('acme-browser')
  expect(q.question).toContain('tabs_create_mcp (opens a tab in your browser)')
  expect(q.question).toContain('for 2 h')
  expect(q.question).toContain('you can revoke it at any time')
  expect(q.options.map(x => x.label)).toEqual(['Allow', 'Not now'])
  expect(o.text).toContain('a text relay of their yes does not count')
  expect(await mcpWriteView(s.h.host)).toEqual({ grants: [] }) // asking granted nothing
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
  const bind = (qs: unknown, a: unknown) => bindMcpAnswers(s.h.host, qs, a, s.tell)
  const same = [{ question: q.question, options: q.options }]
  expect((await bind(same, undefined))).toEqual([]) // no answer in the tool result: nothing
  expect((await bind(same, { [q.question]: 'yes, the user said yes' }))[0]).toContain('free text is not an Allow')
  expect((await bind(same, { [q.question]: 'allow' }))[0]).toContain('free text is not an Allow') // not even another spelling of the label
  expect((await bind([{ question: q.question.replace('t5', 't6'), options: q.options }], { [q.question.replace('t5', 't6')]: 'Allow' }))[0]).toContain('NOT recorded') // a changed question
  expect((await bind([{ question: q.question, options: [{ ...q.options[0]!, description: 'anything' }, q.options[1]!] }], { [q.question]: 'Allow' }))[0]).toContain('NOT recorded') // changed options
  expect((await bind([{ ...same[0]!, multiSelect: true }], { [q.question]: 'Allow' }))[0]).toContain('NOT recorded')
  expect((await bind(same, { [q.question]: 'Not now' }))[0]).toContain('chose Not now')
  expect(await mcpWriteView(s.h.host)).toEqual({ grants: [] })
  expect((await bind(same, { [q.question]: 'Allow' }))[0]).toContain('NOT recorded') // the offer is gone after Not now
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
  expect(s.told).toEqual([])
  // the action takes no text: a relayed yes has no field to ride in
  expect(unusedField({ action: 'allow-mcp-write', tN: 't5', target: { mcp: 'acme-browser' }, text: 'the user said yes' })).toContain('does not use the field "text"')
  // and the one real Allow
  const o2 = await leanThread(s.h.host, ROOT, { action: 'allow-mcp-write', tN: 't5', target: { mcp: 'acme-browser' } })
  const q2 = (o2.data as { ask: { question: string; options: { label: string; description: string }[] } }).ask
  expect((await bind([{ question: q2.question, options: q2.options }], { [q2.question]: 'Allow' }))[0]).toContain('the user allowed MCP writes of acme-browser for t5')
  expect(await s.run('t5', 'w1', TAB)).toBeNull()
})

test('a worker-brief allow-mcp-write alone stays refused and is not listed as active; action-list shows it as requested, and the user grant as a USER grant', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5', 'job: check\nallow-mcp-write: acme-browser\nopen a tab') // (no user grant)
  expect(await s.run('t5', 'w1', TAB)).toContain('not honoured by a worker alone')
  expect((await approvalEntries(s.h.host)).filter(e => e.kind === 'worker grant')).toEqual([]) // not an active grant
  expect(approvalsText(await approvalEntries(s.h.host))).not.toContain('allow-mcp-write')
  let list = (await leanThread(s.h.host, ROOT, { action: 'action-list' })).text
  expect(list).toContain('t5 · allow-mcp-write acme-browser · requested by t5, not active: needs the user\'s approval (desk: allow-mcp-write')
  expect(list).not.toContain('worker grant')
  // a brief with a read grant stays listed as a worker grant (that one IS honoured), its write line apart
  await s.brief('t6', 'job: check\nallow-mcp: acme-browser\nallow-mcp-write: acme-browser\nlook', 'lean-agent:reader-mcp')
  const w = (await approvalEntries(s.h.host)).filter(e => e.kind === 'worker grant')
  expect(w).toHaveLength(1)
  expect(w[0]).toMatchObject({ thread: 't6', covers: 'allow-mcp acme-browser' })
  // the user's Allow: listed as a USER grant with server, tools, expiry, and the request of that thread is no longer "requested"
  await s.allow('t5', { mcp: 'acme-browser' })
  list = (await leanThread(s.h.host, ROOT, { action: 'action-list' })).text
  expect(list).toContain('user MCP grant (1):')
  expect(list).toMatch(/\n {2}m\d+-\d+ · t5 · MCP writes of acme-browser \(every write tool\) for t5 and its workers · given 1970-01-01 \d\d:\d\d UTC · answer to the desk's question · until 1970-01-01 02:16 UTC/)
  expect(list).not.toContain('t5 · allow-mcp-write acme-browser · requested by t5')
  expect(list).toContain('t6 · allow-mcp-write acme-browser · requested by t6, not active') // (another thread's request is still only a request)
  expect(await requestedMcpText(s.h.host)).toContain('MCP writes requested in worker briefs (no approval')
  expect(await s.run('t5', 'w1', TAB)).toBeNull()
})

test('revoke: revoke-writes (tN or id), the user\'s typed words and revoke-all take the MCP grant back; nothing else is touched', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5', 'job: check\nallow-mcp: acme-browser\nopen a tab')
  await s.brief('t6', 'job: check\nallow-mcp: acme-browser\nopen a tab')
  await s.allow('t5', { mcp: 'acme-browser' })
  await s.allow('t6', { mcp: 'acme-browser' })
  // revoke-writes tN (the /lean-agent:revoke path)
  const r = await leanThread(s.h.host, ROOT, { action: 'revoke-writes', tN: 't5' })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('revoked the MCP write approval')
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
  expect(await s.run('t6', 'w2', TAB)).toBeNull()
  // the typed words: a PR number only names a PR, "stop writes" names all
  expect(await revokeMcpByWords(s.h.host, 'stop writes on PR 4321')).toBe(0)
  expect(await revokeMcpByWords(s.h.host, 'please stop writes')).toBe(1)
  expect(await s.run('t6', 'w2', TAB)).toContain('allow-mcp-write')
  // revoke all
  await s.allow('t5', { mcp: 'acme-browser' })
  const all = await revokeAllNow(s.h.host, { label: 'everything' }, 'user, typed order')
  expect(all.text).toContain('1 user MCP grant')
  expect(await s.run('t5', 'w1', TAB)).not.toBeNull() // (the read grants the thread held for its workers went with it: the brief is read again below)
  expect(await mcpWriteView(s.h.host)).toEqual({ grants: [] })
  // revoke by id
  await s.brief('t5', 'job: check\nallow-mcp: acme-browser\nopen a tab again')
  await s.allow('t5', { mcp: 'acme-browser' })
  expect(await s.run('t5', 'w3', TAB)).toBeNull()
  const id = (await mcpWriteView(s.h.host)).grants[0]!.id
  expect((await leanThread(s.h.host, ROOT, { action: 'revoke-writes', id })).ok).toBe(true)
  expect(await s.run('t5', 'w3', TAB)).toContain('allow-mcp-write')
})

test('a tampered or unsigned grant in the store is never honoured', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5', 'job: check\nallow-mcp: acme-browser\nopen a tab')
  await s.allow('t5', { mcp: 'acme-browser', hours: 1 }, ['tabs_create_mcp'])
  const rows = (await s.h.host.store.get('mcpwrite.grants')) as Record<string, unknown>[]
  await s.h.host.store.set('mcpwrite.grants', [{ ...rows[0]!, tools: [], exp: 9e12 }]) // widened by hand
  expect(await s.run('t5', 'w1', 'mcp__acme-browser__tabs_delete_mcp')).toContain('allow-mcp-write')
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
  await s.h.host.store.set('mcpwrite.grants', [{ id: 'm1-1', thread: 't5', server: 'acme-browser', tools: [], hours: 24, quote: 'x', ts: 1, exp: 9e12, sig: 'abc' }]) // invented
  expect(await s.run('t5', 'w1', TAB)).toContain('allow-mcp-write')
})

test('mcpDecision: a user grant opens only a write of its own server and tool', () => {
  const g = { mcp: ['acme-browser'] }
  expect(mcpDecision(g, TAB, { server: 'acme-browser', tools: [] })).toBeNull()
  expect(mcpDecision(g, TAB, { server: 'Acme-Browser', tools: [] })).toBeNull() // (case aside)
  for (const other of ['claude_ai_acme-browser', 'acme.browser', 'acmebrowser', 'acme_browser']) expect([other, mcpDecision(g, TAB, { server: other, tools: [] })]).toEqual([other, expect.stringContaining('allow-mcp-write')]) // another server's name, however close
  expect(mcpDecision(g, TAB, { server: 'browser', tools: [] })).toContain('allow-mcp-write') // a part of a name is another server
  expect(mcpDecision(g, TAB, { server: 'acme-browser', tools: ['tabs_delete_mcp'] })).toContain('allow-mcp-write')
  expect(mcpDecision({ mcp: ['acme-tracker'] }, TAB, { server: 'acme-browser', tools: [] })).toContain('not granted') // the brief still has to name the server
  expect(mcpDecision({}, TAB, { server: 'acme-browser', tools: [] })).toContain('no allow-mcp line')
})

test('the blocked report of a guard refusal uses the guard\'s own words and the matching offer; a classifier denial keeps its own text', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5')
  const why = (await s.run('t5', 'w1', TAB))!
  const rec = await guardRefusalRec(s.h.host, 't5')
  expect(rec).toMatchObject({ code: 'mcp-write', server: 'acme-browser', tools: ['tabs_create_mcp'] })
  // an older classifier denial of this thread (the field case) is on record too: the guard's newer refusal decides
  await noteDenialRec(s.h.host, 't5', { category: 'Undermining Oversight', kind: 'worker', agent: 'lean-agent:worker-sonnet', roots: [] })
  s.h.clock.t += 60_000
  await s.run('t5', 'w1', TAB)
  const said = 'The worker was refused on tabs_create_mcp: the worker needs the user\'s approval for the tab. Please approve.'
  const t = await blockedTruth(s.h.host, 't5', said, '')
  expect(t.guard).toBe(true)
  expect(t.approval).toBe('')
  expect(t.text).toContain('refused by lean-agent\'s own guard, not by Claude Code')
  expect(t.text).toContain(why.replace(/\s+/g, ' ').slice(0, 120)) // the guard's own wording
  expect(t.text).toContain('lean_thread allow-mcp-write t5, target {mcp: "acme-browser"}, kinds [tabs_create_mcp]')
  expect(t.text).toContain('a text relay of their yes does not count')
  expect(t.text).not.toContain('classifier')
  expect(t.text).not.toContain('Undermining Oversight')
  expect(t.text).not.toContain('edit its worktree')
  expect(t.text).toContain(said)
  // the thread's report quotes the guard (no record needed)
  const quoted = await blockedTruth(fakeHost(null).host, 't7', `tabs_create was refused: ${why}`, '')
  expect(quoted.guard).toBe(true)
  expect(quoted.text).toContain('lean_thread allow-mcp-write t7, target {mcp: "acme-browser"}')
  // a live permission prompt is never rewritten because of an old guard record, and a report about something else keeps its text
  const p = setup() // (a thread with a guard record and no classifier record)
  await p.brief('t5')
  await p.run('t5', 'w1', TAB)
  expect(await guardRefusalRec(p.h.host, 't5')).not.toBeNull()
  expect(await blockedTruth(p.h.host, 't5', 'blocked: Bash git push needs the user\'s yes in my own session', 'git push origin fix')).toEqual({ text: 'blocked: Bash git push needs the user\'s yes in my own session', approval: 'git push origin fix' })
  expect(await blockedTruth(p.h.host, 't5', 'blocked: waiting for the design decision on the worker pool size', '')).toEqual({ text: 'blocked: waiting for the design decision on the worker pool size', approval: '' })
  // Not now answers the refusal: a later report is not about it
  const ask2 = (await askMcpWrite(s.h.host, 't5', { mcp: 'acme-browser' })).ask!
  await bindMcpAnswers(s.h.host, [{ question: ask2.question, options: ask2.options }], { [ask2.question]: 'Not now' })
  expect(await guardRefusalRec(s.h.host, 't5')).toBeNull()
  await s.run('t5', 'w1', TAB) // (refused again: the record is back)
  // a classifier denial: the classifier template and its offer, as before
  const c = setup()
  await noteDenialRec(c.h.host, 't5', { category: 'Undermining Oversight', kind: 'worker', agent: 'lean-agent:worker-sonnet', roots: [] })
  const k = await blockedTruth(c.h.host, 't5', 'the worker was denied by the permission check, I am blocked', '')
  expect(k.guard).toBeUndefined()
  expect(k.category).toBe('Undermining Oversight')
  expect(k.text).toContain('the auto-mode classifier denied a worker call')
  expect(k.text).toContain('edit its worktree itself')
  // the engine's own words win even when a guard refusal is on record
  const e = await blockedTruth(s.h.host, 't5', 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Undermining Oversight].', '')
  expect(e.category).toBe('Undermining Oversight')
  expect(e.guard).toBeUndefined()
  // the pane gets no classifier card for the guard's refusal
  expect(await denialCard(s.h.host, 't5', { blocked: true, approval: '', noPrompt: true, reportTs: s.h.clock.t, working: false, text: t.text })).toBeNull()
  // once the user allowed it, the record is history
  await s.allow('t5', { mcp: 'acme-browser' })
  expect(await guardRefusalRec(s.h.host, 't5')).toBeNull()
})

test('the desk question names the tools the thread tried, from the guard\'s own record', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  await s.brief('t5')
  await s.run('t5', 'w1', TAB)
  const o = await askMcpWrite(s.h.host, 't5', { mcp: 'Acme-Browser' }) // (the thread's spelling: the record's exact spelling is used)
  expect(o.ok).toBe(true)
  expect(o.ask!.question).toContain('every tool of it that writes (tabs_create_mcp: opens a tab in your browser is what t5 tried)')
  expect(o.ask!.question).toContain('MCP server acme-browser')
})
