// A SHORT APPROVAL QUESTION (1.0.52). The question of a PR update used to print the whole description (about 3600 characters) and the user had to read it all to find what changes.
// This module computes, by script only (no model), a compact decision header and the part of the text worth reading, from the PR as the desk READ it when the request was made
// (`cur`, display only: never signed, never sent) and the text the request carries:
//   * the header: what changes against the PR (title, description sections added / removed / changed with a line count, work items added, draft flip, target branch, status),
//     the size against the documented limit, and the full-text file
//   * the shown text: for an UPDATE only the changed sections, with "N sections unchanged" for the rest. The SIGNED text, the hash and the text that is sent are the plan's, whole and
//     untouched (deskactions.ts renderingOf / hashOf); this module only builds what is DISPLAYED, and a changed section is never cut or left out.
// Nothing here is async or reads a file: deskactions.ts reads the PR (readCurrent) and writes the full-text file.
import { PR_DESCRIPTION_MAX } from './adotext'
import { mentionsIn } from './prmention'

export type Cur = { title: string; description: string; draft: boolean; target: string; status: string; at: number }
export type Section = { key: string; text: string }
export type DescDiff = { same: boolean; reorder: boolean; added: string[]; removed: string[]; changed: { key: string; plus: number; minus: number }[]; unchanged: number }

const FENCE = /^[ \t]*(```|~~~)/
const HEADING = /^#{1,6}[ \t]+\S/
const lines = (s: string): string[] => s.replace(/\r\n?/g, '\n').split('\n')

// markdown headings start a section (not inside a code fence); the text before the first heading is "(intro)". A description without any heading is split into paragraphs.
export function sectionsOf(text: string): Section[] {
  const ls = lines(text)
  const out: { head: string; body: string[] }[] = []
  let cur: { head: string; body: string[] } = { head: '(intro)', body: [] }
  let fence = false
  let headings = 0
  for (const l of ls) {
    if (FENCE.test(l)) fence = !fence
    if (!fence && HEADING.test(l)) {
      out.push(cur)
      cur = { head: l.trim(), body: [l] }
      headings++
    } else cur.body.push(l)
  }
  out.push(cur)
  let parts = out.map(s => ({ head: s.head, text: s.body.join('\n') })).filter(s => s.text.trim() !== '')
  if (!headings) parts = text.trim() === '' ? [] : text.split(/\n[ \t]*\n/).filter(p => p.trim() !== '').map((p, i) => ({ head: `paragraph ${i + 1}`, text: p }))
  const seen = new Map<string, number>()
  return parts.map(s => {
    const n = (seen.get(s.head) ?? 0) + 1
    seen.set(s.head, n)
    return { key: n > 1 ? `${s.head} (${n})` : s.head, text: s.text }
  })
}

// lines in b that are not in a, and lines in a not in b (multiset: a moved line is no change; sections are small)
function lineDelta(a: string, b: string): { plus: number; minus: number } {
  const count = new Map<string, number>()
  for (const l of lines(a).map(x => x.trimEnd()).filter(Boolean)) count.set(l, (count.get(l) ?? 0) + 1)
  let plus = 0
  for (const l of lines(b).map(x => x.trimEnd()).filter(Boolean)) {
    const n = count.get(l) ?? 0
    if (n > 0) count.set(l, n - 1)
    else plus++
  }
  let minus = 0
  for (const n of count.values()) minus += n
  return { plus, minus }
}

export function diffSections(oldText: string, newText: string): DescDiff {
  const a = sectionsOf(oldText)
  const b = sectionsOf(newText)
  const old = new Map(a.map(s => [s.key, s.text]))
  const added: string[] = []
  const changed: DescDiff['changed'] = []
  let unchanged = 0
  for (const s of b) {
    const o = old.get(s.key)
    if (o === undefined) added.push(s.key)
    else if (o.trimEnd() === s.text.trimEnd()) unchanged++
    else changed.push({ key: s.key, ...lineDelta(o, s.text) })
  }
  const now = new Set(b.map(s => s.key))
  const removed = a.filter(s => !now.has(s.key)).map(s => s.key)
  // `same` only when the text is the same: sections that match as a set can still be reordered or spaced differently (then the caller says so and shows the whole text)
  const norm = (t: string) => lines(t).map(l => l.trimEnd()).join('\n').trim()
  const same = norm(oldText) === norm(newText)
  const reorder = !same && !added.length && !removed.length && !changed.length
  return { same, reorder, added, removed, changed, unchanged }
}

// work item references in a text, as the Azure DevOps mention "#123" (prmention.ts): the card is for Azure DevOps, where the GitHub Azure Boards prefix is NOT a link; both spellings of one id are one item
// ("!123" is a PR and "&#123" an entity: neither)
export const workItemsOf = (text: string): string[] => [...new Set(mentionsIn(text, 'ado').map(m => `#${m.id}`))]
// the prefixed (GitHub) spellings in a text: they do not link on Azure DevOps
export const githubSpellings = (text: string): string[] => [...new Set(mentionsIn(text, 'ado').filter(m => m.form === 'ab').map(m => m.token))]

const one = (s: string, n = 60): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
const hhmm = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
const sec = (n: number): string => `${n} section${n === 1 ? '' : 's'}`

export type UpdateParams = { title?: string; description?: string; draft?: boolean; status?: string; target?: string; targetFrom?: string }

// the "changes" line of a PR update against what the desk read; null when the PR could not be read (then nothing is cut and the header says so)
export function changesOf(p: UpdateParams, cur: Cur | null): { parts: string[]; diff: DescDiff | null; newItems: string[] } {
  if (!cur) return { parts: ['the PR\'s current text could not be read: the whole text is shown'], diff: null, newItems: [] }
  const parts: string[] = []
  if (p.title !== undefined) parts.push(p.title === cur.title ? 'title unchanged' : `title: "${one(cur.title)}" -> "${one(p.title)}"`)
  let diff: DescDiff | null = null
  let newItems: string[] = []
  if (p.description !== undefined) {
    diff = diffSections(cur.description, p.description)
    if (diff.same) parts.push('description unchanged')
    else if (diff.reorder) parts.push('description: same sections, order or spacing changed (whole text shown)')
    else {
      const bits = [
        ...diff.changed.map(c => `${one(c.key, 40)} +${c.plus} -${c.minus}`),
        ...diff.added.map(k => `${one(k, 40)} added`),
        ...diff.removed.map(k => `${one(k, 40)} removed`),
      ]
      parts.push(`description: ${[diff.changed.length && `${sec(diff.changed.length)} changed`, diff.added.length && `${diff.added.length} added`, diff.removed.length && `${diff.removed.length} removed`, diff.unchanged && `${diff.unchanged} unchanged`].filter(Boolean).join(', ')} (${bits.join('; ')})`)
    }
    const had = new Set(workItemsOf(cur.description))
    newItems = workItemsOf(p.description).filter(w => !had.has(w))
    const gone = [...had].filter(w => !workItemsOf(p.description!).includes(w))
    if (newItems.length) parts.push(`work items added: ${newItems.join(', ')}`)
    if (gone.length) parts.push(`work items removed: ${gone.join(', ')}`)
    const gh = githubSpellings(p.description)
    if (gh.length) parts.push(`${gh.join(', ')}: GitHub syntax, not a work item link on Azure DevOps (write ${gh.map(g => `#${g.replace(/\D/g, '')}`).join(', ')})`)
  }
  if (p.draft !== undefined) parts.push(p.draft === cur.draft ? `draft stays ${p.draft}` : `draft: ${cur.draft} -> ${p.draft}`)
  if (p.status !== undefined) parts.push(p.status === cur.status ? `status stays ${p.status}` : `status: ${cur.status} -> ${p.status}`)
  if (p.target !== undefined) parts.push(`target: ${p.targetFrom ?? cur.target} -> ${p.target}`)
  return { parts, diff, newItems }
}

// "size: description 3622 of 4000 characters (91%), over 90%: warned"
export function sizeLine(chars: number, limit = PR_DESCRIPTION_MAX): string {
  const pct = Math.round((chars / limit) * 100)
  return `size: description ${chars} of ${limit} characters (${pct}%)${chars > limit ? ', OVER the limit' : chars > limit * 0.9 ? ', over 90%: warned' : ''}`
}

export type UpdateView = { lead: string[]; shown: string; partial: boolean }

// The header lines and the shown text of a PR update. `full`: show the whole text (config actions.approvalFullText) or the PR was not read. Only the DISPLAY: `fullText` is what is signed.
export function updateView(p: UpdateParams, cur: Cur | null, fullText: string, full: boolean): UpdateView {
  const ch = changesOf(p, cur)
  const lead = [`changes${cur ? ` (against the PR as read at ${hhmm(cur.at)} UTC)` : ''}: ${ch.parts.join(' · ')}`]
  if (p.description !== undefined) lead.push(sizeLine(p.description.length))
  if (full || !cur || !ch.diff || ch.diff.reorder) return { lead, shown: fullText, partial: false }
  // only the changed sections of the description, whole; the other fields as they are (they are short)
  const out: string[] = []
  if (p.title !== undefined) out.push(p.title === cur.title ? 'title: (unchanged)' : `title: ${p.title}`)
  if (p.description !== undefined) {
    if (ch.diff.same) out.push('description: (unchanged)')
    else {
      const cs = new Set(ch.diff.changed.map(c => c.key))
      const as = new Set(ch.diff.added)
      const keep = sectionsOf(p.description).filter(s => cs.has(s.key) || as.has(s.key))
      out.push(`description (changed parts only; ${sec(ch.diff.unchanged)} unchanged${ch.diff.removed.length ? `; removed: ${ch.diff.removed.join(', ')}` : ''}):`, ...keep.map(s => `[${as.has(s.key) ? 'added' : 'changed'}] ${s.text}`))
    }
  }
  if (p.draft !== undefined) out.push(`draft: ${p.draft}`)
  if (p.status !== undefined) out.push(`status: ${p.status}`)
  if (p.target !== undefined) out.push(`target branch: ${p.targetFrom ?? cur.target} -> ${p.target}`)
  return { lead, shown: out.join('\n'), partial: true }
}

// a long text of any other kind (a comment, a work item, a review): the size and the file; the text itself is shown whole (it is all new, there is nothing to diff against)
export const LONG_TEXT = 1200
export function sizeOnly(text: string): string[] {
  const n = lines(text).length
  return text.length > LONG_TEXT ? [`size: ${text.length} characters, ${n} lines`] : []
}

// the PR as it is now (one GET, the same read the target check does); null when it cannot be read (no login, no network, not a PR): the question then shows the whole text
export type AzRead = (url: string) => Promise<unknown | null>
export async function readCurrent(read: AzRead, p: { org?: unknown; project?: unknown; repo?: unknown; pr?: unknown }, now: number): Promise<Cur | null> {
  const enc = encodeURIComponent
  if (typeof p.org !== 'string' || typeof p.project !== 'string' || typeof p.repo !== 'string' || !(Number(p.pr) > 0)) return null
  const o = await read(`https://dev.azure.com/${enc(p.org)}/${enc(p.project)}/_apis/git/repositories/${enc(p.repo)}/pullRequests/${Number(p.pr)}?api-version=7.1`).catch(() => null)
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const r = o as Record<string, unknown>
  if (typeof r.title !== 'string') return null
  return { title: r.title, description: typeof r.description === 'string' ? r.description : '', draft: r.isDraft === true, target: typeof r.targetRefName === 'string' ? r.targetRefName.replace(/^refs\/heads\//, '') : '', status: typeof r.status === 'string' ? r.status : '', at: now }
}
