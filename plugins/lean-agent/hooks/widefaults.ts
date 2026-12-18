// 1.0.60 (field report: created work items came out with the project's root area and iteration, no assignee, state New, and stayed Reviewing after the merge).
//   withDefaults  config workitems.defaults {"<ADO project>": {area, iteration, assignedTo, priority, severity, tags, parent, rules: [...]}}: the mod adds these to every
//                 ado-workitem-create (also in a batch) a thread asks for. A field the request names wins. Rules: an ordered list, EVERY matching rule applies on top of
//                 the project's fields, a later rule wins per field; a rule matches on type ("Bug|Task"), tag (one tag of the request) and title (a part of it, any case).
//                 parent "source": the thread's source work item. `defaulted` names what was added: the card and the question mark each one (deskactions.ts).
//   doneState     config workitems.mergedState ("Closed", or {"Bug": "Resolved", "*": "Done"}): the state after the thread's PR merged, only one its type has.
//   genericOf     a work item as a write answered it: the root area / iteration (the project itself) or no assignee, as one line.
import { NAMED_FIELDS } from './wifields'

export const DKEYS = ['area', 'iteration', 'assignedTo', 'priority', 'severity', 'tags', 'parent']
const obj = (v: unknown): Record<string, any> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null)
const low = (v: unknown): string => String(v ?? '').trim().toLowerCase()
export const wiCfg = (cfg: any, k: string): unknown => obj(cfg?.workitems)?.[k] ?? cfg?.[`workitems.${k}`]

export function defaultsFor(cfg: any, project: string, it: { type?: unknown; title?: unknown; tags?: unknown }): Record<string, unknown> {
  const all = obj(wiCfg(cfg, 'defaults'))
  const key = all ? Object.keys(all).find(k => low(k) === low(project)) : undefined
  const p = key ? obj(all![key]) : null
  const d: Record<string, unknown> = {}
  const take = (o: Record<string, any>) => DKEYS.forEach(k => o[k] !== undefined && o[k] !== null && o[k] !== '' && (d[k] = o[k]))
  if (!p) return d
  take(p)
  const tags = low(it.tags).split(';').map(s => s.trim())
  for (const r of Array.isArray(p.rules) ? p.rules : []) {
    const o = obj(r)
    if (!o || (o.type !== undefined && !low(o.type).split('|').map(s => s.trim()).includes(low(it.type)))) continue
    if ((o.tag !== undefined && !tags.includes(low(o.tag))) || (o.title !== undefined && !low(it.title).includes(low(o.title)))) continue
    take(o)
  }
  return d
}

// the thread's request with the defaults added (and a `defaulted` a thread wrote itself dropped); `source`: the work item a rule's parent "source" means
export function withDefaults(kind: string, params: unknown, cfg: any, source?: number): unknown {
  const one = (k: string, p0: unknown): unknown => {
    const p = obj(p0)
    if (!p) return p0
    const { defaulted: _, ...q } = p
    if (k !== 'ado-workitem-create' || typeof q.project !== 'string') return q
    const f = obj(q.fields) ?? {}
    const has = (n: string): boolean => q[n] !== undefined || Object.keys(f).some(x => [low(n), low(NAMED_FIELDS.find(d => d.name === n)?.ref)].includes(low(x)))
    const added: string[] = []
    for (const [n, v] of Object.entries(defaultsFor(cfg, q.project, { type: q.type, title: q.title, tags: q.tags ?? f.tags ?? f['System.Tags'] }))) {
      const val = n === 'parent' && low(v) === 'source' ? source : v
      if (val === undefined || has(n)) continue
      q[n] = val
      added.push(n)
    }
    return added.length ? { ...q, defaulted: added } : q
  }
  const b = obj(params)
  if (kind !== 'batch') return one(kind, params)
  return b && Array.isArray(b.items) ? { ...b, items: b.items.map(it => (obj(it) && typeof it.kind === 'string' ? { ...it, params: one(it.kind.trim(), it.params) } : it)) } : params
}
// the card's line of a field the mod added
export const markDefaults = (lines: string[], dk: unknown): string[] => {
  const keys = Array.isArray(dk) ? dk.filter((x): x is string => typeof x === 'string') : []
  const k = (l: string) => l.slice(0, Math.max(0, l.indexOf(':')))
  // (the mark goes BEFORE the value: a question that cuts a long line never cuts the mark)
  return keys.length ? lines.map(l => (keys.includes(k(l)) ? `${k(l)} (from config workitems.${k(l) === 'state' ? 'mergedState' : 'defaults'})${l.slice(k(l).length)}` : l)) : lines
}

const DONE = ['Merged', 'Done', 'Closed', 'Resolved']
// the state after the merge: the configured one when the type has it (else `note` says so), else the first of DONE the type has (a Bug: Resolved first)
export function doneState(cfg: any, type: string, states: readonly string[] | null | undefined): { state: string; set?: true; note?: string } | { why: string } {
  if (!states?.length) return { why: 'the states of its type could not be read' }
  const c = wiCfg(cfg, 'mergedState')
  const o = obj(c)
  const want = typeof c === 'string' ? c : o ? (o[Object.keys(o).find(k => low(k) === low(type)) ?? '*'] as unknown) : undefined
  const has = (n: unknown) => states.find(s => low(s) === low(n))
  const w = typeof want === 'string' && has(want)
  const s = w || (low(type) === 'bug' ? ['Resolved', ...DONE] : DONE).map(has).find(Boolean)
  const note = typeof want === 'string' && !w ? `config workitems.mergedState "${want}" is not a state of ${type}` : undefined
  return w ? { state: w, set: true } : s ? { state: s, ...(note ? { note } : {}) } : { why: `its type ${type} has none of ${[want, ...DONE].filter(x => typeof x === 'string').join(', ')} (${states.slice(0, 8).join(', ')})` }
}

// "work item 4210 has the generic area "proj-a" / no assignee", '' when it is fine
export function genericOf(id: number, project: string, f: Record<string, unknown>): string {
  const root = (k: string, w: string) => (typeof f[k] === 'string' && low(f[k]) === low(project) ? [`the generic ${w} "${f[k]}"`] : [])
  const a = f['System.AssignedTo']
  const bad = [...root('System.AreaPath', 'area'), ...root('System.IterationPath', 'iteration'), ...(!a || (typeof a === 'object' && !(a as any).uniqueName && !(a as any).displayName) ? ['no assignee'] : [])]
  return bad.length ? `work item ${id} has ${bad.join(' / ')}` : ''
}
