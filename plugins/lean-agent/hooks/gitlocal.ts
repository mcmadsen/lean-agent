// A LOCAL GIT ACTION THE DESK RUNS (1.0.52): `git-branch-at`. A thread whose own permission check blocked `git switch -c <branch> <sha>` used to report "blocked", and the
// desk sent the user to a Terminal tab or into the thread's session to approve it: a yes given at the desk never counted there. Now the thread asks with lean_report {action}
// like any other typed request, the desk asks the user ONCE in its own approval question, and the DESK runs the command itself after the answer. No permission check is
// bypassed by a model: the desk's mod runs one fixed argv, after the user's Approve, on checked values.
//
//   git-branch-at {dir, branch, at, checkout?}
//       dir      absolute path of a worktree REGISTERED (worktrees.json) to the asking thread, and a live git worktree
//       branch   a NEW local branch name (letters, digits . _ / -; git's own check-ref-format must accept it); an existing branch is never touched
//       at       a commit sha (7 to 64 hex), verified to exist in that repository and resolved to the full sha before it is shown
//       checkout false = only create the branch (`git branch --no-track`); default true = `git switch --no-track -c`
//   Pushes nothing, fetches nothing, never forces (-f, -B, -C, -D are never in the argv), never reads a remote.
// The checks run twice: when the thread asks (before anything is shown to the user) and right before the command runs.
import { homeDir, leanDir, realPath } from './state'
import type { Host } from './state'
import { readRegistry, worktreeState } from './worktreereg'

export const GIT_LOCAL_KINDS: string[] = ['git-branch-at']
export const GIT_BRANCH_KEYS = ['dir', 'branch', 'at', 'checkout']
export const GIT_BRANCH_TEXT = 'dir (a worktree registered to you), branch (a NEW local name), at (a commit sha), checkout? (false: do not switch to it). Local only: pushes nothing, never overwrites a branch'
export const GIT_NO_THREAD_STEP = 'A yes here at the desk is enough: nothing to do in the thread\'s own session or in a terminal.'

export type GitBranchAt = { dir: string; branch: string; at: string; checkout: boolean }
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/
const SHA = /^[0-9a-f]{7,64}$/i
const FULL = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const CONTROL = /[\x00-\x1f\x7f]/

// the shape of the params (no host): { git } or { error }
export function checkGitBranchAt(p: Record<string, unknown>): { git: GitBranchAt } | { error: string } {
  const bad = (what: string) => ({ error: `action git-branch-at: ${what} (params: ${GIT_BRANCH_TEXT})` })
  const dir = typeof p.dir === 'string' ? p.dir.trim() : ''
  const branch = typeof p.branch === 'string' ? p.branch.trim() : ''
  const at = typeof p.at === 'string' ? p.at.trim().toLowerCase() : ''
  if (!dir.startsWith('/') || dir.length > 300 || CONTROL.test(dir) || dir.split('/').some(s => s === '..')) return bad('dir must be the absolute path of your worktree (no .. segment)')
  if (!BRANCH.test(branch) || branch.includes('..') || branch.includes('//') || branch.endsWith('/') || branch.endsWith('.') || /\.lock(\/|$)/.test(branch)) return bad('branch must be a plain new branch name: letters, digits, . _ / -, starting with a letter or digit')
  if (!SHA.test(at)) return bad('at must be a commit sha of 7 to 64 hex digits (a branch name, HEAD~1 or a range is not accepted)')
  if (p.checkout !== undefined && typeof p.checkout !== 'boolean') return bad('checkout must be true or false')
  return { git: { dir: dir.replace(/(.)\/+$/, '$1'), branch, at, checkout: p.checkout !== false } }
}

async function git(h: Host, dir: string, ...a: string[]): Promise<{ code: number; out: string; err: string }> {
  try {
    const r = await h.process.run(['git', '-C', dir, ...a], { timeoutMs: 30_000 })
    return { code: r.exitCode, out: String(r.stdout ?? '').trim(), err: String(r.stderr ?? '').trim() }
  } catch (e) {
    return { code: -1, out: '', err: String((e as Error)?.message ?? e) }
  }
}

// the checks that need the machine: a REFUSAL text, or the full sha the command will use
export async function gitBranchAtState(h: Host, thread: string, g: GitBranchAt): Promise<{ error: string } | { sha: string }> {
  const home = await homeDir(h)
  const real = await realPath(h, g.dir)
  const { reg } = await readRegistry(h, home).catch(() => ({ reg: {} as Record<string, { path?: unknown; thread?: unknown }> }))
  let mine = false
  for (const e of Object.values(reg)) {
    if (typeof e?.path !== 'string' || e.thread !== thread) continue
    if (e.path === g.dir || (await realPath(h, e.path)) === real) mine = true
  }
  if (!mine) return { error: `action git-branch-at: ${g.dir} is not a worktree registered to ${thread} (worktrees.json under ${leanDir(home)}): only the thread's own registered worktree is accepted; nothing was shown to the user` }
  if ((await worktreeState(h, g.dir)) !== 'live') return { error: `action git-branch-at: ${g.dir} is not a git worktree (any more): nothing was shown to the user` }
  if ((await git(h, g.dir, 'check-ref-format', '--branch', g.branch)).code !== 0) return { error: `action git-branch-at: git does not accept "${g.branch}" as a branch name` }
  const have = await git(h, g.dir, 'show-ref', '--verify', '--quiet', `refs/heads/${g.branch}`)
  if (have.code === 0) return { error: `action git-branch-at: branch ${g.branch} already exists: it is never overwritten or moved; ask for another name` }
  if (have.code !== 1) return { error: `action git-branch-at: could not look up branch ${g.branch} (${have.err.slice(0, 120) || `exit ${have.code}`}): nothing was changed` }
  const sha = await git(h, g.dir, 'rev-parse', '--verify', '--quiet', `${g.at}^{commit}`)
  if (sha.code !== 0 || !FULL.test(sha.out)) return { error: `action git-branch-at: no commit ${g.at} in that repository (the desk fetches nothing): use a sha the worktree already has` }
  return { sha: sha.out }
}

// runs it, after the user's Approve (the checks again first). `refused`: nothing was changed and nothing will be (the state moved since the ask)
export async function runGitBranchAt(h: Host, thread: string, g: GitBranchAt): Promise<{ ok: boolean; text: string; refused?: boolean }> {
  const st = await gitBranchAtState(h, thread, g)
  if ('error' in st) return { ok: false, refused: true, text: st.error.replace(/: nothing was shown to the user$/, '') + ': nothing was changed' }
  const args = g.checkout ? ['switch', '--no-track', '-c', g.branch, st.sha] : ['branch', '--no-track', g.branch, st.sha]
  const r = await git(h, g.dir, ...args)
  if (r.code !== 0) return { ok: false, text: `git ${args[0]} failed: ${(r.err || r.out).split('\n')[0]!.slice(0, 200) || `exit ${r.code}`}: nothing was pushed, nothing else was changed` }
  return { ok: true, text: `created local branch ${g.branch} at ${st.sha.slice(0, 12)} in ${g.dir}${g.checkout ? ' and switched to it' : ''}; nothing was pushed` }
}
