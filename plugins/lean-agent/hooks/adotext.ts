// AZURE DEVOPS TEXT RULES (1.0.35). Azure DevOps renders or ACTS ON special tokens in the markdown the mod posts (PR descriptions, PR comments and replies, work item comments) and
// in commit messages, so a thread's plain text can link or notify the wrong thing (field: a follow-up PR description said "#4271" for an earlier PR; Azure DevOps linked an unrelated,
// closed WORK ITEM 4271). One module finds the tokens by script (no model), says what Azure DevOps does with each and what the mod did (converted / warned). It is used by the PR guide
// check (prguide / prchecks: title and description before a push), by the typed action requests at REQUEST time (deskactions.ts: the findings show on the pane card, in action-list and in
// the question BEFORE the user approves), and by the commit-message lint after a `git commit -m` (register.tsx: a hint line, never a refusal). GitHub origins are never checked here.
//
// Config `ado.textRules`: warn (default: findings only, the text goes out as written, EXCEPT a bare commit hash in a PR comment or description, see below) | convert (also the conversions) | off.
// Auto-conversions are only: a "#<id>" whose number is a KNOWN PR of the task -> "!<id>", (convert) a mention the user did not write -> inside backticks, and (1.0.48) a bare commit hash
// that git resolves in the thread's repo -> "[hash](<repo web url>/commit/<full sha>)" (convert: every markdown kind; warn: PR comments and PR descriptions too, because Azure DevOps shows a
// bare hash as plain text and the user wants them clickable; a work item comment only in convert). Everything else warns.
//
// WHAT MICROSOFT DOCUMENTS (checked 2026-11-25 through search excerpts of learn.microsoft.com, the pages themselves were blocked by the network proxy; where it says "not documented" the rule only warns):
//   * "#<id>" = work item, "!<id>" = pull request: "Reference work items by using #workitemID and other PRs by using !pullrequestID"
//       https://learn.microsoft.com/en-us/azure/devops/repos/git/review-pull-requests  and  https://learn.microsoft.com/en-us/azure/devops/project/wiki/markdown-guidance
//     a literal "#" (a colour code) is written "\#" to avoid the work item suggestion (markdown-guidance). "AB#<id>" is the GitHub-connection syntax: left alone.
//   * @mentions: typed "@" opens the people picker; a mention copied or typed as plain text "doesn't register as a true mention and doesn't send an email notification"
//       https://learn.microsoft.com/en-us/azure/devops/organizations/notifications/at-mentions  (the documented stored form is @<userID>): a mention is a notification, so it only warns.
//   * emoji: ":smile:" converts to an emoji graphic in PR comments and descriptions; escape it with a backslash (markdown-guidance).
//   * line breaks: "add two spaces at the end of the line before you press Enter" (markdown-guidance); a single newline joins the lines of a paragraph.
//   * HTML: "the HTML break tag works only in wikis" (markdown-guidance); other tags in PR / work item text are not documented: warn.
//   * commit hashes: Azure DevOps does NOT document auto-linking of bare 7 to 40 hex strings in PR descriptions, PR comments or work item comments (the PR and markdown pages above are silent;
//     the only documented commit linking is "#<workitem>" in a commit message) and the field (1.0.47) shows it stays plain text. So the mod writes the link itself, a markdown link to
//     <https://dev.azure.com/{org}/{project}/_git/{repo}>/commit/<full sha> (the origin remote, normalised); a hash git cannot resolve stays text with a warning. Never in code, links or URLs.
//   * length: a PR description is "up to 4000 characters" (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/update). No maximum is documented for PR comments or
//     work item comments: no length check for them. The "/" attachment shortcut is not documented: not checked.
import { isAdoOrigin } from './prmention'
import { gatePrText, prsConfig } from './prtextgate'
import { homeDir, leanDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { recentPrompts } from './humanprompts'
import { threadRepoDir } from './prready'

export type AdoKind = 'pr-title' | 'pr-description' | 'pr-comment' | 'workitem-comment' | 'workitem-html' | 'commit'
export type AdoMode = 'warn' | 'convert' | 'off'
export type AdoFinding = { token: string; what: string; did: 'converted' | 'warned' }
export type AdoResult = { text: string; findings: AdoFinding[] }
// commits: the repo web URL and each bare hash of the text resolved to its full sha ('' = git does not know it); made by commitContext (async), checkAdoText stays pure
export type CommitCtx = { web: string; full: Record<string, string> }
export type AdoOpts = { kind: AdoKind; mode?: AdoMode; knownPrs?: readonly number[]; userText?: string; commits?: CommitCtx | null }

export const PR_DESCRIPTION_MAX = 4000 // https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/update ("Description (up to 4000 characters)")
export const isAdoUrl = (url: string): boolean => isAdoOrigin(url) // (prmention.ts: the one host detection)

const FILL = '\u0001'
const blank = (s: string, re: RegExp): string => s.replace(re, m => FILL.repeat(m.length))
// the text with code blocks, inline code and (optionally) URLs blanked out: same length, so an index in it is an index in the original
function masked(text: string, urls: boolean): string {
  let m = blank(text, /^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[^\n]*|(?![\s\S]))/gm)
  m = blank(m, /(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)/g)
  if (urls) m = blank(m, /\b(?:https?|ftp):\/\/[^\s)<>\]]+/gi)
  return m
}
const uniq = <T>(a: T[]): T[] => [...new Set(a)]
const one = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// a bare commit hash: 7 to 40 hex characters with a digit and a letter, not part of a word, path, #id or @name
const HASH = /(?<![\w/.#@-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![\w-])/g
// the text a hash is looked for in: no code, no URLs, no markdown link (so a converted hash is never converted again)
const hashText = (text: string): string => blank(masked(text, true), /\[[^\]\n]*\]\([^)\n]*\)/g)
export const bareHashes = (text: string): string[] => uniq([...hashText(text).matchAll(HASH)].map(m => m[0]))

// the web URL of an Azure DevOps repository from its origin remote (https with or without credentials, the two ssh hosts, the {org} visualstudio host), no credentials, names
// with spaces as %20; null when it is no Azure DevOps remote
export function adoWebUrl(origin: string): string | null {
  const u = origin.trim()
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s)
    } catch {
      return s
    }
  }
  const enc = (s: string) => encodeURIComponent(dec(s)).replace(/[()]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  let org = ''
  let path: string[] = []
  let m = /^https?:\/\/(?:[^@/]*@)?dev\.azure\.com\/([^/]+)\/(.+)$/i.exec(u)
  if (m) {
    org = m[1]!
    path = m[2]!.split('/')
  } else if ((m = /^https?:\/\/(?:[^@/]*@)?([^./@]+)\.visualstudio\.com\/(.+)$/i.exec(u))) {
    org = m[1]!
    path = m[2]!.split('/')
    if (/^DefaultCollection$/i.test(path[0] ?? '')) path.shift()
  } else if ((m = /^(?:ssh:\/\/)?(?:[^@/]+@)?(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)[:/]v3\/([^/]+)\/(.+)$/i.exec(u))) {
    org = m[1]!
    const p = m[2]!.split('/')
    path = p.length >= 2 ? [p[0]!, '_git', p[1]!] : []
  } else return null
  const i = path.indexOf('_git')
  const repo = (path[i + 1] ?? '').replace(/\.git$/i, '')
  const project = i === 0 ? repo : (path[i - 1] ?? '')
  if (i < 0 || !org || !repo || !project) return null
  return `https://dev.azure.com/${enc(org)}/${enc(project)}/_git/${enc(repo)}`
}

export function checkAdoText(text: string, o: AdoOpts): AdoResult {
  const mode = o.mode ?? 'warn'
  if (mode === 'off' || !text) return { text, findings: [] }
  const findings: AdoFinding[] = []
  const edits: { at: number; end: number; to: string }[] = []
  const add = (token: string, what: string, did: AdoFinding['did'] = 'warned') => {
    if (!findings.some(f => f.token === token)) findings.push({ token, what, did })
  }
  const known = new Set(o.knownPrs ?? [])
  const m1 = masked(text, true)
  const markdown = o.kind !== 'commit' && o.kind !== 'pr-title' && o.kind !== 'workitem-html' // (a work item's description and acceptance criteria are HTML fields: only the #id and @mention rules apply, wifields.ts converts the text)

  // 1. "#<digits>": a WORK ITEM on Azure DevOps ("!<digits>" is a pull request; "AB#<digits>" and "&#123;" are left alone)
  for (const m of m1.matchAll(/(?<![\w&#\\])#(\d{1,9})(?!\w)/g)) {
    const n = Number(m[1])
    if (known.has(n)) {
      if (mode === 'convert') {
        edits.push({ at: m.index!, end: m.index! + m[0].length, to: `!${m[1]}` })
        add(`#${m[1]}`, `#${m[1]} -> !${m[1]} (PR): on Azure DevOps #${m[1]} links work item ${m[1]}, a pull request is !${m[1]}, and ${m[1]} is a known PR of this task`, 'converted')
      } else add(`#${m[1]}`, `#${m[1]} is a known PR of this task but Azure DevOps reads it as WORK ITEM ${m[1]}: write !${m[1]} (ado.textRules convert does it for you)`)
    } else add(`#${m[1]}`, o.kind === 'commit' ? `#${m[1]} is a work item on Azure DevOps (a commit message with it may link that work item on merge): keep it only if you mean the work item; a pull request is !${m[1]}` : `#${m[1]} is a work item on Azure DevOps: write !${m[1]} for a pull request, or keep # only if you mean the work item (a colour like #123456: write \\#123456)`)
  }

  // 2. "@name" / "@<GUID>": a MENTION that notifies a person (never in code, an e-mail address or a URL); only the user's own words may mention
  const mentions: string[] = []
  const backticks = mode === 'convert' && o.kind !== 'workitem-html' // (an HTML field shows no backticks: a mention there only warns)
  if (o.kind !== 'commit') {
    for (const m of m1.matchAll(/(?<![\w.@+/-])@(<[0-9a-fA-F-]{36}>|[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}|[A-Za-z][\w.-]{0,38}\w)/g)) {
      const tok = `@${m[1]}`
      if ((o.userText ?? '').toLowerCase().includes(tok.toLowerCase())) continue // the user wrote it
      mentions.push(tok)
      if (backticks) edits.push({ at: m.index!, end: m.index! + m[0].length, to: `\`${tok}\`` })
    }
    const who = uniq(mentions)
    if (who.length) add(who.join(' '), `this mentions ${who.length} ${who.length === 1 ? 'person' : 'people'} who may get a notification (${who.map(w => one(w)).join(', ')}) and the user did not write ${who.length === 1 ? 'it' : 'them'}: remove ${who.length === 1 ? 'it' : 'them'}${backticks || mode !== 'convert' ? (backticks ? '' : mode === 'convert' ? '' : ' (ado.textRules convert puts them in backticks)') : ''}`, backticks ? 'converted' : 'warned')
  }

  // 3. a bare commit hash: Azure DevOps shows it as plain text. Resolved by git (o.commits) -> written as a markdown link to the commit: always in convert mode, in warn mode for PR comments and
  // descriptions (the user wants them clickable), never for a work item comment in warn mode (that one only says the link text to write). Not resolved -> text and a warning.
  if (markdown) {
    const c = o.commits
    const link = c && (mode === 'convert' || o.kind === 'pr-comment' || o.kind === 'pr-description')
    for (const m of hashText(text).matchAll(HASH)) {
      const tok = one(m[0], 12)
      const full = c?.full[m[0]]
      if (c && full) {
        const md = `[${m[0]}](${c.web}/commit/${full})`
        if (link) {
          edits.push({ at: m.index!, end: m.index! + m[0].length, to: md })
          add(tok, `${m[0]} is a bare commit hash and Azure DevOps shows it as plain text: written as the link ${md}`, 'converted')
        } else add(tok, `${m[0]} is a bare commit hash and Azure DevOps shows it as plain text: write ${md} (ado.textRules convert does it for you)`)
      } else if (c && full === undefined) add(tok, `${m[0]}: too many hashes in one text, this one was not looked up: left as plain text`)
      else if (c) add(tok, `${m[0]} is not a commit of this repository (git could not resolve it): left as plain text`)
      else add(tok, `a bare commit hash: Azure DevOps shows it as plain text (not a link); write [hash](<repo web url>/commit/<full sha>), or put it in backticks for plain text`)
    }
  }

  if (markdown) {
    // 4. ":emoji:" shortcodes become a graphic
    for (const m of m1.matchAll(/(?<![\w:\\]):([a-z][a-z0-9_+-]{1,29}):(?![\w:])/g)) add(m[0], `${m[0]} may become an emoji graphic (documented for PR text); write \\${m[0]} to keep the text`)
    // 5. HTML tags
    const noMention = blank(m1, /@<[0-9a-fA-F-]{36}>/g)
    for (const m of noMention.matchAll(/<[A-Za-z][A-Za-z0-9-]*(?:\s[^<>\n]*)?\/?>/g)) add(one(m[0]), `an HTML tag: only <br> in a wiki is documented to work; here it may be stripped or shown as text`)
    // 6. a line starting with "#" is a heading (a description's own headings are the template: only comments are checked)
    if (o.kind !== 'pr-description') for (const m of m1.matchAll(/^[ \t]{0,3}#{1,6}[ \t]+\S[^\n]*/gm)) add(one(m[0].trim(), 24), `a line starting with "#" renders as a heading in a comment (a work item is "#<id>" with no space)`)
    // 7. a single newline joins the lines of a paragraph
    const lines = m1.split('\n')
    let joins = 0
    const plain = (l: string) => l.trim() !== '' && !l.includes(FILL) && !/^\s*([-*+]|\d+[.)])\s/.test(l) && !/^\s*(#{1,6}\s|>|\||<)/.test(l)
    for (let i = 0; i + 1 < lines.length; i++) if (plain(lines[i]!) && plain(lines[i + 1]!) && !/( {2}|\\)$/.test(lines[i]!)) joins++
    if (joins) add(`${joins} line break${joins > 1 ? 's' : ''}`, `a single newline inside a paragraph joins the lines (${joins}x): leave a blank line between them, or end the line with two spaces (documented)`)
    // 8. a link with a scheme that is not http(s) / mailto
    const noCode = masked(text, false)
    for (const m of noCode.matchAll(/\]\(\s*<?([a-zA-Z][a-zA-Z0-9+.-]*):[^)\n]*\)/g)) if (!/^(https?|mailto)$/i.test(m[1]!)) add(one(`](${m[1]}:…)`), `a link with the scheme "${m[1]}:" is not an http(s) link: it may not render as a link or may be refused`)
  }

  // 9. length: a PR description is up to 4000 characters (documented); no maximum is documented for comments
  if (o.kind === 'pr-description') {
    const n = text.length
    if (n > PR_DESCRIPTION_MAX) add(`${n} characters`, `the description is ${n} characters: Azure DevOps documents up to ${PR_DESCRIPTION_MAX}, so it is refused or cut`)
    else if (n > PR_DESCRIPTION_MAX * 0.9) add(`${n} characters`, `the description is ${n} characters, over 90% of the documented ${PR_DESCRIPTION_MAX}`)
  }

  let out = text
  for (const e of edits.sort((a, b) => b.at - a.at)) out = `${out.slice(0, e.at)}${e.to}${out.slice(e.end)}`
  return { text: out, findings }
}

export const findingLines = (fs: AdoFinding[]): string[] => fs.map(f => `${f.token}: ${f.what} [${f.did}]`)
export const findingsText = (fs: AdoFinding[]): string => (fs.length ? `Azure DevOps text check: ${findingLines(fs).join('; ')}` : '')

// ---- config and context -------------------------------------------------------------------------------------------------------------------------
export async function adoMode(h: Host): Promise<AdoMode> {
  const cfg = await readJson<{ ado?: { textRules?: unknown }; 'ado.textRules'?: unknown } | null>(h, `${leanDir(await homeDir(h))}/config.json`, null).catch(() => null)
  const v = cfg?.ado?.textRules ?? cfg?.['ado.textRules']
  return v === 'convert' || v === 'off' || v === 'warn' ? v : 'warn'
}
// the PRs the mod KNOWS for this task: the thread's own (thread.json pr), every PR of workitems.json, the PR numbers in its stored work item map
export async function knownPrsOf(h: Host, thread: string): Promise<number[]> {
  const home = await homeDir(h)
  const out = new Set<number>()
  const n = (v: unknown) => {
    const x = Number(v)
    if (Number.isInteger(x) && x > 0) out.add(x)
  }
  const t = thread ? await readJson<{ pr?: { number?: unknown; id?: unknown } } | null>(h, `${threadsDir(home)}/${thread}/thread.json`, null).catch(() => null) : null
  n(t?.pr?.number)
  n(t?.pr?.id)
  const m = await readJson<{ pr?: Record<string, unknown> } | null>(h, `${leanDir(home)}/workitems.json`, null).catch(() => null)
  for (const k of Object.keys(m?.pr ?? {})) n(k)
  const push = await h.store.get(`push.pr.${thread}`).catch(() => null)
  n((push as { number?: unknown } | null)?.number)
  return [...out]
}
// the user's own recent words: a mention in them is deliberate
export async function userWords(h: Host): Promise<string> {
  return (await recentPrompts(h).catch(() => [])).map(p => p.text).join('\n')
}
export async function adoContext(h: Host, thread: string): Promise<{ mode: AdoMode; knownPrs: number[]; userText: string }> {
  const mode = await adoMode(h)
  return mode === 'off' ? { mode, knownPrs: [], userText: '' } : { mode, knownPrs: await knownPrsOf(h, thread), userText: await userWords(h) }
}

// the repo web URL (origin remote) and the full sha of each bare hash of the text (git rev-parse --verify <hash>^{commit} in dir); null when there is no hash, no folder or no Azure DevOps origin.
// A hash git does not know (or more than 50 hashes) maps to '' = left as text. Never throws.
export async function commitContext(h: Host, dir: string, text: string, remote = 'origin'): Promise<CommitCtx | null> {
  try {
    const cands = bareHashes(text)
    if (!cands.length || !dir.startsWith('/')) return null
    const r = await h.process.run(['git', '-C', dir, 'remote', 'get-url', remote], { timeoutMs: 10_000 }).catch(() => null)
    const web = r && r.exitCode === 0 ? adoWebUrl(r.stdout) : null
    if (!web) return null
    const full: Record<string, string> = {}
    for (const c of cands.slice(0, 50)) {
      const g = await h.process.run(['git', '-C', dir, 'rev-parse', '--verify', '--quiet', `${c}^{commit}`], { timeoutMs: 10_000 }).catch(() => null)
      const sha = g && g.exitCode === 0 ? g.stdout.trim().toLowerCase() : ''
      full[c] = /^[0-9a-f]{40}$/.test(sha) && sha.startsWith(c) ? sha : '' // (a branch or tag named like the hash resolves to another commit: not linked)
    }
    return { web, full }
  } catch {
    return null
  }
}

// ---- the text of one typed action request (deskactions.ts addActionRequest, before the request is signed) -------------------------------------------
// `in: 'fields'`: the field sits in the request's `fields` map (a work item update keeps its fields there; a create keeps description and acceptanceCriteria flat)
type TextField = { field: string; kind: AdoKind; in?: 'fields' }
const WI_HTML: TextField[] = ['description', 'acceptanceCriteria'].map(field => ({ field, kind: 'workitem-html' as const }))
const TEXT_FIELDS: Record<string, TextField[]> = {
  'ado-pr-reply': [{ field: 'body', kind: 'pr-comment' }],
  'ado-pr-comment': [{ field: 'body', kind: 'pr-comment' }],
  'ado-workitem-comment': [{ field: 'body', kind: 'workitem-comment' }],
  'ado-pr-update': [{ field: 'title', kind: 'pr-title' }, { field: 'description', kind: 'pr-description' }],
  'ado-workitem-create': [...WI_HTML, ...WI_HTML.map(f => ({ ...f, in: 'fields' as const }))],
  'ado-workitem-update': [...WI_HTML.map(f => ({ ...f, in: 'fields' as const })), ...WI_HTML], // (the fields map; the flat spelling too)
}
// params with the converted text (convert mode changes more; warn mode links resolvable hashes in PR comments and descriptions) and the findings; a batch is walked item by item. Never throws.
export async function checkActionText(h: Host, thread: string, kind: string, params: unknown): Promise<{ params: unknown; findings: AdoFinding[] }> {
  try {
    if (!params || typeof params !== 'object') return { params, findings: [] }
    const ctx = await adoContext(h, thread)
    const findings: AdoFinding[] = []
    let dir: string | null = null // the thread's checkout, looked up once and only when a text holds a bare hash
    const walk = async (k: string, p: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const fields = ctx.mode === 'off' ? [] : TEXT_FIELDS[k] // (ado.textRules off: only the prs.checkText pass below still runs)
      if (!fields) return p
      const next = { ...p }
      for (const f of fields) {
        const holder = f.in === 'fields' ? (p.fields && typeof p.fields === 'object' && !Array.isArray(p.fields) ? (p.fields as Record<string, unknown>) : null) : p
        const v = holder?.[f.field]
        if (typeof v !== 'string' || !v) continue
        if (bareHashes(v).length && dir === null) dir = await threadRepoDir(h, await homeDir(h), thread)
        const commits = dir ? await commitContext(h, dir, v) : null
        const r = checkAdoText(v, { kind: f.kind, mode: ctx.mode, knownPrs: ctx.knownPrs, userText: ctx.userText, commits })
        if (f.in === 'fields') next.fields = { ...(next.fields as Record<string, unknown>), [f.field]: r.text }
        else next[f.field] = r.text
        for (const x of r.findings) if (!findings.some(y => y.token === x.token)) findings.push(x)
      }
      if (k === 'ado-pr-update') await mentionPass(next)
      return next
    }
    // 1.0.56 (prmention.ts, config prs.checkText / prs.requiredText): the work item mentions of a PR title / description update and the lines the project requires. warn: findings only; ask: the corrected
    // text goes into the request, so the user's Approve at the desk applies it (the finding says so: nothing changes silently).
    const mentionPass = async (p: Record<string, unknown>): Promise<void> => {
      const hasT = typeof p.title === 'string'
      const hasD = typeof p.description === 'string'
      if (!hasT && !hasD) return
      const cfg = await prsConfig(h)
      if (cfg.checkText === 'off') return
      const g = await gatePrText(h, thread, 'ado', { title: hasT ? (p.title as string) : '', body: hasD ? (p.description as string) : '' }, { cfg: hasD ? cfg : { ...cfg, requiredText: [] } })
      const fix = g.mode === 'ask' && g.res.changed
      if (fix) {
        if (hasT) p.title = g.res.title
        if (hasD) p.description = g.res.body
      }
      for (const f of g.res.findings) findings.push({ token: f.token, what: `${f.what} (${f.fix})`, did: fix ? 'converted' : 'warned' })
    }
    if (kind === 'batch') {
      const p = params as { items?: unknown }
      if (!Array.isArray(p.items)) return { params, findings: [] }
      const items: unknown[] = []
      for (const it of p.items) items.push(it && typeof it === 'object' && typeof (it as { kind?: unknown }).kind === 'string' && (it as { params?: unknown }).params && typeof (it as { params?: unknown }).params === 'object' ? { ...(it as object), params: await walk((it as { kind: string }).kind, (it as { params: Record<string, unknown> }).params) } : it)
      return { params: { ...p, items }, findings }
    }
    return { params: await walk(kind, params as Record<string, unknown>), findings }
  } catch {
    return { params, findings: [] }
  }
}

// ---- a PR title and description before a push (prchecks.ts) -------------------------------------------------------------------------------------
// `dir` (and the remote name) is the checkout the hashes are looked up in; without it the thread's registered worktree
export async function checkPrText(h: Host, thread: string, o: { title: string; body: string; dir?: string; remote?: string }): Promise<{ title: string; body: string; findings: AdoFinding[] }> {
  try {
    const ctx = await adoContext(h, thread)
    if (ctx.mode === 'off') return { title: o.title, body: o.body, findings: [] }
    const dir = bareHashes(o.body).length ? o.dir || (await threadRepoDir(h, await homeDir(h), thread)) : ''
    const commits = dir ? await commitContext(h, dir, o.body, o.remote) : null
    const t = checkAdoText(o.title, { kind: 'pr-title', ...ctx })
    const b = checkAdoText(o.body, { kind: 'pr-description', ...ctx, commits })
    return { title: t.text, body: b.text, findings: [...t.findings, ...b.findings.filter(f => !t.findings.some(x => x.token === f.token))] }
  } catch {
    return { title: o.title, body: o.body, findings: [] }
  }
}

// ---- a commit message (register.tsx, after a `git commit -m "..."` ran in a thread) -----------------------------------------------------------------
// the messages of -m / --message arguments of a git commit command, in order (quotes removed); '' when the command is no commit with a message
export function commitMessages(cmd: string): string[] {
  if (!/\bgit\b[^|;&\n]*\bcommit\b/.test(cmd)) return []
  const out: string[] = []
  for (const m of cmd.matchAll(/(?:^|\s)(?:-m|--message)(?:=|\s+)?(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g)) out.push((m[1] ?? m[2] ?? m[3] ?? '').replace(/\\(["\\$`])/g, '$1'))
  return out
}
// one hint line (never a refusal) when the command is a commit with "#<id>" in its message in a repo whose origin is Azure DevOps; '' otherwise
export async function commitHint(h: Host, thread: string, cmd: string, cwd: string): Promise<string> {
  try {
    const msgs = commitMessages(cmd)
    if (!msgs.length || !/#\d/.test(msgs.join('\n'))) return ''
    const mode = await adoMode(h)
    if (mode === 'off') return ''
    const dir = cwd.startsWith('/') ? cwd : ''
    if (!dir) return ''
    const r = await h.process.run(['git', '-C', dir, 'remote', 'get-url', 'origin'], { timeoutMs: 10_000 }).catch(() => null)
    if (!r || r.exitCode !== 0 || !isAdoUrl(r.stdout.trim())) return ''
    const known = await knownPrsOf(h, thread)
    const fs = checkAdoText(msgs.join('\n'), { kind: 'commit', mode: 'warn', knownPrs: known }).findings
    return fs.length ? `[lean-agent] Azure DevOps: PR is !<id>, work item is #<id>. In this commit message: ${findingLines(fs).join('; ')}. Nothing was refused; amend only if you did not mean a work item.` : ''
  } catch {
    return ''
  }
}

// the guide line for threads and the pr skill (one place, specs pin it)
export const ADO_GUIDE_LINE = 'Azure DevOps: a PR is !<id>, a work item is #<id> (GitHub uses #<id> for both); an @name mentions a person (only when the user asked); Azure DevOps does not link a bare commit hash, the mod links it ([hash](commit url)).'
