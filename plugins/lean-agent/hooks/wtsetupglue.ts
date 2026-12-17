// 1.0.56: wtsetup.ts's real deps and the call every creation path makes; scripts.ts / deskactions.ts set lookup / ask (an import was a load cycle)
import { afterWorktree, doctorRows, recordApproval } from './wtsetup'
import type { Deps, SetupRec } from './wtsetup'
import type { Host } from './state'
import { homeDir, leanDir, readJson } from './state'
import { readRegistry, recordSetup } from './worktreereg'
import { setNotice } from './notices'

const lastOf = async (h: Host, path: string): Promise<SetupRec | null> => {
  const e = Object.values((await readRegistry(h, await homeDir(h))).reg).find(x => x?.path === path)
  const s = e?.setup as SetupRec | undefined
  return s && typeof s.state === 'string' ? s : null
}
export const realDeps: Deps = {
  lookup: async () => ({ ok: false, why: 'scripts not loaded' }),
  ask: async () => {},
  save: (h, path, rec) => recordSetup(h, path, rec),
  last: lastOf,
}
export const setSetupDeps = (d: Partial<Deps>): void => { Object.assign(realDeps, d) }

type Ev = 'create' | 'register' | 'open' | 'approved'
const told = new Map<string, string>()
export async function setupAfter(h: Host, o: { project: string; path: string; thread: string; event: Ev }, deps: Deps = realDeps): Promise<string> {
  const r = await afterWorktree(h, deps, o)
  if (o.event === 'create' && r.line) told.set(o.thread, r.line)
  return r.line
}
// a thread starting or resuming its worktree: the line made at creation; else the script runs again only when its last result was not OK or the adopted version changed, never twice at once per worktree
const running = new Map<string, Promise<string>>()
export async function lineForStart(h: Host, o: { project: string; path: string; thread: string }, deps: Deps = realDeps): Promise<string> {
  const made = told.get(o.thread)
  if (made !== undefined) { told.delete(o.thread); return made }
  const on = running.get(o.path)
  if (on) return on
  const p = (async () => {
    const last = deps.last ? await deps.last(h, o.path).catch(() => null) : null
    return (await afterWorktree(h, deps, { ...o, event: 'open', ...(last?.state === 'ok' ? { okAs: { script: last.script, sha: last.sha } } : {}) })).line
  })()
  running.set(o.path, p)
  try { return await p } finally { running.delete(o.path) }
}

// the desk's Approve of one adopted version (kind worktree-setup): the yes is recorded signed, then the waiting worktrees run; each owning thread is told its line (tell), else a notice names it
export async function approvedSetup(h: Host, o: { project: string; script: string; sha: string }, deps: Deps = realDeps, tell?: (thread: string, text: string) => Promise<void>): Promise<{ ok: boolean; text: string }> {
  if (!(await recordApproval(h, o.project, o.script, o.sha).catch(() => false))) return { ok: false, text: `the yes for ${o.script} (${o.sha.slice(0, 8)}) could not be recorded (no key to sign it with): nothing was run` }
  const home = await homeDir(h)
  const { reg } = await readRegistry(h, home)
  let n = 0
  const res: string[] = []
  for (const e of Object.values(reg)) {
    const s = e?.setup as { state?: string; script?: string; sha?: string } | undefined
    if (!e || typeof e.path !== 'string' || !e.path.startsWith('/') || s?.state !== 'pending' || s.script !== o.script || s.sha !== o.sha) continue
    const proj = typeof e.repo === 'string' ? await projectOf(h, home, e.repo) : ''
    if (proj !== o.project) continue
    const thread = typeof e.thread === 'string' ? e.thread : ''
    const r = await afterWorktree(h, deps, { project: o.project, path: e.path, thread, event: 'approved' })
    n++
    if (thread && r.line) {
      res.push(`${thread}: ${r.state}`)
      const msg = `${r.line}\n(${e.path}, after the desk's yes)`
      const sent = tell ? await tell(thread, msg).then(() => true, () => false) : false
      if (!sent) await setNotice(h, `wtsetup-told-${thread}`, `${thread}: ${r.line.split('\n')[0]} (${e.path}): tell ${thread}`).catch(() => undefined)
    }
  }
  return { ok: true, text: `approved ${o.script} (${o.sha.slice(0, 8)}) for ${o.project}${n ? `; ran it in ${n} waiting worktree${n > 1 ? 's' : ''}${res.length ? ` (${res.join(', ')})` : ''}` : ''}` }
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
