// The retention rules and the safety primitives of the automatic cleanup of ~/.lean-agent (cleanup.ts, docs/cleanup.md). No model call anywhere.
// Config: cleanup.auto (true | ask | false) and one `cleanup.<name>Days` per kind of folder (0 = never); all registered in configkeys.ts.
// THE SAFETY PRIMITIVES, used by every deletion (a candidate that fails one is kept and the plan says why):
//   guard()        the path is absolute, has no `..` and no control character, lies under ~/.lean-agent in one of the folders this module may touch (TOP_OK),
//                  is no symlink, its real path is exactly <real ~/.lean-agent>/<its path> (no link anywhere in the path) and it is on the same device;
//   quiet()        nothing in it was modified in the last max(days, 1) days (a file: its mtime; a folder: its own mtime and `find -mtime`, which also looks
//                  at everything inside); an answer that did not come (find timed out) counts as "touched";
//   liveCorpus()   what the OPEN, PARKED, CLOSING and unreadable threads (and the desk's handover) say: a path one of them names is protected.
import { runningSessions } from './worktreeprune'
import type { Sess } from './worktreeprune'
import { homeDir, leanDir, readJson, realPath, threadsDir } from './state'
import type { Host } from './state'

export const DAY = 86_400_000
export type CleanAuto = 'on' | 'ask' | 'off'
export type CleanKey = 'worktreeDays' | 'depsDays' | 'logDays' | 'logMaxMB' | 'scratchDays' | 'workDays' | 'benchDays' | 'runsDays' | 'toolsDays' | 'outputDays' | 'backupDays' | 'ledgerArchiveDays' | 'mapsDays' | 'threadsClosedDays'
export type CleanCfg = { auto: CleanAuto } & Record<CleanKey, number>
export const CLEAN_DEFAULTS: CleanCfg = { auto: 'on', worktreeDays: 7, depsDays: 14, logDays: 30, logMaxMB: 20, scratchDays: 30, workDays: 30, benchDays: 30, runsDays: 14, toolsDays: 60, outputDays: 7, backupDays: 14, ledgerArchiveDays: 30, mapsDays: 30, threadsClosedDays: 60 }
export const CLEAN_KEYS = Object.keys(CLEAN_DEFAULTS).filter(k => k !== 'auto') as CleanKey[]

// the limits of ONE pass (the plan lists everything, a pass does this much and the rest follows on the next days)
export const PASS_MS = 60_000 // no new operation starts after 60 s of work (planning and removing together)
export const PLAN_MS = 25_000 // ... of which at most this much is spent looking: the rest is for removing
export const MAX_WORKTREES = 10
export const MAX_FOLDERS = 20 // folders (an orphan folder, a dependency folder, a scratch folder, an old work folder ...)
export const MAX_FILES = 200 // single files (a log, a saved output, a ledger file to compress)
export const MIN_QUIET_DAYS = 1 // whatever the rules say: nothing modified in the last 24 hours is touched
export const FIND_MS = 15_000

export async function cleanupConfig(h: Host, home: string): Promise<CleanCfg> {
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const get = (k: string): unknown => cfg?.[`cleanup.${k}`] ?? cfg?.cleanup?.[k]
  const out: CleanCfg = { ...CLEAN_DEFAULTS }
  for (const k of CLEAN_KEYS) {
    const v = get(k)
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.floor(v)
  }
  const a = get('auto')
  const t = typeof a === 'string' ? a.trim().toLowerCase() : a
  out.auto = a === false || t === 'false' || t === 'off' ? 'off' : t === 'ask' ? 'ask' : 'on'
  return out
}
// the kill switch, read again before every deletion
export const cleanupOff = async (h: Host): Promise<boolean> => (await cleanupConfig(h, await homeDir(h))).auto === 'off'

// ---- what lives where (the table of docs/cleanup.md; a spec pins that the doc names every row) ----------------------------------------------
export type FolderRow = { name: string; writer: string; regenerable: string; rule: string; key: CleanKey | null; undo: string }
export const FOLDERS: readonly FolderRow[] = [
  { name: 'worktrees/<project>/<name>', writer: 'the worktree skill / lean_worktree (worktreereg.ts)', regenerable: 'yes: the branch is kept', rule: 'a SAFE worktree of the prune analysis (clean, nothing unpushed, merged or its PR closed, owner thread closed, no PR open), idle N days: `git worktree remove`, never --force', key: 'worktreeDays', undo: 'the branch is kept: git worktree add <path> <branch>' },
  { name: 'worktrees/<project>/<name> (orphan folder)', writer: 'a `git worktree remove` that did not finish, a deleted repository, a crash', regenerable: 'no', rule: 'a SAFE-ORPHAN folder of the prune analysis (no repository lists it, no registry entry, no .git of a live worktree or a clone), idle N days', key: 'worktreeDays', undo: 'gone' },
  { name: 'worktrees/<project>/<name>/node_modules, .next, dist, build, target, .gradle, .venv, venv, __pycache__', writer: 'the install and the build of the thread', regenerable: 'yes: from the lockfile or manifest that stays', rule: 'in a KEPT worktree (open or parked thread, unmerged branch) idle N days: only git-ignored, untracked-free dependency and build folders of the allow-list, each only when a lockfile or manifest can recreate it', key: 'depsDays', undo: 'run the install (and the build)' },
  { name: 'logs/*', writer: 'modlog.ts (mod-errors.jsonl), startup.ts (startup.json), doctor.ts and forgewrite.ts (doctor.jsonl, migrate.jsonl), the login opener (opener.log), rules-loaded.sh, reviewlessons.ts, cleanup.ts (cleanup.jsonl)', regenerable: 'no (diagnostics only)', rule: 'a file not modified for N days is removed (cleanup.jsonl, the audit trail, is never removed or cut); a file over logMaxMB that was idle for a day is cut to its newest half', key: 'logDays', undo: 'gone' },
  { name: 'threads/<id>/scratch', writer: 'the workers and readers of a thread (answers.ts), checkpoint.ts, deskactions.ts', regenerable: 'no (the findings are in notes.md and the reports)', rule: 'the thread is closed and was closed N days ago; the scratch of an open, parked or closing thread is never touched', key: 'scratchDays', undo: 'gone' },
  { name: 'threads/<id>/ (temporary files)', writer: 'atomic writes (*.tmp-*), folder locks (*.lock), tmp/ and temp/', regenerable: 'yes', rule: 'the thread was closed N days ago; thread.json, the inbox with the reports, history, notes and the handover are always kept', key: 'threadsClosedDays', undo: 'gone' },
  { name: 'scratch/ext-<project>', writer: 'the external review (reviewext.ts): a bare repository the PR is fetched into', regenerable: 'yes: the next external review fetches it again', rule: 'an entry untouched for N days', key: 'scratchDays', undo: 'the next external review fetches again' },
  { name: 'runs/', writer: 'lean_run (runjob.ts): <ms>.log of a test or build run', regenerable: 'no (an old log)', rule: 'a file older than N days', key: 'runsDays', undo: 'gone' },
  { name: 'output/', writer: 'the output squeeze and cap (output.ts, squeeze.ts, cap.ts), saved reviews (reviewtool.ts)', regenerable: 'no (the full text of a cut tool output)', rule: 'a file older than N days (the writer prunes at 7 days only when it saves something)', key: 'outputDays', undo: 'gone' },
  { name: 'work/', writer: 'nothing in the current code: 0.45 per-run folders (work/*/gaps.json, named by stats.ts as a leftover)', regenerable: 'no, but nothing reads it', rule: 'an entry untouched for N days', key: 'workDays', undo: 'gone' },
  { name: 'bench/', writer: 'nothing in the current code (old benchmark runs)', regenerable: 'no, but nothing reads it', rule: 'an entry untouched for N days', key: 'benchDays', undo: 'gone' },
  { name: 'tools/', writer: 'nothing in the current code (an older version\'s helper downloads)', regenerable: 'probably (unknown: nothing writes it)', rule: 'an entry untouched for N days', key: 'toolsDays', undo: 'gone (install it again)' },
  { name: 'maps/', writer: 'nothing in the current code (an older version\'s map cache)', regenerable: 'yes (a cache)', rule: 'an entry untouched for N days', key: 'mapsDays', undo: 'regenerated on demand' },
  { name: 'cleanup-backup-*', writer: 'nothing in the current code (the backup of an earlier manual cleanup)', regenerable: 'no', rule: 'a folder untouched for N days', key: 'backupDays', undo: 'gone' },
  { name: 'ledger-legacy.jsonl, ledger-YYYY-MM.jsonl', writer: 'ledger.ts (rotation of ledger.jsonl)', regenerable: 'no (the cost history)', rule: 'untouched for N days AND fully counted in rollup.json: compressed to .gz; NEVER deleted', key: 'ledgerArchiveDays', undo: 'gzip -d <file>.gz' },
]
// never touched by any rule
export const NEVER = ['ledger.jsonl (the current ledger)', 'rollup.json', 'config.json', 'worktrees.json, projects.json, threads.json', 'memory/', 'desk/', 'scripts/', 'bin/', 'githooks/', 'legacy-0.45/', 'notices/', 'a thread\'s thread.json, inbox.jsonl, history.jsonl, notes.md, handover', 'every git branch']

export const TOP_OK = (name: string): boolean => /^(worktrees|logs|threads|work|bench|runs|tools|scratch|output|maps)$/.test(name) || /^cleanup-backup-[A-Za-z0-9._-]+$/.test(name) || /^ledger(?:-legacy|-\d{4}-\d{2})(?:-\d+)?\.jsonl$/.test(name) // (never plain ledger.jsonl, the current one)
export const NAME_OK = (n: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,200}$/.test(n)

// ---- the path guard --------------------------------------------------------------------------------------------------------------------------
const devs = new Map<string, string | null>()
export const resetGuard = (): void => devs.clear()
async function device(h: Host, p: string): Promise<string | null> {
  if (devs.has(p)) return devs.get(p)!
  let out: string | null = null
  for (const argv of [['stat', '-c', '%d', p], ['stat', '-f', '%d', p]]) { // GNU, then BSD / macOS
    const r = await h.process.run(argv, { timeoutMs: 5_000 }).catch(() => null)
    const n = r && r.exitCode === 0 ? /^\s*(\d+)\s*$/.exec(r.stdout ?? '')?.[1] : undefined
    if (n) { out = n; break }
  }
  devs.set(p, out)
  return out
}
export type Guarded = { ok: true; real: string } | { ok: false; why: string }
export async function guard(h: Host, home: string, path: string): Promise<Guarded> {
  const lean = leanDir(home)
  if (typeof path !== 'string' || !path.startsWith('/') || /[\u0000-\u001f]/.test(path) || path.split('/').includes('..') || path.includes('//')) return { ok: false, why: 'the path is not a plain absolute path' }
  if (!path.startsWith(`${lean}/`)) return { ok: false, why: 'outside ~/.lean-agent' }
  const rel = path.slice(lean.length + 1).replace(/\/+$/, '')
  if (!rel || !TOP_OK(rel.split('/')[0]!)) return { ok: false, why: 'not a folder the cleanup may touch' }
  const st: any = await h.fs.stat(path).catch(() => null)
  if (!st) return { ok: false, why: 'it is gone already' }
  if (st.isLink === true) return { ok: false, why: 'it is a symbolic link' }
  // the real paths come from the file system's own answer: when it gives none, nothing can be said about links in the path (realPath() would hand the input back)
  const leanReal = ((await h.fs.stat(lean, { resolve: true }).catch(() => null)) as { realPath?: string } | null)?.realPath?.replace(/(.)\/+$/, '$1')
  const real = ((await h.fs.stat(path, { resolve: true }).catch(() => null)) as { realPath?: string } | null)?.realPath?.replace(/(.)\/+$/, '$1')
  if (!leanReal || !real) return { ok: false, why: 'the file system gave no real path for it' }
  if (real !== `${leanReal}/${rel}`) return { ok: false, why: `a link inside the path (its real path is ${real})` }
  // a folder is asked itself (it can be a mount point); a file lives on the device of its folder (one `stat` per folder, not per file)
  const [a, b] = [await device(h, leanReal), await device(h, st.kind === 'dir' ? real : real.slice(0, real.lastIndexOf('/')))]
  if (!a || !b) return { ok: false, why: 'its device is unknown' }
  if (a !== b) return { ok: false, why: 'it is on another device' }
  return { ok: true, real }
}

// ---- nothing modified lately -----------------------------------------------------------------------------------------------------------------
// the whole days a thing must be quiet: the rule's, and at least one
export const quietDays = (days: number): number => Math.max(MIN_QUIET_DAYS, Math.ceil(days))
// true = something in it was modified within `days` days, or nobody can say (the entry is kept); false = quiet
export async function touched(h: Host, path: string, isDir: boolean, days: number, findMs = FIND_MS): Promise<boolean> {
  const d = quietDays(days)
  const now = await h.clock.now()
  const st: any = await h.fs.stat(path).catch(() => null)
  const own = Number(st?.mtimeMs)
  if (!st || !Number.isFinite(own) || own <= 0) return true // no mtime: unknown
  if (now - own < d * DAY) return true
  if (!isDir) return false
  const r = await h.process.run(['find', path, '-xdev', '-mtime', `-${d}`, '-print', '-quit'], { timeoutMs: findMs }).catch(() => null)
  if (!r || r.exitCode !== 0) return true
  return String(r.stdout ?? '').trim().length > 0
}
export const idleDays = async (h: Host, path: string): Promise<number | null> => {
  const st: any = await h.fs.stat(path).catch(() => null)
  const own = Number(st?.mtimeMs)
  return st && Number.isFinite(own) && own > 0 ? ((await h.clock.now()) - own) / DAY : null
}

// ---- what a live thread names ----------------------------------------------------------------------------------------------------------------
// incomplete: why the corpus cannot be trusted to name everything (too many thread folders, a file that exists and could not be read whole): the plan is then BLOCKED
export type Corpus = { text: string; live: Set<string>; closed: Map<string, number>; unknown: Set<string>; incomplete: string }
const FILES = ['thread.json', 'notes.md', 'state.json', 'brief.md', 'scratch/notes.md']
export const MAX_THREAD_FOLDERS = 3000
const MAX_FILE_CHARS = 2_000_000
// thread id -> state (open | parked | closing: live; closed: with closedAt; anything unreadable: unknown, protected like a live one)
export async function liveCorpus(h: Host, home: string): Promise<Corpus> {
  const c: Corpus = { text: '', live: new Set(), closed: new Map(), unknown: new Set(), incomplete: '' }
  const parts: string[] = []
  const take = async (f: string) => {
    if (!(await h.fs.exists(f).catch(() => false))) return
    const t = await h.fs.read(f).catch(() => null)
    if (typeof t !== 'string') c.incomplete ||= `${f.slice(f.lastIndexOf('/', f.lastIndexOf('/') - 1) + 1)} could not be read`
    else if (t.length > MAX_FILE_CHARS) { parts.push(t.slice(0, MAX_FILE_CHARS)); c.incomplete ||= `${f.slice(f.lastIndexOf('/') + 1)} is too long to read whole` }
    else parts.push(t)
  }
  const all = (await h.fs.list(threadsDir(home)).catch(() => [] as { name: string; kind: string }[])).filter(d => d.kind === 'dir' && NAME_OK(d.name))
  if (all.length > MAX_THREAD_FOLDERS) c.incomplete = `${all.length} thread folders (more than ${MAX_THREAD_FOLDERS})`
  const dirs = all.slice(0, MAX_THREAD_FOLDERS)
  for (const d of dirs) {
    const dir = `${threadsDir(home)}/${d.name}`
    const raw = await h.fs.read(`${dir}/thread.json`).catch(() => null)
    let t: any = null
    try { t = typeof raw === 'string' ? JSON.parse(raw) : null } catch { t = null }
    const state = t && typeof t === 'object' && typeof t.state === 'string' ? t.state : ''
    if (state === 'closed') { c.closed.set(d.name, Number(t.closedAt) > 0 ? Number(t.closedAt) : 0); continue }
    if (state) c.live.add(d.name)
    else c.unknown.add(d.name) // no thread.json (or damaged): never assumed closed
    for (const f of FILES) await take(`${dir}/${f}`)
  }
  await take(`${leanDir(home)}/desk/handover.md`)
  c.text = parts.join('\n')
  return c
}
// does a live thread (or the desk's handover) name this path? (the full path, or its `.lean-agent/...` tail; a file also by its own long name)
export function refers(c: Corpus, home: string, path: string): boolean {
  const lean = leanDir(home)
  const tail = path.startsWith(`${lean}/`) ? `.lean-agent/${path.slice(lean.length + 1)}` : path
  if (c.text.includes(path) || c.text.includes(tail)) return true
  const base = path.slice(path.lastIndexOf('/') + 1)
  return /\.(txt|md|log|jsonl)$/.test(base) && base.length >= 12 && c.text.includes(base)
}

// ---- running sessions ------------------------------------------------------------------------------------------------------------------------
export { runningSessions }
export type { Sess }
export function cwdIn(ss: Sess[], ...paths: string[]): Sess | undefined {
  return ss.find(s => typeof s.cwd === 'string' && paths.some(p => s.cwd === p || s.cwd.startsWith(`${p}/`)))
}

// ---- the typed order -------------------------------------------------------------------------------------------------------------------------
// "cleanup now" and its plain variants, typed by the user (recorded by the desk, never by a tool or a thread). An ORDER, not a question about what could be cleaned.
export function asksCleanup(text: string): boolean {
  const t = text.toLowerCase().replace(/[`'"“”‘’]/g, ' ').replace(/\s+/g, ' ').trim()
  if (/\b(don t|dont|do not|never|no need|not now|without|later|first show|just show|only show|what would)\b/.test(t)) return false
  // naming the tool is an order only as a statement: a question, "what does it do", "show what it would remove" are none
  if (/\blean_doctor\s+cleanup-run\b/.test(t)) return !/\?|\b(what|why|how|whether|show|does|is it|would|should)\b/.test(t)
  let rest = t
  let polite = false
  for (let i = 0; i < 4; i++) {
    const m = /^(?:please|pls|ok(?:ay)?|yes|yep|sure|now|and|then|go ahead(?: and)?|can you|could you|would you|will you)[\s,.:;-]+/.exec(rest)
    if (!m) break
    polite = polite || /(?:can|could|would|will) you/.test(m[0])
    rest = rest.slice(m[0].length)
  }
  if (/\?/.test(t) && !polite) return false
  return /^(?:(?:do|run|start)\s+(?:the\s+)?(?:lean-agent\s+)?(?:clean\s?up|cleanup)(?:\s+now)?|clean\s?up\s+now|cleanup-run)\b/.test(rest)
}

// ---- the plan's rows -------------------------------------------------------------------------------------------------------------------------
export type Cat = 'worktrees' | 'orphans' | 'deps' | 'logs' | 'scratch' | 'threads' | 'work' | 'bench' | 'runs' | 'tools' | 'output' | 'maps' | 'backup' | 'ledger'
export type Cand = {
  cat: Cat
  path: string
  kind: 'worktree' | 'orphan' | 'deps' | 'dir' | 'file' | 'rotate' | 'gzip'
  label: string // what the user reads (~/.lean-agent/...)
  rule: string // the rule that matched, in words (with the configured days)
  undo: string
  kb?: number
  extra?: Record<string, unknown> // worktree: the prune row; deps: { worktree, names, paths, install, thread }; rotate: { bytes, mtimeMs }; gzip: { bytes }
}
export type Prot = { cat: Cat; label: string; why: string }
