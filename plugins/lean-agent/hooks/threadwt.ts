// 1.0.50: config threads.cwd = folder (default, as ever) | worktree. In worktree mode a thread's session starts INSIDE its own git worktree
// (Claude Desktop follows the session's cwd, so it shows the thread's changed files), and stays lean: the start carries
// `--setting-sources user --settings <thread folder>/.claude/settings.json`, so the repo's CLAUDE.md, skills, hooks, MCP servers and settings never load.
// What lives where: the worktree under ~/.lean-agent/worktrees/<project>/<tN-slug> (registered, trusted, thread.json `wt`); the thread's guide, brief,
// settings and scratch stay in the THREAD folder; nothing but the change goes into the worktree.
import { homeDir, leanDir, readJson, realPath, threadsDir } from './state'
import type { Host } from './state'
import { readRegistry, registerOwn } from './worktreereg'

export type CwdMode = 'folder' | 'worktree'
export const cwdModeOf = (cfg: any): CwdMode => ((cfg?.threads?.cwd ?? cfg?.['threads.cwd']) === 'worktree' ? 'worktree' : 'folder')
export async function readCwdMode(h: Host, home: string): Promise<CwdMode> {
  return cwdModeOf(await readJson<any>(h, `${leanDir(home)}/config.json`, {}).catch(() => ({})))
}

// 1.0.51 threads.worktreeBase = home (default, as 1.0.50: ~/.lean-agent/worktrees/<project>/<branch>) | repo (<project folder>/.claude/worktrees/<branch>, the
// place Claude Desktop's own worktree feature uses: the app may only list the changed files of a folder under a project it knows). Only the PLACE differs.
export type WtBase = 'home' | 'repo'
export const wtBaseOf = (cfg: any): WtBase => ((cfg?.threads?.worktreeBase ?? cfg?.['threads.worktreeBase']) === 'repo' ? 'repo' : 'home')
export async function readWtBase(h: Host, home: string): Promise<WtBase> {
  return wtBaseOf(await readJson<any>(h, `${leanDir(home)}/config.json`, {}).catch(() => ({})))
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
// a branch name lean-agent passes to git (git's own rules, stricter: no leading - . /, no .., @{, space, control, ~^:?*[\\, no // or a trailing / . .lock)
export const okRef = (b: string): boolean => !!b && b.length <= 200 && b !== '@' && !/^[-/.]|\.\.|@\{|[\u0000-\u0020\u007f~^:?*[\\]|\/\/|\/\.|[/.]$|\.lock$/.test(b)
const inside = (p: string, root: string) => p === root || p.startsWith(root + '/')
export const wtBranch = (id: string, title: string): string => {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '')
  return slug ? `${id}-${slug}` : id
}

// Make and register the thread's worktree (git worktree add <path> -b <branch> <default branch or HEAD>; then the registry's own check, worktreereg.ts
// registerOwn). ok:false = nothing usable (the thread then starts in its folder, and the reply says why).
export async function createThreadWorktree(h: Host, home: string, o: { id: string; title: string; project: string; onBranch?: string }): Promise<{ ok: true; path: string; branch: string } | { ok: false; text: string }> {
  const no = (why: string) => ({ ok: false as const, text: why })
  if (!SAFE.test(o.project)) return no('worktree mode needs the thread to have a project')
  const projects = await readJson<Record<string, { path?: unknown }> | null>(h, `${leanDir(home)}/projects.json`, null)
  const repo = projects?.[o.project]?.path
  if (typeof repo !== 'string' || !repo.startsWith('/')) return no(`project ${o.project} has no folder in projects.json`)
  const branch = wtBranch(o.id, o.title)
  const path = (await readWtBase(h, home)) === 'repo' ? `${repo.replace(/\/+$/, '')}/.claude/worktrees/${branch}` : `${leanDir(home)}/worktrees/${o.project}/${branch}`
  if (await h.fs.exists(path).catch(() => false)) return no(`${path} exists already`)
  const head = await h.process.run(['git', '-C', repo, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { timeoutMs: 15_000 }).catch(() => null)
  const base = head && head.exitCode === 0 && head.stdout.trim() ? head.stdout.trim() : 'HEAD'
  // 1.0.61 the pane's Fix: the PR's EXISTING source branch, fetched into origin/<branch> (explicit refspec); a local branch behind it is fast-forwarded, a diverged one refused
  const ob = o.onBranch && okRef(o.onBranch) ? o.onBranch : ''
  if (o.onBranch && !ob) return no(`the branch ${JSON.stringify(o.onBranch.slice(0, 80))} is not passed to git`)
  const git = (...a: string[]) => h.process.run(['git', '-C', repo, ...a], { timeoutMs: 60_000 }).then(r => r.exitCode === 0, () => false)
  if (ob) {
    await git('fetch', 'origin', `+refs/heads/${ob}:refs/remotes/origin/${ob}`)
    if ((await git('rev-parse', '--verify', '--quiet', `refs/heads/${ob}`)) && (await git('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${ob}`)) && !(await git('merge-base', '--is-ancestor', `origin/${ob}`, ob))) {
      if (!(await git('merge-base', '--is-ancestor', ob, `origin/${ob}`))) return no(`the local branch ${ob} and origin/${ob} have diverged: bring them together by hand first`)
      if (!(await git('branch', '-f', ob, `origin/${ob}`))) return no(`the local branch ${ob} is behind origin/${ob} and could not be fast-forwarded (checked out elsewhere?)`)
    }
  }
  const local = ob ? await git('rev-parse', '--verify', '--quiet', `refs/heads/${ob}`) : false
  const add = await h.process.run(['git', '-C', repo, 'worktree', 'add', path, ...(!ob ? ['-b', branch, base] : local ? [ob] : ['-b', ob, `origin/${ob}`])], { timeoutMs: 120_000 }).catch(() => null)
  if (!add || add.exitCode !== 0) return no(`git worktree add failed: ${((add?.stderr || add?.stdout) ?? 'git did not run').trim().slice(0, 200)}`)
  const reg = await registerOwn(h, home, { project: o.project, path, thread: o.id, made: true })
  return reg.ok ? { ok: true, path, branch: ob || branch } : no(reg.text)
}

// The role of a session by its cwd when that is a thread's own worktree. Narrow on purpose: the real path must be inside a worktree under
// ~/.lean-agent/worktrees that the registry gives to tN (not shared) AND tN's thread.json (written by the mod's own start) names that very
// folder as `wt` AND tN is not closed. A session in any other folder (the user's checkout, an adopted or unregistered worktree) is never a thread.
export async function roleByWorktree($: Host, cwd: string): Promise<{ kind: 'thread'; id: string } | null> {
  const home = await homeDir($)
  const base = `${await realPath($, leanDir(home))}/worktrees/`
  const real = await realPath($, cwd)
  if (!real.startsWith(base) && !real.includes('/.claude/worktrees/')) return null // (cheap exit for every other folder: the per-entry check below stays the authority)
  const { reg } = await readRegistry($, home)
  for (const e of Object.values(reg)) {
    if (!e || typeof e.path !== 'string' || typeof e.thread !== 'string' || !/^t\d+$/.test(e.thread) || e.shared === true) continue
    const p = await realPath($, e.path)
    // the place: under ~/.lean-agent/worktrees, or (threads.worktreeBase repo) under <its own repo>/.claude/worktrees; never any other folder
    const repoBase = typeof e.repo === 'string' && e.repo.startsWith('/') ? `${await realPath($, e.repo)}/.claude/worktrees/` : ''
    if (!(p.startsWith(base) || (repoBase && p.startsWith(repoBase))) || !inside(real, p)) continue
    const t = await readJson<Record<string, any> | null>($, `${threadsDir(home)}/${e.thread}/thread.json`, null)
    if (!t || t.id !== e.thread || t.state === 'closed' || typeof t.wt !== 'string' || (await realPath($, t.wt)) !== p) continue
    return { kind: 'thread', id: e.thread }
  }
  return null
}

// the thread's own words about its folders in worktree mode (the guide's worktree line and the first prompt carry it)
export const worktreeLine = (o: { wt: string; branch: string; folder: string }): string =>
  `Your working folder IS your git worktree ${o.wt} (branch ${o.branch}, already created, registered and trusted): do not create another worktree and do not run the worktree skill's new. Work in it with relative or absolute paths. Your thread folder (guide, brief, scratch) is ${o.folder}: write scratch files to ${o.folder}/scratch/ by absolute path, never into the worktree (only the change goes there).`
