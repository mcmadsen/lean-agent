// 1.0.57: review lessons shared through the repo. `.lean-agent/lessons/*.md`: `paths:` frontmatter (the globs, as in a rule file; optional
// `topic:`, `family: shared-helpers`, `broad: true`), one lesson per bullet. Review prepare reads them at the merge base (a change cannot
// bring lessons into its own review) and merges them with the local store (reviewlessons.ts withRepo). `lessons-list` with `apply: true`
// writes the local store's live lines into this format, in a registered worktree only: committing and pushing them goes through the push gate.
import type { Host } from './state'
import { atomicWrite, mkdirp } from './state'
import { pathsOf } from './rules'
import { FAMILIES, REPO_ID, TOPIC_NAMES, lineOf, makeLesson, readLessons, setRepoLessons } from './reviewlessons'
import type { Family, Lesson } from './reviewlessons'

export const LESSON_DIR = '.lean-agent/lessons'
const MAX_FILES = 50
const MAX_REPO_LESSONS = 300
const fm = (t: string) => /^---\r?\n([\s\S]*?)\r?\n---/.exec(t)?.[1] ?? ''
const field = (t: string, k: string) => new RegExp(`^${k}:[ \\t]*["']?([\\w-]+)`, 'm').exec(fm(t))?.[1] ?? ''
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?;:,]+$/, '').trim()

// the lessons of one file; ids from `start` on
export function parseLessonFile(name: string, text: string, start: number): Lesson[] {
  const paths = pathsOf(text)
  const family: Family = field(text, 'family') === 'shared-helpers' ? 'shared-helpers' : 'review-checklist'
  const topic = field(text, 'topic')
  const broad = field(text, 'broad') === 'true'
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/<!--[\s\S]*?-->/g, '')
  const out: Lesson[] = []
  for (const m of body.matchAll(/^\s*[-*]\s+(.+)$/gm)) {
    const t = lineOf(m[1]!)
    if (!t) continue
    const l = makeLesson(start + out.length, family, t, { source: `repo:${LESSON_DIR}/${name}`, added: '', ...(TOPIC_NAMES.includes(topic) ? { topic } : {}) })
    if (broad) { l.paths = []; l.broad = true } else if (paths.length) l.paths = paths.slice(0, 6)
    out.push(l)
  }
  return out
}

const git = async (h: Host, repo: string, ...a: string[]): Promise<string | null> => {
  const r = await h.process.run(['git', '-C', repo, ...a], { timeoutMs: 15_000 }).catch(() => null)
  return r && r.exitCode === 0 ? r.stdout : null
}
// the repo lessons at `ref` (a commit of the checkout): read from git, never from the working tree
export async function repoLessons(h: Host, repo: string, ref: string): Promise<Lesson[]> {
  if (!/^[\w][\w./@^~-]*$/.test(ref)) return []
  const names = await git(h, repo, 'ls-tree', '-r', '--name-only', ref, '--', LESSON_DIR)
  if (!names) return []
  const out: Lesson[] = []
  for (const p of names.split('\n').filter(f => f.endsWith('.md')).sort().slice(0, MAX_FILES)) {
    const t = await git(h, repo, 'show', `${ref}:${p}`)
    if (t) out.push(...parseLessonFile(p.slice(LESSON_DIR.length + 1), t.slice(0, 64_000), REPO_ID + 1 + out.length))
    if (out.length >= MAX_REPO_LESSONS) break
  }
  return out.slice(0, MAX_REPO_LESSONS)
}
setRepoLessons(repoLessons)

// ---- export ---------------------------------------------------------------------------------------------------------------------------
const slug = (s: string) => s.toLowerCase().replace(/\*+/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'general'
export function lessonFileText(family: Family, topic: string, paths: string[], broad: boolean, lines: string[]): string {
  const head = ['---', ...(paths.length ? ['paths:', ...paths.map(p => `  - "${p}"`)] : []), ...(broad ? ['broad: true'] : []), ...(family === 'shared-helpers' ? ['family: shared-helpers'] : [`topic: ${topic}`]), '---']
  return `${head.join('\n')}\n<!-- review lessons (lean-agent): one per bullet; paths: the globs of the files each applies to -->\n${lines.map(l => `- ${l}`).join('\n')}\n`
}
export async function exportLessons(h: Host, project: string, checkout: string): Promise<{ ok: boolean; text: string }> {
  const local = (await readLessons(h, project)).filter(l => !l.dropped && FAMILIES.includes(l.family) && !l.source.startsWith('repo:'))
  if (!local.length) return { ok: true, text: `no local review lessons of ${project} to export; nothing was written` }
  const have = await repoLessons(h, checkout, 'HEAD')
  const dir = `${checkout}/${LESSON_DIR}`
  const groups = new Map<string, Lesson[]>()
  let skipped = 0
  for (const l of local) {
    if (have.some(r => norm(r.text) === norm(l.text))) { skipped++; continue }
    const k = JSON.stringify([l.family, l.family === 'shared-helpers' ? '' : l.topic, l.broad ? [] : l.paths, !!l.broad])
    groups.set(k, [...(groups.get(k) ?? []), l])
  }
  await mkdirp(h, dir)
  const written: string[] = []
  const used = new Set<string>()
  let n = 0
  for (const [k, ls] of groups) {
    const [family, topic, paths, broad] = JSON.parse(k) as [Family, string, string[], boolean]
    const base = `${family === 'shared-helpers' ? 'helpers' : topic}-${broad || !paths.length ? 'general' : slug(paths[0]!)}`
    // a file of the same name: added to when it has the same frontmatter, else the next free name
    for (let i = 1; ; i++) {
      const name = `${base}${i > 1 ? `-${i}` : ''}.md`
      if (used.has(name)) continue
      const cur = await h.fs.read(`${dir}/${name}`).then(t => (typeof t === 'string' ? t : null)).catch(() => null)
      const want = lessonFileText(family, topic, paths, broad, [])
      if (cur !== null && fm(cur) !== fm(want)) continue
      const old = cur === null ? [] : parseLessonFile(name, cur, 0).map(l => l.text)
      const add = ls.map(l => l.text).filter(t => !old.some(o => norm(o) === norm(t)))
      await atomicWrite(h, `${dir}/${name}`, cur === null ? lessonFileText(family, topic, paths, broad, add) : `${cur.replace(/\n*$/, '\n')}${add.map(t => `- ${t}`).join('\n')}\n`)
      used.add(name)
      written.push(`${LESSON_DIR}/${name} (${add.length})`)
      n += add.length
      break
    }
  }
  return { ok: true, text: `exported ${n} local review lesson(s) of ${project} to ${written.length} file(s) in ${checkout}: ${written.join(', ') || 'none'}${skipped ? `; ${skipped} already in the repo` : ''}. Nothing is committed or pushed: read the files, commit them, and the push goes through the review gate and the user's yes at the desk. Teammates' reviews read them once they are on the target branch.` }
}
