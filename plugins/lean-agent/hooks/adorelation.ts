// WORK ITEM RELATIONS (1.0.56): ado-workitem-relation {org, project, id, type: related | parent | child, target, replace?}. Pure logic (no host, no network of its own): the reads are injected.
// REST: ONE PATCH workitems/{id}, json-patch on /relations:
//   related  add /relations/-  {rel: System.LinkTypes.Related, url}                                  (the target is linked to the item)
//   parent   test /rev, [remove /relations/<i> for the old parent (replace only)], add {rel: Hierarchy-Reverse, url}   (the target is the item's PARENT; atomic)
//   child    add /relations/- {rel: Hierarchy-Forward, url}                                           (the target is the item's CHILD)
// The url is built from the resolved organisation and the target number: a caller never gives a URL. Read FIRST (read only), before anything is shown to the user: both items (title, type,
// project, revision, relations); a target of another project, itself, a loop (the parent chain, small depth cap) and an existing link are refused / no-ops here; a second parent without
// `replace` is refused naming the current parent. `relRead` is the desk's (what was READ): a thread's own value is overwritten, and refused without a read. Asked EVERY time, never in a batch.
import type { Params } from './deskactions'
import { MAX, NAME, RANK, REL as PARENT_REL, enc, idOf, plain } from './adoparent'

export type AzRead = (url: string) => Promise<unknown | null>
export const RELATION_KEYS = ['org', 'project', 'id', 'type', 'target', 'replace', 'relRead']
export const RELATION_TYPES = ['related', 'parent', 'child'] as const
export const REL_RELATED = 'System.LinkTypes.Related'
export const REL_CHILD = 'System.LinkTypes.Hierarchy-Forward'
const REL_OF: Record<string, string> = { related: REL_RELATED, parent: PARENT_REL, child: REL_CHILD }
const DEPTH = 10 // the parent chain walked for a loop
type Out = { params: Params } | { error: string } | { noop: string }
type Op = { op: string; path: string; value?: unknown }
// what the desk READ: the item's revision, the position(s) and id(s) of its current parent link(s), names = [item title, item type, target title, target type, current parent title?]
export type RelRead = { rev: number; at: number[]; from: number[]; names: string[]; note?: string }

type Item = { rev: number; type: string; title: string; project: string; rels: { rel: string; id: number; at: number }[] }
const clean = (s: unknown): string => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
const itemOf = (o: unknown): Item | null => {
  if (!plain(o) || !Number.isInteger(o.rev) || !plain(o.fields)) return null
  const rels: Item['rels'] = []
  for (const [at, r] of (Array.isArray(o.relations) ? o.relations : []).entries()) {
    if (!plain(r) || typeof r.rel !== 'string') continue
    const id = Number(/\/workItems\/(\d+)$/i.exec(String(r.url ?? ''))?.[1])
    if (!(id > 0)) { if (r.rel === PARENT_REL) return null; continue } // (a parent link the desk cannot read: not guessed)
    rels.push({ rel: r.rel, id, at })
  }
  return { rev: o.rev as number, type: clean(o.fields['System.WorkItemType']), title: clean(o.fields['System.Title']), project: clean(o.fields['System.TeamProject']), rels }
}
const parentsOf = (i: Item) => i.rels.filter(r => r.rel === PARENT_REL)
const typeOk = (t: unknown): t is (typeof RELATION_TYPES)[number] => typeof t === 'string' && (RELATION_TYPES as readonly string[]).includes(t)
const ERR = 'action ado-workitem-relation'
const none = 'nothing was shown to the user'

// the common params of a request; null is the refusal text
function basics(p: Params): { id: number; target: number; type: (typeof RELATION_TYPES)[number]; replace: boolean } | string {
  const id = idOf(p.id)
  const target = idOf(p.target)
  const type = typeof p.type === 'string' ? p.type.trim().toLowerCase() : ''
  if (!(id > 0) || id >= MAX || !(target > 0) || target >= MAX) return 'id and target must be work item numbers (positive whole numbers)'
  if (id === target) return `work item ${id} cannot be linked to itself`
  if (!typeOk(type)) return `type must be one of ${RELATION_TYPES.join(', ')}`
  if (p.replace !== undefined && typeof p.replace !== 'boolean') return 'replace must be true or false'
  if (p.replace === true && type !== 'parent') return 'replace goes with type parent only (it moves the work item under a new parent)'
  return { id, target, type, replace: p.replace === true }
}

// Before the request is made: the params with relRead set to what was READ, or the refusal, or the no-op text
export async function readRelation(read: AzRead, p: Params): Promise<Out> {
  const org = typeof p.org === 'string' ? p.org.trim() : ''
  const project = typeof p.project === 'string' ? p.project.trim().toLowerCase() : ''
  const cut = { ...p }
  delete cut.relRead
  const b = basics(p)
  if (typeof b === 'string') return { error: `${ERR}: ${b}: ${none}` }
  if (!NAME.test(org) || !project) return { error: `${ERR}: org and project must be names: ${none}` }
  const { id, target, type, replace } = b
  const get = (n: number) => read(`https://dev.azure.com/${enc(org)}/_apis/wit/workitems/${n}?$expand=relations&api-version=7.1`).catch(() => null)
  const a = itemOf(await get(id))
  if (!a) return { error: `${ERR}: could not read work item ${id} (no such item, no Azure DevOps login or no network): ${none}; try again` }
  const t = itemOf(await get(target))
  if (!t) return { error: `${ERR}: could not read work item ${target} (the target: no such item, no Azure DevOps login or no network): ${none}` }
  if (a.project.toLowerCase() !== project || t.project.toLowerCase() !== project) return { error: `${ERR}: work item ${a.project.toLowerCase() !== project ? id : target} is not in project ${p.project} (a link to another project is not made by this action): ${none}` }
  const label = (n: number, i: Item) => `#${n} '${i.title}'`
  const notes: string[] = []
  const names = [a.title, a.type, t.title, t.type]
  let at: number[] = []
  let from: number[] = []
  const has = (i: Item, rel: string, n: number) => i.rels.some(r => r.rel === rel && r.id === n)
  // the chain of `start` upwards must not reach `stop` (a loop); an unreadable link says "loop not checked"
  const reaches = async (start: Item, stop: number): Promise<boolean> => {
    let cur = start
    for (let d = 0; d < DEPTH; d++) {
      const up = parentsOf(cur)
      if (!up.length) return false
      if (up.some(x => x.id === stop)) return true
      const next = itemOf(await get(up[0]!.id))
      if (!next) return notes.push('loop not checked'), false
      cur = next
    }
    notes.push('loop not checked')
    return false
  }
  const rank = (parent: Item, child: Item): string | null => {
    const x = RANK[parent.type.toLowerCase()]
    const y = RANK[child.type.toLowerCase()]
    if (x === undefined || y === undefined) return notes.push('type not checked'), null
    return x >= y ? `a ${parent.type} cannot be the parent of a ${child.type}` : null
  }
  if (type === 'related') {
    if (has(a, REL_RELATED, target)) return { noop: `work items ${id} and ${target} are already linked as Related: nothing to change, ${none}` }
  } else if (type === 'parent') {
    const cur = parentsOf(a)
    if (cur.some(r => r.id === target)) return { noop: `work item ${id} is already under ${target}: nothing to change, ${none}` }
    if (cur.length) {
      const old = itemOf(await get(cur[0]!.id))
      if (!replace) return { error: `${ERR}: work item ${id} is already under ${label(cur[0]!.id, old ?? { ...a, title: '?' })}${cur.length > 1 ? ` (and ${cur.length - 1} more)` : ''}: a work item has ONE parent. To move it under ${target}, ask again with replace: true (the old link is removed and the new one added in one write): ${none}` }
      names.push(old?.title ?? '?')
      at = cur.map(r => r.at)
      from = cur.map(r => r.id)
    }
    if (await reaches(t, id)) return { error: `${ERR}: work item ${target} is below work item ${id} (a loop): ${none}` }
    const why = rank(t, a)
    if (why) return { error: `${ERR}: ${why} (work item ${target} under ${id}): ${none}` }
  } else {
    if (has(a, REL_CHILD, target) || has(t, PARENT_REL, id)) return { noop: `work item ${target} is already a child of ${id}: nothing to change, ${none}` }
    const cur = parentsOf(t)
    if (cur.length) {
      const old = itemOf(await get(cur[0]!.id))
      return { error: `${ERR}: work item ${target} is already under ${label(cur[0]!.id, old ?? { ...t, title: '?' })}: a work item has ONE parent. To move it, ask for type parent on work item ${target} (target ${id}) with replace: true: ${none}` }
    }
    if (await reaches(a, target)) return { error: `${ERR}: work item ${target} is above work item ${id} (a loop): ${none}` }
    const why = rank(a, t)
    if (why) return { error: `${ERR}: ${why} (work item ${target} under ${id}): ${none}` }
  }
  const relRead: RelRead = { rev: a.rev, at, from, names, ...(notes.length ? { note: [...new Set(notes)].join(', ') } : {}) }
  return { params: { ...cut, relRead } }
}

// At the check (also when a stored request is checked again before it is sent): the validated params, the ops, the headline and the text, or a refusal
export function relationPart(p: Params, org: string): { params: Params; ops: Op[]; headline: string; text: string } | { error: string } {
  const b = basics(p)
  if (typeof b === 'string') return { error: b }
  const { id, target, type, replace } = b
  const r = p.relRead
  const ints = (v: unknown, min: number): number[] | null => (Array.isArray(v) && v.length <= 10 && v.every(x => Number.isInteger(x) && x >= min && x < MAX) ? (v as number[]) : null)
  const from = plain(r) ? ints(r.from, 1) : null
  const at = plain(r) ? ints(r.at, 0) : null
  const names = plain(r) && Array.isArray(r.names) && r.names.length >= 4 && r.names.length <= 5 && r.names.every(n => typeof n === 'string' && n.length <= 100 && !/[\u0000-\u001f\u007f]/.test(n)) ? (r.names as string[]) : null
  const note = plain(r) ? r.note : undefined
  if (!plain(r) || !from || !at || !names || from.length !== at.length || new Set(at).size !== at.length || !Number.isInteger(r.rev) || (r.rev as number) < 0 || (note !== undefined && (typeof note !== 'string' || note.length > 60)) || (from.length > 0) !== (names.length === 5) || (type !== 'parent' && from.length > 0)) return { error: 'the desk could not read the work items (relRead is set by the desk, never by a thread): ask again as a request of its own' }
  if (from.includes(target)) return { error: `work item ${id} is already under ${target}` }
  if (from.length && !replace) return { error: `work item ${id} is already under #${from[0]} '${names[4]}': a work item has ONE parent; ask again with replace: true to move it` }
  const url = `https://dev.azure.com/${enc(org)}/_apis/wit/workItems/${target}`
  const add: Op = { op: 'add', path: '/relations/-', value: { rel: REL_OF[type], url } }
  const ops: Op[] = type === 'parent' ? [{ op: 'test', path: '/rev', value: r.rev }, ...[...at].sort((x, y) => y - x).map(i => ({ op: 'remove', path: `/relations/${i}` })), add] : [add]
  const A = `#${id} '${names[0]}' (${names[1]})`
  const B = `#${target} '${names[2]}' (${names[3]})`
  const nt = note ? ` (${note})` : ''
  const params: Params = { id, target, type, ...(replace ? { replace: true } : {}), relRead: { rev: r.rev as number, at, from, names, ...(note ? { note } : {}) } }
  if (type === 'related') return { params, ops, headline: `add a Related link between work items ${id} and ${target}`, text: `Add Related link: ${A} <-> ${B}${nt}` }
  if (type === 'child') return { params, ops, headline: `add work item ${target} as a child of ${id}`, text: `Add child: ${B} under ${A}${nt}` }
  const old = from.length ? `currently under #${from[0]} '${names[4]}'${from.length > 1 ? ` and ${from.length - 1} more` : ''}` : 'currently no parent'
  return { params, ops, headline: `${from.length ? 'move' : 'set the parent of'} work item ${id} under ${target}`, text: `${from.length ? `Remove old parent link: #${from.join(', #')} '${names[4]}'\nAdd new parent link: ${B}\n` : ''}Move ${A} under ${B} (${old})${nt}\nThe iteration and area path are NOT changed by this action (ado-workitem-update does that).` }
}
