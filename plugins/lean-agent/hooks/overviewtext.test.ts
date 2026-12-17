// 1.0.48 overview-command: the pane as plain tables, built by the mod from the pane's own view model (a pure function), never by a model turn.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { DEFAULT_CAP } from './cap'
import { PANE_CARDS, SECTION_IDS, THREAD_COLS, overviewText } from './overviewtext'
import type { ClosedRow, ThreadRow, View } from './view'
import { resetLocks, leanThread } from './threads'
import { resetViewCache } from './view'

const NOW = 1_800_000_000_000
const MIN = 60_000

const empty = (): View => ({ window: '', schedules: [], scripts: { candidates: 0, adopted: 0, needsUpdate: 0, waiting: [] }, projects: [], goals: [], answers: [], inbox: [], archived: 0, needs: [], openQuestions: [], unread: 0, total: 0, threads: [], closed: [], budget: 'n/a', spend: null, desk: { context: 0, limit: 0, model: '', effort: '', note: '' }, errors: [], dismissed: [], notices: [], dismissedNotices: [], modelRequests: [] })
const row = (id: string, over: Partial<ThreadRow> = {}): ThreadRow => ({ id, title: `job ${id}`, state: 'open', run: 'running', last: '', resumable: false, working: true, done: false, asking: false, blocked: false, needsYou: false, lastReport: `report of ${id}`, review: 'none', cost: 0, ready: false, recTs: 0, unread: 0, ...over })
const closedRow = (id: string, over: Partial<ClosedRow> = {}): ClosedRow => ({ id, title: `old ${id}`, last: 'delivered', activity: NOW - 30 * MIN, cost: 0, ...over })

// the canned desk: t7 working, t8 asking the user (needs you, 2 queued), t9 done with a green review and ready to push; two approvals; one closed thread; a budget
const canned = (): View => {
  const v = empty()
  v.threads = [row('t7', { unread: 1, cost: 48_000, branch: 'fix-a' }), row('t8', { asking: true, working: false, unread: 2 }), row('t9', { done: true, working: false, run: 'idle', review: 'green', sha: 'abc1234', branch: 'fix-b', ready: true })]
  v.closed = [closedRow('t3', { cost: 12_000 })]
  v.needs = [{ key: 'ask:1', kind: 'question', thread: 't8', text: 't8 asks: which file?', notify: true }, { key: 'push:t9', kind: 'push', thread: 't9', text: 't9 is ready to push', notify: true }]
  v.spend = { windowTokens: 1_200_000, windowPct: 61, weekPct: 40, byThread: { t7: 48_000 } }
  v.window = '5h window: 61% used, resets 14:00'
  v.desk = { context: 90_000, limit: 200_000, model: 'sonnet', effort: 'medium', note: '' }
  v.unread = 3
  v.standing = { grants: [{ id: 'g1', thread: 't7', scope: 'Azure DevOps PR 4321', statuses: ['fixed'], exp: NOW + 3_600_000 }], sent: [], rules: 0 }
  v.writes = { grants: [], sent: [{ ts: NOW - MIN, thread: 't9', text: 'replied on PR 12 under your instruction' }] }
  v.approvals = { n: 2, byThread: { t7: 1, t9: 1 } }
  v.errors = ['agents: the sessions listing is older than a minute']
  return v
}

test('a canned view (3 live threads, one needing the user, 2 approvals, one closed, a budget) renders every section as a table', () => {
  const text = overviewText({ view: canned(), now: NOW, version: '1.0.48', recent: '| thread | state | delivered | next |\n| --- | --- | --- | --- |\n| t9 job | done | ~/Downloads/a.md | close t9 |', sort: { key: 'thread' } })
  const heads = text.split('\n').filter(l => l.startsWith('### '))
  expect(heads.length).toBe(SECTION_IDS.length)
  expect(heads).toEqual(['### Usage', '### Health', '### Standing approvals (2 active)', '### Sessions (3 · 2 need you · 3 unread)', '### Closed (1)', '### Recent threads and deliveries'])
  expect(text.split('\n')[0]).toBe('lean-agent overview 1.0.48 · the pane as tables')
  expect(text).not.toContain('nothing')
  // the sessions table: id, title, state, running, queued, needs you, branch / review, usage, PR, last
  expect(text).toContain('| id | title | state | running | queued | needs you | branch / review | usage | PR | last |')
  expect(text).toContain('| t8 | job t8 | asking | running | 2 | question | - | - | - | report of t8 |')
  expect(text).toContain('| t7 | job t7 | working | running | 1 | - | fix-a | 48k | - | report of t7 |')
  expect(text).toContain('abc1234 green · ready to push')
  expect(text.indexOf('| t9 | job t9 |')).toBeLessThan(text.indexOf('| t7 | job t7 |')) // the pane's default order: the highest thread number first
  expect(text).toContain('| desk model | sonnet/med |')
  expect(text).toContain('| desk context | 90k of 200k (45%) |')
  expect(text).toContain('| usage | window 1.2M tokens (61%) · 7d 40% |')
  expect(text).toContain('| version | 1.0.48 |')
  expect(text).toContain('| error | agents: the sessions listing is older than a minute |')
  expect(text).toContain('standing approval for status changes on PR 4321 until')
  expect(text).toContain('| t9 | replied on PR 12 under your instruction |')
  expect(text).toContain('| t3 | old t3 | 30 min ago | 12k | delivered |')
  expect(text).toContain('| t9 job | done | ~/Downloads/a.md | close t9 |')
})

test('a thread with a PR and a failed check: its row carries the whole PR link and the check\'s first line (the pane card\'s data); a thread without a PR has an empty cell', () => {
  const v = empty()
  const url = 'https://dev.azure.com/acme/shop%20floor/_git/app/pullrequest/4321'
  v.threads = [
    row('t1', { pr: { url, label: 'PR 4321', check: { at: NOW - MIN, ok: true, news: 'pipeline failed', lines: ['first check: pipeline failed: unit tests', 'PR 4321: open', 'pipeline: failed (1 job)'] } } }),
    row('t2'),
  ]
  const text = overviewText({ view: v, now: NOW })
  expect(text).toContain('| PR |')
  const l1 = text.split('\n').find(l => l.startsWith('| t1'))!
  expect(l1).toContain(`${url} · first check: pipeline failed: unit tests`)
  expect(text.split('\n').find(l => l.startsWith('| t2'))!).not.toContain('http')
})

test('an empty view renders "nothing" in every section and nothing else but the headings', () => {
  const text = overviewText({ view: empty(), now: NOW, doctor: { problems: [], notes: [], info: [] } })
  const lines = text.split('\n').filter(Boolean)
  expect(lines.filter(l => l === 'nothing').length).toBe(SECTION_IDS.length)
  expect(lines.filter(l => l.startsWith('### ')).length).toBe(SECTION_IDS.length)
  expect(lines.length).toBe(1 + SECTION_IDS.length * 2) // the header, then a heading and "nothing" per section
  expect(text).not.toContain('|')
})

test('the Health rows beside the cards: an unread message of a sender without a card, the desk over its context, stale rule areas, and "no check yet" is said, not shown as all clear', () => {
  const v = canned()
  v.desk = { context: 190_000, limit: 200_000, model: 'sonnet', effort: '', note: '' }
  v.projects = [{ stale: 2 } as any]
  v.inbox = [{ from: 'desk', title: '', unread: [{ n: 1, unread: true, rec: {} as any }], read: [], newest: 1 }]
  const text = overviewText({ view: v, now: NOW })
  expect(text).toContain('| fix | desk: 1 unread message(s)')
  expect(text).toContain('| fix | desk context 190k of 200k: press Restart desk')
  expect(text).toContain('stale rule areas')
  expect(text).toContain('no setup check has run yet')
  expect(overviewText({ view: v, now: NOW, doctor: { problems: [], notes: [], info: [] } })).not.toContain('no setup check has run yet')
})

test('a pipe or a newline in a cell never breaks the table, and the text stays under the tool result cap (40 live + 40 closed threads, long reports)', () => {
  const v = canned()
  const long = 'x | y\n'.repeat(400)
  v.threads = Array.from({ length: 40 }, (_, i) => row(`t${100 + i}`, { lastReport: long, title: long, branch: 'a-long-branch-name/'.repeat(10), unread: 3 }))
  v.closed = Array.from({ length: 40 }, (_, i) => closedRow(`t${i + 1}`, { last: long, title: long }))
  const text = overviewText({ view: v, now: NOW, version: '1.0.48', recent: '' })
  expect(text.length).toBeLessThan(DEFAULT_CAP)
  const cols = THREAD_COLS.length + 1 // a session row; a closed row has 5 cells
  for (const l of text.split('\n').filter(l => l.startsWith('| t1'))) expect([cols + 1, 7]).toContain(l.replace(/\\\|/g, '').split('|').length) // (pieces: cells + 2)
  expect(text).not.toMatch(/x \| y/) // an unescaped pipe
})

// (a spec module may import only its own files, so it cannot read pane.tsx: this pins PANE_CARDS to the four cards of the pane body as of 1.0.47; whoever adds a card to the
// pane body must add it to PANE_CARDS and to this list, which is the reminder to give it a section)
test('every card the pane draws has a section in the text (a pane card without an entry in PANE_CARDS fails here)', () => {
  expect(Object.keys(PANE_CARDS)).toEqual(['headerCard', 'noticeCard', 'healthCard', 'sessionsCard']) // the pane's body, in its order
  const covered = Object.values(PANE_CARDS).flatMap(s => (s === 'transient' ? [] : s))
  expect(SECTION_IDS.filter(s => s !== 'recent' && !covered.includes(s))).toEqual([])
  expect(covered.filter(s => !SECTION_IDS.includes(s))).toEqual([])
})

test('lean_thread overview answers from the files: the sections of the pane, no model, and the list answer is unchanged', { timeoutMs: 20_000 }, async () => {
  resetLocks()
  resetViewCache()
  const h = fakeHost(null)
  h.clock.t = NOW
  h.claude.handler = (a: string[]) => (a[0] === 'agents' ? { exitCode: 0, stdout: '[]' } : { exitCode: 0, stdout: '2.1.333' })
  h.files.set('/h/.lean-agent/threads/t5/thread.json', JSON.stringify({ id: 't5', title: 'job five', project: 'app', state: 'open', sid: 's5', created: NOW - 9e8, lastWake: NOW - 5 * MIN }))
  const r = await leanThread(h.host, '/p', { action: 'overview' })
  expect(r.ok).toBe(true)
  expect(r.text.split('\n').filter(l => l.startsWith('### ')).length).toBe(SECTION_IDS.length)
  expect(r.text).toContain('| t5 | job five |')
  const list = await leanThread(h.host, '/p', { action: 'list' })
  expect(list.text).not.toContain('###')
})
