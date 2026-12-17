// The review LESSON STORE: the learned review checklist ("things human reviewers caught that an automated review missed") and the list of
// existing shared helpers ("reuse these before adding new code with the same job"), per project, outside rules/*.md on purpose: 0.45
// kept hundreds of such lines in two cards (review-checklist, shared-helpers), the rule caps (25 lines / 2000 chars) cannot hold them, and a
// review wants the lines that fit THIS change, not all of them. One JSON line per lesson in ~/.lean-agent/<project>/review-lessons.jsonl.
//   - import: the 0.45 layouts (library/<project>/cards.json, <project>/review-learned.json with its `_lessons` registry, the batch log, the
//     learned-threads list) are copied to legacy-0.45/lessons-<project>/ and their live lines imported once (idempotent, originals stay);
//   - selection (scripts over models): reviewLessons() picks, deterministically and without a model, the lines whose paths/globs match the
//     changed files, whose helper symbol occurs in the diff, or whose keywords occur in the diff / goal, grouped by topic and capped;
//   - learning: learnLessons / removeLesson / undoLessons / verifyLessons keep the store (the 25-line rule cap does not apply: its own cap).
import { appendJsonl, atomicWrite, homeDir, leanDir, mkdirp, readJson, readJsonl } from './state'
import type { Host } from './state'
import { globProblem, globRe, projectDir, slugOk } from './rules'
import { withFolderLock } from './folderlock'
import { readConfig } from './budget'
import { countsLine, lastFetchCounts } from './prhost'

export type Family = 'review-checklist' | 'shared-helpers'
export const FAMILIES: Family[] = ['review-checklist', 'shared-helpers']
export type Lesson = { id: number; family: Family; topic: string; text: string; paths: string[]; keywords: string[]; source: string; added: string; broad?: boolean; batch?: string; dropped?: string; droppedWhy?: string }

export const DEFAULT_TOKENS = 3200 // about 4 cards of 800 tokens, what 0.45 offered a review (config.json review.lessonTokens)
export const TOPIC_TOKENS = 800
export const MAX_LESSONS = 1500 // live lines in one project's store (config.json review.lessonMax)
export const MAX_LINE = 400
export const MAX_NEAR_HELPERS = 12
export const MAX_DIFF_CHARS = 60_000
export const REUSE_RULE = 'Before accepting new code that detects, parses or normalises something, search the repo for an existing helper and name it; if one exists, ask for it to be reused instead of a second implementation.'

const LEGACY = 'legacy-0.45'
export const lessonFile = (home: string, project: string) => `${projectDir(home, project)}/review-lessons.jsonl`
const metaFile = (home: string, project: string) => `${projectDir(home, project)}/review-lessons-meta.json`
const batchFile = (home: string, project: string) => `${projectDir(home, project)}/review-lessons-batches.json`
const logFile = (home: string) => `${leanDir(home)}/logs/review-lessons.jsonl`
const lockOf = (home: string, project: string) => `${projectDir(home, project)}/.lessons-lock`
const asObj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as any) : {})
const tok = (s: string) => Math.ceil(s.length / 4)
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// ---- text -> topic, paths, keywords -------------------------------------------------------------------------------------
// topic: ported from 0.45 (keywords in the line, a regex on a changed path)
const TOPICS: Record<string, [RegExp | null, RegExp | null]> = {
  security: [/\b(security|auth\w*|token|secrets?|password|credential\w*|permission\w*|sanitiz\w*|escap\w*|injection|csrf|xss|encrypt\w*)\b/g, /auth|security|secret|crypt|permission/],
  'cache-sync': [/\b(cache[sd]?|caching|sync\w*|stale|invalidat\w*|refresh\w*|race|locks?|locking|concurren\w*|queues?|retry|retries)\b/g, /cache|sync|queue|lock/],
  tests: [/\b(tests?|specs?|fixtures?|mocks?|assert\w*|coverage|pytest|unittest|jest)\b/g, /(^|\/)(tests?|__tests__|spec)(\/|$)|test_|_test\.|\.spec\.|\.test\./],
  docs: [/\b(docs?|documentation|readme|changelog|comments?|docstrings?|release notes)\b/g, /\.(md|rst|txt)$|(^|\/)docs?\/|readme|changelog/],
  frontend: [/\b(frontend|ui|css|html|components?|react|vue|svelte|dom|styles?|layout|accessib\w*|aria|button|dialogs?|modal|overlay|browser)\b/g, /\.(css|scss|html|jsx|tsx|vue|svelte)$|(^|\/)(ui|frontend|web|components?)\//],
  'build-ci': [/\b(build|ci|pipeline|workflow|docker\w*|deploy\w*|lint\w*|version|release|dependenc\w*|package|install\w*|makefile)\b/g, /(^|\/)(\.github|\.gitlab|ci)\/|dockerfile|makefile|\.ya?ml$|package\.json|requirements|pyproject|\.toml$|\.lock$/],
  api: [/\b(api|endpoints?|routes?|handlers?|requests?|responses?|backend|server|database|db|sql|quer(y|ies)|schema|migrations?|models?|services?|http)\b/g, /(^|\/)(api|server|backend|services?|routes|models|db|migrations)\//],
  other: [null, null],
}
export const TOPIC_NAMES = Object.keys(TOPICS)
export function topicOf(line: string): string {
  const low = line.toLowerCase()
  const paths = pathsIn(line)
  let best = 'other'
  let score = 0
  for (const [t, [kw, pat]] of Object.entries(TOPICS)) {
    if (!kw || !pat) continue
    const s = (low.match(kw) ?? []).length + 2 * paths.filter(p => pat.test(p.toLowerCase())).length
    if (s > score) { best = t; score = s }
  }
  return best
}

const EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|cs|php|swift|json|ya?ml|toml|md|sql|sh|css|scss|html|vue|svelte|c|h|cpp)$/i
const NOT_PATH = new Set(['and/or', 'either/or', 'true/false', 'yes/no', 'read/write', 'input/output', 'client/server', 'on/off', 'in/out', 'get/set', 'e.g', 'i.e', 'etc'])
// file paths and folders a lesson names (backticks, quotes, :line and #L suffixes are stripped)
export function pathsIn(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/[\s,;]+|\s+and\s+/)) {
    const t = raw.replace(/^[`'"([<]+|[`'")\]>.:!?]+$/g, '').replace(/#L?\d.*$/, '').replace(/:\d+(-\d+)?$/, '').replace(/^\.\//, '')
    if (t.length < 3 || t.length > 200 || /^https?:|\/\/|\.\./.test(t) || NOT_PATH.has(t.toLowerCase())) continue
    if (!/^[\w.@*{}\-/]+$/.test(t)) continue
    const segs = t.replace(/\/$/, '').split('/')
    const ok = EXT.test(t) || (segs.length >= 2 && segs.every(s => s.length >= 2 || s === '*') && !/^\d+(\.\d+)*$/.test(t))
    if (ok && !out.includes(t)) out.push(t)
  }
  return out.slice(0, 6)
}

const STOP = new Set('about above after again also always another because been before being between both but can cannot check code could does done each else ensure every first for from have into just like make more most must need never new not now only other over same should since some such than that the their them then there these they this those through too under until use used using very want what when where which while will with without would your are was were has had its it is be to of in on at by an or as if so do no we'.split(' '))
// light stem so "normalising" meets "normalizePhone": ise -> ize, then a plural / -ed / -ing is cut
export const stem = (w: string): string => {
  let s = w.toLowerCase().replace(/is(e|ed|es|ing)$/, m => 'iz' + m.slice(2)).replace(/ization$/, 'ize')
  if (s.length > 4) s = s.replace(/(ing|ed|es|s)$/, '')
  return s
}
const split = (t: string) => t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.$-]+/g, ' ')
export const wordsOf = (t: string): string[] => (split(t).match(/[A-Za-z][A-Za-z0-9]{2,}/g) ?? []).map(stem).filter(w => w.length >= 3 && !STOP.has(w))
const isStrong = (k: string) => /[A-Z_.\/]/.test(k)
const SYMBOL = /\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*\b|\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g
// keywords of a lesson: symbols and file names as they are written (strong), plus up to 10 plain word stems (weak, lowercase)
export function keywordsOf(text: string, name = ''): string[] {
  const strong: string[] = []
  const add = (s: string) => { if (s.length >= 3 && !strong.includes(s)) strong.push(s) }
  for (const m of text.matchAll(/`([A-Za-z_$][\w$.]{2,})`/g)) if (isStrong(m[1]!)) add(m[1]!)
  for (const m of text.match(SYMBOL) ?? []) add(m)
  if (name && isStrong(name)) add(name.replace(/\(\)$/, ''))
  for (const p of pathsIn(text)) { const b = p.replace(/\/$/, '').split('/').pop() ?? ''; if (EXT.test(b)) add(b) }
  const weak = [...new Set(wordsOf(text))].sort((a, b) => b.length - a.length || a.localeCompare(b)).slice(0, 10)
  return [...strong.slice(0, 8), ...weak]
}

export const lineOf = (s: string) => s.replace(/^\s*[-*]\s+/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE)
// "name (where): what" is the shape of a helper line
export function helperParts(text: string): { name: string; where: string; what: string } {
  const m = /^(.+?) \((.+)\)(?::\s*(.*))?$/.exec(text)
  return m ? { name: m[1]!.trim(), where: m[2]!.trim(), what: (m[3] ?? '').trim() } : { name: text.split(/[\s(:]/)[0] ?? '', where: '', what: '' }
}
export const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
export const jaccard = (a: Set<string>, b: Set<string>) => { let n = 0; for (const x of a) if (b.has(x)) n++; const u = a.size + b.size - n; return u ? n / u : 0 }
export const wset = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
const sameText = (a: string, b: string) => { const f = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?;:,]+$/, '').trim(); return f(a) === f(b) }
export const similar = (a: string, b: string, cut = 0.6) => jaccard(wset(a), wset(b)) >= cut
// Pre-filters for "is this line already said elsewhere": word overlap alone misses a line that is worded differently or sits inside a doc
// section, and passes a line that shares only filler. These two are cheap hints (the writer still reads the owner file and decides):
// the share of a's meaningful words (stems, no filler) that b holds, and the names (symbols, paths, `code`) a line mentions.
export const contained = (a: string, b: string | Set<string>): number => {
  const x = new Set(wordsOf(a))
  if (!x.size) return 0
  const y = typeof b === 'string' ? new Set(wordsOf(b)) : b
  let n = 0
  for (const w of x) if (y.has(w)) n++
  return n / x.size
}
export const identsOf = (t: string): string[] => {
  const out = new Set<string>()
  for (const m of t.matchAll(/`([^`\n]{3,})`/g)) out.add(m[1]!.trim().toLowerCase())
  for (const m of t.match(SYMBOL) ?? []) out.add(m.toLowerCase())
  for (const p of pathsIn(t)) out.add(p.toLowerCase())
  return [...out]
}

// a lesson from a line; paths and keywords are derived (a helper's own `where` is its path)
export function makeLesson(id: number, family: Family, text: string, o: { source: string; added: string; topic?: string; batch?: string }): Lesson {
  const t = lineOf(text)
  const hp = family === 'shared-helpers' ? helperParts(t) : null
  const paths = [...new Set([...(hp ? pathsIn(hp.where) : []), ...pathsIn(t)])].slice(0, 6)
  return { id, family, topic: o.topic && TOPIC_NAMES.includes(o.topic) ? o.topic : topicOf(t), text: t, paths, keywords: keywordsOf(t, hp?.name), source: o.source, added: o.added, ...(o.batch ? { batch: o.batch } : {}) }
}

// ---- the store ----------------------------------------------------------------------------------------------------------
const valid = (l: any): l is Lesson => l && typeof l.id === 'number' && FAMILIES.includes(l.family) && typeof l.text === 'string' && l.text.length > 0
export async function readLessons(h: Host, project: string): Promise<Lesson[]> {
  if (!slugOk(project)) return []
  return (await readJsonl<Lesson>(h, lessonFile(await homeDir(h), project))).filter(valid)
}
// 1.0.57: lessons committed in the repo (.lean-agent/lessons/*.md): reviewlessonsrepo.ts registers their reader here (no import cycle).
// They join the local store's live lines, a line the store already holds (same or near-same text) once; ids REPO_ID + n, shown #r<n>.
export type RepoSource = (h: Host, repo: string, ref: string) => Promise<Lesson[]>
let repoSource: RepoSource | null = null
export const setRepoLessons = (f: RepoSource): void => { repoSource = f }
export const REPO_ID = 1_000_000
export const idText = (id: number) => (id >= REPO_ID ? `#r${id - REPO_ID}` : `#${id}`)
export async function withRepo(h: Host, local: Lesson[], repo = '', ref = 'HEAD'): Promise<Lesson[]> {
  if (!repoSource || !repo.startsWith('/')) return local
  const theirs = await repoSource(h, repo, ref).catch(() => [] as Lesson[])
  const keep = theirs.filter(r => !local.some(l => sameText(l.text, r.text) || similar(l.text, r.text, 0.85)))
  return [...local, ...keep]
}
const writeLessons = async (h: Host, home: string, project: string, all: Lesson[]) => atomicWrite(h, lessonFile(home, project), all.map(l => JSON.stringify(l)).join('\n') + (all.length ? '\n' : ''))
const live = (all: Lesson[]) => all.filter(l => !l.dropped)
const removedByUser = (all: Lesson[]) => all.filter(l => l.dropped && (l.droppedWhy === 'removed' || l.droppedWhy === 'upstreamed')) // (a line the user removed, or that now lives in the repo's own files, is not learned again)
const nextId = (all: Lesson[]) => all.reduce((m, l) => Math.max(m, l.id), 0) + 1

type Meta = { lastImport?: number; imported?: number; from?: string[] }
type Op = { kind: 'add' | 'update' | 'rm'; id: number; old?: Lesson }
export const FALLBACK_PER_TOPIC = 2 // config.json review.lessonsFallback (0 = off): the always-on general slice, per topic
export const FALLBACK_TOTAL = 6
export async function lessonCap(h: Host): Promise<{ tokens: number; max: number; fallback: number }> {
  const r = asObj(asObj(await readConfig(h, await homeDir(h)).catch(() => ({}))).review)
  const n = (v: unknown, d: number) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : d)
  const fb = r.lessonsFallback
  return { tokens: n(r.lessonTokens, DEFAULT_TOKENS), max: n(r.lessonMax, MAX_LESSONS), fallback: Number.isInteger(fb) && (fb as number) >= 0 ? Math.min(fb as number, FALLBACK_TOTAL) : FALLBACK_PER_TOPIC }
}

async function logBatch(h: Host, home: string, project: string, ops: Op[], ts: number) {
  if (!ops.length) return
  const d = await readJson<unknown>(h, batchFile(home, project), [])
  await atomicWrite(h, batchFile(home, project), JSON.stringify([...(Array.isArray(d) ? d : []), { ts, ops }].slice(-30), null, 1) + '\n')
}

// ---- path validation: a lesson's `paths` must be path GLOBS that the repository's own files can match ---------------------------------
// pathsIn() reads paths out of the line's words, so an identifier ("vaultId/groupId") or a phrase ("fail-open/fail-closed") used to land in
// `paths` and never matched a changed file. At learn time (and in lessons-check / lessons-repair) every path is checked: syntax first, then
// against `git ls-files` (case-insensitive); the rest is DERIVED by script from the finding's file or from the words matched against file names.
const GLOB_EXAMPLE = 'e.g. src/auth/** or src/lib/dates.ts'
export function globSyntax(p: string): string {
  if (/\s/.test(p)) return `has a space: a phrase is not a path glob (${GLOB_EXAMPLE})`
  if (!/^[A-Za-z0-9._\-*/@]+$/.test(p)) return `has characters other than letters, digits and . _ - * / (${GLOB_EXAMPLE})`
  const segs = p.split('/')
  if (segs.some((s, i) => (!s && i < segs.length - 1) || s === '..')) return `has an empty or .. segment (${GLOB_EXAMPLE})`
  if (!/[/*]/.test(p) && !/\.[A-Za-z0-9]{1,8}$/.test(p)) return `has no / , * or file extension: a bare word is an identifier, not a path (${GLOB_EXAMPLE})`
  const g = p.includes('*') ? globProblem(p) : ''
  return g ? `is not a valid glob: ${g}` : ''
}
const globLike = (p: string) => p.includes('*') || EXT.test(p) || /\.[A-Za-z0-9]{1,8}$/.test(p)
export async function repoFiles(h: Host, repo: string): Promise<string[] | null> {
  if (!repo.startsWith('/')) return null
  const out = await git(h, repo, 'ls-files')
  return out === null ? null : out.split('\n').filter(Boolean)
}
const lowFiles = (files: string[]) => files.map(f => f.toLowerCase())
// the paths worth keeping, and what was wrong with the others; files null = syntax only (no repo to look at)
export function checkPaths(paths: string[], files: string[] | null): { keep: string[]; notes: string[] } {
  const keep: string[] = []
  const notes: string[] = []
  const low = files ? lowFiles(files) : null
  for (const raw of paths) {
    const p = clean(String(raw))
    const bad = globSyntax(p)
    if (bad) { notes.push(`path "${p.slice(0, 60)}" rejected: ${bad}`); continue }
    if (low && !pathHit(p.toLowerCase(), low)) {
      if (!globLike(p)) { notes.push(`path "${p}" rejected: matches no file in the repo and is no glob (an identifier or phrase?); ${GLOB_EXAMPLE}`); continue }
      notes.push(`warning: path "${p}" matches no file in the repo`)
    }
    if (!keep.includes(p)) keep.push(p)
  }
  return { keep, notes }
}
// derived globs: the finding's own file, else the top 3 directories whose file names the lesson's words match
export function derivePaths(text: string, files: string[], file = ''): { paths: string[]; how: string } {
  const low = lowFiles(files)
  const f = clean(file).toLowerCase()
  if (f) {
    const i = low.indexOf(f)
    if (i >= 0) return { paths: [files[i]!], how: "the finding's own file" }
    const d = dirName(f)
    if (d && low.some(x => x.startsWith(d + '/'))) return { paths: [`${files[low.findIndex(x => x.startsWith(d + '/'))]!.slice(0, d.length)}/**`], how: "the folder of the finding's file" }
  }
  const words = [...new Set(wordsOf(text).filter(w => w.length >= 4))].slice(0, 20)
  const byDir = new Map<string, number>()
  low.forEach((p, i) => {
    const segs = files[i]!.split('/')
    if (segs.length < 2) return
    const dir = segs.slice(0, Math.min(2, segs.length - 1)).join('/')
    const n = words.filter(w => p.includes(w)).length
    if (n) byDir.set(dir, (byDir.get(dir) ?? 0) + n)
  })
  const top = [...byDir].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0])).slice(0, 3)
  return { paths: top.map(([d]) => `${d}/**`), how: top.length ? `the words of the line matched file names in ${top.map(([d]) => d).join(', ')}` : '' }
}
export type PathExtra = { file?: string; paths?: string[]; broad?: boolean }
// l.paths = the valid ones, else derived ones; ok false = no valid path could be found and the learner did not say `broad`
export function settlePaths(l: Lesson, files: string[] | null, ex: PathExtra = {}): { ok: boolean; notes: string[] } {
  const c = checkPaths([...(ex.paths ?? []), ...l.paths], files)
  const notes = c.notes.map(n => `#${l.id}: ${n}`)
  let paths = c.keep
  if (!paths.length && files) {
    const d = derivePaths(l.text, files, ex.file)
    paths = d.paths
    if (paths.length) notes.push(`#${l.id}: paths derived from ${d.how}: ${paths.join(', ')}`)
  }
  if (!paths.length) {
    if (ex.broad === true) { l.paths = []; l.broad = true; notes.push(`#${l.id}: stored with paths [] and broad: true (offered by its words and in the general slice)`); return { ok: true, notes } }
    if (!files) { l.paths = []; return { ok: true, notes: [...notes, `#${l.id}: no path (the repo was not read)`] } }
    return { ok: false, notes: [...notes, `NOT added: no valid path for "${l.text.slice(0, 70)}": give {text, file: "src/x.ts"} (the file of the finding) or {text, paths: ["src/x/**"]}, or {text, broad: true} for a line that holds for every change`] }
  }
  l.paths = paths.slice(0, 6)
  return { ok: true, notes }
}

// ---- learning: add (near-duplicates skipped, a helper's name updates its line), replace, remove, undo, list -----------------
// `files`: the repo's file list (git ls-files) the paths are checked against; null = no repo, syntax only; undefined = not checked at all
export type LearnIn = { checklist?: unknown[]; helpers?: unknown[]; replace?: unknown[]; source?: string; files?: string[] | null }
export type LearnOut = { added: string[]; updated: string[]; skipped: string[]; refused: string[]; unpathed: string[]; notes: string[] }
const helperLine = (h: any): string => (typeof h === 'string' ? lineOf(h) : h && typeof h === 'object' && String(h.name ?? '').trim() ? lineOf(`${String(h.name).trim()} (${String(h.where ?? '?').trim() || '?'}): ${String(h.what ?? '').trim()}`.replace(/: $/, '')) : '')
export async function learnLessons(h: Host, project: string, inp: LearnIn): Promise<LearnOut> {
  if (!slugOk(project)) throw new Error('review lessons need a project name')
  const home = await homeDir(h)
  const now = await h.clock.now()
  const cap = await lessonCap(h)
  return withFolderLock(h, lockOf(home, project), async () => {
    const all = await readLessons(h, project)
    const out: LearnOut = { added: [], updated: [], skipped: [], refused: [], unpathed: [], notes: [] }
    const ops: Op[] = []
    const source = (inp.source || 'review-learn').slice(0, 60)
    const batch = `${day(now)}-${now}`
    const upd = (l: Lesson, text: string) => {
      const old = { ...l }
      ops.push({ kind: 'update', id: l.id, old })
      Object.assign(l, makeLesson(l.id, l.family, text, { source: l.source, added: l.added, batch: l.batch }))
      if (inp.files !== undefined && l.family === 'review-checklist') {
        const s = settlePaths(l, inp.files, { broad: old.broad })
        out.notes.push(...s.notes)
        if (!s.ok) { l.paths = old.paths; if (old.broad) l.broad = true } // (a corrected line that finds no path keeps the old ones)
      }
    }
    for (const r of Array.isArray(inp.replace) ? inp.replace : []) {
      const o = lineOf(String(asObj(r).old ?? ''))
      const n = lineOf(String(asObj(r).new ?? ''))
      if (!o || !n) continue
      const hit = live(all).map(l => ({ l, s: jaccard(wset(l.text), wset(o)) })).filter(x => x.s >= 0.7).sort((a, b) => b.s - a.s || a.l.id - b.l.id)[0]
      if (hit) { upd(hit.l, n); out.updated.push(`corrected #${hit.l.id}: ${n}`) } else out.skipped.push(`replace: no line like "${o.slice(0, 60)}"`)
    }
    // an explicit scope on a line that is already live CHANGES that line's scope ({text, broad: true} widens it to paths []; {text, paths} ADDS the valid ones (cap 6); {text, file} never does)
    const rescope = (l: Lesson, ex: PathExtra) => {
      const was = l.broad ? 'broad (paths [])' : l.paths.join(', ') || 'no path'
      const next: Lesson = { ...l, paths: [...l.paths], broad: l.broad }
      // paths that were GIVEN and all failed validation change nothing and never fall back to words-derived folders
      const given = ex.paths?.length ? checkPaths(ex.paths, inp.files ?? null) : null
      const notes = (given?.notes ?? []).map(n => `#${l.id}: ${n}`)
      let say = ''
      if (ex.broad === true) { next.broad = true; next.paths = []; say = `#${l.id}: now broad: stored with paths [] and applies to every change (was ${was})` } else if (!given?.keep.length) {
        out.notes.push(...notes); out.skipped.push(`scope not changed: no valid path in ${(ex.paths ?? []).join(', ').slice(0, 80)}: ${l.text.slice(0, 60)}`); return
      } else if (!l.broad) { // new valid paths are ADDED to the line's own (a finding in another folder widens a line, never moves it); a broad line already covers them
        const merged = [...new Set([...l.paths, ...given.keep])]
        next.paths = merged.slice(0, 6)
        const added = next.paths.filter(p => !l.paths.includes(p))
        say = `#${l.id}: paths added: ${added.join(', ')} (now ${next.paths.join(', ')})${merged.length > 6 ? `; the cap is 6 paths, ${merged.slice(6).join(', ')} not kept` : ''}`
      }
      if (!!next.broad === !!l.broad && next.paths.join('\n') === l.paths.join('\n')) { out.skipped.push(`already there: ${l.text.slice(0, 80)}`); return }
      out.notes.push(...notes, say)
      ops.push({ kind: 'update', id: l.id, old: { ...l, broad: l.broad ?? false } }) // (undo copies the keys back: `broad: false` clears a flag the update set)
      l.paths = next.paths
      if (next.broad) l.broad = true; else delete l.broad
      out.updated.push(`scope of #${l.id}: ${next.broad ? 'broad (paths [])' : next.paths.join(', ')}: ${l.text.slice(0, 80)}`)
    }
    const add = (family: Family, text: string, ex: PathExtra = {}, readd = false) => {
      if (!text) return
      if (live(all).length >= cap.max) { out.refused.push(text); return }
      const fresh = makeLesson(nextId(all), family, text, { source, added: day(now), batch })
      if (inp.files !== undefined && family === 'review-checklist') {
        const s = settlePaths(fresh, inp.files, ex)
        out.notes.push(...s.notes.filter(n => s.ok || !n.includes('NOT added')))
        if (!s.ok) { out.unpathed.push(s.notes.find(n => n.includes('NOT added')) ?? text); return }
      }
      all.push(fresh)
      ops.push({ kind: 'add', id: fresh.id })
      out.added.push(`#${fresh.id} ${family}: ${text}${readd ? ' (re-added: it was removed earlier)' : ''}`)
    }
    for (const c of Array.isArray(inp.checklist) ? inp.checklist : []) {
      const o = asObj(c)
      const t = lineOf(String(typeof c === 'string' ? c : o.text ?? ''))
      if (!t) continue
      const ex: PathExtra = typeof c === 'string' ? {} : { file: typeof o.file === 'string' ? o.file : undefined, paths: Array.isArray(o.paths) ? o.paths.filter((x: unknown): x is string => typeof x === 'string') : undefined, broad: o.broad === true }
      // an explicit scope = broad: true or a non-empty paths array. A `file` is the normal form for every finding: it only supplies paths for a NEW line
      const scoped = ex.broad === true || !!ex.paths?.length
      // a scope is changed (or a removed line revived) only for the SAME text (lower case, whitespace collapsed, trailing punctuation off): a merely similar line is another finding
      const same = (a: string) => sameText(a, t)
      const there = live(all).find(l => same(l.text)) ?? live(all).find(l => similar(l.text, t))
      if (there) {
        if (!scoped) out.skipped.push(`already there: ${t.slice(0, 80)}`)
        else if (!same(there.text)) out.skipped.push(`similar to #${there.id} (${there.text.slice(0, 60)}): scope not changed; give the same text to change its scope`)
        else if (there.family === 'review-checklist') rescope(there, ex)
        else out.skipped.push(`already there: ${t.slice(0, 80)}`)
      } else if (removedByUser(all).some(l => similar(l.text, t))) {
        // ONLY broad: true brings back a line the USER removed; paths and file are the normal form of any finding and never revive anything.
        // A line dropped as `upstreamed` (it now lives in the repo's own files) is not the user's removal: broad does not bring it back either
        const gone = removedByUser(all).filter(l => similar(l.text, t))
        if (ex.broad === true && gone.some(l => l.droppedWhy === 'removed' && same(l.text))) add('review-checklist', t, ex, true)
        else if (gone.some(l => l.droppedWhy === 'removed')) out.skipped.push(`removed earlier, not added again: ${t.slice(0, 80)} (to bring it back give {text, broad: true} with the same text)`)
        else out.skipped.push(`upstreamed (it now lives in the repo's own rules or files), not added again: ${t.slice(0, 80)}`)
      } else add('review-checklist', t, ex)
    }
    for (const hv of Array.isArray(inp.helpers) ? inp.helpers : []) {
      const t = helperLine(hv)
      if (!t) continue
      const mine = helperParts(t)
      const name = mine.name.toLowerCase()
      const sameName = live(all).filter(l => l.family === 'shared-helpers' && name && helperParts(l.text).name.toLowerCase() === name)
      // the same name in the same place (or one side says no place) is the same helper; the same name elsewhere is another helper (`parse` in two files)
      const wh = (w: string) => (w === '?' ? '' : clean(w).toLowerCase())
      const same = sameName.find(l => { const a = wh(helperParts(l.text).where); const b = wh(mine.where); return !a || !b || a === b })
      if (same) {
        if (same.text !== t) { upd(same, t); out.updated.push(`helper #${same.id}: ${t}`) } else out.skipped.push(`unchanged helper: ${name}`)
      } else if (!sameName.length && live(all).some(l => l.family === 'shared-helpers' && similar(l.text, t, 0.7))) out.skipped.push(`already there: ${t.slice(0, 80)}`)
      else if (!sameName.length && removedByUser(all).some(l => l.family === 'shared-helpers' && similar(l.text, t, 0.7))) out.skipped.push(`removed earlier, not added again: ${t.slice(0, 80)}`)
      else add('shared-helpers', t)
    }
    if (ops.length) {
      await logBatch(h, home, project, ops, now) // (the undo entry first: a crash between the two loses no undo)
      await writeLessons(h, home, project, all)
    }
    return out
  })
}

// by its number (as `list` prints it) or by a unique piece of its text; soft: the line stays in the file with `dropped` (undo brings it back)
export async function removeLesson(h: Host, project: string, which: string | number, why = 'removed'): Promise<{ ok: boolean; text: string }> {
  const home = await homeDir(h)
  const now = await h.clock.now()
  return withFolderLock(h, lockOf(home, project), async () => {
    const all = await readLessons(h, project)
    const w = String(which).trim()
    const hits = /^\d+$/.test(w) ? live(all).filter(l => l.id === Number(w)) : live(all).filter(l => l.text.toLowerCase().includes(w.toLowerCase()))
    if (hits.length !== 1) return { ok: false, text: hits.length ? `${hits.length} lines contain "${w}": use the number from list` : `no line ${/^\d+$/.test(w) ? '#' : 'contains '}${w}` }
    const l = hits[0]!
    ops_drop(l, day(now), why)
    await logBatch(h, home, project, [{ kind: 'rm', id: l.id }], now)
    await writeLessons(h, home, project, all)
    return { ok: true, text: `removed #${l.id}: ${l.text.slice(0, 120)}` }
  })
}
const ops_drop = (l: Lesson, when: string, why: string) => { l.dropped = when; l.droppedWhy = why }

// undo the last batch: added lines go, corrected lines are restored, removed lines come back
export async function undoLessons(h: Host, project: string): Promise<{ ok: boolean; text: string }> {
  const home = await homeDir(h)
  return withFolderLock(h, lockOf(home, project), async () => {
    const d = await readJson<unknown>(h, batchFile(home, project), [])
    const log = Array.isArray(d) ? d : []
    const batch = log.pop() as { ts: number; ops: Op[] } | undefined
    if (!batch) return { ok: false, text: 'nothing to undo' }
    let all = await readLessons(h, project)
    let n = 0
    for (const op of [...batch.ops].reverse()) {
      const l = all.find(x => x.id === op.id)
      if (op.kind === 'add') { all = all.filter(x => x.id !== op.id); n++ } else if (!l) continue
      else if (op.kind === 'update' && op.old) { Object.assign(l, op.old); if (!l.broad) delete l.broad; n++ } else if (op.kind === 'rm') { delete l.dropped; delete l.droppedWhy; n++ }
    }
    await writeLessons(h, home, project, all)
    await atomicWrite(h, batchFile(home, project), JSON.stringify(log, null, 1) + '\n')
    return { ok: true, text: `undid the last batch (${n} change(s))` }
  })
}

export async function listLessons(h: Host, project: string, family?: string): Promise<string> {
  const rows = live(await readLessons(h, project)).filter(l => !family || l.family === family).sort((a, b) => a.id - b.id)
  return rows.length ? rows.map(l => `${l.id}. [${l.family === 'shared-helpers' ? 'helper' : l.topic}] ${l.text}`).join('\n') : `no review lessons for ${project}`
}

// ---- verify: helper lines whose code path or symbol cannot be found --------------------------------------------------------------
async function git(h: Host, repo: string, ...a: string[]): Promise<string | null> {
  try {
    const r = await h.process.run(['git', '-C', repo, ...a])
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}
// The refs of a checkout a helper may be found on (HEAD, origin/HEAD, main, master: those that exist) and their file lists.
type Tree = { refs: string[]; files: Map<string, string[]> }
async function treeOf(h: Host, repo: string): Promise<Tree> {
  const refs: string[] = []
  for (const r of ['HEAD', 'origin/HEAD', 'main', 'master']) if ((await git(h, repo, 'rev-parse', '--verify', '--quiet', `${r}^{commit}`)) !== null && !refs.includes(r)) refs.push(r)
  const files = new Map<string, string[]>()
  for (const r of refs) files.set(r, ((await git(h, repo, 'ls-tree', '-r', '--name-only', r)) ?? '').split('\n').filter(Boolean))
  return { refs, files }
}
// '' = the helper's code path or its symbol exists; else why not. The ONE check: `learn` uses it before it adds a helper, `lessons-verify`
// for the helpers already in the store.
async function helperProblem(h: Host, repo: string, tree: Tree, text: string): Promise<string> {
  const { refs, files } = tree
  const hp = helperParts(text)
  let why = ''
  const where = pathsIn(hp.where)
  const hasPath = where.some(p => refs.some(r => files.get(r)!.some(f => f === p || f.endsWith('/' + p) || f.startsWith(p.replace(/\/$/, '') + '/'))))
  if (!hasPath) {
    const names = (hp.name.match(/[A-Za-z_$][\w$]{2,}/g) ?? []).slice(0, 3)
    let sym = false
    for (const r of refs) for (const n of names) if (!sym && (await git(h, repo, 'grep', '-q', '-F', '-w', '-e', n, r, '--')) !== null) sym = true
    if (!sym) why = `path ${where.join(', ') || '(none)'} and symbol ${names.join(', ') || '(none)'} not found on ${refs.join(', ')}`
  }
  if (/not confirmed/i.test(text)) why = 'it says it was not confirmed'
  return why
}
export async function verifyLessons(h: Host, project: string, repo: string, apply = false): Promise<{ lines: string[]; flagged: number }> {
  const home = await homeDir(h)
  const now = await h.clock.now()
  // the git work (many spawns for a big store) runs OUTSIDE the lock; the drops are applied under it to a fresh read, by id and unchanged text
  const tree = await treeOf(h, repo)
  const { refs } = tree
  const lines = [`checking against: ${refs.join(', ') || 'nothing (no git ref found)'}`]
  if (!refs.length) return { lines: [...lines, 'cannot verify: the repo has no commit'], flagged: 0 }
  const bad: { l: Lesson; why: string }[] = []
  for (const l of live(await readLessons(h, project)).filter(x => x.family === 'shared-helpers')) {
    const why = await helperProblem(h, repo, tree, l.text)
    if (why) bad.push({ l, why })
  }
  for (const b of bad) lines.push(`${apply ? 'removed' : 'would remove'} #${b.l.id}: ${b.l.text.slice(0, 120)}\n    because ${b.why}`)
  if (apply && bad.length) {
    await withFolderLock(h, lockOf(home, project), async () => {
      const all = await readLessons(h, project)
      const removed: number[] = []
      for (const b of bad) {
        const l = all.find(x => x.id === b.l.id && x.text === b.l.text && !x.dropped)
        if (l) { ops_drop(l, day(now), `verify: ${b.why.slice(0, 100)}`); removed.push(l.id) }
      }
      if (removed.length) {
        await logBatch(h, home, project, removed.map(id => ({ kind: 'rm' as const, id })), now) // (the undo entry first: a crash between the two loses no undo)
        await writeLessons(h, home, project, all)
      }
    })
  }
  lines.push(`${bad.length} line(s) ${apply ? 'removed' : 'flagged'}${apply || !bad.length ? '' : '; nothing changed: remove them with verify apply'}`)
  return { lines, flagged: bad.length }
}

// ---- selection --------------------------------------------------------------------------------------------------------------------
export type Pick = { id: number; family: Family; topic: string; why: string; score: number; general?: boolean }
export type LessonsOut = { text: string; picked: Pick[]; tokens: number; total: number }
const dirName = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
// a folder's neighbours: the same folder, or its parent / child one level away (never the repo root against a deep folder)
function near(lp: string, c: string): boolean {
  const a = dirName(lp.replace(/\/$/, ''))
  const b = dirName(c)
  if (a === b) return true
  if (!a || !b) return false
  if (a.startsWith(b + '/')) return !a.slice(b.length + 1).includes('/')
  if (b.startsWith(a + '/')) return !b.slice(a.length + 1).includes('/')
  return false
}
const clean = (p: string) => p.replace(/^\.?\//, '').replace(/\/+$/, '')
function pathHit(lp: string, changed: string[]): boolean {
  if (/[*?[{]/.test(lp)) {
    if (globProblem(lp)) return false
    const re = globRe(lp)
    return changed.some(c => re.test(c))
  }
  const p = clean(lp)
  return changed.some(c => c === p || c.endsWith('/' + p) || p.endsWith('/' + c) || c.startsWith(p + '/'))
}
// the part of a unified diff that carries the new code (added lines, hunk headers, file headers); any other text is used whole
function newCode(diff: string): string {
  const d = diff.slice(0, MAX_DIFF_CHARS)
  const keep = d.split('\n').filter(l => (l[0] === '+' && !l.startsWith('+++')) || l.startsWith('@@') || l.startsWith('diff --git'))
  return (keep.length ? keep.map(l => (l[0] === '+' ? l.slice(1) : l)).join('\n') : d)
}

const section = (title: string, rows: Lesson[], general = new Set<number>()) => (rows.length ? [`### ${title}`, ...rows.map(l => `- ${l.text}${general.has(l.id) ? ' (general)' : ''}`)] : [])

export async function reviewLessons(h: Host, project: string, changedPaths: string[], diffText: string, opts: number | { budget?: number; goal?: string; log?: boolean; fallback?: number; repo?: string; ref?: string } = {}): Promise<LessonsOut> {
  const o = typeof opts === 'number' ? { budget: opts } : opts
  const cfg = await lessonCap(h)
  const budget = Math.max(100, Math.floor(o.budget ?? cfg.tokens))
  const all = (await withRepo(h, live(await readLessons(h, project)), o.repo, o.ref)).sort((a, b) => a.id - b.id)
  const changed = [...new Set(changedPaths.map(clean).filter(Boolean))].slice(0, 500)
  const code = newCode(diffText || '')
  const tokens = new Set(wordsOf(`${code}\n${changed.join(' ')}\n${o.goal ?? ''}`))
  const idents = new Set((`${code}\n${changed.join(' ')}\n${o.goal ?? ''}`.match(/[A-Za-z_$][\w$.]{2,}/g) ?? []).flatMap(x => [x, ...x.split('.')]))
  const cands: { l: Lesson; score: number; why: string[]; near: boolean }[] = []
  for (const l of all) {
    const why: string[] = []
    let score = 0
    const hp = l.family === 'shared-helpers' ? helperParts(l.text) : null
    const lp = l.paths.filter(p => pathHit(p, changed))
    if (lp.length) { score += 10; why.push(`path ${lp[0]}`) }
    const sym = hp && hp.name.replace(/\(\)$/, '')
    if (sym && sym.length >= 3 && idents.has(sym)) { score += 8; why.push(`symbol ${sym}`) }
    const isNear = !lp.length && l.family === 'shared-helpers' && l.paths.some(p => !/[*?[{]/.test(p) && changed.some(c => near(p, c)))
    if (isNear) { score += 4; why.push('near the change') }
    const strong = l.keywords.filter(k => isStrong(k) && idents.has(k))
    const weak = l.keywords.filter(k => !isStrong(k) && tokens.has(k))
    if (strong.length) { score += 3 * strong.length; why.push(`keyword ${strong.slice(0, 2).join(', ')}`) }
    const weakOk = weak.length >= 3 || (weak.length >= 2 && l.keywords.filter(k => !isStrong(k)).length <= 4)
    if (weakOk) { score += weak.length; why.push(`words ${weak.slice(0, 3).join(', ')}`) }
    const tp = TOPICS[l.topic]?.[1]
    if (!why.length && tp && weak.length >= 1 && changed.some(c => tp.test(c.toLowerCase()))) { score += 2; why.push(`topic ${l.topic} (changed path)`) }
    if (why.length) cands.push({ l, score, why, near: isNear })
  }
  cands.sort((a, b) => b.score - a.score || a.l.id - b.l.id)
  const picked: { l: Lesson; why: string; score: number; general?: boolean }[] = []
  const perTopic = new Map<string, number>()
  let used = tok(REUSE_RULE) + 40 // the rule and the header are always in
  let nearN = 0
  for (const c of cands) {
    const key = c.l.family === 'shared-helpers' ? 'helpers' : c.l.topic
    const cost = tok(c.l.text) + 1
    if (used + cost > budget || (perTopic.get(key) ?? 0) + cost > Math.min(TOPIC_TOKENS, budget)) continue
    if (c.near && nearN >= MAX_NEAR_HELPERS) continue
    if (c.near) nearN++
    picked.push({ l: c.l, why: c.why.join('; '), score: c.score })
    perTopic.set(key, (perTopic.get(key) ?? 0) + cost)
    used += cost
  }
  // The general slice (config review.lessonsFallback, default 2 per topic, at most 6 in all): a checklist line with no path or keyword hit is
  // not lost; the newest ones of each topic join the offered set, inside the same budget and topic caps, marked "(general)".
  const perFallback = o.fallback ?? cfg.fallback
  if (perFallback > 0) {
    const have = new Set(picked.map(p => p.l.id))
    const pool = TOPIC_NAMES.flatMap(t => all.filter(l => l.family === 'review-checklist' && l.topic === t && !have.has(l.id)).sort((a, b) => b.id - a.id).slice(0, perFallback))
    let n = 0
    for (const l of pool.sort((a, b) => b.id - a.id)) {
      const cost = tok(l.text + ' (general)') + 1
      if (n >= FALLBACK_TOTAL || used + cost > budget || (perTopic.get(l.topic) ?? 0) + cost > Math.min(TOPIC_TOKENS, budget)) continue
      picked.push({ l, why: 'general', score: 0, general: true })
      perTopic.set(l.topic, (perTopic.get(l.topic) ?? 0) + cost)
      used += cost
      n++
    }
  }
  const generalIds = new Set(picked.filter(p => p.general).map(p => p.l.id))
  const head = `Learned review checklist for ${project} (what human reviewers caught before; leads, not facts: check each line that applies to this change against the code and say so in the review):`
  const build = () => {
    const helpers = picked.filter(p => p.l.family === 'shared-helpers').map(p => p.l)
    const topics = TOPIC_NAMES.map(t => ({ t, rows: picked.filter(p => p.l.family === 'review-checklist' && p.l.topic === t).map(p => p.l) })).filter(x => x.rows.length)
    return [head, `General: ${REUSE_RULE}`, ...section('shared helpers: reuse these before adding new code with the same job', helpers), ...topics.flatMap(x => section(x.t, x.rows, generalIds))].join('\n')
  }
  let text = build()
  while (tok(text) > budget && picked.length) { picked.pop(); text = build() } // (headers and section titles are counted here: the lowest-scored line goes first)
  const out: LessonsOut = { text, picked: picked.map(p => ({ id: p.l.id, family: p.l.family, topic: p.l.topic, why: p.why, score: p.score, ...(p.general ? { general: true } : {}) })), tokens: tok(text), total: all.length }
  if (o.log !== false) {
    const home = await homeDir(h)
    await appendJsonl(h, logFile(home), { ts: Math.floor((await h.clock.now()) / 1000), project, changed: changed.length, total: all.length, offered: out.picked.map(p => ({ id: p.id, why: p.why })), tokens: out.tokens, budget }).catch(() => undefined)
  }
  return out
}

// ---- the tool side: changed paths and the diff of a branch, then reviewLessons -----------------------------------------------------
const REF = /^[A-Za-z0-9_][\w./@^~{}:-]*$/
export type LessonsFor = { project: string; repo?: string; base?: string; head?: string; paths?: string[]; goal?: string; budget?: number }
// the checkout to read: the given absolute path, else the registered project's own
export async function repoOf(h: Host, project: string, given?: string): Promise<string> {
  if (given) return given
  const projs = asObj(await readJson<unknown>(h, `${leanDir(await homeDir(h))}/projects.json`, {}))
  const p = asObj(projs[project]).path
  return typeof p === 'string' ? p : ''
}
export async function lessonsFor(h: Host, a: LessonsFor): Promise<{ ok: boolean; text: string }> {
  if (!slugOk(a.project)) return { ok: false, text: 'lessons needs a project name' }
  const repo = await repoOf(h, a.project, a.repo)
  if (!repo.startsWith('/')) return { ok: false, text: `lessons needs repo (an absolute path) or a registered project ${a.project}` }
  if ((a.base && !REF.test(a.base)) || (a.head && !REF.test(a.head))) return { ok: false, text: 'lessons: base and head must be plain refs' }
  const paths = (a.paths ?? []).filter(p => typeof p === 'string' && p && !p.startsWith('-') && !p.split('/').includes('..') && !p.startsWith('/')).slice(0, 200)
  let changed = paths
  let diff = ''
  if (a.base || a.head) {
    let base = a.base
    if (!base) for (const r of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) if (!base && (await git(h, repo, 'rev-parse', '--verify', '--quiet', `${r}^{commit}`)) !== null) base = r
    const range = base ? `${base}...${a.head || 'HEAD'}` : a.head || 'HEAD'
    const names = await git(h, repo, 'diff', '--name-only', range, '--')
    if (names === null) return { ok: false, text: `lessons: git diff ${range} failed in ${repo}` }
    changed = [...new Set([...names.split('\n').filter(Boolean), ...paths])]
    diff = ((await git(h, repo, 'diff', '--no-ext-diff', '--no-textconv', '-U0', '--no-color', range, '--')) ?? '').slice(0, MAX_DIFF_CHARS)
  } else if (paths.length) diff = ((await git(h, repo, 'diff', '--no-ext-diff', '--no-textconv', '-U0', '--no-color', 'HEAD', '--', ...paths)) ?? '').slice(0, MAX_DIFF_CHARS)
  const r = await reviewLessons(h, a.project, changed, diff, { budget: a.budget, goal: a.goal, repo, ref: a.base || 'HEAD' })
  const tail = r.total ? `\n(${r.picked.length} of ${r.total} lessons offered for ${changed.length} changed file(s): ${r.picked.map(p => idText(p.id)).join(' ') || 'none matched'})` : `\n(no learned lessons for ${a.project} yet)`
  return { ok: true, text: r.text + tail }
}

// ---- the brief's block: lean_review prepare puts the lessons of the prepared files into every reviewer brief --------------------------
// What a pass was offered: ids, how many of how many, and why none (a missing store, a selector error). The mod's store keeps it per head
// sha and area (the record and merge replies, and the report evidence, say what was offered or that nothing was).
export type Offered = { ids: number[]; n: number; total: number; general?: number; why?: string }
export async function briefLessons(h: Host, project: string, changed: string[], diff: string, goal?: string, at: { repo?: string; ref?: string } = {}): Promise<{ text: string; offered: Offered }> {
  try {
    const r = await reviewLessons(h, project, changed, diff, { goal, ...at })
    if (!r.total) return { text: 'lessons: none offered (no learned lessons for this project yet)', offered: { ids: [], n: 0, total: 0, why: 'the store is missing or empty' } }
    const ids = r.picked.map(p => p.id)
    const general = r.picked.filter(p => p.general).length
    if (!ids.length) return { text: `lessons: none offered (none of the ${r.total} learned lessons fit these ${changed.length} changed file(s))`, offered: { ids, n: 0, total: r.total, why: 'none fit these files' } }
    return { text: `LESSONS (${ids.length} of ${r.total}, ids ${ids.map(idText).join(' ')}):\n${r.text}`, offered: { ids, n: ids.length, total: r.total, ...(general ? { general } : {}) } }
  } catch (e) {
    const why = String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 120)
    return { text: `lessons: none offered (the selector failed: ${why})`, offered: { ids: [], n: 0, total: 0, why: `the selector failed: ${why}` } }
  }
}
const offerKey = (project: string) => `review.lessons.${project}`
const OFFER_KEEP = 20
type OfferEntry = { ts: number; areas: Record<string, Offered> }
const offers = async (h: Host, project: string): Promise<Record<string, OfferEntry>> => {
  const v = await h.store.get(offerKey(project)).catch(() => undefined)
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, OfferEntry>) : {}
}
export async function noteOffered(h: Host, project: string, sha: string, scope: string, o: Offered): Promise<void> {
  try {
    const all = await offers(h, project)
    const ts = await h.clock.now()
    all[sha] = { ts, areas: { ...(all[sha]?.areas ?? {}), [scope]: o } }
    const keep = Object.entries(all).sort((a, b) => (b[1]?.ts ?? 0) - (a[1]?.ts ?? 0)).slice(0, OFFER_KEEP)
    await h.store.set(offerKey(project), Object.fromEntries(keep))
  } catch { /* the note is evidence, never a reason to fail a prepare */ }
}
// "lessons offered: #590, #594 (2 of 597)" (per area: "[area-1] ..."), "lessons: none offered (why)", or "lessons: not offered" (a visible WARNING)
// when no prepare brief of that sha carried the block (the thread skipped prepare's brief). sha '' = the newest prepare of the project (merge names none).
export async function offeredLine(h: Host, project: string, sha = '', scope = ''): Promise<string> {
  const all = await offers(h, project)
  const key = sha && all[sha] ? sha : sha ? '' : Object.keys(all).sort((a, b) => (all[b]?.ts ?? 0) - (all[a]?.ts ?? 0))[0] ?? ''
  const e = key ? all[key] : undefined
  const miss = 'WARNING lessons: not offered (no prepare brief of this head carried the lessons block: run lean_review prepare and give the reviewer its brief unchanged)'
  if (!e || (scope && !e.areas[scope])) return miss
  const one = (o: Offered) => (o.n ? `${o.ids.map(idText).join(', ')} (${o.n} of ${o.total}${o.general ? `, ${o.general} general` : ''})` : `none offered (${o.why ?? 'nothing fit'})`)
  const rows = Object.entries(e.areas).sort((a, b) => a[0].localeCompare(b[0]))
  if (rows.length === 1 && !rows[0]![0]) return rows[0]![1].n ? `lessons offered: ${one(rows[0]![1])}` : `lessons: ${one(rows[0]![1])}`
  return `lessons offered: ${rows.map(([k, o]) => `${k ? `[${k}] ` : ''}${one(o)}`).join('; ')}`
}

// ---- learn, the tool side ------------------------------------------------------------------------------------------------------------
// A checklist line is a string, or {text, area}: a line about ONE area's commands or layout (how that folder builds, tests or is laid
// out) carries its `area` (a folder or rule name) and goes to that area's rule file, not to the store; a line a reviewer would check in
// ANY change ("before adding X, check Y") has no area and goes to the store. The tool cannot write a rule file (the learn skill's thread
// does, under the rule caps), so area lines are not stored: they come back as a block naming the area to run `learn --area <area>` for.
const AREA = /^[A-Za-z0-9][\w./-]{0,80}$/
export function splitChecklist(list: unknown[]): { store: unknown[]; routed: { area: string; text: string }[]; bad: string[] } {
  const store: unknown[] = []
  const routed: { area: string; text: string }[] = []
  const bad: string[] = []
  for (const c of list) {
    const o = asObj(c)
    const text = lineOf(String(typeof c === 'string' ? c : o.text ?? ''))
    if (!text) continue
    const area = typeof c === 'string' ? '' : String(o.area ?? '').trim()
    if (!area) store.push(typeof c !== 'string' && (o.file || Array.isArray(o.paths) || o.broad === true) ? { text, file: o.file, paths: o.paths, broad: o.broad } : text) // (the learner's own path hints travel with the line)
    else if (AREA.test(area) && !area.split('/').includes('..')) routed.push({ area: area.replace(/\/+$/, ''), text })
    else bad.push(`area "${area.slice(0, 40)}" is not a folder or rule name: ${text.slice(0, 60)}`)
  }
  return { store, routed, bad }
}
async function learnTool(h: Host, project: string, i: any): Promise<{ ok: boolean; text: string }> {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const split = splitChecklist(Array.isArray(i.checklist) ? i.checklist : [])
  // a helper is added only when its code path or symbol exists (the same check as lessons-verify): the others are refused, by name
  let helpers: unknown[] = Array.isArray(i.helpers) ? i.helpers : []
  const refusedHelpers: string[] = []
  const notes: string[] = []
  if (helpers.length) {
    const repo = await repoOf(h, project, str(i.repo) || undefined)
    const tree = repo.startsWith('/') ? await treeOf(h, repo) : null
    if (!tree || !tree.refs.length) notes.push(`helpers were NOT checked against the code (${repo.startsWith('/') ? 'the repo has no commit' : 'no repo: pass repo, or register the project'})`)
    else {
      const ok: unknown[] = []
      for (const hv of helpers) {
        const t = helperLine(hv)
        const why = t ? await helperProblem(h, repo, tree, t) : ''
        if (why) refusedHelpers.push(`refused helper ${helperParts(t).name || t.slice(0, 40)} (${helperParts(t).where}): ${why}; open the code, give its real path, or leave it out`)
        else ok.push(hv)
      }
      helpers = ok
    }
  }
  // the paths of the checklist lines are checked against the repo's own files (git ls-files): null = no repo, only the syntax is checked
  const repoDir = await repoOf(h, project, str(i.repo) || undefined)
  const files = split.store.length || (Array.isArray(i.replace) && i.replace.length) ? await repoFiles(h, repoDir) : null
  if (files === null && split.store.length) notes.push(`paths were NOT checked against the repo's files (${repoDir.startsWith('/') ? 'git ls-files failed' : 'no repo: pass repo, or register the project'}); lessons-check finds them later`)
  const r = await learnLessons(h, project, { checklist: split.store, helpers, replace: Array.isArray(i.replace) ? i.replace : [], source: str(i.source) || undefined, files })
  const rows = [...r.added.map(x => `added ${x}`), ...r.updated.map(x => `updated ${x}`), ...r.skipped.map(x => `skipped ${x}`), ...r.refused.map(x => `NOT added (the store is at its cap): ${x}`), ...r.unpathed, ...r.notes, ...refusedHelpers, ...split.bad.map(x => `NOT added: ${x}`), ...notes]
  if (split.routed.length) {
    const byArea = new Map<string, string[]>()
    for (const x of split.routed) byArea.set(x.area, [...(byArea.get(x.area) ?? []), x.text])
    rows.push(`${split.routed.length} line(s) name an area: NOT stored; they belong in that area's rule file: run the learn skill with --area <area> and put them there (it keeps the rule's size cap):`, ...[...byArea].flatMap(([a, ls]) => [`  area ${a}:`, ...ls.map(l => `    - ${l}`)]))
  }
  // what the last `prs` fetch dropped before the model saw it, next to what this call did
  const seen = await lastFetchCounts(h, project)
  // (the PRs the model was given: a later last-N fetch replaces an earlier one, PRs fetched by number add up: prhost.ts recordFetch)
  if (seen) rows.push(`from ${seen.prs.length} PR(s) (${seen.prs.slice(0, 15).map(n => `#${n}`).join(' ')}${seen.prs.length > 15 ? ' …' : ''}${seen.filter ? `; ${seen.filter}` : ''}): ${countsLine(seen.counts)}`)
  return { ok: true, text: rows.length ? rows.join('\n') : 'nothing to add' }
}

// ---- audit and repair of a store whose lines were learned before paths were validated ------------------------------------------------
// lessons-check is read-only; lessons-repair writes the derived globs into the project's own local store file (a .bak copy first; never remote).
const GENERIC_WORDS = new Set(['logger', 'loggers', 'logging', 'logged', 'log', 'logs', 'metric', 'metrics', 'comment', 'comments', 'mock', 'mocks', 'mocking', 'candidate', 'candidates', 'test', 'tests', 'value', 'values', 'field', 'fields', 'name', 'names', 'code', 'function', 'functions', 'file', 'files', 'check', 'checks', 'add', 'change', 'changes'].flatMap(w => [w, stem(w)]))
type AuditRow = { l: Lesson; junk: string; generic: boolean; suggest: string[]; how: string }
async function auditRows(h: Host, project: string, repo: string): Promise<{ rows: AuditRow[]; files: string[] | null; liveN: number; total: number }> {
  const all = await readLessons(h, project)
  const lv = live(all).filter(l => l.family === 'review-checklist')
  const files = await repoFiles(h, repo)
  const rows: AuditRow[] = []
  for (const l of lv) {
    const c = checkPaths(l.paths, files)
    const bad = l.broad ? '' : !l.paths.length ? 'empty paths' : c.notes.some(n => n.includes('rejected')) || !c.keep.length ? `junk paths (${l.paths.slice(0, 3).join(', ')})` : ''
    const strong = l.keywords.filter(isStrong)
    const generic = !strong.length && l.keywords.filter(k => !isStrong(k) && !GENERIC_WORDS.has(k)).length < 2 && !c.keep.length
    if (!bad && !generic) continue
    let suggest: string[] = []
    let how = ''
    if (files) {
      const d = c.keep.length ? { paths: [] as string[], how: '' } : derivePaths(l.text, files)
      suggest = [...c.keep, ...d.paths].slice(0, 6)
      how = c.keep.length ? 'the valid paths it has' : d.how
    }
    rows.push({ l, junk: bad, generic, suggest, how })
  }
  return { rows, files, liveN: lv.length, total: all.length }
}
async function checkTool(h: Host, project: string, repo: string): Promise<{ ok: boolean; text: string }> {
  const a = await auditRows(h, project, repo)
  const ids = (xs: AuditRow[]) => xs.map(r => `#${r.l.id}`).join(' ')
  const junk = a.rows.filter(r => r.junk)
  const gen = a.rows.filter(r => r.generic)
  const out = [`review lessons of ${project}: ${a.total} lines (${a.liveN} live checklist lines checked${a.files ? `, paths matched against ${a.files.length} repo files` : ', no repo read: syntax only, no suggestions: pass repo'})`]
  out.push(`empty or junk paths: ${junk.length}${junk.length ? ` (${ids(junk)})` : ''}`, `only generic words (logger, metric, comment, mock, candidate ...) and no path: ${gen.length}${gen.length ? ` (${ids(gen)})` : ''}`)
  for (const r of a.rows.slice(0, 40)) out.push(`#${r.l.id} [${r.l.topic}] ${r.junk || 'generic words only'}: ${r.l.text.slice(0, 80)}\n    suggest ${r.suggest.length ? `${r.suggest.join(', ')} (${r.how})` : a.files ? 'nothing found: give it a file or paths, or broad: true (lessons-rm to drop it)' : '(needs the repo)'}`)
  if (a.rows.length > 40) out.push(`... and ${a.rows.length - 40} more`)
  out.push(a.rows.length ? 'Nothing was changed. lessons-repair writes the suggested globs (a .bak copy of the store file is kept; lessons-undo reverts the batch).' : 'Every live checklist line has a usable path or words.')
  return { ok: true, text: out.join('\n') }
}
async function repairTool(h: Host, project: string, repo: string): Promise<{ ok: boolean; text: string }> {
  if (!repo.startsWith('/')) return { ok: false, text: 'lessons-repair needs repo (an absolute path) or a registered project: the globs are derived from its files' }
  const home = await homeDir(h)
  const now = await h.clock.now()
  const files = await repoFiles(h, repo)
  if (!files) return { ok: false, text: `lessons-repair: git ls-files failed in ${repo}: nothing changed` }
  return withFolderLock(h, lockOf(home, project), async () => {
    const a = await auditRows(h, project, repo)
    const todo = a.rows.filter(r => r.junk && r.suggest.length)
    if (!todo.length) return { ok: true, text: `lessons-repair: nothing to repair (${a.rows.filter(r => r.junk).length} line(s) with junk paths, none with a derivable glob); nothing changed` }
    const file = lessonFile(home, project)
    const raw = await h.fs.read(file).catch(() => null)
    let bak = `${file}.bak`
    if (await h.fs.exists(bak).catch(() => false)) bak = `${file}.bak.${now}` // (the first backup is the untouched original: never overwritten)
    if (typeof raw === 'string') await atomicWrite(h, bak, raw)
    const all = await readLessons(h, project)
    const ops: Op[] = []
    const lines: string[] = []
    for (const r of todo) {
      const l = all.find(x => x.id === r.l.id && x.text === r.l.text && !x.dropped)
      if (!l) continue
      ops.push({ kind: 'update', id: l.id, old: { ...l } })
      lines.push(`#${l.id}: ${l.paths.length ? l.paths.join(', ') : '(none)'} -> ${r.suggest.join(', ')} (${r.how})`)
      l.paths = r.suggest
    }
    await logBatch(h, home, project, ops, now) // (the undo entry first)
    await writeLessons(h, home, project, all)
    return { ok: true, text: `lessons-repair: ${ops.length} line(s) got paths in ${file}; the copy before is ${bak} (lessons-undo reverts the batch). Nothing remote was touched.\n${lines.slice(0, 40).join('\n')}${lines.length > 40 ? `\n... and ${lines.length - 40} more` : ''}` }
  })
}

// ---- the lean_review actions of the lesson store (reviewtool.ts hands them over; null = not one of mine) ------------------------------
export const LESSON_ACTIONS = ['lessons', 'learn', 'lessons-list', 'lessons-rm', 'lessons-undo', 'lessons-verify', 'lessons-check', 'lessons-repair']
export async function lessonsTool(h: Host, project: string, i: any): Promise<{ ok: boolean; text: string } | null> {
  const action = typeof i?.action === 'string' ? i.action.trim() : ''
  if (!LESSON_ACTIONS.includes(action)) return null
  if (!slugOk(project)) return { ok: false, text: `lean_review ${action} needs a project name` }
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)
  if (action === 'lessons') return lessonsFor(h, { project, repo: str(i.repo) || undefined, base: str(i.base) || undefined, head: str(i.head) || undefined, paths: strs(i.paths), goal: str(i.goal) || undefined, budget: typeof i.budget === 'number' && i.budget > 0 ? i.budget : undefined })
  if (action === 'learn') return learnTool(h, project, i)
  if (action === 'lessons-list') return { ok: true, text: await listLessons(h, project) }
  if (action === 'lessons-rm') return str(i.which) ? removeLesson(h, project, str(i.which)) : { ok: false, text: 'lessons-rm needs which (the number from lessons-list, or a unique piece of the text)' }
  if (action === 'lessons-undo') return undoLessons(h, project)
  if (action === 'lessons-check') return checkTool(h, project, await repoOf(h, project, str(i.repo) || undefined))
  if (action === 'lessons-repair') return repairTool(h, project, await repoOf(h, project, str(i.repo) || undefined))
  const repo = await repoOf(h, project, str(i.repo) || undefined)
  if (!repo.startsWith('/')) return { ok: false, text: 'lessons-verify needs repo (an absolute path) or a registered project' }
  return { ok: true, text: (await verifyLessons(h, project, repo, i.apply === true)).lines.join('\n') }
}

// ---- 0.45 import --------------------------------------------------------------------------------------------------------------------
type Legacy = { family: Family; topic?: string; text: string; id?: number; added: string; batch: string; dropped?: boolean }
const fam = (cid: string): Family | null => (cid === 'shared-helpers' || cid.startsWith('shared-helpers-') ? 'shared-helpers' : cid === 'review-checklist' || cid.startsWith('review-checklist-') ? 'review-checklist' : null)
const topicSuffix = (cid: string): string | undefined => TOPIC_NAMES.find(t => cid.endsWith('-' + t) || new RegExp(`-${t}-\\d+$`).test(cid))
const LEGACY_FILES = ['cards.json', 'review-learned.json', 'review-learn-batches.json', 'review-learned-threads.json']
// every place 0.45 kept this state, per project: library/<p>/cards.json (the cards), <p>/review-learned.json (per-PR entries and the `_lessons`
// registry), <p>/review-learn-batches.json (the op log of `review learn --undo`), <p>/review-learned-threads.json (comment hashes)
const originals = (lean: string, p: string): Record<string, string> => ({ 'cards.json': `${lean}/library/${p}/cards.json`, 'review-learned.json': `${lean}/${p}/review-learned.json`, 'review-learn-batches.json': `${lean}/${p}/review-learn-batches.json`, 'review-learned-threads.json': `${lean}/${p}/review-learned-threads.json` })
const text = async (h: Host, p: string): Promise<string | null> => h.fs.read(p).then(t => (typeof t === 'string' ? t : null)).catch(() => null)

// the lines of one project's 0.45 files (the original, else the copy in legacy-0.45/lessons-<p>/)
async function legacyLessons(h: Host, lean: string, p: string): Promise<{ rows: Legacy[]; found: boolean }> {
  const src = originals(lean, p)
  const read = async (f: string) => { const t = (await text(h, src[f]!)) ?? (await text(h, `${lean}/${LEGACY}/lessons-${p}/${f}`)); if (t === null || !t.trim()) return null; try { return JSON.parse(t) as unknown } catch { return null } }
  const cards = await read('cards.json')
  const learned = asObj(await read('review-learned.json'))
  const rows: Legacy[] = []
  const have = new Set<string>()
  const reg = Array.isArray(learned._lessons) ? learned._lessons : []
  for (const e of reg) {
    const f = fam(String(asObj(e).cid ?? ''))
    const t = lineOf(String(asObj(e).line ?? ''))
    if (!f || !t) continue
    const row: Legacy = { family: f, topic: topicSuffix(String(e.cid)), text: t, id: Number.isInteger(e.id) ? e.id : undefined, added: typeof e.date === 'string' ? e.date.slice(0, 10) : '', batch: String(e.batch ?? 'legacy'), dropped: e.gone === true }
    const prev = rows.findIndex(r => norm(r.text) === norm(t))
    if (prev < 0) rows.push(row)
    else if (rows[prev]!.dropped && !row.dropped) rows[prev] = row // removed, then learned again: the live entry wins whatever the order
    have.add(norm(t))
  }
  const list: any[] = Array.isArray(cards) ? cards : Array.isArray(asObj(cards).cards) ? asObj(cards).cards : []
  for (const c of list) {
    const f = fam(String(asObj(c).id ?? ''))
    if (!f || c.archived) continue
    for (const line of String(c.text ?? '').split('\n')) {
      if (!line.startsWith('- ')) continue
      const t = lineOf(line)
      if (t && !have.has(norm(t))) { rows.push({ family: f, topic: c.topic && TOPIC_NAMES.includes(c.topic) ? c.topic : topicSuffix(String(c.id)), text: t, added: typeof c.updated === 'string' ? c.updated.slice(0, 10) : '', batch: 'legacy' }); have.add(norm(t)) }
    }
  }
  return { rows, found: cards !== null || Object.keys(learned).length > 0 }
}

// projects with anything of 0.45 here: registered ones, library/<p>/ folders, and copies already in legacy-0.45/
async function legacyProjects(h: Host, lean: string): Promise<string[]> {
  const names = new Set<string>()
  const projs = asObj(await readJson<unknown>(h, `${lean}/projects.json`, {}))
  for (const n of Object.keys(projs)) names.add(n)
  for (const d of await h.fs.list(`${lean}/library`).catch(() => [])) if (d.kind === 'dir') names.add(d.name)
  for (const d of await h.fs.list(`${lean}/${LEGACY}`).catch(() => [])) if (d.kind === 'dir' && d.name.startsWith('lessons-')) names.add(d.name.slice(8))
  return [...names].filter(slugOk).sort()
}

// how many live 0.45 lessons of a project are not in its store (the check and the doctor warn on it)
export async function pendingLegacy(h: Host, project: string): Promise<number> {
  const lean = leanDir(await homeDir(h))
  const store = new Set((await readLessons(h, project)).map(l => norm(l.text)))
  return (await legacyLessons(h, lean, project)).rows.filter(r => !r.dropped && !store.has(norm(r.text))).length
}

export async function importLegacyLessons(h: Host): Promise<{ lines: string[]; retry: boolean }> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  const lines: string[] = []
  let retry = false
  for (const p of await legacyProjects(h, lean)) {
    const copied: string[] = []
    for (const [f, from] of Object.entries(originals(lean, p))) {
      const body = await text(h, from)
      if (body === null) continue
      const to = `${lean}/${LEGACY}/lessons-${p}/${f}`
      if ((await text(h, to)) === body) continue
      try { await atomicWrite(h, to, body); copied.push(f) } catch { retry = true } // (the original is never touched)
    }
    if (copied.length) lines.push(`0.45 review files of ${p} copied to ${LEGACY}/lessons-${p}/: ${copied.join(', ')}`)
    const { rows } = await legacyLessons(h, lean, p)
    if (!rows.length) continue
    const now = await h.clock.now()
    try {
      const out = await withFolderLock(h, lockOf(home, p), async () => {
        const all = await readLessons(h, p)
        const known = new Set(all.map(l => norm(l.text))) // dropped ones count: a line the user removed is not brought back
        const ids = new Set(all.map(l => l.id))
        let added = 0
        let dropped = 0
        for (const r of rows) {
          if (known.has(norm(r.text))) continue
          known.add(norm(r.text))
          const id = r.id !== undefined && !ids.has(r.id) ? r.id : nextId(all)
          ids.add(id)
          const l = makeLesson(id, r.family, r.text, { source: '0.45', added: r.added || day(now), topic: r.topic, batch: r.batch })
          if (r.dropped) { ops_drop(l, r.added || day(now), '0.45: removed there'); dropped++ }
          all.push(l)
          added++
        }
        if (!added) return { added, dropped }
        await writeLessons(h, home, p, all)
        const m = await readJson<Meta>(h, metaFile(home, p), {})
        await atomicWrite(h, metaFile(home, p), JSON.stringify({ lastImport: now, imported: (m.imported ?? 0) + added, from: [...new Set([...(m.from ?? []), ...LEGACY_FILES.filter(f => copied.includes(f) || m.from?.includes(f))])] }, null, 1) + '\n')
        return { added, dropped }
      })
      if (out.added) lines.push(`review lessons of ${p}: ${out.added} imported from 0.45 (${out.added - out.dropped} live${out.dropped ? `, ${out.dropped} already removed there, kept as dropped` : ''}) into review-lessons.jsonl`)
    } catch {
      retry = true
    }
  }
  return { lines, retry }
}

// ---- status (lean_rules check, the doctor) --------------------------------------------------------------------------------------------
export type Status = { exists: boolean; live: number; dropped: number; byFamily: Record<string, number>; lastImport?: number; pending: number; max: number }
export async function lessonStatus(h: Host, project: string): Promise<Status> {
  const home = await homeDir(h)
  const all = await readLessons(h, project)
  const lv = live(all)
  const m = await readJson<Meta>(h, metaFile(home, project), {})
  return { exists: all.length > 0, live: lv.length, dropped: all.length - lv.length, byFamily: Object.fromEntries(FAMILIES.map(f => [f, lv.filter(l => l.family === f).length])), lastImport: m.lastImport, pending: await pendingLegacy(h, project).catch(() => 0), max: (await lessonCap(h)).max }
}
// 1.0.57: the path patterns of lessons (local and repo) that match no file of the repo at `ref`: such a lesson is never offered by its path
export function deadPaths(ls: Lesson[], files: string[]): { id: number; path: string }[] {
  const low = lowFiles(files)
  const memo = new Map<string, boolean>()
  const out: { id: number; path: string }[] = []
  for (const l of ls) for (const p of l.paths) {
    const k = clean(p).toLowerCase()
    if (!memo.has(k)) memo.set(k, !!k && pathHit(k, low))
    if (!memo.get(k)) out.push({ id: l.id, path: p })
  }
  return out
}
// the warning line (prepare, lean_rules check), '' when every path matches a file or the repo cannot be read. The last answer is kept in the
// mod's store: the doctor and the feedback export show it without running git (their checks run none)
const deadKey = (project: string) => `lessons.deadpaths.${project}`
export async function deadPathLine(h: Host, project: string, repo: string, ref = 'HEAD'): Promise<string> {
  if (!repo.startsWith('/') || !REF.test(ref)) return ''
  const files = await git(h, repo, 'ls-tree', '-r', '--name-only', ref)
  const list = (files ?? '').split('\n').filter(Boolean)
  if (!list.length) return '' // (git said nothing: no warning about every path)
  const dead = deadPaths(await withRepo(h, live(await readLessons(h, project)), repo, ref), list)
  const ids = new Set(dead.map(d => d.id)).size
  const line = dead.length ? `WARNING ${dead.length} lesson path pattern(s) of ${project} match no file in the repo (${ids} lesson(s) never offered by that path): ${dead.slice(0, 8).map(d => `${idText(d.id)} ${d.path}`).join('; ')}${dead.length > 8 ? `; and ${dead.length - 8} more` : ''}. Fix local ones with lean_review lessons-check / lessons-repair, repo ones (#r) in .lean-agent/lessons` : ''
  await h.store.set(deadKey(project), line).catch(() => undefined)
  return line
}
// `look`: ask git now (lean_rules check); else the last line prepare or a check left (the doctor: no git)
export async function lessonLines(h: Host, project: string, look = false): Promise<string[]> {
  const s = await lessonStatus(h, project)
  const out: string[] = []
  const kept = async () => { const v = await h.store.get(deadKey(project)).catch(() => ''); return typeof v === 'string' ? v : '' }
  const dead = look ? await deadPathLine(h, project, await repoOf(h, project)).catch(() => '') : await kept()
  if (dead) out.push(`WARN: ${dead.replace(/^WARNING /, '')}`)
  if (s.pending) out.push(`WARN: ${s.pending} 0.45 review lesson(s) of ${project} are not imported into the store: run migrate (it copies them to ${LEGACY}/ and imports them; safe to repeat)`)
  if (s.exists) out.push(`review lessons: ${s.live} live (${FAMILIES.map(f => `${f} ${s.byFamily[f]}`).join(', ')}), ${s.dropped} dropped, cap ${s.max}, last import ${s.lastImport ? day(s.lastImport) : 'never'}${s.live >= s.max ? ' OVER THE CAP: no line can be added until some are removed (verify, rm)' : ''}`)
  else if (!s.pending) out.push('review lessons: none yet (review-learn adds them)')
  return out
}
