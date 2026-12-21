// 1.0.64 (field 1.0.62): a wake whose session still ran made a COPY (live, 2.1.353: in the resume's folder, named from the prompt). Synthetic ids only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { leanThread, resetLocks } from './threads'

const SID = '11111111-2222-3333-4444-555555555555'
const COPY = 'cafe1234-2222-3333-4444-555555555555'
const T = '/h/.lean-agent/threads/t1'
const row = (sid: string, o: any = {}) => ({ sessionId: sid, name: 't1 · a', cwd: T, status: 'done', startedAt: 1, ...o })

// a scripted CLI: `--resume` prints the copy line; from then on the listing holds the copy and the original as `later` says
function setup(later: any) {
  resetLocks()
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/config.json', '{}')
  h.files.set('/p/templates/thread.md', '# {{id}} {{title}}')
  const state = { rows: [] as any[] }
  h.claude.handler = (a: string[]) => {
    if (a[0] === '--bg' && a[1] === '--resume') {
      state.rows = [row(SID, later), row(COPY, { name: 'one reply', status: 'idle', state: 'done', pid: 7 })]
      return { exitCode: 0, stdout: `note: session 11111111 is already running in the background, so this started a copy as cafe1234\n` }
    }
    if (a[0] === '--bg') return { exitCode: 0, stdout: `started ${SID}\n` }
    if (a[0] === 'agents') return { exitCode: 0, stdout: JSON.stringify(state.rows) }
    return { exitCode: 0, stdout: '' }
  }
  const call = (i: any) => leanThread(h.host, '/p', i)
  const thread = () => JSON.parse(h.files.get(`${T}/thread.json`)!)
  return { h, state, call, thread }
}

test('a wake that made a copy: the copy is the next generation, the replaced session is stopped and removed', async () => {
  const { h, state, call, thread } = setup({ pid: 42, status: 'idle', state: 'idle' }) // (the original came alive between the check and the resume)
  await call({ action: 'new', title: 'a', text: 'brief' })
  state.rows = [row(SID)]
  h.clock.t += 60_000
  const r = await call({ action: 'send', tN: 't1', text: 'one' })
  expect([thread().sid, thread().gen, thread().sids]).toEqual([COPY, 2, [SID]])
  const after = h.claudeCalls().slice(h.claudeCalls().findIndex(a => a[1] === '--resume'))
  expect(after.filter(a => a[0] === 'stop' || a[0] === 'rm')).toEqual([['stop', '11111111'], ['rm', '11111111']]) // never the copy
  expect(r.text).toContain('the CLI started a copy: t1 now follows session cafe1234 (generation 2), which the app may list as "one reply": Claude Code cannot rename a background session')
  expect(r.text).toContain('the old session was removed from the background session list')
  expect(h.files.get(`${T}/history.jsonl`)).toContain(`"kind":"rm-old","ok":true,"sid":"${SID}"`)
})

test('a replaced session that still works is left and named; removeOld false removes nothing', async () => {
  const { h, state, call, thread } = setup({ pid: 42, status: 'busy', state: 'working' })
  await call({ action: 'new', title: 'a', text: 'brief' })
  state.rows = [row(SID)]
  h.clock.t += 60_000
  const r = await call({ action: 'send', tN: 't1', text: 'one' })
  expect(thread().gen).toBe(2)
  expect(r.text).toContain('old session t1 · a stays in the app\'s list: it still runs (working)')
  expect(thread().oldLeft).toHaveLength(1)
  const s2 = setup({})
  s2.h.files.set('/h/.lean-agent/config.json', '{"threads":{"removeOld":false}}')
  await s2.call({ action: 'new', title: 'a', text: 'brief' })
  s2.state.rows = [row(SID)]
  s2.h.clock.t += 60_000
  await s2.call({ action: 'send', tN: 't1', text: 'one' })
  expect([s2.thread().sid, s2.thread().gen]).toEqual([COPY, 2])
  expect(s2.h.claudeCalls().some(a => a[0] === 'rm')).toBe(false)
})

test('a worktree thread is resumed from its worktree (the folder its session runs in), so a copy lands there too', async () => {
  const { h, state, call, thread } = setup({})
  await call({ action: 'new', title: 'a', text: 'brief' })
  h.files.set(`${T}/thread.json`, JSON.stringify({ ...thread(), wt: '/w/t1-a', wtBranch: 't1-a' }))
  state.rows = [row(SID, { cwd: '/w/t1-a' })]
  h.clock.t += 60_000
  await call({ action: 'send', tN: 't1', text: 'one' })
  expect(h.calls.find(c => c.argv[1] === '--bg' && c.argv[2] === '--resume')!.cwd).toBe('/w/t1-a')
  // a folder thread (no wt) is resumed from its folder, as ever
  const s2 = setup({})
  await s2.call({ action: 'new', title: 'a', text: 'brief' })
  s2.state.rows = [row(SID)]
  s2.h.clock.t += 60_000
  await s2.call({ action: 'send', tN: 't1', text: 'one' })
  expect(s2.h.calls.find(c => c.argv[1] === '--bg' && c.argv[2] === '--resume')!.cwd).toBe(T)
})

test('close removes the copy (its current session) and the session the copy replaced', async () => {
  const { h, state, call, thread } = setup({})
  await call({ action: 'new', title: 'a', text: 'brief' })
  h.files.set(`${T}/thread.json`, JSON.stringify({ ...thread(), sid: COPY, gen: 2, sids: [SID] }))
  state.rows = [row(SID, { name: 't1(2) · a' }), row(COPY, { name: 't1(2) · a', pid: 9, status: 'idle', state: 'idle' })]
  const r = await call({ action: 'close', tN: 't1' })
  expect(h.claudeCalls().filter(a => a[0] === 'stop' || a[0] === 'rm')).toEqual([['stop', 'cafe1234'], ['rm', 'cafe1234'], ['rm', '11111111']])
  expect(r.text).toContain('the old session was removed from the background session list')
})
