// Removing a worktree in steps that can be resumed (1.0.52). `git worktree remove` of a big checkout (node_modules, build output) ran into the 30 s limit
// of the old call and left a half-deleted folder that git still listed. Here the part that takes long never happens at the worktree's own path:
//   1 check    git lists it, it is a LINKED worktree (never the main checkout), not locked, nothing uncommitted (untracked files count, ignored ones do not).
//              A check that does not answer keeps the worktree: nothing is guessed.
//   2 move     `git worktree move <path> <dir>/.removing-<name>-<n>`: a rename. From here on nothing stands at the old path and the worktree is still
//              a registered one (git knows the new place), so a stop at any later point leaves a complete, listed, plainly named leftover.
//   3 ignored  the IGNORED folders of the moved worktree (node_modules, build output: what git itself would delete without asking, and the long part) are
//              removed with `rm -rf` and their own long limit (EMPTY_MS). Idempotent. Only what git lists as ignored, only a relative path inside the folder.
//   4 remove   `git worktree remove` of the moved folder, NEVER --force: git itself still refuses a modified or locked one. Its own long limit.
//   5 verify   `git worktree list` no longer names it and the folder is gone. Anything else is reported as unfinished, never as removed.
// A step that does not finish leaves `.removing-*` registered with git; resumeRemovals finds those through `git worktree list` (never through a file a session
// could edit) and carries on from step 3. Branches are never touched. A leftover that git refuses even then (a half-deleted tracked tree after a kill during step 4)
// stays listed, and the text names the one command for the user's own shell.
import type { Host } from './state'
import { dirOf } from './state'

const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1)

export const TRASH = '.removing-'
export const EMPTY_MS = 600_000 // step 3 (and 4): its own long limit; the old fixed 30 s of `git worktree remove` is gone
const CHECK_MS = 20_000
const GIT_MS = 30_000

export type RemoveState = 'removed' | 'kept' | 'unfinished' | 'failed'
export type RemoveOut = { path: string; ok: boolean; state: RemoveState; text: string }

type G = { code: number; out: string; err: string }
async function run(h: Host, argv: string[], ms: number): Promise<G> {
  try {
    const r = await h.process.run(argv, { timeoutMs: ms })
    return { code: r.exitCode, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() }
  } catch (e) {
    return { code: 124, out: '', err: String((e as Error)?.message ?? e) }
  }
}
const git = (h: Host, dir: string, ms: number, ...a: string[]): Promise<G> => run(h, ['git', '-C', dir, ...a], ms)
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').slice(0, 120)

type Entry = { path: string; locked: boolean; main: boolean }
async function entries(h: Host, repo: string): Promise<Entry[] | null> {
  const r = await git(h, repo, GIT_MS, 'worktree', 'list', '--porcelain')
  if (r.code !== 0) return null
  return r.out
    .split(/\n\s*\n/)
    .map(b => b.split('\n').map(l => l.trim()).filter(Boolean))
    .filter(b => b.length)
    .map((lines, i) => ({ path: (lines.find(l => l.startsWith('worktree ')) ?? '').slice(9).trim(), locked: lines.some(l => l === 'locked' || l.startsWith('locked ')), main: i === 0 }))
    .filter(e => e.path)
}
const stands = async (h: Host, p: string): Promise<boolean> => !!(await h.fs.exists(p).catch(() => true))
const left = (p: string, why: string): string => `${why}: it is left as ${p} (still listed by git, nothing stands at the old path); the next cleanup resumes it`

const ignoredIn = async (h: Host, dir: string): Promise<string[] | null> => {
  const r = await git(h, dir, GIT_MS, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory')
  if (r.code !== 0) return null
  return r.out.split('\n').map(l => l.trim().replace(/\/+$/, '')).filter(l => l && !l.startsWith('/') && !l.split('/').includes('..') && l !== '.git' && !l.startsWith('.git/'))
}
// steps 3 to 5, on a worktree that already carries the marker name
async function finish(h: Host, repo: string, trash: string, shown: string): Promise<RemoveOut> {
  const st = await git(h, trash, CHECK_MS, 'status', '--porcelain', '--untracked-files=all') // again, right before anything is deleted (a race since the first check)
  if (st.code !== 0 || st.out) return { path: shown, ok: false, state: 'kept', text: `${shown}: kept, it changed or cannot be checked since the first look (${st.out ? 'uncommitted work' : oneLine(st.err) || `exit ${st.code}`}); it is left as ${trash}` }
  const paths = await ignoredIn(h, trash)
  if (paths === null) return { path: shown, ok: false, state: 'unfinished', text: `${shown}: ${left(trash, 'git could not list its ignored folders')}` }
  for (let i = 0; i < paths.length; i += 40) {
    const e = await run(h, ['rm', '-rf', '--', ...paths.slice(i, i + 40).map(x => `${trash}/${x}`)], EMPTY_MS)
    if (e.code !== 0) return { path: shown, ok: false, state: 'unfinished', text: `${shown}: ${left(trash, `emptying did not finish (${oneLine(e.err) || `exit ${e.code}`})`)}` }
  }
  const r = await git(h, repo, EMPTY_MS, 'worktree', 'remove', trash)
  if (r.code !== 0) return { path: shown, ok: false, state: 'unfinished', text: `${shown}: ${left(trash, `git did not drop it (${oneLine(r.err) || `exit ${r.code}`}); nothing is forced, if it is yours to drop: git -C ${repo} worktree remove --force ${trash}`)}` }
  const now = await entries(h, repo)
  if (!now || now.some(x => x.path === trash) || (await stands(h, trash))) return { path: shown, ok: false, state: 'unfinished', text: `${shown}: ${left(trash, 'verifying failed (git still lists it or the folder is still there)')}` }
  return { path: shown, ok: true, state: 'removed', text: `${shown}: removed (git no longer lists it, the folder is gone; the branch is kept)` }
}

export async function removeWorktree(h: Host, repo: string, path: string): Promise<RemoveOut> {
  const keep = (why: string): RemoveOut => ({ path, ok: false, state: 'kept', text: `${path}: kept, ${why}` })
  const all = await entries(h, repo)
  if (!all) return keep('git did not list the worktrees of the repository')
  const me = all.find(e => e.path === path)
  if (!me) return keep('git does not list it as a worktree of this repository')
  if (me.main) return keep('it is the main checkout')
  if (me.locked) return keep('it is locked')
  if (basename(path).startsWith(TRASH)) return finish(h, repo, path, path) // a leftover of an earlier call: resume
  const st = await git(h, path, CHECK_MS, 'status', '--porcelain', '--untracked-files=all')
  if (st.code !== 0) return keep(`its state could not be checked (${oneLine(st.err) || `exit ${st.code}`})`)
  if (st.out) return keep(`it has uncommitted or untracked work (${st.out.split('\n').length} entries); nothing is forced`)
  const trash = `${dirOf(path)}/${TRASH}${basename(path)}-${(await h.clock.now()).toString(36)}`
  const mv = await git(h, repo, GIT_MS, 'worktree', 'move', path, trash)
  if (mv.code !== 0) return { path, ok: false, state: 'failed', text: `${path}: not removed, git could not move it (${oneLine(mv.err) || `exit ${mv.code}`}); it stands where it was` }
  return finish(h, repo, trash, path)
}

// the worktrees of `repo` that an earlier call left under a marker name
export async function resumeRemovals(h: Host, repo: string): Promise<RemoveOut[]> {
  const all = await entries(h, repo)
  const out: RemoveOut[] = []
  for (const e of all ?? []) if (!e.main && !e.locked && basename(e.path).startsWith(TRASH)) out.push(await finish(h, repo, e.path, e.path))
  return out
}

// several, one after the other: one that fails never stops the rest
export async function removeWorktrees(h: Host, rows: { repo: string; path: string }[]): Promise<RemoveOut[]> {
  const out: RemoveOut[] = []
  for (const r of rows) out.push(await removeWorktree(h, r.repo, r.path))
  return out
}
