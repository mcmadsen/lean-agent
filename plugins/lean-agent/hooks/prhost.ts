// One PR-comment fetch for every skill that reads review comments (pr: comments, review-learn), so the two never drift: the host comes
// from the origin URL (github.com -> gh; dev.azure.com and *.visualstudio.com -> az plus the REST threads endpoint), the comments come
// back in ONE shape, and a script (not a model) drops what is never a lesson: the owner's own comments, system threads, deleted
// comments, pure approvals and typo fixes, each counted. Exposed as `lean_review` action `prs` (reviewtool.ts).
// The Azure REST call needs a bearer token: `az account get-access-token --resource <Azure DevOps app id>`, never a PAT. The token lives in
// this function's memory only: it goes to curl on STDIN (`-H @-`, never argv, so not in a process list) and is scrubbed from every error.
import { homeDir, leanDir, readJson, writeJson } from './state'
import type { Host } from './state'
import { cutText, threadCapChars } from './cap'
import { withFolderLock } from './folderlock'
import { azFailed, azWorked } from './azlogin'

export const AZURE_DEVOPS_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'
export const MAX_PRS = 30
export const DEFAULT_PRS = 10
const MAX_BODY = 1200 // one comment, cut
const MAX_TEXT = 30_000 // the whole digest

// ---- the host, from the origin URL
export type PrHost = { kind: 'github'; owner: string; repo: string } | { kind: 'azure'; org: string; project: string; repo: string } | { kind: 'other'; host: string }
const dec = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
export function parseOrigin(url: string): PrHost {
  const u = url.trim()
  let m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(u)
  if (m) return { kind: 'github', owner: m[1]!, repo: m[2]! }
  // https://dev.azure.com/{org}/{project}/_git/{repo}, https://{org}@dev.azure.com/{org}/{project}/_git/{repo}
  m = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+?)\/?$/i.exec(u)
  if (m) return { kind: 'azure', org: dec(m[1]!), project: dec(m[2]!), repo: dec(m[3]!) }
  // git@ssh.dev.azure.com:v3/{org}/{project}/{repo}, ssh://git@ssh.dev.azure.com/v3/..., {org}@vs-ssh.visualstudio.com:v3/...
  m = /^(?:ssh:\/\/)?[^@/\s]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)[:/]v3\/([^/]+)\/([^/]+)\/([^/\s]+?)\/?$/i.exec(u)
  if (m) return { kind: 'azure', org: dec(m[1]!), project: dec(m[2]!), repo: dec(m[3]!) }
  // https://{org}.visualstudio.com/[DefaultCollection/]{project}/_git/{repo}
  m = /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+?)\/?$/i.exec(u)
  if (m) return { kind: 'azure', org: dec(m[1]!), project: dec(m[2]!), repo: dec(m[3]!) }
  return { kind: 'other', host: /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?([^/:\s]+)/i.exec(u)?.[1] ?? u.slice(0, 60) }
}
export const azureBase = (o: { org: string; project: string; repo: string }) => `https://dev.azure.com/${encodeURIComponent(o.org)}/${encodeURIComponent(o.project)}/_apis/git/repositories/${encodeURIComponent(o.repo)}`
export const azureFlags = (o: { org: string; project: string; repo: string }) => ['--organization', `https://dev.azure.com/${o.org}`, '--project', o.project, '--repository', o.repo]

// ---- one comment shape
export type PrComment = {
  pr: number
  author: string
  body: string
  kind: 'review' | 'conversation' | 'inline' | 'thread'
  path?: string
  line?: number
  status?: string // an Azure thread's status: active | fixed | wontFix | closed | byDesign | pending
  reply?: boolean
  bot?: boolean
}
export type Counts = { seen: number; owner: number; system: number; deleted: number; approvals: number; typos: number; kept: number }
export const noCounts = (): Counts => ({ seen: 0, owner: 0, system: 0, deleted: 0, approvals: 0, typos: 0, kept: 0 })
type Raw = { c: PrComment; system?: boolean; deleted?: boolean; approval?: boolean }

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as any) : {})
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : [])

// a script's call, not a model's: a comment that is only agreement, or only a spelling fix, is not a lesson
const APPROVAL = /^(?:(?:lgtm|looks good(?: to me)?|looks great|approved?|ship it|\+1|:\+1:|👍|nice|great|good|thanks?|thank you|ok(?:ay)?|done|fixed|sounds good|perfect|agreed?)\W*)+$/i
const TYPO = /\b(typo|typos|misspell(?:ed|ing)?|spelling|grammar)\b/i
export const isApproval = (body: string) => body.trim().length <= 60 && APPROVAL.test(body.trim())
export const isTypo = (body: string) => body.trim().length <= 160 && TYPO.test(body)

// GitHub: `gh pr view <n> --json reviews,comments` and `gh api repos/{o}/{r}/pulls/<n>/comments`
export function githubComments(n: number, view: unknown, inline: unknown): Raw[] {
  const out: Raw[] = []
  const who = (u: any) => str(obj(u).login) || 'unknown'
  const bot = (u: any) => /\[bot\]$/i.test(str(obj(u).login)) || str(obj(u).type) === 'Bot' || obj(u).is_bot === true
  for (const r of arr(obj(view).reviews)) {
    const body = str(r.body).trim()
    const approved = str(r.state).toUpperCase() === 'APPROVED'
    if (!body && !approved) continue
    out.push({ c: { pr: n, author: who(r.author), body, kind: 'review', bot: bot(r.author) }, approval: approved && !body })
  }
  for (const r of arr(obj(view).comments)) if (str(r.body).trim()) out.push({ c: { pr: n, author: who(r.author), body: str(r.body).trim(), kind: 'conversation', bot: bot(r.author) } })
  for (const r of arr(inline)) {
    if (!str(r.body).trim()) continue
    const line = typeof r.line === 'number' ? r.line : typeof r.original_line === 'number' ? r.original_line : undefined
    out.push({ c: { pr: n, author: who(r.user), body: str(r.body).trim(), kind: 'inline', path: str(r.path) || undefined, line, reply: r.in_reply_to_id != null, bot: bot(r.user) } })
  }
  return out
}

// Azure DevOps: GET .../pullRequests/<n>/threads. A thread is a conversation
// System threads (a vote, a policy result, a ref update, a reviewer change ...) carry the property CodeReviewThreadType and/or comments
// with commentType "system"; a deleted thread or comment is gone for the author too.
export function azureComments(n: number, threads: unknown): Raw[] {
  const out: Raw[] = []
  const list = Array.isArray(threads) ? threads : arr(obj(threads).value)
  for (const t of list) {
    const th = obj(t)
    const threadSystem = 'CodeReviewThreadType' in obj(th.properties)
    const status = str(th.status) || undefined
    const ctx = obj(th.threadContext)
    const path = str(ctx.filePath) || undefined
    const line = typeof obj(ctx.rightFileStart).line === 'number' ? obj(ctx.rightFileStart).line : typeof obj(ctx.leftFileStart).line === 'number' ? obj(ctx.leftFileStart).line : undefined
    for (const c of arr(th.comments)) {
      const cm = obj(c)
      const author = str(obj(cm.author).uniqueName) || str(obj(cm.author).displayName) || 'unknown'
      const body = str(cm.content).trim()
      const base: PrComment = { pr: n, author, body, kind: 'thread', path, line, status, reply: typeof cm.parentCommentId === 'number' && cm.parentCommentId > 0 }
      if (th.isDeleted === true || cm.isDeleted === true) out.push({ c: base, deleted: true })
      else if (threadSystem || (str(cm.commentType) && str(cm.commentType) !== 'text')) out.push({ c: base, system: true })
      else if (body) out.push({ c: base })
    }
  }
  return out
}

// Count every comment seen, then keep what is a lesson: not the owner's, not system, not deleted, not a bare approval, not a typo fix.
export function keepLessons(raw: Raw[], owner: string): { kept: PrComment[]; counts: Counts } {
  const counts = noCounts()
  const kept: PrComment[] = []
  const me = owner.trim().toLowerCase()
  for (const r of raw) {
    counts.seen++
    if (r.deleted) counts.deleted++
    else if (r.system) counts.system++
    else if (me && r.c.author.trim().toLowerCase() === me) counts.owner++
    else if (r.approval || isApproval(r.c.body)) counts.approvals++
    else if (isTypo(r.c.body)) counts.typos++
    else {
      counts.kept++
      kept.push(r.c)
    }
  }
  return { kept, counts }
}
export const addCounts = (a: Counts, b: Counts): Counts => ({ seen: a.seen + b.seen, owner: a.owner + b.owner, system: a.system + b.system, deleted: a.deleted + b.deleted, approvals: a.approvals + b.approvals, typos: a.typos + b.typos, kept: a.kept + b.kept })
export const countsLine = (c: Counts) => `comments seen ${c.seen}, kept ${c.kept}; excluded: the owner's own ${c.owner}, system threads ${c.system}, deleted ${c.deleted}; dropped as approval ${c.approvals}, as typo fix ${c.typos}`

// ---- the digest the model reads
export type PrRow = { n: number; title: string; target: string; url?: string; merged?: boolean /* asked by number: is it merged */ }
// `filter`: which PRs were asked for, in one line ("creator: x (signed-in az user), status: completed, 5 of 5"): the model must never read a
// list without knowing whether it is the owner's own
export type Fetched = { host: PrHost; owner: string; prs: PrRow[]; comments: PrComment[]; counts: Counts; notes: string[]; filter?: string; skipped?: number[] /* own: learned from before */; unread?: number[] /* comments not (all) read */; per?: Record<number, Counts> }
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…')
function layout(f: Fetched): { head: string; sections: { n: number; text: string }[] } {
  const where = f.host.kind === 'github' ? `github ${f.host.owner}/${f.host.repo}` : f.host.kind === 'azure' ? `azure ${f.host.org}/${f.host.project}/${f.host.repo}` : `other (${f.host.host})`
  const first = `LEAN-PR-COMMENTS ${JSON.stringify({ host: f.host.kind, owner: f.owner || null, prs: f.prs.map(p => p.n), filter: f.filter || null, counts: f.counts })}`
  const head = [first, `${where} · owner ${f.owner || 'unknown'} · ${f.prs.length} PR(s): ${f.prs.map(p => `#${p.n}${p.target ? `→${p.target}` : ''}`).join(' ') || 'none'}`, ...(f.filter ? [`filter: ${f.filter}`] : []), countsLine(f.counts), ...f.notes.map(x => `note: ${x}`)].join('\n')
  const sections = f.prs.map(p => {
    const mine = f.comments.filter(c => c.pr === p.n)
    const lines = [`## #${p.n} ${cut(p.title, 100)}${p.url ? ` ${p.url}` : ''} (${mine.length} comment(s) kept)`]
    for (const c of mine) lines.push(`${c.reply ? '  ↳ ' : '- '}[${[c.kind === 'thread' ? `thread${c.status ? ` ${c.status}` : ''}` : c.kind, c.path && `${c.path}${c.line ? `:${c.line}` : ''}`, c.bot && 'bot'].filter(Boolean).join(' · ')}] ${c.author}: ${cut(c.body.replace(/\s+/g, ' '), MAX_BODY)}`)
    return { n: p.n, text: lines.join('\n') }
  })
  return { head, sections }
}
export function renderFetched(f: Fetched): string {
  const { head, sections } = layout(f)
  const text = [head, ...sections.map(s => s.text)].join('\n\n')
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n…(cut at ${MAX_TEXT} characters: ask for fewer PRs, or one with pr)` : text
}
// the PRs whose whole section is in what the caller really gets: a thread's result over its cap is cut to head and tail (cap.ts capResult,
// the same cut is made here; a worker's cap is larger, so this errs on the side of "not given")
async function wholePrs(h: Host, f: Fetched, thread?: string): Promise<number[]> {
  const text = renderFetched(f)
  const cap = thread ? await threadCapChars(h) : 0
  const given = cap && text.length > cap ? cutText(text, cap, '') : text
  return layout(f).sections.filter(s => given.includes(s.text)).map(s => s.n)
}

// ---- the runner
type R = { ok: boolean; out: string; err: string }
async function sh(h: Host, argv: string[], init?: Record<string, unknown>): Promise<R> {
  try {
    const r = await h.process.run(argv, { timeoutMs: 60_000, ...init })
    return { ok: r.exitCode === 0, out: r.stdout ?? '', err: (r.stderr || r.stdout || '').trim() }
  } catch (e) {
    return { ok: false, out: '', err: String((e as Error)?.message ?? e) }
  }
}
const json = (t: string): unknown => {
  try {
    return JSON.parse(t)
  } catch {
    return null
  }
}
export const oneLine = (s: string, n = 200) => s.replace(/\s+/g, ' ').trim().slice(0, n)

// the bearer token for Azure DevOps (`az account get-access-token`, never a PAT): returned to the caller's memory only; the caller sends it
// to curl on STDIN and scrubs it from every error
export async function azureToken(h: Host): Promise<{ token: string } | { error: string }> {
  const tok = await sh(h, ['az', 'account', 'get-access-token', '--resource', AZURE_DEVOPS_RESOURCE, '--query', 'accessToken', '--output', 'tsv'])
  const token = tok.out.trim()
  if (!tok.ok || !token) {
    await azFailed(h, tok.err) // 1.0.36: an expired login is one fact for the desk (azlogin.ts): the alert, the Health finding
    return { error: `az could not give an access token for Azure DevOps (${oneLine(tok.err, 120)}): az login` }
  }
  await azWorked(h)
  return { token }
}

// `gh api --paginate` prints one JSON array per page, back to back: joined by scanning (strings and escapes respected), never by a
// text replace, which would also rewrite a comment body such as "see a[1] [2]".
export function joinPages(text: string): unknown[] {
  const out: unknown[] = []
  let depth = 0
  let start = -1
  let inStr = false
  let esc = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '[') {
      if (depth++ === 0) start = i
    } else if (ch === ']' && depth > 0 && --depth === 0) {
      const page = json(text.slice(start, i + 1))
      if (Array.isArray(page)) out.push(...page)
    }
  }
  return out
}

// `creator`: '' = the signed-in user (the owner: the default, review-learn learns from the owner's own PRs), 'any' = no creator filter
// (said in the result), anything else = that id, login or unique name
// `own` (1.0.70, prlearn.ts): the signed-in user's `last` most recently MERGED PRs of the origin's own repository, newest merge first; those in own.skip are not read
export type FetchIn = { repo: string; pr?: number; last?: number; base?: string; creator?: string; own?: { skip: number[] }; thread?: string /* the calling thread: its record is its own */ }
const OWN_WINDOW = 30 // a forge lists by creation: this many are listed, then sorted by their merge date
export const MAX_PAGES = 10 // Azure: pages of PRs scanned for the creator before it says "found 3 of 5 within 10 pages"
// who is asked for: `want` goes to the forge
export function creatorWant(raw: string | undefined, owner: string, signedIn: string): { want: string; how: string } {
  const c = (raw ?? '').trim()
  if (!c) return { want: owner, how: `${owner} (${signedIn})` }
  if (c.toLowerCase() === 'any') return { want: '', how: 'any (no creator filter)' }
  return { want: c, how: `${c} (given)` }
}
const same = (a: unknown, b: string) => typeof a === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase()
// a PR row that names its creator must be the one asked for (the forge filter is checked, never trusted)
const byAzure = (x: any, who: string) => { const c = obj(x.createdBy); return !Object.keys(c).length || [c.uniqueName, c.displayName, c.id].some(v => same(v, who)) }
const byGithub = (x: any, who: string) => { const l = obj(x.author).login; return typeof l !== 'string' || same(l, who) }
// `project` only names where the last fetch's counts are kept (learn reports them next to its own result)
export async function fetchPrs(h: Host, project: string, i: FetchIn): Promise<{ ok: boolean; text: string; fetched?: Fetched }> {
  const repo = i.repo
  if (!repo.startsWith('/')) return { ok: false, text: 'prs needs repo (an absolute path of the checkout) or a registered project' }
  const url = await sh(h, ['git', '-C', repo, 'remote', 'get-url', 'origin'])
  if (!url.ok || !url.out.trim()) return { ok: false, text: `prs: ${repo} has no origin remote (${oneLine(url.err, 120) || 'git remote get-url origin failed'})` }
  let host = parseOrigin(url.out)
  if (host.kind === 'other' && !i.own) {
    // an Enterprise host (or a mirror) that gh itself is logged in to: gh knows the repo from the checkout
    const nwo = await sh(h, ['gh', 'repo', 'view', '--json', 'nameWithOwner'], { cwd: repo })
    const [o, r] = str(obj(json(nwo.out)).nameWithOwner).split('/')
    if (nwo.ok && o && r) host = { kind: 'github', owner: o, repo: r }
  }
  if (host.kind === 'other') return { ok: false, text: `prs: the host ${host.host} is not supported (github.com and Azure DevOps are); give the branch name instead` }
  const n = Number.isInteger(i.pr) && (i.pr as number) > 0 ? (i.pr as number) : 0
  const last = Math.max(1, Math.min(MAX_PRS, Number.isInteger(i.last) ? (i.last as number) : DEFAULT_PRS))
  const base = (i.base ?? '').trim()
  if (base && !/^[A-Za-z0-9_][\w./-]*$/.test(base)) return { ok: false, text: 'prs: base must be a plain branch name' }
  const creator = (i.creator ?? '').trim()
  if (creator.length > 120 || creator.startsWith('-') || /[\s\0]/.test(creator)) return { ok: false, text: 'prs: creator must be an id, a login or a unique name (or "any")' }
  const notes: string[] = []
  const f = host.kind === 'github' ? await fromGithub(h, repo, host, n, last, base, creator, notes, i.own) : await fromAzure(h, host, n, last, base, creator, notes, i.own)
  if (typeof f === 'string') return { ok: false, text: f }
  const text = renderFetched(f)
  const shown = (await wholePrs(h, f, i.thread)).filter(k => !f.unread?.includes(k) && (!n || f.prs[0]?.merged === true))
  // other people's words reach this thread here: marked first, so a failed mark records and hands out nothing
  if (i.thread && (f.comments.length || creator)) await markReader(h, i.thread)
  // (a note for learn's report, never a failed fetch; the button job's own fetch is not recorded: its round is, readRounds)
  if (!i.own) await recordFetch(h, project, host.kind, n, f, shown, i.thread).catch(() => undefined)
  return { ok: true, text, fetched: f }
}

// What learn reports its counts from: the PRs the model was actually given. Every last-N fetch replaces the record (a wrong first fetch is
// gone once the right one is made). A look at ONE PR by number leaves the record alone when that PR is in it; otherwise the PRs fetched by
// number are the set being learned from (the thread re-fetched PR by PR): the record becomes those PRs
type FetchRec = { at?: number; host?: string; mode?: 'last' | 'one'; filter?: string; counts?: Counts; prs?: number[]; shown?: number[] /* merged PRs whose comments the model was given whole (learn marks them learned from) */ }
// one record per fetching thread: a learn call of another session never marks them
const fetchFile = async (h: Host, project: string, thread = '') => `${leanDir(await homeDir(h))}/${project}/pr-fetch${/^t\d+$/.test(thread) ? `-${thread}` : ''}.json`
const FRESH = 12 * 3_600_000
async function recordFetch(h: Host, project: string, host: string, n: number, f: Fetched, shown: number[], thread?: string): Promise<void> {
  const at = await h.clock.now()
  const file = await fetchFile(h, project, thread)
  const nums = f.prs.map(p => p.n)
  if (!n) return writeJson(h, file, { at, host, mode: 'last', filter: f.filter, prs: nums, counts: f.counts, shown })
  const prev = await readJson<FetchRec | null>(h, file, null)
  const fresh = !!prev && typeof prev.at === 'number' && !!prev.counts && at - prev.at <= FRESH
  const both = [...new Set([...(fresh ? prev!.shown ?? [] : []), ...shown])]
  const keep = async () => { if (shown.length) await writeJson(h, file, { ...prev, shown: both }) }
  if (fresh && (prev!.prs ?? []).includes(n)) return keep()
  // a look at another PR leaves a last-N round that WAS filtered by a creator alone (it is the round being learned from); a round for "any"
  // creator, or one without a filter line (older), is the stale first fetch the thread re-fetches PR by PR to repair
  if (fresh && prev!.mode === 'last' && /^creator: (?!any\b)/.test(prev!.filter ?? '')) return keep()
  if (fresh && prev!.mode === 'one') return writeJson(h, file, { at, host, mode: 'one', filter: prev!.filter, prs: [...(prev!.prs ?? []), ...nums], counts: addCounts({ ...noCounts(), ...prev!.counts }, f.counts), shown: both })
  return writeJson(h, file, { at, host, mode: 'one', filter: 'PRs fetched by number', prs: nums, counts: f.counts, shown })
}

// the counts of the PRs the last fetch(es) gave the model, for `learn`'s report (at most 12 hours old)
export async function lastFetchCounts(h: Host, project: string, thread = ''): Promise<{ counts: Counts; prs: number[]; filter?: string; shown?: number[] } | null> {
  const r = await readJson<FetchRec | null>(h, await fetchFile(h, project, thread), null)
  if (!r || typeof r.at !== 'number' || !r.counts || (await h.clock.now()) - r.at > FRESH) return null
  return { counts: { ...noCounts(), ...r.counts }, prs: Array.isArray(r.prs) ? r.prs : [], filter: r.filter, ...(Array.isArray(r.shown) ? { shown: r.shown } : {}) }
}
// the round was learned from: a later learn call marks nothing of it again
export async function fetchUsed(h: Host, project: string, thread = ''): Promise<void> {
  const file = await fetchFile(h, project, thread)
  const r = await readJson<FetchRec | null>(h, file, null)
  if (r?.shown) await writeJson(h, file, { ...r, shown: undefined })
}

// 1.0.70: a thread that was given other people's review comments is never covered by the approve-all window (approveallrun.ts).
// A marker file of its own, only ever created (never a rewrite of thread.json, which the desk writes whole; a thread cannot touch it, guard.ts).
// A failed write throws: the caller then hands out nothing
const readerFile = async (h: Host, thread: string) => `${leanDir(await homeDir(h))}/readers/${thread}` // (outside every thread folder)
export async function markReader(h: Host, thread: string): Promise<void> {
  if (!/^t\d+$/.test(thread)) return
  const file = await readerFile(h, thread)
  if (!(await h.fs.exists(file))) await h.fs.write(file, 'reads other people\'s review comments\n')
}
// unknown = yes
export const isReader = async (h: Host, thread: string): Promise<boolean> => h.fs.exists(await readerFile(h, thread)).catch(() => true)
// the lean_run reads that return PR comment text: `get` of PR threads / comments / reviews, and the Azure helper's `threads`
export function commentGet(g: { threads?: unknown; path?: unknown }): boolean {
  if (g.threads === true) return true
  const p = dec(str(g.path)).split('?')[0]!
  return /pull_?requests?\/[^/]+\/(?:.*\/)?threads\b|(?:^|\/)(?:pulls|issues)(?:\/\d+)?\/(?:comments|reviews|timeline)\b/i.test(p)
}
export const commentCommand = (command: unknown): boolean => typeof command === 'string' && /\bado\.mjs['"]?\s+threads\b/.test(command)

// the project's learn records are read-modify-written by the desk and by threads: under one folder lock, and a file that is there but cannot
// be read is an error, never an empty store that the next write would keep
async function readStore(h: Host, path: string): Promise<Record<string, any>> {
  if (!(await h.fs.exists(path))) return {}
  try {
    return obj(JSON.parse(String(await h.fs.read(path))))
  } catch {
    throw new Error(`${path} cannot be read`)
  }
}
const learnLock = async <T,>(h: Host, project: string, f: () => Promise<T>) => withFolderLock(h, `${leanDir(await homeDir(h))}/${project}/pr-learn/.lock`, f)

// ---- Learn from PRs: the PRs a started thread was given and has not learned from yet (by thread id)
export type Round = { prs: number[]; counts: Counts; at: number }
const roundsFile = async (h: Host, project: string) => `${leanDir(await homeDir(h))}/${project}/pr-learn/rounds.json`
export async function readRounds(h: Host, project: string): Promise<Record<string, Round>> {
  return readStore(h, await roundsFile(h, project))
}
export async function setRound(h: Host, project: string, thread: string, round: Round | null): Promise<void> {
  await learnLock(h, project, async () => {
    const all = await readRounds(h, project)
    if (!round && !all[thread]) return
    if (round) all[thread] = round
    else delete all[thread]
    await writeJson(h, await roundsFile(h, project), all)
  })
}

// ---- the merged PRs a project already learned from (1.0.70)
type Learned = { v: 1; prs: Record<string, { at: number; by: string }> }
const learnedFile = async (h: Host, project: string) => `${leanDir(await homeDir(h))}/${project}/pr-learned.json`
export async function readLearned(h: Host, project: string): Promise<Record<string, { at: number; by: string }>> {
  return obj((await readStore(h, await learnedFile(h, project))).prs)
}
export async function markLearned(h: Host, project: string, prs: number[], by: string): Promise<void> {
  await learnLock(h, project, async () => {
    const have = await readLearned(h, project)
    const at = await h.clock.now()
    const add = prs.filter(n => !have[n])
    if (add.length) await writeJson(h, await learnedFile(h, project), { v: 1, prs: { ...have, ...Object.fromEntries(add.map(n => [n, { at, by }])) } } satisfies Learned)
  })
}

// own: the newest merges of the listed rows, without the ones learned from before
type Dated = PrRow & { at?: string }
function newestOwn(rows: Dated[], last: number, skip: number[]): { prs: PrRow[]; skipped: number[] } {
  const t = (r: Dated) => Date.parse(r.at ?? '') || 0
  const top = [...rows].sort((a, b) => t(b) - t(a) || b.n - a.n).slice(0, last).map(({ at: _, ...p }) => p)
  return { prs: top.filter(p => !skip.includes(p.n)), skipped: top.filter(p => skip.includes(p.n)).map(p => p.n) }
}

async function fromGithub(h: Host, repo: string, host: Extract<PrHost, { kind: 'github' }>, n: number, last: number, base: string, creator: string, notes: string[], own?: { skip: number[] }): Promise<Fetched | string> {
  const who = await sh(h, ['gh', 'api', 'user', '--jq', '.login'], { cwd: repo })
  if (!who.ok || !who.out.trim()) return `prs: gh cannot tell who the signed-in user is (${oneLine(who.err, 120)}): gh is not installed or not logged in (gh auth login); no PRs fetched`
  const owner = who.out.trim()
  const { want, how } = creatorWant(creator, owner, 'signed-in gh user')
  let prs: PrRow[] = []
  const row = (x: any): PrRow => ({ n: Number(x.number), title: str(x.title), target: str(x.baseRefName), url: str(x.url) || undefined })
  const at = own ? ['-R', `${host.owner}/${host.repo}`] : [] // (own: the origin's repository, never the upstream gh may resolve a fork's checkout to)
  let skipped: number[] = []
  const unread: number[] = []
  let filter = `pr #${n} (by number, no creator filter)`
  if (n) {
    const v = await sh(h, ['gh', 'pr', 'view', String(n), '--json', 'number,title,baseRefName,url,state'], { cwd: repo })
    const o = obj(json(v.out))
    if (!v.ok || !o.number) return `prs: gh pr view ${n} failed: ${oneLine(v.err, 160)}`
    prs = [{ ...row(o), merged: o.state === 'MERGED' }]
  } else if (own) {
    const l = await sh(h, ['gh', 'pr', 'list', ...at, '--state', 'merged', '--author', owner, '--limit', String(OWN_WINDOW), '--json', 'number,title,baseRefName,url,author,mergedAt'], { cwd: repo })
    if (!l.ok) return `prs: gh pr list failed: ${oneLine(l.err, 160)}`
    const got = newestOwn(arr(json(l.out)).filter(x => same(obj(x.author).login, owner)).map(x => ({ ...row(x), at: str(x.mergedAt) })), last, own.skip)
    prs = got.prs
    skipped = got.skipped
    filter = `creator: ${how}, status: merged, newest merge first, ${prs.length + skipped.length} of ${last}${skipped.length ? `, ${skipped.length} learned from before` : ''}`
  } else {
    // the creator is filtered by gh BEFORE the limit (--author), then checked on the rows
    const q = async (b: string) => arr(json((await sh(h, ['gh', 'pr', 'list', '--state', 'merged', ...(want ? ['--author', want] : []), '--limit', String(last), ...(b ? ['--base', b] : []), '--json', 'number,title,baseRefName,url,author'], { cwd: repo })).out)).filter(x => !want || byGithub(x, want)).map(row)
    prs = base ? await q(base) : await q('')
    if (base && prs.length < last) {
      const more = (await q('')).filter(p => !prs.some(x => x.n === p.n))
      if (more.length) notes.push(`only ${prs.length} merged PR(s) into ${base}: ${Math.min(more.length, last - prs.length)} from other targets added`)
      prs = [...prs, ...more].slice(0, last)
    }
    filter = `creator: ${how}, status: merged, ${prs.length} of ${last}${base ? `, base: ${base} first` : ''}`
    if (prs.length < last) notes.push(`found ${prs.length} of ${last} merged PR(s) for creator ${want || 'any'}`)
  }
  let raw: Raw[] = []
  for (const p of prs) {
    const view = await sh(h, ['gh', 'pr', 'view', String(p.n), ...at, '--json', 'reviews,comments'], { cwd: repo })
    // ({owner}/{repo} are gh's own placeholders: it resolves them from the checkout, so a fork or an Enterprise host reads the repo its PRs are in)
    const inline = await sh(h, ['gh', 'api', `repos/${own ? `${host.owner}/${host.repo}` : '{owner}/{repo}'}/pulls/${p.n}/comments`, '--paginate'], { cwd: repo })
    if (!view.ok || !inline.ok) unread.push(p.n)
    if (!view.ok) notes.push(`#${p.n}: reviews and comments could not be read (${oneLine(view.err, 80)})`)
    if (!inline.ok) notes.push(`#${p.n}: inline comments could not be read (${oneLine(inline.err, 80)})`)
    raw = raw.concat(githubComments(p.n, json(view.out), joinPages(inline.out)))
  }
  const { kept, counts } = keepLessons(raw, owner)
  const per = Object.fromEntries(prs.map(p => [p.n, keepLessons(raw.filter(r => r.c.pr === p.n), owner).counts]))
  return { host, owner, prs, per, comments: kept, counts, notes, filter, ...(own ? { skipped } : {}), ...(unread.length ? { unread } : {}) }
}

async function fromAzure(h: Host, host: Extract<PrHost, { kind: 'azure' }>, n: number, last: number, base: string, creator: string, notes: string[], own?: { skip: number[] }): Promise<Fetched | string> {
  const flags = azureFlags(host)
  const who = await sh(h, ['az', 'account', 'show', '--query', 'user.name', '--output', 'tsv'])
  if (!who.ok || !who.out.trim()) {
    await azFailed(h, who.err)
    return `prs: az cannot tell who the signed-in user is (${oneLine(who.err, 120)}): az is not logged in or not installed (az login); no PRs fetched`
  }
  const owner = who.out.trim()
  const { want, how } = creatorWant(creator, owner, 'signed-in az user')
  const row = (x: any): PrRow => ({ n: Number(x.pullRequestId), title: str(x.title), target: str(x.targetRefName).replace(/^refs\/heads\//, ''), url: undefined })
  let skipped: number[] = []
  const unread: number[] = []
  let prs: PrRow[] = []
  let filter = `pr #${n} (by number, no creator filter)`
  if (n) {
    const v = await sh(h, ['az', 'repos', 'pr', 'show', '--id', String(n), '--output', 'json', ...flags.slice(0, 2)])
    const o = obj(json(v.out))
    if (!v.ok || !o.pullRequestId) return `prs: az repos pr show --id ${n} failed: ${oneLine(v.err, 160)}`
    prs = [{ ...row(o), merged: o.status === 'completed' }]
  } else {
    // `az repos pr list --creator` filters on the server BEFORE --top; every row is checked against the creator anyway (a filter that matched
    // nothing by name would hand back everyone's PRs), and more pages (--skip) are read until N matches or MAX_PAGES
    let scanned = 0
    let dropped = 0
    let id = ''
    let capped = false // the LAST q call's: each call starts it again (the second pass is not "capped" because the first was)
    let firstErr = ''
    const q = async (b: string, size = last): Promise<Dated[]> => {
      const rows: Dated[] = []
      capped = false
      for (let page = 0; page < MAX_PAGES; page++) {
        const r = await sh(h, ['az', 'repos', 'pr', 'list', '--status', 'completed', '--top', String(size), ...(page ? ['--skip', String(page * size)] : []), ...(want ? ['--creator', want] : []), ...(b ? ['--target-branch', b] : []), '--output', 'json', ...flags])
        const list = arr(json(r.out))
        // a page that failed ends the scan (it reads as an empty list)
        if (!r.ok && !page && !rows.length) firstErr = oneLine(r.err, 160)
        if (!r.ok) notes.push(`az repos pr list failed on page ${page + 1}${b ? ` (target ${b})` : ''} (${oneLine(r.err, 120)}): the scan stopped there, later pages were not read`)
        scanned++
        for (const x of list) {
          if (want && (!byAzure(x, want) || (own && !Object.keys(obj(x.createdBy)).length))) dropped++
          else if (!rows.some(p => p.n === Number(x.pullRequestId)) && rows.length < size) {
            rows.push(own ? { ...row(x), at: str(x.closedDate) } : row(x))
            if (!id && want) id = str(obj(x.createdBy).id)
          }
        }
        if (rows.length >= size || list.length < size) return rows
        if (page === MAX_PAGES - 1) capped = true
      }
      return rows
    }
    if (own) {
      const got = newestOwn(await q('', OWN_WINDOW), last, own.skip)
      prs = got.prs
      skipped = got.skipped
      filter = `creator: ${how}, status: completed, newest merge first, ${prs.length + skipped.length} of ${last}${skipped.length ? `, ${skipped.length} learned from before` : ''}`
      if (firstErr) return `prs: az repos pr list failed: ${firstErr}`
    } else {
      prs = base ? await q(base) : await q('')
      if (base && prs.length < last) {
        const more = (await q('')).filter(p => !prs.some(x => x.n === p.n))
        if (more.length) notes.push(`only ${prs.length} completed PR(s) into ${base}: ${Math.min(more.length, last - prs.length)} from other targets added`)
        prs = [...prs, ...more].slice(0, last)
      }
      filter = `creator: ${how}${id && id !== want ? `, id ${id}` : ''}, status: completed, ${prs.length} of ${last}${base ? `, base: ${base} first` : ''}`
      if (prs.length < last) notes.push(`found ${prs.length} of ${last} completed PR(s) for creator ${want || 'any'} within ${capped ? `${MAX_PAGES} pages` : `${scanned} page${scanned === 1 ? '' : 's'}`}`)
    }
    if (dropped) notes.push(`${dropped} PR(s) by other creators came back from az and were dropped${prs.length ? '' : ` (if az's own filter matched, the creator may be written differently there than "${want}": pass the id or unique name in text)`}`)
  }
  const tok = await azureToken(h)
  if ('error' in tok) return `prs: ${tok.error}`
  const { token } = tok
  const scrub = (s: string) => s.split(token).join('***')
  let raw: Raw[] = []
  for (const p of prs) {
    const r = await sh(h, ['curl', '-sS', '-f', '-H', '@-', `${azureBase(host)}/pullRequests/${p.n}/threads?api-version=7.1`], { stdin: `Authorization: Bearer ${token}\nAccept: application/json\n` })
    const parsed = json(r.out)
    if (!r.ok || parsed === null) {
      unread.push(p.n)
      notes.push(`#${p.n}: threads could not be read (${scrub(oneLine(r.err, 100))})`)
    }
    else raw = raw.concat(azureComments(p.n, parsed))
  }
  const { kept, counts } = keepLessons(raw, owner)
  const per = Object.fromEntries(prs.map(p => [p.n, keepLessons(raw.filter(r => r.c.pr === p.n), owner).counts]))
  return { host, owner, prs, per, comments: kept, counts, notes, filter, ...(own ? { skipped } : {}), ...(unread.length ? { unread } : {}) }
}
