// 1.0.56: the real dependencies of wtsetup.ts (the adopted-script store, the desk's own request, the registry entry) and the one call every creation path makes.
// (import cycles with worktreereg.ts, deskactions.ts and scripts.ts are fine: every use is inside a function, at call time)
import { afterWorktree, doctorRows, recordApproval } from './wtsetup'
import type { Deps, SetupRec } from './wtsetup'
import type { Host } from './state'
import { homeDir, leanDir, readJson } from './state'
import { readRegistry, recordSetup } from './worktreereg'
import { adoptedRun } from './scripts'
import { DESK_THREAD, addActionRequest } from './deskactions'

export const realDeps: Deps = {
  lookup: async (h, project, name) => adoptedRun(h, project, name),
  ask: async (h, o) => {
    await addActionRequest(h, DESK_THREAD, { kind: 'worktree-setup', params: { project: o.project, script: o.script, sha: o.sha }, why: 'first run of this adopted script version as the worktree setup' })
  },
  save: (h, path, rec) => recordSetup(h, path, rec),
}

type Ev = 'create' | 'register' | 'open' | 'approved'
const told = new Map<string, string>() // thread -> the line of its just-made worktree (the start prompt carries it; the start does not run the script a second time)
export async function setupAfter(h: Host, o: { project: string; path: string; thread: string; event: Ev }, deps: Deps = realDeps): Promise<string> {
  const r = await afterWorktree(h, deps, o)
  if (o.event === 'create' && r.line) told.set(o.thread, r.line)
  return r.line
}
// a thread starting or resuming its own worktree: the line made when the worktree was created, else the script runs again (idempotent) and the line is its result
export async function lineForStart(h: Host, o: { project: string; path: string; thread: string }, deps: Deps = realDeps): Promise<string> {
  const made = told.get(o.thread)
  if (made !== undefined) { told.delete(o.thread); return made }
  return (await afterWorktree(h, deps, { ...o, event: 'open' })).line
}

// the desk's Approve of one adopted version (the kind `worktree-setup` executed): the yes is recorded signed, then the worktrees of that project waiting for it run now
export async function approvedSetup(h: Host, o: { project: string; script: string; sha: string }, deps: Deps = realDeps): Promise<string> {
  await recordApproval(h, o.project, o.script, o.sha)
  const home = await homeDir(h)
  const { reg } = await readRegistry(h, home)
  let n = 0
  for (const e of Object.values(reg)) {
    const s = e?.setup as { state?: string; script?: string; sha?: string } | undefined
    if (!e || typeof e.path !== 'string' || !e.path.startsWith('/') || s?.state !== 'pending' || s.script !== o.script || s.sha !== o.sha) continue
    const proj = typeof e.repo === 'string' ? await projectOf(h, home, e.repo) : ''
    if (proj !== o.project) continue
    await afterWorktree(h, deps, { project: o.project, path: e.path, thread: typeof e.thread === 'string' ? e.thread : '', event: 'approved' })
    n++
  }
  return `approved ${o.script} (${o.sha.slice(0, 8)}) for ${o.project}${n ? `; ran it in ${n} waiting worktree${n > 1 ? 's' : ''}` : ''}`
}
async function projectOf(h: Host, home: string, repo: string): Promise<string> {
  const p = await readJson<Record<string, { path?: unknown }>>(h, `${leanDir(home)}/projects.json`, {}).catch(() => ({}) as Record<string, { path?: unknown }>)
  return Object.entries(p).find(([, v]) => v?.path === repo)?.[0] ?? ''
}

// lean_doctor: the setting and the last result per worktree (read only)
export async function setupRows(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  // config keys read below (through doctorRows in wtsetup.ts): hooks.worktreeCreated, hooks.worktreeCreatedTimeoutMin, hooks.worktreeCreatedEnv
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {}).catch(() => ({}))
  const projects = Object.keys(await readJson<Record<string, unknown>>(h, `${leanDir(home)}/projects.json`, {}).catch(() => ({})))
  const { reg } = await readRegistry(h, home)
  const recs = Object.values(reg).flatMap(e => {
    const s = e?.setup as SetupRec | undefined
    return e && typeof e.path === 'string' && s && typeof s.state === 'string' ? [{ path: e.path, project: '', rec: s }] : []
  })
  return doctorRows(cfg, projects, recs)
}
