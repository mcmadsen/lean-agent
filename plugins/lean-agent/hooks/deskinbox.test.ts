// 1.0.45, capability desk-no-prompt-for-own-state. Field (1.0.44): a new desk session was told "the full report texts are in desk/inbox.jsonl, earlier handoff notes in notes.md",
// read them with `tail -n 4 .../inbox.jsonl` and the app asked the user "Allow Claude to run this command?" (the desk baseline asks for every Bash). The desk looks at its own
// state with a typed step (`lean_thread inbox`) and the Read tool (no prompt under ~/.lean-agent); no text the desk reads names a shell command for it; the baseline is unchanged.
// Synthetic ids, names and paths only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { DESK_COMPACT_INSTRUCTIONS, deskHandover, serveHandover } from './deskcompact'
import { INBOX_DEFAULT, INBOX_EACH, INBOX_MAX, inboxText } from './deskinbox'
import { deskStartLines } from './deskauto'
import { leanThread, resetLocks, unusedField } from './threads'
import { reportText } from './threadask'
import { check, fix } from './doctor'
import { BASELINE_ASK, BASELINE_DENY, ensureDeskBaseline } from './deskbaseline'
import { readPromptCheck } from './selftest'

const L = '/h/.lean-agent'
const ROOT = '/p'
const DESK = '/h/lean-agent-desk/.claude/settings.json'
// the same words the shell spec (skills-contract.test.sh) scans the desk's static texts for: a shell command that looks at lean-agent state
export const SHELL_READ = /(^|[^A-Za-z_./-])(tail|head|cat|rg|jq|wc|ls)[ ](-|~|\/|<|\{|\$|'|")|`(tail|head|cat|rg|jq|wc|ls|grep)`|claude (agents|logs)|(tail|head|cat|rg|grep) [^|\n]*(inbox\.jsonl|notes\.md)/m

// 200 rows, t1..t5 in turn, every 10th a question, row 145 a long report; the desk has been handed the first 196 (4 unread)
const LONG = 'step done: '.padEnd(600, 'the totals module and its tests ')
function bigInbox(readN = 196) {
  resetLocks()
  const h = fakeHost(null)
  h.clock.t = 1_000_000 + 205 * 60_000 // the newest row is 5 minutes old
  const rows: string[] = []
  for (let i = 1; i <= 200; i++) rows.push(JSON.stringify({ ts: 1_000_000 + i * 60_000, from: `t${(i % 5) + 1}`, kind: i % 10 === 0 ? 'ask' : 'report', state: i % 10 === 0 ? undefined : 'working', text: i === 145 || i >= 197 ? `row ${i} ${LONG}` : `row ${i}: short` }))
  h.files.set(`${L}/desk/inbox.jsonl`, rows.join('\n') + '\n')
  h.files.set(`${L}/desk/inbox-read.json`, JSON.stringify({ n: readN }))
  for (let t = 1; t <= 5; t++) h.files.set(`${L}/threads/t${t}/thread.json`, JSON.stringify({ id: `t${t}`, title: `job ${t}`, project: 'acme', state: 'open', sid: `s${t}`, created: 1, lastWake: 0, delivered: 0 }))
  h.files.set(`${L}/desk/notes.md`, `Compacted 2026-01-01T00:00:00Z\n- user: ${'old '.repeat(900)}\nCompacted 2026-01-02T00:00:00Z\nGoal: ship acme\n- user: the last note\n`)
  return h
}

test('inbox on a canned inbox of 200 rows: the newest rows first, the unread ones marked, each text cut', async () => {
  const h = bigInbox()
  const ran = h.calls.length
  const r = await leanThread(h.host, ROOT, { action: 'inbox', text: '4' })
  expect(r.ok).toBe(true)
  const lines = r.text.split('\n')
  expect(lines[0]).toBe('desk inbox: 200 row(s), 4 unread (marked *); newest first, 4 shown (inbox text "<n>" shows more, up to 30)')
  expect(lines).toHaveLength(5)
  expect(lines[1]).toMatch(/^\*#200 t1 ask \d+ min ago: row 200 /)
  expect(lines[2]).toMatch(/^\*#199 t5 report \[working\] /)
  expect(lines[3]).toMatch(/^\*#198 /)
  expect(lines[4]).toMatch(/^\*#197 /) // 197..200 are unread (the desk was handed 196)
  expect(lines[1]!.length).toBeLessThan(INBOX_EACH + 90) // the text is cut at INBOX_EACH characters ...
  expect(lines[1]).toContain('…')
  expect(lines[1]).toContain('(whole row: inbox text "#200")') // ... and says where the whole row is
  // a read row has no marker; the default is six rows
  const d = (await leanThread(h.host, ROOT, { action: 'inbox' })).text.split('\n')
  expect(d).toHaveLength(1 + INBOX_DEFAULT)
  expect(d[5]).toMatch(/^ #196 /)
  expect(d[6]).toMatch(/^ #195 /)
  expect(d.filter(l => l.startsWith('*')).length).toBe(4)
  expect(h.calls.length).toBe(ran) // no process: a few file reads
})

test('inbox: unread only, one thread, one row in full, the cap, the notes, bad words', async () => {
  const h = bigInbox()
  const un = (await leanThread(h.host, ROOT, { action: 'inbox', text: 'unread' })).text.split('\n')
  expect(un).toHaveLength(5)
  expect(un.slice(1).every(l => l.startsWith('*'))).toBe(true)
  expect((await inboxText(h.host, '/h', '', 'unread')).text).toContain('4 unread')
  // nothing unread
  h.files.set(`${L}/desk/inbox-read.json`, JSON.stringify({ n: 200 }))
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: 'unread' })).text).toBe('desk inbox: 200 row(s), 0 unread (marked *): nothing unread')
  // one thread's rows, newest first, with their positions
  const t3 = (await leanThread(h.host, ROOT, { action: 'inbox', tN: 't3', text: '3' })).text.split('\n')
  expect(t3[0]).toContain('desk inbox: 200 row(s), 0 unread (marked *); t3: 40 row(s); newest first, 3 shown')
  expect(t3.slice(1).map(l => /#(\d+) /.exec(l)![1])).toEqual(['197', '192', '187'])
  // the whole row #145 (cut at 4000), a missing row, a row of another thread
  const full = (await leanThread(h.host, ROOT, { action: 'inbox', text: '#145' })).text
  expect(full).toContain('#145 t1 report [working]')
  expect(full).toContain(LONG.slice(0, 400))
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: '#999' })).ok).toBe(false)
  expect((await leanThread(h.host, ROOT, { action: 'inbox', tN: 't2', text: '#145' })).text).toContain('there is no row #145 of t2')
  // the cap
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: '500' })).text.split('\n')).toHaveLength(1 + INBOX_MAX + 0)
  // the notes: the end of notes.md, never the whole old file
  const notes = (await leanThread(h.host, ROOT, { action: 'inbox', text: 'notes' })).text
  expect(notes).toContain('desk notes (')
  expect(notes).toContain('the last note')
  expect(notes.length).toBeLessThan(2_200)
  expect(notes).toContain('…')
  // bad words and no desk store yet
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: 'cat the file' })).ok).toBe(false)
  expect((await leanThread(h.host, ROOT, { action: 'inbox', tN: 'x' })).ok).toBe(false)
  const empty = fakeHost(null)
  expect((await leanThread(empty.host, ROOT, { action: 'inbox' })).text).toBe('desk inbox: 0 row(s), 0 unread (marked *)')
  expect((await leanThread(empty.host, ROOT, { action: 'inbox', text: 'notes' })).text).toContain('none yet')
  // `message` is the alias of `text` like everywhere
  expect((await leanThread(h.host, ROOT, { action: 'inbox', message: '2' })).text.split('\n')).toHaveLength(3)
})

test('inbox: a row with no ts and no from, and a numeric text, never print undefined or a stray separator', async () => {
  const h = fakeHost(null)
  h.files.set(`${L}/desk/inbox.jsonl`, JSON.stringify({ kind: 'report', text: 'odd row' }) + '\n')
  const r = (await inboxText(h.host, '/h', '', '1')).text
  expect(r).toContain('*#1 ? report: odd row')
  expect(r).not.toContain('undefined')
  expect((await inboxText(h.host, '/h', '', '#1')).text).toContain('#1* ? report:\nodd row')
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: 2 as any })).ok).toBe(true) // (the tool entry may hand a number)
})

test('inbox: a cut row names the report file the mod wrote, when there is one', async () => {
  const h = bigInbox()
  const rows = (await leanThread(h.host, ROOT, { action: 'inbox', text: '#200' })).text
  expect(rows).not.toContain('(cut at') // 4000 characters hold it
  h.files.set(`${L}/desk/inbox.jsonl`, JSON.stringify({ ts: 5, from: 't1', kind: 'report', state: 'done', text: 'x'.repeat(5_000) }) + '\n')
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: '#1' })).text).toContain('(cut at 4000 characters: no other copy)')
  h.files.set(`${L}/desk/reports/5-t1-report.md`, 'whole')
  expect((await leanThread(h.host, ROOT, { action: 'inbox', text: '#1' })).text).toContain(`the whole text is in ${L}/desk/reports/5-t1-report.md: Read it`)
})

test('inbox takes text and tN only (a typed step the desk schema carries), and is an instant read of the desk', async () => {
  expect(unusedField({ action: 'inbox', text: 'unread', tN: 't3' })).toBeNull()
  expect(unusedField({ action: 'inbox', message: '4' })).toBeNull()
  expect(unusedField({ action: 'inbox', full: true })).toContain('does not use the field "full"')
  expect(unusedField({ action: 'inbox', sha: 'abc' })).toContain('inbox does not use the field "sha"')
})

// ---- the desk-facing texts the mod generates: none names a shell command for lean-agent state --------------------------------------------------
test('every text the mod hands the desk about its inbox and notes names the typed step, never a shell command or the file', async () => {
  const h = bigInbox()
  const texts: Record<string, string> = {
    'compaction instructions': DESK_COMPACT_INSTRUCTIONS,
    'handover core': await deskHandover(h.host, 58_000, ['please keep the column order'], 'dsk1', 'core'),
    'handover full': await deskHandover(h.host, 58_000, ['please keep the column order'], 'dsk1', 'full'),
    'report tN': (await reportText(h.host, '/h', 't1')).text,
    'report tN (a thread with only a question)': (await reportText(h.host, '/h', 't5')).text,
    'inbox rows': (await leanThread(h.host, ROOT, { action: 'inbox', text: '30' })).text,
    'inbox one row': (await leanThread(h.host, ROOT, { action: 'inbox', text: '#145' })).text,
    'inbox notes': (await leanThread(h.host, ROOT, { action: 'inbox', text: 'notes' })).text,
  }
  // a handover over its size is cut, and the cut line names the step too
  for (let i = 1; i <= 220; i++) h.files.set(`${L}/threads/t${i}/thread.json`, JSON.stringify({ id: `t${i}`, title: `job ${i} ${'long title '.repeat(12)}`, project: 'acme', state: 'open', sid: `s${i}`, created: 1, lastWake: 0, delivered: 0 }))
  texts['handover cut'] = await deskHandover(h.host, 58_000, [], 'dsk1', 'full')
  expect(texts['handover cut']).toContain('(cut: the rest is in the inbox: lean_thread inbox unread)')
  // the served handover and the desk's start lines
  h.files.set(`${L}/desk/handover.md`, texts['handover core']!)
  texts['served handover'] = (await serveHandover(h.host, 'dsk2')) ?? ''
  texts['start lines'] = (await deskStartLines(h.host, 'dsk2', { served: null, body: null, oldDesk: null })).join('\n')
  for (const [name, t] of Object.entries(texts)) {
    expect([name, SHELL_READ.test(t)]).toEqual([name, false])
    if (!name.startsWith('inbox')) expect([name, /inbox\.jsonl|notes\.md/.test(t)]).toEqual([name, false]) // the files are not the way: the step is
  }
  expect(texts['handover core']).toContain('lean_thread inbox')
  expect(texts['handover core']).toContain('lean_thread inbox notes')
  expect(texts['handover core']).toContain('4 unread')
  expect(texts['handover full']).toContain('lean_thread inbox')
  expect(texts['handover full']).toContain('Never a shell command for them')
  expect(texts['compaction instructions']).toContain('lean_thread inbox')
  expect(texts['served handover']).toContain('Read it now with the Read tool, no shell command')
  expect(texts['report tN']).toMatch(/^full text: lean_thread inbox with text "#\d+"/m)
  // the scanner itself catches what it is for
  for (const bad of ['tail -n 4 /h/.lean-agent/desk/inbox.jsonl', 'run `rg` over it', 'cat the inbox.jsonl first', 'use claude agents --json']) expect([bad, SHELL_READ.test(bad)]).toEqual([bad, true])
})

// ---- the desk's permissions are not widened: Edit / Write denied, Bash asks, no allow rule ------------------------------------------------------
test('the desk baseline is unchanged: Edit / Write / NotebookEdit denied, Bash asking, no allow rule; the fix opens ~/.lean-agent to the Read tool', async () => {
  expect(BASELINE_DENY).toEqual(['Edit', 'Write', 'NotebookEdit'])
  expect(BASELINE_ASK).toEqual(['Bash'])
  const h = fakeHost(null)
  expect(await ensureDeskBaseline(h.host)).toBe('written')
  await fix(h.host, '/p')
  const s = JSON.parse(String(h.files.get(DESK)))
  expect(s.permissions.deny).toEqual(expect.arrayContaining(['Edit', 'Write', 'NotebookEdit']))
  expect(s.permissions.ask).toEqual(['Bash'])
  expect(s.permissions.allow).toBeUndefined() // the cause is fixed in the texts and a typed step: no rule lets a shell command through unasked
  expect(s.permissions.additionalDirectories).toContain(L) // the Read tool opens files under ~/.lean-agent without a prompt (the app's own rule for an added directory)
  expect((await check(h.host, '/p')).some(r => r.includes('desk can open files in ~/.lean-agent'))).toBe(true)
})

test('selftest desk-no-read-prompt: passes with the directory and a working inbox step, fails without the directory, skips without a desk file', async () => {
  const h = bigInbox()
  expect((await readPromptCheck(h.host)).status).toBe('SKIP') // no desk settings yet
  await fix(h.host, '/p')
  const ok = await readPromptCheck(h.host)
  expect([ok.status, ok.reason]).toEqual(['PASS', 'the desk Reads ~/.lean-agent and calls lean_thread inbox without a prompt (its shell still asks)'])
  const s = JSON.parse(String(h.files.get(DESK)))
  s.permissions.additionalDirectories = []
  h.files.set(DESK, JSON.stringify(s))
  const bad = await readPromptCheck(h.host)
  expect(bad.status).toBe('FAIL')
  expect(bad.next).toBe('lean_doctor fix adds it')
})
