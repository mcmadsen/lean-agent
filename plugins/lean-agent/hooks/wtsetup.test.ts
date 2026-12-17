// hooks.worktreeCreated (wtsetup.ts): an ADOPTED script run after a worktree is made or adopted, as a script with a minimal environment, never retried; the thread is told the result.
// Canned input, synthetic names (proj-a, wt-setup).
import { expect, test } from 'claude-code/testing'
import { readFileSync, readdirSync } from 'node:fs'
import { fakeHost } from './fake'
import { afterWorktree, doctorRows, envArgv, isApproved, lineOf, readCfg, recordApproval, tailOf, verdictOf } from './wtsetup'
import type { Deps, Found, SetupRec } from './wtsetup'
import { setupAfter, lineForStart } from './wtsetupglue'

const SHA = 'a'.repeat(64)
const SHA2 = 'b'.repeat(64)
const WT = '/h/.lean-agent/worktrees/proj-a/t1-fix'
const CFG = { hooks: { worktreeCreated: { 'proj-a': 'wt-setup' }, worktreeCreatedEnv: { API_BASE: 'http://x' } } }

type Run = { argv: string[]; init: any }
function world(o: { sha?: string; found?: Found; out?: { exitCode: number; stdout: string; stderr?: string } | 'throw-timeout'; cfg?: unknown } = {}) {
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/config.json', JSON.stringify(o.cfg ?? CFG))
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
  return { h, deps, runs, asked, saved }
}
const go = (w: ReturnType<typeof world>, event: 'create' | 'register' | 'open' = 'create') => afterWorktree(w.h, w.deps, { project: 'proj-a', path: WT, thread: 't1', event })

test('config: per project, default timeout 10 min, only the user-set variables', () => {
  expect(readCfg(CFG, 'proj-a')).toEqual({ script: 'wt-setup', timeoutMs: 600_000, env: { API_BASE: 'http://x' } })
  expect(readCfg(CFG, 'proj-b').script).toBe('')
  expect(readCfg({ 'hooks.worktreeCreated': { '*': 'any' }, 'hooks.worktreeCreatedTimeoutMin': 3, 'hooks.worktreeCreatedEnv': { PATH: 'x', 'bad name': '1', OK_1: '2' } }, 'proj-z')).toEqual({ script: 'any', timeoutMs: 180_000, env: { OK_1: '2' } })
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
  expect(argv).toEqual(['env', '-i', 'PATH=/usr/bin', 'HOME=/h', 'LANG=C', 'TZ=UTC', 'API_BASE=http://x'])
  expect(argv.join(' ')).not.toContain('secret')
})

test('first run of an adopted version asks the desk once and is pending; nothing runs', async () => {
  const w = world()
  const r = await go(w)
  expect(r.state).toBe('pending')
  expect(r.line).toContain('worktree setup: pending')
  expect(w.runs.length).toBe(0)
  expect(w.asked).toEqual([{ project: 'proj-a', script: 'wt-setup', sha: SHA }])
  await go(w, 'open')
  expect(w.asked.length).toBe(1) // asked once per version, not on every event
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
  expect(argv.slice(0, 7)).toEqual(['env', '-i', 'PATH=/usr/bin', 'HOME=/h', 'LANG=C', 'TZ=UTC', 'API_BASE=http://x'])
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
    expect(String(w.h.files.get('/h/.lean-agent/notices/wtsetup-t1.txt'))).toContain('FAILED')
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

test('every creation path calls the one helper: only threadwt.ts runs `git worktree add`, it registers through registerOwn, registerOwn runs the setup, and a thread start / reopen asks for the line', () => {
  const dir = new URL('.', import.meta.url).pathname
  const src = (f: string) => readFileSync(dir + f, 'utf8')
  const adders = readdirSync(dir).filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f) && /'worktree',\s*'add'/.test(src(f)))
  expect(adders).toEqual(['threadwt.ts'])
  expect(src('threadwt.ts')).toContain('registerOwn(')
  expect(src('worktreereg.ts')).toMatch(/export async function registerOwn[\s\S]*setupAfter/)
  expect(src('delivery.ts')).toContain('registerOwn(h, home') // lean_worktree register
  expect(src('threads.ts')).toContain('lineForStart(')
  // no other module writes a registry entry for a new worktree without registerOwn/registerWorktree: the desk's push adopts through registerWorktree (an existing branch, not a creation)
  expect(readdirSync(dir).filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f) && /worktree', 'add'|worktree add \$\{|'worktree add'/.test(src(f)) && f !== 'threadwt.ts')).toEqual([])
})

test('setupAfter / lineForStart: a worktree just made is told once at the start; a reopen runs the script again', async () => {
  const w = world()
  await recordApproval(w.h, 'proj-a', 'wt-setup', SHA)
  const line = await setupAfter(w.h, { project: 'proj-a', path: WT, thread: 't1', event: 'create' }, w.deps)
  expect(line).toBe('worktree setup: OK')
  expect(await lineForStart(w.h, { project: 'proj-a', path: WT, thread: 't1' }, w.deps)).toBe('worktree setup: OK')
  expect(w.runs.length).toBe(1) // the start after the creation did not run it again
  expect(await lineForStart(w.h, { project: 'proj-a', path: WT, thread: 't1' }, w.deps)).toBe('worktree setup: OK')
  expect(w.runs.length).toBe(2) // a reopen: idempotent, runs again
})
