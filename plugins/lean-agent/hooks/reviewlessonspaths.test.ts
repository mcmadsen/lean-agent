import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { checkPaths, derivePaths, globSyntax, makeLesson, readLessons, removeLesson } from './reviewlessons'

// 1.0.31: a lesson's paths are path GLOBS that the repo's own files can match; junk is rejected, the rest derived by script
const L = '/h/.lean-agent'
const TREE = ['src/vault/groups.ts', 'src/vault/members.ts', 'src/auth/sso.ts', 'src/auth/login.ts', 'src/lib/dates.ts', 'src/ui/Button.tsx', 'README.md']

function rig(tree: string[] | null = TREE) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ proj: { path: '/repo' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ project: 'proj' }))
  h.git.handler = a => {
    const s = a.join(' ')
    if (s.includes('ls-files')) return tree ? { exitCode: 0, stdout: tree.join('\n') + '\n' } : { exitCode: 1, stdout: '' }
    if (s.includes('rev-parse')) return { exitCode: a.includes('HEAD^{commit}') ? 0 : 1, stdout: 'x\n' }
    return { exitCode: 1, stdout: '' }
  }
  return { h, tool: (i: any) => threadTool(h.host, 't1', 'lean_review', { project: 'proj', ...i }) }
}

test('globSyntax and checkPaths: globs and files pass; identifiers, phrases and words with no match are rejected with a reason and an example; a glob matching nothing is a warning', () => {
  for (const ok of ['src/auth/**', 'src/lib/dates.ts', '**/*.test.ts', 'docs/', 'README.md', 'a/b']) expect(globSyntax(ok)).toBe('')
  expect(globSyntax('vault Id/group')).toContain('has a space')
  expect(globSyntax('logger')).toContain('no / , * or file extension')
  expect(globSyntax('src//x')).toContain('empty')
  expect(globSyntax('src/a(b)')).toContain('characters')
  const c = checkPaths(['src/Auth/**', 'vaultId/groupId', 'fail-open/fail-closed', 'src/newarea/**', 'SRC/LIB/DATES.TS', 'two words'], TREE)
  expect(c.keep).toEqual(['src/Auth/**', 'src/newarea/**', 'SRC/LIB/DATES.TS']) // (case-insensitive against the tree)
  expect(c.notes.join('\n')).toContain('path "vaultId/groupId" rejected: matches no file in the repo and is no glob')
  expect(c.notes.join('\n')).toContain('e.g. src/auth/** or src/lib/dates.ts')
  expect(c.notes.join('\n')).toContain('warning: path "src/newarea/**" matches no file in the repo')
  expect(c.notes.join('\n')).toContain('has a space')
  // no repo: the syntax only
  expect(checkPaths(['vaultId/groupId', 'two words'], null).keep).toEqual(['vaultId/groupId'])
})

test('derivePaths: the finding\'s own file first, else the top 3 directories whose file names the words match', () => {
  expect(derivePaths('anything', TREE, 'src/lib/dates.ts')).toEqual({ paths: ['src/lib/dates.ts'], how: "the finding's own file" })
  expect(derivePaths('anything', TREE, 'src/auth/gone.ts').paths).toEqual(['src/auth/**'])
  const d = derivePaths('Check the vault group membership before changing the login', TREE)
  expect(d.paths[0]).toBe('src/vault/**')
  expect(d.paths.length).toBeLessThanOrEqual(3)
  expect(d.how).toContain('matched file names')
  expect(derivePaths('zzz qqq', TREE).paths).toEqual([])
})

test('learn checks paths: junk is dropped and derived, a glob with no file is a warning, no path = refused with the fix, broad: true stores paths [] (after "broad")', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  const r = await tool({ action: 'learn', checklist: [
    'Before adding a date parser, reuse src/lib/dates.ts',
    'When changing vaultId/groupId handling, check the vault group membership',
    'Decide fail-open/fail-closed explicitly in the auth sso check',
    'Phoneless/SSO users must not hit the SMS step',
    { text: 'Check the backoff of every retry loop', file: 'src/lib/dates.ts' },
    { text: 'Never ship a feature flag without an owner', broad: true },
    { text: 'Exports need the version bumped', paths: ['src/newarea/**'] },
  ] })
  expect(r.ok).toBe(true)
  const all = await readLessons(h.host, 'proj')
  const by = (s: string) => all.find(l => l.text.includes(s))!
  expect(by('date parser').paths).toEqual(['src/lib/dates.ts'])
  expect(by('vaultId').paths).toEqual(['src/vault/**'])
  expect(r.text).toContain('path "vaultId/groupId" rejected')
  expect(r.text).toContain('paths derived from the words of the line matched file names in src/vault')
  expect(by('fail-open').paths).toEqual(['src/auth/**'])
  expect(all.some(l => l.text.includes('Phoneless'))).toBe(false)
  expect(r.text).toContain('NOT added: no valid path for "Phoneless/SSO users')
  expect(r.text).toContain('{text, file: "src/x.ts"}')
  expect(r.text).toContain('{text, broad: true}')
  expect(by('backoff').paths).toEqual(['src/lib/dates.ts'])
  expect(r.text).toContain("paths derived from the finding's own file")
  expect(by('feature flag').paths).toEqual([])
  expect(by('feature flag').broad).toBe(true)
  expect(by('Exports').paths).toEqual(['src/newarea/**'])
  expect(r.text).toContain('warning: path "src/newarea/**" matches no file in the repo')
  // the learner can say it for the refused line too
  const again = await tool({ action: 'learn', checklist: [{ text: 'Phoneless/SSO users must not hit the SMS step', broad: true }] })
  expect(again.text).toContain('broad: true')
  expect((await readLessons(h.host, 'proj')).find(l => l.text.includes('Phoneless'))?.paths).toEqual([])
})

test('learn without a repo to read: the syntax is checked, the lesson is stored, and the answer says the paths were not checked against files', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig(null)
  const r = await tool({ action: 'learn', checklist: ['Check the vault group membership before changing it'] })
  expect(r.ok).toBe(true)
  expect(r.text).toContain("paths were NOT checked against the repo's files")
  expect((await readLessons(h.host, 'proj'))).toHaveLength(1)
  expect(makeLesson(1, 'review-checklist', 'x', { source: 't', added: '2026-01-01' }).paths).toEqual([])
})

test('lessons-check lists junk and empty paths and generic-only lines with a derived suggestion, changing nothing; lessons-repair keeps a .bak and writes the globs; undo reverts', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig([...TREE, 'src/lib/logger.ts'])
  const mk = (id: number, text: string, paths: string[], extra: Record<string, unknown> = {}) => ({ ...makeLesson(id, 'review-checklist', text, { source: 't', added: '2026-01-01' }), paths, ...extra })
  const rows = [
    mk(1, 'When changing vaultId/groupId handling, check the vault group membership', ['vaultId/groupId']),
    mk(2, 'Prefer the logger over a mock comment candidate', []),
    mk(3, 'Before adding a date parser, reuse the dates helper', ['src/lib/dates.ts']),
    mk(4, 'Never ship a feature flag without an owner', [], { broad: true }),
    mk(5, 'Phoneless/SSO users must not hit the SMS step', ['Phoneless/SSO']),
    mk(6, 'An old vault line', ['vaultId/groupId'], { dropped: '2026-02-01' }),
  ]
  const STORE = `${L}/proj/review-lessons.jsonl`
  const before = rows.map(r => JSON.stringify(r)).join('\n') + '\n'
  h.files.set(STORE, before)
  const c = await tool({ action: 'lessons-check' })
  expect(c.ok).toBe(true)
  expect(c.text).toContain('6 lines (5 live checklist lines checked, paths matched against 8 repo files)')
  expect(c.text).toContain('empty or junk paths: 3 (#1 #2 #5)')
  expect(c.text).toContain('only generic words')
  expect(c.text).toMatch(/generic words \(logger, metric, comment, mock, candidate \.\.\.\) and no path: 1 \(#2\)/)
  expect(c.text).toContain('#1 [other] junk paths (vaultId/groupId)')
  expect(c.text).toContain('suggest src/vault/** (the words of the line matched file names in src/vault)')
  expect(c.text).toContain('suggest src/lib/**')
  expect(c.text).toContain('nothing found: give it a file or paths, or broad: true')
  expect(c.text).not.toContain('#3 ')
  expect(c.text).not.toContain('#4 ')
  expect(c.text).not.toContain('#6 ')
  expect(h.files.get(STORE)).toBe(before) // read-only
  expect(h.files.has(`${STORE}.bak`)).toBe(false)
  const r = await tool({ action: 'lessons-repair' })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('2 line(s) got paths')
  expect(r.text).toContain('Nothing remote was touched')
  expect(h.files.get(`${STORE}.bak`)).toBe(before)
  const after = await readLessons(h.host, 'proj')
  const p = (id: number) => after.find(l => l.id === id)!.paths
  expect(p(1)).toEqual(['src/vault/**'])
  expect(p(2)).toEqual(['src/lib/**'])
  expect(p(3)).toEqual(['src/lib/dates.ts'])
  expect(p(4)).toEqual([])
  expect(p(5)).toEqual(['Phoneless/SSO']) // (nothing derivable: left for the learner)
  expect(p(6)).toEqual(['vaultId/groupId'])
  // a second repair finds nothing derivable and keeps the first backup
  const again = await tool({ action: 'lessons-repair' })
  expect(again.text).toContain('nothing to repair')
  expect(h.files.get(`${STORE}.bak`)).toBe(before)
  expect((await tool({ action: 'lessons-check' })).text).toContain('empty or junk paths: 1 (#5)')
  // undo brings the old paths back
  expect((await tool({ action: 'lessons-undo' })).ok).toBe(true)
  expect((await readLessons(h.host, 'proj')).find(l => l.id === 1)!.paths).toEqual(['vaultId/groupId'])
  // repair needs a repo to derive from
  const none = rig(null)
  none.h.files.set(STORE, before)
  const nr = await none.tool({ action: 'lessons-repair' })
  expect(nr.ok).toBe(false)
  expect(none.h.files.get(STORE)).toBe(before)
})

test('learn with an explicit scope: broad: true widens a live path-limited line, a scoped item re-adds a removed line, a bare string stays blocked', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', paths: ['src/vault/**'] }] })
  expect((await readLessons(h.host, 'proj'))[0]!.paths).toEqual(['src/vault/**'])
  // the same text again with broad: true: the live line becomes broad, paths [], and the answer says so
  const wide = await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', broad: true }] })
  expect(wide.text).toContain('now broad: stored with paths [] and applies to every change (was src/vault/**)')
  expect(wide.text).not.toContain('already there')
  const l1 = (await readLessons(h.host, 'proj'))[0]!
  expect(l1.paths).toEqual([])
  expect(l1.broad).toBe(true)
  // lessons-undo brings the narrow scope back and clears broad
  expect((await tool({ action: 'lessons-undo' })).ok).toBe(true)
  const back = (await readLessons(h.host, 'proj'))[0]!
  expect(back.paths).toEqual(['src/vault/**'])
  expect(back.broad).toBeUndefined()
  await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', broad: true }] })
  // the same again changes nothing; a bare string never rescopes
  expect((await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', broad: true }] })).text).toContain('already there')
  await tool({ action: 'learn', checklist: ['Never ship a feature flag without an owner'] })
  expect((await readLessons(h.host, 'proj'))[0]!.broad).toBe(true)
  // paths on a broad line never narrow it (a broad line already covers them)
  const onBroad = await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', paths: ['src/auth/**'] }] })
  expect(onBroad.text).toContain('already there')
  const l2 = (await readLessons(h.host, 'proj'))[0]!
  expect(l2.paths).toEqual([])
  expect(l2.broad).toBe(true)
  // removed: a bare re-add stays blocked and says how; ONLY broad: true brings it back (paths and file never do)
  await tool({ action: 'lessons-rm', which: 'feature flag' })
  const bare = await tool({ action: 'learn', checklist: ['Never ship a feature flag without an owner'] })
  expect(bare.text).toContain('removed earlier, not added again')
  expect(bare.text).toContain('to bring it back give {text, broad: true}')
  expect((await readLessons(h.host, 'proj')).filter(l => !l.dropped)).toHaveLength(0)
  const byPaths = await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', paths: ['src/auth/**'] }] })
  expect(byPaths.text).toContain('removed earlier, not added again')
  expect((await readLessons(h.host, 'proj')).filter(l => !l.dropped)).toHaveLength(0)
  // a file alone (the normal form of a finding) does not revive it either
  const byFile = await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', file: 'src/auth/sso.ts' }] })
  expect(byFile.text).toContain('removed earlier, not added again')
  expect((await readLessons(h.host, 'proj')).filter(l => !l.dropped)).toHaveLength(0)
  const re = await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', broad: true }] })
  expect(re.text).toContain('(re-added: it was removed earlier)')
  const live = (await readLessons(h.host, 'proj')).filter(l => !l.dropped)
  expect(live).toHaveLength(1)
  expect(live[0]!.paths).toEqual([])
  expect(live[0]!.broad).toBe(true)
})

test('learn: a line dropped as upstreamed is not "removed earlier" and broad: true does not bring it back (own wording)', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  await tool({ action: 'learn', checklist: [{ text: 'Never ship a feature flag without an owner', paths: ['src/vault/**'] }] })
  await removeLesson(h.host, 'proj', 1, 'upstreamed')
  for (const item of [{ text: 'Never ship a feature flag without an owner', broad: true }, { text: 'Never ship a feature flag without an owner', paths: ['src/auth/**'] }]) {
    const r = await tool({ action: 'learn', checklist: [item] })
    expect(r.text).toContain("upstreamed (it now lives in the repo's own rules or files), not added again")
    expect(r.text).not.toContain('removed earlier')
  }
  expect((await readLessons(h.host, 'proj')).filter(l => !l.dropped)).toHaveLength(0)
})

test('learn: {text, paths} on a live line ADDS the valid paths (de-duplicated, cap 6) and says so; it never replaces or moves them', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  const text = 'Check the billing owner before changing the invoice rules'
  await tool({ action: 'learn', checklist: [{ text, paths: ['src/vault/**'] }] })
  const r = await tool({ action: 'learn', checklist: [{ text, paths: ['src/auth/**', 'src/vault/**'] }] })
  expect(r.text).toContain('paths added: src/auth/** (now src/vault/**, src/auth/**)')
  expect((await readLessons(h.host, 'proj'))[0]!.paths).toEqual(['src/vault/**', 'src/auth/**'])
  expect((await tool({ action: 'learn', checklist: [{ text, paths: ['src/auth/**'] }] })).text).toContain('already there')
  const cap = await tool({ action: 'learn', checklist: [{ text, paths: ['a1/**', 'a2/**', 'a3/**', 'a4/**', 'a5/**'] }] })
  expect(cap.text).toContain('the cap is 6 paths, a5/** not kept')
  expect((await readLessons(h.host, 'proj'))[0]!.paths).toEqual(['src/vault/**', 'src/auth/**', 'a1/**', 'a2/**', 'a3/**', 'a4/**'])
})

test('learn: a live line with two paths hit by {text, file} keeps both paths (a file never rescopes)', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  await tool({ action: 'learn', checklist: [{ text: 'Check the owner of every shared helper before reuse', paths: ['src/vault/**', 'src/auth/**'] }] })
  expect((await readLessons(h.host, 'proj'))[0]!.paths).toEqual(['src/vault/**', 'src/auth/**'])
  const r = await tool({ action: 'learn', checklist: [{ text: 'Check the owner of every shared helper before reuse', file: 'src/vault/groups.ts' }] })
  expect(r.text).toContain('already there')
  const l = (await readLessons(h.host, 'proj'))[0]!
  expect(l.paths).toEqual(['src/vault/**', 'src/auth/**'])
})

test('learn: paths that were all invalid never rescope a live line to folders derived from its words; broad: true with bad paths still goes broad', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  const text = 'Check the vault group membership before changing it'
  await tool({ action: 'learn', checklist: [{ text, paths: ['src/auth/**'] }] })
  const r = await tool({ action: 'learn', checklist: [{ text, paths: ['vaultId/groupId'] }] })
  expect(r.text).toContain('scope not changed: no valid path in vaultId/groupId')
  expect(r.text).toContain('rejected')
  expect(r.text).not.toContain('derived')
  const l = (await readLessons(h.host, 'proj'))[0]!
  expect(l.paths).toEqual(['src/auth/**']) // (not src/vault/**, which its words would derive)
  expect(l.broad).toBeUndefined()
  const b = await tool({ action: 'learn', checklist: [{ text, paths: ['vaultId/groupId'], broad: true }] })
  expect(b.text).toContain('now broad')
  const w = (await readLessons(h.host, 'proj'))[0]!
  expect(w.paths).toEqual([])
  expect(w.broad).toBe(true)
})

test('learn: only the SAME text rescopes a live line or revives a removed one; a merely similar line is left alone and says so', { timeoutMs: 20_000 }, async () => {
  const { h, tool } = rig()
  await tool({ action: 'learn', checklist: [{ text: 'Check vault IDs are validated', paths: ['src/vault/**'] }] })
  const other = 'Check vault IDs are validated in the CLI'
  const sim = await tool({ action: 'learn', checklist: [{ text: other, broad: true }] })
  expect(sim.text).toContain('similar to #1 (Check vault IDs are validated): scope not changed; give the same text to change its scope')
  const sp = await tool({ action: 'learn', checklist: [{ text: other, paths: ['src/auth/**'] }] })
  expect(sp.text).toContain('similar to #1')
  let l = (await readLessons(h.host, 'proj'))[0]!
  expect(l.paths).toEqual(['src/vault/**'])
  expect(l.broad).toBeUndefined()
  // the same text (case, spaces and trailing punctuation do not matter) widens
  const eq = await tool({ action: 'learn', checklist: [{ text: '  check vault ids  are validated. ', broad: true }] })
  expect(eq.text).toContain('now broad')
  l = (await readLessons(h.host, 'proj'))[0]!
  expect(l.paths).toEqual([])
  expect(l.broad).toBe(true)
  // removed: the same text + broad: true re-adds; a similar text + broad: true stays blocked
  await tool({ action: 'lessons-rm', which: '1' })
  const simRm = await tool({ action: 'learn', checklist: [{ text: other, broad: true }] })
  expect(simRm.text).toContain('removed earlier, not added again')
  expect((await readLessons(h.host, 'proj')).filter(x => !x.dropped)).toHaveLength(0)
  const re = await tool({ action: 'learn', checklist: [{ text: 'Check vault IDs are validated', broad: true }] })
  expect(re.text).toContain('(re-added: it was removed earlier)')
  expect((await readLessons(h.host, 'proj')).filter(x => !x.dropped)).toHaveLength(1)
})
