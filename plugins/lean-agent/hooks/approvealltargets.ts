// WHOSE target a write under the approve-all window has, and what its text could make a bot do (approveallrun.ts asks here at every send).
// Everything is read now, from the forge and the thread's record; what cannot be read is asked. null = covered, else why the user is asked.
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { readerOf } from './deskactions'
import { remoteOf, verifyThread } from './deskwrites'
import { REVIEW_HOW, lintText, ownRefs } from './ownpr'
import { identity, ownTask, same, whoOf } from './owntask'
import { isCreatedBy } from './wilimits'
import { PROTECTED } from './guard'
import { refOf } from './pipelinerun'
import { textsOf } from './approveall'

type P = Record<string, unknown>
const lc = (v: unknown): string => String(v ?? '').trim().toLowerCase()
const enc = encodeURIComponent
const TEXT_LIMIT = 10_000 // (the kind's own size limit was checked before)

// ---- the text: a bot reads comments and descriptions as orders. Tags count as line breaks; a written-out entity is not decoded but asked
const BOTS = /\b(?:bors|homu|mergify|dependabot|renovate|azp|azure-pipelines|prow|rultor|kodiak|bulldozer|jenkins|coderabbit(?:ai)?)\b/i
const ORDER = /^\W*(?:r[+-](?!\w)|(?:try|lgtm|approved?|merge|automerge|squash|rebase|retry|retest|re-?run|recheck|rebuild|run|deploy|ship\s?it|ok to test|test this|build this|trigger|cancel|close|reopen|land)\b)/i
export function textWhy(text: string): string | null {
  const bad = lintText(text, TEXT_LIMIT)
  if (bad) return bad
  if (/&(?:#|sol;|commat;)/i.test(text)) return 'the text holds an escaped character'
  const t = text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/<[^>]*>/g, '\n')
  if (/data-vss-mention/i.test(text) || /<@|@</.test(text) || /(?<![\w])@[\w({[<-]/.test(t)) return 'the text holds an @mention'
  if (BOTS.test(t)) return 'the text names a bot'
  for (const l of t.split(/[\r\n\u2028\u2029\v\f\u0085]+/)) {
    const line = l.replace(/^[\s>*+\-#`.\d)]+/, '')
    if (line.startsWith('/')) return 'a line of the text starts with / (a bot command)'
    if (ORDER.test(line) && line.trim().split(/\s+/).length <= 4) return `a line of the text reads as a bot command ("${line.trim().slice(0, 30)}")`
  }
  return null
}

// ---- the branches of the thread's registered worktrees, never a protected one
async function ownBranch(h: Host, thread: string, ref: unknown): Promise<boolean> {
  const name = /^refs\/heads\/(.+)$/.exec(refOf(ref) ?? '')?.[1]
  if (!name || PROTECTED.test(name)) return false
  const reg = await readJson<Record<string, { thread?: unknown; branch?: unknown }> | null>(h, `${leanDir(await homeDir(h))}/worktrees.json`, null).catch(() => null)
  return Object.values(reg && typeof reg === 'object' ? reg : {}).some(w => w?.thread === thread && w.branch === name)
}

type Pr = { mine: boolean; auto: boolean }
const RUN_KEYS = ['org', 'project', 'repo', 'pipeline', 'pipelineName', 'branch', 'workflow', 'ref']
const STAYS_OPEN = ['active', 'pending']
export async function targetWhy(h: Host, thread: string, kind: string, params: P): Promise<string | null> {
  const items = kind === 'batch' ? (params.items as { kind: string; params: P }[]) : [{ kind, params }]
  const host = await remoteOf(h, thread)
  if (typeof host === 'string' || (host.kind !== 'azure' && host.kind !== 'github')) return "the remote of the thread's project could not be read"
  const own = await ownRefs(h, thread)
  if (!own) return `${thread} is not open`
  const rd = readerOf(h)
  const prs = new Map<string, Promise<Pr | null>>()
  // one read of the PR: who created it, and is auto-complete on
  const prRead = async (p: P, n: number): Promise<Pr | null> => {
    if (host.kind === 'github') {
      const g = (await rd.gh(`repos/${String(p.repo)}/pulls/${n}`).catch(() => null)) as { user?: { login?: unknown }; auto_merge?: unknown } | null
      const me = ((await rd.gh('user').catch(() => null)) as { login?: unknown } | null)?.login
      return g?.user?.login && me && 'auto_merge' in g ? { mine: lc(g.user.login) === lc(me), auto: g.auto_merge !== null } : null
    }
    const g = (await rd.az('GET', `https://dev.azure.com/${enc(host.org)}/${enc(host.project)}/_apis/git/repositories/${enc(host.repo)}/pullrequests/${n}?api-version=7.1`).catch(() => null)) as P | null
    const c = whoOf(g?.createdBy)
    const me = await identity(h, host.org)
    return g && c && me ? { mine: same(me, c), auto: g.autoCompleteSetBy !== undefined && g.autoCompleteSetBy !== null } : null
  }
  const pr = (p: P, n: number) => { const k = String(n); if (!prs.has(k)) prs.set(k, prRead(p, n).catch(() => null)); return prs.get(k)! }
  const prWhy = async (p: P, n: number): Promise<string | null> => {
    const o = own.pr
    const [org, repo] = host.kind === 'github' ? [host.owner, host.repo] : [host.org, host.repo]
    if (o && o.how !== REVIEW_HOW && o.id === n && o.host === host.kind && lc(o.org) === lc(org) && lc(o.repo) === lc(repo) && (host.kind === 'github' || lc(o.project) === lc(host.project))) return null
    const f = await pr(p, n)
    return !f ? `who created PR ${n} could not be read` : f.mine ? null : `PR ${n} is neither ${thread}'s own nor created by you`
  }
  const wiWhy = async (id: number): Promise<string | null> => {
    if (host.kind !== 'azure' || !(id > 0)) return 'the work item is not known yet'
    if (own.items.includes(id) || (await isCreatedBy(h, thread, host.org, host.project, id))) return null
    if (own.workItem === id && (await ownTask(h, { workItem: { org: host.org, project: host.project, id }, thread })).ok) return null
    const me = await identity(h, host.org)
    const g = (await rd.az('GET', `https://dev.azure.com/${enc(host.org)}/${enc(host.project)}/_apis/wit/workitems/${id}?fields=System.CreatedBy&api-version=7.1`).catch(() => null)) as { fields?: P } | null
    const c = whoOf(g?.fields?.['System.CreatedBy'])
    return !me || !c ? `who created work item ${id} could not be read` : same(me, c) ? null : `work item ${id} is neither ${thread}'s own nor created by you`
  }
  for (const { kind: k, params: p } of items) {
    const gh = k.startsWith('gh-')
    if (gh !== (host.kind === 'github')) return "the target is not in the thread's own project"
    if (host.kind === 'github' ? lc(p.repo) !== lc(`${host.owner}/${host.repo}`) : lc(p.org) !== lc(host.org) || lc(p.project) !== lc(host.project) || (p.repo !== undefined && lc(p.repo) !== lc(host.repo))) return "the target is not in the thread's own project and repository"
    for (const t of textsOf(p)) { const w = textWhy(t); if (w) return w }
    const f = { ...p, ...(p.fields && typeof p.fields === 'object' ? (p.fields as P) : {}) }
    for (const [key, v] of Object.entries(f)) if (/assignedto$/i.test(key) && v) {
      const me = host.kind === 'azure' ? await identity(h, host.org) : null
      if (!me || ![me.unique, me.id].includes(lc(v))) return 'it assigns the work item to someone else'
    }
    let why: string | null = null
    if (k === 'ado-pipeline-run' || k === 'gh-workflow-run') {
      const extra = Object.keys(p).filter(x => p[x] !== undefined && !RUN_KEYS.includes(x))
      if (extra.length) return `a run with ${extra.join(', ')} is always asked`
      if (!(await ownBranch(h, thread, gh ? p.ref : p.branch))) return "the run is not on the thread's own branch"
      if (host.kind === 'azure') { // the pipeline's own repository: a project has pipelines of other repositories too
        const d = (await rd.az('GET', `https://dev.azure.com/${enc(host.org)}/${enc(host.project)}/_apis/build/definitions/${Number(p.pipeline)}?api-version=7.1`).catch(() => null)) as { repository?: { name?: unknown; type?: unknown } } | null
        if (lc(d?.repository?.type) !== 'tfsgit' || lc(d?.repository?.name) !== lc(host.repo)) return "the pipeline is not known to belong to the thread's own repository"
      }
    } else if (k === 'ado-workitem-create') {
      if (p.parent !== undefined && Number(p.parent) !== own.source) why = await wiWhy(Number(p.parent))
      for (const l of Array.isArray(p.links) ? (p.links as { pr?: unknown }[]) : []) why ??= await prWhy(p, Number(l?.pr))
    } else {
      if (p.pr !== undefined) why = await prWhy(p, Number(p.pr))
      if (k.startsWith('ado-workitem-')) why ??= await wiWhy(Number(p.id))
      if (k === 'ado-pr-workitem-link') why ??= await wiWhy(Number(p.workitem))
      if (k === 'ado-workitem-relation') why ??= await wiWhy(Number(p.target))
    }
    if (why) return why
    // closing a thread can be the last thing a PR with auto-complete waits for: it would merge
    if (k === 'gh-pr-thread-resolve' || (p.status !== undefined && !STAYS_OPEN.includes(String(p.status)))) {
      const a = await pr(p, Number(p.pr))
      if (!a) return `whether PR ${Number(p.pr)} has auto-complete on could not be read`
      if (a.auto) return `PR ${Number(p.pr)} has auto-complete on: closing a thread may merge it`
    }
    if (k === 'gh-pr-thread-resolve' && !(await verifyThread(h, String(p.repo), Number(p.pr), String(p.thread)))) return 'the review thread is not known to belong to this PR'
  }
  return null
}
