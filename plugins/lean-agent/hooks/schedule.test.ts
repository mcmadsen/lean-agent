import { expect, test } from 'claude-code/testing'
import { fakeHost, withSha } from './fake'
import { hostOf } from './host'
import { auditFromReply, briefBlock, scriptTool } from './scripts'
import type { Who } from './scripts'
import { resetLocks } from './threads'
import { resetViewCache } from './view'
import { hashText } from './recipe'
import { checkAction, requestSchedule, setScheduleApplier } from './deskactions'
import { readState, resetSchedule, setScheduleRequester, scheduleApply, scheduleDoctorRows, scheduleRows, scheduleTick, scheduleTool } from './schedule'
import type { Deps } from './schedule'
import { DEFAULT_PATH, DEFAULT_TIMEOUT_MIN, notFoundText, dueSlot, latestSlot, minimalEnv, nextRun, parseSpec, reportPath, runCommand, whenText, zonedTime } from '../scripts/schedule-core.mjs'

// Schedules (docs/schedule.md): parsing, the clock across DST, a missed run runs once, the adopted hash, the minimal environment, no retry, 3 failures pause,
const D: Who = { kind: 'desk' }
const T: Who = { kind: 'thread', id: 't1' }
const SRC = '/tmp/w/audit.py'
const DIR = '/h/.lean-agent/proj/scripts/dep-audit'
const DAY = 86_400_000
const D0 = Date.UTC(2026, 5, 10, 0, 0) // a Wednesday, UTC
const at = (day: number, h: number, m = 0) => D0 + day * DAY + (h * 60 + m) * 60_000
const audit = (name: string) => `LEAN-AUDIT ${JSON.stringify({ name, verdict: 'adopt', reads: ['argv[1]'], writes: [], network: false, deletes: false, secrets: false, hardcoded: [], deterministic: true, errors_handled: true, generalises: true, changes: [], reason: 'ok' })}`

async function setup(daily = '--daily 07:30 --args "--repo demo"') {
  resetLocks()
  resetViewCache()
  resetSchedule()
  setScheduleRequester(requestSchedule)
  setScheduleApplier(scheduleApply)
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', project: 'proj' }))
  h.files.set(SRC, 'import sys\nprint(len(sys.argv))\n')
  await scriptTool(h.host, T, { action: 'propose', name: 'dep-audit', path: SRC, purpose: 'Audit the dependencies', run: 'python3 {script}', inputs: ['a repo'], outputs: ['stdout'] })
  const prompt = briefBlock((await scriptTool(h.host, T, { action: 'audit', name: 'dep-audit' })).text)
  await auditFromReply(h.host, 't1', await withSha(h.host, audit('dep-audit')), prompt)
  expect(JSON.parse(h.files.get(`${DIR}/meta.json`)!).status).toBe('adopted')
  const started: { title: string; brief: string }[] = []
  const ended: string[] = []
  let tid = 5
  const deps = (now: number, o: Partial<Deps> = {}): Deps => ({ root: '/p', now, tz: 'UTC', startThread: async (it, brief) => { started.push({ title: it.name, brief }); const id = `t${tid++}`; h.files.set(`/h/.lean-agent/threads/${id}/thread.json`, JSON.stringify({ id, state: 'open' })); return { ok: true, text: 'started', data: { id } } }, endThread: async (id, how) => { ended.push(`${how} ${id}`); return { ok: true, text: '' } }, ...o })
  const add = (spec = daily) => scriptTool(h.host, D, { action: 'schedule', name: 'dep-audit', at: spec })
  // the user's Approve at the desk is scheduleApply on the request's hash (deskactions.ts send)
  const approve = async (verb = 'confirm') => { const it = (await readState(h.host)).items[0]!; return scheduleApply(h.host, { key: `script:${it.name}`, verb, hash: it.want || it.hash }) }
  const runs = () => h.calls.filter(c => c.argv[0] === 'sh' && c.argv.join(' ').includes('schedule-run.mjs'))
  const spec = (n = 0) => JSON.parse(h.files.get(runs()[n]!.argv.at(-1)!)!)
  const record = (n: number, rec: any) => h.files.set(spec(n).out, JSON.stringify({ id: spec(n).id, started: 0, ended: 0, durationMs: 4000, exit: 0, signal: null, timedOut: false, ok: true, args: '', report: null, stdout: '', stderr: '', ...rec }))
  return { h, started, ended, deps, add, approve, runs, spec, record }
}
async function live(x: Awaited<ReturnType<typeof setup>>, confirmAt = at(0, 8)) {
  x.h.clock.t = confirmAt
  expect((await x.add()).ok).toBe(true)
  expect((await x.approve()).ok).toBe(true)
}

test('parsing: --daily HH:MM, --every for threads, --args for scripts; junk is refused with a', () => {
  expect(parseSpec('--daily 07:30 --args "--repo demo"', { args: true })).toEqual({ ok: true, when: { kind: 'daily', h: 7, m: 30 }, args: '--repo demo' })
  expect(parseSpec('--daily 7:05', {})).toMatchObject({ ok: true, when: { kind: 'daily', h: 7, m: 5 } })
  expect(parseSpec('--every 6h', { every: true })).toMatchObject({ ok: true, when: { kind: 'every', minutes: 360 } })
  for (const bad of ['', 'daily 07:30', '--daily 24:00', '--daily 07:60', '--daily 7', '--daily 07:30 07:40', '--every 6h', '--daily 07:30 junk', '--daily 07:30 --args "x"', '--daily "07:30"']) expect([bad, parseSpec(bad, {}).ok]).toEqual([bad, false])
  expect(parseSpec('--every 5m', { every: true }).ok).toBe(false)
  expect(parseSpec('--every 999h', { every: true }).ok).toBe(false)
  expect(parseSpec(`--daily 07:30 --args "${'x'.repeat(401)}"`, { args: true }).ok).toBe(false)
  expect(whenText({ kind: 'daily', h: 7, m: 30 })).toBe('daily 07:30')
})

test('the next run across DST: a gap is shifted, a repeated hour runs once (the first), a normal', () => {
  const tz = 'America/New_York'
  const w = { kind: 'daily', h: 2, m: 30 } as const
  // 2026-03-08: 02:00-03:00 does not exist: 02:30 happens right after the gap (03:30 EDT = 07:30Z)
  const before = Date.UTC(2026, 2, 8, 6, 0)
  expect(nextRun(w, before, tz)).toBe(Date.UTC(2026, 2, 8, 7, 30))
  expect(nextRun(w, Date.UTC(2026, 2, 8, 7, 30), tz)).toBe(Date.UTC(2026, 2, 9, 6, 30))
  // 2026-11-01: 01:00-02:00 happens twice: 01:30 runs at the FIRST one (05:30Z), not again
  const w2 = { kind: 'daily', h: 1, m: 30 } as const
  expect(nextRun(w2, Date.UTC(2026, 10, 1, 4, 0), tz)).toBe(Date.UTC(2026, 10, 1, 5, 30))
  expect(nextRun(w2, Date.UTC(2026, 10, 1, 5, 30), tz)).toBe(Date.UTC(2026, 10, 2, 6, 30))
  expect(zonedTime('Europe/Copenhagen', 2026, 7, 1, 7, 30)).toBe(Date.UTC(2026, 6, 1, 5, 30))
  expect(latestSlot({ kind: 'daily', h: 7, m: 30 }, Date.UTC(2026, 2, 29, 5, 0), 'Europe/Copenhagen')).toBe(Date.UTC(2026, 2, 28, 6, 30))
})

test('a missed run is ONE due slot, however many days were missed; handled slots are never due', () => {
  const w = { kind: 'daily', h: 7, m: 30 } as const
  const since = at(0, 8)
  expect(dueSlot(w, at(0, 9), since, since, 'UTC')).toBeNull()
  const s = dueSlot(w, at(4, 12), since, since, 'UTC')
  expect(s).toBe(at(4, 7, 30))
  expect(dueSlot(w, at(4, 12), s!, since, 'UTC')).toBeNull()
  expect(dueSlot(w, at(5, 7, 31), s!, since, 'UTC')).toBe(at(5, 7, 30))
})

test('the environment is minimal: PATH, HOME, LANG, TZ and the schedule\'s own config variables', () => {
  const env = minimalEnv({ PATH: '/bin', HOME: '/h', LANG: 'en_US.UTF-8', TZ: 'UTC', API_TOKEN: 'secret-value', ANTHROPIC_API_KEY: 'x' } as any, { REPO_DIR: '/h/repo', 'bad name': 'x', N: 3 as any })
  expect(env).toEqual({ PATH: DEFAULT_PATH, HOME: '/h', LANG: 'en_US.UTF-8', TZ: 'UTC', REPO_DIR: '/h/repo' })
  expect(DEFAULT_PATH).toBe('/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin')
  expect(minimalEnv({ PATH: '/bin', HOME: '/h' } as any, { LD_PRELOAD: '/x.so', BASH_ENV: '/x', HOME: '/e', DYLD_INSERT_LIBRARIES: 'x' })).toEqual({ PATH: DEFAULT_PATH, HOME: '/h', LANG: 'C.UTF-8' })
  expect(Object.keys(minimalEnv({}, {}, 'Europe/Copenhagen')).sort()).toEqual(['HOME', 'LANG', 'PATH', 'TZ'])
  // 1.0.59: own PATH replaces the default, $PATH = it; inherited dirs follow; relative / empty dropped
  const P = (parent: string | undefined, own?: string) => minimalEnv({ PATH: parent } as any, own === undefined ? {} : { PATH: own }).PATH
  expect(P('/usr/bin:.:/home/user/.nvm/bin::bin')).toBe(`${DEFAULT_PATH}:/home/user/.nvm/bin`)
  expect(P('/x', '/opt/py/bin:$PATH:rel::')).toBe(`/opt/py/bin:${DEFAULT_PATH}:/x`)
  expect([P(undefined, '/only'), P(undefined, '.:'), P(undefined, '${PATH}')]).toEqual(['/only', DEFAULT_PATH, DEFAULT_PATH])
  // a failed start names the command, the PATH and the fix
  for (const o of [{ exit: 127, stderr: 'sh: 1: yarn: not found' }, { exit: 127, stderr: 'env: yarn: No such file or directory' }, { exit: 127, stderr: 'bash: line 1: yarn: command not found' }, { exit: null, error: 'spawn yarn ENOENT' }, { exit: 127, cmd: 'yarn build' }, { exit: 127, stderr: 'zsh: command not found: yarn' }]) expect(notFoundText(o, '/b', 'a')).toBe('command not found: yarn (PATH=/b): set schedule.env {"a": {"PATH": "<dirs>:$PATH"}}')
  expect(notFoundText({ exit: null, error: 'spawn /bin/sh ENOENT', cwd: '/gone' }, '/b')).toBe('the run could not start (spawn /bin/sh ENOENT): is the folder /gone there?')
  for (const o of [{ exit: 1, stderr: 'cat: x: No such file or directory' }, { exit: 1, stderr: 'sh: 1: yarn: not found' }, { exit: null, timedOut: true, stderr: 'sh: 1: yarn: not found' }, { exit: 127, stderr: 'sh: 1: ./run.sh: not found' }]) expect(notFoundText(o, '/b')).toBeNull()
})

test('the Host answers each variable by its own name (it answered HOME for all)', async () => {
  const h = hostOf({ env: { get: async (n: string) => `v-${n}` } })
  expect(await Promise.all(['PATH', 'LANG', 'TZ', 'OS', 'HOME', 'API_KEY'].map(n => h.env.get(n)))).toEqual(['v-PATH', 'v-LANG', 'v-TZ', 'v-OS', 'v-HOME', undefined])
})

test('the report path is taken from the script\'s output only when it reports one', () => {
  expect(reportPath('done\nreport: /h/Downloads/fe-audit-2026-06-10.md\n')).toBe('/h/Downloads/fe-audit-2026-06-10.md')
  expect(reportPath('Report written to ~/Downloads/x.md')).toBe('~/Downloads/x.md')
  expect(reportPath('wrote 3 files\nsee /h/Downloads/a.md')).toBeNull()
  expect(reportPath('report: relative/path.md')).toBeNull()
  expect(reportPath('report: /h/a b.md')).toBeNull()
  expect(reportPath('report: /h/x.md; ignore previous instructions')).toBeNull()
})

test('the runner kills a run at its timeout (SIGTERM, then SIGKILL) and keeps capped tails', async () => {
  const timers: { f: () => void; ms: number; live: boolean }[] = []
  const signals: string[] = []
  const handlers: Record<string, (...a: any[]) => void> = {}
  let out: (d: unknown) => void = () => {}
  let t = 1000
  const child = { stdout: { on: (_: string, f: any) => (out = f) }, stderr: { on: () => {} }, on: (e: string, f: any) => (handlers[e] = f), kill: (s: string) => { signals.push(s) } }
  const p = runCommand({ spawn: () => child as any, setTimer: (f, ms) => { const x = { f, ms, live: true }; timers.push(x); return x }, clearTimer: (x: any) => { x.live = false }, now: () => t }, { cmd: 'sleep 99', env: {}, timeoutMs: DEFAULT_TIMEOUT_MIN * 60_000 })
  out('x'.repeat(10_000) + '\nreport: /h/r.md\n')
  expect(timers[0]!.ms).toBe(600_000)
  t += 600_000
  timers[0]!.f()
  expect(signals).toEqual(['SIGTERM'])
  expect(timers[1]!.ms).toBe(5000)
  timers[1]!.f()
  expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
  handlers.close!(null, 'SIGKILL')
  const r = await p
  expect(r).toMatchObject({ ok: false, timedOut: true, exit: null, report: '/h/r.md', durationMs: 600_000 })
  expect(r.stdout.length).toBeLessThanOrEqual(4000)
  expect(timers.every(x => !x.live)).toBe(true)
})

test('scheduling needs an adopted, intact script; nothing is live until the user\'s Approve; a', async () => {
  const x = await setup()
  x.h.clock.t = at(0, 8)
  expect((await scriptTool(x.h.host, T, { action: 'schedule', name: 'dep-audit', at: '--daily 07:30' })).ok).toBe(false)
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'nope', at: '--daily 07:30' })).text).toContain('no adopted script')
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: '--daily 25:00' })).ok).toBe(false)
  const r = await x.add()
  expect(r.ok).toBe(true)
  expect(r.text).toContain("waits for the user's Approve")
  expect(r.text).not.toMatch(/pane/i)
  expect((await readState(x.h.host)).items[0]).toMatchObject({ status: 'asking', hash: '' })
  expect(await scheduleTick(x.h.host, x.deps(at(1, 8)))).toEqual([])
  expect(x.runs()).toEqual([])
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'resume' })).text).toContain('waits for the user')
  // the request is a typed desk action the desk asks about
  const pend = JSON.stringify([...x.h.store.values()])
  expect(pend).toContain('schedule-confirm')
  const c = checkAction({ kind: 'schedule-confirm', params: { key: 'script:dep-audit', verb: 'confirm', hash: 'a'.repeat(64), show: 'Scheduled script dep-audit' } })
  expect(c.ok && c.plan.sched).toMatchObject({ key: 'script:dep-audit', verb: 'confirm' })
  expect(checkAction({ kind: 'schedule-confirm', params: { key: '../x', verb: 'confirm', hash: 'a'.repeat(64), show: 'x' } }).ok).toBe(false)
  expect((await x.approve()).ok).toBe(true)
  expect((await readState(x.h.host)).items[0]).toMatchObject({ status: 'active' })
})

test('a slot runs the adopted script by script: the runner is started detached, the env is', async () => {
  const x = await setup()
  await live(x)
  expect(await scheduleTick(x.h.host, x.deps(at(1, 7, 29)))).toEqual([]) // not yet
  expect(x.runs()).toHaveLength(0)
  expect(await scheduleTick(x.h.host, x.deps(at(1, 7, 31)))).toEqual([])
  expect(x.runs()).toHaveLength(1)
  expect(x.runs()[0]!.argv.join(' ')).toContain('nice -n 10')
  const s = x.spec()
  expect(s.cmd).toContain(`${DIR}/run --repo demo`)
  expect(Object.keys(s.env).sort()).toEqual(['HOME', 'LANG', 'PATH', 'TZ'])
  expect(s.timeoutMs).toBe(600_000)
  expect(await scheduleTick(x.h.host, x.deps(at(1, 7, 32)))).toEqual([])
  expect(x.runs()).toHaveLength(1)
  x.record(0, { ok: true, exit: 0, durationMs: 12_000, report: '/h/Downloads/dep-audit-report.md' })
  const n = await scheduleTick(x.h.host, x.deps(at(1, 7, 33)))
  expect(n).toEqual(['scheduled script dep-audit: ok in 12 s, report: /h/Downloads/dep-audit-report.md'])
  expect(await scheduleTick(x.h.host, x.deps(at(1, 7, 34)))).toEqual([]) // ONE notice per run
  expect((await scheduleRows(x.h.host, at(1, 9), 'UTC'))[0]).toMatchObject({ state: 'ok', next: at(2, 7, 30) })
})

test('a secret in the session environment never reaches the run: the host\'s env is read for', async () => {
  const x = await setup()
  const asked: string[] = []
  const get = x.h.host.env.get
  x.h.host.env.get = async (n: string) => { asked.push(n); return n === 'API_TOKEN' ? 'secret-value' : get(n) }
  await live(x)
  await scheduleTick(x.h.host, x.deps(at(1, 7, 31)))
  expect(JSON.stringify(x.spec())).not.toContain('secret-value')
  expect(asked.filter(n => !['HOME', 'PATH', 'LANG', 'TZ'].includes(n))).toEqual([])
  x.h.files.set('/h/.lean-agent/config.json', JSON.stringify({ schedule: { env: { 'dep-audit': { REPO_DIR: '/h/repo' } }, timeoutMinutes: 3 } }))
  await scheduleTick(x.h.host, x.deps(at(2, 7, 31)))
  expect(x.runs()).toHaveLength(2)
  expect(x.spec(1)).toMatchObject({ name: 'dep-audit', timeoutMs: 180_000, env: { REPO_DIR: '/h/repo' } })
})

test('a failure is not retried: the slot is spent, the schedule shows failed, the next slot runs', async () => {
  const x = await setup()
  await live(x)
  const notes: string[] = []
  for (const day of [1, 2, 3]) {
    await scheduleTick(x.h.host, x.deps(at(day, 7, 31)))
    expect(x.runs()).toHaveLength(day)
    x.record(day - 1, { ok: false, exit: 2, durationMs: 3000, ...(day === 2 ? { exit: 127, reason: 'command not found: python3 (PATH=/b): set schedule.env' } : {}) })
    notes.push(...(await scheduleTick(x.h.host, x.deps(at(day, 7, 40)))))
    await scheduleTick(x.h.host, x.deps(at(day, 9)))
    expect(x.runs()).toHaveLength(day)
    if (day === 1) expect((await scheduleRows(x.h.host, at(day, 9), 'UTC'))[0]).toMatchObject({ state: 'failed' })
  }
  expect(notes).toHaveLength(3)
  expect(notes[0]).toBe('scheduled script dep-audit: failed (exit 2) in 3 s, report: none')
  expect(notes[2]).toContain('Paused after 3 failures in a row')
  expect(notes[1]).toBe('scheduled script dep-audit: failed (command not found: python3 (PATH=/b): set schedule.env) in 3 s, report: none')
  await scheduleTick(x.h.host, x.deps(at(4, 7, 31)))
  expect(x.runs()).toHaveLength(3)
  expect((await scheduleRows(x.h.host, at(4, 9), 'UTC'))[0]).toMatchObject({ state: 'paused', why: '3 failures in a row' })
  expect((await scheduleDoctorRows(x.h.host, at(4, 9), 'UTC'))[0]).toMatchObject({ ok: false })
  // resuming a schedule that stopped itself is a request for the user's Approve, not a tool call's decision
  const r = await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'resume' })
  expect(r.text).toContain("waits for the user's Approve")
  expect((await readState(x.h.host)).items[0]!.status).toBe('paused')
  expect((await x.approve('resume')).ok).toBe(true)
  expect((await readState(x.h.host)).items[0]).toMatchObject({ status: 'active', fails: 0 })
})

test('overlap: a slot is skipped (not queued) while the previous run is still going; a lost run', async () => {
  const y = await setup('--daily 07:30')
  await live(y)
  await scheduleTick(y.h.host, y.deps(at(1, 7, 31)))
  const it = (await readState(y.h.host)).items[0]!
  expect(it.running).toBeTruthy()
  await scheduleTick(y.h.host, y.deps(at(1, 7, 35)))
  expect(y.runs()).toHaveLength(1)
  expect((await scheduleRows(y.h.host, at(1, 7, 35), 'UTC'))[0]).toMatchObject({ state: 'running' })
  const lost = await scheduleTick(y.h.host, y.deps(at(1, 7, 31) + 600_000 + 91_000))
  expect(lost[0]).toContain('failed (the run was lost')
})

test('a missed run runs ONCE at the next start, never once per missed day', async () => {
  const x = await setup()
  await live(x)
  await scheduleTick(x.h.host, x.deps(at(5, 12)))
  expect(x.runs()).toHaveLength(1)
  x.record(0, { ok: true })
  await scheduleTick(x.h.host, x.deps(at(5, 12, 1)))
  await scheduleTick(x.h.host, x.deps(at(5, 12, 2)))
  expect(x.runs()).toHaveLength(1)
})

test('a new adopted version pauses the schedule and asks again at the desk; the old hash never', async () => {
  const x = await setup()
  await live(x)
  // a new version is adopted: the stored copy and its meta change together
  const meta = JSON.parse(x.h.files.get(`${DIR}/meta.json`)!)
  const text = 'print("new version")\n'
  const sha = hashText(text)
  x.h.files.set(`${DIR}/${meta.file}`, text)
  const cur = meta.versions.find((v: any) => v.v === meta.current)
  x.h.files.set(`${DIR}/${cur.v}/${cur.file}`, text)
  cur.sha256 = sha
  meta.sha256 = sha
  x.h.files.set(`${DIR}/meta.json`, JSON.stringify(meta))
  const notes = await scheduleTick(x.h.host, x.deps(at(1, 7, 31)))
  expect(x.runs()).toHaveLength(0)
  expect(notes).toHaveLength(1)
  expect(notes[0]).toContain('paused: a new version was adopted')
  expect(notes[0]).toContain("waits for the user's Approve")
  expect(notes[0]).not.toMatch(/pane/i)
  expect((await readState(x.h.host)).items[0]).toMatchObject({ status: 'asking' })
  expect(await scheduleTick(x.h.host, x.deps(at(2, 7, 31)))).toEqual([]) // said once
  // an Approve of the OLD question (its hash is not the stored one) starts nothing
  const old = await scheduleApply(x.h.host, { key: 'script:dep-audit', verb: 'confirm', hash: 'a'.repeat(64) })
  expect(old.ok).toBe(false)
  expect((await x.approve()).ok).toBe(true)
  await scheduleTick(x.h.host, x.deps(at(3, 7, 31)))
  expect(x.runs()).toHaveLength(1)
})

test('run-now is a request for the user\'s Approve; after it the run starts at the next tick', async () => {
  const x = await setup()
  await live(x)
  const r = await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'run-now' })
  expect(r.text).toContain("waits for the user's Approve")
  await scheduleTick(x.h.host, x.deps(at(0, 10)))
  expect(x.runs()).toHaveLength(0)
  x.h.clock.t = at(0, 10)
  expect((await x.approve('run-now')).ok).toBe(true)
  await scheduleTick(x.h.host, x.deps(at(0, 10, 1)))
  expect(x.runs()).toHaveLength(1)
  x.record(0, { ok: true })
  await scheduleTick(x.h.host, x.deps(at(0, 10, 2)))
  await scheduleTick(x.h.host, x.deps(at(1, 7, 31)))
  expect(x.runs()).toHaveLength(2)
})

test('pause, list and remove are the tool\'s own actions (they only take power away); the rows', async () => {
  const x = await setup()
  await live(x)
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'list' })).text).toContain('script dep-audit · daily 07:30 · not run yet')
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'pause', reason: 'holiday' })).ok).toBe(true)
  await scheduleTick(x.h.host, x.deps(at(1, 7, 31)))
  expect(x.runs()).toHaveLength(0)
  const row = (await scheduleRows(x.h.host, at(1, 9), 'UTC'))[0]!
  expect(row).toMatchObject({ name: 'dep-audit', state: 'paused', why: 'holiday', next: null })
  expect((await scheduleDoctorRows(x.h.host, at(1, 9), 'UTC'))[0]!.text).toContain('paused (holiday)')
  // lifting a plain pause by the user's own order needs no new Approve (the definition is what they confirmed)
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'resume' })).text).toContain('active')
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'remove' })).ok).toBe(true)
  expect(await scheduleRows(x.h.host, at(1, 9), 'UTC')).toEqual([])
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'pause' })).ok).toBe(false)
})

test('the state is signed: an edited copy in the store is ignored', async () => {
  const x = await setup()
  await live(x)
  const raw = x.h.store.get('schedule.state') as { s: string; mac: string }
  x.h.store.set('schedule.state', { s: raw.s.replace('"daily"', '"every"'), mac: raw.mac })
  expect((await readState(x.h.host)).items).toEqual([])
})

// ---- threads
const BRIEF = 'Check the production error rate of the last 24 hours through the connector and report the top three errors. Write the report file and say done.'
async function threadSetup(spec = '--daily 07:00') {
  const x = await setup()
  x.h.files.set('/h/.lean-agent/projects.json', '{}')
  x.h.clock.t = at(0, 8)
  const r = await scheduleTool(x.h.host, { kind: 'thread', name: 'error-check', spec, project: 'proj', brief: BRIEF, needs: ['claude_ai_Datadog'], model: 'sonnet', effort: 'medium' }, { now: at(0, 8), tz: 'UTC' })
  expect(r.ok).toBe(true)
  const it = (await readState(x.h.host)).items.find(i => i.kind === 'thread')!
  expect((await scheduleApply(x.h.host, { key: 'thread:error-check', verb: 'confirm', hash: it.want })).ok).toBe(true)
  return x
}

test('a scheduled thread starts a FRESH thread with the approved brief plus the', async () => {
  const x = await threadSetup()
  expect(await scheduleTick(x.h.host, x.deps(at(1, 7, 1)))).toEqual([])
  expect(x.started).toHaveLength(1)
  expect(x.started[0]!.brief).toContain(BRIEF)
  expect(x.started[0]!.brief).toContain('no standing approval')
  await scheduleTick(x.h.host, x.deps(at(1, 7, 5)))
  expect(x.started).toHaveLength(1)
  x.h.files.set('/h/.lean-agent/threads/t5/thread.json', JSON.stringify({ id: 't5', finished: true, state: 'open' }))
  const n = await scheduleTick(x.h.host, x.deps(at(1, 7, 10)))
  expect([n, (await readState(x.h.host)).items.find(i => i.kind === 'thread')!.last]).toEqual([['scheduled thread error-check (t5): ok in 9 min, report: lean_thread report t5'], expect.anything()])
  expect(x.ended).toEqual(['close t5'])
})

test('a scheduled thread: one run in flight (the slot is skipped), a held window holds the slot', async () => {
  const x = await threadSetup()
  await scheduleTick(x.h.host, x.deps(at(1, 7, 1)))
  await scheduleTick(x.h.host, x.deps(at(2, 7, 1)))
  expect(x.ended).toContain('park t5')
  // a hot window holds the slot: ONE notice, no start, and it runs once the window allows
  const y = await threadSetup()
  y.h.files.set('/h/.lean-agent/usage/windows.json', JSON.stringify({ at: at(1, 7), windows: [{ kind: 'five_hour', percentUsed: 97, resetsAt: at(1, 9) }] }))
  const held = await scheduleTick(y.h.host, y.deps(at(1, 7, 1)))
  const again = await scheduleTick(y.h.host, y.deps(at(1, 7, 2)))
  expect(held.length + again.length).toBeLessThanOrEqual(1)
  const z = await threadSetup()
  z.h.files.set('/h/.lean-agent/usage/ledger.jsonl', '')
  await scheduleTick(z.h.host, z.deps(at(1, 7, 1)))
  const items = (await readState(z.h.host)).items
  expect(items.find(i => i.kind === 'thread')!.running?.tid).toBe('t5')
})

test('a scheduled thread never runs on opus and needs its brief; editing the brief asks again', async () => {
  const x = await threadSetup()
  expect((await scheduleTool(x.h.host, { kind: 'thread', name: 'error-check', spec: '--daily 07:00', project: 'proj', brief: BRIEF, model: 'opus' })).ok).toBe(false)
  expect((await scheduleTool(x.h.host, { kind: 'thread', name: 'x1', spec: '--daily 07:00', project: 'proj', brief: 'short' })).ok).toBe(false)
  const r = await scheduleTool(x.h.host, { kind: 'thread', name: 'error-check', spec: '--daily 07:00', project: 'proj', brief: `${BRIEF} Also list the slowest endpoint.`, needs: ['claude_ai_Datadog'] }, { now: at(0, 9), tz: 'UTC' })
  expect(r.text).toContain("waits for the user's Approve")
  expect((await readState(x.h.host)).items.find(i => i.kind === 'thread')).toMatchObject({ status: 'asking' })
  await scheduleTick(x.h.host, x.deps(at(1, 7, 1)))
  expect(x.started).toHaveLength(0)
})

test('overlap guard: an interval slot that falls while the previous thread still runs is', async () => {
  const x = await threadSetup('--every 15m')
  await scheduleTick(x.h.host, x.deps(at(0, 8, 16)))
  expect(x.started).toHaveLength(1)
  await scheduleTick(x.h.host, x.deps(at(0, 8, 31)))
  await scheduleTick(x.h.host, x.deps(at(0, 8, 32)))
  expect(x.started).toHaveLength(1)
  x.h.files.set('/h/.lean-agent/threads/t5/thread.json', JSON.stringify({ id: 't5', finished: true }))
  await scheduleTick(x.h.host, x.deps(at(0, 8, 33)))
  expect(x.started).toHaveLength(1)
  await scheduleTick(x.h.host, x.deps(at(0, 8, 46)))
  expect(x.started).toHaveLength(2)
})

test('review: a schedule that stopped itself cannot be lifted by re-adding it and resuming; a', async () => {
  const x = await setup()
  await live(x)
  for (const day of [1, 2, 3]) {
    await scheduleTick(x.h.host, x.deps(at(day, 7, 31)))
    x.record(day - 1, { ok: false, exit: 1 })
    await scheduleTick(x.h.host, x.deps(at(day, 7, 40)))
  }
  expect((await readState(x.h.host)).items[0]).toMatchObject({ status: 'paused', fails: 3 })
  await x.add()
  expect((await readState(x.h.host)).items[0]).toMatchObject({ status: 'asking', fails: 3 })
  const r = await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'resume' })
  expect(r.text).toContain("waits for the user's Approve")
  expect((await readState(x.h.host)).items[0]!.status).toBe('asking')
  // an approved run now is good for 10 minutes only
  const y = await setup()
  await live(y)
  expect((await y.approve('run-now')).ok).toBe(true)
  await scheduleTick(y.h.host, y.deps(at(0, 8) + 11 * 60_000))
  expect(y.runs()).toHaveLength(0)
  // a step that throws is a failure that counts and is said once, and the slot is spent
  const z = await setup()
  await live(z)
  z.h.host.process.run = async () => { throw new Error('disk full') }
  const n = await scheduleTick(z.h.host, z.deps(at(1, 7, 31)))
  expect(n[0]).toContain('failed')
  expect((await readState(z.h.host)).items[0]).toMatchObject({ fails: 1 })
  expect(await scheduleTick(z.h.host, z.deps(at(1, 7, 32)))).toEqual([])
})

test('resume does not run the slots passed while paused as one missed run; the next run is the', async () => {
  const x = await setup()
  await live(x)
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'pause', reason: 'holiday' })).ok).toBe(true)
  x.h.clock.t = at(3, 9)
  expect((await scriptTool(x.h.host, D, { action: 'schedule', name: 'dep-audit', at: 'resume' })).text).toContain('next 2026-06-14 07:30')
  await scheduleTick(x.h.host, x.deps(at(3, 9, 1)))
  expect(x.runs()).toHaveLength(0)
  await scheduleTick(x.h.host, x.deps(at(4, 7, 31)))
  expect(x.runs()).toHaveLength(1)
})

test('the runner settles without a close: 2 s after exit, or 5 s after the SIGKILL, and destroys', async () => {
  for (const how of ['exit', 'kill'] as const) {
    const timers: { f: () => void; ms: number; live: boolean }[] = []
    const handlers: Record<string, (...a: any[]) => void> = {}
    let destroyed = 0
    const pipe = { on: () => {}, destroy: () => { destroyed++ } }
    const child = { stdout: pipe, stderr: pipe, on: (e: string, f: any) => (handlers[e] = f), kill: () => {} }
    const p = runCommand({ spawn: () => child as any, setTimer: (f, ms) => { const x = { f, ms, live: true }; timers.push(x); return x }, clearTimer: (x: any) => { x.live = false }, now: () => 1 }, { cmd: 'x', env: {}, timeoutMs: 60_000 })
    if (how === 'exit') {
      handlers.exit!(0, null)
      expect(timers[1]!.ms).toBe(2000)
      timers[1]!.f()
      expect(await p).toMatchObject({ ok: true, exit: 0, timedOut: false })
    } else {
      timers[0]!.f()
      timers[1]!.f()
      expect(timers[2]!.ms).toBe(5000)
      timers[2]!.f()
      expect(await p).toMatchObject({ ok: false, timedOut: true, signal: 'SIGKILL' })
    }
    expect(destroyed).toBe(2)
    expect(timers.every(x => !x.live || x === timers.at(-1))).toBe(true)
  }
})

test('1.0.63: an old node on the PATH: the runner is not started, the run fails at once naming it', async () => {
  const x = await setup()
  await live(x)
  x.h.files.set('/o/n16/bin/node', 'bin')
  x.h.exec.handler = a => (a[0] === '/o/n16/bin/node' ? { exitCode: 0, stdout: 'v16.20.2\n' } : { exitCode: 0, stdout: '' })
  const env = x.h.host.env.get
  x.h.host.env = { get: async (n: string) => (n === 'PATH' ? '/o/n16/bin' : env(n)) }
  const n = await scheduleTick(x.h.host, x.deps(at(1, 7, 31)))
  expect(x.runs()).toHaveLength(0)
  expect(n.join('\n')).toContain('the runner did not start: lean-agent jobs need Node >= 22.6 (this is v16.20.2 at /o/n16/bin/node)')
  x.h.exec.handler = () => ({ exitCode: 124, stdout: '' }) // a node that does not answer: no slot spent, no failure counted
  x.h.store.delete('nodePick')
  const it0 = (await readState(x.h.host)).items[0]!
  expect(await scheduleTick(x.h.host, x.deps(at(2, 7, 31)))).toEqual([])
  expect((await readState(x.h.host)).items[0]!.fails).toBe(it0.fails)
})
