// WORK ITEM BOOKKEEPING (1.0.38): (1) the work items a thread created itself, (2) what counts against which limit, said in every Azure DevOps write reply.
//
// (1) When a send of `ado-workitem-create` succeeds the mod records id, org, project, thread and time (store key `wi.created`, newest last, at most CREATED_MAX). owntask.ts reads it:
//     a work item this thread created counts as the user's own for an update, an assignment, a state change and a comment (the create ran with the user's identity and approval), so
//     "WI N is unassigned: not moving it" does not stop the thread's own items. Written by the mod after the send, never by a thread; a work item assigned to someone else stays refused.
// (2) The limits: the create budget of a standing "create" approval (deskwrites.ts: at most 40 writes, config actions.maxWritesPerGrant) counts ONLY create writes; updates, comments and
//     votes never count against it; the number of requests waiting for the user is capped by config actions.maxPending (default 10). `limitText` is the one sentence.
import type { Host } from './state'

export type Created = { id: number; org: string; project: string; thread: string; ts: number }
export const CREATED_KEY = 'wi.created'
export const CREATED_MAX = 500
const lc = (s: unknown): string => String(s ?? '').trim().toLowerCase()

export async function createdRows(h: Host): Promise<Created[]> {
  const v = await h.store.get(CREATED_KEY).catch(() => null)
  return (Array.isArray(v) ? v : []).filter((x): x is Created => !!x && Number.isInteger(x.id) && x.id > 0 && typeof x.org === 'string' && typeof x.project === 'string' && typeof x.thread === 'string' && Number.isFinite(x.ts))
}
export async function recordCreated(h: Host, thread: string, org: string, project: string, ids: number[]): Promise<void> {
  const ok = ids.filter(n => Number.isInteger(n) && n > 0)
  if (!ok.length) return
  const ts = await h.clock.now()
  const all = await createdRows(h)
  const fresh = ok.filter(id => !all.some(x => x.id === id && lc(x.org) === lc(org) && lc(x.project) === lc(project)))
  if (fresh.length) await h.store.set(CREATED_KEY, [...all, ...fresh.map(id => ({ id, org, project, thread, ts }))].slice(-CREATED_MAX))
}
// did THIS thread create work item `id` of this org and project?
export async function isCreatedBy(h: Host, thread: string | undefined, org: string, project: string, id: number): Promise<boolean> {
  if (!thread) return false
  return (await createdRows(h)).some(x => x.id === id && x.thread === thread && lc(x.org) === lc(org) && lc(x.project) === lc(project))
}

// the create budget: deskwrites.ts registers how to read it (it holds the grants; deskactions.ts cannot import it without a cycle)
export type Budget = { used: number; cap: number }
let budget: ((h: Host, thread: string) => Promise<Budget | null>) | null = null
export const setBudgetReader = (f: typeof budget): void => {
  budget = f
}
export async function budgetOf(h: Host, thread: string): Promise<Budget | null> {
  return budget ? await budget(h, thread).catch(() => null) : null
}
export const limitText = (b: Budget | null, pending: number, max: number): string =>
  `${b ? `create budget: ${b.used} of ${b.cap} writes used (only create kinds count)` : 'create budget: no standing create approval (every create is asked)'}; updates, comments and votes do not count against it; pending: ${pending} of ${max}`
