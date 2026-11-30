// Where the space goes under ~/.lean-agent: orphan folders of ~/.lean-agent/worktrees (a folder that is no linked worktree any more: a leftover of a
// `git worktree remove` that did not finish, a deleted repository, a crash), the size warning, and the sizes of the other top-level folders.
// Everything here is BOUNDED and read-only except removeOrphan, which only runs behind the typed-order gate of the worktree prune (worktreeprune.ts):
//   - an orphan is looked at with one `du -sk` (DU_MS) and a walk of at most SCAN_ENTRIES directory entries (fs.list: the newest mtime, a file count);
//     at most ANALYSE_CAP orphans per call, the rest is counted ("not analysed: N more");
//   - the sizes of the big folders are computed ONLY by refreshSpace (an explicit doctor step, never at a session's start), at most hourly (the
//     top-level sizes once a day, within a 30 s budget), and written to ~/.lean-agent/space.json; the Health card and the doctor read that file and never compute.
//   - removeOrphan deletes ONE folder: its name is checked, the folder is no symlink, its real path is exactly <worktrees>/<project>/<name> under the real
//     worktrees folder, and it is still no linked worktree and no registry entry. `rm -rf -- <real path>`; nothing else.
import { ANALYSE_CAP, DU_MS, fromCache, toCache } from './heavy'
import { atomicWrite, homeDir, leanDir, readJson, realPath } from './state'
import type { Host } from './state'

export const SCAN_ENTRIES = 400 // directory entries looked at per orphan folder
export const SCAN_DIRS = 60 // directories listed per orphan folder
export const SPACE_TTL_MS = 3_600_000 // the worktrees size: at most hourly
export const DAILY_MS = 86_400_000 // the other top-level sizes: once a day
export const REFRESH_BUDGET_MS = 30_000 // all the `du` of the other top-level folders in one refresh
export const DU_BIG_MS = 15_000 // `du` of a folder that can hold dozens of GB (one per refresh, never on a hot path)
export const SPACE_FILE = (home: string) => `${leanDir(home)}/space.json`
export const worktreesRoot = (home: string) => `${leanDir(home)}/worktrees`
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const GB = 1_048_576 // KB

export type Orphan = { project: string; name: string; path: string; kb?: number; entries: number; capped: boolean; newestMs: number; verdict: 'safe-orphan' | 'keep-recent'; why: string }
export const gb = (kb: number): string => (kb >= GB ? `${(kb / GB).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : `${kb} KB`)

const abs = (p: unknown): p is string => typeof p === 'string' && p.startsWith('/')

async function duKb(h: Host, path: string, ms: number): Promise<number | undefined> {
  try {
    const r = await h.process.run(['du', '-sk', path], { timeoutMs: ms })
    const n = Number(/^\s*(\d+)/.exec(r.stdout ?? '')?.[1])
    return Number.isFinite(n) ? n : undefined
  } catch {
    return undefined
  }
}

// a bounded walk: how many entries, the newest mtime found (the folder's own included); never follows a link
export async function scanFolder(h: Host, root: string): Promise<{ entries: number; capped: boolean; newestMs: number }> {
  let entries = 0
  let dirs = 0
  let newest = 0
  let capped = false
  const own = await h.fs.stat(root).catch(() => null)
  newest = Number((own as { mtimeMs?: number } | null)?.mtimeMs) || 0
  const queue = [root]
  while (queue.length && !capped) {
    const d = queue.shift()!
    if (dirs++ >= SCAN_DIRS) {
      capped = true
      break
    }
    const list: any[] = await h.fs.list(d).catch(() => [])
    for (const en of list) {
      if (entries >= SCAN_ENTRIES) {
        capped = true
        break
      }
      entries++
      newest = Math.max(newest, Number(en.mtimeMs) || 0)
      if (en.kind === 'dir' && !en.isLink) queue.push(`${d}/${en.name}`)
    }
  }
  return { entries, capped, newestMs: newest }
}

// is this folder a linked worktree? Its `.git` is a FILE `gitdir: <repo>/.git/worktrees/<name>` and that folder exists. null = nothing says it is.
// alive = the admin folder exists and names THIS folder; copy = it exists but names another folder (the folder was copied); gone = it does not exist
// clone = its `.git` is a FOLDER: a repository of its own (a clone somebody keeps there, with history nothing else holds): never an orphan, never removed
export async function gitdirOf(h: Host, folder: string): Promise<{ state: 'none' | 'gone' | 'alive' | 'copy' | 'clone'; gitdir?: string }> {
  const t = await h.fs.read(`${folder}/.git`).catch(() => null)
  if (typeof t !== 'string') {
    const dot: any = await h.fs.stat(`${folder}/.git`).catch(() => null)
    return { state: dot && dot.kind === 'dir' ? 'clone' : 'none' }
  }
  const m = /^gitdir:\s*(.+)$/m.exec(t)
  const gitdir = m?.[1]?.trim()
  if (!gitdir || !abs(gitdir)) return { state: 'none' }
  if (!(await h.fs.exists(gitdir).catch(() => false))) return { state: 'gone', gitdir }
  const back = await h.fs.read(`${gitdir}/gitdir`).catch(() => null) // the admin folder's own note: "<worktree>/.git"
  if (typeof back === 'string' && back.trim()) {
    const named = back.trim().replace(/\/\.git$/, '')
    if ((await realPath(h, named)) !== (await realPath(h, folder))) return { state: 'copy', gitdir }
  }
  return { state: 'alive', gitdir }
}

export type Folders = { project: string; name: string; path: string }[]
// every folder of <worktrees>/<project>/ (two levels), names that are safe path parts only; at most 500
export async function listFolders(h: Host, home: string): Promise<Folders> {
  const out: Folders = []
  const root = worktreesRoot(home)
  for (const p of (await h.fs.list(root).catch(() => [])).filter(x => x.kind === 'dir' && NAME.test(x.name)).slice(0, 100)) {
    for (const n of (await h.fs.list(`${root}/${p.name}`).catch(() => [])).filter(x => x.kind === 'dir' && NAME.test(x.name))) {
      if (out.length >= 500) return out
      out.push({ project: p.name, name: n.name, path: `${root}/${p.name}/${n.name}` })
    }
  }
  return out
}

export type OrphanOpts = {
  home: string
  project?: string // only this project's folders (a thread)
  listed: ReadonlySet<string> // the real paths `git worktree list` named (every repo the analysis asked), may be empty
  registered: ReadonlySet<string> // the real paths of worktrees.json entries
  minDays: number
  now: number
  sessions: () => Promise<{ cwd: string }[] | null> // the running sessions' folders (null = unknown)
  cap?: number
  fresh?: boolean
}
export type OrphanScan = { orphans: Orphan[]; more: number; folders: number; linked: number }

export async function findOrphans(h: Host, o: OrphanOpts): Promise<OrphanScan> {
  const all = (await listFolders(h, o.home)).filter(f => !o.project || f.project === o.project)
  const orphanOf: { f: Folders[number]; real: string; why: string }[] = []
  let linked = 0
  for (const f of all) {
    const real = await realPath(h, f.path)
    if (o.listed.has(real) || o.registered.has(real)) {
      linked++
      continue
    }
    const g = await gitdirOf(h, f.path)
    if (g.state === 'alive' || g.state === 'clone') {
      linked++ // git's own admin folder names this folder: a worktree (of a repository the mod may not know); a clone is a repository of its own: never an orphan
      continue
    }
    orphanOf.push({ f, real, why: g.state === 'none' ? 'no .git file' : g.state === 'gone' ? `its gitdir is gone (${g.gitdir})` : `a copy: its .git belongs to another worktree (${g.gitdir})` })
  }
  const key = `orphans:${o.project ?? '*'}`
  const sig = JSON.stringify([orphanOf.map(x => x.real), o.minDays, [...o.registered].sort()])
  if (!o.fresh) {
    const hit = await fromCache<OrphanScan>(h, key, sig)
    if (hit) return { ...hit, orphans: hit.orphans.map(x => ({ ...x })) }
  }
  const sess = o.sessions ? await o.sessions().catch(() => null) : null
  const out: Orphan[] = []
  let more = 0
  const cap = o.cap ?? ANALYSE_CAP
  for (const x of orphanOf) {
    if (out.length >= cap) {
      more++
      continue
    }
    const sc = await scanFolder(h, x.f.path)
    const kb = await duKb(h, x.f.path, DU_MS)
    let verdict: Orphan['verdict'] = 'safe-orphan'
    const bits = [x.why]
    const idle = sc.newestMs > 0 ? (o.now - sc.newestMs) / 86_400_000 : Infinity
    if (sess === null) {
      verdict = 'keep-recent'
      bits.push('running sessions unknown')
    } else if (sess.some(s => abs(s.cwd) && (s.cwd === x.f.path || s.cwd === x.real || s.cwd.startsWith(`${x.real}/`) || s.cwd.startsWith(`${x.f.path}/`)))) {
      verdict = 'keep-recent'
      bits.push('cwd of a running session')
    }
    if (o.minDays > 0 && idle < o.minDays) {
      verdict = 'keep-recent'
      bits.push(`touched ${sc.newestMs > 0 ? `${idle < 0 ? 0 : idle.toFixed(1)} d ago` : 'at an unknown time'} (rule: ${o.minDays} d)`)
    } else if (sc.newestMs > 0) bits.push(`untouched ${Math.floor(idle)} d`)
    out.push({ project: x.f.project, name: x.f.name, path: x.f.path, ...(kb !== undefined ? { kb } : {}), entries: sc.entries, capped: sc.capped, newestMs: sc.newestMs, verdict, why: bits.join('; ') })
  }
  const scan: OrphanScan = { orphans: out, more, folders: all.length, linked }
  await toCache(h, key, sig, scan)
  return scan
}

export function orphanLines(scan: OrphanScan, home: string): string[] {
  if (!scan.orphans.length && !scan.more) return []
  const short = (p: string) => (p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p)
  const kb = scan.orphans.reduce((n, o) => n + (o.kb ?? 0), 0)
  const safe = scan.orphans.filter(o => o.verdict === 'safe-orphan')
  return [
    ...scan.orphans.map(o => `${o.verdict === 'safe-orphan' ? 'SAFE-ORPHAN ' : 'KEEP-RECENT '} ${short(o.path)}: ${o.why}, ${o.kb === undefined ? 'size unknown' : gb(o.kb)}, ${o.entries}${o.capped ? '+' : ''} entries`),
    ...(scan.more ? [`not analysed: ${scan.more} more orphan folders (${ANALYSE_CAP} are analysed per call)`] : []),
    `${scan.orphans.length + scan.more} orphan folder${scan.orphans.length + scan.more === 1 ? '' : 's'}, ${gb(kb)}${scan.more ? ' (of those analysed)' : ''}; ${safe.length} safe to remove (${gb(safe.reduce((n, o) => n + (o.kb ?? 0), 0))})`,
  ]
}

// ---- the removal (behind the typed-order gate only) ----------------------------------------------------------------------------------------
// One folder: `rm -rf -- <real path>` after every check. Returns the reason it refused, or the removed size.
// ctx.recheck (the confirm form): asked right before the `rm`, it says why NOT (the folder was touched, or a session is in it, since the analysis) or null
export async function removeOrphan(h: Host, o: Orphan, ctx: { listed: ReadonlySet<string>; registered: ReadonlySet<string>; recheck?: (folder: string, real: string) => Promise<string | null> }): Promise<{ ok: boolean; text: string }> {
  const home = await homeDir(h)
  const label = `${o.project}/${o.name}`
  if (!NAME.test(o.project) || !NAME.test(o.name) || o.name === '.' || o.name === '..' || o.project === '..') return { ok: false, text: `${label}: not removed (the name is no plain folder name)` }
  const path = `${worktreesRoot(home)}/${o.project}/${o.name}`
  const st = await h.fs.stat(path).catch(() => null)
  if (!st) return { ok: false, text: `${label}: not removed (it is gone already)` }
  if ((st as { isLink?: boolean }).isLink === true || st.kind !== 'dir') return { ok: false, text: `${label}: not removed (it is a link or no folder)` }
  const rootReal = await realPath(h, worktreesRoot(home))
  const real = await realPath(h, path)
  if (real !== `${rootReal}/${o.project}/${o.name}`) return { ok: false, text: `${label}: not removed (its real path ${real} is not exactly ${rootReal}/${o.project}/${o.name}: a link inside the path)` }
  if (ctx.listed.has(real) || ctx.registered.has(real)) return { ok: false, text: `${label}: not removed (git or worktrees.json knows it as a worktree now)` }
  const g = (await gitdirOf(h, path)).state
  if (g === 'alive') return { ok: false, text: `${label}: not removed (its .git points at a live worktree admin folder: git knows it)` }
  if (g === 'clone') return { ok: false, text: `${label}: not removed (its .git is a folder: a repository of its own, not a leftover worktree)` }
  const why = ctx.recheck ? await ctx.recheck(path, real).catch(() => 'the recheck did not answer') : null
  if (why) return { ok: false, text: `${label}: not removed (${why})` }
  const r = await h.process.run(['rm', '-rf', '--', real], { timeoutMs: 120_000 }).catch(() => ({ exitCode: 1, stdout: '', stderr: 'rm did not finish' }))
  if (r.exitCode !== 0) return { ok: false, text: `${label}: rm failed (${String(r.stderr ?? '').replace(/\s+/g, ' ').slice(0, 100) || `exit ${r.exitCode}`}); the folder may be partly removed: run it again` }
  return { ok: true, text: `${label} (${o.kb === undefined ? 'size unknown' : gb(o.kb)})` }
}

// ---- the size cache --------------------------------------------------------------------------------------------------------------------------
export type Space = {
  at: number // the worktrees size was computed
  worktreesKb: number
  worktrees: number // linked folders
  orphans: number
  dailyAt: number // the other folders were measured
  folders: { name: string; kb: number }[]
  ledgers: { name: string; bytes: number; mtimeMs: number }[]
}

export async function readSpace(h: Host): Promise<Space | null> {
  const s = await readJson<Space | null>(h, SPACE_FILE(await homeDir(h)), null).catch(() => null)
  return s && typeof s.worktreesKb === 'number' ? s : null
}

export async function warnGB(h: Host, home: string): Promise<number> {
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const v = cfg?.['worktrees.warnGB'] ?? cfg?.worktrees?.warnGB
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 20
}

// Computes what is due (the worktrees size hourly, the other folders daily) and writes the file. The ONLY place that runs `du` on the big folders:
// call it from an explicit doctor step (check, worktrees, fix, the export), NEVER from a session start, a timer, a render or a hook (a `du` over dozens of GB at
// the moment the app warms a session is exactly what must not happen: startup.test.ts). `counts` = the folders the caller knows.
export async function refreshSpace(h: Host, counts: { worktrees: number; orphans: number }, o: { force?: boolean } = {}): Promise<Space | null> {
  try {
    const home = await homeDir(h)
    const now = await h.clock.now()
    const old = await readSpace(h)
    const fresh = old && now >= old.at && now - old.at < SPACE_TTL_MS
    if (fresh && !o.force) return old
    const wkb = await duKb(h, worktreesRoot(home), DU_BIG_MS)
    const next: Space = { ...(old ?? { dailyAt: 0, folders: [], ledgers: [] }), at: now, worktreesKb: wkb ?? old?.worktreesKb ?? 0, worktrees: counts.worktrees, orphans: counts.orphans } as Space
    if (!old || now < old.dailyAt || now - old.dailyAt >= DAILY_MS || o.force) {
      const lean = leanDir(home)
      const folders: Space['folders'] = []
      const ledgers: Space['ledgers'] = []
      const t0 = Date.now() // one budget for all the `du` of this refresh: a step must not wait for minutes (the rest is measured at the next daily refresh)
      for (const en of (await h.fs.list(lean).catch(() => [])).slice(0, 60) as any[]) {
        if (en.kind === 'dir' && en.name !== 'worktrees' && !en.isLink && folders.length < 20 && Date.now() - t0 < REFRESH_BUDGET_MS) {
          const kb = await duKb(h, `${lean}/${en.name}`, DU_BIG_MS)
          if (kb !== undefined) folders.push({ name: en.name, kb })
        } else if (en.kind === 'file' && /^ledger.*\.jsonl$/.test(en.name)) {
          const s: any = await h.fs.stat(`${lean}/${en.name}`).catch(() => null)
          if (s) ledgers.push({ name: en.name, bytes: Number(s.size) || 0, mtimeMs: Number(s.mtimeMs) || 0 })
        }
      }
      next.folders = folders.sort((a, b) => b.kb - a.kb)
      next.ledgers = ledgers
      next.dailyAt = now
    }
    await atomicWrite(h, SPACE_FILE(home), JSON.stringify(next) + '\n')
    return next
  } catch {
    return null
  }
}

// The doctor / Health card lines, from the file alone (nothing is computed): the size warning, where the space goes, and an old big ledger
export async function spaceRows(h: Host): Promise<string[]> {
  try {
    const home = await homeDir(h)
    const s = await readSpace(h)
    if (!s) return []
    const rows: string[] = []
    const limit = await warnGB(h, home)
    if (limit > 0 && s.worktreesKb > limit * GB)
      rows.push(`note worktrees hold ${gb(s.worktreesKb)} (${s.worktrees} worktree${s.worktrees === 1 ? '' : 's'}, ${s.orphans} orphan folder${s.orphans === 1 ? '' : 's'}): type 'show the worktrees'`)
    const total = s.worktreesKb + s.folders.reduce((n, f) => n + f.kb, 0)
    if (limit > 0 && s.worktreesKb > limit * GB && s.folders.length) rows.push(`note ~/.lean-agent holds about ${gb(total)}: worktrees ${gb(s.worktreesKb)}, ${s.folders.slice(0, 4).map(f => `${f.name} ${gb(f.kb)}`).join(', ')}${s.ledgers.length ? `, ledger files ${gb(s.ledgers.reduce((n, l) => n + l.bytes / 1024, 0))}` : ''}`)
    const now = await h.clock.now()
    for (const l of s.ledgers) {
      if (/legacy/.test(l.name) && l.bytes > 10 * 1024 * 1024 && l.mtimeMs > 0 && now - l.mtimeMs > 14 * 86_400_000)
        rows.push(`note ${l.name} is ${gb(l.bytes / 1024)} and untouched since ${new Date(l.mtimeMs).toISOString().slice(0, 10)}: nothing reads it any more; lean-agent never deletes it by itself (remove it yourself if you do not need the old numbers)`)
    }
    return rows
  } catch {
    return []
  }
}
