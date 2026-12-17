// 1.0.56: a RULES PR (the rules-pr skill: learned rules proposed as a PR on the project's own CLAUDE.md files) is ALWAYS a draft and has NO work item (none created, none linked, no id in the branch).
// How it is recognised: `lean_rules pr-plan` run with `repo` = a worktree whose branch is `rules/<yyyy-mm-dd>[-slug]` writes a signed marker INTO THE PLAN RECORD
// (<project>/rules-pr/plan-*.json, field `rulesPr` {branch, sig}); a branch is a rules PR only with such a marker (the name alone is not enough to force anything,
// it only exempts the branch-name rule from asking for a work item id: branchname.ts RULES_BRANCH). No tool field is added.
import { homeDir } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { projectDir } from './rules'
import { readRegistry } from './worktreereg'

export const RULES_BRANCH = /^rules\/\d{4}-\d{2}-\d{2}(?:-[a-z0-9]+)*$/
export const RULES_PR_NOTE = 'rules PR: always a draft, with no work item (none created, none linked, no id in the branch name)'
export const RULES_PR_REFUSE = 'a rules PR has no work item: it is never created, linked or moved for it (rules-pr skill); refused'
const text = (project: string, branch: string) => `rulesPr\n${project}\n${branch}`

// -> the marker for the plan record, or null when `branch` is not a rules branch by its name
export async function rulesMarker(h: Host, project: string, branch: string): Promise<{ branch: string; sig: string } | null> {
  if (!RULES_BRANCH.test(branch)) return null
  const sig = await macOf(h, text(project, branch), true)
  return sig ? { branch, sig } : null
}

export async function isRulesPr(h: Host, project: string, branches: string[]): Promise<boolean> {
  const want = new Set(branches.filter(b => RULES_BRANCH.test(b)))
  if (!want.size) return false
  const dir = `${projectDir(await homeDir(h), project)}/rules-pr`
  const files = (await h.fs.list(dir).catch(() => [])).filter(f => f.kind !== 'dir' && /^plan-.*\.json$/.test(f.name))
  for (const f of files) {
    let rp: { branch?: unknown; sig?: unknown } | undefined
    try { rp = JSON.parse(String(await h.fs.read(`${dir}/${f.name}`)))?.rulesPr } catch { continue }
    if (!rp || typeof rp.branch !== 'string' || typeof rp.sig !== 'string' || !want.has(rp.branch)) continue
    if ((await macOf(h, text(project, rp.branch), false).catch(() => '')) === rp.sig) return true
  }
  return false
}

// a thread whose registered worktree is on a (marked) rules branch is a rules-PR thread
export async function rulesThread(h: Host, thread: string): Promise<boolean> {
  const home = await homeDir(h)
  const { reg } = await readRegistry(h, home)
  for (const [k, e] of Object.entries(reg)) {
    if (!e || e.thread !== thread || typeof e.branch !== 'string') continue
    const project = k.split('/')[0] ?? ''
    if (project && (await isRulesPr(h, project, [e.branch]))) return true
  }
  return false
}
