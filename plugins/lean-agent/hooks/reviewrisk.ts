// How a change is reviewed (sonnet, once or twice) and whether it needs a cheap search-only second opinion first (0.45's classify_risk,
// choose_review_model and second_opinion, ported). Pure functions over the diff text and the prep: no model decides this.
import type { Prep } from './reviewprep'
import { isTestPath } from './reviewprep'
import { effortRank } from './reviewask'
import type { AskEffort } from './reviewask'

export const LARGE_REVIEW_LINES = 800
const SECURITY = new Set(['auth', 'authn', 'authz', 'authenticate', 'authentication', 'authorize', 'authorization', 'token', 'tokens', 'crypto', 'cryptography', 'secret', 'secrets', 'password', 'passwords', 'permission', 'permissions', 'cert', 'certs', 'certificate', 'sign', 'signed', 'signing', 'signature', 'encrypt', 'encrypted', 'encryption', 'sanitize', 'sanitise', 'sanitizer', 'csp', 'cors'])
const CONCURRENCY = new Set(['race', 'concurrent', 'concurrency', 'mutex', 'lock', 'semaphore', 'timeout', 'interval', 'timer', 'debounce', 'throttle', 'logout', 'login', 'session', 'migrate', 'migration', 'schema', 'sync', 'async', 'queue', 'queued', 'retry', 'cache', 'transaction', 'webhook', 'cron', 'pending', 'inflight', 'promise', 'mutation'])
// path signals of a change users or other code can observe
const PATHS: [string, RegExp][] = [
  ['UI strings', /(^|\/)(locales?|i18n|l10n|translations?|lang|strings)(\/|\.|$)|\.(resx|po|xlf|arb)$/i],
  ['UI', /\.(xaml|axaml|storyboard|tsx|jsx|vue|svelte|html|cshtml|razor)$|(^|\/)(ui|views?|screens?|pages)\//i],
  ['migration/schema/storage', /migrat|(^|\/)schema|\.sql$|(^|\/)(models?|entities)\.|(^|\/)storage|\.prisma$/i],
  ['public API', /openapi|swagger|\.proto$|\.graphql$|(^|\/)(routes?|routing|controllers?|endpoints?|protocol)(\/|\.)/i],
  ['config format', /(^|\/)(appsettings[^/]*|settings|config)\.[a-z]+$|\.(toml|ini|env)$|\.config\.[a-z]+$/i],
]
const isDocs = (f: string) => {
  const parts = f.split('/')
  if (parts.slice(0, -1).includes('prompts') || parts.slice(0, -1).includes('templates')) return false
  return f.endsWith('.md') || f.startsWith('docs/')
}

// reasons the change deserves the stronger model; [] = an ordinary change
export function classifyRisk(prep: Prep, diff: string): string[] {
  const names = prep.changed
  const lines = diff.split('\n').filter(l => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l))
  const tokens = new Set((`${names.join(' ')}\n${lines.join('\n')}`.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g) ?? []).map(t => t.toLowerCase()))
  const why: string[] = []
  const sec = [...tokens].filter(t => SECURITY.has(t)).sort()
  if (sec.length) why.push(`security-sensitive: ${sec.slice(0, 3).join(', ')}`)
  const hits = [...tokens].filter(t => CONCURRENCY.has(t)).sort()
  if (hits.length >= 3) why.push(`concurrency/state: ${hits.slice(0, 5).join(', ')}`)
  const code = names.filter(n => !isDocs(n) && !isTestPath(n))
  for (const [reason, re] of PATHS) if (code.some(n => re.test(n))) why.push(reason)
  const gone = prep.exports.filter(e => e.kind === 'removed' && !e.name.startsWith('_'))
  if (gone.length) why.push(`removes public symbols: ${gone.slice(0, 3).map(e => e.name).join(', ')}`)
  if (prep.lines >= LARGE_REVIEW_LINES) why.push(`large diff, ${prep.lines} lines`)
  else if (names.length >= 15) why.push(`large (${names.length} files)`)
  return why
}

// The reviewer is ALWAYS sonnet (the user's decision: opus is the expensive model and needs their approval, expensive.ts). A high-risk diff
// (classifyRisk: security, concurrency, migrations/schema/storage, UI strings/locales, public API, config formats, removed public symbols,
// ~800+ lines) gets TWO independent sonnet passes whose results are merged (reviewmerge.ts); a re-review and a docs/tests-only diff one.
// { model, runs, why }. `config` (config.json review.model, unless 'auto') and `asked` (a model the brief names) are what is WANTED: an
// expensive one is used only when the caller finds it approved (reviewtool.ts asks the store), else the sonnet rules below apply.
export type ReviewChoice = { model: string; runs: 1 | 2; why: string }
export function requiredRuns(prep: Prep, diff: string, rereview = false): { runs: 1 | 2; why: string } {
  if (rereview) return { runs: 1, why: 're-review' }
  if (docsTestsOnly(prep)) return { runs: 1, why: 'docs/tests only' }
  const why = classifyRisk(prep, diff)
  if (why.length) return { runs: 2, why: `risk: ${why.slice(0, 4).join(', ')}` }
  return { runs: 1, why: `${prep.lines} lines, no sensitive paths` }
}
export function wantedModel(opts: { config?: unknown; asked?: unknown } = {}): { model: string; why: string } | null {
  if (typeof opts.asked === 'string' && opts.asked.trim() && opts.asked.trim() !== 'auto') return { model: opts.asked.trim(), why: 'the brief asks for it' }
  if (typeof opts.config === 'string' && opts.config.trim() && opts.config.trim() !== 'auto') return { model: opts.config.trim(), why: 'config.json review.model' }
  return null
}
export function chooseModel(prep: Prep, diff: string, opts: { rereview?: boolean; config?: unknown; asked?: unknown } = {}): ReviewChoice {
  const want = wantedModel(opts)
  if (want) return { model: want.model, runs: 1, why: want.why }
  const r = requiredRuns(prep, diff, opts.rereview)
  return { model: 'sonnet', runs: r.runs, why: r.why }
}

// The reviewer's effort (config.json review.effort: auto (the default) | low | medium | high). auto follows the SIZE and the RISK of the change
// (autoEffort, the table below). A review about to be PUSHED is never lowered (`pushBound`: the push gate needs high effort, reviews.ts
// pushReview). `says` is '' at high; below high it is the phrase the reviewer's one summary line carries, so a thin review is never taken for a full one.
//
//   area review (diff above BIG_FILES / BIG_LINES)      -> high
//   risk unknown (nothing changed listed, lists cut)    -> high
//   any classifyRisk reason (security, concurrency, ...) -> high   (small or large)
//   light risk, large (> SMALL_FILES files, > SMALL_LINES lines or > SMALL_BYTES of diff) -> high
//   light risk, small (docs/tests-only counts as light)  -> medium
export const SMALL_FILES = 8
export const SMALL_LINES = 200
export const SMALL_BYTES = 30_000
export type EffortSize = { files: number; lines: number; bytes: number; risk: string[] | null; area: boolean }
export function autoEffort(s: EffortSize): { effort: 'medium' | 'high'; why: string } {
  if (s.area) return { effort: 'high', why: 'area review of a very large diff' }
  if (s.risk === null) return { effort: 'high', why: 'risk unknown' }
  if (s.risk.length) return { effort: 'high', why: `risk: ${s.risk.slice(0, 2).join(', ')}` }
  if (s.files > SMALL_FILES || s.lines > SMALL_LINES || s.bytes > SMALL_BYTES) return { effort: 'high', why: 'large change' }
  return { effort: 'medium', why: 'small change, light risk' }
}
// `pass`: the effort must be named on the reviewer's Agent call (the agent file says high): an ask, or a config of xhigh / max (1.0.52)
export type EffortChoice = { effort: AskEffort; why: string; says: string; pass?: true }
const docsTestsOnly = (prep: Prep): boolean => prep.changed.length > 0 && prep.changed.every(n => isDocs(n) || isTestPath(n))
const NOT_GATE = 'this review does not open the push gate'
const lowered = (effort: 'low' | 'medium', why: string): EffortChoice => ({ effort, why, says: `reviewed at ${effort} effort (${why}); ${NOT_GATE}` })
// 1.0.52: `asked` = the effort the user asked for this one review (reviewask.ts): it beats config and the push-bound rule, both ways ("exactly that effort"); below high it says
// it does not open the push gate. A config of xhigh / max (review.effort) is never lowered by the push-bound rule either.
export function chooseEffort(prep: Prep, diff: string, config?: unknown, opts: { pushBound?: boolean; area?: boolean; asked?: AskEffort } = {}): EffortChoice {
  const c = typeof config === 'string' ? config.trim().toLowerCase() : ''
  if (opts.asked) return effortRank(opts.asked) >= effortRank('high') ? { effort: opts.asked, why: 'asked by the user', says: '', pass: true } : { ...lowered(opts.asked as 'low' | 'medium', 'asked by the user'), pass: true }
  if (c === 'xhigh' || c === 'max') return { effort: c, why: `review.effort ${c}`, says: '', pass: true }
  if (opts.pushBound) return { effort: 'high', why: 'push-bound review', says: '' }
  if (c === 'high') return { effort: 'high', why: 'review.effort high', says: '' }
  if (c === 'low' || c === 'medium') return lowered(c, `review.effort ${c}`)
  const unknown = !prep.changed.length || prep.truncated === true
  const a = autoEffort({ files: prep.changed.length, lines: prep.lines, bytes: diff.length, risk: unknown ? null : docsTestsOnly(prep) ? [] : classifyRisk(prep, diff), area: opts.area === true })
  return a.effort === 'medium' ? lowered('medium', `review.effort auto, ${a.why}`) : { effort: 'high', why: `review.effort auto, ${a.why}`, says: '' }
}

// a new abstraction or a big diff: a cheap search-only reuse pass first (needs something new to look for)
export function wantSecondOpinion(prep: Prep): boolean {
  if (!prep.symbols.length && !prep.files.length) return false
  return prep.symbols.length >= 3 || prep.files.length >= 2 || prep.changed.length >= 12
}
