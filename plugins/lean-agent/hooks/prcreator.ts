// WHO CREATED A PR (1.0.41): read from the forge, never from a thread's record of the PR (thread.json `pr.how` says how the desk came to the PR: its own push, the `pr` the
// user passed, "you started a review for it"; it says nothing about who wrote it). The mod never approves the user's OWN PR: "own" is the PR's creator being the identity the az /
// gh login belongs to. READS only, the same door as every other forge read (deskactions.ts readerOf); the identity of an Azure DevOps token is owntask.ts `identity` (cached per org).
//   Azure DevOps   GET {org}/{project}/_apis/git/repositories/{repo}/pullrequests/{n} -> createdBy, compared with connectionData authenticatedUser (id / uniqueName)
//   GitHub         gh api repos/{repo}/pulls/{n} -> user.login, compared with gh api user -> login
// A read that fails is never a guess: the answer says why it could not be read.
import type { Host } from './state'
import { readerOf } from './deskactions'
import { pause } from './pause'
import { identity, same, whoOf } from './owntask'
import type { Who } from './owntask'

export type PrTarget = { forge: 'azure'; org: string; project: string; repo: string; pr: number } | { forge: 'github'; repo: string; pr: number }
export type Creator = { ok: true; name: string; mine: boolean } | { ok: false; why: string }
const enc = encodeURIComponent
const azUrl = (t: Extract<PrTarget, { forge: 'azure' }>) => `https://dev.azure.com/${enc(t.org)}/${enc(t.project)}/_apis/git/repositories/${enc(t.repo)}/pullrequests/${t.pr}?api-version=7.1`

// the creator of the PR as the forge names it: { name, who } (Azure DevOps: the createdBy identity; GitHub: the login), or why it could not be read
type Author = { name: string; who?: Who } | { why: string }
async function authorOf(h: Host, t: PrTarget): Promise<Author> {
  const rd = readerOf(h)
  if (t.forge === 'azure') {
    const g = (await rd.az('GET', azUrl(t)).catch(() => null)) as { createdBy?: unknown } | null
    if (!g || typeof g !== 'object') return { why: `PR ${t.pr} could not be read (no network, no right, or no such PR)` }
    const c = whoOf(g.createdBy)
    return c ? { name: c.name, who: c } : { why: `PR ${t.pr} was read but names no creator` }
  }
  const info = (await rd.gh(`repos/${t.repo}/pulls/${t.pr}`).catch(() => null)) as { user?: { login?: unknown } } | null
  const login = info?.user?.login
  return typeof login === 'string' && login ? { name: login } : { why: `PR ${t.pr} could not be read (no gh login, no network, or no such PR)` }
}

// the creator of the PR and whether that is the signed-in user
export async function prCreator(h: Host, t: PrTarget): Promise<Creator> {
  if (t.forge === 'azure') {
    const who = await identity(h, t.org)
    if (!who) return { ok: false, why: 'the az login could not be read (no az login, or no network)' }
    const a = await authorOf(h, t)
    return 'why' in a ? { ok: false, why: a.why } : { ok: true, name: a.name, mine: same(who, a.who!) }
  }
  const a = await authorOf(h, t)
  if ('why' in a) return { ok: false, why: a.why }
  const me = ((await readerOf(h).gh('user').catch(() => null)) as { login?: unknown } | null)?.login
  if (typeof me !== 'string' || !me) return { ok: false, why: 'the gh login could not be read (no gh login, or no network)' }
  return { ok: true, name: a.name, mine: me.toLowerCase() === a.name.toLowerCase() }
}

// the NAME of the creator for the line the desk shows when a review thread starts: ONE bounded read (a few seconds), kept for the session; null when it cannot be read
// (the line then omits the name). Never the identity, never a guess.
const names = new Map<string, string>()
export const resetPrCreator = (): void => names.clear()
const BOUND_MS = 8000
export async function creatorName(h: Host, t: PrTarget): Promise<string | null> {
  const key = t.forge === 'azure' ? `azure/${t.org}/${t.project}/${t.repo}#${t.pr}`.toLowerCase() : `github/${t.repo}#${t.pr}`.toLowerCase()
  const kept = names.get(key)
  if (kept) return kept
  // the bound is a `sleep` process (pause.ts), never $.clock.sleep (the tool hook's own time is budgeted); a host that cannot run one: the read's own timeout bounds it
  const bound: Promise<null> = pause(h, BOUND_MS).then(ok => (ok ? null : new Promise<null>(() => undefined)))
  const read = authorOf(h, t).then(a => ('name' in a ? a.name : null), () => null)
  const name = await Promise.race([read, bound])
  if (name) names.set(key, name)
  return name
}
