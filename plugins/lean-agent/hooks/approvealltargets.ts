// WHOSE target a write under the approve-all window has, and what its text could make a bot do (approveallrun.ts asks here at every send).
// Everything is read now, from the forge and the thread's record; what cannot be read is asked. null = covered, else why the user is asked.
import { homeDir, leanDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { readerOf } from './deskactions'
import { remoteOf, verifyThread } from './deskwrites'
import { REVIEW_HOW, lintText, ownRefs } from './ownpr'
import { identity, ownTask, same, whoOf } from './owntask'
import { isCreatedBy } from './wilimits'
import { DEFAULT_PUSH_DENY, PROTECTED, guardedBy } from './guard'
import { refOf } from './pipelinerun'
import { parseOrigin } from './prhost'
import type { PrHost } from './prhost'
import { markerOf } from './reviewkind'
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

// ---- the projects' remotes, pinned into the window's signed record when it opens: a remote changed since then is asked
type Proj = { path?: unknown; guards?: { 'push-deny'?: unknown } }
export const hostKey = (o: PrHost): string => (o.kind === 'github' ? `github/${o.owner}/${o.repo}` : o.kind === 'azure' ? `azure/${o.org}/${o.project}/${o.repo}` : '').toLowerCase()
const projects = async (h: Host): Promise<Record<string, Proj>> => (await readJson<Record<string, Proj> | null>(h, `${leanDir(await homeDir(h))}/projects.json`, null).catch(() => null)) ?? {}
const git = async (h: Host, dir: string, ...a: string[]): Promise<string | null> => {
  const r = await h.process.run(['git', '-C', dir, ...a], { timeoutMs: 20_000, env: { GIT_TERMINAL_PROMPT: '0' } }).catch(() => null)
  return r && r.exitCode === 0 ? String(r.stdout).trim() : null
}
export async function originPins(h: Host): Promise<Record<string, string>> {
  const all = await Promise.all(Object.entries(await projects(h)).map(async ([name, p]) => [name, typeof p?.path === 'string' && p.path ? hostKey(parseOrigin((await git(h, p.path, 'remote', 'get-url', 'origin')) ?? '')) : ''] as const))
  return Object.fromEntries(all.filter(([, k]) => k).sort(([a], [b]) => (a < b ? -1 : 1)))
}

type Pr = { mine: boolean; auto: boolean }
const RUN_KEYS = ['org', 'project', 'repo', 'pipeline', 'pipelineName', 'branch', 'workflow', 'ref']
const STAYS_OPEN = ['active', 'pending']
// what the thread owns, and the checks of one PR, work item and branch; a string = why nothing can be told
async function lookup(h: Host, thread: string, pins: Record<string, string>) {
  const host = await remoteOf(h, thread)
  if (typeof host === 'string' || (host.kind !== 'azure' && host.kind !== 'github')) return "the remote of the thread's project could not be read"
  const name = String((await readJson<{ project?: unknown } | null>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, null).catch(() => null))?.project ?? '')
  if (!Object.hasOwn(pins, name) || pins[name] !== hostKey(host)) return "the remote of the thread's project is not the one of when the window started"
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
  const autoWhy = async (p: P, n: number): Promise<string | null> => {
    const a = await pr(p, n)
    return !a ? `whether PR ${n} has auto-complete on could not be read` : a.auto ? `PR ${n} has auto-complete on: this may merge it` : null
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
  // the thread's own branch: not protected, denied or the default one, checked out in a linked worktree of the project (git's own list, not the registry
  // alone). Every open PR of it is the thread's or the user's, without auto-complete: a push or a green run would merge it. The number of open PRs, or why not
  const branch = async (b: string): Promise<number | string> => {
    const pj = (await projects(h))[name]
    const path = typeof pj?.path === 'string' ? pj.path : ''
    const deny = pj?.guards?.['push-deny']
    if (PROTECTED.test(b) || guardedBy(b, Array.isArray(deny) ? deny.filter((x): x is string => typeof x === 'string') : DEFAULT_PUSH_DENY)) return `${b} is a protected branch`
    const deflt = (await git(h, path, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'))?.replace(/^origin\//, '') || /^ref:\s*refs\/heads\/(\S+)\s+HEAD\b/m.exec((await git(h, path, 'ls-remote', '--symref', 'origin', 'HEAD')) ?? '')?.[1]
    if (!deflt || deflt === b) return `${b} is the default branch, or that could not be read`
    const reg = await readJson<Record<string, { thread?: unknown; branch?: unknown; path?: unknown }> | null>(h, `${leanDir(await homeDir(h))}/worktrees.json`, null).catch(() => null)
    const mine = Object.values(reg && typeof reg === 'object' ? reg : {}).filter(w => w?.thread === thread && w.branch === b).map(w => w.path)
    const linked = ((await git(h, path, 'worktree', 'list', '--porcelain')) ?? '').split('\n\n').slice(1).map(x => x.split('\n')).filter(x => x.includes(`branch refs/heads/${b}`)).map(x => x[0]!.replace(/^worktree /, ''))
    if (!linked.some(x => mine.includes(x))) return `${b} is not checked out in a worktree of ${thread}`
    const l = host.kind === 'github' ? await rd.gh(`repos/${host.owner}/${host.repo}/pulls?state=open&per_page=100&head=${enc(`${host.owner}:${b}`)}`).catch(() => null)
      : ((await rd.az('GET', `https://dev.azure.com/${enc(host.org)}/${enc(host.project)}/_apis/git/repositories/${enc(host.repo)}/pullrequests?searchCriteria.status=active&searchCriteria.sourceRefName=${enc(`refs/heads/${b}`)}&api-version=7.1`).catch(() => null)) as { value?: unknown } | null)?.value
    if (!Array.isArray(l)) return `the open PRs of ${b} could not be read`
    for (const x of l as { number?: unknown; pullRequestId?: unknown }[]) {
      const n = Number(host.kind === 'github' ? x?.number : x?.pullRequestId)
      const why = (await prWhy({ repo: `${host.kind === 'github' ? `${host.owner}/` : ''}${host.repo}` }, n)) ?? (await autoWhy({ repo: `${host.kind === 'github' ? `${host.owner}/` : ''}${host.repo}` }, n))
      if (why) return why
    }
    return l.length
  }
  return { host, own, rd, prWhy, wiWhy, autoWhy, branch }
}

export async function targetWhy(h: Host, thread: string, kind: string, params: P, pins: Record<string, string>): Promise<string | null> {
  const items = kind === 'batch' ? (params.items as { kind: string; params: P }[]) : [{ kind, params }]
  const o = await lookup(h, thread, pins)
  if (typeof o === 'string') return o
  const { host, own, rd, prWhy, wiWhy, autoWhy, branch } = o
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
      const b = /^refs\/heads\/(.+)$/.exec(refOf(gh ? p.ref : p.branch) ?? '')?.[1]
      const n = b ? await branch(b) : 'the run names no branch'
      if (typeof n === 'string') return n
      if (host.kind === 'azure') { // the pipeline's own repository: a project has pipelines of other repositories too
        const d = (await rd.az('GET', `https://dev.azure.com/${enc(host.org)}/${enc(host.project)}/_apis/build/definitions/${Number(p.pipeline)}?api-version=7.1`).catch(() => null)) as { repository?: { name?: unknown; type?: unknown } } | null
        if (lc(d?.repository?.type) !== 'tfsgit' || lc(d?.repository?.name) !== lc(host.repo)) return "the pipeline is not known to belong to the thread's own repository"
      }
    } else if (k === 'ado-workitem-create') {
      if (p.parent !== undefined && Number(p.parent) !== own.source) why = await wiWhy(Number(p.parent))
      for (const l of Array.isArray(p.links) ? (p.links as { pr?: unknown }[]) : []) why ??= (await prWhy(p, Number(l?.pr))) ?? (await autoWhy(p, Number(l?.pr)))
    } else {
      if (p.pr !== undefined) why = await prWhy(p, Number(p.pr))
      if (k.startsWith('ado-workitem-')) why ??= await wiWhy(Number(p.id))
      if (k === 'ado-pr-workitem-link') why ??= await wiWhy(Number(p.workitem))
      if (k === 'ado-workitem-relation') why ??= await wiWhy(Number(p.target))
    }
    if (why) return why
    // a closed thread or a linked work item can be the last thing a PR with auto-complete waits for: it would merge
    if (k === 'gh-pr-thread-resolve' || k === 'ado-pr-workitem-link' || (p.status !== undefined && !STAYS_OPEN.includes(String(p.status)))) {
      why = await autoWhy(p, Number(p.pr))
      if (why) return why
    }
    if (k === 'gh-pr-thread-resolve' && !(await verifyThread(h, String(p.repo), Number(p.pr), String(p.thread)))) return 'the review thread is not known to belong to this PR'
  }
  return null
}

// the desk's push (approveallrun.ts pushAllowed): no review thread; the branch as above; it is new on the remote or has such a PR; and the one URL git
// would push to (pushurl, pushRemote and insteadOf included) is the pinned repository
export async function pushWhy(h: Host, thread: string, pins: Record<string, string>, at: { dir: string; branch: string; remote: string }): Promise<string | null> {
  const o = await lookup(h, thread, pins)
  if (typeof o === 'string') return o
  if (o.own.pr?.how === REVIEW_HOW || (await markerOf(h, thread))) return `${thread} is a review thread`
  const url = await git(h, at.dir, 'remote', 'get-url', '--push', '--all', at.remote)
  if (!url || url.includes('\n') || hostKey(parseOrigin(url)) !== hostKey(o.host)) return "the push would not go to the project's own repository only"
  const n = await o.branch(at.branch)
  if (typeof n === 'string') return n
  if (n) return null
  const there = await git(h, at.dir, 'ls-remote', '--heads', url, `refs/heads/${at.branch}`)
  return there === '' ? null : `${at.branch} is on the remote already and has no open PR, or that could not be read`
}
