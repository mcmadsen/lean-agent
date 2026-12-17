import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { exportLessons, lessonFileText, parseLessonFile, repoLessons } from './reviewlessonsrepo'
import { REPO_ID, briefLessons, deadPathLine, deadPaths, lessonLines, makeLesson } from './reviewlessons'

// 1.0.57: review lessons shared through the repo (.lean-agent/lessons/*.md), merged with the local store; dead path patterns are warned about
const L = '/h/.lean-agent'
const MB = 'a'.repeat(40)
const TREE = ['src/auth/login.ts', 'src/auth/codes.ts', 'src/api/orders.ts', '.lean-agent/lessons/security-src-auth.md', '.lean-agent/lessons/notes.txt']
const FILE = `---\npaths:\n  - "src/auth/**"\ntopic: security\n---\n<!-- review lessons -->\n- A one-time code is consumed atomically and refused on replay.\n- Every route under auth states who may call it.\n`
const local = (id: number, text: string, paths: string[]) => JSON.stringify({ ...makeLesson(id, 'review-checklist', text, { source: 'test', added: '2026-01-01', topic: 'security' }), paths })

function rig(o: { files?: Record<string, string>; tree?: string[] } = {}) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ proj: { path: '/repo' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ project: 'proj' }))
  const files: Record<string, string> = o.files ?? { '.lean-agent/lessons/security-src-auth.md': FILE }
  const tree = o.tree ?? TREE
  const shown: string[] = []
  h.git.handler = a => {
    const i = a.indexOf('-C') >= 0 ? 2 : 0
    const cmd = a[i]
    if (cmd === 'ls-tree') { const dir = a.includes('--') ? a[a.indexOf('--') + 1]! : ''; return { exitCode: 0, stdout: tree.filter(f => !dir || f.startsWith(dir + '/')).join('\n') + '\n' } }
    if (cmd === 'show') { const [ref, p] = a[i + 1]!.split(/:(.*)/); shown.push(ref!); return files[p!] !== undefined ? { exitCode: 0, stdout: files[p!]! } : { exitCode: 128, stdout: '' } }
    return { exitCode: 1, stdout: '' }
  }
  return { h, shown }
}

test('parseLessonFile: paths frontmatter, topic, family, broad; one lesson per bullet; comments are not lessons', () => {
  const ls = parseLessonFile('security-src-auth.md', FILE, REPO_ID + 1)
  expect(ls.map(l => [l.id, l.paths, l.topic, l.family, l.source])).toEqual([
    [REPO_ID + 1, ['src/auth/**'], 'security', 'review-checklist', 'repo:.lean-agent/lessons/security-src-auth.md'],
    [REPO_ID + 2, ['src/auth/**'], 'security', 'review-checklist', 'repo:.lean-agent/lessons/security-src-auth.md'],
  ])
  const b = parseLessonFile('x.md', '---\nbroad: true\nfamily: shared-helpers\n---\n- parseDate (src/lib/dates.ts): the date parser\n', 5)
  expect([b[0]!.broad, b[0]!.paths, b[0]!.family]).toEqual([true, [], 'shared-helpers'])
  // the exporter writes what the parser reads
  const back = parseLessonFile('y.md', lessonFileText('review-checklist', 'api', ['src/api/**', 'src/x.ts'], false, ['Check the owner of an order id.']), 1)
  expect([back[0]!.paths, back[0]!.topic, back[0]!.text]).toEqual([['src/api/**', 'src/x.ts'], 'api', 'Check the owner of an order id.'])
})

test('prepare\'s lessons: the repo file is read from git at the given ref (only .md under .lean-agent/lessons), merged with the local store, a line both hold offered once as the local one', { timeoutMs: 20_000 }, async () => {
  const { h, shown } = rig()
  h.files.set(`${L}/proj/review-lessons.jsonl`, local(1, 'A one-time code is consumed atomically and refused on replay.', ['src/auth/**']) + '\n')
  expect((await repoLessons(h.host, '/repo', MB)).length).toBe(2)
  expect(shown.every(r => r === MB)).toBe(true)
  const diff = 'diff --git a/src/auth/codes.ts b/src/auth/codes.ts\n+++ b/src/auth/codes.ts\n@@ -1,0 +1,1 @@\n+export const verify = () => 1\n'
  const r = await briefLessons(h.host, 'proj', ['src/auth/codes.ts'], diff, undefined, { repo: '/repo', ref: MB })
  expect(r.offered.total).toBe(2) // the local line and ONE repo line (the duplicate is the local one)
  expect(r.text).toContain('#1')
  expect(r.text).toContain(`#r${2}`)
  expect(r.text).toContain('Every route under auth states who may call it.')
  // no repo given: the local store alone, as before
  expect((await briefLessons(h.host, 'proj', ['src/auth/codes.ts'], diff)).offered.total).toBe(1)
})

test('dead path patterns: a local or repo lesson whose glob matches no file is warned about in prepare\'s line and in the doctor\'s lines', { timeoutMs: 20_000 }, async () => {
  const gone = `---\npaths:\n  - "src/legacy/**"\n---\n- Old rule.\n`
  const { h } = rig({ files: { '.lean-agent/lessons/security-src-auth.md': FILE, '.lean-agent/lessons/old.md': gone }, tree: [...TREE, '.lean-agent/lessons/old.md'] })
  h.files.set(`${L}/proj/review-lessons.jsonl`, [local(1, 'Rate limits cover the code routes.', ['src/routes/codes/**']), local(2, 'Orders check the owner.', ['src/api/*.ts'])].join('\n') + '\n')
  expect(deadPaths([makeLesson(3, 'review-checklist', 'x', { source: '', added: '' })].map(l => ({ ...l, paths: ['SRC/AUTH/LOGIN.TS', 'nope/**'] })), TREE)).toEqual([{ id: 3, path: 'nope/**' }])
  const line = await deadPathLine(h.host, 'proj', '/repo', 'HEAD')
  expect(line).toContain('WARNING 2 lesson path pattern(s) of proj match no file in the repo')
  expect(line).toContain('#1 src/routes/codes/**')
  expect(line).toContain('src/legacy/**')
  expect(line).not.toContain('#2 ')
  expect((await lessonLines(h.host, 'proj')).some(l => l.startsWith('WARN: 2 lesson path pattern(s)'))).toBe(true)
  // every path matches: no line
  const ok = rig()
  ok.h.files.set(`${L}/proj/review-lessons.jsonl`, local(2, 'Orders check the owner.', ['src/api/*.ts']) + '\n')
  expect(await deadPathLine(ok.h.host, 'proj', '/repo', 'HEAD')).toBe('')
})

test('export: the local lines go into .lean-agent/lessons files grouped by topic and paths, lines already in the repo are skipped, a second export adds nothing; lessons-list apply refuses a checkout that is no registered worktree', { timeoutMs: 20_000 }, async () => {
  const { h } = rig()
  h.files.set(`${L}/proj/review-lessons.jsonl`, [
    local(1, 'A one-time code is consumed atomically and refused on replay.', ['src/auth/**']),
    local(2, 'Tokens are revoked on password change.', ['src/auth/**']),
    local(3, 'Orders check the owner of the order id.', ['src/api/*.ts']),
  ].join('\n') + '\n')
  const r = await exportLessons(h.host, 'proj', '/wt')
  expect(r.ok).toBe(true)
  expect(r.text).toContain('exported 2 local review lesson(s)')
  expect(r.text).toContain('1 already in the repo')
  expect(r.text).toContain('Nothing is committed or pushed')
  const auth = h.files.get('/wt/.lean-agent/lessons/security-src-auth.md')!
  expect(auth).toContain('paths:\n  - "src/auth/**"')
  expect(auth).toContain('- Tokens are revoked on password change.')
  expect(auth).not.toContain('one-time code')
  expect(h.files.get('/wt/.lean-agent/lessons/security-src-api-ts.md')).toContain('- Orders check the owner of the order id.')
  expect((await exportLessons(h.host, 'proj', '/wt')).text).toContain('exported 0 local review lesson(s)')
  const t = await threadTool(h.host, 't1', 'lean_review', { project: 'proj', action: 'lessons-list', apply: true, repo: '/not/registered' })
  expect(t.ok).toBe(false)
  expect(t.text).toContain('registered worktree')
  // without apply, lessons-list still only lists
  expect((await threadTool(h.host, 't1', 'lean_review', { project: 'proj', action: 'lessons-list' })).text).toContain('Orders check the owner')
})
