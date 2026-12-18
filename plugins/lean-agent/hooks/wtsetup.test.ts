// hooks.worktreeCreated (wtsetup.ts): an ADOPTED script run after a worktree is made or adopted, with a minimal environment, never retried; the thread is told.
// Canned input, synthetic names (proj-a, wt-setup).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { DEFAULT_PATH } from '../scripts/schedule-core.mjs'
import { afterWorktree, doctorRows, envArgv, isApproved, lineOf, readCfg, recordApproval, tailOf, verdictOf } from './wtsetup'
import type { Deps, Found, SetupRec } from './wtsetup'
import { approvedSetup, setupAfter, lineForStart, realDeps, setSetupDeps } from './wtsetupglue'
import { registerOwn } from './worktreereg'

const SHA = 'a'.repeat(64)
const SHA2 = 'b'.repeat(64)
const WT = '/h/.lean-agent/worktrees/proj-a/t1-fix'
const CFG = { hooks: { worktreeCreated: { 'proj-a': 'wt-setup' }, worktreeCreatedEnv: { API_BASE: 'http://x' } } }

type Run = { argv: string[]; init: any }
function world(o: { sha?: string; found?: Found; out?: { exitCode: number; stdout: string; stderr?: string } | 'throw-timeout'; cfg?: unknown } = {}) {
  const f = fakeHost(null)
  const h = f.host
  f.files.set('/h/.lean-agent/config.json', JSON.stringify(o.cfg ?? CFG))
  const runs: Run[] = []
  const asked: unknown[] = []
  const saved: SetupRec[] = []
  const real = h.process.run
  h.process.run = async (argv: string[], init?: any) => {
    if (argv[0] !== 'env') return real(argv, init)
    runs.push({ argv, init })
    if (o.out === 'throw-timeout') throw new Error('timed out')
    return { stderr: '', ...(o.out ?? { exitCode: 0, stdout: 'installing\nSUMMARY: OK\n' }) }
  }
  h.env.get = async (n: string) => ({ PATH: '/usr/bin', HOME: '/h', LANG: 'C', TZ: 'UTC', GITHUB_TOKEN: 'ghp_secret', AZURE_DEVOPS_EXT_PAT: 'pat-secret' } as Record<string, string>)[n]
  const deps: Deps = {
    lookup: async () => o.found ?? { ok: true, name: 'wt-setup', sha: o.sha ?? SHA, argv: ['bash', '/h/.lean-agent/proj-a/scripts/wt-setup/run'] },
    ask: async (_h, x) => void asked.push(x),
    save: async (_h, _p, rec) => void saved.push(rec),
  }
  return { h, f, deps, runs, asked, saved }
}
const go = (w: ReturnType<typeof world>, event: 'create' | 'register' | 'open' = 'create') => afterWorktree(w.h, w.deps, { project: 'proj-a', path: WT, thread: 't1', event })

test('config: per project, default timeout 10 min, only the user-set variables', () => {
  expect(readCfg(CFG, 'proj-a')).toEqual({ script: 'wt-setup', timeoutMs: 600_000, env: { API_BASE: 'http://x' } })
  expect(readCfg(CFG, 'proj-b').script).toBe('')
  expect(readCfg({ 'hooks.worktreeCreated': { '*': 'any' }, 'hooks.worktreeCreatedTimeoutMin': 3, 'hooks.worktreeCreatedEnv': { PATH: 'x', HOME: '/y', 'bad name': '1', OK_1: '2' } }, 'proj-z')).toEqual({ script: 'any', timeoutMs: 180_000, env: { PATH: 'x', OK_1: '2' } })
})

test('verdict: only exit 0 with a last line SUMMARY: OK is ok; FAILED, other text, non-zero and a timeout are failed', () => {
  expect(verdictOf({ exit: 0, stdout: 'x\nSUMMARY: OK\n\n' }).state).toBe('ok')
  expect(verdictOf({ exit: 0, stdout: 'SUMMARY: FAILED\n' })).toEqual({ state: 'failed', why: 'the script said SUMMARY: FAILED' })
  expect(verdictOf({ exit: 0, stdout: 'SUMMARY: OK\ndone\n' }).state).toBe('failed')
  expect(verdictOf({ exit: 0, stdout: '' }).state).toBe('failed')
  expect(verdictOf({ exit: 2, stdout: 'SUMMARY: OK\n' })).toEqual({ state: 'failed', why: 'exit 2' })
  expect(verdictOf({ exit: 0, stdout: 'SUMMARY: OK\n', timedOut: true })).toEqual({ state: 'failed', why: 'timed out' })
})

test('minimal environment: env -i with PATH, HOME, LANG, TZ and the config variables; a secret of the parent never reaches the script', async () => {
  const w = world()
  const argv = await envArgv(w.h, { API_BASE: 'http://x' })
  expect(argv).toEqual(['env', '-i', `PATH=${DEFAULT_PATH}`, 'HOME=/h', 'LANG=C', 'TZ=UTC', 'API_BASE=http://x'])
  expect(argv.join(' ')).not.toContain('secret')
})

test('1.0.58: worktreeCreatedEnv PATH, $PATH (1.0.59: the default base), absolute dirs only', async () => {
  const w = world()
  const argv = await envArgv(w.h, { PATH: '/opt/tools/bin:$PATH', API_BASE: 'http://x' })
  expect(argv).toEqual(['env', '-i', `PATH=/opt/tools/bin:${DEFAULT_PATH}`, 'HOME=/h', 'LANG=C', 'TZ=UTC', 'API_BASE=http://x'])
  expect((await envArgv(w.h, { PATH: '/only' })).filter(a => a.startsWith('PATH='))).toEqual(['PATH=/only'])
  w.h.env.get = async () => undefined // no inherited PATH: the default, no empty entry (= the cwd, the fresh worktree)
  expect((await envArgv(w.h, { PATH: '/opt/bin:$PATH' })).filter(a => a.startsWith('PATH='))).toEqual([`PATH=/opt/bin:${DEFAULT_PATH}`])
  for (const p of ['', ':', '$PATH', 'bin:.']) expect((await envArgv(w.h, { PATH: p })).filter(a => a.startsWith('PATH='))).toEqual([`PATH=${DEFAULT_PATH}`]) // nothing absolute left: the default
  expect((await envArgv(w.h, { PATH: 'bin:.:/opt/x' })).filter(a => a.startsWith('PATH='))).toEqual(['PATH=/opt/x'])
})

test('1.0.58: a command not found names the PATH fix', async () => {
  for (const [code, out] of [[127, 'env: python3: No such file or directory'], [1, 'setup.sh: line 3: pnpm: command not found'], [2, 'sh: 1: pnpm: not found']] as const) {
    const w = world({ out: { exitCode: code, stdout: '', stderr: out } })
    await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
    const r = await go(w)
    expect(r.state).toBe('failed')
    expect(r.line).toContain(`exit ${code}; command not found: ${code === 127 ? 'python3' : 'pnpm'} with PATH=${DEFAULT_PATH}: set hooks.worktreeCreatedEnv {"PATH": "<dirs>:$PATH"}`)
    expect(w.saved.at(-1)!.why).toContain('hooks.worktreeCreatedEnv')
    expect(String(w.f.files.get('/h/.lean-agent/notices/wtsetup-t1.txt'))).toContain('hooks.worktreeCreatedEnv')
  }
  for (const [code, stderr] of [[1, 'tests failed'], [1, "cp: cannot stat 'x.json': No such file or directory"], [126, 'x.sh: Permission denied'], [1, 'error: module not found']] as const) { // not a command lookup
    const w = world({ out: { exitCode: code, stdout: '', stderr } })
    await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
    expect((await go(w)).line).not.toContain('worktreeCreatedEnv')
  }
})

test('first run of an adopted version asks the desk once and is pending; nothing runs', async () => {
  const w = world()
  const r = await go(w)
  expect(r.state).toBe('pending')
  expect(r.line).toContain('worktree setup: pending')
  expect(w.runs.length).toBe(0)
  expect(w.asked).toEqual([{ project: 'proj-a', script: 'wt-setup', sha: SHA }])
  await go(w, 'open')
  expect(w.asked.length).toBe(1)
  expect(w.saved[0]!.state).toBe('pending')
})

test('approved: runs once in the worktree with --worktree <dir>, the minimal env and the timeout; OK is told to the thread and recorded', async () => {
  const w = world()
  await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
  expect(await isApproved(w.h, 'proj-a', 'wt-setup', SHA)).toBe(true)
  const r = await go(w)
  expect(r).toEqual({ state: 'ok', line: 'worktree setup: OK' })
  expect(w.runs.length).toBe(1)
  const { argv, init } = w.runs[0]!
  expect(argv.slice(0, 7)).toEqual(['env', '-i', `PATH=${DEFAULT_PATH}`, 'HOME=/h', 'LANG=C', 'TZ=UTC', 'API_BASE=http://x'])
  expect(argv.slice(7)).toEqual(['bash', '/h/.lean-agent/proj-a/scripts/wt-setup/run', '--worktree', WT])
  expect(argv.join(' ')).not.toContain('secret')
  expect(init.cwd).toBe(WT)
  expect(init.timeoutMs).toBe(600_000)
  expect(w.saved.at(-1)!.state).toBe('ok')
  expect(w.asked.length).toBe(0)
})

test('a changed adopted version asks again; the old yes does not cover it', async () => {
  const w = world()
  await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
  expect(await isApproved(w.h, 'proj-a', 'wt-setup', SHA2)).toBe(false)
  const w2 = { ...w, deps: { ...w.deps, lookup: async () => ({ ok: true as const, name: 'wt-setup', sha: SHA2, argv: ['sh', '/x'] }) } }
  const r = await go(w2)
  expect(r.state).toBe('pending')
  expect(w.asked).toEqual([{ project: 'proj-a', script: 'wt-setup', sha: SHA2 }])
  expect(w.runs.length).toBe(0)
})

test('FAILED (last line, exit code or timeout): the thread gets the tail and the rule, one desk notice, no retry', async () => {
  for (const out of [{ exitCode: 0, stdout: 'build broke\nSUMMARY: FAILED\n' }, { exitCode: 3, stdout: 'boom\n', stderr: 'pnpm: not found' }, 'throw-timeout' as const]) {
    const w = world({ out })
    await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
    const r = await go(w)
    expect(r.state).toBe('failed')
    expect(r.line).toContain('worktree setup: FAILED')
    expect(r.line).toContain('do not report lint, test or build as passed')
    expect(w.runs.length).toBe(1) // never retried
    expect(w.saved.at(-1)!.state).toBe('failed')
    expect(String(w.f.files.get('/h/.lean-agent/notices/wtsetup-t1.txt'))).toContain('FAILED')
  }
})

test('only an adopted script: a name that is not adopted is refused, naming how to adopt it; nothing runs', async () => {
  const w = world({ found: { ok: false, why: 'wt-setup is not an adopted script of proj-a: only an adopted script can be the worktree hook (lean_script list; propose, audit, then the desk\'s decide adopt)' } })
  const r = await go(w)
  expect(r.state).toBe('failed')
  expect(r.line).toContain('not an adopted script')
  expect(w.runs.length).toBe(0)
})

test('no script set for the project: nothing happens, nothing is told', async () => {
  const w = world({ cfg: {} })
  expect(await go(w)).toEqual({ state: 'none', line: '' })
  expect(w.runs.length + w.saved.length).toBe(0)
})

test('the tail is capped and the lines are short; doctor shows the setting and the last result', () => {
  expect(tailOf('x'.repeat(5000)).length).toBeLessThanOrEqual(1501)
  expect(lineOf({ state: 'ok', script: 's', sha: '', ts: 0, event: 'create' })).toBe('worktree setup: OK')
  const rows = doctorRows(CFG, ['proj-a', 'proj-b'], [{ path: WT, project: 'proj-a', rec: { state: 'failed', script: 'wt-setup', sha: SHA, ts: 1, event: 'create', why: 'exit 3' } }])
  expect(rows[0]).toContain('hooks.worktreeCreated proj-a: wt-setup')
  expect(rows[1]).toContain('FIX  worktree setup failed')
})

// (the source side of this is in skills-contract.test.sh)
test('registerOwn runs the setup through the registered lookup and returns its line', async () => {
  const w = world()
  w.f.files.set('/h/.lean-agent/projects.json', JSON.stringify({ 'proj-a': { path: '/r/app' } }))
  w.f.files.set(`${WT}/.git`, 'gitdir: x')
  w.f.git.handler = a => {
    const s = a.join(' ')
    if (s.includes('--show-toplevel')) return { exitCode: 0, stdout: a[1] + '\n' }
    if (s.includes('--git-common-dir')) return { exitCode: 0, stdout: '/r/app/.git\n' }
    if (s.includes('symbolic-ref')) return { exitCode: 0, stdout: 't1-fix\n' }
    return { exitCode: 1, stdout: '' }
  }
  await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
  const was = realDeps.lookup
  setSetupDeps({ lookup: w.deps.lookup })
  try {
    const r = await registerOwn(w.h, '/h', { project: 'proj-a', path: WT, thread: 't1', made: true })
    expect(r).toMatchObject({ ok: true, setup: 'worktree setup: OK' })
    expect(w.runs.length).toBe(1)
    expect(await lineForStart(w.h, { project: 'proj-a', path: WT, thread: 't1' }, w.deps)).toBe('worktree setup: OK')
    expect(w.runs.length).toBe(1)
  } finally {
    setSetupDeps({ lookup: was })
  }
})

test('setupAfter / lineForStart: a worktree just made is told once at the start; a reopen runs the script again', async () => {
  const w = world()
  await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
  const line = await setupAfter(w.h, { project: 'proj-a', path: WT, thread: 't1', event: 'create' }, w.deps)
  expect(line).toBe('worktree setup: OK')
  expect(await lineForStart(w.h, { project: 'proj-a', path: WT, thread: 't1' }, w.deps)).toBe('worktree setup: OK')
  expect(w.runs.length).toBe(1)
  expect(await lineForStart(w.h, { project: 'proj-a', path: WT, thread: 't1' }, w.deps)).toBe('worktree setup: OK')
  expect(w.runs.length).toBe(2)
})

test('the desk is asked again when the ask failed, or its request is no longer open (denied, expired, withdrawn); not while it waits', async () => {
  const w = world()
  let fail = true
  const open = new Set<string>()
  let n = 0
  const deps: Deps = { ...w.deps, ask: async (_h, x) => { if (fail) throw new Error('refused'); w.asked.push(x); const id = `a${++n}`; open.add(id); return id }, open: async (_h, id) => open.has(id) }
  const run = () => afterWorktree(w.h, deps, { project: 'proj-a', path: WT, thread: 't1', event: 'open' })
  expect((await run()).state).toBe('pending')
  expect(w.asked.length).toBe(0)
  fail = false
  await run()
  expect(w.asked.length).toBe(1)
  await run()
  expect(w.asked.length).toBe(1) // still open: not asked twice
  open.clear() // denied / expired / withdrawn
  expect((await run()).state).toBe('pending')
  expect(w.asked.length).toBe(2)
})

test('no key to sign the yes: nothing is recorded, approvedSetup does not report approved and runs nothing', async () => {
  const w = world()
  const set = w.h.store.set
  w.h.store.set = async (k: string, v: unknown) => { if (/^wtsetup\.ok:|key/i.test(k)) throw new Error('no store'); return set(k, v) }
  const r = await approvedSetup(w.h, { project: 'proj-a', script: 'wt-setup', sha: SHA }, w.deps)
  expect(r.ok).toBe(false)
  expect(r.text).toContain('could not be recorded')
  expect(await isApproved(w.h, 'proj-a', 'wt-setup', SHA)).toBe(false)
  expect(w.runs.length).toBe(0)
})

test('after the desk\'s yes each waiting worktree runs and its thread is told the line; without a teller a notice names the thread', async () => {
  for (const withTell of [true, false]) {
    const w = world()
    w.f.files.set('/h/.lean-agent/projects.json', JSON.stringify({ 'proj-a': { path: '/r/app' } }))
    w.f.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ 'proj-a/t1': { path: WT, repo: '/r/app', thread: 't1', setup: { state: 'pending', script: 'wt-setup', sha: SHA, ts: 1, event: 'create' } } }))
    const told: [string, string][] = []
    const r = await approvedSetup(w.h, { project: 'proj-a', script: 'wt-setup', sha: SHA }, w.deps, withTell ? async (t, x) => void told.push([t, x]) : undefined)
    expect(r.ok).toBe(true)
    expect(r.text).toContain('ran it in 1 waiting worktree (t1: ok)')
    expect(w.runs.length).toBe(1)
    if (withTell) {
      expect(told.length).toBe(1)
      expect(told[0]![0]).toBe('t1')
      expect(told[0]![1]).toContain('worktree setup: OK')
    } else expect(String(w.f.files.get('/h/.lean-agent/notices/wtsetup-told-t1.txt'))).toContain('t1: worktree setup: OK')
  }
})

test('a start runs the script again only when the last result was not OK or the version changed, and never twice at once', async () => {
  const w = world()
  await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
  let last: SetupRec | null = { state: 'ok', script: 'wt-setup', sha: SHA, ts: 1, event: 'create' }
  const deps: Deps = { ...w.deps, last: async () => last }
  const start = () => lineForStart(w.h, { project: 'proj-a', path: WT, thread: 't1' }, deps)
  expect(await start()).toBe('worktree setup: OK')
  expect(w.runs.length).toBe(0)
  last = { ...last!, sha: SHA2 }
  await start()
  expect(w.runs.length).toBe(1)
  last = { ...last!, sha: SHA, state: 'failed' }
  const both = await Promise.all([start(), start()])
  expect(both).toEqual(['worktree setup: OK', 'worktree setup: OK'])
  expect(w.runs.length).toBe(2)
})
