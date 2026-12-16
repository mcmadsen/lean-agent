// WORK ITEM FIELDS (1.0.38): what ado-workitem-create and ado-workitem-update may set, checked and rendered by script (no model, no host, no network).
//
// The table below is the ONLY list. A thread names a field by its short name (`state`, `iteration` ...) or, for the allow-list, by its Azure DevOps reference name
// (`Microsoft.VSTS.Scheduling.StoryPoints`); anything else is refused with this list. A field that is not here is never sent: not by a typo, not by a model's guess.
// Every value is checked for its type (text, number, date, path, HTML) before the request is shown and again when it is rebuilt for the send (the plan is derived from the params).
//
// HTML fields: `description`, `acceptanceCriteria` (field Microsoft.VSTS.Common.AcceptanceCriteria, its OWN field: never folded into the description), `Microsoft.VSTS.TCM.ReproSteps` and
// `Microsoft.VSTS.TCM.SystemInfo` are HTML in Azure DevOps. Plain text (blank lines between paragraphs) becomes <div>..</div><div>..</div> with <br> for single line breaks, `& < >`
// escaped; a text that already starts with an HTML tag is sent as it is (a script, an event handler or a javascript: link in it is refused).
// Path fields: `iteration` (System.IterationPath) and `area` (System.AreaPath): backslash separated, the project name first ("acme-app\\Sprint 3"); "/" is read as "\\", a leading or
// trailing "\\" is dropped, an empty part, a character Azure DevOps forbids in a node name, or the "Iteration" / "Area" node in the middle is refused (the work item field has no such part).
// control, zero-width and bidi characters: what the user reads is what is sent
export const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

export type FieldKind = 'text' | 'html' | 'path' | 'int' | 'severity' | 'number' | 'date'
export type FieldDef = { name: string; ref: string; kind: FieldKind; max: number; doc: string }

// the named fields: what the short names mean, in the order they are written to the patch (the assignee before the state, the rest by name)
export const NAMED_FIELDS: FieldDef[] = [
  { name: 'title', ref: 'System.Title', kind: 'text', max: 255, doc: 'title' },
  { name: 'description', ref: 'System.Description', kind: 'html', max: 10_000, doc: 'description (HTML in Azure DevOps: plain text is converted)' },
  { name: 'acceptanceCriteria', ref: 'Microsoft.VSTS.Common.AcceptanceCriteria', kind: 'html', max: 10_000, doc: 'Acceptance Criteria (its own field, HTML)' },
  { name: 'area', ref: 'System.AreaPath', kind: 'path', max: 255, doc: 'area path, project name first (acme-app\\Web)' },
  { name: 'iteration', ref: 'System.IterationPath', kind: 'path', max: 255, doc: 'iteration path, project name first (acme-app\\Sprint 3)' },
  { name: 'assignedTo', ref: 'System.AssignedTo', kind: 'text', max: 200, doc: 'assignee: "me" (the signed-in identity) or an identity of the organisation' },
  { name: 'state', ref: 'System.State', kind: 'text', max: 200, doc: 'state (the process\' own words: New, Active, Closed ...)' },
  { name: 'tags', ref: 'System.Tags', kind: 'text', max: 200, doc: 'tags, separated by ;' },
  { name: 'priority', ref: 'Microsoft.VSTS.Common.Priority', kind: 'int', max: 4, doc: 'priority 1 to 4' },
  { name: 'severity', ref: 'Microsoft.VSTS.Common.Severity', kind: 'severity', max: 20, doc: 'severity 1 to 4, or critical | high | medium | low (a bug)' },
]
// the allow-list of the generic `fields` map: documented, plain value fields of the standard processes (https://learn.microsoft.com/en-us/azure/devops/boards/work-items/guidance/work-item-field)
// that cannot move, delete, link or notify anything. Not here: System.Id, System.Rev, System.WorkItemType, System.TeamProject, System.History (a comment), System.Parent, anything under
// System.AuthorizedAs / System.ChangedBy / System.CreatedBy (identities), links and attachments. A custom field (Custom.ProductArea) is sent only when the USER listed its reference name in
// config ado.extraFields (1.0.56, `extraOf` below; a `Custom.*` prefix entry is the user's explicit choice): the guard never extends that list.
export const SAFE_FIELDS: FieldDef[] = [
  { name: 'Microsoft.VSTS.Scheduling.StoryPoints', ref: 'Microsoft.VSTS.Scheduling.StoryPoints', kind: 'number', max: 1000, doc: 'story points (Agile, Scrum)' },
  { name: 'Microsoft.VSTS.Scheduling.Effort', ref: 'Microsoft.VSTS.Scheduling.Effort', kind: 'number', max: 10_000, doc: 'effort (Scrum)' },
  { name: 'Microsoft.VSTS.Scheduling.Size', ref: 'Microsoft.VSTS.Scheduling.Size', kind: 'number', max: 10_000, doc: 'size (CMMI)' },
  { name: 'Microsoft.VSTS.Scheduling.OriginalEstimate', ref: 'Microsoft.VSTS.Scheduling.OriginalEstimate', kind: 'number', max: 10_000, doc: 'original estimate, hours' },
  { name: 'Microsoft.VSTS.Scheduling.RemainingWork', ref: 'Microsoft.VSTS.Scheduling.RemainingWork', kind: 'number', max: 10_000, doc: 'remaining work, hours' },
  { name: 'Microsoft.VSTS.Scheduling.CompletedWork', ref: 'Microsoft.VSTS.Scheduling.CompletedWork', kind: 'number', max: 10_000, doc: 'completed work, hours' },
  { name: 'Microsoft.VSTS.Scheduling.StartDate', ref: 'Microsoft.VSTS.Scheduling.StartDate', kind: 'date', max: 40, doc: 'start date (YYYY-MM-DD)' },
  { name: 'Microsoft.VSTS.Scheduling.FinishDate', ref: 'Microsoft.VSTS.Scheduling.FinishDate', kind: 'date', max: 40, doc: 'finish date (YYYY-MM-DD)' },
  { name: 'Microsoft.VSTS.Scheduling.TargetDate', ref: 'Microsoft.VSTS.Scheduling.TargetDate', kind: 'date', max: 40, doc: 'target date (YYYY-MM-DD)' },
  { name: 'Microsoft.VSTS.Scheduling.DueDate', ref: 'Microsoft.VSTS.Scheduling.DueDate', kind: 'date', max: 40, doc: 'due date (YYYY-MM-DD)' },
  { name: 'Microsoft.VSTS.Common.BusinessValue', ref: 'Microsoft.VSTS.Common.BusinessValue', kind: 'number', max: 100_000, doc: 'business value' },
  { name: 'Microsoft.VSTS.Common.TimeCriticality', ref: 'Microsoft.VSTS.Common.TimeCriticality', kind: 'number', max: 100_000, doc: 'time criticality' },
  { name: 'Microsoft.VSTS.Common.Risk', ref: 'Microsoft.VSTS.Common.Risk', kind: 'text', max: 100, doc: 'risk (1 - High, 2 - Medium, 3 - Low)' },
  { name: 'Microsoft.VSTS.Common.ValueArea', ref: 'Microsoft.VSTS.Common.ValueArea', kind: 'text', max: 100, doc: 'value area (Business | Architectural)' },
  { name: 'Microsoft.VSTS.Common.Activity', ref: 'Microsoft.VSTS.Common.Activity', kind: 'text', max: 100, doc: 'activity of a task (Development, Testing ...)' },
  { name: 'Microsoft.VSTS.TCM.ReproSteps', ref: 'Microsoft.VSTS.TCM.ReproSteps', kind: 'html', max: 10_000, doc: 'repro steps of a bug (HTML)' },
  { name: 'Microsoft.VSTS.TCM.SystemInfo', ref: 'Microsoft.VSTS.TCM.SystemInfo', kind: 'html', max: 10_000, doc: 'system info of a bug (HTML)' },
]
const BY_NAME = new Map<string, FieldDef>(NAMED_FIELDS.map(f => [f.name.toLowerCase(), f]))
const BY_REF = new Map<string, FieldDef>([...NAMED_FIELDS, ...SAFE_FIELDS].map(f => [f.ref.toLowerCase(), f]))
export const fieldList = (): string => `${NAMED_FIELDS.map(f => f.name).join(', ')}; and by reference name: ${SAFE_FIELDS.map(f => f.ref).join(', ')}`

const SEVERITY: Record<string, string> = { '1': '1 - Critical', '2': '2 - High', '3': '3 - Medium', '4': '4 - Low', critical: '1 - Critical', high: '2 - High', medium: '3 - Medium', low: '4 - Low' }
const NODE_BAD = /[\\/$?*:"&<>#%|+\u0000-\u001f]/
const UNSAFE_HTML = /<\s*(script|iframe|object|embed|style|link|meta|base|form)\b|\bon[a-z]{3,20}\s*=|javascript\s*:|data-vss-mention|&#x?[0-9a-f]+;?|&colon;|&tab;|&newline;/i // (a mention in HTML is data-vss-mention: it notifies a person without a visible @name; entities hide a scheme)

// plain text -> the HTML Azure DevOps stores: paragraphs on blank lines, <br> on single line breaks, & < > escaped; a text that starts with a tag is HTML already
export const htmlOf = (text: string): { html: string; converted: boolean } | { error: string } => {
  const t = text.replace(/\r\n?/g, '\n').trim()
  if (/^<\s*[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?\/?>/.test(t)) return UNSAFE_HTML.test(t) ? { error: 'the HTML contains a script, an event handler, or a javascript: link: write plain text, or plain HTML tags (div, p, br, ul, li, b, i)' } : { html: t, converted: false }
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const paras = t.split(/\n[ \t]*\n+/).map(p => p.trim()).filter(Boolean)
  return { html: paras.map(p => `<div>${p.split('\n').map(l => esc(l.trim())).join('<br>')}</div>`).join(''), converted: true }
}

// an iteration or area path: backslash separated, the project name first (the project's own spelling), no part Azure DevOps forbids
export const pathOf = (value: string, project: string, what: 'iteration' | 'area'): { path: string } | { error: string } => {
  const raw = value.trim().replace(/\//g, '\\').replace(/^\\+/, '').replace(/\\+$/, '')
  const parts = raw.split('\\').map(p => p.trim())
  const eg = `${project}\\${what === 'iteration' ? 'Sprint 3' : 'Web'}`
  if (!raw || parts.some(p => !p)) return { error: `${what} is a path of parts separated by one backslash, like ${JSON.stringify(eg)} (no empty part)` }
  if (parts[0]!.toLowerCase() !== project.toLowerCase()) return { error: `${what} "${raw.slice(0, 80)}" must start with the project name "${project}", like ${JSON.stringify(eg)}` }
  const bad = parts.find(p => NODE_BAD.test(p) || /^\.+$/.test(p) || p.length > 255)
  if (bad !== undefined) return { error: `${what} part ${JSON.stringify(bad.slice(0, 40))} has a character Azure DevOps does not allow in a node name (\\ / $ ? * : " & < > # % | +) or is only dots` }
  if (parts.slice(1).some(p => p.toLowerCase() === (what === 'iteration' ? 'iteration' : 'area'))) return { error: `${what} must not contain the "${what === 'iteration' ? 'Iteration' : 'Area'}" node: the work item field is ${JSON.stringify(eg)}, not ${JSON.stringify(`${project}\\${what === 'iteration' ? 'Iteration' : 'Area'}\\...`)}` }
  const path = [project, ...parts.slice(1)].join('\\')
  return path.length <= 255 ? { path } : { error: `${what} is longer than 255 characters` }
}

// `value`: what is sent; `plain`: what the params keep (the text as written, a path normalised); `show`: what the card shows (the value sent)
export type Value = { ref: string; value: string | number | boolean; plain: string | number | boolean; show: string; html?: boolean; custom?: boolean }
// the checked fields of one write. `params`: name (short, or the reference name of the allow-list) -> the plain value, in patch order; `ops`: the JSON-patch; `lines`: one line per field for the card
export type Checked = { params: Record<string, string | number | boolean>; ops: { op: 'add'; path: string; value: string | number | boolean }[]; lines: string[] } | { error: string }
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim()

// one value against its definition; strings are trimmed, numbers may come as text
function one(def: FieldDef, v: unknown, project: string): Value | string {
  const label = def.name
  if (def.kind === 'int' || def.kind === 'number') {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v.trim()) : NaN
    if (!Number.isFinite(n) || (def.kind === 'int' && (!Number.isInteger(n) || n < 1 || n > def.max)) || (def.kind === 'number' && (n < 0 || n > def.max))) return `${label} must be ${def.kind === 'int' ? `a whole number from 1 to ${def.max}` : `a number from 0 to ${def.max}`}`
    return { ref: def.ref, value: n, plain: n, show: String(n) }
  }
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : def.kind === 'severity' && typeof v === 'number' ? String(v) : ''
  if (!s || s.length > def.max || CONTROL.test(s.replace(/[\n\t]/g, ''))) return `${label} must be non-empty text of at most ${def.max} characters (no control characters)`
  if (def.kind === 'severity') {
    const sev = SEVERITY[s.toLowerCase()] ?? Object.values(SEVERITY).find(x => x.toLowerCase() === s.toLowerCase())
    return sev ? { ref: def.ref, value: sev, plain: sev, show: sev } : `${label} must be 1 to 4 or critical | high | medium | low`
  }
  if (def.kind === 'date') return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?Z?)?$/.test(s) && !Number.isNaN(Date.parse(s)) ? { ref: def.ref, value: s, plain: s, show: s } : `${label} must be a date like 2026-12-31`
  if (def.kind === 'path') {
    const p = pathOf(s, project, def.name === 'iteration' ? 'iteration' : 'area')
    return 'error' in p ? p.error : { ref: def.ref, value: p.path, plain: p.path, show: p.path }
  }
  if (def.kind === 'html') {
    const h = htmlOf(s)
    return 'error' in h ? `${label}: ${h.error}` : { ref: def.ref, value: h.html, plain: s, show: h.html, html: h.converted }
  }
  if (def.name === 'tags' && /[\n,]/.test(s)) return 'tags are separated by ";" (no comma, no line break)'
  if (def.kind === 'text' && def.name !== 'description' && /\n/.test(s)) return `${label} is one line`
  return { ref: def.ref, value: s, plain: s, show: s }
}

// ---- custom fields (1.0.56): config ado.extraFields, reference names only ----
// A reference name is `Namespace.Field` (letters, digits, underscores, dots; each part starts with a letter): no path, no "/", no JSON-patch tricks. The user's list (exact names, or a
// `Namespace.*` prefix as an explicit choice) is the only way in; the guard never adds to it. Whatever the list says, a system field, a read-only one, an identity, a link or a URL is refused.
export const REF_SHAPE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/
const PREFIX_SHAPE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*\.\*$/
const READONLY_VSTS = /^microsoft\.vsts\.(common\.(statechangedate|activatedby|activateddate|resolvedby|resolveddate|closedby|closeddate|stackrank)|build\.(integrationbuild|foundin)|tcm\.(automatedtestid|automatedtestname|automatedtesttype|automatedteststorage|testsuiteaudit))$/
export const CUSTOM_MAX = 1000
// why a reference name is never sent (null: it may be)
export const protectedWhy = (ref: string): string | null => {
  const r = ref.toLowerCase()
  if (r.startsWith('system.')) return 'a System.* field is set by Azure DevOps (id, revision, type, project, history, identities, dates, links): it is never sent through this path'
  if (READONLY_VSTS.test(r)) return 'a field Azure DevOps sets itself (state change, activated / resolved / closed by or date, stack rank, automation data): it is never sent through this path'
  if (/(^|\.)[a-z0-9_]*(url|uri|link|relation|attachment|hyperlink)[a-z0-9_]*$/.test(r)) return 'a link, URL or relation field would change the remote target: it is never sent through this path'
  return null
}
// the usable entries of config ado.extraFields: exact reference names and `Namespace.*` prefixes of the right shape, de-duplicated; anything else is ignored
export const extraOf = (raw: unknown): string[] => {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\s]+/) : []
  const out: string[] = []
  for (const e of list) if (typeof e === 'string') { const t = e.trim(); if ((REF_SHAPE.test(t) || PREFIX_SHAPE.test(t)) && t.length <= 120 && !out.some(o => o.toLowerCase() === t.toLowerCase())) out.push(t) }
  return out
}
const listedIn = (ref: string, extra: string[]): boolean => extra.some(e => (e.endsWith('.*') ? ref.toLowerCase().startsWith(e.slice(0, -1).toLowerCase()) : e.toLowerCase() === ref.toLowerCase()))
const CONFIG_HINT = (ref: string): string => `set config ado.extraFields to a list that includes ${JSON.stringify(ref)} (you set it: lean-agent never adds to it)`

// a custom field's value: text (picklist values are passed as given, trimmed), a number or true / false
function customValue(ref: string, v: unknown): Value | string {
  if (typeof v === 'boolean') return { ref, value: v, plain: v, show: String(v), custom: true }
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) <= 1e15 ? { ref, value: v, plain: v, show: String(v), custom: true } : `${ref} must be a finite number`
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : ''
  if (!s || s.length > CUSTOM_MAX || CONTROL.test(s.replace(/[\n\t]/g, ''))) return `${ref} must be non-empty text of at most ${CUSTOM_MAX} characters (no control characters), a number or true / false`
  return { ref, value: s, plain: s, show: s, custom: true }
}

// `named`: the values given by short name (params of a create, or the short keys of an update's fields); `extra`: the generic map. Unknown names are refused with the list.
export function checkFields(named: Record<string, unknown>, project: string, extra: string[] = []): Checked {
  const picked: { def: FieldDef; key: string; v: Value }[] = []
  for (const [k, raw] of Object.entries(named)) {
    if (raw === undefined) continue
    const def = BY_NAME.get(k.toLowerCase()) ?? BY_REF.get(k.toLowerCase())
    if (!def) {
      const name = k.trim()
      if (!/[./\\]/.test(name)) return { error: `field "${k.slice(0, 60)}" is not allowed. Allowed: ${fieldList()}` }
      if (!REF_SHAPE.test(name) || name.length > 120) return { error: `field "${k.slice(0, 60)}" is not a reference name: write Namespace.Field (letters, digits, underscores and dots, like Custom.ProductArea), nothing else. Allowed: ${fieldList()}` }
      const why = protectedWhy(name)
      if (why) return { error: listedIn(name, extra) ? `field ${name} is refused even if listed: ${why}` : `field "${name.slice(0, 60)}" is not allowed. Allowed: ${fieldList()}` }
      if (!listedIn(name, extra)) return { error: `field ${name} is not allowed: it is not in the field list and not in config ado.extraFields; ${CONFIG_HINT(name)}. Allowed without it: ${fieldList()}` }
      if (picked.some(p => p.key.toLowerCase() === name.toLowerCase())) return { error: `field ${name} is given twice` }
      const cv = customValue(name, raw)
      if (typeof cv === 'string') return { error: cv }
      picked.push({ def: { name, ref: name, kind: 'text', max: CUSTOM_MAX, doc: 'custom field (config ado.extraFields)' }, key: name, v: cv })
      continue
    }
    const key = BY_NAME.has(def.name.toLowerCase()) ? def.name : def.ref
    if (picked.some(p => p.key === key)) return { error: `field ${key} is given twice` }
    const v = one(def, raw, project)
    if (typeof v === 'string') return { error: v }
    picked.push({ def, key, v })
  }
  const order = [...NAMED_FIELDS, ...SAFE_FIELDS]
  const rank = (d: FieldDef): number => (order.includes(d) ? order.indexOf(d) : order.length) // (a custom field after the table's, in the order given)
  picked.sort((a, b) => rank(a.def) - rank(b.def))
  return {
    params: Object.fromEntries(picked.map(p => [p.key, p.v.plain])),
    ops: picked.map(p => ({ op: 'add' as const, path: `/fields/${p.def.ref}`, value: p.v.value })),
    lines: picked.map(p => `${p.key}${p.v.html ? ' (HTML)' : p.v.custom ? ' (custom field)' : ''}: ${p.v.show}`),
  }
}

// "#4210 -> state Active, assignedTo me, iteration acme\Sprint 3": the one line of an item in a batch (long values cut at `cut`; the card shows all of it)
export const lineOf = (lines: string[], cut = 0): string => lines.map(l => (cut && l.length > cut ? `${flat(l).slice(0, cut - 1)}…` : flat(l)).replace(/^([A-Za-z0-9_.]+)( \((?:HTML|custom field)\))?: /, '$1$2 ')).join(', ')
