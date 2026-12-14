// 1.0.52: `since` and "is this sha green?", by script (no model, no plan). Before, a `since` that did not resolve (the head itself, not an ancestor, an unknown name)
// fell back to the whole range without a word, the plan described the whole range even for a delta, and nothing answered "does this sha have a green record" cheaply.
import type { Host } from './state'
import { pushReview, readReview } from './reviews'
import { refOk } from './reviewprep'

export type Git = (...a: string[]) => Promise<{ exitCode: number; stdout: string } | null>
const s8 = (s: string): string => s.slice(0, 8)

// the commit `since` names (a full or short sha, a branch, a tag) when it is a strict ancestor of the head; else the reason (no silent whole range)
export async function checkSince(git: Git, since: string, head: string, mb?: string): Promise<{ sha: string } | { why: string; nothing?: boolean }> {
  const name = JSON.stringify(since.slice(0, 60))
  if (!refOk(since)) return { why: `since ${name} is not a sha, branch or tag name` }
  const r = await git('rev-parse', '--verify', '--end-of-options', `${since}^{commit}`)
  const sha = r && r.exitCode === 0 ? r.stdout.trim() : ''
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return { why: `since ${name} is not a commit this checkout knows (a sha, branch or tag): no delta was planned and no full range either; check the name, or prepare without since for the whole range` }
  if (sha === head) return { why: `since ${name} is the head ${s8(head)} itself: nothing to review since it (no diff, no reviewers). To see whether it is green: lean_review action status with sha`, nothing: true }
  if ((await git('merge-base', '--is-ancestor', sha, head))?.exitCode !== 0) return { why: `since ${name} (${s8(sha)}) is not an ancestor of the head ${s8(head)} (the branch was rebased or amended, or it is another line of history): no delta can start there, and no full range was planned in its place. Name an ancestor of the head that was reviewed, or prepare without since for the whole range` }
  if (mb && (sha === mb || (await git('merge-base', '--is-ancestor', mb, sha))?.exitCode !== 0)) return { why: `since ${name} (${s8(sha)}) is ${sha === mb ? 'the merge base' : 'older than the merge base'} ${s8(mb)}: since..head would be the whole range or more. Name a commit of this branch that was reviewed, or prepare without since` }
  return { sha }
}

// the newest stored green (usable by the push gate for `head`) among the shas this tool recorded (newest first) that is an ancestor of the head: the start of the cheapest honest delta
export async function nearestGreen(h: Host, project: string, head: string, stored: string[], git: Git, dir?: string): Promise<{ sha: string; covers?: string } | null> {
  for (const sha of stored.slice(0, 8)) {
    if (sha === head) continue
    const rec = await readReview(h, project, sha).catch(() => null)
    if (!rec || !rec.green || rec.mode === 'external' || rec.level === 'light') continue
    if ((await git('merge-base', '--is-ancestor', sha, head))?.exitCode !== 0) continue
    const gate = await pushReview(h, project, sha, dir).catch(() => null)
    if (gate?.ok) return { sha, covers: gate.covers }
  }
  return null
}

// `lean_review status`: the records that cover a sha, and whether the push gate would pass for `head`. Deterministic, no model, no plan.
export async function statusText(h: Host, project: string, o: { sha: string; head: string; dir?: string; git: Git; stored: string[] }): Promise<string> {
  const { sha, head, git } = o
  const rec = await readReview(h, project, sha).catch(() => null)
  const out: string[] = []
  if (!rec) {
    const known = o.stored.includes(sha)
    out.push(`no stored record for ${sha} (${project}). A green reported in a thread's text or a reviewer's JSON is NOT a record and never counts for the push gate.`)
    out.push(`why, by the usual causes: ${known ? 'the sha was prepared but its verdict never reached lean_review record (or the record failed its signature check)' : 'it was never prepared or recorded here'}; the record was made for another sha (an amend or rebase changes the sha: ask for the new head); the call used a short sha (record needs the full 40 characters) or another project.`)
    out.push('what writes one: lean_review record with sha = the full head sha, base, and the reviewer JSON (green: true); the reply says "review recorded (green)" or why not.')
  } else {
    const f = rec.findings?.length ?? 0
    out.push(`record for ${sha}: ${rec.green ? 'signed GREEN (the gate line below decides)' : 'NOT green'}${rec.mode === 'external' ? ' (external: never counts)' : ''}, ${rec.level ?? 'full'}, effort ${rec.effort ?? 'unknown'}, model ${rec.model || 'unknown'}, ${rec.passes ?? 1} pass${(rec.passes ?? 1) === 1 ? '' : 'es'}, ${f} finding${f === 1 ? '' : 's'}`)
    out.push(rec.from ? `delta review from ${s8(rec.from)} (merge base ${rec.mb ? s8(rec.mb) : 'unknown'}): counts only as a gap-free chain to a whole-range green` : `${rec.mb ? `whole range from merge base ${s8(rec.mb)}` : 'whole range (merge base not recorded)'}: ${rec.green ? 'yes' : 'no'}`)
  }
  const gate = await pushReview(h, project, head, o.dir).catch(() => null)
  out.push(`push gate for ${head === sha ? 'this sha' : `head ${s8(head)}`}: ${gate === null ? 'no green record, closed' : gate.ok ? `OPEN${gate.covers ? ` (covers ${gate.covers})` : ''}` : `closed: ${gate.text}`}`)
  const near = gate?.ok ? null : await nearestGreen(h, project, head, o.stored, git, o.dir)
  if (near) out.push(`cheaper than a full review: lean_review prepare with since: ${near.sha} reviews only ${s8(near.sha)}..${s8(head)}`)
  const others: string[] = []
  for (const s of o.stored.filter(x => x !== sha).slice(0, 5)) {
    const r = await readReview(h, project, s).catch(() => null)
    const rel = (await git('merge-base', '--is-ancestor', s, sha))?.exitCode === 0 ? 'ancestor' : (await git('merge-base', '--is-ancestor', sha, s))?.exitCode === 0 ? 'descendant' : 'not in its history'
    others.push(`${s8(s)} ${r ? (r.green ? 'green' : 'not green') : 'prepared, no record'} (${rel})`)
  }
  if (others.length) out.push(`other stored reviews of ${project}: ${others.join('; ')}`)
  return out.join('\n')
}
