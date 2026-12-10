import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { check } from './doctor'
import { clearHeavyCache } from './heavy'
import { recordHumanPrompt } from './humanprompts'
import { doJob } from './jobfake'
import { analyseWorktrees, asksPrune, gbText, prFrom, pruneConfirm, pruneConfig, pruneDryRun, pruneInfoRow, pruneWorktreesFix, worktreesStep } from './worktreeprune'
import { closedOwnerRows } from './worktreereg'

const DAY = 86_400_000
const NOW = 100 * DAY
const OLD = (NOW - 10 * DAY) / 1000 // seconds: ten days ago
const REG = '/h/.lean-agent/worktrees.json'
const SHA = '1234567890abcdef1234567890abcdef12345678'

// One fake world: project acme at /r/acme (origin on GitHub), linked worktrees as given, a scripted git. Every worktree answers like a clean, merged,
// old one unless its spec says otherwise; `fail` lists git subcommands (by prefix) that exit 128 for it.
type W = { path: string; branch: string; head?: string; dirty?: number; unpushed?: number; merged?: boolean; track?: string; remoteMerged?: boolean; ct?: number; fail?: string[]; noUpstream?: boolean; ignored?: string[] }
type O = {
  registry?: Record<string, unknown> | string
  threads?: Record<string, string>
  sessions?: unknown[] | 'fail'
  config?: Record<string, unknown>
  prs?: Record<string, unknown[] | 'fail'>
  refuse?: string[]
  du?: Record<string, number>
  listFails?: boolean
  noDefault?: boolean
  origin?: string
  extraProject?: Record<string, string>
}
function world(wts: W[], o: O = {}) {
  clearHeavyCache() // (the analysis keeps a repository's answer for 5 minutes: every spec starts clean)
  const h = fakeHost(null)
  h.clock.t = NOW
  const by = new Map(wts.map(w => [w.path, w]))
  const removed: string[][] = []
  const gone = new Set<string>()
  const moved = new Map<string, string>() // original path -> where the worktree was renamed to (worktreeremove.ts steps)
  const origOf = (p: string): string => [...moved].find(([, to]) => to === p)?.[0] ?? p
  const listOut = () => `worktree /r/acme\nHEAD ${SHA}\nbranch refs/heads/main\n\n` + wts.filter(w => !gone.has(w.path)).map(w => `worktree ${moved.get(w.path) ?? w.path}\nHEAD ${w.head ?? SHA}\nbranch refs/heads/${w.branch}\n`).join('\n')
  const no = { exitCode: 128, stdout: '', stderr: 'fatal: no' }
  h.git.handler = a => {
    const dir = a[1]!
    const s = a.slice(2).join(' ')
    if (s === 'rev-parse --show-toplevel') return { exitCode: 0, stdout: dir + '\n' } // (a live worktree's top folder)
    if (dir === '/r/acme') {
      if (s === 'worktree list --porcelain') return o.listFails ? no : { exitCode: 0, stdout: listOut() + '\n' }
      if (a[2] === 'worktree' && a[3] === 'move') { // a rename: the worktree is still listed, at its new place
        const [from, to] = [a[4]!, a[5]!]
        moved.set(from, to)
        for (const k of [...h.files.keys()]) if (k.startsWith(from + '/')) { h.files.set(to + k.slice(from.length), h.files.get(k)!); h.files.delete(k) }
        return { exitCode: 0, stdout: '' }
      }
      if (a[2] === 'worktree' && a[3] === 'remove') {
        const orig = origOf(a[a.length - 1]!)
        removed.push([...a.slice(2, -1), orig]) // (recorded under the path it had: what the specs assert)
        if ((o.refuse ?? []).includes(orig)) return { exitCode: 1, stdout: '', stderr: 'error: contains modified or untracked files, use --force to delete it' }
        gone.add(orig)
        for (const k of [...h.files.keys()]) if (k.startsWith(a[a.length - 1]! + '/')) h.files.delete(k)
        return { exitCode: 0, stdout: '' }
      }
      if (s === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD') return o.noDefault ? no : { exitCode: 0, stdout: 'origin/main\n' }
      if (s.startsWith('rev-parse --verify --quiet')) return o.noDefault ? no : { exitCode: 0, stdout: SHA + '\n' }
      if (s === 'remote get-url origin') return { exitCode: 0, stdout: (o.origin ?? 'https://github.com/acme/app.git') + '\n' }
      return no
    }
    const w = by.get(origOf(dir))
    if (!w) return no
    if ((w.fail ?? []).some(f => s.startsWith(f))) return no
    if (s === 'status --porcelain --untracked-files=all') return { exitCode: 0, stdout: Array.from({ length: w.dirty ?? 0 }, (_, i) => ` M f${i}.ts`).join('\n') }
    if (s === 'merge-base --is-ancestor HEAD origin/main') return { exitCode: w.merged === false ? 1 : 0, stdout: '' }
    if (s.startsWith('merge-base --is-ancestor origin/')) return { exitCode: w.remoteMerged ? 0 : 1, stdout: '' }
    if (s === 'rev-list --count HEAD --not --remotes origin/main') return { exitCode: 0, stdout: String(w.unpushed ?? 0) + '\n' }
    if (s.startsWith('ls-files --others --ignored')) return { exitCode: 0, stdout: (w.ignored ?? []).join('\n') }
    if (s.startsWith('for-each-ref')) return { exitCode: 0, stdout: w.noUpstream ? '|\n' : `origin/${w.branch}|${w.track ?? ''}\n` }
    if (s === 'log -1 --format=%ct') return { exitCode: 0, stdout: String(w.ct ?? OLD) + '\n' }
    if (s.startsWith('reflog -1')) return { exitCode: 0, stdout: `HEAD@{${w.ct ?? OLD}}\n` }
    return no
  }
  h.claude.handler = a => (a[0] === 'agents' ? (o.sessions === 'fail' ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: JSON.stringify(o.sessions ?? []) }) : { exitCode: 0, stdout: '' })
  h.exec.handler = argv => {
    if (argv[0] === 'du') return { exitCode: 0, stdout: `${(o.du ?? {})[argv[2]!] ?? 2048}\t${argv[2]}\n` }
    if (argv[0] === 'gh') {
      const m = /head=acme%3A([^&]+)/.exec(argv[2] ?? '')
      const r = m ? (o.prs ?? {})[decodeURIComponent(m[1]!)] : undefined
      if (r === 'fail') return { exitCode: 1, stdout: '', stderr: 'gh: HTTP 502' }
      return { exitCode: 0, stdout: JSON.stringify(r ?? []) }
    }
    return { exitCode: 127, stdout: '', stderr: 'unknown' }
  }
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ acme: { path: '/r/acme' }, ...Object.fromEntries(Object.entries(o.extraProject ?? {}).map(([k, p]) => [k, { path: p }])) }))
  h.files.set('/r/acme/.git', 'x')
  for (const w of wts) h.files.set(`${w.path}/.git`, 'gitdir: x')
  for (const [id, st] of Object.entries(o.threads ?? {})) h.files.set(`/h/.lean-agent/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'acme', state: st, sid: '', created: 1, lastWake: 0, delivered: 0 }))
  if (o.registry !== undefined) h.files.set(REG, typeof o.registry === 'string' ? o.registry : JSON.stringify(o.registry))
  if (o.config) h.files.set('/h/.lean-agent/config.json', JSON.stringify(o.config))
  const reg = () => JSON.parse(String(h.files.get(REG)))
  return { h, removed, reg, gone }
}
const entry = (path: string, branch: string, thread?: string, extra: Record<string, unknown> = {}) => ({ path, repo: '/r/acme', branch, ...(thread ? { thread } : {}), ...extra })
const row = (a: { rows: { path: string }[] }, path: string) => (a.rows as any[]).find(r => r.path === path)

test('a worktree of a closed owner, clean, merged and idle is SAFE; the totals count its disk space (du, KB)', async () => {
  const w = world([{ path: '/w/a', branch: 'feat-a' }], { registry: { 'acme/feat-a': entry('/w/a', 'feat-a', 't5') }, threads: { t5: 'closed' }, du: { '/w/a': 1_572_864 } })
  const a = await analyseWorktrees(w.h.host)
  expect(row(a, '/w/a')).toMatchObject({ verdict: 'safe', why: 'merged into origin/main', kb: 1_572_864, keys: ['acme/feat-a'] })
  expect(a.text).toContain('SAFE   feat-a /w/a: merged into origin/main, 1.5 GB')
  expect(a.text.split('\n').pop()).toBe('1 safe to prune (1572864 KB = 1.5 GB), 0 kept, 0 to review')
  expect(a.kb).toBe(1_572_864)
  expect(gbText(1_572_864)).toBe('1.5')
  expect(gbText(100)).toBe('<0.1')
})

test('each KEEP reason is named: dirty, unpushed, not merged, owner open / parked / closing, shared, too recent, the cwd of a running session', async () => {
  const wts: W[] = [
    { path: '/w/dirty', branch: 'dirty', dirty: 3 },
    { path: '/w/unp', branch: 'unp', unpushed: 2, merged: false, track: '[gone]' },
    { path: '/w/nom', branch: 'nom', merged: false, head: SHA },
    { path: '/w/open', branch: 'open' },
    { path: '/w/park', branch: 'park' },
    { path: '/w/clos', branch: 'clos' },
    { path: '/w/shared', branch: 'shared' },
    { path: '/w/fresh', branch: 'fresh', ct: (NOW - 1 * DAY) / 1000 },
    { path: '/w/run', branch: 'run' },
    { path: '/w/propen', branch: 'propen', merged: false },
  ]
  const registry = Object.fromEntries(wts.map(x => [`acme/${x.branch}`, entry(x.path, x.branch, x.branch === 'open' ? 't1' : x.branch === 'park' ? 't2' : x.branch === 'clos' ? 't3' : 't9', x.branch === 'shared' ? { shared: true } : {})]))
  const w = world(wts, { registry, threads: { t1: 'open', t2: 'parked', t3: 'closing', t9: 'closed' }, sessions: [{ sessionId: 's1', name: 't7', cwd: '/w/run/src', state: 'working', pid: 41 }], prs: { propen: [{ state: 'open', merged_at: null, head: { sha: SHA } }] } })
  const a = await analyseWorktrees(w.h.host)
  const why = (p: string) => row(a, p)
  expect(why('/w/dirty')).toMatchObject({ verdict: 'keep', why: 'dirty: 3 files' })
  expect(why('/w/unp')).toMatchObject({ verdict: 'keep', why: 'unpushed: 2 commits' })
  expect(why('/w/nom')).toMatchObject({ verdict: 'keep', why: `branch not merged: ${SHA.slice(0, 8)}` })
  expect(why('/w/open')).toMatchObject({ verdict: 'keep', why: 'owner t1 open' })
  expect(why('/w/park')).toMatchObject({ verdict: 'keep', why: 'owner t2 parked' })
  expect(why('/w/clos')).toMatchObject({ verdict: 'keep', why: 'owner t3 closing' })
  expect(why('/w/shared')).toMatchObject({ verdict: 'keep', why: 'shared' })
  expect(why('/w/fresh').verdict).toBe('keep')
  expect(why('/w/fresh').why).toMatch(/^too recent: 1\.0 d \(rule: 3 d\)$/)
  expect(why('/w/run')).toMatchObject({ verdict: 'keep', why: 'cwd of a running session (t7)' })
  expect(why('/w/propen').why).toBe(`branch not merged: ${SHA.slice(0, 8)} (PR open)`)
  expect(a.safe).toEqual([])
  expect(a.keep).toBe(10)
  // the line says it in one short line
  expect(a.text).toContain('KEEP   dirty /w/dirty: dirty: 3 files')
  expect(a.text.split('\n').pop()).toBe('0 safe to prune (0 KB), 10 kept, 0 to review')
})

test('SAFE through each way a branch is done: merged, remote branch gone, remote merged, PR merged, PR closed, a PR that carried the tip; owner gone or none', async () => {
  const wts: W[] = [
    { path: '/w/m', branch: 'm' },
    { path: '/w/g', branch: 'g', merged: false, track: '[gone]' },
    { path: '/w/rm', branch: 'rm', merged: false, remoteMerged: true },
    { path: '/w/pm', branch: 'pm', merged: false },
    { path: '/w/pc', branch: 'pc', merged: false },
    { path: '/w/sq', branch: 'sq', merged: false, track: '[gone]', unpushed: 4 },
    { path: '/w/nt', branch: 'nt' },
  ]
  const registry = Object.fromEntries(wts.map(x => [`acme/${x.branch}`, entry(x.path, x.branch, x.branch === 'nt' ? undefined : x.branch === 'm' ? 't404' : 't9')]))
  const w = world(wts, { registry, threads: { t9: 'closed' }, prs: { pm: [{ state: 'closed', merged_at: '2026-01-01', head: { sha: 'x' } }], pc: [{ state: 'closed', merged_at: null, head: { sha: 'x' } }], sq: [{ state: 'closed', merged_at: '2026-01-01', head: { sha: SHA } }] } })
  const a = await analyseWorktrees(w.h.host)
  expect(a.rows.map(r => [r.branch, r.verdict, r.why])).toEqual([
    ['g', 'safe', 'remote branch gone'],
    ['m', 'safe', 'merged into origin/main'], // (t404 has no folder: gone)
    ['nt', 'safe', 'merged into origin/main'], // registered without a thread: none
    ['pc', 'safe', 'PR closed'],
    ['pm', 'safe', 'PR merged'],
    ['rm', 'safe', 'remote branch merged'],
    ['sq', 'safe', 'remote branch gone'], // 4 local commits, but the closed PR's head is this very tip
  ])
  // the squash-merged branch with commits no PR carried is kept
  const w2 = world([{ path: '/w/sq', branch: 'sq', merged: false, track: '[gone]', unpushed: 4 }], { registry: { 'acme/sq': entry('/w/sq', 'sq', 't9') }, threads: { t9: 'closed' }, prs: { sq: [{ state: 'closed', merged_at: '2026-01-01', head: { sha: 'other' } }] } })
  expect(row(await analyseWorktrees(w2.h.host), '/w/sq')).toMatchObject({ verdict: 'keep', why: 'unpushed: 4 commits' })
})

test('ignored files go with a SAFE worktree (git removes them without --force): the line says so', async () => {
  const w = world([{ path: '/w/a', branch: 'a', ignored: ['node_modules/', '.env', 'dist/', 'build/'] }, { path: '/w/b', branch: 'b' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/b': entry('/w/b', 'b', 't9') }, threads: { t9: 'closed' } })
  const a = await analyseWorktrees(w.h.host)
  expect(row(a, '/w/a')).toMatchObject({ verdict: 'safe', why: 'merged into origin/main, 4 ignored entries go with it (node_modules/ .env dist/ ...)' })
  expect(row(a, '/w/b').why).toBe('merged into origin/main')
})

test('the age rule: worktrees.pruneMinDays (flat or nested), 0 = no age rule', async () => {
  const mk = (config?: Record<string, unknown>) => world([{ path: '/w/f', branch: 'f', ct: (NOW - 2 * DAY) / 1000 }], { registry: { 'acme/f': entry('/w/f', 'f', 't9') }, threads: { t9: 'closed' }, config })
  expect((await analyseWorktrees(mk().h.host)).rows[0]!.verdict).toBe('keep') // default 3 days
  expect((await analyseWorktrees(mk({ 'worktrees.pruneMinDays': 1 }).h.host)).rows[0]!.verdict).toBe('safe')
  expect((await analyseWorktrees(mk({ worktrees: { pruneMinDays: 0 } }).h.host)).rows[0]!.verdict).toBe('safe')
  expect((await analyseWorktrees(mk({ worktrees: { pruneMinDays: 5 } }).h.host)).rows[0]!.why).toContain('rule: 5 d')
  expect(await pruneConfig(mk().h.host, '/h')).toEqual({ minDays: 3, unregistered: false })
  expect(await pruneConfig(mk({ 'worktrees.pruneMinDays': 'x', 'worktrees.pruneUnregistered': true }).h.host, '/h')).toEqual({ minDays: 3, unregistered: true })
})

test('REVIEW, never a guess, when git or the forge did not answer; a definite KEEP stays KEEP', async () => {
  const wts: W[] = [
    { path: '/w/st', branch: 'st', fail: ['status'] },
    { path: '/w/mb', branch: 'mb', fail: ['merge-base'] },
    { path: '/w/rl', branch: 'rl', fail: ['rev-list'] },
    { path: '/w/lg', branch: 'lg', fail: ['log', 'reflog'] },
    { path: '/w/fg', branch: 'fg', merged: false },
    { path: '/w/dn', branch: 'dn', fail: ['status'], dirty: 0, merged: false, track: '[gone]', unpushed: 1 },
  ]
  const registry = Object.fromEntries(wts.map(x => [`acme/${x.branch}`, entry(x.path, x.branch, 't9')]))
  const w = world(wts, { registry, threads: { t9: 'closed' }, prs: { fg: 'fail' } })
  const a = await analyseWorktrees(w.h.host)
  expect(row(a, '/w/st')).toMatchObject({ verdict: 'review', why: 'git status did not answer' })
  expect(row(a, '/w/mb')).toMatchObject({ verdict: 'review', why: 'git merge-base did not answer' })
  expect(row(a, '/w/rl')).toMatchObject({ verdict: 'review', why: 'git rev-list did not answer' })
  expect(row(a, '/w/lg')).toMatchObject({ verdict: 'review', why: 'last activity unknown' })
  expect(row(a, '/w/fg').verdict).toBe('review')
  expect(row(a, '/w/fg').why).toContain('forge did not answer')
  expect(row(a, '/w/dn')).toMatchObject({ verdict: 'keep', why: 'unpushed: 1 commit' })
  expect(a.safe).toEqual([])
  expect(a.text.split('\n').pop()).toBe('0 safe to prune (0 KB), 1 kept, 5 to review')
  // the whole repository: git worktree list fails -> every registered worktree of it is REVIEW
  const l = world([{ path: '/w/a', branch: 'a' }, { path: '/w/b', branch: 'b' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/b': entry('/w/b', 'b', 't9') }, threads: { t9: 'closed' }, listFails: true })
  expect((await analyseWorktrees(l.h.host)).rows.map(r => [r.branch, r.verdict])).toEqual([['a', 'review'], ['b', 'review']])
  // no default branch, the session listing failing, a damaged registry
  const nd = world([{ path: '/w/a', branch: 'a' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' }, noDefault: true })
  expect(row(await analyseWorktrees(nd.h.host), '/w/a')).toMatchObject({ verdict: 'review', why: 'default branch unknown' })
  const ns = world([{ path: '/w/a', branch: 'a' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' }, sessions: 'fail' })
  expect(row(await analyseWorktrees(ns.h.host), '/w/a')).toMatchObject({ verdict: 'review', why: 'running sessions unknown' })
  const dm = world([{ path: '/w/a', branch: 'a' }], { registry: '[1,2]' })
  const dr = await analyseWorktrees(dm.h.host)
  expect(dr.rows).toEqual([])
  expect(dr.text).toContain('damaged')
  expect((await pruneConfirm(dm.h.host)).removed).toEqual([])
  expect(dm.removed).toEqual([])
})

test('a forge that is not GitHub or Azure has no pull requests to ask: an unmerged branch is KEEP, not REVIEW; prFrom reads both shapes', async () => {
  const w = world([{ path: '/w/a', branch: 'a', merged: false }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' }, origin: 'git@git.example.org:acme/app.git' })
  expect(row(await analyseWorktrees(w.h.host), '/w/a')).toMatchObject({ verdict: 'keep' })
  const noForge = world([{ path: '/w/a', branch: 'a', merged: false }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' }, prs: { a: 'fail' } })
  expect(row(await analyseWorktrees(noForge.h.host, { forge: false }), '/w/a')).toMatchObject({ verdict: 'keep' }) // local git only: no network at all
  expect(noForge.h.calls.some(c => c.argv[0] === 'gh')).toBe(false)
  expect(prFrom('[]')).toEqual({ state: 'none', heads: [] })
  expect(prFrom('[{"state":"open"}]').state).toBe('open')
  expect(prFrom('{"value":[{"status":"completed","lastMergeSourceCommit":{"commitId":"abc"}}]}')).toEqual({ state: 'merged', heads: ['abc'] })
  expect(prFrom('{"value":[{"status":"abandoned"}]}').state).toBe('closed')
  expect(prFrom('{"value":[{"status":"active"},{"status":"completed"}]}').state).toBe('open')
  expect(prFrom('<html>').state).toBe('error')
  expect(prFrom('{"value":[{"status":"wat"}]}').state).toBe('error')
})

test('never the main checkout, never a project\'s own folder, never the current session\'s folder', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }, { path: '/w/proj', branch: 'proj' }, { path: '/w/me', branch: 'me' }], {
    registry: { 'acme/main': entry('/r/acme', 'main', 't9'), 'acme/a': entry('/w/a', 'a', 't9'), 'acme/proj': entry('/w/proj', 'proj', 't9'), 'acme/me': entry('/w/me', 'me', 't9') },
    threads: { t9: 'closed' },
    extraProject: { other: '/w/proj' },
  })
  const a = await analyseWorktrees(w.h.host, { self: '/w/me/sub' })
  expect(a.rows.map(r => r.path)).not.toContain('/r/acme')
  expect(row(a, '/w/proj')).toMatchObject({ verdict: 'keep', why: 'a project\'s own folder' })
  expect(row(a, '/w/me')).toMatchObject({ verdict: 'keep', why: 'this session\'s folder' })
  const c = await pruneConfirm(w.h.host, { self: '/w/me/sub' })
  expect(c.removed).toEqual(['/w/a'])
  expect(w.removed.map(r => r[r.length - 1])).toEqual(['/w/a'])
})

test('worktrees.pruneUnregistered: the other linked worktrees git lists are looked at only when it is on (their owner is none)', async () => {
  const wts: W[] = [{ path: '/w/reg', branch: 'reg' }, { path: '/w/plain', branch: 'plain' }]
  const registry = { 'acme/reg': entry('/w/reg', 'reg', 't9') }
  const off = world(wts, { registry, threads: { t9: 'closed' } })
  expect((await analyseWorktrees(off.h.host)).rows.map(r => r.path)).toEqual(['/w/reg'])
  const on = world(wts, { registry, threads: { t9: 'closed' }, config: { worktrees: { pruneUnregistered: true } } })
  const a = await analyseWorktrees(on.h.host)
  expect(a.rows.map(r => [r.path, r.verdict, r.keys])).toEqual([['/w/plain', 'safe', []], ['/w/reg', 'safe', ['acme/reg']]])
  // an explicit option beats the config
  expect((await analyseWorktrees(on.h.host, { unregistered: false })).rows.map(r => r.path)).toEqual(['/w/reg'])
  const c = await pruneConfirm(on.h.host)
  expect(c.removed.sort()).toEqual(['/w/plain', '/w/reg'])
  expect(on.reg()).toEqual({}) // the registered one's entry is dropped, the other had none
})

test('dry run removes nothing and changes nothing; confirm removes exactly the SAFE ones, never with --force, keeps the branches, drops the registry entries', async () => {
  const wts: W[] = [{ path: '/w/s1', branch: 'feat/s1' }, { path: '/w/s2', branch: 's2', track: '[gone]', merged: false }, { path: '/w/k1', branch: 'k1', dirty: 1 }, { path: '/w/k2', branch: 'k2' }, { path: '/w/r1', branch: 'r1', fail: ['status'] }]
  const registry = { 'acme/feat/s1': entry('/w/s1', 'feat/s1', 't9'), 'acme/s2': entry('/w/s2', 's2', 't9'), 'acme/k1': entry('/w/k1', 'k1', 't9'), 'acme/k2': entry('/w/k2', 'k2', 't1'), 'acme/r1': entry('/w/r1', 'r1', 't9') }
  const w = world(wts, { registry, threads: { t9: 'closed', t1: 'open' }, du: { '/w/s1': 1024, '/w/s2': 3072 } })
  const before = String(w.h.files.get(REG))
  const d = await pruneDryRun(w.h.host)
  expect(d.text).toContain('2 safe to prune (4096 KB = 4 MB), 2 kept, 1 to review')
  expect(d.text).toContain('Dry run: nothing was removed')
  expect(w.removed).toEqual([])
  expect(String(w.h.files.get(REG))).toBe(before)
  expect(w.h.calls.every(c => c.argv[0] !== 'rm')).toBe(true)

  const c = await pruneConfirm(w.h.host)
  expect(c.ok).toBe(true)
  expect(w.removed).toEqual([['worktree', 'remove', '/w/s1'], ['worktree', 'remove', '/w/s2']])
  expect(w.removed.flat().some(x => /force|^-f$/.test(x))).toBe(false)
  // no branch is ever deleted: no `git branch` / `update-ref` / `push` call at all
  const gitCalls = w.h.calls.filter(x => x.argv[0] === 'git').map(x => x.argv.slice(3).join(' '))
  expect(gitCalls.some(s => /^(branch|update-ref|push|worktree prune|reset|clean|checkout)\b/.test(s))).toBe(false)
  expect(gitCalls.filter(s => /^worktree (move|remove)/.test(s)).map(s => s.replace(/\.removing-(\w+)-\w+/, '.removing-$1-N'))).toEqual(['worktree move /w/s1 /w/.removing-s1-N', 'worktree remove /w/.removing-s1-N', 'worktree move /w/s2 /w/.removing-s2-N', 'worktree remove /w/.removing-s2-N']) // (1.0.52: renamed away first, then removed: steps that can be resumed; never --force)
  expect(Object.keys(w.reg()).sort()).toEqual(['acme/k1', 'acme/k2', 'acme/r1']) // the removed ones' entries are dropped, the kept ones stay
  expect(c.text).toContain('removed 2 worktrees (4 MB): feat/s1 /w/s1; s2 /w/s2')
  expect(c.text).toContain('branches kept; registry entries dropped: acme/feat/s1, acme/s2')
  expect(c.text).toContain('kept 3:')
  expect(c.text).toContain('k1 (dirty: 1 files)')
  expect(c.text).toContain('REVIEW r1 (git status did not answer)')
  // a second confirm has nothing left to remove
  const again = await pruneConfirm(w.h.host)
  expect(again.text).toContain('removed 0 worktrees')
  expect(w.removed).toHaveLength(2)
})

test('git refusing a removal is reported, nothing is forced and the entry stays', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }, { path: '/w/b', branch: 'b' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/b': entry('/w/b', 'b', 't9') }, threads: { t9: 'closed' }, refuse: ['/w/a'] })
  const c = await pruneConfirm(w.h.host)
  expect(c.ok).toBe(false)
  expect(c.removed).toEqual(['/w/b'])
  expect(c.text).toContain('UNFINISHED (resumes at the next prune; nothing half-removed stands in its old place): /w/a: git did not drop it (error: contains modified or untracked files')
  expect(w.removed.flat().some(x => /force/.test(x))).toBe(false)
  expect(Object.keys(w.reg())).toEqual(['acme/a'])
})

test('a pruned worktree whose entries sit under several keys loses all of them; the shared marker keeps it', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }, { path: '/w/s', branch: 's' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/a~2': entry('/w/a', 'a', 't8'), 'acme/s': entry('/w/s', 's', 't9', { shared: true }) }, threads: { t9: 'closed', t8: 'closed' } })
  await pruneConfirm(w.h.host)
  expect(Object.keys(w.reg())).toEqual(['acme/s'])
  expect(w.removed).toEqual([['worktree', 'remove', '/w/a']])
})

test('the doctor fix needs the user\'s own typed words; a tool, an old message, a negation or another topic is no ask', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' } })
  const say = (text: string, origin = 'composer') => recordHumanPrompt(w.h.host, { text, wait: false, origin: { kind: origin } })
  // nothing typed
  let r = await pruneWorktreesFix(w.h.host)
  expect(r.ok).toBe(false)
  expect(r.text).toContain('no message typed by you')
  expect(r.text).toContain('Nothing was removed')
  // another topic, a negation, a text that no human typed
  await say('please look at the worktree of t5')
  await say('do not prune the worktrees yet')
  await say('prune the worktrees', 'plugin')
  r = await pruneWorktreesFix(w.h.host)
  expect(r.ok).toBe(false)
  expect(w.removed).toEqual([])
  expect(asksPrune('clean up my worktrees')).toBe(true)
  expect(asksPrune('lean_doctor prune-worktrees')).toBe(true)
  expect(asksPrune('remove the branch')).toBe(false)
  expect(asksPrune("don't remove the worktrees")).toBe(false)
  // an order, not a question or a look
  for (const q of ['which worktrees could I prune?', 'show me the worktrees I can remove', 'what would prune the worktrees do', 'first show me the worktrees, then clean up', 'I may clean up the worktrees later']) expect([q, asksPrune(q)]).toEqual([q, false])
  for (const q of ['please prune the worktrees', 'Ok, go ahead and clean up the worktrees', 'can you remove the safe worktrees?', 'delete the old worktrees']) expect([q, asksPrune(q)]).toEqual([q, true])
  // an old ask (more than 2 h) is no ask
  await say('prune the worktrees')
  w.h.clock.t = NOW + 3 * 60 * 60 * 1000
  r = await pruneWorktreesFix(w.h.host)
  expect(r.ok).toBe(false)
  expect(w.removed).toEqual([])
  // the user's own words, now
  await say('clean up the worktrees please')
  r = await pruneWorktreesFix(w.h.host)
  expect(r.ok).toBe(true)
  expect(r.text).toContain('removed 1 worktree')
  expect(w.removed).toEqual([['worktree', 'remove', '/w/a']])
})

test('the doctor step "worktrees" is read-only: one summary line "N safe to prune (X GB)", then the analysis', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }, { path: '/w/b', branch: 'b', dirty: 2 }], { registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/b': entry('/w/b', 'b', 't9') }, threads: { t9: 'closed' }, du: { '/w/a': 2_097_152 } })
  const t = await worktreesStep(w.h.host)
  expect(t.split('\n')[0]).toBe('1 safe to prune (2.0 GB)')
  expect(t).toContain('KEEP   b /w/b: dirty: 2 files')
  expect(w.removed).toEqual([])
  expect(w.h.writes.filter(p => !p.includes('/space.json.tmp-'))).toEqual([]) // (the size cache, space.json, is the one file the step may write)
})

test('the doctor\'s info row: "N worktrees are safe to prune (X GB): lean_doctor prune-worktrees"; the old closed-thread text stays for the rest; no network', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }, { path: '/w/b', branch: 'b', dirty: 2 }, { path: '/w/c', branch: 'c' }], {
    registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/b': entry('/w/b', 'b', 't9'), 'acme/c': entry('/w/c', 'c', 't9') },
    threads: { t9: 'closed' },
    du: { '/w/a': 1_048_576, '/w/c': 1_048_576 },
  })
  const p = await pruneInfoRow(w.h.host)
  expect(p.rows).toEqual(['note 2 worktrees are safe to prune (2.0 GB): lean_doctor prune-worktrees'])
  expect(w.h.calls.some(c => c.argv[0] === 'gh')).toBe(false)
  const rest = await closedOwnerRows(w.h.host, p.skip)
  expect(rest).toHaveLength(1)
  expect(rest[0]).toMatch(/^note 1 worktree is registered to a closed thread: acme\/b \(t9, closed: \/w\/b\)\./)
  expect(rest[0]).not.toContain('/w/a')
  // nothing safe: no prune row, the old text unchanged
  const none = world([{ path: '/w/b', branch: 'b', dirty: 2 }], { registry: { 'acme/b': entry('/w/b', 'b', 't9') }, threads: { t9: 'closed' } })
  const q = await pruneInfoRow(none.h.host)
  expect(q.rows).toEqual([])
  expect((await closedOwnerRows(none.h.host, q.skip))[0]).toMatch(/^note 1 worktree is registered to a closed thread/)
  // everything safe: only the prune row (no "ok none" row after it)
  const all = world([{ path: '/w/a', branch: 'a' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' } })
  const z = await pruneInfoRow(all.h.host)
  expect(z.rows).toEqual(['note 1 worktree is safe to prune (<0.1 GB): lean_doctor prune-worktrees'])
  expect(await closedOwnerRows(all.h.host, z.skip)).toEqual([])
})

test('check carries the row as a note (grey info line), never a FIX', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }], { registry: { 'acme/a': entry('/w/a', 'a', 't9') }, threads: { t9: 'closed' } })
  w.h.files.set('/plug/opener/open-desk.sh', 'x')
  await doJob(w.h, 'worktrees', { forge: false }) // (1.0.41: the check shows the rows of the last background analysis)
  const rows = await check(w.h.host, '/plug', { heavy: true })
  const mine = rows.filter(r => /safe to prune/.test(r))
  expect(mine).toHaveLength(1)
  expect(mine[0]).toMatch(/^note 1 worktree is safe to prune \(.* GB\): lean_doctor prune-worktrees$/)
  expect(rows.some(r => /^FIX.*prune/.test(r))).toBe(false)
  expect(rows.some(r => /registered to a closed thread/.test(r))).toBe(false)
})

test('lean_worktree prune is a dry run of the thread\'s project, prune-confirm removes the safe ones; a thread without a project is told', async () => {
  const w = world([{ path: '/w/a', branch: 'a' }, { path: '/w/b', branch: 'b', dirty: 1 }], { registry: { 'acme/a': entry('/w/a', 'a', 't9'), 'acme/b': entry('/w/b', 'b', 't9') }, threads: { t9: 'closed', t1: 'open' } })
  w.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'acme', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  const d = await threadTool(w.h.host, 't1', 'lean_worktree', { action: 'prune' })
  expect(d.ok).toBe(true)
  expect(d.text).toContain('1 safe to prune')
  expect(w.removed).toEqual([])
  // removing needs the user's own typed order, here as for the doctor; the project parameter does not widen it
  const no = await threadTool(w.h.host, 't1', 'lean_worktree', { action: 'prune-confirm', project: 'other' })
  expect(no.ok).toBe(false)
  expect(no.text).toContain('Nothing was removed')
  expect(w.removed).toEqual([])
  await recordHumanPrompt(w.h.host, { text: 'prune the worktrees', wait: false, origin: { kind: 'composer' } })
  const c = await threadTool(w.h.host, 't1', 'lean_worktree', { action: 'prune-confirm' })
  expect(c.ok).toBe(true)
  expect(c.text).toContain('removed 1 worktree')
  expect(w.removed).toEqual([['worktree', 'remove', '/w/a']])
  // one typed order is one cleanup: the same words allow no second
  expect((await threadTool(w.h.host, 't1', 'lean_worktree', { action: 'prune-confirm' })).ok).toBe(false)
  // the existing actions are unchanged
  expect((await threadTool(w.h.host, 't1', 'lean_worktree', { action: 'list' })).text).toContain('acme/b')
  w.h.files.set('/h/.lean-agent/threads/t2/thread.json', JSON.stringify({ id: 't2', title: 'x', project: '', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  const np = await threadTool(w.h.host, 't2', 'lean_worktree', { action: 'prune' })
  expect(np.ok).toBe(false)
  expect(np.text).toContain('needs a project name')
})

test('another project\'s worktrees are out of the thread\'s prune', async () => {
  const w = world([], { registry: { 'other/a': { ...entry('/w/a', 'a', 't9'), repo: '/r/other' } }, threads: { t9: 'closed', t1: 'open' } })
  w.h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'acme', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  const d = await threadTool(w.h.host, 't1', 'lean_worktree', { action: 'prune' })
  expect(d.text).toBe('0 safe to prune (0 KB), 0 kept, 0 to review')
})
