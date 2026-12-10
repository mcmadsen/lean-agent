// CHANGE THE TARGET BRANCH OF A PR (1.0.51): ado-pr-update {target}. REST: PATCH pullRequests/{pr} with {targetRefName: "refs/heads/<name>"} (az repos pr update has no
// --target-branch; the desk sends the REST call like every other ado-pr-update). A bigger change than a title: it is asked EVERY time, never covered by a grant (deskwrites.ts coverOf),
// and it is read first: when the request is made the PR is read (open? what is its target now?) and the branch is looked up on the remote, before anything is shown to the user.
//   - the name is a plain branch name (push.ts nameOk: no leading dash, no .., no refspec syntax, no refs/ prefix); nothing is stripped or rewritten, a name with spaces around is refused
//   - the PR must be active; a target equal to the current one is a plain no-op message (nothing is shown)
//   - the branch must exist (GET refs?filter=heads/<name>): a missing one is refused; when that read fails, Azure DevOps reports it on the write instead
//   - `targetFrom` is the target as the desk READ it (a thread's own value is never believed): the plan text and the question show "targetFrom -> target"
import type { Params } from './deskactions'

// the rule of push.ts nameOk (kept in step with it; not imported: push.ts reaches deskactions.ts again, a cycle)
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/
const nameOk = (n: string) => BRANCH.test(n) && !n.includes('..') && !n.includes('//') && !n.endsWith('/') && !n.endsWith('.lock') && !n.startsWith('refs/')

export const TARGET_KEYS = ['target', 'targetFrom']
export type AzRead = (url: string) => Promise<unknown | null> // readerOf(h).az('GET', url): the parsed JSON, or null
type Out = { params: Params } | { error: string } | { noop: string }

const enc = encodeURIComponent
const plain = (o: unknown): o is Record<string, unknown> => !!o && typeof o === 'object' && !Array.isArray(o)
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/
const BRANCH_TEXT = 'target must be a plain branch name (letters, digits, . _ - /; no leading dash, no .., no refs/ prefix, no spaces)'
export const targetOk = (v: unknown): v is string => typeof v === 'string' && nameOk(v) // (no trim: a name with a space around it is not valid)
const short = (ref: unknown): string => (typeof ref === 'string' ? ref.replace(/^refs\/heads\//, '') : '')

// Before the request is made. Returns the params with `targetFrom` set to what was read, or the refusal, or the no-op text. A request without target passes untouched
// (checkReview refuses a stray targetFrom).
export async function readTarget(read: AzRead, p: Params): Promise<Out> {
  if (p.target === undefined) return { params: p }
  if (!targetOk(p.target)) return { error: `action ado-pr-update: ${BRANCH_TEXT}` }
  const org = typeof p.org === 'string' ? p.org.trim() : ''
  const project = typeof p.project === 'string' ? p.project.trim() : ''
  const repo = typeof p.repo === 'string' ? p.repo.trim() : ''
  const pr = typeof p.pr === 'number' ? p.pr : typeof p.pr === 'string' && /^\d{1,9}$/.test(p.pr.trim()) ? Number(p.pr.trim()) : 0
  if (!NAME.test(org) || !NAME.test(project) || !NAME.test(repo) || !(pr > 0)) return { error: 'action ado-pr-update: org, project and repo must be names and pr a number (the PR could not be read): nothing was shown to the user' } // (the same name rule as deskactions.ts)
  const repoUrl = `https://dev.azure.com/${enc(org)}/${enc(project)}/_apis/git/repositories/${enc(repo)}`
  const o = await read(`${repoUrl}/pullRequests/${pr}?api-version=7.1`).catch(() => null)
  if (!plain(o) || typeof o.targetRefName !== 'string' || typeof o.status !== 'string') return { error: `action ado-pr-update: could not read PR ${pr} of ${repo} (no such PR, no Azure DevOps login or no network): nothing was shown to the user; try again` }
  if (o.status !== 'active') return { error: `action ado-pr-update: PR ${pr} is ${o.status}, not open: the target branch of an open PR only can be changed. Nothing was shown to the user` }
  const from = short(o.targetRefName)
  if (!targetOk(from)) return { error: `action ado-pr-update: the current target of PR ${pr} (${JSON.stringify(String(o.targetRefName).slice(0, 80))}) is not a plain branch name: the user changes it by hand` }
  if (from === p.target) return { noop: `PR ${pr} already targets ${from}: nothing to change, nothing was shown to the user (leave target out to change only the other fields)` }
  const refs = await read(`${repoUrl}/refs?filter=${enc(`heads/${p.target}`)}&api-version=7.1`).catch(() => null)
  if (plain(refs) && Array.isArray(refs.value) && !refs.value.some(r => plain(r) && r.name === `refs/heads/${p.target}`)) return { error: `action ado-pr-update: the branch ${p.target} does not exist in ${repo}: nothing was shown to the user. Push it first or name another target` }
  // (when the refs read failed Azure DevOps answers on the write: an unknown target is refused there)
  return { params: { ...p, targetFrom: from } }
}
