// What the once-a-day cleanup question could clean (1.0.52): four groups, counted by script, no model call, nothing removed here.
//   memory      the retire candidates of memory.ts (rules of closed threads, expired rules = a date that has passed, duplicates, unconfirmed old candidates)
//   worktrees   the worktrees the dry run of the prune analysis marks SAFE (worktreeprune.ts, the same rules, nothing weaker) and its safe orphan (leftover) folders
//   branches    local branches whose remote branch is gone (`[gone]`); not the one checked out anywhere, not a default branch, not one an open or parked thread owns
//   threads     finished threads still open (finish.ts: the session was stopped after a done report) for at least a day
// scanCleanup runs in a background job (jobwork.ts kind `cleanscan`); the removal of the worktrees and branches in `cleanrun` (runCleanup below), only after the
// user's answer and only for what was offered AND is still found by the same rules now.
import { homeDir, leanDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { retireCandidates, GROUPS } from './memory'
import type { Group } from './memory'
import { analyseWorktrees, pruneConfirm } from './worktreeprune'
import { liveNames } from './threadidx'
import { ownerState, readRegistry } from './worktreereg'

export const FINISHED_MIN_MS = 86_400_000 // a finished thread is offered once it has been finished for a day
export const MAX_LIST = 200 // what one offer carries per group (the rest is counted and comes in the next one)
export type Wt = { repo: string; path: string; branch?: string; kb?: number }
export type Folder = { path: string; kb?: number }
export type Branch = { repo: string; branch: string }
export type Scan = {
  at: number
  memory: { ids: string[]; counts: Record<Group, number>; items?: string[] } // items: one short line per id ("m3 · the text"), what the question shows
  worktrees: { items: Wt[]; folders: Folder[]; more: number }
  branches: Branch[]
  threads: string[]
}
export const emptyScan = (at = 0): Scan => ({ at, memory: { ids: [], counts: { closed: 0, expired: 0, duplicate: 0, unconfirmed: 0 } }, worktrees: { items: [], folders: [], more: 0 }, branches: [], threads: [] })
export type GroupKey = 'memory' | 'worktrees' | 'branches' | 'threads'
export const GROUP_KEYS: readonly GroupKey[] = ['memory', 'worktrees', 'branches', 'threads']
export const countOf = (s: Scan, g: GroupKey): number => (g === 'memory' ? s.memory.ids.length : g === 'worktrees' ? s.worktrees.items.length + s.worktrees.folders.length : g === 'branches' ? s.branches.length : s.threads.length)
export const totalOf = (s: Scan): number => GROUP_KEYS.reduce((n, g) => n + countOf(s, g), 0)

// ---- memory -----------------------------------------------------------------------------------------------------------------------------------
export const oneLine = (t: string, n = 70): string => { const x = t.replace(/\s+/g, ' ').replace(/[\[\]"]/g, "'").trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x }
export async function scanMemory(h: Host, home: string, scope?: string): Promise<Scan['memory']> {
  const c = await retireCandidates(h, home, scope ? { scope } : {})
  const counts = { closed: 0, expired: 0, duplicate: 0, unconfirmed: 0 } as Record<Group, number>
  for (const x of c) counts[x.group]++
  return { ids: c.map(x => x.id), counts, items: c.map(x => `${x.id} · ${oneLine(x.text)}`) }
}
export const memoryWords = (c: Record<Group, number>): string =>
  GROUPS.filter(g => c[g]).map(g => `${c[g]} ${g === 'closed' ? 'of closed threads' : g === 'expired' ? 'expired (a date has passed)' : g === 'duplicate' ? 'duplicates' : 'unconfirmed old candidates'}`).join(', ')

// ---- branches whose remote branch is gone -------------------------------------------------------------------------------------------------------
const KEEP_NAMES = new Set(['main', 'master', 'develop', 'trunk'])
async function git(h: Host, dir: string, ...a: string[]): Promise<{ code: number; out: string }> {
  try {
    const r = await h.process.run(['git', '-C', dir, ...a], { timeoutMs: 20_000 })
    return { code: r.exitCode, out: (r.stdout ?? '').trim() }
  } catch {
    return { code: 127, out: '' }
  }
}
async function projectRepos(h: Host, home: string): Promise<string[]> {
  const p = await readJson<Record<string, { path?: unknown }>>(h, `${leanDir(home)}/projects.json`, {})
  return [...new Set(Object.values(p && typeof p === 'object' ? p : {}).map(v => (v && typeof v.path === 'string' && v.path.startsWith('/') ? v.path : '')).filter(Boolean))]
}
export async function goneBranches(h: Host, home: string): Promise<Branch[]> {
  const out: Branch[] = []
  const { reg } = await readRegistry(h, home)
  const owned = new Map<string, string>() // repo\0branch -> the owner thread
  for (const e of Object.values(reg)) if (typeof e?.repo === 'string' && typeof e?.branch === 'string' && typeof e?.thread === 'string') owned.set(`${e.repo}\0${e.branch}`, e.thread)
  for (const repo of await projectRepos(h, home)) {
    const refs = await git(h, repo, 'for-each-ref', '--format=%(refname:short)%09%(upstream:track)%09%(HEAD)', 'refs/heads')
    if (refs.code !== 0) continue
    const wts = await git(h, repo, 'worktree', 'list', '--porcelain')
    if (wts.code !== 0) continue // what is checked out where is unknown: nothing is offered for this repository
    const checkedOut = new Set([...wts.out.matchAll(/^branch refs\/heads\/(.+)$/gm)].map(m => m[1]!))
    for (const line of refs.out.split('\n')) {
      const [name = '', track = '', head = ''] = line.split('\t')
      if (!name || !/\[gone\]/.test(track) || head.trim() === '*' || checkedOut.has(name) || KEEP_NAMES.has(name)) continue
      const owner = owned.get(`${repo}\0${name}`)
      if (owner && !['closed', 'gone'].includes(await ownerState(h, home, owner))) continue // an open or parked thread owns it
      out.push({ repo, branch: name })
    }
  }
  return out
}

// ---- finished threads that are still open -----------------------------------------------------------------------------------------------------------
export async function finishedOpenThreads(h: Host, home: string, now: number): Promise<string[]> {
  const out: string[] = []
  for (const { name } of (await liveNames(h, home)).slice(0, 500)) {
    if (!/^t\d+$/.test(name)) continue
    const t = await readJson<{ state?: string; finished?: unknown; keep?: unknown } | null>(h, `${threadsDir(home)}/${name}/thread.json`, null)
    const at = Number(t?.finished)
    if (t?.state === 'open' && at > 0 && now - at >= FINISHED_MIN_MS && t.keep !== true) out.push(name)
  }
  return out
}

// ---- the whole scan ---------------------------------------------------------------------------------------------------------------------------------------
export async function scanCleanup(h: Host, o: { forge?: boolean; self?: string; cap?: number } = {}): Promise<Scan> {
  const home = await homeDir(h)
  const now = await h.clock.now()
  const s = emptyScan(now)
  s.memory = await scanMemory(h, home)
  const a = await analyseWorktrees(h, { forge: o.forge !== false, self: o.self, cap: o.cap ?? 1000 }).catch(() => null)
  if (a) {
    s.worktrees = {
      items: a.safe.slice(0, MAX_LIST).map(r => ({ repo: r.repo, path: r.path, branch: r.branch, kb: r.kb })),
      folders: a.orphans.filter(x => x.verdict === 'safe-orphan').slice(0, MAX_LIST).map(x => ({ path: x.path, kb: x.kb })),
      more: Math.max(0, a.safe.length - MAX_LIST) + a.more,
    }
  }
  s.branches = (await goneBranches(h, home).catch(() => [])).slice(0, MAX_LIST)
  s.threads = (await finishedOpenThreads(h, home, now).catch(() => [])).slice(0, MAX_LIST)
  return s
}

// ---- the removal of the worktree and branch groups (the `cleanrun` job): only what was offered AND is found by the same rules now -----------------------------------
export type Offered = { worktrees?: { repo: string; path: string }[]; folders?: string[]; branches?: Branch[] }
export async function runCleanup(h: Host, o: Offered, opts: { self?: string } = {}): Promise<{ ok: boolean; text: string }> {
  const home = await homeDir(h)
  const lines: string[] = []
  let ok = true
  if (o.worktrees?.length || o.folders?.length) {
    const only = new Set([...(o.worktrees ?? []).map(w => w.path), ...(o.folders ?? [])])
    const r = await pruneConfirm(h, { self: opts.self, cap: 1000, only })
    lines.push(r.text)
    ok = ok && r.ok
  }
  if (o.branches?.length) {
    const fresh = await goneBranches(h, home) // the same rules, now
    const key = (b: Branch) => `${b.repo}\0${b.branch}`
    const want = new Set(o.branches.map(key))
    const done: string[] = []
    const kept: string[] = []
    for (const b of fresh.filter(x => want.has(key(x)))) {
      const r = await git(h, b.repo, 'branch', '-d', '--', b.branch) // -d, never -D: git itself refuses a branch with commits that are not merged
      if (r.code === 0) done.push(b.branch)
      else kept.push(b.branch)
    }
    const notFound = o.branches.length - done.length - kept.length
    lines.push(`branches: deleted ${done.length}${done.length ? ` (${done.slice(0, 10).join(', ')}${done.length > 10 ? ', ...' : ''})` : ''}${kept.length ? `; kept ${kept.length} (git: not merged into the current branch, so not deleted: ${kept.slice(0, 10).join(', ')})` : ''}${notFound > 0 ? `; ${notFound} no longer match the rules` : ''}`)
    ok = ok && kept.length === 0
  }
  return { ok, text: lines.join('\n') || 'nothing to do' }
}
