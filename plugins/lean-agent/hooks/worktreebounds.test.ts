// The bounds of the worktree analysis (heavy.ts: a timeout per command, 40 worktrees per call, a 5-minute cache, never from the pane's refresh), the orphan
// folders under ~/.lean-agent/worktrees, their removal behind the typed-order gate, and the size warning (worktreespace.ts).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { check } from './doctor'
import { doJob } from './jobfake'
import { staleEntriesCapped } from './worktreereg'
import { recordHumanPrompt } from './humanprompts'
import { ANALYSE_CAP, DU_MS, GIT_MS, clearHeavyCache } from './heavy'
import { analyseWorktrees, pruneDryRun, pruneInfoRow, pruneWorktreesFix, worktreesStep } from './worktreeprune'
import { findOrphans, gitdirOf, readSpace, refreshSpace, removeOrphan, spaceRows } from './worktreespace'

const DAY = 86_400_000
const NOW = 100 * DAY
const SHA = '1234567890abcdef1234567890abcdef12345678'
const L = '/h/.lean-agent'
const WT = `${L}/worktrees`

// a project acme at /r/acme with N linked worktrees (registered), a git that answers like a clean, merged, old worktree, and a counter per git subcommand
function world(n: number, o: { orphans?: number; live?: number; recent?: string[]; du?: Record<string, number>; sessions?: unknown[] } = {}) {
  clearHeavyCache()
  const h = fakeHost(null)
  h.clock.t = NOW
  const paths = Array.from({ length: n }, (_, i) => `/w/t${i}`)
  const counts = new Map<string, number>()
  const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1)
  const listOut = `worktree /r/acme\nHEAD ${SHA}\nbranch refs/heads/main\n\n` + paths.map((p, i) => `worktree ${p}\nHEAD ${SHA}\nbranch refs/heads/b${i}\n`).join('\n')
  const no = { exitCode: 128, stdout: '', stderr: 'fatal' }
  h.git.handler = (a, c) => {
    const dir = a[1]!
    const s = a.slice(2).join(' ')
    bump(s.split(' ')[0]!)
    if (s === 'rev-parse --show-toplevel') return { exitCode: 0, stdout: dir + '\n' }
    if (dir === '/r/acme') {
      if (s === 'worktree list --porcelain') return { exitCode: 0, stdout: listOut + '\n' }
      if (s === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD') return { exitCode: 0, stdout: 'origin/main\n' }
      if (s.startsWith('rev-parse --verify --quiet')) return { exitCode: 0, stdout: SHA + '\n' }
      if (s === 'remote get-url origin') return { exitCode: 0, stdout: 'https://github.com/acme/app.git\n' }
      return no
    }
    if (s === 'status --porcelain --untracked-files=all') return { exitCode: 0, stdout: '' }
    if (s === 'merge-base --is-ancestor HEAD origin/main') return { exitCode: 0, stdout: '' }
    if (s === 'rev-list --count HEAD --not --remotes origin/main') return { exitCode: 0, stdout: '0\n' }
    if (s.startsWith('ls-files --others --ignored')) return { exitCode: 0, stdout: '' }
    if (s.startsWith('for-each-ref')) return { exitCode: 0, stdout: 'origin/b|\n' }
    if (s === 'log -1 --format=%ct') return { exitCode: 0, stdout: String((NOW - 10 * DAY) / 1000) + '\n' }
    if (s.startsWith('reflog -1')) return { exitCode: 0, stdout: `HEAD@{${(NOW - 10 * DAY) / 1000}}\n` }
    void c
    return no
  }
  h.claude.handler = a => (a[0] === 'agents' ? { exitCode: 0, stdout: JSON.stringify(o.sessions ?? []) } : { exitCode: 0, stdout: '' })
  h.exec.handler = argv => {
    if (argv[0] === 'du') return { exitCode: 0, stdout: `${(o.du ?? {})[argv[2]!] ?? 2048}\t${argv[2]}\n` }
    return { exitCode: 127, stdout: '', stderr: 'unknown' }
  }
  h.files.set(`${L}/projects.json`, JSON.stringify({ acme: { path: '/r/acme' } }))
  h.files.set('/r/acme/.git', 'x')
  const reg: Record<string, unknown> = {}
  paths.forEach((p, i) => {
    h.files.set(`${p}/.git`, 'gitdir: x')
    reg[`acme/b${i}`] = { path: p, repo: '/r/acme', branch: `b${i}`, thread: 't9' }
  })
  h.files.set(`${L}/worktrees.json`, JSON.stringify(reg))
  h.files.set(`${L}/threads/t9/thread.json`, JSON.stringify({ id: 't9', title: 'x', project: 'acme', state: 'closed', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  // folders under ~/.lean-agent/worktrees: live ones (their .git names an admin folder that names them) and orphans (no .git file at all)
  for (let i = 0; i < (o.live ?? 0); i++) {
    const f = `${WT}/acme/live${i}`
    h.files.set(`${f}/.git`, `gitdir: /r/acme/.git/worktrees/live${i}`)
    h.files.set(`/r/acme/.git/worktrees/live${i}/gitdir`, `${f}/.git`)
    h.files.set(`${f}/src.ts`, 'x')
    h.mtimes.set(f, NOW - DAY)
  }
  for (let i = 0; i < (o.orphans ?? 0); i++) {
    const f = `${WT}/acme/orphan${i}`
    h.files.set(`${f}/src/a.ts`, 'x')
    h.files.set(`${f}/b.ts`, 'x')
    const age = (o.recent ?? []).includes(`orphan${i}`) ? DAY : 12 * DAY
    h.mtimes.set(f, NOW - age)
    h.mtimes.set(`${f}/b.ts`, NOW - age)
    h.mtimes.set(`${f}/src/a.ts`, NOW - age)
    h.mtimes.set(`${f}/src`, NOW - age)
  }
  const say = (text: string) => recordHumanPrompt(h.host, { text, wait: false, origin: { kind: 'composer' } })
  const gitCalls = () => h.calls.filter(c => c.argv[0] === 'git')
  const heavyCalls = () => h.calls.filter(c => c.argv[0] === 'git' || c.argv[0] === 'du' || c.argv[0] === 'claude' || c.argv[0] === 'gh')
  return { h, counts, say, gitCalls, heavyCalls }
}

test('300 registered worktrees: one analysis makes at most 40 judgments, every command has a timeout, the rest is counted', async () => {
  const w = world(300)
  const t0 = Date.now()
  const a = await analyseWorktrees(w.h.host, { forge: false })
  expect(Date.now() - t0).toBeLessThan(5_000)
  expect(w.counts.get('status')).toBe(ANALYSE_CAP) // one `git status` per analysed worktree: 40, not 300
  expect(a.rows.length).toBe(ANALYSE_CAP)
  expect(a.more).toBe(300 - ANALYSE_CAP)
  expect(a.text).toContain(`not analysed: ${300 - ANALYSE_CAP} more (${ANALYSE_CAP} worktrees are analysed per call`)
  expect(a.safe.length).toBe(ANALYSE_CAP)
  // every git and du call carries a timeout of at most the bounds (5 s)
  for (const c of w.h.calls.filter(x => x.argv[0] === 'git' || x.argv[0] === 'du')) expect(c.timeoutMs && c.timeoutMs <= Math.max(GIT_MS, DU_MS)).toBe(true)
  expect(w.h.calls.filter(x => x.argv[0] === 'du').length).toBe(ANALYSE_CAP) // du only for the analysed SAFE ones
})

test('a second analysis within 5 minutes uses the cache (only the worktree list is asked again); an hour later it is computed again; confirm never uses it', async () => {
  const w = world(60)
  await analyseWorktrees(w.h.host, { forge: false })
  const first = w.gitCalls().length
  const again = await analyseWorktrees(w.h.host, { forge: false })
  expect(again.rows.length).toBe(ANALYSE_CAP)
  expect(w.counts.get('status')).toBe(ANALYSE_CAP) // no new status call
  expect(w.gitCalls().length - first).toBe(1) // the one `git worktree list` that makes the signature
  expect(w.h.calls.filter(x => x.argv[0] === 'du').length).toBe(ANALYSE_CAP)
  w.h.clock.t += 6 * 60_000
  await analyseWorktrees(w.h.host, { forge: false })
  expect(w.counts.get('status')).toBe(2 * ANALYSE_CAP)
  await analyseWorktrees(w.h.host, { forge: false, fresh: true })
  expect(w.counts.get('status')).toBe(3 * ANALYSE_CAP)
})

test('the check (light or heavy) runs no git, du or claude at all: it shows the rows of the last background analysis, or says there is none', async () => {
  const w = world(80, { orphans: 3 })
  const git = () => w.h.calls.filter(c => c.argv[0] === 'git' || c.argv[0] === 'du' || c.argv[0] === 'gh').length
  expect(await check(w.h.host, '/plug')).not.toContain('safe to prune')
  const heavy0 = (await check(w.h.host, '/plug', { heavy: true })).join('\n')
  expect(heavy0).toContain('no worktree analysis yet')
  expect(git()).toBe(0) // (the check's own `claude agents` listing has a timeout and one at a time: threads.ts agents())
  await doJob(w.h, 'worktrees', { forge: false }) // what the background job leaves behind
  const n = git()
  expect(n).toBeGreaterThan(0) // (the job did the git work, here in-process)
  const heavy = await check(w.h.host, '/plug', { heavy: true })
  expect(heavy.join('\n')).toContain('safe to prune')
  const after = await check(w.h.host, '/plug') // the pane's refresh: the same rows, still no git
  expect(after.join('\n')).toContain('safe to prune')
  expect(git()).toBe(n)
})

test('the stale-entry look of a fix is capped (40 git questions per call) and has an overall deadline; the background job looks at every entry', async () => {
  const w = world(120)
  const some = await staleEntriesCapped(w.h.host, ANALYSE_CAP, GIT_MS)
  expect(some.more).toBe(120 - ANALYSE_CAP)
  const asked = w.h.calls.filter(c => c.argv[0] === 'git' && c.argv.includes('--show-toplevel')).length
  expect(asked).toBeLessThanOrEqual(ANALYSE_CAP)
  const late = await staleEntriesCapped(w.h.host, ANALYSE_CAP, GIT_MS, Date.now() - 1) // the deadline is past: nothing is asked, everything is counted
  expect(late.more).toBe(120)
  expect(w.h.calls.filter(c => c.argv[0] === 'git' && c.argv.includes('--show-toplevel')).length).toBe(asked)
})

// ---- orphan folders ------------------------------------------------------------------------------------------------------------------------
test('40 orphan folders next to 33 live ones: all 40 are listed apart with size, entries and age; the live ones are never orphans; SAFE-ORPHAN only when untouched for 3 days', async () => {
  const w = world(0, { orphans: 40, live: 33, recent: ['orphan5', 'orphan6'], du: { [`${WT}/acme/orphan1`]: 9_437_184 } })
  const a = await analyseWorktrees(w.h.host, { forge: false })
  expect(a.orphans.length).toBe(40)
  expect(a.orphanMore).toBe(0)
  expect(a.folders).toEqual({ total: 73, linked: 33 })
  expect(a.orphans.filter(o => o.verdict === 'keep-recent').map(o => o.name).sort()).toEqual(['orphan5', 'orphan6'])
  const one = a.orphans.find(o => o.name === 'orphan1')!
  expect(one).toMatchObject({ verdict: 'safe-orphan', kb: 9_437_184, entries: 3, capped: false, project: 'acme' })
  expect(one.why).toContain('no .git file')
  expect(a.text).toContain('SAFE-ORPHAN  ~/.lean-agent/worktrees/acme/orphan1: no .git file; untouched 12 d, 9.0 GB')
  expect(a.text).toContain('KEEP-RECENT  ~/.lean-agent/worktrees/acme/orphan5')
  expect(a.text.split('\n').pop()).toMatch(/^40 orphan folders, .*; 38 safe to remove/)
  // du is bounded and every orphan is scanned by directory listing only (no recursive command)
  for (const c of w.h.calls.filter(x => x.argv[0] === 'du')) expect(c.timeoutMs).toBe(DU_MS)
})

test('orphan analysis is capped (40 per call; the rest counted), cached for 5 minutes, and a folder that is the cwd of a running session is kept', async () => {
  const w = world(0, { orphans: 55, sessions: [{ cwd: `${WT}/acme/orphan3/src`, state: 'working', pid: 7, name: 'x' }] })
  const a = await analyseWorktrees(w.h.host, { forge: false })
  expect(a.orphans.length).toBe(ANALYSE_CAP)
  expect(a.orphanMore).toBe(15)
  expect(a.text).toContain('not analysed: 15 more orphan folders (40 are analysed per call)')
  expect(a.orphans.find(o => o.name === 'orphan3')).toMatchObject({ verdict: 'keep-recent' })
  expect(a.orphans.find(o => o.name === 'orphan3')!.why).toContain('cwd of a running session')
  const du = w.h.calls.filter(c => c.argv[0] === 'du').length
  expect(du).toBe(ANALYSE_CAP)
  await analyseWorktrees(w.h.host, { forge: false })
  expect(w.h.calls.filter(c => c.argv[0] === 'du').length).toBe(du) // cached
  const small = await analyseWorktrees(w.h.host, { forge: false, fresh: true, cap: 10 })
  expect(small.orphans.length).toBe(10)
  expect(small.orphanMore).toBe(45)
})

test('a folder whose .git names an admin folder that is gone is an orphan; one whose admin folder names it is not; a copy of a worktree (its admin folder names another folder) is one', async () => {
  const w = world(0)
  const f = (n: string) => `${WT}/acme/${n}`
  w.h.files.set(`${f('gone')}/.git`, 'gitdir: /r/acme/.git/worktrees/gone')
  w.h.files.set(`${f('gone')}/x`, 'x')
  w.h.files.set(`${f('ok')}/.git`, 'gitdir: /r/acme/.git/worktrees/ok')
  w.h.files.set('/r/acme/.git/worktrees/ok/gitdir', `${f('ok')}/.git`)
  w.h.files.set(`${f('ok')}/x`, 'x')
  w.h.files.set(`${f('copy')}/.git`, 'gitdir: /r/acme/.git/worktrees/ok')
  w.h.files.set(`${f('copy')}/x`, 'x')
  expect((await gitdirOf(w.h.host, f('gone'))).state).toBe('gone')
  expect((await gitdirOf(w.h.host, f('ok'))).state).toBe('alive')
  expect((await gitdirOf(w.h.host, f('copy'))).state).toBe('copy')
  expect((await gitdirOf(w.h.host, f('none'))).state).toBe('none')
  const a = await analyseWorktrees(w.h.host, { forge: false })
  expect(a.orphans.map(o => o.name).sort()).toEqual(['copy', 'gone'])
  expect(a.orphans.find(o => o.name === 'gone')!.why).toContain('its gitdir is gone')
  expect(a.orphans.find(o => o.name === 'copy')!.why).toContain('a copy')
  // a folder git lists, or worktrees.json names, is never an orphan whatever its .git says
  const w2 = world(1)
  w2.h.files.set(`${WT}/acme/reg/x`, 'x')
  w2.h.files.set(`${L}/worktrees.json`, JSON.stringify({ 'acme/reg': { path: `${WT}/acme/reg`, repo: '/r/acme', branch: 'reg' } }))
  expect((await analyseWorktrees(w2.h.host, { forge: false })).orphans).toEqual([])
})

test('dry run and doctor change nothing; the confirm form removes the SAFE-ORPHAN folders only on the user\'s typed order, and reports them by name and size', async () => {
  const w = world(0, { orphans: 4, recent: ['orphan2'], du: { [`${WT}/acme/orphan0`]: 2048 } })
  const d = await pruneDryRun(w.h.host)
  expect(d.text).toContain('4 orphan folders')
  expect(w.h.calls.some(c => c.argv[0] === 'rm')).toBe(false)
  await pruneInfoRow(w.h.host)
  expect(w.h.calls.some(c => c.argv[0] === 'rm')).toBe(false)
  // no typed order: nothing is removed
  const no = await pruneWorktreesFix(w.h.host)
  expect(no.ok).toBe(false)
  expect(no.text).toContain('Nothing was removed')
  expect(w.h.files.has(`${WT}/acme/orphan0/b.ts`)).toBe(true)
  // the order, typed by the user
  await w.say('please prune the worktrees')
  const r = await pruneWorktreesFix(w.h.host)
  expect(r.ok).toBe(true)
  expect(r.text).toContain('removed 3 orphan folders')
  expect(r.text).toContain('acme/orphan0 (2 MB)')
  expect(r.text).toContain('orphan folders kept (touched lately or a session is in them): acme/orphan2')
  for (const n of ['orphan0', 'orphan1', 'orphan3']) expect(w.h.files.has(`${WT}/acme/${n}/b.ts`)).toBe(false)
  expect(w.h.files.has(`${WT}/acme/orphan2/b.ts`)).toBe(true) // recent: kept
  const rms = w.h.calls.filter(c => c.argv[0] === 'rm')
  expect(rms.length).toBe(3)
  for (const c of rms) expect(c.argv.slice(0, 3)).toEqual(['rm', '-rf', '--'])
  for (const c of rms) expect(c.argv[3]!.startsWith(`${WT}/acme/orphan`)).toBe(true)
  // one typed order is spent by one cleanup
  const again = await pruneWorktreesFix(w.h.host)
  expect(again.ok).toBe(false)
})

test('removeOrphan: a link, a name with .. or a path whose real path leaves ~/.lean-agent/worktrees/<project>/<name> is refused; nothing outside is touched', async () => {
  const w = world(0)
  const h = w.h.host
  const base = { project: 'acme', entries: 1, capped: false, newestMs: 1, verdict: 'safe-orphan' as const, why: 'x' }
  const none = { listed: new Set<string>(), registered: new Set<string>() }
  // a symlink named like an orphan, pointing out of the tree
  w.h.files.set('/elsewhere/precious/keep.txt', 'x')
  w.h.links.set(`${WT}/acme/link`, '/elsewhere/precious')
  expect((await removeOrphan(h, { ...base, name: 'link', path: `${WT}/acme/link` }, none)).ok).toBe(false)
  // a real folder reached through a linked PROJECT folder
  w.h.files.set('/elsewhere/p2/inner/a.txt', 'x')
  w.h.links.set(`${WT}/linkedproject`, '/elsewhere/p2')
  const viaProject = await removeOrphan(h, { ...base, project: 'linkedproject', name: 'inner', path: `${WT}/linkedproject/inner` }, none)
  expect(viaProject.ok).toBe(false)
  expect(viaProject.text).toContain('not exactly')
  for (const bad of ['..', '.', 'a/b', '../x', '']) expect((await removeOrphan(h, { ...base, name: bad, path: `${WT}/acme/${bad}` }, none)).ok).toBe(false)
  expect((await removeOrphan(h, { ...base, project: '..', name: 'x', path: `${WT}/../x` }, none)).ok).toBe(false)
  expect(w.h.files.has('/elsewhere/precious/keep.txt')).toBe(true)
  expect(w.h.files.has('/elsewhere/p2/inner/a.txt')).toBe(true)
  expect(w.h.calls.some(c => c.argv[0] === 'rm')).toBe(false)
  // a folder that git lists or worktrees.json names in the meantime stays
  w.h.files.set(`${WT}/acme/late/x`, 'x')
  const late = await removeOrphan(h, { ...base, name: 'late', path: `${WT}/acme/late` }, { listed: new Set([`${WT}/acme/late`]), registered: new Set() })
  expect(late.ok).toBe(false)
  expect(w.h.files.has(`${WT}/acme/late/x`)).toBe(true)
  // and a plain orphan goes, by its exact real path
  const ok = await removeOrphan(h, { ...base, name: 'late', path: `${WT}/acme/late`, kb: 1024 }, none)
  expect(ok).toEqual({ ok: true, text: 'acme/late (1 MB)' })
  expect(w.h.calls.filter(c => c.argv[0] === 'rm').map(c => c.argv)).toEqual([['rm', '-rf', '--', `${WT}/acme/late`]])
})

// ---- the size warning ----------------------------------------------------------------------------------------------------------------------
test('the warning line appears over worktrees.warnGB (default 20) from the cached size, says the counts, and is gone at 0 or under the limit', async () => {
  const w = world(0)
  const h = w.h.host
  w.h.exec.handler = argv => (argv[0] === 'du' ? { exitCode: 0, stdout: `${argv[2] === WT ? 72 * 1_048_576 : 4_800_000}\t${argv[2]}\n` } : { exitCode: 127, stdout: '', stderr: '' })
  w.h.files.set(`${L}/work/x`, 'x')
  w.h.files.set(`${L}/ledger-legacy.jsonl`, 'x'.repeat(27 * 1024 * 1024 + 1))
  w.h.mtimes.set(`${L}/ledger-legacy.jsonl`, NOW - 30 * DAY)
  expect(await spaceRows(h)).toEqual([]) // nothing computed yet: nothing said
  const s = await refreshSpace(h, { worktrees: 33, orphans: 11 })
  expect(s).toMatchObject({ worktreesKb: 72 * 1_048_576, worktrees: 33, orphans: 11 })
  expect(s!.folders.map(f => f.name)).toContain('work')
  const rows = await spaceRows(h)
  expect(rows[0]).toBe("note worktrees hold 72.0 GB (33 worktrees, 11 orphan folders): type 'show the worktrees'")
  expect(rows.join('\n')).toContain('~/.lean-agent holds about')
  expect(rows.join('\n')).toMatch(/ledger-legacy\.jsonl is 27 MB and untouched since .*lean-agent never deletes it/)
  // reading the rows runs no command and writes nothing
  const calls = w.h.calls.length
  const writes = w.h.writes.length
  await spaceRows(h)
  expect(w.h.calls.length).toBe(calls)
  expect(w.h.writes.length).toBe(writes)
  // the limit: 72 GB under a 100 GB limit, off at 0
  w.h.files.set(`${L}/config.json`, JSON.stringify({ worktrees: { warnGB: 100 } }))
  expect((await spaceRows(h)).some(r => r.includes('worktrees hold'))).toBe(false)
  w.h.files.set(`${L}/config.json`, JSON.stringify({ 'worktrees.warnGB': 0 }))
  expect((await spaceRows(h)).some(r => r.includes('worktrees hold'))).toBe(false)
  w.h.files.set(`${L}/config.json`, JSON.stringify({ 'worktrees.warnGB': 72 }))
  expect((await spaceRows(h)).some(r => r.includes('worktrees hold'))).toBe(false) // not over the limit: equal
  w.h.files.set(`${L}/config.json`, JSON.stringify({ 'worktrees.warnGB': 71 }))
  expect((await spaceRows(h)).some(r => r.includes('worktrees hold'))).toBe(true)
})

test('the size is refreshed at most hourly and the other folders once a day, by an explicit step only (the worktrees step); du has a timeout', async () => {
  const w = world(0, { orphans: 2, live: 1 })
  const h = w.h.host
  let duCalls = 0
  w.h.exec.handler = argv => {
    if (argv[0] === 'du') duCalls++
    return { exitCode: 0, stdout: `${25 * 1_048_576}\t${argv[2]}\n` }
  }
  w.h.files.set(`${L}/threads/t1/x`, 'x')
  const before = duCalls
  await spaceRows(h) // reading never computes
  expect(duCalls).toBe(before)
  await worktreesStep(h) // "show the worktrees": the analysis, and the size cache is refreshed by it
  const first = duCalls
  expect((await readSpace(h))!).toMatchObject({ worktrees: 1, orphans: 2, worktreesKb: 25 * 1_048_576 })
  for (const c of w.h.calls.filter(x => x.argv[0] === 'du')) expect(c.timeoutMs).toBeGreaterThan(0)
  const folders = duCalls
  await worktreesStep(h)
  expect(duCalls).toBe(folders) // within the hour (and the analysis within 5 minutes): nothing is measured again
  w.h.clock.t += 61 * 60_000
  await refreshSpace(h, { worktrees: 1, orphans: 2 })
  expect(duCalls).toBe(folders + 1) // only the worktrees size again: the others are daily
  w.h.clock.t += 25 * 3_600_000
  await refreshSpace(h, { worktrees: 1, orphans: 2 })
  expect(duCalls).toBeGreaterThan(folders + 1)
  expect(first).toBeGreaterThanOrEqual(3) // the two orphans' sizes and the worktrees folder (then the other folders)
})

test('findOrphans on its own: a bounded scan (400 entries) says capped; a missing worktrees folder is no orphan', async () => {
  const w = world(0)
  for (let i = 0; i < 450; i++) w.h.files.set(`${WT}/acme/big/f${i}.txt`, 'x')
  const r = await findOrphans(w.h.host, { home: '/h', listed: new Set(), registered: new Set(), minDays: 3, now: NOW, sessions: async () => [] })
  expect(r.orphans[0]).toMatchObject({ name: 'big', capped: true, entries: 400 })
  const empty = world(0)
  expect((await findOrphans(empty.h.host, { home: '/h', listed: new Set(), registered: new Set(), minDays: 3, now: NOW, sessions: async () => [] })).orphans).toEqual([])
})

test('a clone (its .git is a FOLDER) under worktrees/ is no orphan and is never removed; a folder touched or entered after the analysis is not removed by the confirm', async () => {
  const w = world(0, { orphans: 1 })
  const h = w.h.host
  w.h.files.set(`${WT}/acme/clone/.git/HEAD`, 'ref: refs/heads/main')
  w.h.files.set(`${WT}/acme/clone/a.ts`, 'x')
  w.h.mtimes.set(`${WT}/acme/clone`, NOW - 30 * DAY)
  expect((await gitdirOf(h, `${WT}/acme/clone`)).state).toBe('clone')
  const a = await analyseWorktrees(h, { forge: false })
  expect(a.orphans.map(o => o.name)).toEqual(['orphan0']) // the clone is not listed
  expect(a.folders).toEqual({ total: 2, linked: 1 })
  const base = { project: 'acme', entries: 1, capped: false, newestMs: 1, verdict: 'safe-orphan' as const, why: 'x' }
  const r = await removeOrphan(h, { ...base, name: 'clone', path: `${WT}/acme/clone` }, { listed: new Set(), registered: new Set() })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('a repository of its own')
  expect(w.h.files.has(`${WT}/acme/clone/a.ts`)).toBe(true)
})

test('the confirm rechecks right before each rm: an orphan that is touched while the git removals run is kept', async () => {
  const w = world(1, { orphans: 2 })
  const prev = w.h.git.handler
  w.h.git.handler = (a, c) => {
    if (a[2] === 'worktree' && (a[3] === 'remove' || a[3] === 'move')) w.h.mtimes.set(`${WT}/acme/orphan0/b.ts`, NOW - 1000) // somebody works in orphan0 meanwhile
    return prev(a, c)
  }
  await w.say('prune the worktrees')
  const r = await pruneWorktreesFix(w.h.host)
  expect(r.text).toContain('acme/orphan0: not removed (touched 0.0 d ago since the analysis (rule: 3 d))')
  expect(w.h.files.has(`${WT}/acme/orphan0/b.ts`)).toBe(true)
  expect(w.h.files.has(`${WT}/acme/orphan1/b.ts`)).toBe(false) // the other one was untouched: removed
})
