// A WORK ITEM WRITE THE SERVER REFUSED FOR A FIELD (1.0.56): "TF401320: Rule Error for field Product Area. Error code: Required, InvalidNotEmpty." (a required field of the transition, a value that is
// not in the picklist ...). The reply names the field (its reference name when the type's field list answers a read), says why, and lists the allowed values (cut), so the thread does not guess.
// READ ONLY: one GET of `_apis/wit/workitemtypes/<type>/fields?$expand=allowedValues` (the work item type's own field definitions, api-version 7.1), and for an update one GET of the item's type.
// When the lookup does not answer, the reply keeps the field name and the server's exact words and says how to allow-list a custom field (config ado.extraFields). No network write, no model.
import type { Reader } from './anchor'
import { NAMED_FIELDS, REF_SHAPE, SAFE_FIELDS, protectedWhy } from './wifields'

export const isRuleError = (msg: string): boolean => /\bTF40(?:1320|1347|1349|1350|1352|1337)\b|Rule Error for field|Error code:\s*(?:Required|InvalidNotEmpty|InvalidListValue)/i.test(msg)
const MAX_VALUES = 25
const enc = encodeURIComponent
// the field names the server's message points at: "Rule Error for field Product Area. Error code: Required, InvalidNotEmpty." (a display name) or a reference name; at most 5
export function ruleFields(msg: string): { field: string; code: string }[] {
  const out: { field: string; code: string }[] = []
  const re = /Rule Error for field\s+['"“]?([A-Za-z][^'"”]{0,80}?)['"”]?\.(?:\s+Error code:\s*([A-Za-z, ]+?)\.(?:\s|$)|\s|$)/gi
  for (const m of msg.matchAll(re)) {
    const field = m[1]!.trim()
    if (field && !out.some(o => o.field.toLowerCase() === field.toLowerCase()) && out.length < 5) out.push({ field, code: (m[2] ?? '').trim().replace(/[ ,]+$/, '') })
  }
  return out
}
const short = (s: string, n = 300): string => s.replace(/\s+/g, ' ').trim().slice(0, n)
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

// the work item type of the write: a create names it, an update reads it (one GET); a batch takes its first work item write
async function typeOf(rd: Reader, base: string, kind: string, params: Record<string, unknown>): Promise<string | null> {
  if (kind === 'ado-workitem-create') return typeof params.type === 'string' && params.type ? params.type : null
  if (kind === 'ado-workitem-update' || kind === 'ado-workitem-relation') {
    const id = Number(params.id)
    if (!Number.isInteger(id) || id < 1) return null
    const wi = obj(await rd.az('GET', `${base}/_apis/wit/workitems/${id}?fields=System.WorkItemType&api-version=7.1`))
    const t = obj(wi?.fields)?.['System.WorkItemType']
    return typeof t === 'string' && t ? t : null
  }
  if (kind === 'batch' && Array.isArray(params.items)) {
    const it = (params.items as { kind?: unknown; params?: unknown }[]).find(i => i && (i.kind === 'ado-workitem-create' || i.kind === 'ado-workitem-update'))
    const ip = obj(it?.params)
    return it && ip ? typeOf(rd, base, String(it.kind), ip) : null
  }
  return null
}

// the sentence(s) for a failed work item write, or '' when the message names no field
export async function fieldHelp(rd: Reader, kind: string, params: Record<string, unknown>, planUrl: string, message: string): Promise<string> {
  const named = ruleFields(message)
  if (!named.length) return ''
  const base = planUrl.split('/_apis/')[0] ?? ''
  const type = base ? await typeOf(rd, base, kind, params) : null
  const defs = type ? obj(await rd.az('GET', `${base}/_apis/wit/workitemtypes/${enc(type)}/fields?$expand=allowedValues&api-version=7.1`)) : null
  const list = Array.isArray(defs?.value) ? (defs!.value as unknown[]).map(obj).filter((d): d is Record<string, unknown> => !!d) : []
  const parts = named.map(({ field, code }) => {
    const def = list.find(d => String(d.referenceName ?? '').toLowerCase() === field.toLowerCase() || String(d.name ?? '').toLowerCase() === field.toLowerCase())
    const ref = typeof def?.referenceName === 'string' ? def.referenceName : REF_SHAPE.test(field) ? field : ''
    const why = /required|notempty/i.test(code || (named.length === 1 ? message : '')) ? `is required for this transition${type ? ` of a ${type}` : ''}` : /list|invalid|value/i.test(code || (named.length === 1 ? message : '')) ? 'got a value the server does not accept' : 'was refused'
    const vals = Array.isArray(def?.allowedValues) ? (def!.allowedValues as unknown[]).filter((v): v is string => typeof v === 'string') : []
    const values = vals.length ? ` Allowed values: ${vals.slice(0, MAX_VALUES).join(' | ')}${vals.length > MAX_VALUES ? ` (and ${vals.length - MAX_VALUES} more)` : ''}.` : def ? ' (the server lists no fixed values for it).' : ''
    const fixed = !!ref && (!!protectedWhy(ref) || [...NAMED_FIELDS, ...SAFE_FIELDS].some(f => f.ref.toLowerCase() === ref.toLowerCase()))
    const how = fixed ? ` ${ref} is a standard field: send it by its name from the field list, not through ado.extraFields.` : ref ? ` Allow-list ${ref} in config ado.extraFields, then send it in fields.` : ' Add its reference name to config ado.extraFields.'
    return `Field ${ref ? `${ref} ("${short(String(def?.name ?? field), 60)}")` : `"${short(field, 80)}" (reference name not read)`} ${why}.${values}${how}`
  })
  return parts.join(' ') // (the server's exact words are in the HTTP status text next to it)
}
