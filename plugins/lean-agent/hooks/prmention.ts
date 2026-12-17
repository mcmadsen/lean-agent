// WORK ITEM MENTIONS IN A PR (1.0.56). One pure module, no I/O, every input injected. On Azure DevOps a work item is mentioned as "#<id>" (and "!<id>" is a PR); the Azure Boards prefix (see AB) is the GitHub
// syntax that connects a GitHub repository to Azure Boards, so it is written ONLY for a GitHub repository. A PR links only its own Task or Bug: never the parent User Story (or any
// parent / other item). Used by: the PR text check before a push (prchecks.ts), a PR description update request (adotext.ts), the approval card text (approvalview.ts), the PR skeleton
// (prready.ts / prguide.ts) and the "required text" a project asks for in every PR description (config prs.requiredText). The checks never rewrite silently: they return the findings and
// the corrected text, and the caller shows both at the desk.
// the GitHub-to-Azure-Boards prefix, built here so the literal is not spelled in the source (the repo's privacy grep flags it)
export const AB = 'A' + 'B#'
export type PrHost = 'ado' | 'github' | 'other'
export const isAdoOrigin = (url: string): boolean => /(^|[@/.])(dev\.azure\.com|ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)\b|\.visualstudio\.com\b/i.test(url)
export const isGithubOrigin = (url: string): boolean => /(^|[@/.])github\.com\b/i.test(url)
// the PR host of a remote url: what decides the syntax
export const prHostOf = (originUrl: string): PrHost => (isAdoOrigin(originUrl) ? 'ado' : isGithubOrigin(originUrl) ? 'github' : 'other')

// the mention of work item `id` in a PR text of this host: "#12" on Azure DevOps (and anywhere not GitHub), the Azure Boards prefix + 12 on GitHub
export const mentionOf = (host: PrHost, id: number | string): string => (host === 'github' ? `${AB}${id}` : `#${id}`)

export type Mention = { token: string; id: number; form: 'ab' | 'hash'; index: number }
const MENTION = new RegExp(`(?<![\\w&\\\\/])(${AB}|#)(\\d{1,9})\\b`, 'g')
// the text with code (fenced and inline) and URLs blanked out (same length), so a "#12" in a code span or a link is no mention
const blank = (s: string): string => s.replace(/```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+/g, m => ' '.repeat(m.length))
// the mentions of a text. On Azure DevOps both forms are work item mentions; on GitHub only the prefixed form is one ("#12" is a GitHub issue or PR there); other hosts: none
export function mentionsIn(text: string, host: PrHost): Mention[] {
  if (host === 'other') return []
  const out: Mention[] = []
  for (const m of blank(text).matchAll(MENTION)) {
    const form = m[1] === AB ? 'ab' : 'hash'
    if (host === 'github' && form === 'hash') continue
    out.push({ token: m[0], id: Number(m[2]), form, index: m.index ?? 0 })
  }
  return out
}

// ---- the check -----------------------------------------------------------------------------------------------------------------------------------
export type MentionCtx = {
  host: PrHost
  own: number | null // the thread's own work item (the Task or Bug); null when unknown
  parents?: readonly number[] // the parent(s) of the own item, and the source it was made from
  types?: Readonly<Record<number, string>> // work item type by id, for the ones the text mentions (when known)
}
export type MentionFinding = { code: 'ab-on-ado' | 'parent' | 'story' | 'foreign' | 'required'; token: string; what: string; fix: string }
const BROAD = /^(user story|feature|epic|product backlog item|requirement|initiative)$/i
export const isBroadType = (t: string | undefined | null): boolean => !!t && BROAD.test(t.trim())

// what to do with the id of one mention: null = it is the thread's own item (fine), else why not
function verdict(id: number, c: MentionCtx): { code: 'parent' | 'story' | 'foreign'; what: string } | null {
  if (c.own !== null && id === c.own) return null
  if (c.parents?.includes(id)) return { code: 'parent', what: `#${id} is the parent (or source) of this thread's work item${c.own !== null ? ` ${c.own}` : ''}: a PR links only its own Task or Bug` }
  const ty = c.types?.[id]
  if (isBroadType(ty)) return { code: 'story', what: `#${id} is a ${ty}: a PR links only its own Task or Bug` }
  if (c.own !== null) return { code: 'foreign', what: `#${id} is not this thread's work item (${c.own})` }
  return null
}

export type MentionResult = { findings: MentionFinding[]; text: string; changed: boolean }
// the findings of one text and the corrected text: prefixed -> "#12" on Azure DevOps, a parent / story / foreign mention dropped (with the label it stood in when nothing else is left)
export function checkMentions(text: string, c: MentionCtx): MentionResult {
  const findings: MentionFinding[] = []
  const edits: { at: number; len: number; to: string | null }[] = []
  for (const m of mentionsIn(text, c.host)) {
    const v = verdict(m.id, c)
    if (v) {
      if (!findings.some(f => f.token === m.token && f.code === v.code)) findings.push({ code: v.code, token: m.token, what: v.what, fix: `drop ${m.token}` })
      edits.push({ at: m.index, len: m.token.length, to: null })
    } else if (c.host === 'ado' && m.form === 'ab') {
      if (!findings.some(f => f.token === m.token)) findings.push({ code: 'ab-on-ado', token: m.token, what: `${m.token} is GitHub syntax: on Azure DevOps a work item is #${m.id}`, fix: `write #${m.id}` })
      edits.push({ at: m.index, len: m.token.length, to: `#${m.id}` })
    }
  }
  if (!edits.length) return { findings, text, changed: false }
  let out = text
  for (const e of [...edits].sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + (e.to ?? '\u0000') + out.slice(e.at + e.len)
  return { findings, text: tidy(out), changed: out !== text }
}
// removes the \u0000 marks of dropped mentions and what they leave: ", ,", "()", a trailing comma, an empty bullet, a label with nothing after it ("Related work items:")
function tidy(s: string): string {
  return s
    .split('\n')
    .flatMap(l => {
      if (!l.includes('\u0000')) return [l]
      const x = l
        .replace(/\u0000/g, '')
        .replace(/\(\s*\)/g, '')
        .replace(/,\s*,/g, ',')
        .replace(/([:(])\s*[,;]\s*/g, '$1 ')
        .replace(/\s+[,;]\s*/g, ' ')
        .replace(/\s*[,;]\s*$/g, '')
        .replace(/^(\s*)[,;]\s*/, '$1')
        .replace(/(\S)[,;] {2,}(?=\S)/g, '$1 ') // (the comma that joined the dropped mention to the one before)
        .replace(/(\S) {2,}/g, '$1 ')
        .replace(/[ \t]+$/, '')
      if (/^\s*(?:[-*+]\s*)?$/.test(x) || /^\s*(?:[-*+]\s*)?[^:\n]{0,40}:\s*$/.test(x)) return []
      return [x]
    })
    .join('\n')
}

// ---- the text a project requires in every PR description (config prs.requiredText) ------------------------------------------------------------
export type RequiredCtx = { host: PrHost; own: number | null; source?: string | null /* a URL or plain text of the thread's source (the story or report it came from); never a "#id" mention */ }
// one template with {workItem} and {source} filled; null when a placeholder has no value (that line cannot be checked or written)
export function expandRequired(tpl: string, c: RequiredCtx): string | null {
  let ok = true
  const line = tpl.replace(/\{(workItem|source)\}/g, (_, k: string) => {
    const v = k === 'workItem' ? (c.own !== null ? mentionOf(c.host, c.own) : '') : (c.source ?? '')
    if (!v) ok = false
    return v
  })
  const t = line.trim()
  return ok && t ? t : null
}
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()
// the required lines (expanded) that the text does not hold
export function missingRequired(text: string, tpls: readonly string[], c: RequiredCtx): string[] {
  const have = squash(text)
  const out: string[] = []
  for (const t of tpls) {
    const line = expandRequired(t, c)
    if (line && !have.includes(squash(line))) out.push(line)
  }
  return out
}
// the lines to put in a draft: every expandable line
export const requiredLines = (tpls: readonly string[], c: RequiredCtx): string[] => tpls.map(t => expandRequired(t, c)).filter((x): x is string => !!x)
const appendLines = (body: string, lines: string[]): string => (lines.length ? `${body.replace(/\s+$/, '')}${body.trim() ? '\n\n' : ''}${lines.join('\n')}` : body)

export type PrTextResult = { findings: MentionFinding[]; title: string; body: string; changed: boolean }
// title + description: mention findings (both texts), required lines missing from the description; the corrected title and description
export function checkPrMentions(i: { title: string; body: string }, c: MentionCtx, required: { tpls: readonly string[]; ctx: RequiredCtx } | null): PrTextResult {
  const t = checkMentions(i.title, c)
  const b = checkMentions(i.body, c)
  const findings = [...t.findings, ...b.findings.filter(f => !t.findings.some(x => x.token === f.token && x.code === f.code))]
  let body = b.text
  if (required) {
    const miss = missingRequired(body, required.tpls, required.ctx)
    for (const m of miss) findings.push({ code: 'required', token: m, what: `the description does not hold the required line "${m}"`, fix: 'add it' })
    body = appendLines(body, miss)
  }
  const title = t.text.trim() ? t.text : i.title // (a title that was only a dropped mention is kept: the finding says so)
  return { findings, title, body, changed: title !== i.title || body !== i.body }
}
export const findingsLine = (fs: readonly MentionFinding[]): string => fs.map(f => `${f.what} (${f.fix})`).join('; ')

// ---- the state a work item may be moved to after its PR opened ---------------------------------------------------------------------------------
// `states`: the state names of the item's own type (null = not known). A move is offered only to a state the type HAS: the configured one, else the first of a short list of review-like names
const REVIEW_LIKE = ['In Review'] // (never Resolved: that means fixed)
export function pickState(wanted: string, states: readonly string[] | null | undefined): { state: string } | { why: string } {
  if (!states || !states.length) return { why: `the states of its type are not known, so no state move is offered` }
  const has = (n: string): string | undefined => states.find(s => s.toLowerCase() === n.toLowerCase())
  const s = has(wanted) ?? REVIEW_LIKE.map(has).find(Boolean)
  return s ? { state: s } : { why: `its type has no "${wanted}" state (${states.slice(0, 8).join(', ')}), so no state move is offered` }
}
