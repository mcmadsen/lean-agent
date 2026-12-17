// 1.0.57: a merge-only sync (main merged into develop, nothing written by hand) is not reviewed as new code. By git, no model: every commit
// on the range's first-parent line is a two-parent merge whose other parent is already on a remote branch, every merge but the head equals
// git's own auto-merge (`git merge-tree --write-tree`, git 2.38+), and the review covers only the head's difference from its auto-merge (the
// hand-resolved hunks). A finding on other changed lines of the range is a follow-up: recorded and listed, never blocking.
import type { Prep } from './reviewprep'
import { insideChange } from './reviewchange'

type Git = (...a: string[]) => Promise<{ exitCode: number; stdout: string } | null>
export type Sync = { merges: string[]; auto: string; from: string[] }
const MAX_MERGES = 20
const out = async (git: Git, ...a: string[]): Promise<string | null> => { const r = await git(...a); return r && r.exitCode === 0 ? r.stdout.trim() : null }

// a Sync, a string (why a range of merges is still reviewed whole), or null (not a merge-only range). `branch` (the work's own branch) is
// required: without it there is no sync. Each merged-in parent must be on a remote copy of an integration branch: the base, the remote's
// default branch, main, master or develop (never just any pushed branch, never the branch's own remote copy)
export async function syncOf(git: Git, mb: string, head: string, branch = '', base = ''): Promise<Sync | string | null> {
  if (!branch) return null
  const dflt = ((await out(git, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD')) ?? '').replace(/^refs\/remotes\/[^/]+\//, '')
  const targets = new Set(['main', 'master', 'develop', dflt, base.replace(/^(refs\/remotes\/|refs\/heads\/)/, '').replace(/^origin\//, '')].filter(Boolean))
  targets.delete(branch)
  const list = await out(git, 'rev-list', '--first-parent', '--parents', `${mb}..${head}`)
  if (!list) return null
  const rows = list.split('\n').map(l => l.trim().split(/\s+/))
  if (!rows.length || rows.some(r => r.length < 3) || rows[0]![0] !== head) return null
  if (rows.length > MAX_MERGES) return `merge-only range of ${rows.length} merges (more than ${MAX_MERGES}): reviewed as new code`
  if (rows.some(r => r.length > 3)) return 'an octopus merge in the range: reviewed as new code'
  const from = new Set<string>()
  let auto = ''
  for (const [m, p1, p2] of rows as [string, string, string][]) {
    const refs = ((await out(git, 'for-each-ref', '--contains', p2, '--format=%(refname:short)', 'refs/remotes/')) ?? '').split('\n').filter(r => r.includes('/') && !r.endsWith(`/${branch}`) && targets.has(r.slice(r.indexOf('/') + 1)))
    if (!refs.length) return `merge ${m.slice(0, 8)} brings in ${p2.slice(0, 8)}, which is on no remote integration branch (${[...targets].join(', ')}): reviewed as new code`
    from.add(refs.find(r => /\/(main|master|develop)$/.test(r)) ?? refs[0]!)
    const t = await git('merge-tree', '--write-tree', '--no-messages', p1, p2)
    const tree = t && (t.exitCode === 0 || t.exitCode === 1) ? t.stdout.trim().split('\n')[0]!.trim() : ''
    if (!/^[0-9a-f]{40,64}$/.test(tree)) return 'git merge-tree --write-tree failed (it needs git 2.38 or newer): the merge is reviewed as new code'
    if (m === head) { auto = tree; continue }
    if (tree !== (await out(git, 'rev-parse', `${m}^{tree}`))) return `the earlier merge ${m.slice(0, 8)} was resolved by hand: the range is reviewed as new code`
  }
  return { merges: rows.map(r => r[0]!), auto, from: [...from].slice(0, 3) }
}

type F = { path: string; line: number }
// the findings on changed lines of the whole range that are not on a hand-resolved line: the follow-ups
export function followupsOf<T extends F>(findings: T[], hand: Pick<Prep, 'changed' | 'hunks'>, full: Pick<Prep, 'changed' | 'hunks'>, context = 0): T[] {
  return findings.filter(f => !insideChange(f.path ?? '', f.line, hand, context) && insideChange(f.path ?? '', f.line, full, context))
}
export const syncText = (s: Sync, files: number): string =>
  `MERGE-ONLY SYNC: the range is ${s.merges.length} merge commit${s.merges.length === 1 ? '' : 's'} of code already on ${s.from.join(', ')} (no commit of its own on the first-parent line). Only what was resolved by hand is reviewed: the changed lines below are the difference between git's own auto-merge (git merge-tree) and the head (${files} file${files === 1 ? '' : 's'}). A finding about merged code is a follow-up: recorded and listed, it does not block the push gate.`
