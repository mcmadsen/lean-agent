// The rules PR extends what a repo already has (rulespr.ts uses this): which file owns the code a learned rule is about, where a new
// file may go, and which learned lines are worth a team file at all. Everything here is deterministic and pure (data in, data out):
// no model, no read of the repo. A model only judges what is left when the thread writes the lines.
import { globRe, pathsIn } from './rules'
import { similar } from './reviewlessons'
import type { Lesson } from './reviewlessons'

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
export const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const under = (d: string, scope: string) => scope === '' || d === scope || d.startsWith(`${scope}/`)

// ---- the map of the repo's own setup ---------------------------------------------------------------------------------------------------
export type MapKind = 'claude' | 'agents' | 'local' | 'rule' | 'skill' | 'agent' | 'command' | 'doc'
export type MapEntry = { path: string; kind: MapKind; paths: string[]; tokens: number; tracked: boolean; links: string[]; via: string }
export const isRulePath = (p: string) => /(^|\/)\.claude\/rules\//.test(p)
// which kind of setup file a path is, or null (a plain file)
export function mapKindOf(p: string): MapKind | null {
  if (p.startsWith('.git/') || p.includes('node_modules/') || /(^|\/)\.claude\/rules\/lean-agent\//.test(p)) return null // (the synced copies of lean-agent's own rules are not the team's)
  const b = base(p)
  if (b === 'CLAUDE.md') return 'claude'
  if (b === 'CLAUDE.local.md') return 'local'
  if (b === 'AGENTS.md') return 'agents'
  if (!p.endsWith('.md')) return null
  if (isRulePath(p)) return 'rule'
  const m = /(?:^|\/)\.claude\/(skills|agents|commands)\//.exec(p)
  return m ? (m[1] === 'skills' ? 'skill' : m[1] === 'agents' ? 'agent' : 'command') : null
}
// the files a markdown file points to: `](./x.md)`, `](../docs/y.md#part)` and `@docs/z.md` imports, resolved against its folder
export function linksOf(file: string, text: string): string[] {
  const out = new Set<string>()
  const add = (raw: string) => {
    const t = raw.trim().replace(/[#?].*$/, '').replace(/^<|>$/g, '')
    if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t) || !/\.md$/i.test(t)) return
    const parts = (t.startsWith('/') ? t.slice(1) : `${dirOf(file)}/${t}`).split('/')
    const res: string[] = []
    for (const s of parts) { if (s === '' || s === '.') continue; if (s === '..') { if (!res.length) return; res.pop() } else res.push(s) }
    out.add(res.join('/'))
  }
  for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) add(m[1]!)
  for (const m of text.matchAll(/^\s*@(\S+\.md)\s*$/gm)) add(m[1]!)
  return [...out].sort()
}

// ---- globs: does one cover the other -------------------------------------------------------------------------------------------------------
export const fixedDir = (g: string): string => {
  const fixed = g.replace(/[*?[{].*$/, '')
  return fixed.endsWith('/') ? fixed.slice(0, -1) : dirOf(fixed)
}
const sample = (g: string) => g.replace(/\{([^,}]*)[^}]*\}/g, '$1').replace(/\*\*\//g, 'x/').replace(/\*\*/g, 'x/x').replace(/\*/g, 'x').replace(/\?/g, 'x')
export const globCovers = (owner: string, g: string): boolean => owner === g || globRe(owner).test(sample(g))
export function commonOf(dirs: string[]): string {
  if (!dirs.length) return ''
  const segs = dirs.map(d => (d ? d.split('/') : []))
  const first = segs[0]!
  let n = 0
  while (n < first.length && segs.every(s => s[n] === first[n])) n++
  return first.slice(0, n).join('/')
}
export const areaOf = (globs: string[]): string => commonOf(globs.map(fixedDir))

// ---- the owner of a learned rule -------------------------------------------------------------------------------------------------------------
export type Owner = { file: string; kind: 'rule' | 'claude' | 'doc' | 'root' | 'new'; exists: boolean; paths: string[]; load: 'always' | 'scoped' | 'none'; why: string; index: string | null; newReason: string }
const INDEX = /^(readme|index|_index|overview)\.md$/i
const scopeDirOf = (e: MapEntry) => { const d = dirOf(e.path); return base(d) === '.claude' ? dirOf(d) : d }
// the folders that hold the repo's rule files: '' is the root `.claude/rules`, `area` is `area/.claude/rules`
export function rulesDirs(map: MapEntry[]): Set<string> {
  const out = new Set<string>()
  for (const e of map) if (e.kind === 'rule' && e.tracked) { const m = /^(?:(.*)\/)?\.claude\/rules\//.exec(e.path); if (m) out.add(m[1] ?? '') }
  return out
}
// where a NEW rule file goes: the repo's own folder for the area (nearest `.claude/rules` at or above it), else the way the repo keeps its
// rules (beside the area when it keeps them per area), never a folder scheme the repo does not use. null: the repo has no rule folder at all
export function placeNew(map: MapEntry[], area: string, name: string): { path: string; reason: string } | null {
  const dirs = rulesDirs(map)
  if (!dirs.size) return null
  const at = (d: string) => `${d ? `${d}/` : ''}.claude/rules/${name}`
  for (let d = area; ; d = dirOf(d)) {
    if (dirs.has(d)) return { path: at(d), reason: `${d ? `${d}/` : 'the root '}.claude/rules is the folder this repo uses for ${area || 'the repo'}` }
    if (!d) break
  }
  const nested = [...dirs].filter(d => d !== '')
  return nested.length ? { path: at(area), reason: `the repo keeps its rules per area (${nested.slice(0, 2).join(', ')}${nested.length > 2 ? ', ...' : ''}), none covers ${area || 'the repo'}` } : { path: at(''), reason: 'the repo keeps its rules in the root .claude/rules' }
}
export function indexOf(map: MapEntry[], texts: Map<string, string>, file: string): string | null {
  const d = dirOf(file)
  const name = base(file)
  for (const e of map) {
    if (e.path === file || dirOf(e.path) !== d || !e.tracked || !INDEX.test(base(e.path))) continue
    const t = texts.get(e.path) ?? ''
    const listed = [...t.matchAll(/\]\(([^)\s]+)\)/g)].filter(m => /\.md\b/.test(m[1]!)).length
    if (t.includes(name) || listed >= 2) return e.path // it names this file, or it is a list of the folder's files
  }
  return null
}
// the order of the field report: the rule file whose `paths:` covers the code, the nearest nested CLAUDE.md, a doc one of them links,
// only then a new file (in the repo's own folder); a rule with no paths belongs to the root CLAUDE.md
export function chooseOwner(map: MapEntry[], texts: Map<string, string>, rule: { name: string; paths: string[] }): Owner {
  const mk = (file: string, kind: Owner['kind'], exists: boolean, paths: string[], load: Owner['load'], why: string, newReason = ''): Owner => ({ file, kind, exists, paths, load, why, index: kind === 'rule' || kind === 'new' ? indexOf(map, texts, file) : null, newReason })
  const ed = map.filter(e => e.tracked)
  const root = ed.find(e => e.path === 'CLAUDE.md')
  if (!rule.paths.length) return mk('CLAUDE.md', 'root', !!root, [], 'always', 'a rule with no paths belongs to the root CLAUDE.md')
  const area = areaOf(rule.paths)
  const depth = (g: string) => fixedDir(g).split('/').filter(Boolean).length
  const covering = ed.filter(e => e.kind === 'rule' && e.paths.length && rule.paths.every(g => e.paths.some(o => globCovers(o, g))))
    .sort((a, b) => Math.max(...b.paths.map(depth)) - Math.max(...a.paths.map(depth)) || a.path.length - b.path.length || a.path.localeCompare(b.path))
  if (covering[0]) return mk(covering[0].path, 'rule', true, covering[0].paths, 'scoped', `its paths (${covering[0].paths.join(', ')}) already cover ${rule.paths.join(', ')}`)
  if (area) {
    const nested = ed.filter(e => e.kind === 'claude' && scopeDirOf(e) !== '' && under(area, scopeDirOf(e))).sort((a, b) => scopeDirOf(b).length - scopeDirOf(a).length || a.path.localeCompare(b.path))
    if (nested[0]) return mk(nested[0].path, 'claude', true, [`${scopeDirOf(nested[0])}/**`], 'scoped', `the nearest CLAUDE.md above ${area}`)
    const linked = new Set(map.flatMap(e => e.links))
    const docs = ed.filter(e => e.kind === 'doc' && linked.has(e.path) && dirOf(e.path) !== '' && (under(dirOf(e.path), area) || under(area, dirOf(e.path)))).sort((a, b) => dirOf(b.path).length - dirOf(a.path).length || a.path.localeCompare(b.path))
    if (docs[0]) return mk(docs[0].path, 'doc', true, [], 'none', `a doc linked from the repo's Claude files, next to ${area}`)
  }
  const spot = placeNew(map, area, rule.name)
  if (spot) return mk(spot.path, 'new', false, rule.paths, 'scoped', `no file owns ${rule.paths.join(', ')}`, `no rule file covers ${rule.paths.join(', ')}, no CLAUDE.md sits above ${area || 'it'}, no linked doc; ${spot.reason}`)
  if (root) return mk('CLAUDE.md', 'root', true, [], 'always', 'the repo has no rule folder: the root CLAUDE.md is its only place for rules')
  return mk(`.claude/rules/${rule.name}`, 'new', false, rule.paths, 'scoped', 'the repo has no Claude files', 'the repo has no CLAUDE.md and no rule file')
}

// ---- evidence and the "needed?" gate ----------------------------------------------------------------------------------------------------------
export type Evidence = 'code fact' | 'user correction' | 'review comment' | 'one-off session lesson'
// advice about one person's way of working: not for a team file
const SESSION: [RegExp, string][] = [
  [/\b(?:my|your|the author'?s|own|local) (?:clone|checkout|fork|copy of the repo)\b|\bin (?:a|your|each|every) (?:clone|checkout)\b/i, 'advice about the author\'s own clone'],
  [/\bworktrees?\b/i, 'worktree advice'],
  [/\b(?:zsh|bash|fish|shell|terminal|tmux)\b.{0,40}\b(?:alias|profile|history|habit|startup|config)\b|\.zshrc|\.bashrc|\balias(?:es)?\b/i, 'a shell habit'],
  [/\b(?:claude code|claude|the assistant|an? (?:ai|llm) (?:agent|assistant)|sub-?agents?|toolsearch|slash command)\b|\b(?:the )?(?:read|grep|glob|edit|bash|write) tool\b/i, 'tool use'],
  [/\b(?:currently|at the moment|right now|for now|today)\b.{0,50}\b(?:broken|fails?|failing|bugg?y|crash(?:es)?|flaky|regress\w*|wrong)\b|\b(?:known|current) (?:bug|issue)\b|\b(?:todo|fixme)\b/i, 'a note about a current bug (report it as a bug)'],
]
export const sessionNote = (t: string): string => SESSION.find(([re]) => re.test(t))?.[1] ?? ''
const STRONG = /\b(?:must|never|only|do not|don'?t|doesn'?t|cannot|can'?t|shouldn'?t|silent(?:ly)?|fail(?:s|ed|ure)?|break(?:s)?|broken|otherwise|unless|in sync|instead of|or the|double|race|stale|forbidden|banned|deprecated|out of sync|lost|corrupt\w*|overwrit\w+)\b/i
const WEAK = /\b(?:before|after|always|requires?|required|avoid|without|not|else|together|every|each|whenever|ensure|make sure|decided|agreed|prefer|should|keep)\b/i
export const hasTrap = (t: string) => STRONG.test(t)
const CORRECTION = /\b(?:correct(?:ed|ion)|the user (?:said|asked|wants?|prefers?)|users? (?:said|asked|prefers?)|was told|told (?:to|not to)|reviewers? (?:asked|wanted|said)|not what (?:was|they) (?:asked|wanted))\b/i
export function evidenceOf(text: string, lessons: Lesson[]): { tag: Evidence; from: string } {
  if (sessionNote(text)) return { tag: 'one-off session lesson', from: '' }
  if (CORRECTION.test(text)) return { tag: 'user correction', from: '' }
  const l = lessons.find(x => !x.dropped && x.family !== 'shared-helpers' && similar(text, x.text, 0.5))
  if (l) return { tag: 'review comment', from: `lesson #${l.id}` }
  return { tag: 'code fact', from: '' }
}
const RUNNER = /^(?:npm|npx|pnpm|yarn|bun|make|cargo|go|pytest|python3?|uv|poetry|pip|mvn|gradle|dotnet|bundle|rake|just|task|node|deno|tsc|docker|git)\b/
const VERB = /^(?:run|use|build|test|lint|format|install|start|execute|call|invoke|deploy|compile|type-?check|launch|serve)\b/i
// why a code-fact line is not worth a team file (a model finds it by reading the edited file and its manifest), or ''
export function notNeeded(text: string): string {
  const strong = STRONG.test(text)
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map(m => m[1]!.trim())
  const plain = text.replace(/`[^`\n]*`/g, ' ')
  if (!strong) {
    if (VERB.test(text) && spans.some(s => RUNNER.test(s))) return 'a restated command (the manifest shows it)'
    if (spans.length === 1 && RUNNER.test(spans[0]!) && plain.replace(/[^A-Za-z]+/g, ' ').trim().split(/\s+/).filter(Boolean).length <= 6) return 'a restated command (the manifest shows it)'
    if (/(?:\bv?\d+\.\d+(?:\.\d+)?\b|\bversion \d+\b|\b(?:node|python|java|go|ruby|php|rust|dotnet) ?>?=? ?\d+\b)/i.test(plain)) return 'a version (the manifest shows it)'
    const files = new Set([...pathsIn(plain), ...spans.filter(s => /\.\w{1,6}$/.test(s) || s.includes('/'))])
    if (files.size >= 3) return 'a file list (the tree shows it)'
    if (!WEAK.test(text)) return 'describes the code (reading the file shows it)'
  }
  return ''
}
export type LineVerdict = { decision: 'keep' | 'drop'; why: string; evidence: Evidence; from: string }
// the gate for a line that is not a duplicate, not stale and not unsafe: F (evidence) and D, E (the needed? test) of the field report
export function gate(text: string, lessons: Lesson[]): LineVerdict {
  const e = evidenceOf(text, lessons)
  const note = sessionNote(text)
  if (note) return { decision: 'drop', why: `session note: ${note}`, evidence: e.tag, from: '' }
  if (e.tag === 'user correction' || e.tag === 'review comment') return { decision: 'keep', why: `${e.tag}${e.from ? ` (${e.from})` : ''}`, evidence: e.tag, from: e.from }
  const n = notNeeded(text)
  return n ? { decision: 'drop', why: `not needed: ${n}`, evidence: e.tag, from: '' } : { decision: 'keep', why: 'a rule or trap the code does not show', evidence: e.tag, from: '' }
}
