// A LOCAL GIT ACTION THE DESK RUNS (1.0.52): `git-branch-at`. A thread whose own permission check blocked `git switch -c <branch> <sha>` used to report "blocked", and the
// desk sent the user to a Terminal tab or into the thread's session to approve it: a yes given at the desk never counted there. Now the thread asks with lean_report {action}
// like any other typed request, the desk asks the user ONCE in its own approval question, and the DESK runs the command itself after the answer. No permission check is
// bypassed by a model: the desk's mod runs one fixed argv, after the user's Approve, on checked values.
//
//   git-branch-at {dir, branch, at, checkout?}
//       dir      absolute path of a worktree REGISTERED (worktrees.json) to the asking thread, and a live git worktree
//       branch   a NEW local branch name (letters, digits . _ / -; git's own check-ref-format must accept it); an existing branch is never touched
//       at       a commit sha (7 to 64 hex), verified to exist in that repository; the request is rewritten to the FULL sha before it is shown, and the run checks it again
//       checkout false = only create the branch (`git branch --no-track`); default true = `git switch --no-track -c`
//   Pushes nothing, fetches nothing, never forces (-f, -B, -C, -D are never in the argv), never reads a remote.
// The checks run twice: when the thread asks (before anything is shown to the user) and right before the command runs.
import { homeDir, leanDir, realPath } from './state'
import type { Host } from './state'
import { readRegistry, worktreeState } from './worktreereg'

export const GIT_LOCAL_KINDS: string[] = ['git-branch-at']
export const GIT_BRANCH_KEYS = ['dir', 'branch', 'at', 'checkout']
export const GIT_BRANCH_TEXT = 'dir (your registered worktree), branch (new, local), at (sha), checkout?: local only'
export const GIT_NO_THREAD_STEP = 'A yes here at the desk is enough: there is nothing to approve again anywhere else.'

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
  let mine: { repo?: unknown } | null = null
  for (const e of Object.values(reg) as { path?: unknown; thread?: unknown; repo?: unknown }[]) {
    if (typeof e?.path !== 'string' || e.thread !== thread) continue
    if ((await realPath(h, e.path)) === real) mine = e
  }
  if (!mine) return { error: `action git-branch-at: ${g.dir} is not a worktree registered to ${thread} (worktrees.json under ${leanDir(home)}): only the thread's own registered worktree is accepted; nothing was shown to the user` }
  if ((await worktreeState(h, g.dir)) !== 'live') return { error: `action git-branch-at: ${g.dir} is not a git worktree (any more): nothing was shown to the user` }
  // the worktree must still belong to the repository it was registered for (a replaced folder is another repository)
  if (typeof mine.repo === 'string') {
    const common = await git(h, g.dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    if (common.code !== 0 || (await realPath(h, common.out)) !== (await realPath(h, `${mine.repo.replace(/\/+$/, '')}/.git`))) return { error: `action git-branch-at: ${g.dir} is not a worktree of the repository it was registered for (${mine.repo}): nothing was shown to the user` }
  }
  if (g.checkout) {
    // a checkout runs git's clean / smudge filters: a configured filter is code the thread could have set up, so the desk does not switch then (checkout: false still works)
    const f = await git(h, g.dir, 'config', '--get-regexp', '^filter\\..*\\.(smudge|clean|process)$')
    if (f.code !== 1) return { error: `action git-branch-at: ${f.code === 0 ? 'this repository configures a git filter (smudge / clean)' : 'git config could not be read'}: the desk does not switch the checkout then; ask with checkout: false, or nothing was shown to the user` }
  }
  if ((await git(h, g.dir, 'check-ref-format', '--branch', g.branch)).code !== 0) return { error: `action git-branch-at: git does not accept "${g.branch}" as a branch name` }
  const have = await git(h, g.dir, 'show-ref', '--verify', '--quiet', `refs/heads/${g.branch}`)
  if (have.code === 0) return { error: `action git-branch-at: branch ${g.branch} already exists: it is never overwritten or moved; ask for another name` }
  if (have.code !== 1) return { error: `action git-branch-at: could not look up branch ${g.branch} (${have.err.slice(0, 120) || `exit ${have.code}`}): nothing was changed` }
  const sha = await git(h, g.dir, 'rev-parse', '--verify', '--quiet', `${g.at}^{commit}`)
  if (FULL.test(g.at) && sha.out !== g.at && sha.code === 0) return { error: `action git-branch-at: ${g.at} no longer resolves to that commit: nothing was changed` }
  if (sha.code !== 0 || !FULL.test(sha.out)) return { error: `action git-branch-at: no commit ${g.at} in that repository (the desk fetches nothing): use a sha the worktree already has` }
  return { sha: sha.out }
}

// runs it, after the user's Approve (the checks again first). `refused`: nothing was changed and nothing will be (the state moved since the ask)
export async function runGitBranchAt(h: Host, thread: string, g: GitBranchAt): Promise<{ ok: boolean; text: string; refused?: boolean }> {
  const st = await gitBranchAtState(h, thread, g)
  if ('error' in st) return { ok: false, refused: true, text: st.error.replace(/: nothing was shown to the user$/, '') + ': nothing was changed' }
  const args = g.checkout ? ['switch', '--no-track', '-c', g.branch, st.sha] : ['branch', '--no-track', g.branch, st.sha]
  // hooks and fsmonitor of the thread-controlled repo never run (post-checkout is code outside the permission check)
  const r = await git(h, g.dir, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args)
  if (r.code === -1 && (await git(h, g.dir, 'show-ref', '--verify', '--quiet', `refs/heads/${g.branch}`)).code === 0) return { ok: true, text: `git did not answer in time; branch ${g.branch} exists now (it may be created but not switched to): nothing was pushed` }
  if (r.code !== 0) return { ok: false, text: `git ${args[0]} failed: ${(r.err || r.out).split('\n')[0]!.slice(0, 200) || `exit ${r.code}`}: nothing was pushed, nothing else was changed` }
  return { ok: true, text: `created local branch ${g.branch} at ${st.sha.slice(0, 12)} in ${g.dir}${g.checkout ? ' and switched to it' : ''}; nothing was pushed` }
}

// ---- a thread that is ALREADY stopped at a permission prompt (`approval` on a blocked report) ---------------------------------------------------
// The desk's text for it (delivery.ts approvalHint). The user is never sent to a Terminal tab or into the thread's session: the desk asks ONE question itself. A command a typed
// action covers is offered through that action; any other is said plainly "not supported as a desk action: why" with the real alternatives in the same question.
const REMOTE_OR_DESTRUCTIVE = /\bpush\b|\bpull\b|\bfetch\b|\bclone\b|--force|\s-f\b|\breset\s+--hard|\bclean\b|\brm\b|\bbranch\s+(-D|-d|-M|-m)\b|\bworktree\s+remove|\bmerge\b|\brebase\b|\bcurl\b|\baz\b|\bgh\b/
const SWITCH_C = /^git\s+(?:-C\s+(\S+)\s+)?(?:switch\s+(?:--no-track\s+)?-c|checkout\s+-b|branch(?:\s+--no-track)?)\s+(\S+)\s+([0-9a-f]{7,64})$/i
export type Offer = { covered: true; params: { dir?: string; branch: string; at: string } } | { covered: false; reason: string }
export function approvalOffer(approval: string): Offer {
  const cmd = approval.replace(/\s+/g, ' ').trim()
  if (REMOTE_OR_DESTRUCTIVE.test(cmd)) return { covered: false, reason: 'it reaches a remote or can destroy work, and the desk makes no such command for a thread' }
  const m = SWITCH_C.exec(cmd)
  const ok = m ? checkGitBranchAt({ dir: m[1] ?? '/x', branch: m[2], at: m[3] }) : null
  if (m && ok && !('error' in ok)) return { covered: true, params: { ...(m[1] ? { dir: m[1] } : {}), branch: ok.git.branch, at: ok.git.at } }
  return { covered: false, reason: 'no typed desk action covers this command yet (git-branch-at covers only a new local branch at a sha)' }
}
export const NOT_SUPPORTED_OPTIONS = ['Add this action to lean-agent', 'Skip it', 'I run it myself'] as const // the same question; the user's own command is the LAST option, never the first path
export function approvalGuidance(thread: string, approval: string): string {
  const o = approvalOffer(approval)
  if (o.covered) return ` [${thread} is stopped at a permission prompt for a command the desk can run itself: git-branch-at {branch ${o.params.branch}, at ${o.params.at}${o.params.dir ? `, dir ${o.params.dir}` : ''}}, a local branch, nothing pushed. Do not send the user to a terminal or into ${thread}'s session. Ask ONE AskUserQuestion at the desk: restart ${thread} so it requests git-branch-at (options: ${['Restart and ask', 'Skip it'].join(' / ')}); on the first, \`restart ${thread}\` with text "request git-branch-at with lean_report action instead of running it", then ask the user the request's own question. A yes given at the desk is enough: it never has to be repeated in the thread]`
  return ` [${thread} is stopped at a permission prompt: ${approval}. Not supported as a desk action: ${o.reason}. Do not send the user to a terminal or into ${thread}'s session. Ask ONE AskUserQuestion at the desk with the options ${NOT_SUPPORTED_OPTIONS.join(' / ')}; do not send a yes (a relayed yes does not satisfy the permission check)]`
}
