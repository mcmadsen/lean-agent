// 1.0.46 desk-recent-table (desktable.ts): the desk's table of recent threads and their deliveries is built by the mod (a pure function of the live index, the delivery ledger, the desk's
// report records and a bounded fs.stat), handed to the desk only when there is news or the user asked, and costs a bounded number of fs calls in a desk with 2,000 thread folders.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting } from './jobfake'
import { bigWorld, L as BIGL, NOW } from './desknever'
import { buildIndex } from './threadidx'
import { MAX_ROWS, MAX_STATS, askedList, buildTable, forgetSeen, pendingDeliver, shortPath, tableBlock } from './desktable'
import { resetLocks } from './threads'
import { resetViewCache } from './view'

const L = '/h/.lean-agent'
const T = 1_800_000_000_000
const MIN = 60_000
const thread = (id: string, over: Record<string, unknown> = {}) => JSON.stringify({ id, title: `job ${id}`, project: 'app', state: 'open', sid: `s-${id}`, created: T - 9e8, lastWake: T - 5 * MIN, delivered: 0, ...over })
const ledger = (items: { path: string; at: number }[]) => JSON.stringify({ items: items.map(i => ({ ...i, sha256: 'a'.repeat(64), size: 1, source: '/h/x' })) })

// the canned desk: t5 working, t6 done + delivered ~/Downloads/dash.json (exists), t7 closed 20 min ago after a deliver, t8 closed 3 hours ago, t9 delivered but the file is gone
async function canned(on: any = null) {
  resetLocks()
  const h = fakeHost(on)
  h.clock.t = T
  h.files.set(`${L}/threads/t5/thread.json`, thread('t5'))
  h.files.set(`${L}/threads/t6/thread.json`, thread('t6', { finished: T - 2 * MIN }))
  h.files.set(`${L}/threads/t6/deliveries.json`, ledger([{ path: '/h/Downloads/dash.json', at: T - 2 * MIN }]))
  h.files.set('/h/Downloads/dash.json', 'x'.repeat(14 * 1024))
  h.files.set(`${L}/threads/t7/thread.json`, thread('t7', { state: 'closed', closedAt: T - 20 * MIN }))
  h.files.set(`${L}/threads/t7/deliveries.json`, ledger([{ path: '/h/Downloads/report-2.json', at: T - 25 * MIN }]))
  h.files.set('/h/Downloads/report-2.json', 'r'.repeat(2048))
  h.files.set(`${L}/threads/t8/thread.json`, thread('t8', { state: 'closed', closedAt: T - 180 * MIN }))
  h.files.set(`${L}/threads/t8/deliveries.json`, ledger([{ path: '/h/Downloads/old.json', at: T - 190 * MIN }]))
  h.files.set(`${L}/threads/t9/thread.json`, thread('t9', { finished: T - 3 * MIN }))
  h.files.set(`${L}/threads/t9/deliveries.json`, ledger([{ path: '/h/Downloads/gone.json', at: T - 3 * MIN }]))
  await buildIndex(h.host)
  return h
}

test('(i) the canned desk: open t5 working, t6 done and delivered (verified), t7 closed after a deliver, t8 closed 3 h ago not shown, t9 delivered but NOT found; one line per row', async () => {
  const h = await canned()
  const b = await buildTable(h.host)
  const lines = b.text.split('\n')
  expect(lines).toHaveLength(2 + 4)
  expect(lines.every(l => !l.includes('\n'))).toBe(true)
  expect(b.text).not.toContain('t8')
  const row = (id: string) => lines.find(l => l.startsWith(`| ${id} `))!
  expect(row('t5')).toContain('| working |')
  expect(row('t6')).toContain('| done |')
  expect(row('t6')).toContain('~/Downloads/dash.json verified: exists, 14 KB')
  expect(row('t6')).toContain('close t6')
  expect(row('t7')).toContain('closed 20m ago')
  expect(row('t7')).toContain('~/Downloads/report-2.json verified: exists, 2 KB') // the de-duplicated name the ledger recorded, in full
  expect(row('t9')).toContain('~/Downloads/gone.json NOT found')
  expect(row('t9')).toContain('redeliver t9')
  expect(b.rows.length).toBeLessThanOrEqual(MAX_ROWS)
  expect(b.stats).toBe(3)
})

test('(ii) the show-rule: news = a block, no news = no block, the list asked = a block; a waiting thread and a missing file count as news once', async () => {
  const h = await canned()
  const first = await tableBlock(h.host)
  expect(first).toContain('[lean-agent] table:')
  expect(first).toContain('~/Downloads/dash.json')
  expect(await tableBlock(h.host)).toBeNull() // nothing changed: no table
  h.clock.t = T + 5 * MIN // time passes (t7's "closed 20m ago" becomes 25m): the same table, no news
  expect(await tableBlock(h.host)).toBeNull()
  expect(await tableBlock(h.host, { asked: true })).toContain('| t5 job t5 |') // the user asked
  // a thread finishes and delivers: news
  h.files.set(`${L}/threads/t5/deliveries.json`, ledger([{ path: '/h/Downloads/t5.csv', at: T + 6 * MIN }]))
  h.files.set('/h/Downloads/t5.csv', 'a,b')
  h.clock.t = T + 7 * MIN
  const second = await tableBlock(h.host)
  expect(second).toContain('~/Downloads/t5.csv verified: exists, 3 B')
  expect(await tableBlock(h.host)).toBeNull()
  // a thread closes: news
  h.files.set(`${L}/threads/t5/thread.json`, thread('t5', { state: 'closed', closedAt: T + 8 * MIN }))
  await buildIndex(h.host)
  h.clock.t = T + 9 * MIN
  expect(await tableBlock(h.host)).toContain('closed 1m ago')
  expect(await tableBlock(h.host)).toBeNull()
  // a delivered file disappears: shown once (the file is a thing the user has to hear of)
  h.files.delete('/h/Downloads/t5.csv')
  expect(await tableBlock(h.host)).toContain('~/Downloads/t5.csv NOT found')
  expect(await tableBlock(h.host)).toBeNull()
  // a thread waits for the user: shown once
  h.files.set(`${L}/desk/inbox.jsonl`, `${JSON.stringify({ ts: T + 10 * MIN, from: 't6', kind: 'ask', text: 'which folder?' })}\n`)
  h.clock.t = T + 11 * MIN
  expect(await tableBlock(h.host)).toContain('asking')
  expect(await tableBlock(h.host)).toBeNull()
})

test('(ii) a quiet desk (open threads, nothing finished, nothing waiting) adds no table; an empty one answers the asked list in one line', async () => {
  resetLocks()
  const h = fakeHost(null)
  h.clock.t = T
  h.files.set(`${L}/threads/t5/thread.json`, thread('t5'))
  await buildIndex(h.host)
  expect(await tableBlock(h.host)).toBeNull()
  h.files.delete(`${L}/threads/t5/thread.json`)
  await buildIndex(h.host)
  expect(await tableBlock(h.host, { asked: true })).toContain('no open or recent threads')
})

test('a new desk session or a compaction forgets the table it was handed: the next news (a delivery already in the ledger) hands it again', async () => {
  const h = await canned()
  expect(await tableBlock(h.host, { sid: 'S1' })).toContain('[lean-agent] table:')
  expect(await tableBlock(h.host, { sid: 'S1' })).toBeNull()
  expect(await tableBlock(h.host, { sid: 'S2' })).toContain('~/Downloads/dash.json') // a new desk session: its context never saw the table
  expect(await tableBlock(h.host, { sid: 'S2' })).toBeNull()
  await forgetSeen(h.host) // a compaction
  expect(await tableBlock(h.host, { sid: 'S2' })).toContain('~/Downloads/dash.json')
})

test('"+N more" counts only the threads the 8-row cap left out, not the closed ones the setting keeps out; a later progress report does not hide an unanswered question', async () => {
  const h = await canned()
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { recentTable: 0 } }))
  expect((await buildTable(h.host)).text).not.toContain('more')
  h.files.set(`${L}/config.json`, '{}')
  h.files.set(`${L}/desk/inbox.jsonl`, [{ ts: T - MIN, from: 't5', kind: 'ask', text: 'which?' }, { ts: T - 30_000, from: 't5', kind: 'report', state: 'working', text: 'still going' }].map(r => JSON.stringify(r)).join('\n') + '\n')
  const b = await buildTable(h.host)
  expect(b.text).toContain('| t5 job t5 | asking |')
  expect(b.text.split('\n')[2]).toContain('t5') // the user's turn comes first
})

test('a path is never cut (it has to open); a pipe is escaped; long names stay whole', async () => {
  const h = await canned()
  const long = `/h/Downloads/${'d'.repeat(150)}/a|b.json`
  h.files.set(`${L}/threads/t5/deliveries.json`, ledger([{ path: long, at: T }]))
  h.files.set(long, 'x')
  const b = await buildTable(h.host)
  expect(b.text).toContain(`~/Downloads/${'d'.repeat(150)}/a\\|b.json verified: exists, 1 B`)
})

test('the pending deliver is named only for a report that asks for one: "nothing to deliver" and an already delivered file name are not', async () => {
  const l = (path: string, at: number): any => ({ path, at, sha256: 'a'.repeat(64), size: 1, source: '/h/.lean-agent/threads/t6/scratch/dash.json' })
  expect(pendingDeliver('done: wrote scratch/dash.json; deliver it to Downloads', 100, [])).toBe(true)
  expect(pendingDeliver('done: notes in scratch/notes.md, nothing to deliver', 100, [])).toBe(false)
  expect(pendingDeliver('done: Documents unchanged', 100, [])).toBe(false)
  expect(pendingDeliver('done: scratch/dash.json is ready to deliver', 100, [l('/h/Downloads/dash-2.json', 50)])).toBe(false) // the ledger knows that source file
  expect(pendingDeliver('done: scratch/dash.json is ready to deliver', 100, [l('/h/Downloads/other.json', 50)].map(d => ({ ...d, source: '/x/other.json' })))).toBe(true)
})

test('the words that ask for the list', () => {
  for (const t of ['list', 'threads', 'List threads', 'show the threads', '/lean-agent:list', '/lean-agent:threads', 'list closed', 'threads?']) expect(askedList(t), t).toBe(true)
  for (const t of ['list the files in Downloads', 'what about the threads of last week', '', undefined]) expect(askedList(t), String(t)).toBe(false)
})

test('a pending deliver is named; a thread that has delivered is not "not delivered yet"', async () => {
  const h = await canned()
  h.files.set(`${L}/threads/t6/deliveries.json`, '{"items":[]}')
  h.files.set(`${L}/desk/inbox.jsonl`, `${JSON.stringify({ ts: T - 2 * MIN, from: 't6', kind: 'report', state: 'done', text: 'done: wrote scratch/dash.json; deliver it to Downloads' })}\n`)
  const b = await buildTable(h.host)
  expect(b.text).toMatch(/\| t6 job t6 \| done \| not delivered yet \| deliver t6 \|/)
})

test('(v) a path under the home folder is shown with ~; a path outside it shows only the file name, never another user\'s folders', async () => {
  expect(shortPath('/h/Downloads/dash.json', '/h')).toBe('~/Downloads/dash.json')
  expect(shortPath('/Users/jdoe/Downloads/x.json', '/h')).toBe('…/x.json')
  expect(shortPath('/hx/Downloads/x.json', '/h')).toBe('…/x.json') // a sibling folder that merely starts with the same letters
  const h = await canned()
  h.files.set(`${L}/threads/t5/deliveries.json`, ledger([{ path: '/Users/jdoe/Downloads/secret.json', at: T }]))
  h.files.set('/Users/jdoe/Downloads/secret.json', 'zz')
  const b = await buildTable(h.host)
  expect(b.text).toContain('…/secret.json verified: exists, 2 B')
  expect(b.text).not.toContain('/Users/jdoe')
})

test('at most 8 rows and 8 stat calls, whatever the number of threads; the rest is counted in one line; a title cannot break the table', async () => {
  resetLocks()
  const h = fakeHost(null)
  h.clock.t = T
  for (let i = 1; i <= 14; i++) {
    h.files.set(`${L}/threads/t${i}/thread.json`, thread(`t${i}`, { title: i === 14 ? 'a | b\nc' : `job ${i}`, finished: T - MIN }))
    h.files.set(`${L}/threads/t${i}/deliveries.json`, ledger([{ path: `/h/Downloads/f${i}.json`, at: T - MIN }]))
    h.files.set(`/h/Downloads/f${i}.json`, 'x')
  }
  await buildIndex(h.host)
  const m = counting(h.host)
  const b = await buildTable(m.host)
  expect(b.rows).toHaveLength(MAX_ROWS)
  expect(m.ops.stat).toBeLessThanOrEqual(MAX_STATS + 1) // (+1: the desk's report file)
  expect(b.text.split('\n')).toHaveLength(2 + MAX_ROWS + 1)
  expect(b.text).toContain('(+6 more: lean_thread list)')
  expect(b.text).toContain('| t14 a b c |')
})

test('the rows and minutes are settings: threads.recentTable and threads.recentTableMinutes', async () => {
  const h = await canned()
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { recentTable: 0 } }))
  expect((await buildTable(h.host)).text).not.toContain('t7')
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { recentTable: 5, recentTableMinutes: 5 } }))
  expect((await buildTable(h.host)).text).not.toContain('t7')
  h.files.set(`${L}/config.json`, JSON.stringify({ threads: { recentTableMinutes: 240 } }))
  expect((await buildTable(h.host)).text).toContain('t8')
})

// ---- through the hooks of a live desk: the prompt carries the block once; the deliver reply carries it when the news arises in the turn ----
test('through the hooks: the desk\'s prompt carries the table when there is news, not again, and again when the user asks for the list', { timeoutMs: 20_000 }, async ($, on) => {
  const h = await canned(on)
  const seen: any[] = []
  on('session.id', () => ({ value: 'S2' }) as any)
  on('prompt.submit', (_: any, e: any) => { seen.push(e); return e })
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  resetViewCache()
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  const ctx = () => (seen.at(-1)?.context ?? []).join('\n')
  await $.prompt.submit({ text: 'what is going on?', origin: { kind: 'composer' } } as any)
  expect(ctx()).toContain('[lean-agent] table:')
  expect(ctx()).toContain('~/Downloads/dash.json verified: exists, 14 KB')
  await $.prompt.submit({ text: 'and now?', origin: { kind: 'composer' } } as any)
  expect(ctx()).not.toContain('[lean-agent] table:')
  await $.prompt.submit({ text: 'list', origin: { kind: 'composer' } } as any)
  expect(ctx()).toContain('| t5 job t5 | working |')
})

test('(iii) a desk with 2,000 thread folders builds the block from the live index: a bounded count of fs calls, no listing, at most 8 stat calls', { timeoutMs: 60_000 }, async () => {
  resetLocks()
  const w = await bigWorld(fakeHost, 2000)
  // the newest closed threads finished a deliver a while ago
  for (let i = 2000; i > 1990; i--) {
    w.h.files.set(`${BIGL}/threads/t${i}/thread.json`, JSON.stringify({ id: `t${i}`, title: `thread ${i}`, project: 'acme', state: 'closed', sid: '', created: NOW - 9e8, lastWake: NOW - 9e7, delivered: 0, closedAt: NOW - 10 * MIN }))
    w.h.files.set(`${BIGL}/threads/t${i}/deliveries.json`, ledger([{ path: `/h/Downloads/out${i}.json`, at: NOW - 12 * MIN }]))
    w.h.files.set(`/h/Downloads/out${i}.json`, 'x')
  }
  await buildIndex(w.h.host)
  const m = counting(w.h.host)
  const b = await buildTable(m.host)
  expect(b.rows.length).toBeGreaterThan(0)
  expect(b.rows.length).toBeLessThanOrEqual(MAX_ROWS)
  expect(m.ops.list).toBe(0)
  expect(m.ops.scans).toBe(0)
  expect(m.ops.stat).toBeLessThanOrEqual(MAX_STATS + 1)
  const total = m.ops.read + m.ops.stat + m.ops.exists + m.ops.list + m.ops.write
  expect(total).toBeLessThanOrEqual(100) // 16 live + 10 closed: thread.json and ledger each, the config, the report file, the stats (measured about 60)
  // and it does not depend on the number of folders
  const small = await bigWorld(fakeHost, 200)
  const ms = counting(small.h.host)
  await buildTable(ms.host)
  expect(ms.ops.read + ms.ops.stat + ms.ops.exists).toBeLessThanOrEqual(total)
})
