// The dependency folders of a KEPT worktree (cleanup.depsDays): a worktree that the prune analysis does not call SAFE (an open or parked owner thread, an
// unmerged branch, unpushed commits ...) but that nobody has touched for N days keeps its source and loses only what an install or a build makes again.
// A documented ALLOW-LIST, nothing else is ever removed here; a folder goes only when ALL of these hold:
//   - its name is on the list below and it lies at the worktree root (a `__pycache__` tree may lie anywhere);
//   - git lists it as IGNORED (`ls-files --others --ignored --exclude-standard --directory`): a folder that is tracked, or untracked and not ignored, is source;
//   - it holds no tracked file (`ls-files`) and no change git sees (`status --untracked-files=all`);
//   - a lockfile or manifest that can recreate it exists at the worktree root;
//   - it is no symlink, its real path is exactly the worktree's real path + its name, on the same device (guard());
//   - nothing in the worktree (outside the dependency folders and .git) was modified in the last depsDays days, and the last commit / reflog entry is older too.
// The worktree itself, its branch, its source and its untracked files stay. The handover says so: the owner thread's notes.md gets "dependencies were removed on <date>: run the install".
import { guard, quietDays, touched, DAY, FIND_MS } from './cleanuprules'
import type { Cand } from './cleanuprules'
import { GIT_MS, DU_MS } from './heavy'
import type { PruneRow } from './worktreeprune'
import { fmtKb } from './worktreeprune'
import { readRegistry } from './worktreereg'
import { homeDir, leanDir, realPath, threadsDir } from './state'
import type { Host } from './state'

const JS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock', 'package.json']
const PY = ['uv.lock', 'poetry.lock', 'Pipfile.lock', 'Pipfile', 'pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg']
const BUILD = [...JS, ...PY, 'Cargo.toml', 'build.gradle', 'build.gradle.kts', 'pom.xml', 'CMakeLists.txt', 'Makefile']
export type DepDir = { name: string; needs: readonly string[]; install: string; anywhere?: true }
export const DEP_DIRS: readonly DepDir[] = [
  { name: 'node_modules', needs: JS, install: 'npm ci, yarn install or pnpm install' },
  { name: '.next', needs: ['package.json'], install: 'the Next.js build (npm run build)' },
  { name: 'dist', needs: BUILD, install: 'the build' },
  { name: 'build', needs: BUILD, install: 'the build' },
  { name: 'target', needs: ['Cargo.lock', 'Cargo.toml', 'pom.xml'], install: 'cargo build or mvn package' },
  { name: '.gradle', needs: ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'], install: 'the gradle build' },
  { name: '.venv', needs: PY, install: 'create the virtual environment again (python -m venv .venv; pip install -r requirements.txt, or uv sync)' },
  { name: 'venv', needs: PY, install: 'create the virtual environment again (python -m venv venv; pip install -r requirements.txt)' },
  { name: '__pycache__', needs: PY, install: 'nothing: python writes it again', anywhere: true },
]
const PYCACHE_MAX = 200
const git = async (h: Host, dir: string, ...a: string[]) => {
  const r = await h.process.run(['git', '-C', dir, ...a], { timeoutMs: GIT_MS }).catch(() => null)
  return { code: r ? r.exitCode : 127, out: (r?.stdout ?? '').trim() }
}

// the names git lists as ignored directories of a worktree (collapsed: "node_modules/", "src/pkg/__pycache__/")
async function ignoredDirs(h: Host, wt: string): Promise<string[] | null> {
  const r = await h.process.run(['git', '-C', wt, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory'], { timeoutMs: GIT_MS }).catch(() => null)
  if (!r || r.exitCode !== 0) return null
  return String(r.stdout ?? '').split('\n').map(l => l.trim()).filter(l => l.endsWith('/')).map(l => l.slice(0, -1))
}

// days since anything in the worktree besides its dependency folders and .git was modified, or the last commit: null = not known
export async function worktreeIdleOk(h: Host, wt: string, days: number): Promise<{ ok: boolean; why: string }> {
  const d = quietDays(days)
  const now = await h.clock.now()
  const ct = await git(h, wt, 'log', '-1', '--format=%ct')
  const rl = await git(h, wt, 'reflog', '-1', '--date=unix', '--format=%gd')
  const times: number[] = []
  if (ct.code === 0 && /^\d+$/.test(ct.out)) times.push(Number(ct.out) * 1000)
  const m = rl.code === 0 ? /@\{(\d+)\}/.exec(rl.out) : null
  if (m) times.push(Number(m[1]) * 1000)
  if (!times.length) return { ok: false, why: 'its last activity is unknown' }
  const idle = (now - Math.max(...times)) / DAY
  if (idle < d) return { ok: false, why: `a commit or checkout ${idle < 0 ? 0 : idle.toFixed(1)} d ago (rule: ${d} d)` }
  const skip = ['.git', ...DEP_DIRS.map(x => x.name)].flatMap((n, i) => (i ? ['-o', '-name', n] : ['-name', n]))
  const r = await h.process.run(['find', wt, '-xdev', '(', ...skip, ')', '-prune', '-o', '-mtime', `-${d}`, '-print', '-quit'], { timeoutMs: FIND_MS }).catch(() => null)
  if (!r || r.exitCode !== 0) return { ok: false, why: 'the find over its files did not answer' }
  const hit = String(r.stdout ?? '').trim()
  return hit ? { ok: false, why: `modified in the last ${d} d: ${hit.slice(wt.length + 1).slice(0, 60) || '(the folder itself)'}` } : { ok: true, why: '' }
}

export type DepPlan = { cands: Cand[]; skipped: string[] }
// the dependency folders of one KEPT worktree row (verdict keep, no running session, not this session's folder): candidates, or why none
export async function planDeps(h: Host, home: string, row: PruneRow, days: number, rule: string): Promise<DepPlan> {
  const out: DepPlan = { cands: [], skipped: [] }
  const wt = row.path
  const g = await guard(h, home, wt)
  if (!g.ok || !g.real.startsWith(`${await realPath(h, leanDir(home))}/worktrees/`)) {
    out.skipped.push(`${wt}: ${g.ok ? 'not under ~/.lean-agent/worktrees' : g.why}`)
    return out
  }
  const ig = await ignoredDirs(h, wt)
  if (!ig) { out.skipped.push(`${wt}: git did not answer`); return out }
  const hits = ig.filter(n => DEP_DIRS.some(d => d.name === n || (d.anywhere && n.split('/').pop() === d.name)))
  if (!hits.length) return out // nothing of the list is there: no question to ask of the disk
  const idle = await worktreeIdleOk(h, wt, days)
  if (!idle.ok) { out.skipped.push(`${wt}: ${idle.why}`); return out }
  const owner = await ownerThread(h, home, row.keys)
  const pycache: string[] = []
  for (const n of hits) {
    const dep = DEP_DIRS.find(d => d.name === n.split('/').pop())!
    if (!dep.anywhere && n.includes('/')) continue // (a nested node_modules of a monorepo package is not at the root: left alone)
    const need = dep.needs.length ? (await Promise.all(dep.needs.map(f => h.fs.exists(`${wt}/${f}`).catch(() => false)))).some(Boolean) : true
    if (!need) { out.skipped.push(`${n}: no lockfile or manifest here that could recreate it`); continue }
    const tracked = await git(h, wt, 'ls-files', '--', n)
    const dirty = await git(h, wt, 'status', '--porcelain', '--untracked-files=all', '--', n)
    if (tracked.code !== 0 || tracked.out || dirty.code !== 0 || dirty.out) { out.skipped.push(`${n}: holds tracked or changed files (git ls-files / status)`); continue }
    if (dep.anywhere) { if (pycache.length < PYCACHE_MAX) pycache.push(`${wt}/${n}`); continue }
    const gd = await guard(h, home, `${wt}/${n}`)
    if (!gd.ok) { out.skipped.push(`${n}: ${gd.why}`); continue }
    if (await touched(h, `${wt}/${n}`, true, days)) { out.skipped.push(`${n}: something in it was modified in the last ${quietDays(days)} d (an install or a build ran, or the check did not answer)`); continue }
    out.cands.push({ cat: 'deps', kind: 'deps', path: `${wt}/${n}`, label: `${shortWt(home, wt)}/${n}`, rule, undo: `run the install (${dep.install})`, kb: await du(h, [`${wt}/${n}`]), extra: { worktree: wt, names: [n], install: dep.install, thread: owner, keys: row.keys } })
  }
  const okPy: string[] = []
  for (const p of pycache) if ((await guard(h, home, p)).ok && !(await touched(h, p, true, days))) okPy.push(p) // (python writing bytecode lately = somebody runs it)
  if (okPy.length) out.cands.push({ cat: 'deps', kind: 'deps', path: okPy[0]!, label: `${shortWt(home, wt)}/__pycache__ (${okPy.length} folder${okPy.length === 1 ? '' : 's'})`, rule, undo: 'nothing to do: python writes the bytecode again', kb: await du(h, okPy), extra: { worktree: wt, names: ['__pycache__'], paths: okPy, install: 'nothing', thread: owner, keys: row.keys } })
  return out
}
const shortWt = (home: string, p: string) => (p.startsWith(`${leanDir(home)}/`) ? `~/.lean-agent/${p.slice(leanDir(home).length + 1)}` : p)

async function du(h: Host, paths: string[]): Promise<number | undefined> {
  const r = await h.process.run(['du', '-sk', ...(paths.length > 1 ? ['-c'] : []), ...paths], { timeoutMs: DU_MS * 2 }).catch(() => null)
  if (!r || r.exitCode !== 0) return undefined
  const last = String(r.stdout ?? '').trim().split('\n').pop() ?? ''
  const n = Number(/^\s*(\d+)/.exec(last)?.[1])
  return Number.isFinite(n) ? n : undefined
}

// the thread that owns a worktree row (worktrees.json `thread`), or ''
async function ownerThread(h: Host, home: string, keys: string[]): Promise<string> {
  const { reg } = await readRegistry(h, home).catch(() => ({ reg: {} as Record<string, any> }))
  for (const k of keys) {
    const t = (reg as any)[k]?.thread
    if (typeof t === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t)) return t
  }
  return ''
}

// the line the handover carries (the owner thread's notes.md; a worktree with no owner thread has the cleanup log only)
export async function noteDepsRemoved(h: Host, home: string, c: Cand, date: string): Promise<string> {
  const x = (c.extra ?? {}) as { worktree?: string; names?: string[]; install?: string; thread?: string }
  if (!x.thread) return 'no owner thread: the note is in logs/cleanup.jsonl only'
  const dir = `${threadsDir(home)}/${x.thread}`
  if (!(await h.fs.exists(dir).catch(() => false))) return 'the owner thread folder is gone: the note is in logs/cleanup.jsonl only'
  const line = `\n- ${date}: dependencies were removed on ${date} from the worktree ${x.worktree} (${(x.names ?? []).join(', ')}, ${fmtKb(c.kb ?? 0)}): run the install first (${x.install}) before you build or test. Source, branch and untracked files are untouched.\n`
  const r = await h.process.run(['tee', '-a', `${dir}/notes.md`], { stdin: line }).catch(() => null)
  return r && r.exitCode === 0 ? `noted in ${x.thread}/notes.md` : 'the note could not be written: it is in logs/cleanup.jsonl'
}
