// 1.0.68: threads never register as Remote Control sessions unless config says on
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { leanThread, resetLocks } from './threads'
import { threadSpawnArgv } from './leantools'
import { removeStaleSessions, threadSessionRows } from './threadsessions'
import { REMOTE_MAX, keepRemotes, remoteList, remoteNote, remotesOf } from './remotesessions'
import { WORK } from './jobwork'
import { SIDEBAR, SIDEBARS } from './threadstate'
import { recordOldDesk, reminder, readOldDesk } from './olddesk'
import { run as scriptRun } from '../scripts/resume-failed-core.mjs'

const A = 'aaaaaaaa-2222-3333-4444-555555555555'
const B = 'bbbbbbbb-2222-3333-4444-555555555555'
const T1 = '/h/.lean-agent/threads/t1'
const KEY = 'remoteControlAtStartup'
const row = (sid: string, o = {}) => ({ sessionId: sid, id: sid.slice(0, 8), name: 't1 · a', cwd: T1, state: 'done', pid: 0, startedAt: 1, kind: 'background', ...o })

// remote: what the transcripts hold, local session id -> [remote id, title]
function setup(config: unknown = {}, remote: Record<string, [string, string][]> = {}) {
  resetLocks()
  const h = fakeHost(null)
  const s = { rows: [] as any[], next: A, out: 'backgrounded\n', asked: [] as string[][] }
  h.files.set('/h/.lean-agent/config.json', JSON.stringify(config))
  h.files.set('/p/templates/thread.md', 'guide')
  h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  h.claude.handler = (a: string[]) => {
    if (a[0] === 'agents') return { exitCode: 0, stdout: JSON.stringify(s.rows) }
    if (a[0] === '--bg') return { exitCode: 0, stdout: a.includes('--resume') ? s.out : `started ${s.next}\n` }
    if (a[0] === 'rm') s.rows = s.rows.filter(r => r.id !== a[1])
    return { exitCode: 0, stdout: '' }
  }
  h.exec.handler = (argv: string[]) => {
    if (argv[3] !== 'lean-agent-remotes') return argv[0] === 'sh' ? { exitCode: 0, stdout: '' } : { exitCode: 127, stdout: '' }
    s.asked.push(argv.slice(5))
    return { exitCode: 0, stdout: argv.slice(5).flatMap(x => (remote[x] ?? []).flatMap(([id, t]) => [`B ${x} ${id}`, ...(t ? [`T ${x} ${JSON.stringify({ type: 'custom-title', customTitle: t })}`] : [])])).join('\n') + '\n' }
  }
  const call = (i: any) => leanThread(h.host, '/p', i)
  const thread = () => JSON.parse(h.files.get(`${T1}/thread.json`)!)
  const file = () => JSON.parse(h.files.get(`${T1}/.claude/settings.json`)!)
  const starts = () => h.claudeCalls().filter((a: string[]) => a[0] === '--bg' && !a.includes('--resume'))
  const passed = (a: string[]) => { const i = a.indexOf('--settings'); return i < 0 ? null : JSON.parse(a[i + 1]!) }
  return { h, s, call, thread, file, starts, passed }
}
const begin = (x: ReturnType<typeof setup>) => x.call({ action: 'new', title: 'a', text: 'fix the typo in a.md' })

test('one merged --settings: the key stays when the connectors are refused, and goes with remote on', () => {
  expect(JSON.parse(threadSpawnArgv()[1]!)).toMatchObject({ [KEY]: false, env: { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } })
  expect(threadSpawnArgv(null)).toEqual(['--settings', JSON.stringify({ [KEY]: false })])
  expect(JSON.parse(threadSpawnArgv(true, true)[1]!)).toEqual({ env: { ENABLE_CLAUDEAI_MCP_SERVERS: 'true' } })
  expect(threadSpawnArgv(null, true)).toEqual([])
})

test('first start and restart carry the key once, in the argv and the settings file; on carries it nowhere', async () => {
  for (const [config, want] of [[{}, false], [{ threads: { remoteControl: 'on' } }, undefined]] as const) {
    const x = setup(config)
    expect((await begin(x)).ok).toBe(true)
    x.s.rows = [row(A)]
    x.s.next = B
    expect((await x.call({ action: 'restart', tN: 't1' })).ok).toBe(true)
    expect(x.starts()).toHaveLength(2)
    for (const a of x.starts()) expect([x.passed(a)[KEY], a.filter(v => v === '--settings').length, a.includes('--remote-control')]).toEqual([want, 1, want === undefined])
    expect(x.file()[KEY]).toBe(want)
  }
})

test('the user refuses connectors: the start still turns Remote Control off', async () => {
  const x = setup()
  x.h.files.set('/h/.claude/settings.json', JSON.stringify({ disableClaudeAiConnectors: true, [KEY]: true }))
  await begin(x)
  expect(x.passed(x.starts()[0]!)).toEqual({ [KEY]: false })
  expect(JSON.parse(x.h.files.get('/h/.claude/settings.json')!)[KEY]).toBe(true) // the user's own file is not touched
})

test('a wake carries no flag: an older thread gets the key in its settings file first, on takes it out', async () => {
  for (const on of [false, true]) {
    const x = setup(on ? { threads: { remoteControl: 'on' } } : {})
    await begin(x)
    x.s.rows = [row(A)]
    const { [KEY]: _was, ...before } = x.file()
    x.h.files.set(`${T1}/.claude/settings.json`, JSON.stringify(on ? { ...before, [KEY]: false } : before))
    const run = x.h.host.process.run
    x.h.host.process.run = async (a: string[], o: any) => (a[0] === 'stat' && a[2] === '%a' ? { exitCode: 0, stdout: '600\n', stderr: '' } : run(a, o)) // a user-only file
    x.h.writes.length = 0
    x.h.clock.t += 60_000
    expect((await x.call({ action: 'send', tN: 't1', text: 'go on' })).ok).toBe(true)
    const r = x.h.claudeCalls().filter((a: string[]) => a.includes('--resume'))
    expect(r.map((a: string[]) => a.slice(0, 4))).toEqual([['--bg', '--resume', A, '--']])
    expect(x.file()).toEqual(on ? before : { ...before, [KEY]: false })
    expect(x.h.writes).not.toContain(`${T1}/.claude/settings.json`) // a temporary file, then mv
    expect(x.h.calls.some(c => c.argv.join(' ') === `chmod 600 ${T1}/.claude/settings.json`)).toBe(true)
  }
})

test('the resume script writes the key too, no flag', () => {
  const wrote: [string, any][] = []
  const calls: string[][] = []
  const now = Date.UTC(2026, 11, 14, 12)
  const files: Record<string, unknown> = { [`${T1}/thread.json`]: { id: 't1', state: 'open', sid: A, lastWake: now - 60 * 60_000 }, [`${T1}/activity.json`]: { at: now - 60 * 60_000 }, [`${T1}/.claude/settings.json`]: { env: { X: '1' } } }
  const io: any = { home: '/h', now, uptime: () => '600', agents: () => [{ sid: A, id: 'a', state: 'failed', pid: 0, waitingFor: '' }], json: (p: string, d: unknown) => files[p] ?? d, jsonl: () => [], list: () => ['t1'], exec: (a: string[]) => { calls.push(a); return 'backgrounded 1\n' }, append: () => undefined, write: (p: string, t: string) => wrote.push([p, JSON.parse(t)]) }
  scriptRun(io, false)
  expect(calls.map(a => a.slice(0, 4))).toEqual([['--bg', '--resume', A, '--']])
  expect(wrote).toEqual([[`${T1}/.claude/settings.json`, { env: { X: '1' }, [KEY]: false }]])
  files['/h/.lean-agent/config.json'] = { threads: { remoteControl: 'on' } }
  scriptRun(io, false)
  expect(wrote).toHaveLength(1)
  files[`${T1}/.claude/settings.json`] = { env: { X: '1' }, [KEY]: false }
  scriptRun(io, false)
  expect(wrote[1]).toEqual([`${T1}/.claude/settings.json`, { env: { X: '1' } }])
  expect(calls).toHaveLength(3)
})

test('remotesOf: ids and titles, one per remote session, a bad id is never asked, a failed read throws', async () => {
  const x = setup({}, { [A]: [['cse_example1', 't12 · x']], [B]: [['session_example1', ''], ['cse_example2', '']] })
  expect(await remotesOf(x.h.host, '/h', [A, B, '-rf', '$(x)', A], 'fallback')).toEqual([{ sid: A, id: 'cse_example1', title: 't12 · x' }, { sid: B, id: 'cse_example2', title: 'fallback' }])
  expect(x.s.asked).toEqual([[A, B]])
  x.h.exec.handler = () => ({ exitCode: 2, stdout: '' })
  await expect(remotesOf(x.h.host, '/h', [A])).rejects.toThrow('could not be read')
})

test('keepRemotes adds to the record, bounded, and a failed read keeps what is there', async () => {
  const many = Array.from({ length: REMOTE_MAX + 5 }, (_, i) => [`cse_example${i}`, 'x'] as [string, string])
  const x = setup({}, { [A]: many })
  const t: any = { id: 't1', title: 'a', sid: A, remotes: [{ sid: B, id: 'cse_old', title: 'o' }] }
  x.h.exec.handler = ((was: any) => (a: string[], c: any) => (t.fail ? { exitCode: 1, stdout: '' } : was(a, c)))(x.h.exec.handler)
  t.fail = true
  await keepRemotes(x.h.host, '/h', t)
  expect(t.remotes).toHaveLength(1)
  t.fail = false
  await keepRemotes(x.h.host, '/h', t)
  expect(t.remotes).toHaveLength(REMOTE_MAX)
  expect(t.remotes.at(-1).id).toBe(`cse_example${REMOTE_MAX + 4}`)
})

test('close reads the ids before claude rm, keeps them and says how many are left with their titles', async () => {
  const x = setup({}, { [A]: [['cse_example1', 't1 · a']] })
  await begin(x)
  x.s.rows = [row(A)]
  let kept = -1
  const was = x.h.claude.handler
  x.h.claude.handler = (a: string[], c: any) => { if (a[0] === 'rm') kept = x.thread().remotes?.length ?? 0; return was(a, c) }
  const r = await x.call({ action: 'close', tN: 't1' })
  expect(kept).toBe(1)
  expect(x.thread().remotes).toEqual([{ sid: A, id: 'cse_example1', title: 't1 · a' }])
  expect(r.text).toContain('Remote Control registered 1 session of this thread')
  expect(r.text).toContain('"t1 · a"')
  expect(r.text.split(SIDEBAR)).toHaveLength(2) // both, once (1.0.70)
  const y = setup()
  await begin(y)
  y.s.rows = [row(A)]
  expect((await y.call({ action: 'close', tN: 't1' })).text).toContain(SIDEBAR)
  expect(y.thread().remotes).toBeUndefined()
})

test('restart names the replaced sessions only, never the new one', async () => {
  const x = setup({}, { [A]: [['cse_example1', 't1 · a']], [B]: [['cse_example2', 't1(2) · a']] })
  await begin(x)
  x.s.rows = [row(A)]
  x.s.next = B
  const was = x.h.claude.handler
  x.h.claude.handler = (a: string[], c: any) => { if (a[0] === '--bg') x.s.rows.push(row(B, { state: 'working', name: 't1(2) · a' })); return was(a, c) }
  const r = await x.call({ action: 'restart', tN: 't1' })
  expect(r.text).toContain('Remote Control registered 1 session of this thread')
  expect(r.text).not.toContain('"t1(2) · a"')
  expect(x.thread().remotes.map((q: any) => q.id)).toEqual(['cse_example1', 'cse_example2'])
})

test('Clean old sessions keeps the ids too; the doctor counts those of closed threads', async () => {
  const x = setup({}, { [B]: [['cse_example1', 't1 · a']] })
  await begin(x)
  x.h.files.set(`${T1}/thread.json`, JSON.stringify({ ...x.thread(), sids: [B] }))
  x.s.rows = [row(A), row(B)]
  const lines = await removeStaleSessions(x.h.host)
  expect(lines).toHaveLength(2)
  expect(lines[1]).toBe(SIDEBARS)
  expect(lines[0]).toContain('Remote Control registered 1 session')
  expect(x.thread().remotes).toHaveLength(1)
  expect((await threadSessionRows(x.h.host)).some(l => l.includes('remote-sessions'))).toBe(false)
  x.h.files.set(`${T1}/thread.json`, JSON.stringify({ ...x.thread(), state: 'closed' }))
  expect((await threadSessionRows(x.h.host)).find(l => l.includes('remote-sessions'))).toContain('note 1 remote session(s) of 1 closed thread(s)')
  // the listing acknowledges it; a thread closed after it is counted again
  const noted = async () => (await threadSessionRows(x.h.host)).some(l => l.includes('remote-sessions'))
  x.h.clock.t += 1000
  await WORK.remotes!(x.h.host, { progress: async () => undefined, partial: async () => undefined }, {})
  expect(await noted()).toBe(false)
  x.h.files.set(`${T1}/thread.json`, JSON.stringify({ ...x.thread(), closedAt: x.h.clock.t + 1 }))
  expect(await noted()).toBe(true)
})

test('the app line promises no archive and names what lean-agent cannot do', () => {
  for (const s of [SIDEBAR, SIDEBARS]) {
    expect(s).toContain('lean-agent cannot remove')
    expect(s).toContain('untick Terminal sessions')
    expect(s).not.toMatch(/archive|delete/i)
  }
})

test('remoteNote groups equal titles', () => {
  const r = (id: string, title: string) => ({ sid: A, id, title })
  expect(remoteNote([])).toBe('')
  expect(remoteNote([r('cse_a', 'x'), r('cse_b', 'x'), r('cse_c', 'y')])).toContain('3 sessions of this thread ("x" (2), "y"), which claude rm does not end: if claude.ai/code still lists them')
})

test('the listing: closed threads only, from record and transcripts; the desk and open threads are left', async () => {
  const D = 'dddddddd-2222-3333-4444-555555555555'
  const x = setup({}, { [A]: [['cse_example1', 't12 · x'], ['cse_shared', '']], [B]: [['cse_shared', '']], [D]: [['cse_desk', '']] })
  const put = (id: string, o: any) => x.h.files.set(`/h/.lean-agent/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', ...o }))
  put('t12', { state: 'closed', sid: A, sids: [D], remotes: [{ sid: 'gone', id: 'cse_kept', title: 't12(0)' }] })
  put('t13', { state: 'open', sid: B })
  put('t14', { state: 'parked', sid: 'e', remotes: [{ sid: 'e', id: 'cse_parked', title: 'p' }] })
  const before = JSON.stringify([...x.h.files])
  const r = await remoteList(x.h.host, D)
  expect(r.remotes.map(q => q.id)).toEqual(['cse_kept', 'cse_example1'])
  expect(r.headline).toBe('2 remote session(s) of 1 closed thread(s)')
  expect(r.text).toContain('t12 "t12 · x": cse_example1')
  expect(JSON.stringify([...x.h.files])).toBe(before)
  expect(x.h.claudeCalls()).toEqual([])
  x.h.exec.handler = () => ({ exitCode: 1, stdout: '' }) // an open session could be listed: no list
  await expect(remoteList(x.h.host, D)).rejects.toThrow()
})

test('the old desk reminder names Remote Control when the desk was registered', async () => {
  for (const remote of [{ [A]: [['cse_example1', 'desk']] }, {}] as Record<string, [string, string][]>[]) {
    const x = setup({}, remote)
    const was = x.h.exec.handler!
    x.h.exec.handler = (a, c) => { if (a[3] === 'lean-agent-remotes') expect(x.h.files.has('/h/.lean-agent/desk/old-desk.json')).toBe(true); return was(a, c) } // the record is written first
    expect(await recordOldDesk(x.h.host, A, 'desk')).toBe(true)
    expect(reminder((await readOldDesk(x.h.host))!, true).includes('Remote Control')).toBe(A in remote)
  }
})
