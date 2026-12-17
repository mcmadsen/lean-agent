// RE-PARENT A WORK ITEM (1.0.52): ado-workitem-update {parent: <work item id>}. REST: ONE PATCH workitems/{id} with json-patch ops: `test /rev` (the item did not change since it was
// read), `remove /relations/<n>` for every existing System.LinkTypes.Hierarchy-Reverse link (highest index first), `add /relations/-` for the new one, then the other fields.
// Modelled on adotarget.ts: asked EVERY time (never covered by a grant, never standing, never in a batch) and READ FIRST, before anything is shown to the user:
//   - the item is read with its relations (missing / unreadable: refused); a new parent equal to the current one is a plain no-op message
//   - the new parent must exist (read); a parent that is the item itself, or whose own parent chain reaches the item (a loop), is refused
//   - the type is checked against the standard hierarchy (Epic > Feature > User Story / Product Backlog Item / Requirement > Task); a pair the desk does not know is allowed and
//     says "type not checked" in the question (a custom process); a read that fails midway says "loop not checked"
//   - `parentFrom` (the old parents as READ), `parentAt` (their positions), `parentRev` and `parentNote` are the desk's: a thread's own values are overwritten, and refused without parent
import type { Params } from './deskactions'

export const PARENT_KEYS = ['parent', 'parentFrom', 'parentAt', 'parentRev', 'parentNote']
export type AzRead = (url: string) => Promise<unknown | null>
type Out = { params: Params } | { error: string } | { noop: string }
export const REL = 'System.LinkTypes.Hierarchy-Reverse'

export const enc = encodeURIComponent
export const plain = (o: unknown): o is Record<string, unknown> => !!o && typeof o === 'object' && !Array.isArray(o)
export const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/
export const idOf = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : 0)
export const RANK: Record<string, number> = { epic: 1, feature: 2, 'user story': 3, 'product backlog item': 3, requirement: 3, task: 4 }
const LOOP_DEPTH = 20
export const MAX = 1e9

type Item = { rev: number; type: string; parents: { id: number; at: number }[] }
const itemOf = (o: unknown): Item | null => {
  if (!plain(o) || !Number.isInteger(o.rev) || !plain(o.fields)) return null
  const rels = Array.isArray(o.relations) ? o.relations : []
  const parents: Item['parents'] = []
  for (const [at, r] of rels.entries()) {
    if (!plain(r) || r.rel !== REL) continue
    const id = Number(/\/workItems\/(\d+)$/i.exec(String(r.url ?? ''))?.[1])
    if (!(id > 0)) return null // (a parent link the desk cannot read: not guessed)
    parents.push({ id, at })
  }
  return { rev: o.rev as number, type: String(o.fields['System.WorkItemType'] ?? ''), parents }
}

// Before the request is made: the params with parentFrom / parentAt / parentRev (/ parentNote) set to what was READ, or the refusal, or the no-op text
export async function readParent(read: AzRead, p: Params): Promise<Out> {
  if (p.parent === undefined) return { params: p }
  const parent = idOf(p.parent)
  const id = idOf(p.id)
  const org = typeof p.org === 'string' ? p.org.trim() : ''
  const cut = { ...p }
  for (const k of PARENT_KEYS.slice(1)) delete cut[k]
  if (!(parent > 0) || parent >= MAX) return { error: 'action ado-workitem-update: parent must be a work item number' }
  if (!NAME.test(org) || !(id > 0)) return { error: 'action ado-workitem-update: org must be a name and id a work item number (the work item could not be read): nothing was shown to the user' }
  if (parent === id) return { error: `action ado-workitem-update: work item ${id} cannot be its own parent (itself): nothing was shown to the user` }
  const get = (n: number) => read(`https://dev.azure.com/${enc(org)}/_apis/wit/workitems/${n}?$expand=relations&api-version=7.1`).catch(() => null)
  const child = itemOf(await get(id))
  if (!child) return { error: `action ado-workitem-update: could not read work item ${id} (no such item, no Azure DevOps login or no network): nothing was shown to the user; try again` }
  if (child.parents.length === 1 && child.parents[0]!.id === parent) return { noop: `work item ${id} is already under ${parent}: nothing to change, nothing was shown to the user (leave parent out to change only the other fields)` }
  const up = itemOf(await get(parent))
  if (!up) return { error: `action ado-workitem-update: could not read work item ${parent} (the new parent: no such item, no Azure DevOps login or no network): nothing was shown to the user` }
  const notes: string[] = []
  // the loop: the new parent's own chain upwards must not reach the item
  let at = up
  let walked = 0
  for (; at.parents.length && walked < LOOP_DEPTH; walked++) {
    if (at.parents.some(x => x.id === id)) return { error: `action ado-workitem-update: work item ${parent} is below work item ${id} (a loop): nothing was shown to the user` }
    const next = itemOf(await get(at.parents[0]!.id))
    if (!next) { notes.push('loop not checked'); break }
    at = next
  }
  if (walked >= LOOP_DEPTH) notes.push('loop not checked')
  const a = RANK[up.type.toLowerCase()]
  const b = RANK[child.type.toLowerCase()]
  if (a === undefined || b === undefined) notes.push('type not checked')
  else if (a >= b) return { error: `action ado-workitem-update: a ${up.type} cannot be the parent of a ${child.type} (work item ${parent} under ${id}): nothing was shown to the user` }
  return { params: { ...cut, parent, parentFrom: child.parents.map(x => x.id), parentAt: child.parents.map(x => x.at), parentRev: child.rev, ...(notes.length ? { parentNote: notes.join(', ') } : {}) } }
}

type Op = { op: string; path: string; value?: unknown }
// At the check (also when a stored request is checked again before it is sent): the validated params, the ops and the text line, or a refusal. Null: no parent in the request.
export function parentPart(p: Params, org: string): { params: Params; ops: Op[]; line: string } | { error: string } | null {
  if (p.parent === undefined) return PARENT_KEYS.slice(1).some(k => p[k] !== undefined) ? { error: 'parentFrom, parentAt, parentRev and parentNote are not params: the desk reads the work item itself, give parent' } : null
  const parent = idOf(p.parent)
  const ints = (v: unknown, min: number): number[] | null => (Array.isArray(v) && v.length <= 10 && v.every(x => Number.isInteger(x) && x >= min && x < MAX) ? (v as number[]) : null)
  const from = ints(p.parentFrom, 1)
  const at = ints(p.parentAt, 0)
  const rev = p.parentRev
  const note = p.parentNote
  if (!(parent > 0) || parent >= MAX) return { error: 'parent must be a work item number' }
  if (!from || !at || from.length !== at.length || new Set(at).size !== at.length || !Number.isInteger(rev) || (rev as number) < 0 || (note !== undefined && (typeof note !== 'string' || note.length > 60)) || (from.length === 1 && from[0] === parent) || from.includes(0)) return { error: 'the desk could not read the work item for its parent (parentFrom, parentAt and parentRev are set by the desk, never by a thread): ask again as a request of its own' }
  const ops: Op[] = [{ op: 'test', path: '/rev', value: rev }, ...[...at].sort((x, y) => y - x).map(i => ({ op: 'remove', path: `/relations/${i}` })), { op: 'add', path: '/relations/-', value: { rel: REL, url: `https://dev.azure.com/${enc(org)}/_apis/wit/workItems/${parent}` } }]
  const params: Params = { parent, parentFrom: from, parentAt: at, parentRev: rev as number, ...(note ? { parentNote: note } : {}) }
  return { params, ops, line: `parent: ${from.length ? from.join(', ') : 'none'} -> ${parent}${note ? ` (${note})` : ''}` }
}
