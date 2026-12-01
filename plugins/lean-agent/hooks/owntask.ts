// ONLY YOUR OWN TASKS ARE MOVED (1.0.31). The mod links a PR to a work item and moves the work item's state (Reviewing) ONLY when the work item is ASSIGNED TO THE USER
// and the PR was CREATED BY THE USER, read from the forge itself (never from what a thread says). Otherwise it does nothing and says one line why.
// READS only, the same door as the other Azure DevOps reads (deskactions.ts readerOf: bearer token on curl's stdin, never in an argument list or an output):
//   identity of the token   GET {org}/_apis/connectionData                      (cached per org for the session)
//   PR creator              GET {org}/{project}/_apis/git/repositories/{repo}/pullrequests/{n}  -> createdBy
//   work item assignee      GET {org}/{project}/_apis/wit/workitems/{id}?fields=System.AssignedTo
// A failed read is NEVER ok. `ownTask` is pure about policy (no config, no override): the config `workitems.onlyOwn` and the user's own words are `moveAllowed`.
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { readerOf, rows, stateOf } from './deskactions'
import { recentPrompts } from './humanprompts'
import { isCreatedBy } from './wilimits'

// `link`: the request is a LINK of the PR to the work item (ado-pr-workitem-link), so its refusal says "not linking it" (a state move says "not moving it")
// `links` (1.0.35): how many link requests wait for the desk, this one included; the plain words "link it anyway" lift a refusal only when it is exactly 1
// 1.0.38: `thread`: the thread asking: a work item it created itself (wilimits.ts) counts as the user's own while it is unassigned or assigned to the user; `fresh`: an earlier write of the
// same request assigns the work item to the user (or this very write does), so "unassigned" is not a reason to refuse the state change after it. Someone else's item stays refused.
export type OwnTarget = { pr?: { org: string; project: string; repo: string; number: number }; workItem?: { org: string; project: string; id: number }; link?: boolean; links?: number; thread?: string; fresh?: boolean; elsewhere?: string /* an earlier write of the same request assigns it to this other identity */ }
export type OwnResult = { ok: boolean; why: string }
export type Who = { id?: string; unique?: string; name: string }
const enc = encodeURIComponent
const lc = (s: unknown) => String(s ?? '').trim().toLowerCase()

const me = new Map<string, Promise<Who | null>>()
export const resetOwnTask = (): void => me.clear()

export const whoOf = (v: unknown): Who | null => {
  if (typeof v === 'string') return v.trim() ? { unique: lc(v), name: v.trim() } : null // (an older shape: "Name <mail>")
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const id = typeof o.id === 'string' && o.id ? lc(o.id) : undefined
  const unique = typeof o.uniqueName === 'string' && o.uniqueName ? lc(o.uniqueName) : undefined
  const name = typeof o.displayName === 'string' && o.displayName ? o.displayName : unique ?? ''
  return id || unique ? { id, unique, name: name || 'someone else' } : null
}
export const same = (a: Who, b: Who): boolean => (!!a.id && a.id === b.id) || (!!a.unique && a.unique === b.unique) || (!!a.unique && !!b.name && a.unique === lc(b.name))

export function identity(h: Host, org: string): Promise<Who | null> {
  let p = me.get(org)
  if (!p) {
    p = readerOf(h)
      .az('GET', `https://dev.azure.com/${enc(org)}/_apis/connectionData?api-version=7.1-preview.1`)
      .then(g => {
        const u = (g as { authenticatedUser?: { id?: unknown; providerDisplayName?: unknown; properties?: { Account?: { $value?: unknown } } } } | null)?.authenticatedUser
        if (!u) return null
        const unique = typeof u.properties?.Account?.$value === 'string' ? lc(u.properties.Account.$value) : undefined
        const id = typeof u.id === 'string' && u.id ? lc(u.id) : undefined
        return id || unique ? { id, unique, name: typeof u.providerDisplayName === 'string' ? u.providerDisplayName : 'you' } : null
      })
      .catch(() => null)
    me.set(org, p)
    p.then(v => v ?? me.delete(org)) // a failed read is not kept
  }
  return p
}

export const CANT = 'could not verify the owner/assignee: not moving it'
export const CREATED_OK = '; items this thread created are allowed' // (what a thread may do about it: create the item itself, or assign it to the user first, in the same write or batch)
// the words that lift a refused link NAME the work item (1.0.35, the stricter form): "link WI 4210 anyway" (userSaidAnyway)
const SAY_LINK = (wi: number) => `(say 'link WI ${wi} anyway' in the chat to allow once)`
export async function ownTask(h: Host, t: OwnTarget): Promise<OwnResult> {
  const org = t.workItem?.org ?? t.pr?.org
  if (!org || (!t.workItem && !t.pr)) return { ok: false, why: CANT }
  const who = await identity(h, org)
  if (!who) return { ok: false, why: CANT }
  const rd = readerOf(h)
  if (t.workItem) {
    const w = t.workItem
    if (t.elsewhere) return { ok: false, why: `WI ${w.id} is assigned to ${t.elsewhere} (by this request), not you: not moving it` } // (an earlier write of the same request gives it to someone else)
    const g = (await rd.az('GET', `https://dev.azure.com/${enc(w.org)}/${enc(w.project)}/_apis/wit/workitems/${w.id}?fields=System.AssignedTo&api-version=7.1`).catch(() => null)) as { fields?: Record<string, unknown> } | null
    if (!g || typeof g !== 'object' || !g.fields || typeof g.fields !== 'object') return { ok: false, why: CANT }
    const a = whoOf(g.fields['System.AssignedTo'])
    const own = t.fresh === true || (!t.link && (await isCreatedBy(h, t.thread, w.org, w.project, w.id))) // (a work item this thread created, or one assigned to the user earlier in the same request)
    if (!a && !own) return { ok: false, why: t.link ? `linking this PR to WI ${w.id} changes a work item that is unassigned, not yours: not linking it ${SAY_LINK(w.id)}` : `WI ${w.id} is unassigned: not moving it${CREATED_OK}` }
    if (a && !same(who, a)) return { ok: false, why: t.link ? `linking this PR to WI ${w.id} changes a work item assigned to ${a.name}, not you: not linking it ${SAY_LINK(w.id)}` : `WI ${w.id} is assigned to ${a.name}, not you: not moving it${CREATED_OK}` }
  }
  if (t.pr) {
    const p = t.pr
    const g = (await rd.az('GET', `https://dev.azure.com/${enc(p.org)}/${enc(p.project)}/_apis/git/repositories/${enc(p.repo)}/pullrequests/${p.number}?api-version=7.1`).catch(() => null)) as { createdBy?: unknown } | null
    const c = g && typeof g === 'object' ? whoOf(g.createdBy) : null
    if (!c) return { ok: false, why: CANT }
    if (!same(who, c)) return { ok: false, why: `PR ${p.number} was created by ${c.name}, not you: not linking it` }
  }
  return { ok: true, why: '' }
}

// ---- the typed actions that MOVE a work item for a PR flow ---------------------------------------------------------------------------------------
// ado-pr-workitem-link (PR and work item) and ado-workitem-update that sets the State (the work item); a batch is checked item by item. A comment on a work item is not a
// move. null = fine (or not a guarded kind); else the refusal text: exactly the why. Called at REQUEST time (nothing is shown to the user when it refuses) and again at SEND time.
type Req = { kind: string; params: Record<string, unknown> }
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v))
const linksIn = (kind: string, params: Record<string, unknown>): number => (kind === 'batch' ? (Array.isArray(params.items) ? (params.items as Req[]) : []) : [{ kind, params }]).filter(i => i?.kind === 'ado-pr-workitem-link').length
// the link requests that wait for the desk (pending, or approved and not sent yet), without `exceptId` (the request being checked at send time)
async function pendingLinks(h: Host, exceptId: string | undefined, same: string): Promise<number> {
  const now = await h.clock.now()
  let n = 0
  for (const r of await rows(h).catch(() => [])) {
    if (r.id === exceptId || now > r.exp || JSON.stringify({ kind: r.kind, params: r.params }) === same) continue // (the very same request again is the one that is there)
    const k = linksIn(r.kind, r.params as Record<string, unknown>)
    if (k && ['pending', 'approved'].includes(await stateOf(h, r, now))) n += k
  }
  return n
}
// The items are checked IN ORDER and an item sees the effect of the items before it (1.0.38): a work item that an earlier item of the same request assigns to the user (or that this very
// write assigns together with the state) is the user's for the state change after it; one assigned to someone else by an earlier item is refused. `thread`: the work items it created itself.
export async function checkMove(h: Host, kind: string, params: Record<string, unknown>, requestId?: string, thread?: string): Promise<string | null> {
  const items: Req[] = kind === 'batch' ? (Array.isArray(params.items) ? (params.items as Req[]) : []) : [{ kind, params }]
  const home = await homeDir(h)
  const mine = linksIn(kind, params)
  const links = mine ? (await pendingLinks(h, requestId, JSON.stringify({ kind, params }))) + mine : 0 // (this request counts: the plain words fit only when it is the one link request waiting)
  const assigned = new Map<string, string>() // work item -> who an earlier write of this request assigns it to ('' = the user)
  for (const it of items) {
    const p = it?.params ?? {}
    let target: OwnTarget | null = null
    if (it?.kind === 'ado-pr-workitem-link') target = { link: true, links, workItem: { org: str(p.org), project: str(p.project), id: num(p.workitem) }, pr: { org: str(p.org), project: str(p.project), repo: str(p.repo), number: num(p.pr) } }
    else if (it?.kind === 'ado-workitem-update' && p.fields && typeof p.fields === 'object') {
      const f = p.fields as Record<string, unknown>
      const wi = { org: str(p.org), project: str(p.project), id: num(p.id) }
      const key = `${wi.org.toLowerCase()}/${wi.project.toLowerCase()}#${wi.id}`
      if (typeof f.assignedTo === 'string' && f.assignedTo.trim()) assigned.set(key, (await isMe(h, wi.org, f.assignedTo)) ? '' : f.assignedTo.trim())
      const to = assigned.get(key)
      if ('state' in f) target = { workItem: wi, ...(thread ? { thread } : {}), ...(to === '' ? { fresh: true } : {}), ...(to ? { elsewhere: to } : {}) }
    }
    if (!target || !(target.workItem!.id > 0)) continue // (a work item a create step of the same batch is making has no number yet: the user approves that whole batch)
    const r = await moveAllowed(h, home, target)
    if (!r.ok) return r.why
  }
  return null
}

// ---- "assign to me" and the identity of an assignee (1.0.38) ---------------------------------------------------------------------------------------
// `assignedTo` "me" / "@me" is the identity the Azure DevOps login belongs to (connectionData, the same read as the owner check, cached per org for the session). Any other value must
// be an identity of the organisation: it is looked up BEFORE the request is shown (a read: vssps identities, one match by account, mail, id or display name), and the account name the
// lookup returns is what is sent, so an address that is not an Azure DevOps identity ends as a plain message here, not as HTTP 400 after the user approved.
const isMe = async (h: Host, org: string, v: string): Promise<boolean> => {
  const w = lc(v)
  if (w === 'me' || w === '@me') return true
  if (isRelaxed()) return false
  const who = await identity(h, org).catch(() => null)
  return !!who && (w === who.unique || w === who.id)
}
type Found = { unique: string; note?: string } | { error: string }
const WHERE = "lean_run get {host: 'ado', org, project, path: 'connectionData', query: {'api-version': '7.1-preview.1'}} shows yours"
async function resolveOne(h: Host, org: string, value: string): Promise<Found> {
  const v = value.trim()
  const w = lc(v)
  const who = await identity(h, org).catch(() => null)
  if (w === 'me' || w === '@me') return who?.unique ? { unique: who.unique, note: `assignedTo '${v}' is ${who.unique}, the signed-in Azure DevOps identity` } : { error: `could not read which Azure DevOps identity is signed in (no login, no network, or no access to ${org}): "${v}" cannot be resolved and nothing was shown to the user. Run az login, or use the uniqueName of the identity (${WHERE})` }
  if (who && (w === who.unique || w === who.id)) return { unique: who.unique ?? v }
  const g = (await readerOf(h).az('GET', `https://vssps.dev.azure.com/${enc(org)}/_apis/identities?searchFilter=General&filterValue=${enc(v)}&queryMembership=None&api-version=7.1`).catch(() => null)) as { value?: unknown } | null
  if (!g || !Array.isArray(g.value)) return { error: `could not look up '${v}' among the Azure DevOps identities of ${org} (no login or no network): nothing was shown to the user. Use 'me', or try again` }
  const val = (o: unknown, k: string): string => {
    const x = (o as { properties?: Record<string, { $value?: unknown } | undefined> } | null)?.properties?.[k]?.$value
    return typeof x === 'string' ? lc(x) : ''
  }
  const hits = g.value.filter(x => {
    const o = x as { id?: unknown; providerDisplayName?: unknown; customDisplayName?: unknown }
    return [val(x, 'Account'), val(x, 'Mail'), lc(o.id), lc(o.providerDisplayName), lc(o.customDisplayName)].includes(w)
  })
  if (hits.length > 1) return { error: `${hits.length} Azure DevOps identities match '${v}': use the uniqueName of the one you mean (${WHERE})` }
  const account = hits.length === 1 ? val(hits[0], 'Account') || val(hits[0], 'Mail') : ''
  return account ? { unique: account, note: account === w ? undefined : `assignedTo '${v}' is ${account}` } : { error: `no Azure DevOps identity matches '${v.slice(0, 80)}': use 'me' or the uniqueName of the identity (${WHERE})` }
}
// every assignedTo of a request (an update's fields, a create's params, inside a batch) resolved; the params come back with the account names, plus one note per changed value
export async function resolveAssignees(h: Host, kind: string, params: unknown): Promise<{ params: unknown; notes: string[] } | { error: string }> {
  if (isRelaxed() || !params || typeof params !== 'object') return { params, notes: [] }
  const notes: string[] = []
  const first: { error?: string } = {} // (the first refusal: a value that cannot be resolved)
  const walk = async (k: string, p: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if ((k !== 'ado-workitem-update' && k !== 'ado-workitem-create') || typeof p.org !== 'string') return p
    const f = p.fields && typeof p.fields === 'object' && !Array.isArray(p.fields) ? (p.fields as Record<string, unknown>) : null
    const ASSIGNEE = /^(assignedto|system\.assignedto)$/i // (the short name or the reference name, any case: wifields.ts reads both)
    const flatKey = Object.keys(p).find(x => ASSIGNEE.test(x) && typeof p[x] === 'string')
    const fieldKey = f ? Object.keys(f).find(x => ASSIGNEE.test(x) && typeof f[x] === 'string') : undefined
    const value = flatKey !== undefined ? (p[flatKey] as string) : fieldKey !== undefined ? (f![fieldKey] as string) : ''
    if (!value.trim()) return p
    const r = await resolveOne(h, p.org.trim(), value)
    if ('error' in r) {
      first.error ??= r.error
      return p
    }
    if (r.note && !notes.includes(r.note)) notes.push(r.note)
    if (flatKey !== undefined) {
      const { [flatKey]: _drop, ...rest } = p
      return { ...rest, assignedTo: r.unique }
    }
    const { [fieldKey!]: _drop, ...rest } = f!
    return { ...p, fields: { ...rest, assignedTo: r.unique } }
  }
  if (kind === 'batch') {
    const p = params as { items?: unknown }
    if (!Array.isArray(p.items)) return { params, notes }
    const items: unknown[] = []
    for (const it of p.items) {
      const o = it as { kind?: unknown; params?: unknown } | null
      items.push(o && typeof o.kind === 'string' && o.params && typeof o.params === 'object' ? { ...o, params: await walk(o.kind.trim(), o.params as Record<string, unknown>) } : it)
    }
    return first.error ? { error: first.error } : { params: { ...p, items }, notes }
  }
  const next = await walk(kind, params as Record<string, unknown>)
  return first.error ? { error: first.error } : { params: next, notes }
}

// ---- the user's override and the config ---------------------------------------------------------------------------------------------------------
export async function onlyOwn(h: Host, home: string): Promise<boolean> {
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, null).catch(() => null)
  const v = cfg && typeof cfg === 'object' ? (cfg.workitems && typeof cfg.workitems === 'object' ? cfg.workitems.onlyOwn : undefined) ?? cfg['workitems.onlyOwn'] : undefined
  return v !== false
}
// the user's OWN typed words lift the rule for the one work item they name ("move WI 4210 anyway"); a thread cannot pass anything that does
// The words name the work item: "link WI 4210 anyway", "move WI 4210 anyway". The plain "link it anyway" (1.0.35: it used to lift EVERY refused link of the next
// minutes) counts only for a LINK request and only when exactly ONE link request waits for the desk (`links`), and then only for that one.
export async function userSaidAnyway(h: Host, wi: number, link = false, links = 0): Promise<boolean> {
  const named = new RegExp(`(?:\\bWI|work\\s?items?|_workitems/edit/|#)\\s*${wi}\\b`, 'i')
  return (await recentPrompts(h).catch(() => [])).some(p => (named.test(p.text) && /\banyway\b|\bregardless\b|\beven though\b/i.test(p.text)) || (link && links === 1 && /\blink it anyway\b/i.test(p.text)))
}
// the check the typed actions and the after-PR batch use: config off or the user's words -> allowed; else ownTask
// the specs of the executor (deskactions, standing, ownpr ...) test the writes, not the owner: they call this once at the top of the file (a spec file runs in its own process)
let relaxed = false
export const relaxOwnTaskForSpecs = (): void => {
  relaxed = true
}
export const isRelaxed = (): boolean => relaxed
export async function moveAllowed(h: Host, home: string, t: OwnTarget): Promise<OwnResult> {
  if (relaxed || !(await onlyOwn(h, home))) return { ok: true, why: '' }
  const r = await ownTask(h, t)
  if (r.ok) return r
  if (t.workItem && r.why !== CANT && (await userSaidAnyway(h, t.workItem.id, t.link === true, t.links ?? 0))) return { ok: true, why: '' } // (a failed read is never lifted: the words do not make the read succeed)
  return r // (the refusal is exactly the why: nothing is added to it)
}
