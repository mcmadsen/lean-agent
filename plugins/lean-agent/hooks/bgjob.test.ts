// Background jobs (1.0.41, docs/jobs.md): the desk's mod only STARTS a heavy step
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { counting, doJob, resetJobFake } from './jobfake'
import { askJob, busyText, etaOf, jobAction, jobHealth, jobTick, resetJobTick } from './bgjob'
import { POINTER_MAX, effective, jobFile, lockFile, pointerFile, pointerOf, readJob, readPointer, runJob, startArgv, startJob } from '../scripts/bgjob-core.mjs'
import { STALE_MS, jobLine, noteEnded } from '../scripts/bgjob-core.mjs'
import { worktreesStep } from './worktreeprune'
import { WORK, worktreesWork } from './jobwork'

const L = '/h/.lean-agent'
const T0 = 1_000_000_000_000

function world(o: { worktrees?: number } = {}) {
  resetJobFake()
  resetJobTick()
  const h = fakeHost(null)
  h.clock.t = T0
  h.exec.handler = argv => (argv[0] === 'sh' ? { exitCode: 0, stdout: '' } : { exitCode: 127, stdout: '', stderr: 'unexpected' })
  // git and du over a huge tree take minutes: any call of either in the desk would be the bug
  h.git.handler = () => {
    throw new Error('git ran inside the desk')
  }
  const reg: Record<string, unknown> = {}
  for (let i = 0; i < (o.worktrees ?? 0); i++) {
    h.files.set(`/w/t${i}/.git`, 'gitdir: x')
    reg[`acme/b${i}`] = { path: `/w/t${i}`, repo: '/r/acme', branch: `b${i}`, thread: 't9' }
  }
  h.files.set(`${L}/projects.json`, JSON.stringify({ acme: { path: '/r/acme' } }))
  h.files.set(`${L}/worktrees.json`, JSON.stringify(reg))
  h.files.set(`${L}/space.json`, JSON.stringify({ at: 1, worktreesKb: 1, worktrees: o.worktrees ?? 0, orphans: 0, dailyAt: 1, folders: [], ledgers: [] }))
  return h
}
const ask = (h: any, o: Record<string, unknown> = {}) => askJob(h.host, { root: '/plug', version: '1.0.41', kind: 'worktrees', args: { self: '/x' }, key: '/x', ...o })

test('"show the worktrees" with 44 worktrees: one process (the detached script) starts and the call answers at once', async () => {
  const h = world({ worktrees: 44 })
  const m = counting(h.host)
  const r = await askJob(m.host, { root: '/plug', version: '1.0.41', kind: 'worktrees', args: { self: '/x' }, key: '/x', eta: await etaOf(m.host) })
  expect(r.started).toBe(true)
  expect(r.text).toContain('started j1: worktree analysis, 44 worktrees, about 2 min')
  expect(r.text).toContain('ask: show job j1')
  expect(m.ops.runs.map(a => a[0])).toEqual(['mv', 'mv', 'mv', 'sh']) // (three atomic file writes, then the one detached start)
  expect(h.calls.filter(c => c.argv[0] === 'git' || c.argv[0] === 'du' || c.argv[0] === 'claude')).toEqual([])
  const sh = m.ops.runs.find(a => a[0] === 'sh')!
  expect(sh.slice(0, 2)).toEqual(['sh', '-c'])
  expect(sh[2]).toContain('nice -n 10') // low priority
  expect(sh[2]).toContain('&') // returns at once
  expect(sh.slice(3)).toEqual(['sh', `${L}/jobs/j1.log`, 'node', '/plug/scripts/job.mjs', 'worktrees', 'j1', '--home', '/h', '--args', `${L}/jobs/j1.args.json`])
  expect(JSON.parse(h.files.get(`${L}/jobs/j1.args.json`)!)).toMatchObject({ self: '/x', root: '/plug' })
  expect(m.ops.timeouts.every(t => t <= 2_000)).toBe(true)
  expect(startArgv({ log: 'l', script: 's', args: ['a'] }).slice(3)).toEqual(['sh', 'l', 'node', 's', 'a'])
})

test('a second request while a job runs starts nothing: the same kind shows its progress', async () => {
  const h = world()
  await ask(h)
  const before = h.calls.length
  const same = await ask(h)
  expect(same.started).toBeUndefined()
  expect(same.text).toContain('j1 is already running: worktree analysis starting')
  const other = await ask(h, { kind: 'cleanup', args: { mode: 'dry' }, key: 'dry' })
  expect(other.text).toContain('job j1 (worktrees) is still running')
  expect(other.text).toContain('cleanup starts after it')
  expect(h.calls.slice(before).filter(c => c.argv[0] === 'sh')).toEqual([]) // no second process
})

test('the job script: progress, partial lines, the result, and a pointer under 4 KB however big', async () => {
  const h = world()
  const host = { ...h.host, alive: () => true }
  await startJob(host, { home: '/h', root: '/plug', kind: 'worktrees' })
  const seen: number[] = []
  const job = await runJob(host, {
    home: '/h',
    id: 'j1',
    kind: 'worktrees',
    pid: 4242,
    work: async ctx => {
      for (let i = 1; i <= 3; i++) {
        h.clock.t += 2_000 // (the progress is written at most once per second)
        await ctx.progress(i, 3, 'row')
        await ctx.partial(`SAFE b${i} /w/t${i}: merged`)
        seen.push(Number(JSON.parse(h.files.get(pointerFile('/h'))!).progress.done))
      }
      return { headline: '3 safe', text: 'x'.repeat(300_000), notices: ['3 safe to prune'] }
    },
  })
  expect(job.state).toBe('done')
  expect(seen).toEqual([1, 2, 3])
  expect(h.files.get(pointerFile('/h'))!.length).toBeLessThan(POINTER_MAX) // the timer reads this, never the 300 KB file
  expect(JSON.parse(h.files.get(pointerFile('/h'))!)).toMatchObject({ id: 'j1', state: 'done', headline: '3 safe' })
  const full = (await readJob(host, '/h', 'j1'))!
  expect(full.partial).toEqual(['SAFE b1 /w/t1: merged', 'SAFE b2 /w/t2: merged', 'SAFE b3 /w/t3: merged'])
  expect(full.pid).toBe(4242)
  expect(h.files.has(lockFile('/h'))).toBe(false)
})

test('a job that never ends is stopped by its own deadline (jobs.maxMinutes) and says so; what', async () => {
  const h = world()
  const host = { ...h.host, alive: () => true }
  const job = await runJob(host, { home: '/h', id: 'j1', kind: 'worktrees', pid: 1, limitMs: 40, work: async ctx => { await ctx.partial('SAFE a /w/a: merged'); await new Promise(() => undefined) } })
  expect(job.state).toBe('error')
  expect(job.error).toContain('own deadline')
  expect(job.partial).toEqual(['SAFE a /w/a: merged'])
})

test('two jobs never run at once: a live pid in the lock refuses; a dead one does not', async () => {
  const h = world()
  h.files.set(lockFile('/h'), JSON.stringify({ id: 'j7', pid: 777, at: T0 }))
  const live = await runJob({ ...h.host, alive: (pid: number) => pid === 777 }, { home: '/h', id: 'j8', kind: 'worktrees', pid: 8, work: async () => ({ headline: 'x', text: 'x' }) })
  expect(live.state).toBe('error')
  expect(live.error).toContain('another job runs (j7')
  const dead = await runJob({ ...h.host, alive: () => false }, { home: '/h', id: 'j9', kind: 'worktrees', pid: 9, work: async () => ({ headline: 'x', text: 'x' }) })
  expect(dead.state).toBe('done')
})

test('a job whose process is gone and never finished reads as interrupted (a new session never', async () => {
  const h = world()
  const running = { id: 'j1', kind: 'worktrees', state: 'running', pid: 55, started: T0, progress: { done: 18, total: 44 } }
  expect(effective(running, T0 + 1000, { alive: () => true })!.state).toBe('running')
  const e = effective(running, T0 + 1000, { alive: () => false })!
  expect(e.state).toBe('interrupted')
  expect(await jobAction({ ...h.host }, undefined)).toContain('no jobs yet')
  h.files.set(jobFile('/h', 'j1'), JSON.stringify(running))
  h.files.set(pointerFile('/h'), JSON.stringify(pointerOf(running)))
  expect(effective({ id: 'j2', kind: 'x', state: 'starting', started: T0 }, T0 + 31_000)!.state).toBe('error')
  expect(effective({ id: 'j2', kind: 'x', state: 'starting', started: T0 }, T0 + 5_000)!.state).toBe('starting')
})

test('a fresh result (under 5 minutes) is shown without starting anything; later a new job', async () => {
  const h = world()
  await doJob(h, 'worktrees', { self: '/x', forge: false }, { key: '/x' })
  const before = h.calls.length
  const r = await ask(h)
  expect(r.fresh).toBe(true)
  expect(r.text).toContain('0 safe to prune')
  expect(r.text).toContain('(from job j1, 0 s ago')
  expect(h.calls.length).toBe(before) // not one process
  h.clock.t += 6 * 60_000
  expect((await ask(h)).started).toBe(true)
  // another project's analysis is not this one's
  h.clock.t = T0
  expect((await ask(h, { key: 'project:other' })).fresh).toBeUndefined()
})

test('the 15 s timer: two stats (pointer, ends) and a read of under 4 KB; the Health line while it runs; ONE', async () => {
  const h = world()
  const m = counting(h.host)
  expect(await jobTick(m.host)).toEqual({ notices: [] })
  expect(m.ops.stat).toBe(2)
  expect(m.ops.read + m.ops.write + m.ops.runs.length).toBe(0)
  const host = { ...h.host, alive: () => true }
  await startJob(host, { home: '/h', root: '/plug', kind: 'worktrees' })
  const done = runJob(host, { home: '/h', id: 'j1', kind: 'worktrees', pid: 4242, work: async ctx => { h.clock.t += 2_000; await ctx.progress(18, 44); return { headline: '5 safe to prune', text: 'x', notices: ['5 safe to prune (1.0 GB): ask show the worktrees'] } } })
  await new Promise(r => (globalThis as any).setTimeout(r, 0))
  await done
  m.reset()
  const r1 = await jobTick(m.host)
  expect(r1.notices).toEqual(['5 safe to prune (1.0 GB): ask show the worktrees'])
  expect(m.ops.read).toBeLessThanOrEqual(4) // pointer, ends, told mark, the job's own file
  expect(jobHealth()).toContain('job j1 worktrees: finished')
  m.reset()
  expect(await jobTick(m.host)).toEqual({ notices: [] }) // told once
  expect(m.ops.read + m.ops.write).toBe(0) // nothing changed: two stats and nothing else
  // a session that starts a day later finds a finished pointer nobody told: not news
  resetJobTick()
  h.files.delete(`${L}/jobs/told.json`)
  h.clock.t += 2 * 86_400_000
  expect((await jobTick(h.host)).notices).toEqual([])
})

test('lean_doctor job: no name lists the newest jobs, a name shows one with progress and partial', async () => {
  const h = world()
  const host = { ...h.host, alive: () => true }
  await startJob(host, { home: '/h', root: '/plug', kind: 'worktrees' })
  const p = runJob(host, { home: '/h', id: 'j1', kind: 'worktrees', pid: 4242, work: async ctx => { h.clock.t += 2_000; await ctx.progress(18, 44); h.clock.t += 2_000; await ctx.partial('KEEP b1 /w/t1: dirty: 2 files'); await new Promise(r => (globalThis as any).setTimeout(r, 20)); return { headline: 'done', text: 'RESULT TEXT' } } })
  await new Promise(r => (globalThis as any).setTimeout(r, 5))
  const mid = await jobAction(h.host, 'j1')
  expect(mid).toContain('job j1 worktrees: 18 of 44')
  expect(mid).toContain('KEEP b1 /w/t1: dirty: 2 files')
  expect(mid).toContain('show job j1')
  await p
  expect(await jobAction(h.host, 'j1')).toContain('RESULT TEXT')
  expect(await jobAction(h.host)).toContain('job j1 worktrees: finished')
  expect(await jobAction(h.host, 'j99')).toContain('no job j99')
  expect(await jobAction(h.host, 'x')).toContain('job id like j3')
  expect(await readPointer(host, '/h')).toMatchObject({ id: 'j1' })
})

test('the worktree step of the job reports progress per worktree and keeps the doctor rows', async () => {
  const h = world()
  const seen: string[] = []
  const r = await worktreesWork(h.host, { progress: async (d, t) => void seen.push(`${d}/${t}`), partial: async () => undefined }, { forge: false })
  expect(r.text).toBe(await worktreesStep(h.host, {}))
  expect(Array.isArray(r.checkRows)).toBe(true)
})

test('every job kind runs its work and returns a headline and a text (prune, cleanup dry / auto', async () => {
  const h = world()
  h.files.set(`${L}/config.json`, JSON.stringify({ selftest: { threadProbe: false } }))
  h.files.set('/plug/opener/open-desk.sh', 'x')
  h.claude.handler = a => ({ exitCode: 0, stdout: a[0] === 'agents' ? '[]' : '2.1.333' })
  const ctx = { progress: async () => undefined, partial: async () => undefined }
  const out: string[] = []
  for (const [kind, args] of [['prune', {}], ['cleanup', { mode: 'dry' }], ['cleanup', { mode: 'auto' }], ['selftest', { root: '/plug', version: '1.0.41', env: { sid: 's1' } }], ['export', { root: '/plug', version: '1.0.41' }], ['index', {}]] as const) {
    const r = await WORK[kind]!(h.host, ctx, args)
    expect([kind, typeof r.headline, typeof r.text]).toEqual([kind, 'string', 'string'])
    out.push(`${kind}: ${r.headline}`)
  }
  expect(out[5]).toContain('live threads')
  expect(out[1]).toContain('cleanup')
  expect(Object.keys(WORK).sort()).toEqual(['budget', 'check', 'cleanrun', 'cleanscan', 'cleanup', 'export', 'fix', 'index', 'prcheck', 'prune', 'selftest', 'worktrees'])
  // 1.0.43: the doctor's check and fix are jobs: the rows are in the result and in the pane's file
  const c = await WORK.check!(h.host, ctx, { root: '/plug', version: '1.0.43', session: { version: '1.0.43' } })
  expect([typeof c.headline, Array.isArray(c.rows), typeof c.text]).toEqual(['string', true, 'string'])
  expect(JSON.parse(String(h.files.get(`${L}/doctor-rows.json`))).rows).toEqual(c.rows)
  const f = await WORK.fix!(h.host, ctx, { root: '/plug', version: '1.0.43' })
  expect([typeof f.headline, Array.isArray(f.rows), typeof f.text]).toEqual(['string', true, 'string'])
})

test('review fixes: a typed order is not spent while a job runs; a timer does not restart a kind', async () => {
  const h = world()
  // busy: the message says the order is NOT used
  expect(await busyText(h.host)).toBeNull()
  await ask(h)
  expect(await busyText(h.host)).toContain('your order is not used')
  // two asks in flight: one job
  const h2 = world()
  const [a, b] = await Promise.all([ask(h2), ask(h2, { kind: 'cleanup', args: { mode: 'dry' }, key: 'dry' })]) // (1.0.66: kinds that write the same state)
  expect([a.started, b.started].filter(Boolean).length).toBe(1)
  expect(h2.calls.filter(c => c.argv[0] === 'sh').length).toBe(1)
  // backoff: the newest job of the kind failed 10 s ago: a timer-started ask does nothing
  const h3 = world()
  h3.files.set(jobFile('/h', 'j1'), JSON.stringify({ id: 'j1', kind: 'index', key: 'index', state: 'error', error: 'node too old', started: T0 - 20_000, finished: T0 - 10_000 }))
  const before = h3.calls.length
  const r = await askJob(h3.host, { root: '/plug', version: '1.0.41', kind: 'index', args: {}, key: 'index', reuse: false, backoffMs: 600_000 })
  expect(r.text).toContain('not started: the last index job (j1) failed')
  expect(h3.calls.length).toBe(before)
  h3.clock.t += 700_000
  expect((await askJob(h3.host, { root: '/plug', version: '1.0.41', kind: 'index', args: {}, key: 'index', reuse: false, backoffMs: 600_000 })).started).toBe(true)
  // a prune that finished after the analysis voids it (the list would name worktrees that are gone)
  const h4 = world()
  await doJob(h4, 'worktrees', { self: '/x', forge: false }, { key: '/x' })
  expect((await ask(h4)).fresh).toBe(true)
  await doJob(h4, 'prune', { self: '/x' }, { key: '' })
  expect((await ask(h4)).fresh).toBeUndefined()
  // a pid that is alive but a job older than its deadline plus the grace: over
  const old = { id: 'j1', kind: 'worktrees', state: 'running', pid: 55, started: T0 - 20 * 60_000, maxMinutes: 15 }
  expect(effective(old, T0, { alive: () => true })!.state).toBe('interrupted')
})

// 1.0.66 (field: a cleanrun read "starting" 16 min; pr-check and doctor check waited behind it)
const put = (h: any, j: any) => { h.host.alive = () => true; h.files.set(jobFile('/h', j.id), JSON.stringify(j)); h.files.set(pointerFile('/h'), JSON.stringify(pointerOf(j))) }
const clean: any = { id: 'j1', kind: 'cleanrun', state: 'running', pid: 55, beat: 20_000, started: T0, updated: T0, progress: { done: 0, total: 0 } }
const ok = async () => ({ headline: 'x', text: 'x' })
test('1.0.66: a read-only check runs beside a cleanup; a job that writes the same state waits, the message names the cancel', async () => {
  const h = world()
  put(h, clean)
  const pr = await ask(h, { kind: 'prcheck', args: { thread: 't1' }, key: 't1', reuse: false })
  expect(pr.text).toContain('started j2: PR check')
  expect((await ask(h, { kind: 'check', args: {}, key: '', reuse: false })).text).toContain('started j3: doctor check')
  const wt = await ask(h)
  expect(wt.text).toContain('job j1 (cleanrun) is still running: running; worktree analysis starts after it')
  expect(wt.text).toContain('to stop it: lean_doctor job j1 cancel')
  expect(await busyText(h.host)).toContain('lean_doctor job j1 cancel')
  // the runner side: a check takes no worktree lock; a fix shares it and refuses
  h.files.set(lockFile('/h', 'wt'), JSON.stringify({ id: 'j1', pid: 55, at: T0 }))
  const live = { ...h.host, alive: () => true }
  expect((await runJob(live, { home: '/h', id: 'j8', kind: 'check', pid: 8, work: ok })).state).toBe('done')
  expect((await runJob(live, { home: '/h', id: 'j9', kind: 'fix', pid: 9, work: ok })).error).toContain('another job runs (j1')
  // a locked job older than the newest 8 still blocks its group
  for (let i = 10; i < 20; i++) h.files.set(jobFile('/h', `j${i}`), JSON.stringify({ id: `j${i}`, kind: 'index', state: 'done', started: T0, finished: T0 }))
  expect((await ask(h)).text).toContain('job j1 (cleanrun) is still running')
})

test('1.0.66: a silent job (a laptop that slept) is not final: it blocks its group, can be cancelled, and its real end is told', async () => {
  const h = world()
  put(h, clean)
  h.clock.t = T0 + STALE_MS + 1_000
  const e = effective(clean, h.clock.t, { alive: () => true })!
  expect(e.state).toBe('running')
  expect(jobLine(e, h.clock.t)).toContain('job j1 cleanrun: no sign of life for 2 min')
  expect((await jobTick(h.host)).notices).toEqual([])
  expect((await ask(h)).text).toContain('is still running: no sign of life for 2 min')
  expect((await ask(h, { kind: 'prcheck', args: { thread: 't1' }, key: 't1', reuse: false })).started).toBe(true)
  // it wakes and ends: told although the pointer names the PR check that started meanwhile
  const done = { ...clean, state: 'done', finished: h.clock.t, result: { headline: 'removed 2', text: 'x' } }
  h.files.set(jobFile('/h', 'j1'), JSON.stringify(done))
  await noteEnded(h.host as any, '/h', done)
  expect((await jobTick(h.host)).notices.join()).toContain('job j1 cleanrun: finished in 2 min (removed 2)')
  expect((await jobTick(h.host)).notices).toEqual([]) // once
})

test('1.0.66: two jobs that end together are both told (jobs/ended.json, not the one pointer)', async () => {
  const h = world()
  const live = { ...h.host, alive: () => true }
  await runJob(live, { home: '/h', id: 'j1', kind: 'prcheck', pid: 1, work: async () => ({ headline: 'PR open', text: 'x' }) })
  await runJob(live, { home: '/h', id: 'j2', kind: 'cleanrun', pid: 2, work: async () => ({ headline: 'removed 1', text: 'x' }) })
  await startJob(live, { home: '/h', root: '/plug', kind: 'worktrees' }) // (the next start replaces the pointer)
  const n = (await jobTick(h.host)).notices.join('\n')
  expect(n).toContain('job j1 prcheck: finished')
  expect(n).toContain('job j2 cleanrun: finished')
})

test('1.0.66: cancel: frees the locks only when the runner is gone; else the runner ends itself at its next write', async () => {
  const h = world()
  put(h, clean)
  h.files.set(lockFile('/h', 'wt'), JSON.stringify({ id: 'j1', pid: 55, at: T0 }))
  let up = true
  h.exec.handler = argv => (argv[0] === 'ps' ? (up ? { exitCode: 0, stdout: 'node /plug/scripts/job.mjs cleanrun j1 --home /h\n' } : { exitCode: 1, stdout: '' }) : argv[0] === 'kill' ? ((up = false), { exitCode: 0, stdout: '' }) : { exitCode: 0, stdout: '' })
  const out = await jobAction(h.host, 'j1 cancel')
  expect(h.calls.map(c => c.argv.join(' '))).toEqual(expect.arrayContaining(['ps -ww -o command= -p 55', 'pkill -TERM -P 55', 'kill -TERM 55']))
  expect(out).toContain('cancelled by you (lean_doctor job j1 cancel); its process 55 is gone')
  expect(JSON.parse(h.files.get(pointerFile('/h'))!).state).toBe('error')
  expect(h.files.has(lockFile('/h', 'wt'))).toBe(false)
  expect(await jobAction(h.host, 'j1 cancel')).toContain('not running (error): nothing to cancel')
  expect(await jobAction(h.host, 'j1 later')).toContain('"j3 cancel"')
  // a runner that cannot be checked keeps its locks; it reads the mark
  const h2 = world()
  const host2 = { ...h2.host, alive: () => true }
  let step: () => Promise<void> = async () => {}
  const run = runJob(host2, { home: '/h', id: 'j1', kind: 'cleanrun', pid: 55, work: ctx => new Promise<any>(() => { step = () => ctx.progress(1, 2) }) })
  await new Promise(r => (globalThis as any).setTimeout(r, 5))
  expect(await jobAction(host2 as any, 'j1 cancel')).toContain('could not be checked')
  expect(h2.files.has(lockFile('/h', 'wt'))).toBe(true)
  h2.clock.t += 2_000
  await step()
  expect((await run).error).toContain('cancelled by you')
  expect(JSON.parse(h2.files.get(jobFile('/h', 'j1'))!).state).toBe('error')
  expect(h2.files.has(lockFile('/h', 'wt'))).toBe(false)
})

test('1.0.66: the first progress of a job is written at once (a long first step never reads "starting")', async () => {
  const h = world()
  await startJob({ ...h.host, alive: () => true }, { home: '/h', root: '/plug', kind: 'cleanrun' })
  let seen = ''
  await runJob({ ...h.host, alive: () => true }, { home: '/h', id: 'j1', kind: 'cleanrun', pid: 7, work: async ctx => { await ctx.progress(0, 1); seen = jobLine(JSON.parse(h.files.get(pointerFile('/h'))!), T0); return { headline: 'x', text: 'x' } } })
  expect(seen).toContain('job j1 cleanrun: 0 of 1')
})
