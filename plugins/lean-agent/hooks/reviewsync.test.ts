import { expect, test } from 'claude-code/testing'
import { followupsOf, syncOf, syncText } from './reviewsync'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { noteReviewerCall, degradedOf } from './reviewbrief'

// 1.0.57: a merge of main into develop with nothing resolved by hand is recognised by git, never by a model
const S = (c: string) => c.repeat(40)
const MB = S('a'), M1 = S('b'), M2 = S('c'), DEV = S('d'), MAIN1 = S('e'), MAIN2 = S('f'), AUTO = S('1'), TREE1 = S('2')
type R = { exitCode: number; stdout: string } | null
function gitOf(o: { list?: string; remote?: Record<string, string>; trees?: Record<string, R>; own?: Record<string, string> } = {}) {
  const calls: string[] = []
  const git = async (...a: string[]): Promise<R> => {
    const s = a.join(' ')
    calls.push(s)
    if (a[0] === 'rev-list') return o.list === undefined ? { exitCode: 0, stdout: `${M2} ${DEV} ${MAIN2}\n` } : { exitCode: 0, stdout: o.list }
    if (a[0] === 'for-each-ref') { const p = a[2]!; return { exitCode: 0, stdout: (o.remote ?? { [MAIN2]: 'origin/main\norigin/HEAD', [MAIN1]: 'origin/main' })[p] ?? '' } }
    if (a[0] === 'merge-tree') return (o.trees ?? {})[a[a.length - 1]!] ?? { exitCode: 0, stdout: `${AUTO}\n` }
    if (a[0] === 'rev-parse') return { exitCode: 0, stdout: `${(o.own ?? {})[a[1]!.replace('^{tree}', '')] ?? TREE1}\n` }
    return { exitCode: 1, stdout: '' }
  }
  return { git, calls }
}

test('syncOf: a first-parent line of merges of published code is a sync (the head\'s auto-merge tree); a commit of its own is not', async () => {
  const s = await syncOf(gitOf().git, MB, M2, 'develop')
  expect(typeof s === 'object' && s).toEqual({ merges: [M2], auto: AUTO, from: ['origin/main'] })
  expect(syncText(s as any, 0)).toContain('MERGE-ONLY SYNC: the range is 1 merge commit of code already on origin/main')
  // a commit of its own on the first-parent line: an ordinary review
  expect(await syncOf(gitOf({ list: `${M2} ${DEV} ${MAIN2}\n${DEV} ${MB}\n` }).git, MB, M2, 'develop')).toBe(null)
  // the head is not the newest first-parent commit, or git said nothing
  expect(await syncOf(gitOf({ list: `${M1} ${DEV} ${MAIN1}\n` }).git, MB, M2, 'develop')).toBe(null)
  expect(await syncOf(gitOf({ list: '' }).git, MB, M2, 'develop')).toBe(null)
})

test('syncOf: unpublished code, an earlier hand-resolved merge, an octopus and an old git are reviewed whole, with the reason', async () => {
  expect(await syncOf(gitOf({ remote: {} }).git, MB, M2, 'develop')).toContain('which is on no remote integration branch')
  // the branch's own remote ref does not count as published elsewhere
  expect(await syncOf(gitOf({ remote: { [MAIN2]: 'origin/develop' } }).git, MB, M2, 'develop')).toContain('on no remote integration branch')
  const two = `${M2} ${M1} ${MAIN2}\n${M1} ${DEV} ${MAIN1}\n`
  expect(await syncOf(gitOf({ list: two, own: { [M1]: S('9') } }).git, MB, M2, 'develop')).toContain(`the earlier merge ${M1.slice(0, 8)} was resolved by hand`)
  const clean = await syncOf(gitOf({ list: two, trees: { [MAIN1]: { exitCode: 0, stdout: `${TREE1}\n` } } }).git, MB, M2, 'develop')
  expect(typeof clean === 'object' && clean?.merges).toEqual([M2, M1])
  expect(await syncOf(gitOf({ list: `${M2} ${DEV} ${MAIN2} ${MAIN1}\n` }).git, MB, M2, 'develop')).toContain('octopus')
  expect(await syncOf(gitOf({ trees: { [MAIN2]: { exitCode: 129, stdout: '' } } }).git, MB, M2, 'develop')).toContain('git 2.38')
  // a conflicted auto-merge (exit 1) still gives its tree: the head's difference from it is what was resolved by hand
  const conflicted = await syncOf(gitOf({ trees: { [MAIN2]: { exitCode: 1, stdout: `${AUTO}\n100644 x 2\tsrc/a.ts\n` } } }).git, MB, M2, 'develop')
  expect(typeof conflicted === 'object' && conflicted?.auto).toBe(AUTO)
})

test('syncOf: no branch is no sync; a parent only on a pushed topic branch is unreviewed code; the base and the remote default count', async () => {
  expect(await syncOf(gitOf().git, MB, M2)).toBe(null)
  expect(await syncOf(gitOf({ remote: { [MAIN2]: 'origin/wip-x\norigin/feature/y' } }).git, MB, M2, 'develop')).toContain('on no remote integration branch (main, master)')
  const rel = await syncOf(gitOf({ remote: { [MAIN2]: 'origin/release-2' } }).git, MB, M2, 'topic', 'origin/release-2')
  expect(typeof rel === 'object' && rel?.from).toEqual(['origin/release-2'])
  // develop merged into develop's own remote copy is no integration branch for develop
  expect(await syncOf(gitOf({ remote: { [MAIN2]: 'origin/develop' } }).git, MB, M2, 'develop', 'develop')).toContain('on no remote integration branch')
})

test('followupsOf: findings on merged lines are follow-ups; hand-resolved lines stay findings; lines outside the range stay out', () => {
  const hand = { changed: ['src/a.ts'], hunks: { 'src/a.ts': [[10, 12]] as [number, number][] } }
  const full = { changed: ['src/a.ts', 'src/b.ts'], hunks: { 'src/a.ts': [[1, 40]] as [number, number][], 'src/b.ts': [[5, 9]] as [number, number][] } }
  const f = [{ path: 'src/a.ts', line: 11 }, { path: 'src/a.ts', line: 30 }, { path: 'src/b.ts', line: 6 }, { path: 'src/c.ts', line: 1 }, { path: 'src/b.ts', line: 50 }]
  expect(followupsOf(f, hand, full)).toEqual([{ path: 'src/a.ts', line: 30 }, { path: 'src/b.ts', line: 6 }])
  // nothing resolved by hand: every finding in the range is a follow-up
  expect(followupsOf(f, { changed: [], hunks: {} }, full).length).toBe(3)
})

// ---- through the tool: prepare and record of a sync (fake git: the whole range vs the head's auto-merge)
const L = '/h/.lean-agent'
const HEAD = S('7'), P1 = S('8'), MAIN = S('6')
const hunk = (f: string, at: number, n: number) => [`diff --git a/${f} b/${f}`, `--- a/${f}`, `+++ b/${f}`, `@@ -${at},0 +${at},${n} @@`, ...Array.from({ length: n }, (_, i) => `+line${i}`)]
const WHOLE = [...hunk('src/a.ts', 1, 40), ...hunk('src/b.ts', 5, 5)].join('\n') + '\n'
function flow(hand: string[]) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout: string) => ({ exitCode: 0, stdout })
    if (s.includes('rev-parse --verify')) { const r = a[a.length - 1]!.replace('^{commit}', ''); return /^[0-9a-f]{40}$/.test(r) ? ok(r + '\n') : ok(HEAD + '\n') }
    if (s.includes('show-ref')) return { exitCode: /refs\/heads\/develop$/.test(s) ? 0 : 1, stdout: '' }
    if (s.includes('merge-base --is-ancestor')) return { exitCode: 1, stdout: '' }
    if (s.includes('merge-base')) return ok(MB + '\n')
    if (s.includes('rev-list --first-parent')) return ok(`${HEAD} ${P1} ${MAIN}\n`)
    if (s.includes('for-each-ref')) return ok('origin/main\n')
    if (s.includes('merge-tree')) return ok(`${AUTO}\n`)
    const fromAuto = a.includes(AUTO)
    if (s.includes('--name-status')) return ok(fromAuto ? hand.map(f => `M\t${f}\n`).join('') : 'M\tsrc/a.ts\nM\tsrc/b.ts\n')
    if (s.includes(' diff ')) return ok(fromAuto ? hand.map(f => hunk(f, 11, 1).join('\n') + '\n').join('') : WHOLE)
    return { exitCode: 1, stdout: '' }
  }
  return h
}
const tool = (h: any, i: Record<string, unknown>) => threadTool(h.host, 't1', 'lean_review', { project: 'app', base: 'develop', branch: 'develop', ...i })
const fin = (n: number, path: string, line: number, severity = 'major') => ({ n, severity, category: 'correctness', path, line, text: `problem ${n} in the code`, fix: 'fix it' })

test('a merge-only sync: prepare lists only the hand-resolved hunks; record keeps a finding on them open and lists merged-code findings as follow-ups', { timeoutMs: 20_000 }, async () => {
  const h = flow(['src/a.ts'])
  const p = await tool(h, { action: 'prepare', level: 'full' })
  expect(p.text).toContain('MERGE-ONLY SYNC: the range is 1 merge commit of code already on origin/main')
  expect(p.text).toContain('"sync":{"merges":1,"handFiles":1}')
  expect(p.text).toContain('src/a.ts 11')
  expect(p.text).not.toContain('src/b.ts 5-9')
  const r = await tool(h, { sha: HEAD, level: 'full', green: true, review: { verdict: 'changes-requested', goal: 'g', findings: [fin(1, 'src/a.ts', 11), fin(2, 'src/b.ts', 6), fin(3, 'src/a.ts', 30), fin(4, 'src/c.ts', 2)], reuse: [], coverage: [] } })
  expect(r.text).toContain('merge-only sync of origin/main: 1 hand-resolved file(s) reviewed')
  expect(r.text).toContain('follow-ups (merged code, not blocking)')
  expect(r.text).toContain('src/b.ts:6')
  expect(r.text).toContain('open major: ')
  expect(r.text).toContain('src/a.ts:11')
  const rec = JSON.parse(h.files.get(`${L}/app/reviews/${HEAD}.json`)!)
  expect(rec.followups.length).toBe(2)
  expect(rec.findings.length).toBe(1)
})

test('a merge-only sync with nothing resolved by hand: prepare says to start no reviewer, and the empty block records green', { timeoutMs: 20_000 }, async () => {
  const h = flow([])
  const p = await tool(h, { action: 'prepare', level: 'full' })
  expect(p.text).toContain('start NO reviewer')
  const r = await tool(h, { sha: HEAD, level: 'full', green: true, passes: 0, review: { verdict: 'approve', findings: [fin(1, 'src/b.ts', 6, 'blocker')] } })
  expect(r.text).toContain('review recorded (green)')
  expect(r.text).toContain('follow-ups (merged code, not blocking)')
})

// ---- 1.0.57: the sync vs the gates of record (reviewbrief.ts degraded / cut brief, reviewbuild.ts type check)
const briefOf = (text: string) => text.slice(text.indexOf("Put everything below this line in the reviewer's prompt."))
const plain = { verdict: 'approve', goal: 'g', findings: [], reuse: [], coverage: [] }

test('a sync with nothing resolved by hand: no type check named or required, no brief note, green with passes 0 and NOT degraded', { timeoutMs: 20_000 }, async () => {
  const h = flow([])
  h.files.set('/r/app/tsconfig.json', '{}') // a typed project: an ordinary review would need the type check
  const p = await tool(h, { action: 'prepare', level: 'full' })
  expect(p.text).toContain('start NO reviewer')
  expect(p.text).not.toContain('type check / build')
  expect([...h.files.keys()].some(k => k.includes('/review-briefs/'))).toBe(false)
  const r = await tool(h, { sha: HEAD, level: 'full', green: true, passes: 0, review: { verdict: 'approve', findings: [] } })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('review recorded (green)')
  expect(r.text).not.toContain('DEGRADED')
  expect(r.text).not.toContain('type check')
  expect(await degradedOf(h.host, 'app', HEAD)).toBeNull()
})

test('a sync with nothing resolved by hand: a stray reviewer with a cut brief and follow-up findings neither refuses nor degrades the green', { timeoutMs: 20_000 }, async () => {
  const h = flow([])
  await tool(h, { action: 'prepare', level: 'full' })
  await noteReviewerCall(h.host, 't1', { prompt: 'review the merge', model: 'haiku', effort: 'low' })
  const r = await tool(h, { sha: HEAD, level: 'full', green: true, passes: 0, review: { verdict: 'changes-requested', findings: [fin(1, 'src/b.ts', 6, 'blocker'), fin(2, 'src/a.ts', 30)] } })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('review recorded (green)')
  expect(r.text).toContain('follow-ups (merged code, not blocking)')
  expect(r.text).not.toContain('DEGRADED')
  expect(r.text).not.toContain('cut brief')
  expect(await degradedOf(h.host, 'app', HEAD)).toBeNull()
})

test('a sync WITH hand-resolved hunks gets the normal gates for them: the type check, the whole brief, degraded without a pass; its follow-ups trip none of them', { timeoutMs: 20_000 }, async () => {
  const h = flow(['src/a.ts'])
  h.files.set('/r/app/tsconfig.json', '{}')
  const p = await tool(h, { action: 'prepare', level: 'full' })
  expect(p.text).not.toContain('start NO reviewer')
  expect(p.text).toContain('type check / build (tests transpile without it)')
  const followup = { verdict: 'changes-requested', goal: 'g', findings: [fin(2, 'src/b.ts', 6, 'blocker')], reuse: [], coverage: [] }
  const noType = await tool(h, { sha: HEAD, level: 'full', green: true, review: followup })
  expect(noType.ok).toBe(false)
  expect(noType.text).toContain('the type check / build was not shown to pass')
  h.files.set(`${L}/config.json`, JSON.stringify({ review: { typeCheck: { app: false } } }))
  // no reviewer pass seen: green, but degraded (the hand-resolved hunks were not reviewed as planned)
  const none = await tool(h, { sha: HEAD, level: 'full', green: true, review: plain })
  expect(none.ok).toBe(true)
  expect(none.text).toContain('DEGRADED review: no reviewer pass')
  const brief = briefOf(p.text)
  await noteReviewerCall(h.host, 't1', { prompt: brief.replace(/src\/a\.ts 11[^\n]*/g, '') })
  const cut = await tool(h, { sha: HEAD, level: 'full', green: true, review: followup })
  expect(cut.ok).toBe(false)
  expect(cut.text).toContain('got a cut brief')
  await noteReviewerCall(h.host, 't1', { prompt: brief })
  const ok = await tool(h, { sha: HEAD, level: 'full', green: true, review: followup })
  expect(ok.ok).toBe(true)
  expect(ok.text).toContain('review recorded (green)')
  expect(ok.text).toContain('follow-ups (merged code, not blocking)')
  expect(ok.text).not.toContain('DEGRADED')
  expect(await degradedOf(h.host, 'app', HEAD)).toBeNull()
})
