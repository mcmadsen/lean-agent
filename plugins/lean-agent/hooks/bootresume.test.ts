import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { leanThread, listAgents, resetLocks } from './threads'
import { bootTick, readMark } from './bootresume'
import { BOOT_PROMPT, decideThread, planAll } from '../scripts/bootresume-core.mjs'
import { run as scriptRun } from '../scripts/resume-failed-core.mjs'
import { resetViewCache } from './view'

const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = '/p'
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)
const BOOT = NOW - 10 * 60_000 // booted 10 min ago
const ROW = { sessionId: SID, id: '11111111', name: 't1 · a', cwd: '/h/.lean-agent/threads/t1', state: 'failed', pid: 0, startedAt: 1 }

function setup() {
  resetLocks()
  resetViewCache()
  const h = fakeHost(null)
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}')
  const s = { rows: [] as any[], out: 'backgrounded 11111111\n' }
  h.claude.handler = (a: string[]) => {
    if (a[0] === '--bg' && !a.includes('--resume')) return { exitCode: 0, stdout: `started ${SID}\n` }
    if (a[0] === 'agents') return { exitCode: 0, stdout: JSON.stringify(s.rows) }
    if (a[0] === 'stop') s.rows = s.rows.map(r => ({ ...r, pid: 0 }))
    if (a[0] === '--bg') return { exitCode: 0, stdout: s.out }
    return { exitCode: 0, stdout: '' }
  }
  const call = (i: any) => leanThread(h.host, ROOT, i)
  const tick = (uptimeMs = NOW - BOOT) =>
    bootTick(h.host, { agents: async () => (await listAgents(h.host)) as any, uptime: async () => uptimeMs / 1000, resume: id => leanThread(h.host, ROOT, { action: 'boot-resume', tN: id }) })
  const file = (f: string, v: unknown) => h.files.set(`/h/.lean-agent/threads/t1/${f}`, JSON.stringify(v))
  return { h, s, call, tick, file }
}
async function failed(x: ReturnType<typeof setup>, row: any = {}) {
  await x.call({ action: 'new', title: 'fix-x', text: 'brief' })
  x.h.clock.t = NOW
  x.file('activity.json', { at: BOOT - 60_000, kind: 'tool' }) // last sign of life before the boot
  x.s.rows = [{ ...ROW, ...row }]
}
const resumes = (x: ReturnType<typeof setup>) => x.h.claudeCalls().filter(a => a[0] === '--bg' && a.includes('--resume'))

test('failed, no pid, last sign of life before the boot: resumed once with the standard message', async () => {
  const x = setup()
  await failed(x)
  const n = await x.tick()
  expect(resumes(x)).toEqual([['--bg', '--resume', SID, '--', BOOT_PROMPT]])
  expect(n[0]!.text).toBe('resumed t1 (fix-x) after a machine restart')
  expect(x.h.calls.find(c => c.argv.includes('--resume'))!.cwd).toBe('/h/.lean-agent/threads/t1')
  expect((await readMark(x.h.host, 't1')).tries).toHaveLength(1)
  expect((await x.call({ action: 'list' })).text).toContain('resumed after a machine restart')
})

test('a failed thread with a final report, a question, or its own error after the boot is not', async () => {
  for (const mode of ['done', 'ask', 'later']) {
    const x = setup()
    await failed(x)
    const f = '/h/.lean-agent/desk/inbox.jsonl'
    if (mode === 'done') x.h.files.set(f, JSON.stringify({ ts: NOW - 3_600_000, from: 't1', kind: 'report', state: 'done', text: 'done' }) + '\n')
    if (mode === 'ask') x.h.files.set(f, JSON.stringify({ ts: NOW - 3_600_000, from: 't1', kind: 'ask', text: 'q?' }) + '\n')
    if (mode === 'later') x.file('activity.json', { at: BOOT + 60_000, kind: 'tool' })
    await x.tick()
    expect(resumes(x)).toHaveLength(0)
  }
})

test('a session a shutdown left `stopped` (nobody marked it before the boot) is resumed like a', async () => {
  const x = setup()
  await failed(x, { state: 'stopped' })
  await x.tick()
  expect(resumes(x)).toHaveLength(1)
  expect((await readMark(x.h.host, 't1')).stopped).toBeUndefined()
})

test('a working thread is never resumed, nor one the user stopped', async () => {
  const x = setup()
  await failed(x, { state: 'working', pid: 42 })
  await x.tick()
  expect(resumes(x)).toHaveLength(0)
  x.s.rows = [{ ...ROW, state: 'stopped' }] // the user stopped it before any restart the tick knows of (boot time unknown here): the tick marks it
  await x.tick(-1000)
  x.s.rows = [{ ...ROW, state: 'failed' }]
  await x.tick()
  expect(resumes(x)).toHaveLength(0)
  expect((await readMark(x.h.host, 't1')).stopped?.sid).toBe(SID)
})

test('the cap per hour / day stops a crash loop; the off switch stops all', async () => {
  const x = setup()
  x.h.files.set('/h/.lean-agent/config.json', JSON.stringify({ threads: { bootResumePerDay: 3 } })) // the defaults are 6 / hour and 24 / day
  await failed(x)
  await x.tick()
  expect(resumes(x)).toHaveLength(1)
  x.s.rows = [{ ...ROW }]
  x.h.clock.t += 61 * 60_000
  x.file('activity.json', { at: NOW, kind: 'tool' })
  await x.tick(5 * 60_000) // a second restart
  expect(resumes(x)).toHaveLength(2)
  x.s.rows = [{ ...ROW }]
  x.h.clock.t += 61 * 60_000
  await x.tick(5 * 60_000) // a second restart
  expect(resumes(x)).toHaveLength(3)
  x.s.rows = [{ ...ROW }]
  x.h.clock.t += 61 * 60_000
  await x.tick(5 * 60_000) // a second restart
  expect(resumes(x)).toHaveLength(3) // 3 per day reached
  const y = setup()
  await failed(y)
  y.h.files.set('/h/.lean-agent/config.json', JSON.stringify({ threads: { bootResume: false } }))
  await y.tick()
  expect(resumes(y)).toHaveLength(0)
})

test('over the running-thread cap the resume is queued and said; a lingering process is stopped', () => {
  const f = (id: string) => ({ id, facts: { state: 'open', sid: 's', row: { state: 'failed', pid: 0, waitingFor: '' }, bootAt: 100000, lastEventAt: 10, now: 110000, tries: [], perHour: 2, perDay: 3 } })
  const p = planAll([f('t1'), f('t2')], 3, 4)
  expect(p.map(r => r.act)).toEqual(['resume', 'queue'])
  expect(decideThread({ ...f('t1').facts, enabled: true, finished: false, row: { state: 'working', pid: 3, waitingFor: '' } } as any).act).toBe('skip')
})

test('a failed row whose process lingers is stopped, then resumed', async () => {
  const x = setup()
  await failed(x, { pid: 42 })
  x.file('.claude/settings.json', { env: {} })
  await x.tick()
  expect(JSON.parse(x.h.files.get('/h/.lean-agent/threads/t1/.claude/settings.json')!)).toEqual({ env: {}, remoteControlAtStartup: false }) // 1.0.68
  expect(x.h.claudeCalls().some(a => a[0] === 'stop')).toBe(true)
  expect(resumes(x)).toHaveLength(1)
})

test('no "backgrounded" line: not confirmed, still counted as a try', async () => {
  const x = setup()
  await failed(x)
  x.s.out = 'nothing\n'
  const n = await x.tick()
  expect(n[0]!.text).toContain('did not start')
  expect((await readMark(x.h.host, 't1')).tries).toHaveLength(1)
})

test('the standalone script decides the same: a dry run resumes nothing and says why, a live run', () => {
  const files: Record<string, unknown> = {
    '/h/.lean-agent/threads/t1/thread.json': { state: 'open', sid: SID, title: 'fix-x', lastWake: BOOT - 60_000 },
    '/h/.lean-agent/threads/t1/activity.json': { at: BOOT - 60_000 },
    '/h/.lean-agent/threads/t2/thread.json': { state: 'open', sid: 'b'.repeat(32), title: 'feat-y', lastWake: BOOT - 60_000 },
    '/h/.lean-agent/threads/t2/activity.json': { at: BOOT - 60_000 },
    '/h/.lean-agent/threads/t2/bootresume.json': { stopped: { sid: 'b'.repeat(32), at: BOOT - 1000 } },
  }
  const calls: string[][] = []
  const io: any = {
    home: '/h', now: NOW, uptime: () => String((NOW - BOOT) / 1000),
    agents: () => [{ sid: SID, id: '1', state: 'failed', pid: 0, waitingFor: '' }, { sid: 'b'.repeat(32), id: '2', state: 'failed', pid: 0, waitingFor: '' }],
    json: (p: string, d: unknown) => files[p] ?? d, jsonl: () => [], list: () => ['t1', 't2'],
    exec: (a: string[]) => { calls.push(a); return 'backgrounded 1\n' }, append: () => undefined,
  }
  const dry = scriptRun(io, true)
  expect(dry.text).toContain('WOULD RESUME t1')
  expect(dry.text).toContain('SKIP t2: the user stopped it')
  expect(calls).toHaveLength(0)
  scriptRun(io, false)
  expect(calls).toEqual([['--bg', '--resume', SID, '--', BOOT_PROMPT]])
})

test('a failed row whose process lingers but still shows busy is not stopped or resumed, and', async () => {
  const x = setup()
  await failed(x, { pid: 42, status: 'busy' })
  await x.tick()
  expect(resumes(x)).toHaveLength(0)
  expect(x.h.claudeCalls().some(a => a[0] === 'stop')).toBe(false)
  expect((await readMark(x.h.host, 't1')).tries).toHaveLength(0)
  expect(decideThread({ state: 'open', sid: 's', noStop: true, row: { state: 'failed', pid: 4, waitingFor: '' }, bootAt: 100000, lastEventAt: 10, now: 110000, tries: [], perHour: 2, perDay: 3 } as any).act).toBe('skip')
})

test('1.0.64: a copy the boot resume started is followed (next generation) only once the resume is confirmed', async () => {
  const COPY = 'cafe1234-2222-3333-4444-555555555555'
  for (const [out, sid] of [['started a copy as cafe1234\nbackgrounded cafe1234\n', COPY], ['started a copy as cafe1234\n', SID]] as const) {
    const x = setup()
    await failed(x)
    x.s.rows.push({ ...ROW, sessionId: COPY, id: 'cafe1234', state: 'idle', pid: 7 })
    x.s.out = out
    await x.tick()
    const t = JSON.parse(x.h.files.get('/h/.lean-agent/threads/t1/thread.json')!)
    expect([t.sid, t.gen ?? 1]).toEqual([sid, sid === COPY ? 2 : 1])
  }
})
