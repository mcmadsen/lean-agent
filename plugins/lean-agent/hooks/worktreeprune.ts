// Bulk worktree cleanup ("prune"): a deterministic analysis of the linked worktrees of a project's repository, no model call.
// Per worktree one verdict:
//   SAFE   all of: nothing uncommitted (untracked files that are not ignored count), no unpushed commit, the branch merged into the default
//          branch OR its remote branch gone / merged OR its PR closed / merged (when the forge answers), the owner thread closed / gone / none,
//          not marked shared, not the cwd of a running session, not the current session's folder, idle for worktrees.pruneMinDays (default 3);
//   KEEP   with the reason(s) (dirty: N files; unpushed: N commits; branch not merged: <sha>; owner t5 open; shared; too recent; running session);
//   REVIEW git or the forge did not answer: nothing is guessed, nothing is removed.
// Which worktrees: the ones worktrees.json knows, and with worktrees.pruneUnregistered also every other linked worktree git lists for the repo.
// The main checkout, a project's own folder and the current session's folder are never candidates. `confirm` removes exactly the SAFE ones with
// `git worktree remove` (never --force: git itself refuses a dirty or locked one), keeps every branch, drops the registry entries.
import { ANALYSE_CAP, DU_MS, GIT_MS, SIZE_CUT, clearHeavyCache, fromCache, toCache } from './heavy'
import { findOrphans, gb, orphanLines, refreshSpace, removeOrphan, scanFolder } from './worktreespace'
import type { Orphan, OrphanScan } from './worktreespace'
import { runGet } from './forgeget'
import { removeWorktree, resumeRemovals } from './worktreeremove'
import { parseOrigin } from './prhost'
import { parseLinked, dropEntriesAt, ownerState, readRegistry } from './worktreereg'
import type { WtEntry } from './worktreereg'
import { recentPrompts, seenSince, PLAIN_HINT } from './humanprompts'
import { homeDir, leanDir, readJson, realPath } from './state'
import type { Host } from './state'

export type Verdict = 'safe' | 'keep' | 'review'
export type PruneRow = { repo: string; path: string; branch: string; keys: string[]; verdict: Verdict; why: string; kb?: number }
export type Analysis = { rows: PruneRow[]; safe: PruneRow[]; keep: number; review: number; kb: number; text: string; more: number // more: candidates past the per-call cap (not analysed)
  orphans: Orphan[] // folders under ~/.lean-agent/worktrees that are no linked worktree (worktreespace.ts), apart from the worktree rows
  orphanMore: number
  folders: { total: number; linked: number }
  listed: ReadonlySet<string> // the real paths git listed / worktrees.json names (the removal of an orphan checks them again)
  registered: ReadonlySet<string>
}
export type PruneOpts = {
  project?: string // only this project's repository (a thread); default every project
  self?: string // the current session's folder: never a candidate
  forge?: boolean // ask the forge about a branch that is not merged (default true; false = local git only, no network)
  unregistered?: boolean // default: worktrees.pruneUnregistered
  minDays?: number // default: worktrees.pruneMinDays
  fresh?: boolean // ignore the 5-minute cache (the confirm form judges what is there now)
  cap?: number // worktrees analysed per call (default ANALYSE_CAP = 40)
  only?: ReadonlySet<string> // pruneConfirm: remove only these paths, and only those the rules find safe NOW (the once-a-day question: what the user said yes to)
  deadlineMs?: number // the automatic cleanup (cleanup.ts): an absolute Date.now() past which no further worktree is analysed (counted as "not analysed"), no size is measured and nothing is cached
  onProgress?: (done: number, total: number, line?: string) => Promise<void> | void // a background job (jobwork.ts): told after every worktree (and the finished row's line), so "18 of 44" can be shown
}

const DAY = 86_400_000
const abs = (p: unknown): p is string => typeof p === 'string' && p.startsWith('/')

// ---- config ---------------------------------------------------------------------------------------------------------------------------------
export async function pruneConfig(h: Host, home: string): Promise<{ minDays: number; unregistered: boolean }> {
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const d = cfg?.['worktrees.pruneMinDays'] ?? cfg?.worktrees?.pruneMinDays
  const u = cfg?.['worktrees.pruneUnregistered'] ?? cfg?.worktrees?.pruneUnregistered
  return { minDays: typeof d === 'number' && Number.isFinite(d) && d >= 0 ? d : 3, unregistered: u === true }
}

// ---- git, sessions, size --------------------------------------------------------------------------------------------------------------------
type G = { code: number; out: string; err: string }
async function git(h: Host, dir: string, ...a: string[]): Promise<G> {
  return gitMs(h, dir, GIT_MS, ...a)
}
async function gitMs(h: Host, dir: string, ms: number, ...a: string[]): Promise<G> {
  try {
    const r = await h.process.run(['git', '-C', dir, ...a], { timeoutMs: ms })
    return { code: r.exitCode, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() }
  } catch (e) {
    return { code: 127, out: '', err: String((e as Error)?.message ?? e) }
  }
}

// the running sessions' folders (`claude agents --json --all`): null = the listing did not answer, so nobody can say what is running
export type Sess = { cwd: string; name: string }
export async function runningSessions(h: Host): Promise<Sess[] | null> {
  try {
    const r = await h.process.run(['claude', 'agents', '--json', '--all'], { timeoutMs: 15_000 })
    if (r.exitCode !== 0) return null
    const v = JSON.parse(r.stdout)
    const list = Array.isArray(v) ? v : v && typeof v === 'object' ? ((v as any).agents ?? (v as any).sessions ?? (v as any).items) : null
    if (!Array.isArray(list)) return null
    const out: Sess[] = []
    for (const x of list) {
      if (!x || typeof x !== 'object' || x.archived === true || typeof x.cwd !== 'string' || !x.cwd) continue
      const st = String(x.state ?? x.status ?? '').toLowerCase()
      const live = Number(x.pid) > 0 || !['', 'idle', 'done', 'completed', 'stopped', 'exited', 'archived', 'closed'].includes(st)
      if (live) out.push({ cwd: x.cwd, name: String(x.name ?? '') })
    }
    return out
  } catch {
    return null
  }
}

export const fmtKb = (kb: number): string => (kb >= 1_048_576 ? `${(kb / 1_048_576).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : `${kb} KB`)
export const gbText = (kb: number): string => {
  const g = kb / 1_048_576
  return g >= 0.05 || kb === 0 ? g.toFixed(1) : '<0.1'
}
async function sizeKb(h: Host, path: string): Promise<number | undefined> {
  try {
    const r = await h.process.run(['du', '-sk', path], { timeoutMs: DU_MS })
    const n = Number(/^\s*(\d+)/.exec(r.stdout ?? '')?.[1])
    return Number.isFinite(n) ? n : undefined
  } catch {
    return undefined
  }
}

// ---- the forge ------------------------------------------------------------------------------------------------------------------------------
export type Pr = { state: 'merged' | 'closed' | 'open' | 'none' | 'n/a' | 'error'; heads: string[]; why?: string }
// GitHub: [{state, merged_at, head:{sha}}]; Azure DevOps: {value:[{status, lastMergeSourceCommit:{commitId}}]}
export function prFrom(text: string): Pr {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return { state: 'error', heads: [], why: 'the forge answer is no JSON' }
  }
  const list: any[] | null = Array.isArray(v) ? v : Array.isArray((v as any)?.value) ? (v as any).value : null
  if (!list) return { state: 'error', heads: [], why: 'the forge answer is no list of pull requests' }
  if (!list.length) return { state: 'none', heads: [] }
  const states = list.map(p => {
    const s = String(p?.status ?? p?.state ?? '').toLowerCase()
    if (p?.merged_at || s === 'completed' || s === 'merged') return 'merged'
    if (s === 'abandoned' || s === 'closed') return 'closed'
    if (s === 'active' || s === 'open' || s === 'notset') return 'open'
    return 'unknown'
  })
  const heads = list.map(p => String(p?.head?.sha ?? p?.lastMergeSourceCommit?.commitId ?? '')).filter(Boolean)
  if (states.includes('unknown')) return { state: 'error', heads, why: 'a pull request state is not understood' }
  const state = states.includes('open') ? 'open' : states.includes('merged') ? 'merged' : 'closed'
  return { state, heads }
}

// the pull requests of a branch, read through the mod's own GET (forgeget.ts); a host that is neither GitHub nor Azure DevOps has none to ask (n/a)
async function forgeGet(h: Host, origin: string, branch: string): Promise<Pr> {
  const o = parseOrigin(origin)
  if (o.kind === 'other') return { state: 'n/a', heads: [] }
  try {
    const r =
      o.kind === 'github'
        ? await runGet(h, { host: 'github', path: `repos/${encodeURIComponent(o.owner)}/${encodeURIComponent(o.repo)}/pulls`, query: { head: `${o.owner}:${branch}`, state: 'all', per_page: '10' }, select: ['state', 'merged_at', 'head.sha'] })
        : await runGet(h, { host: 'ado', org: o.org, project: o.project, path: `git/repositories/${encodeURIComponent(o.repo)}/pullRequests`, query: { 'searchCriteria.sourceRefName': `refs/heads/${branch}`, 'searchCriteria.status': 'all', $top: '10' }, select: ['value.status', 'value.lastMergeSourceCommit.commitId'] })
    return prFrom(r.text)
  } catch (e) {
    return { state: 'error', heads: [], why: String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 100) }
  }
}

// ---- the analysis ---------------------------------------------------------------------------------------------------------------------------
type Ctx = { h: Host; home: string; now: number; minDays: number; forge: boolean; self: string; sessions: () => Promise<Sess[] | null>; projectDirs: Set<string>; def: Map<string, string | null>; prs: Map<string, Pr> }

async function defaultBranch(c: Ctx, repo: string): Promise<string | null> {
  if (c.def.has(repo)) return c.def.get(repo)!
  const cand: string[] = []
  const head = await git(c.h, repo, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
  if (head.code === 0 && head.out) cand.push(head.out)
  cand.push('origin/main', 'origin/master', 'main', 'master')
  let found: string | null = null
  for (const ref of cand) {
    if ((await git(c.h, repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)).code === 0) {
      found = ref
      break
    }
  }
  c.def.set(repo, found)
  return found
}

async function prOf(c: Ctx, repo: string, branch: string): Promise<Pr> {
  const k = `${repo}\n${branch}`
  const hit = c.prs.get(k)
  if (hit) return hit
  const o = await git(c.h, repo, 'remote', 'get-url', 'origin')
  const pr: Pr = o.code === 0 && o.out ? await forgeGet(c.h, o.out, branch) : { state: 'n/a', heads: [] }
  c.prs.set(k, pr)
  return pr
}

type Verd = { verdict: Verdict; why: string }
async function judge(c: Ctx, repo: string, w: { path: string; head: string; branch: string }, entries: [string, WtEntry][]): Promise<Verd> {
  const h = c.h
  const keep: string[] = []
  const unknown: string[] = []
  const real = await realPath(h, w.path)
  // cheap, definite reasons first: a worktree that is somebody's is never looked into
  if (c.projectDirs.has(real)) keep.push('a project\'s own folder')
  if (c.self && ((await realPath(h, c.self)) === real || (await realPath(h, c.self)).startsWith(real + '/'))) keep.push('this session\'s folder')
  for (const [, e] of entries) {
    if (e.shared === true && !keep.includes('shared')) keep.push('shared')
    if (typeof e.thread === 'string' && e.thread) {
      const st = await ownerState(h, c.home, e.thread)
      if (st === 'unreadable') unknown.push(`owner ${e.thread} unreadable`)
      else if (st !== 'closed' && st !== 'gone') keep.push(`owner ${e.thread} ${st}`)
    }
  }
  if (!keep.length) {
    const ss = await c.sessions()
    if (!ss) unknown.push('running sessions unknown')
    else for (const s of ss) {
      const sc = await realPath(h, s.cwd)
      if (sc === real || sc.startsWith(real + '/')) keep.push(`cwd of a running session${s.name ? ` (${s.name})` : ''}`)
    }
  }
  if (keep.length) return { verdict: 'keep', why: [...new Set(keep)].join('; ') }

  // git: uncommitted work
  const st = await git(h, w.path, 'status', '--porcelain', '--untracked-files=all')
  if (st.code !== 0) unknown.push('git status did not answer')
  else if (st.out) keep.push(`dirty: ${st.out.split('\n').filter(Boolean).length} files`)

  // git: the default branch, merged, unpushed, remote gone
  const def = await defaultBranch(c, repo)
  let merged = false
  let known = true
  if (!def) {
    unknown.push('default branch unknown')
    known = false
  } else {
    const m = await git(h, w.path, 'merge-base', '--is-ancestor', 'HEAD', def)
    if (m.code === 0) merged = true
    else if (m.code !== 1) {
      unknown.push('git merge-base did not answer')
      known = false
    }
  }
  let unpushed = 0
  if (known && def) {
    const u = await git(h, w.path, 'rev-list', '--count', 'HEAD', '--not', '--remotes', def)
    if (u.code === 0 && /^\d+$/.test(u.out)) unpushed = Number(u.out)
    else {
      unknown.push('git rev-list did not answer')
      known = false
    }
  }
  let gone = false
  let remoteMerged = false
  if (known && !merged && def && w.branch) {
    const up = await git(h, w.path, 'for-each-ref', '--format=%(upstream:short)|%(upstream:track)', `refs/heads/${w.branch}`)
    const [ref = '', track = ''] = up.code === 0 ? up.out.split('|') : []
    gone = /gone/.test(track)
    if (ref && !gone) remoteMerged = (await git(h, w.path, 'merge-base', '--is-ancestor', ref, def)).code === 0
  }
  let pr: Pr = { state: 'n/a', heads: [] }
  const needForge = known && !merged && !remoteMerged && (!gone || unpushed > 0) && !!w.branch && c.forge
  if (needForge) pr = await prOf(c, repo, w.branch)
  const prDone = pr.state === 'merged' || pr.state === 'closed'
  if (known && unpushed > 0 && prDone && pr.heads.includes(w.head)) unpushed = 0 // the pull request carried this very tip
  if (unpushed > 0) keep.push(`unpushed: ${unpushed} commit${unpushed === 1 ? '' : 's'}`)
  if (known && !merged && !remoteMerged && !gone && !prDone) {
    if (pr.state === 'error') {
      if (!keep.length) unknown.push(`forge did not answer (${pr.why ?? 'error'})`)
    } else keep.push(`branch not merged: ${w.head.slice(0, 8) || 'no head'}${pr.state === 'open' ? ' (PR open)' : ''}`)
  }

  // idle long enough
  if (c.minDays > 0) {
    const ct = await git(h, w.path, 'log', '-1', '--format=%ct')
    const rl = await git(h, w.path, 'reflog', '-1', '--date=unix', '--format=%gd')
    const times: number[] = []
    if (ct.code === 0 && /^\d+$/.test(ct.out)) times.push(Number(ct.out) * 1000)
    const rm = rl.code === 0 ? /@\{(\d+)\}/.exec(rl.out) : null
    if (rm) times.push(Number(rm[1]) * 1000)
    if (!times.length) unknown.push('last activity unknown')
    else {
      const days = (c.now - Math.max(...times)) / DAY
      if (days < c.minDays) keep.push(`too recent: ${days < 0 ? 0 : days.toFixed(1)} d (rule: ${c.minDays} d)`)
    }
  }
  if (keep.length) return { verdict: 'keep', why: keep.join('; ') }
  if (unknown.length) return { verdict: 'review', why: unknown.join('; ') }
  // `git worktree remove` (without --force) refuses modified and untracked files but deletes IGNORED ones (.env, node_modules, build output): the line says so
  const ig = await git(h, w.path, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory')
  const ignored = ig.code === 0 ? ig.out.split('\n').filter(Boolean) : []
  const note = ignored.length ? `, ${ignored.length} ignored ${ignored.length === 1 ? 'entry' : 'entries'} go with it (${ignored.slice(0, 3).join(' ')}${ignored.length > 3 ? ' ...' : ''})` : ''
  return { verdict: 'safe', why: `${merged ? `merged into ${def}` : remoteMerged ? 'remote branch merged' : gone ? 'remote branch gone' : `PR ${pr.state}`}${note}` }
}

// the registry entries by the real path of their worktree, read once per analysis (a lookup per worktree used to stat every entry again)
const byRealPath = async (h: Host, entries: Record<string, WtEntry>): Promise<Map<string, [string, WtEntry][]>> => {
  const out = new Map<string, [string, WtEntry][]>()
  for (const [k, e] of Object.entries(entries)) {
    if (!e || typeof e !== 'object' || !abs(e.path)) continue
    const real = await realPath(h, e.path)
    out.set(real, [...(out.get(real) ?? []), [k, e]])
  }
  return out
}
type RepoRows = { rows: PruneRow[]; more: number }

export async function analyseWorktrees(h: Host, o: PruneOpts = {}): Promise<Analysis> {
  const home = await homeDir(h)
  const cfg = await pruneConfig(h, home)
  const { reg, damaged } = await readRegistry(h, home)
  if (damaged) return finish(h, home, [], 'worktrees.json is not a JSON object (damaged): nothing can be said about the owners, nothing is pruned')
  const projects = await readJson<Record<string, any>>(h, `${leanDir(home)}/projects.json`, {})
  const projectDirs = new Set<string>()
  const repos = new Map<string, string>() // real path of the repository -> its path as given
  const addRepo = async (p: unknown) => {
    if (abs(p) && (await h.fs.exists(p).catch(() => false))) repos.set(await realPath(h, p), p)
  }
  for (const [name, p] of Object.entries(projects)) {
    if (!abs(p?.path)) continue
    projectDirs.add(await realPath(h, p.path))
    if (!o.project || o.project === name) await addRepo(p.path)
  }
  for (const [k, e] of Object.entries(reg)) if (e && typeof e === 'object' && (!o.project || k.startsWith(`${o.project}/`))) await addRepo(e.repo)
  const now = await h.clock.now()
  let sess: Promise<Sess[] | null> | undefined
  const c: Ctx = { h, home, now, minDays: o.minDays ?? cfg.minDays, forge: o.forge !== false, self: o.self ?? '', sessions: () => (sess ??= runningSessions(h)), projectDirs, def: new Map(), prs: new Map() }
  const unreg = o.unregistered ?? cfg.unregistered
  const rows: PruneRow[] = []
  const seen = new Set<string>()
  const owners = await byRealPath(h, reg)
  const listed = new Set<string>()
  const late = () => o.deadlineMs !== undefined && Date.now() > o.deadlineMs
  let budget = Math.max(0, o.cap ?? ANALYSE_CAP) // worktrees still allowed to be analysed in this call (a cached repository costs none)
  let more = 0
  let seenN = 0 // worktrees looked at so far / listed by the repositories asked so far (the job's "18 of 44")
  let listedN = 0
  const tell = async (line?: string): Promise<void> => {
    if (o.onProgress) await Promise.resolve(o.onProgress(seenN, listedN, line)).catch(() => undefined)
  }
  const regSig = JSON.stringify(reg)
  for (const [rrepo, repo] of [...repos].sort((a, b) => a[1].localeCompare(b[1]))) {
    const l = await git(h, repo, 'worktree', 'list', '--porcelain')
    if (l.code !== 0) {
      // git did not answer for this repository: its registered worktrees cannot be judged (never guessed)
      for (const [k, e] of Object.entries(reg)) {
        if (!e || typeof e !== 'object' || !abs(e.path) || !abs(e.repo) || (await realPath(h, e.repo)) !== rrepo || seen.has(await realPath(h, e.path))) continue
        seen.add(await realPath(h, e.path))
        rows.push({ repo, path: e.path, branch: String(e.branch ?? ''), keys: [k], verdict: 'review', why: `git worktree list did not answer in ${repo}` })
      }
      continue
    }
    for (const w of parseLinked(l.out)) listed.add(await realPath(h, w.path)) // (for the orphan folders: what git knows, cached or not)
    listedN += Math.max(0, parseLinked(l.out).length - 1) // (the main checkout is not a candidate)
    await tell()
    // what this repository's answer rests on: its worktree list, the registry, the rules of the run (the thread / session states age out with the 5 minutes)
    const key = `prune:${rrepo}`
    const sig = JSON.stringify([l.out, regSig, unreg, c.minDays, c.forge, c.self, [...projectDirs].sort()])
    const hit = o.fresh ? undefined : await fromCache<RepoRows>(h, key, sig)
    if (hit) {
      for (const r of hit.rows) seen.add(await realPath(h, r.path))
      rows.push(...hit.rows.map(r => ({ ...r })))
      more += hit.more
      seenN += Math.max(0, parseLinked(l.out).length - 1)
      await tell()
      continue
    }
    const mine: PruneRow[] = []
    let mineMore = 0
    for (const w of parseLinked(l.out).sort((a, b) => a.path.localeCompare(b.path))) {
      const real = await realPath(h, w.path)
      if (real === rrepo || seen.has(real)) continue // the main checkout, or listed by another project's repository already
      seenN++
      const entries = owners.get(real) ?? []
      if (!entries.length && !unreg) {
        await tell()
        continue
      }
      seen.add(real)
      if (budget <= 0 || late()) {
        mineMore++ // past the cap (or the deadline): counted, not analysed (no git, no du)
        continue
      }
      budget--
      const v = await judge(c, repo, w, entries)
      mine.push({ repo, path: w.path, branch: w.branch, keys: entries.map(([k]) => k), ...v })
      await tell(rowLine(home, mine[mine.length - 1]!).replace(SIZE_CUT, 'size pending')) // (the sizes follow, one folder at a time)
    }
    for (const r of mine) if (r.verdict === 'safe' && !late()) r.kb = await sizeKb(h, r.path)
    if (!late()) await toCache(h, key, sig, { rows: mine.map(r => ({ ...r })), more: mineMore } satisfies RepoRows) // (an answer cut short by the deadline is never reused)
    rows.push(...mine)
    more += mineMore
  }
  // folders under ~/.lean-agent/worktrees that no repository lists and no registry entry names (worktreespace.ts): listed apart, removed only by the confirm form
  const registered = new Set(owners.keys())
  const scan = await findOrphans(h, { home, project: o.project, listed, registered, minDays: c.minDays, now, sessions: async () => await c.sessions(), cap: o.cap, fresh: o.fresh }).catch(() => ({ orphans: [], more: 0, folders: 0, linked: 0 }) as OrphanScan)
  return finish(h, home, rows, undefined, more, { scan, listed, registered })
}

const shortPath = (home: string, p: string) => (p.startsWith(home + '/') ? `~${p.slice(home.length)}` : p)
const TAG = { safe: 'SAFE  ', keep: 'KEEP  ', review: 'REVIEW' } as const
export const rowLine = (home: string, r: PruneRow): string => `${TAG[r.verdict]} ${r.branch || '(detached)'} ${shortPath(home, r.path)}: ${r.why}${r.verdict === 'safe' ? `, ${r.kb === undefined ? SIZE_CUT : fmtKb(r.kb)}` : ''}`
type Orph = { scan: OrphanScan; listed: ReadonlySet<string>; registered: ReadonlySet<string> }
function finish(h: Host, home: string, rows: PruneRow[], failed?: string, more = 0, orph?: Orph): Analysis {
  const safe = rows.filter(r => r.verdict === 'safe')
  const keep = rows.filter(r => r.verdict === 'keep').length
  const review = rows.filter(r => r.verdict === 'review').length
  const kb = safe.reduce((n, r) => n + (r.kb ?? 0), 0)
  const unsized = safe.filter(r => r.kb === undefined).length
  const lines = rows.map(r => rowLine(home, r))
  const total = `${safe.length} safe to prune (${safe.length ? `${kb} KB = ${fmtKb(kb)}${unsized ? `, ${unsized} not measured (cut at 5 s)` : ''}` : '0 KB'}), ${keep} kept, ${review} to review`
  const cut = more ? [`not analysed: ${more} more (${ANALYSE_CAP} worktrees are analysed per call; prune the safe ones, then ask again)`] : []
  const scan = orph?.scan ?? { orphans: [], more: 0, folders: 0, linked: 0 }
  const text = failed ? failed : [...lines, ...cut, total, ...orphanLines(scan, home)].join('\n')
  return { rows, safe, keep, review, kb, text, more, orphans: scan.orphans, orphanMore: scan.more, folders: { total: scan.folders, linked: scan.linked }, listed: orph?.listed ?? new Set(), registered: orph?.registered ?? new Set() }
}

// ---- the actions ----------------------------------------------------------------------------------------------------------------------------
// the dry run: the analysis as text, nothing is changed
export async function pruneDryRun(h: Host, o: PruneOpts = {}): Promise<{ ok: boolean; text: string; a: Analysis }> {
  const a = await analyseWorktrees(h, o)
  const hint = a.safe.length ? '\nDry run: nothing was removed. The confirm form removes the safe ones (git worktree remove, never --force; branches stay).' : ''
  return { ok: true, text: a.text + hint, a }
}

// confirm: exactly the SAFE ones (analysed again now), `git worktree remove` without --force, the branch stays, the registry entry goes
export async function pruneConfirm(h: Host, o: PruneOpts = {}): Promise<{ ok: boolean; text: string; removed: string[] }> {
  const a = await analyseWorktrees(h, { ...o, fresh: true })
  clearHeavyCache() // what is removed changes the worktree lists
  const home = await homeDir(h)
  const only = o.only
  const safe = only ? a.safe.filter(r => only.has(r.path)) : a.safe
  const removed: PruneRow[] = []
  const failed: string[] = []
  // (1.0.52) one worktree after the other, in steps that can be resumed (worktreeremove.ts): the old single `git worktree remove` had a fixed 30 s and left a half-deleted
  // folder that git still listed; now a worktree is first renamed away from its place, then emptied with its own long limit, then dropped by git and verified
  const unfinished: string[] = []
  for (const r of safe) {
    const x = await removeWorktree(h, r.repo, r.path)
    if (x.state === 'removed') removed.push(r)
    else if (x.state === 'unfinished') unfinished.push(x.text)
    else failed.push(x.text)
  }
  if (!only) for (const repo of [...new Set(safe.map(r => r.repo))]) for (const x of await resumeRemovals(h, repo)) if (x.state !== 'removed') unfinished.push(x.text)
  // orphan folders (no repository knows them): only the SAFE-ORPHAN ones, one `rm -rf` of that exact folder each after its own checks (worktreespace.ts removeOrphan)
  const orphGone: string[] = []
  const orphFail: string[] = []
  const minDays = o.minDays ?? (await pruneConfig(h, home)).minDays
  // right before each `rm` (the git removals above can take a while): untouched for minDays still, and no running session in it now
  const recheck = async (folder: string, real: string): Promise<string | null> => {
    const sc = await scanFolder(h, folder)
    const idle = sc.newestMs > 0 ? ((await h.clock.now()) - sc.newestMs) / DAY : Infinity
    if (minDays > 0 && idle < minDays) return `touched ${idle < 0 ? 0 : idle.toFixed(1)} d ago since the analysis (rule: ${minDays} d)`
    const ss = await runningSessions(h)
    if (!ss) return 'running sessions unknown'
    return ss.some(s => s.cwd === folder || s.cwd === real || s.cwd.startsWith(`${real}/`) || s.cwd.startsWith(`${folder}/`)) ? 'a running session is in it now' : null
  }
  for (const x of a.orphans.filter(x => x.verdict === 'safe-orphan' && (!only || only.has(x.path)))) {
    const r = await removeOrphan(h, x, { listed: a.listed, registered: a.registered, recheck })
    if (r.ok) orphGone.push(r.text)
    else orphFail.push(r.text)
  }
  if (orphGone.length) clearHeavyCache()
  const dropped = removed.length ? await dropEntriesAt(h, removed.map(r => r.path)).catch(() => [] as string[]) : []
  const kb = removed.reduce((n, r) => n + (r.kb ?? 0), 0)
  const kept = a.rows.filter(r => r.verdict !== 'safe')
  const lines = [
    `removed ${removed.length} worktree${removed.length === 1 ? '' : 's'}${removed.length ? ` (${fmtKb(kb)})` : ''}${removed.length ? `: ${removed.map(r => `${r.branch || '(detached)'} ${shortPath(home, r.path)}`).join('; ')}` : ''}`,
    ...(removed.length ? [`branches kept; registry entries dropped: ${dropped.length ? dropped.join(', ') : 'none (it had none)'}`] : []),
    ...(failed.length ? [`not removed (checked or refused, nothing forced): ${failed.join('; ')}`] : []),
    ...(unfinished.length ? [`UNFINISHED (resumes at the next prune; nothing half-removed stands in its old place): ${unfinished.join('; ')}`] : []),
    `kept ${kept.length}${kept.length ? `: ${kept.map(r => `${r.verdict === 'review' ? 'REVIEW ' : ''}${r.branch || '(detached)'} (${r.why})`).join('; ')}` : ''}`,
    ...(a.more ? [`not analysed: ${a.more} more (${ANALYSE_CAP} worktrees are analysed per call): run it again for the next ones`] : []),
    ...(orphGone.length ? [`removed ${orphGone.length} orphan folder${orphGone.length === 1 ? '' : 's'} (${gb(a.orphans.filter(x => x.verdict === 'safe-orphan').reduce((n, x) => n + (x.kb ?? 0), 0))} counted before): ${orphGone.join('; ')}`] : []),
    ...(orphFail.length ? [`orphan folders not removed: ${orphFail.join('; ')}`] : []),
    ...(a.orphans.some(x => x.verdict === 'keep-recent') ? [`orphan folders kept (touched lately or a session is in them): ${a.orphans.filter(x => x.verdict === 'keep-recent').map(x => `${x.project}/${x.name}`).join(', ')}`] : []),
    ...(a.orphanMore ? [`not analysed: ${a.orphanMore} more orphan folders: run it again`] : []),
  ]
  return { ok: failed.length === 0 && unfinished.length === 0 && orphFail.length === 0, text: lines.join('\n'), removed: [...removed.map(r => r.path), ...a.orphans.filter(x => orphGone.some(g => g.startsWith(`${x.project}/${x.name} `))).map(x => x.path)] }
}

// ---- the doctor -----------------------------------------------------------------------------------------------------------------------------
// the doctor's step "worktrees": read-only; ONE summary line first, then the analysis
export async function worktreesStep(h: Host, o: PruneOpts = {}): Promise<string> {
  const a = await analyseWorktrees(h, o)
  if (!o.project) await refreshSpace(h, { worktrees: a.folders.linked, orphans: a.orphans.length + a.orphanMore }) // the size cache (space.json): this explicit step is allowed to `du` (hourly at most)
  return `${a.safe.length} safe to prune (${gbText(a.kb)} GB)\n${a.text}`
}

// `lean_doctor prune-worktrees` removes things: only when the user's own typed words (recorded by the desk, never a tool or a thread) ask for it
// An ORDER, not a question or a look: the message starts with the verb (after "please", "ok", "go ahead and", "can you" ...), names worktrees, is no question about what could be
// pruned and holds no negation or "later".
export function asksPrune(text: string): boolean {
  const t = text.toLowerCase().trim()
  if (/\blean_doctor\s+prune-worktrees\b/.test(t) && !/\b(don'?t|do not|never)\b/.test(t)) return true
  if (!/\bworktrees?\b/.test(t)) return false
  if (/\b(don'?t|do not|never|no need|not now|without|later|first show|just show|only show)\b/.test(t)) return false
  let rest = t
  let polite = false
  for (let i = 0; i < 4; i++) {
    const m = /^(?:please|pls|ok(?:ay)?|yes|yep|sure|now|and|then|go ahead(?: and)?|can you|could you|would you|will you)[\s,.:;-]+/.exec(rest)
    if (!m) break
    polite = polite || /(?:can|could|would|will) you/.test(m[0])
    rest = rest.slice(m[0].length)
  }
  if (/\?/.test(t) && !polite) return false
  return /^(?:prune|clean(?:\s?up|ed)?|remove|delete|tidy(?:\s?up)?|purge|clear(?:\s?out)?|get rid of)\b/.test(rest)
}
const WORDS_MS = 2 * 60 * 60 * 1000
const USED = 'worktrees.prune.used'
// the newest recorded prompt that orders the cleanup and was not spent by an earlier one (one typed order = one cleanup)
async function askedPrune(h: Host): Promise<{ ts: number } | null> {
  const now = await h.clock.now()
  const used = Number(await h.store.get(USED).catch(() => 0)) || 0
  const hit = [...(await recentPrompts(h).catch(() => []))].reverse().find(p => p.ts > used && now - p.ts <= WORDS_MS && asksPrune(p.text))
  return hit ? { ts: hit.ts } : null
}
export const userAskedPrune = async (h: Host): Promise<boolean> => !!(await askedPrune(h))
// The gate: the user's own typed order (mod store: prompts, and the spent mark). The desk calls this, then starts the removal as a background job (jobwork.ts);
// the job itself never needs the store. ok = ordered and now spent (one typed order = one cleanup).
export async function pruneAuthorize(h: Host): Promise<{ ok: true } | { ok: false; text: string }> {
  const ask = await askedPrune(h)
  if (!ask) {
    return { ok: false, text: `not done: no message typed by you ${await seenSince(h)} (last 2 h) orders the cleanup of worktrees. Nothing was removed. Ask the user, then they type it (for example "prune the worktrees"). ${PLAIN_HINT}. lean_doctor worktrees shows what would go` }
  }
  await h.store.set(USED, ask.ts).catch(() => undefined) // spent
  return { ok: true }
}
export async function pruneWorktreesFix(h: Host, o: PruneOpts = {}): Promise<{ ok: boolean; text: string }> {
  const g = await pruneAuthorize(h)
  if (!g.ok) return { ok: false, text: g.text }
  const r = await pruneConfirm(h, o)
  return { ok: r.ok, text: r.text }
}

// the doctor's info row (check): local git only, no network; paths already reported are returned so the old "closed thread" row skips them
export async function pruneInfoRow(h: Host): Promise<{ rows: string[]; skip: Set<string>; counts: { worktrees: number; orphans: number } }> {
  return infoOf(h, await analyseWorktrees(h, { forge: false }))
}
// the rows of a finished analysis (the background job keeps them for the doctor's check: jobwork.ts)
export async function infoOf(h: Host, a: Analysis): Promise<{ rows: string[]; skip: Set<string>; counts: { worktrees: number; orphans: number } }> {
  const skip = new Set<string>()
  for (const r of a.safe) skip.add(await realPath(h, r.path))
  const orph = a.orphans.length + a.orphanMore
  const safeOrph = a.orphans.filter(x => x.verdict === 'safe-orphan')
  return {
    rows: [
      ...(a.safe.length ? [`note ${a.safe.length} worktree${a.safe.length === 1 ? ' is' : 's are'} safe to prune (${gbText(a.kb)} GB): lean_doctor prune-worktrees`] : []),
      ...(orph ? [`note ${orph} orphan folder${orph === 1 ? '' : 's'} under ~/.lean-agent/worktrees (no repository lists ${orph === 1 ? 'it' : 'them'}), ${safeOrph.length} safe to remove (${gb(safeOrph.reduce((n, x) => n + (x.kb ?? 0), 0))}): type 'show the worktrees', then 'prune the worktrees'`] : []),
    ],
    skip,
    counts: { worktrees: a.folders.linked, orphans: orph },
  }
}
