// THE PR TEXT GATE (1.0.56): the thread side of prmention.ts (pure). Reads the thread's own work item (thread.json `workItem`: the Task or Bug; `source`: the story or report it came from),
// the types / parent of the items a text mentions (read-only Azure DevOps GETs, injectable), and config `prs.checkText` (off | warn | ask, default warn) / `prs.requiredText`
// (a list of lines with {workItem} and {source}). Also: a Task or Bug the thread CREATES becomes the thread's work item (the Story it started from stays as `source`).
import { homeDir, leanDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { readerOf } from './deskactions'
import { afterRefs, applyRefs } from './workitems'
import type { RefHolder } from './workitems'
import { AB, checkPrMentions, isBroadType, prHostOf, requiredLines } from './prmention'
import type { MentionCtx, PrHost, PrTextResult, RequiredCtx } from './prmention'

export type CheckMode = 'off' | 'warn' | 'ask'
export type PrsConfig = { checkText: CheckMode; requiredText: string[] }
const pick = (cfg: any, key: string): unknown => {
  const [a = '', b = ''] = key.split('.')
  return cfg?.[key] !== undefined ? cfg[key] : cfg?.[a] && typeof cfg[a] === 'object' ? cfg[a][b] : undefined
}
export function prsConfigOf(cfg: unknown): PrsConfig {
  const m = pick(cfg, 'prs.checkText')
  const r = pick(cfg, 'prs.requiredText')
  return {
    checkText: m === 'off' || m === 'ask' || m === 'warn' ? m : 'warn',
    requiredText: Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 300).slice(0, 10) : [],
  }
}
export async function prsConfig(h: Host): Promise<PrsConfig> {
  return prsConfigOf(await readJson<unknown>(h, `${leanDir(await homeDir(h))}/config.json`, null).catch(() => null))
}

export type ItemInfo = { type?: string; parent?: number }
export type ItemReader = (org: string, project: string, id: number) => Promise<ItemInfo | null>
export type StatesReader = (org: string, project: string, type: string) => Promise<string[] | null>
const enc = encodeURIComponent
// read-only GETs (the same bearer-token door as the other reads); null when they cannot be read (no login, no network)
export const azItemReader = (h: Host): ItemReader => async (org, project, id) => {
  const o = (await readerOf(h).az('GET', `https://dev.azure.com/${enc(org)}/${enc(project)}/_apis/wit/workitems/${id}?$expand=relations&api-version=7.1`).catch(() => null)) as { fields?: Record<string, unknown>; relations?: { rel?: unknown; url?: unknown }[] } | null
  if (!o || typeof o !== 'object') return null
  const type = typeof o.fields?.['System.WorkItemType'] === 'string' ? (o.fields['System.WorkItemType'] as string) : undefined
  const rel = (o.relations ?? []).find(r => r?.rel === 'System.LinkTypes.Hierarchy-Reverse' && typeof r.url === 'string')
  const parent = Number(o.fields?.['System.Parent'] ?? /\/(\d{1,9})$/.exec(String(rel?.url ?? ''))?.[1])
  return { ...(type ? { type } : {}), ...(parent > 0 ? { parent } : {}) }
}
export const azStatesReader = (h: Host): StatesReader => async (org, project, type) => {
  const o = (await readerOf(h).az('GET', `https://dev.azure.com/${enc(org)}/${enc(project)}/_apis/wit/workitemtypes/${enc(type)}/states?api-version=7.1`).catch(() => null)) as { value?: { name?: unknown }[] } | null
  const names = (o?.value ?? []).map(s => s?.name).filter((n): n is string => typeof n === 'string')
  return names.length ? names : null
}

type Ref = { id: number; org?: string; project?: string; type?: string }
type TJ = RefHolder & { source?: Ref }
export async function threadItems(h: Host, thread: string): Promise<{ own: Ref | null; source: Ref | null }> {
  const t = await readJson<TJ | null>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, null).catch(() => null)
  const ok = (r: unknown): Ref | null => (r && typeof r === 'object' && Number((r as Ref).id) > 0 ? (r as Ref) : null)
  return { own: ok(t?.workItem), source: ok(t?.source) }
}

// the checker's inputs for one thread and the texts it will look at: the own item, its parent and source, the types of the other items mentioned (a few reads, never more than 6)
export async function contextFor(h: Host, thread: string, host: PrHost, texts: string[], read: ItemReader = azItemReader(h)): Promise<{ mc: MentionCtx; rc: RequiredCtx }> {
  const { own, source } = await threadItems(h, thread)
  const org = own?.org ?? source?.org
  const project = own?.project ?? source?.project
  const parents = new Set<number>(source ? [source.id] : [])
  const types: Record<number, string> = {}
  if (own?.type) types[own.id] = own.type
  let parent: number | undefined
  if (own && org && project && host === 'ado') {
    const info = await read(org, project, own.id).catch(() => null)
    if (info?.parent) {
      parent = info.parent
      parents.add(info.parent)
    }
    if (info?.type) types[own.id] = info.type
    const ids = new Set<number>()
    for (const tx of texts) for (const m of tx.matchAll(new RegExp(`(?<![\\w&\\\\/])(?:${AB}|#)(\\d{1,9})\\b`, 'g'))) ids.add(Number(m[1]))
    for (const id of [...ids].filter(n => n !== own.id && !parents.has(n)).slice(0, 6)) {
      const i = await read(org, project, id).catch(() => null)
      if (i?.type) types[id] = i.type
    }
  }
  const src = source ?? (parent ? { id: parent } : null)
  const sourceUrl = src && org && project ? `https://dev.azure.com/${org}/${project}/_workitems/edit/${src.id}` : null
  return { mc: { host, own: own?.id ?? null, parents: [...parents], types }, rc: { host, own: own?.id ?? null, source: sourceUrl } }
}

// the whole check of one PR title + description for a thread (never throws; off or a non-checked host = no findings)
export async function gatePrText(h: Host, thread: string, host: PrHost, i: { title: string; body: string }, o: { read?: ItemReader; cfg?: PrsConfig } = {}): Promise<{ mode: CheckMode; res: PrTextResult }> {
  const none = { mode: 'off' as CheckMode, res: { findings: [], title: i.title, body: i.body, changed: false } }
  try {
    const cfg = o.cfg ?? (await prsConfig(h))
    if (cfg.checkText === 'off' || host === 'other') return { ...none, mode: cfg.checkText }
    const { mc, rc } = await contextFor(h, thread, host, [i.title, i.body], o.read)
    return { mode: cfg.checkText, res: checkPrMentions(i, mc, cfg.requiredText.length ? { tpls: cfg.requiredText, ctx: rc } : null) }
  } catch {
    return none
  }
}
// the required lines a draft should hold (for the PR writer / skeleton); [] when none is configured
export async function requiredFor(h: Host, thread: string, host: PrHost): Promise<string[]> {
  try {
    const cfg = await prsConfig(h)
    if (!cfg.requiredText.length) return []
    const { rc } = await contextFor(h, thread, host, [])
    return requiredLines(cfg.requiredText, rc)
  } catch {
    return []
  }
}

// the PR host of the thread's checkout (`git remote get-url <remote>`) and the required lines, filled: what a PR skeleton / draft needs
export async function hostAndRequired(h: Host, thread: string, dir: string, remote = 'origin'): Promise<{ host: PrHost; required: string[] }> {
  try {
    const r = dir.startsWith('/') ? await h.process.run(['git', '-C', dir, 'remote', 'get-url', remote], { timeoutMs: 10_000 }).catch(() => null) : null
    const host = prHostOf(r && r.exitCode === 0 ? r.stdout.trim() : '')
    return { host, required: host === 'other' ? [] : await requiredFor(h, thread, host) }
  } catch {
    return { host: 'other', required: [] }
  }
}

// ---- a Task or Bug the thread creates becomes the thread's work item --------------------------------------------------------------------------
export type Made = { id: number; org: string; project: string; type?: string; parent?: number }
// the first Task or Bug of `made` replaces the thread's work item; what the thread had (the Story it started from, else the parent of the new item) is kept as `source`. Never throws.
export async function adoptCreated(h: Host, thread: string, made: Made[]): Promise<void> {
  try {
    const m = made.find(x => /^(task|bug)$/i.test(x.type ?? ''))
    if (!m) return
    const home = await homeDir(h)
    const path = `${threadsDir(home)}/${thread}/thread.json`
    const t = await readJson<(TJ & Record<string, unknown>) | null>(h, path, null)
    if (!t || typeof t !== 'object' || t.workItem?.id === m.id) return
    const was = t.workItem
    const keep = t.source && !isBroadType(was?.type) && was?.id !== t.source.id ? t.source : undefined // (a Task replacing a Task: the Story it started from stays the source)
    const src: Ref | undefined = keep ?? (was?.id ? { id: was.id, ...(was.org ? { org: was.org } : {}), ...(was.project ? { project: was.project } : {}), ...(was.type ? { type: was.type } : {}) } : m.parent ? { id: m.parent, org: m.org, project: m.project } : undefined)
    applyRefs(t, { workItem: { id: m.id, org: m.org, project: m.project } })
    if (m.type) t.workItem!.type = m.type.replace(/^./, c => c.toUpperCase())
    if (src) t.source = src
    await writeJson(h, path, t)
    await afterRefs(h, home, { ...t, id: thread }, { wi: was?.id })
  } catch {
    /* the thread keeps its work item */
  }
}
