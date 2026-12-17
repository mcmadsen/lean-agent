// 1.0.52: a branch is named from its work item: <type>/<work item id>-<short slug> (type feature / bugfix / hotfix). Script only, no model.
// `checkBranch` judges a name against the project's policy (config branches.*), says WHY it fails (thread-id shaped t<N>-..., no type, no id,
// bad type or slug) and, when a work item id is known, suggests the right name. `branchPolicy` reads the policy; `branchNote` is the
// warning a "ready to push" answer and the desk's push carry. Nothing here pushes, renames or creates a work item.
import { homeDir, leanDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { RULES_BRANCH } from './rulesbranch'

export type BranchPolicy = { check: 'off' | 'warn' | 'ask'; pattern: string; types: string[]; requireId: boolean }
export const DEFAULT_PATTERN = '<type>/<id>-<slug>'
export const DEFAULT_TYPES = ['feature', 'bugfix', 'hotfix']
export const DEFAULT_POLICY: BranchPolicy = { check: 'off', pattern: DEFAULT_PATTERN, types: DEFAULT_TYPES, requireId: true }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const THREAD_ID = /^t\d+-/i
const ID = '(?:[A-Za-z][A-Za-z0-9]*-)?\\d+'
const SLUG = '[a-z0-9][a-z0-9-]*'

const pick = (cfg: any, key: string): unknown => {
  const [a = '', b = ''] = key.split('.')
  return cfg?.[key] !== undefined ? cfg[key] : cfg?.[a] && typeof cfg[a] === 'object' ? cfg[a][b] : undefined
}

export function policyOf(cfg: unknown): BranchPolicy {
  const c = pick(cfg, 'branches.check')
  const p = pick(cfg, 'branches.pattern')
  const ty = pick(cfg, 'branches.types')
  const r = pick(cfg, 'branches.requireId')
  const types = Array.isArray(ty) ? ty.filter((x): x is string => typeof x === 'string' && /^[a-z][a-z0-9-]*$/i.test(x)) : []
  return {
    check: c === 'off' || c === 'ask' || c === 'warn' ? c : DEFAULT_POLICY.check,
    pattern: typeof p === 'string' && p.includes('<slug>') ? p : DEFAULT_PATTERN,
    types: types.length ? types : DEFAULT_TYPES,
    requireId: typeof r === 'boolean' ? r : true,
  }
}

export async function branchPolicy(h: Host): Promise<BranchPolicy> {
  const cfg = await readJson<unknown>(h, `${leanDir(await homeDir(h))}/config.json`, null).catch(() => null)
  return policyOf(cfg)
}

export const slugOf = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')

function regexOf(p: BranchPolicy): RegExp {
  const optId = !p.requireId
  let src = esc(p.pattern)
  src = src.replace(esc('<type>'), `(?:${p.types.map(esc).join('|')})`).replace(esc('<slug>'), SLUG)
  src = optId ? src.replace(new RegExp(`${esc('<id>')}[-_.]?`), `(?:${ID}-)?`) : src.replace(esc('<id>'), ID)
  return new RegExp(`^${src}$`) // case-sensitive: the types, the slug and the pattern's own letters are lowercase unless the config spells them otherwise
}

export type BranchCheck = { ok: boolean; reasons: string[]; suggest?: string }

// the type a suggestion uses: the one already there (when allowed), else bugfix / hotfix from a word of the name, else the first allowed one
function typeFor(name: string, p: BranchPolicy): string {
  const first = (name.split('/')[0] ?? '').toLowerCase()
  const has = (t: string) => p.types.find(x => x.toLowerCase() === t)
  const have = p.types.find(x => x.toLowerCase() === first)
  if (name.includes('/') && have) return have
  const alias: Record<string, string> = { fix: 'bugfix', bug: 'bugfix', bugfix: 'bugfix', hotfix: 'hotfix', feat: 'feature', feature: 'feature' }
  const a = alias[first]
  if (name.includes('/') && a && has(a)) return has(a)!
  if (/(^|[-_/])(hotfix)([-_]|$)/.test(name) && has('hotfix')) return has('hotfix')!
  if (/(^|[-_/])(fix|bug|bugfix|upgrade|bump|security)([-_]|$)/.test(name) && has('bugfix')) return has('bugfix')!
  return has('feature') ?? p.types[0] ?? 'feature'
}

export function suggestBranch(name: string, p: BranchPolicy, workItem: number | string): string {
  const type = typeFor(name, p)
  let rest = name.includes('/') ? name.slice(name.indexOf('/') + 1) : name
  if (!name.includes('/') || !p.types.some(x => x.toLowerCase() === (name.split('/')[0] ?? '').toLowerCase())) rest = name.replace(/^[A-Za-z]+\//, '')
  rest = rest.replace(THREAD_ID, '').replace(new RegExp(`^${ID}[-_]`, 'i'), '')
  const slug = slugOf(rest) || 'change'
  return p.pattern.replace('<type>', type).replace('<id>', String(workItem)).replace('<slug>', slug)
}

export function checkBranch(name: string, policy: BranchPolicy, i: { workItem?: number | string | null } = {}): BranchCheck {
  const p = policy
  if (p.check === 'off') return { ok: true, reasons: [] }
  const n = String(name ?? '').trim()
  if (regexOf(p).test(n) || RULES_BRANCH.test(n)) return { ok: true, reasons: [] } // a rules PR's branch (rules/<date>-<slug>) never asks for a work item id (rulesbranch.ts)
  const reasons: string[] = []
  if (THREAD_ID.test(n)) reasons.push('the name is built from the thread id (t<N>-...), not from a work item')
  const slash = n.indexOf('/')
  if (slash < 0) reasons.push(`no type prefix (${p.types.join(' / ')})`)
  else if (!p.types.includes(n.slice(0, slash))) {
    const t = p.types.find(x => x.toLowerCase() === n.slice(0, slash).toLowerCase())
    reasons.push(t ? `the type "${n.slice(0, slash)}" must be written "${t}" (the match is case-sensitive)` : `the type "${n.slice(0, slash)}" is not one of ${p.types.join(' / ')}`)
  }
  const afterType = slash >= 0 ? n.slice(slash + 1) : n
  if (p.requireId && !new RegExp(`^${ID}-`, 'i').test(afterType)) reasons.push('no work item id after the type')
  if (!reasons.length) reasons.push(`it does not match ${p.pattern} (lowercase slug of a-z, 0-9 and -)`)
  const wi = i.workItem
  const out: BranchCheck = { ok: false, reasons }
  if (wi !== undefined && wi !== null && String(wi) !== '') out.suggest = suggestBranch(n, p, wi)
  return out
}

export async function workItemOf(h: Host, thread: string): Promise<number | null> {
  const t = await readJson<{ workItem?: { id?: unknown } }>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, {}).catch(() => ({}) as { workItem?: { id?: unknown } })
  const id = Number(t.workItem?.id)
  return Number.isInteger(id) && id > 0 ? id : null
}

// the sentence a report or a push result carries; null when the name is fine or the policy is off
export function branchNote(name: string, policy: BranchPolicy, i: { workItem?: number | string | null; hasPr?: boolean }): string | null {
  const c = checkBranch(name, policy, i)
  if (c.ok) return null
  const why = c.reasons.join('; ')
  if (i.hasPr) return `BRANCH NAME: ${name} breaks the project's branch rule (${policy.pattern}): ${why}. It already has an open PR, so it cannot be renamed; nothing to do but keep the next branch right.`
  const fix = c.suggest
    ? `Rename it before the first push: git branch -m ${name} ${c.suggest}.`
    : `No work item is known: ask the desk for one first (lean_report action ado-workitem-create, the user approves it), then name the branch ${policy.pattern} from it.`
  return `BRANCH NAME: ${name} breaks the project's branch rule (${policy.pattern}): ${why}. ${fix}`
}

// the thread's own open PR (thread.json pr, not a review of someone else's): its branch can no longer be renamed
export async function ownsPr(h: Host, thread: string): Promise<boolean> {
  const t = await readJson<{ pr?: { how?: unknown } | null }>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, {}).catch(() => ({}) as { pr?: { how?: unknown } | null })
  return !!t.pr && typeof t.pr === 'object' && t.pr.how !== 'you started a review for it'
}
