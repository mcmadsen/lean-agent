// threads.cwd: folder (default, unchanged) | worktree (the session starts inside its own registered, trusted worktree). Canned input, synthetic ids.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { resolveRole } from './role'
import { leanThread, resetLocks, threadClaudeMd } from './threads'
import { resumeArgv } from './threadargv'

const SID = '11111111-2222-3333-4444-555555555555'
const ROOT = '/p'
const FOLDER = '/h/.lean-agent/threads/t1'
const WT = '/h/.lean-agent/worktrees/app/t1-fix-login'

function setup(cwd?: 'worktree' | 'folder') {
  resetLocks()
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/config.json', JSON.stringify({ handover: { mode: 'full' }, ...(cwd ? { threads: { cwd } } : {}) }))
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}} {{title}}\n- A repository change goes in a worktree under {{lean}}/worktrees/{{project}}/, never the user\'s checkout.\n')
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app' } }))
  const state = { rows: [] as any[] }
  h.claude.handler = (a: string[]) => {
    if (a[0] === '--bg') return { exitCode: 0, stdout: `started ${SID}\n` }
    if (a[0] === 'agents' && a[1] === '--json') return { exitCode: 0, stdout: JSON.stringify(state.rows) }
    return { exitCode: 0, stdout: '' }
  }
  h.git.handler = a => {
    const s = a.join(' ')
    if (s.includes('worktree add')) {
      h.files.set(`${a[a.indexOf('add') + 1]}/.git`, 'gitdir: /r/app/.git/worktrees/x') // the worktree "exists" once a file sits in it
      return { exitCode: 0, stdout: '' }
    }
    if (s.includes('--show-toplevel')) return { exitCode: 0, stdout: a[1] + '\n' }
    if (s.includes('--git-common-dir')) return { exitCode: 0, stdout: '/r/app/.git\n' }
    if (s.includes('symbolic-ref') && s.includes('refs/remotes/origin/HEAD')) return { exitCode: 1, stdout: '' }
    if (s.includes('symbolic-ref')) return { exitCode: 0, stdout: 't1-fix-login\n' }
    return { exitCode: 1, stdout: '' }
  }
  const call = (i: any) => leanThread(h.host, ROOT, i)
  const start = () => h.calls.find(c => c.argv[0] === 'claude' && c.argv[1] === '--bg')!
  return { h, state, call, start }
}
const NEW = { action: 'new', title: 'fix login', text: 'fix the login bug', project: 'app' }

test('threads.cwd unset: the start is exactly as before (cwd = thread folder, no setting-sources, the connectors --settings, no worktree)', async () => {
  const s = setup()
  expect((await s.call(NEW)).ok).toBe(true)
  const c = s.start()
  expect(c.cwd).toBe(FOLDER)
  expect(c.argv).not.toContain('--setting-sources')
  expect(c.argv).not.toContain('--append-system-prompt')
  expect(JSON.parse(c.argv[c.argv.indexOf('--settings') + 1]!).env).toBeTruthy()
  expect(JSON.parse(s.h.files.get(`${FOLDER}/thread.json`)!).wt).toBeUndefined()
  expect(s.h.calls.some(x => x.argv[0] === 'git' && x.argv.includes('add'))).toBe(false)
  expect(s.h.claudeCalls()[0]!.at(-1)).toBe('fix the login bug') // the prompt is the brief, unchanged
})

test('threads.cwd folder (explicit) is the same start', async () => {
  const s = setup('folder')
  await s.call(NEW)
  expect(s.start().cwd).toBe(FOLDER)
  expect(s.start().argv).not.toContain('--setting-sources')
})

test('threads.cwd worktree: cwd = the worktree, --setting-sources user, --settings into the thread folder, nothing written into the worktree, trusted, recorded', async () => {
  const s = setup('worktree')
  const r = await s.call(NEW)
  expect(r.ok).toBe(true)
  const c = s.start()
  expect(c.cwd).toBe(WT)
  const a = c.argv
  expect(a.slice(a.indexOf('--setting-sources'), a.indexOf('--setting-sources') + 2)).toEqual(['--setting-sources', 'user'])
  expect(a.filter(x => x === '--settings')).toHaveLength(1) // one settings file, not the connectors JSON as well
  expect(a[a.indexOf('--settings') + 1]).toBe(`${FOLDER}/.claude/settings.json`)
  expect(a).not.toContain('--strict-mcp-config')
  expect(a[a.indexOf('--append-system-prompt') + 1]).toContain('# t1 fix login') // the guide no folder CLAUDE.md delivers
  expect(a[a.indexOf('--append-system-prompt') + 1]).toContain('do not create another worktree')
  expect(a[a.indexOf('--append-system-prompt') + 1]).not.toContain('worktree add')
  expect(a.at(-1)).toContain('already created, registered and trusted')
  expect(a.at(-1)).toContain('fix the login bug')
  // the repo stays clean: no write under the worktree except what git itself made
  expect(s.h.writes.filter(p => p.startsWith(WT + '/'))).toEqual([])
  expect(s.h.files.has(`${WT}/.claude/settings.json`)).toBe(false)
  expect(s.h.files.has(`${FOLDER}/.claude/settings.json`)).toBe(true)
  // git made it from the project's repo; registered to t1; trusted (only this one); recorded before the session existed
  expect(s.h.calls.some(x => x.argv[0] === 'git' && x.argv.join(' ').includes(`-C /r/app worktree add ${WT} -b t1-fix-login HEAD`))).toBe(true)
  expect(JSON.parse(s.h.files.get('/h/.lean-agent/worktrees.json')!)['app/t1-fix-login']).toMatchObject({ path: WT, thread: 't1' })
  expect(Object.keys(JSON.parse(s.h.files.get('/h/.claude.json')!).projects)).toContain(WT)
  const t = JSON.parse(s.h.files.get(`${FOLDER}/thread.json`)!)
  expect([t.wt, t.wtBranch, t.sid]).toEqual([WT, 't1-fix-login', SID])
})

test('the thread guide in worktree mode names the worktree and no longer says to make one', async () => {
  const s = setup()
  const md = await threadClaudeMd(s.h.host, ROOT, 't1', 'x', 'app', undefined, null, false, { wt: WT, branch: 'b', folder: FOLDER })
  expect(md).toContain(`Your working folder IS your git worktree ${WT}`)
  expect(md).not.toContain('A repository change goes in a worktree')
  expect(await threadClaudeMd(s.h.host, ROOT, 't1', 'x', 'app')).toContain('A repository change goes in a worktree under')
})

test('worktree mode without a usable project starts in the thread folder and says why', async () => {
  const s = setup('worktree')
  const r = await s.call({ action: 'new', title: 'no project', text: 'brief' })
  expect(r.ok).toBe(true)
  expect(s.start().cwd).toBe(FOLDER)
  expect(s.start().argv).not.toContain('--setting-sources')
  expect(r.text).toContain('started in the thread folder')
})

test('role: a session in the thread\'s registered worktree is that thread; any other folder stays plain', async () => {
  const s = setup('worktree')
  await s.call(NEW)
  const role = (cwd: string, sid = 'unknown-sid') => resolveRole(s.h.host, { cwd, sid })
  expect(await role(WT)).toEqual({ kind: 'thread', id: 't1' }) // from its first prompt, whatever its id
  expect(await role(`${WT}/src/deep`)).toEqual({ kind: 'thread', id: 't1' })
  expect(await role('/h/.lean-agent/worktrees/app/other')).toEqual({ kind: 'plain' }) // unregistered worktree
  expect(await role('/h/.lean-agent/worktrees/app/t1-fix-login-2')).toEqual({ kind: 'plain' }) // a sibling folder is not inside it
  expect(await role('/r/app')).toEqual({ kind: 'plain' }) // the user's checkout
  expect(await role('/elsewhere')).toEqual({ kind: 'plain' })
  // a registered entry whose thread.json does not name it as `wt` (an adopted worktree), a shared one and a closed thread: plain
  const reg = JSON.parse(s.h.files.get('/h/.lean-agent/worktrees.json')!)
  const file = `${FOLDER}/thread.json`
  const rec = JSON.parse(s.h.files.get(file)!)
  s.h.files.set(file, JSON.stringify({ ...rec, wt: undefined }))
  expect(await role(WT)).toEqual({ kind: 'plain' })
  s.h.files.set(file, JSON.stringify({ ...rec, state: 'closed' }))
  expect(await role(WT)).toEqual({ kind: 'plain' })
  s.h.files.set(file, JSON.stringify(rec))
  s.h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ 'app/t1-fix-login': { ...reg['app/t1-fix-login'], shared: true } }))
  expect(await role(WT)).toEqual({ kind: 'plain' })
  // an entry that points outside ~/.lean-agent/worktrees never makes a thread
  s.h.files.set('/h/.lean-agent/worktrees.json', JSON.stringify({ 'app/x': { path: '/r/app', thread: 't1' } }))
  s.h.files.set(file, JSON.stringify({ ...rec, wt: '/r/app' }))
  expect(await role('/r/app')).toEqual({ kind: 'plain' })
})

test('a resume of a worktree thread is the full session id and no other flag', async () => {
  const s = setup('worktree')
  await s.call(NEW)
  s.state.rows = [{ sessionId: SID, name: 't1 · fix login', cwd: WT, status: 'done', startedAt: 1 }]
  s.h.clock.t += 60_000
  await s.call({ action: 'send', tN: 't1', text: 'one' })
  const r = s.h.claudeCalls().find(a => a.includes('--resume'))!
  expect(r.slice(0, 4)).toEqual(resumeArgv(SID, '').slice(1, 5))
  expect(r.filter(x => x.startsWith('-') && x !== '--resume' && x !== '--bg' && x !== '--')).toEqual([])
})

test('a restart whose worktree is no longer registered to the thread starts in the thread folder and says so', async () => {
  const s = setup('worktree')
  await s.call(NEW)
  s.h.files.set('/h/.lean-agent/worktrees.json', '{}')
  s.state.rows = [{ sessionId: SID, name: 't1 · fix login', cwd: WT, status: 'done', startedAt: 1, pid: 0 }]
  s.h.clock.t += 60_000
  const n = s.h.calls.length
  const r = await s.call({ action: 'restart', tN: 't1', text: 'again' })
  const c = s.h.calls.slice(n).find(x => x.argv[0] === 'claude' && x.argv[1] === '--bg')!
  expect(r.ok).toBe(true)
  expect(c.cwd).toBe(FOLDER)
  expect(c.argv).not.toContain('--setting-sources')
  expect(r.text).toContain('no longer registered')
})
