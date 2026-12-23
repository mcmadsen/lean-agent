// 1.0.36: the two places under ~/.lean-agent a thread's worker MAY write although the rest of the lean home is lean-agent's own state (guard.ts leanStateDenial):
//   * a FEEDBACK DRAFT: a NEW *.md / *.txt file directly inside ~/.lean-agent/feedback-drafts (the export reads that folder: "Drafts not exported before"). Write only,
//     never over an existing file, never a delete, no subfolder, a safe plain name, at most DRAFT_BYTES. (A thread's own Write is not judged here: orchestrate.ts inLean lets it write
//     anything under the lean home but the settings, grants, approvals and review records.)
//   * a PROJECT RULES file: an existing or new *.md directly inside ~/.lean-agent/<project>/rules (content the user asked for, not state), when the brief of the worker or of its thread names
//     that exact path, or the thread is a review-learn / compare thread. The size caps and the lint are untouched
// Pure text helpers: no host, no file reads (the guard supplies the briefs and the "exists" fact).
export const DRAFT_BYTES = 256 * 1024
export const DRAFT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(md|txt)$/
// top-level folders of the lean home that are not a project (a rules folder inside them is not a project's rules)
const NOT_PROJECT = new Set(['scripts', 'threads', 'worktrees', 'logs', 'memory', 'output', 'desk', 'bin', 'recipes', 'legacy-0.45', 'feedback-drafts', 'handovers', 'global', 'compare', 'feedback-export', 'library', 'review', 'reviews', 'reports', 'readers'])
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const RULE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\.md$/

// rel: the path below the lean home, starting with "/" (already resolved: no .. and no symlink)
export const draftTarget = (rel: string): string | null => {
  const m = /^\/feedback-drafts\/([^/]+)$/.exec(rel)
  return m && DRAFT_NAME.test(m[1]!) && !m[1]!.includes('..') ? m[1]! : null
}
// the text for a refused draft write, or null when the write may go ahead (tool: Write only)
export function draftRefusal(rel: string, tool: string, exists: boolean, bytes: number | null): string | null {
  const inFolder = /^\/feedback-drafts(\/|$)/.test(rel)
  if (!inFolder) return null
  const name = draftTarget(rel)
  if (!name) return `a feedback draft is a plain file name of letters, digits, . _ - ending in .md or .txt, directly in ~/.lean-agent/feedback-drafts (no subfolder, not hidden, no ..)`
  if (tool !== 'Write') return `a draft is created with Write only (${tool} changes an existing file; a draft is never edited)`
  if (exists) return `${name} already exists in ~/.lean-agent/feedback-drafts: a draft is never overwritten, pick another name (a date and a slug)`
  if (bytes !== null && bytes > DRAFT_BYTES) return `the draft is ${bytes} bytes: a feedback draft is at most ${DRAFT_BYTES} bytes`
  return null
}
// `/<project>/rules/<name>.md` below the lean home, else null
export function rulesTarget(rel: string): { project: string; file: string } | null {
  const m = /^\/([^/]+)\/rules\/([^/]+)$/.exec(rel)
  if (!m || !SLUG.test(m[1]!) || NOT_PROJECT.has(m[1]!) || !RULE_NAME.test(m[2]!) || m[2]!.includes('..')) return null
  return { project: m[1]!, file: m[2]! }
}
// the project rule files (absolute or ~/ paths) a brief names, exactly: `<anything>/<project>/rules/<name>.md`
export function rulePathsIn(brief: unknown): string[] {
  const t = typeof brief === 'string' ? brief : ''
  const found = [...t.matchAll(/(?:^|[\s`'"(=:,])((?:~|\/)[\w.@+\-/]*\/\.lean-agent\/[A-Za-z0-9][\w.-]*\/rules\/[A-Za-z0-9_][\w.-]*\.md)(?![\w/-]|\.\w)/g)].map(m => m[1]!)
  return [...new Set(found)].slice(0, 12)
}
// a review-learn or compare thread: its brief names the skill (the thread skill starts it with "Run lean-agent:review-learn for <project> ...")
// (anchored to the start of the brief: "do not run review-learn" further down is not it)
const startsWith = (brief: unknown, names: string): boolean => new RegExp(`^\\s*(?:#[^\\n]*\\n\\s*)?(?:run\\s+)?/?lean-agent:(?:${names})\\b`, 'i').test(typeof brief === 'string' ? brief.slice(0, 400) : '')
export const learnsRules = (brief: unknown): boolean => startsWith(brief, 'review-learn|compare')
// (for the approve-all mark, approveallrun.ts, any naming of the skill counts: a mark too many only asks)
export const learnsReviews = (text: unknown): boolean => startsWith(text, 'review-learn') || (typeof text === 'string' && /\blean-agent:review-learn\b/i.test(text))
// does one of the briefs' named paths (each ~/ or absolute, normalised by the caller) equal the file's absolute path
export const namesPath = (named: readonly string[], abs: string, home: string): boolean =>
  named.some(p => (p.startsWith('~/') ? `${home}/${p.slice(2)}` : p) === abs)
