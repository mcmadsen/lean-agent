import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { briefProof, degradedOf, noteBrief, noteReviewerCall, setDegraded } from './reviewbrief'
import { greenReview } from './reviews'
import { capResult, textsOf } from './cap'

const L = '/h/.lean-agent'
const H2 = 'c'.repeat(40)
const MB = 'm'.repeat(40)
const parts = [{ k: 'the instructions', t: 'Range: merge base m, head c.\nallow-cmd: git -C /r diff m...c' }, { k: 'the diff hunks', t: 'CHANGED CODE ONLY\nsrc/a.ts 1-9\n+  return x' }, { k: 'the lessons', t: 'LESSONS (2 of 9, ids L1 L2)\n- check the null path' }]
const full = parts.map(p => p.t).join('\n\n')
const plan = (o: Record<string, unknown> = {}) => ({ head: H2, level: 'full', scope: '', runs: 1, model: 'sonnet', effort: 'high', ...o })
function host() {
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  return h
}

test('a reviewer given the whole prepare text (whitespace aside) on the planned model is neither', async () => {
  const h = host()
  await noteBrief(h.host, 't1', plan(), parts)
  await noteReviewerCall(h.host, 't1', { prompt: `Project /r, goal g.\n${full.replace(/\n/g, '\n   ')}\nThe test command: npm test` })
  expect(await briefProof(h.host, 'app', 't1', H2)).toEqual({ reasons: [], degraded: [] })
})

test('a cut brief is refused; a later full pass replaces it', async () => {
  const h = host()
  await noteBrief(h.host, 't1', plan(), parts)
  await noteReviewerCall(h.host, 't1', { prompt: parts[0]!.t + '\n(diff shortened)' })
  const p = await briefProof(h.host, 'app', 't1', H2)
  expect(p.reasons[0]).toContain('reviewer pass 1 of 1 got a cut brief: the diff hunks, the lessons of the prepare text left out')
  await noteReviewerCall(h.host, 't1', { prompt: full })
  expect((await briefProof(h.host, 'app', 't1', H2)).reasons).toEqual([])
  // a stored brief changed on disk proves nothing
  h.clock.t += 1000
  await noteBrief(h.host, 't1', plan(), parts)
  h.files.set(`${L}/review-briefs/t1.${H2}.full.json`, '[]')
  await noteReviewerCall(h.host, 't1', { prompt: full })
  expect((await briefProof(h.host, 'app', 't1', H2)).reasons[0]).toContain('its stored copy is gone or changed')
})

test('degraded: a smaller model, a lower effort, fewer passes than planned, no pass seen, or the', async () => {
  const h = host()
  expect((await briefProof(h.host, 'app', 't1', H2)).degraded[0]).toContain('no reviewer pass with the prepare brief')
  await noteBrief(h.host, 't1', plan({ runs: 2 }), parts)
  await noteReviewerCall(h.host, 't1', { prompt: full, model: 'haiku', effort: 'medium' })
  const d = (await briefProof(h.host, 'app', 't1', H2)).degraded
  expect(d).toContain('pass 1 ran on haiku, planned sonnet')
  expect(d).toContain('pass 1 ran at medium effort, planned high')
  expect(d).toContain('1 of 2 planned reviewer passes ran')
  await noteReviewerCall(h.host, 't1', { prompt: full, model: 'opus' })
  await noteReviewerCall(h.host, 't1', { prompt: full })
  expect((await briefProof(h.host, 'app', 't1', H2)).degraded).toEqual([]) // the newest two passes count
  h.files.set(`${L}/ledger.jsonl`, JSON.stringify({ ts: 1_000_000, role: 'worker', tN: 't1', agentId: 'a1', agent: 'lean-agent:reviewer', model: 'claude-haiku-4-5', in: 10, out: 10, usd: 0.01 }) + '\n')
  expect((await briefProof(h.host, 'app', 't1', H2)).degraded[0]).toContain('the usage ledger shows reviewer requests served by claude-haiku-4-5, planned sonnet')
  expect((await briefProof(h.host, 'app', 't1', 'd'.repeat(40))).degraded[0]).toContain('no reviewer pass')
})

test('the degraded mark lives in the mod\'s store; an empty list clears it', async () => {
  const h = host()
  await setDegraded(h.host, 'app', H2, ['pass 1 ran on haiku, planned sonnet'])
  expect(await degradedOf(h.host, 'app', H2)).toBe('pass 1 ran on haiku, planned sonnet')
  await setDegraded(h.host, 'app', H2, [])
  expect(await degradedOf(h.host, 'app', H2)).toBeNull()
})

// lean_review
const diff = ['diff --git a/src/plain.ts b/src/plain.ts', 'new file mode 100644', '--- /dev/null', '+++ b/src/plain.ts', '@@ -0,0 +1,1 @@', '+export function plain1() {}'].join('\n') + '\n'
function world() {
  const h = host()
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout: string) => ({ exitCode: 0, stdout })
    if (s.includes('rev-parse --verify')) { const r = a[a.length - 1]!.replace('^{commit}', ''); return /^[0-9a-f]{40}$/.test(r) ? ok(r + '\n') : r === 'HEAD' ? ok(H2 + '\n') : ok('b'.repeat(40) + '\n') }
    if (s.includes('show-ref')) return { exitCode: /refs\/heads\/main$/.test(s) ? 0 : 1, stdout: '' }
    if (s.includes('merge-base --is-ancestor')) return { exitCode: a[a.length - 2] === H2 ? 1 : 0, stdout: '' }
    if (s.includes('merge-base')) return ok(MB + '\n')
    if (s.includes('--name-status')) return ok('A\tsrc/plain.ts\n')
    if (s.includes(' diff ')) return ok(diff)
    return { exitCode: 1, stdout: '' }
  }
  return h
}
const tool = (h: any, input: Record<string, unknown>) => threadTool(h.host, 't1', 'lean_review', input)
const green = { verdict: 'approve', findings: [], reuse: [{ symbol: 'plain1', candidate: '', verdict: 'justified-new', why: 'nothing else in this module does this job at all' }], searches: [{ for: 'plain', found: 'none' }] }
const briefOf = (text: string) => text.slice(text.indexOf("Put everything below this line in the reviewer's prompt."))

test('lean_review record: a reviewer given a cut prepare text is refused green; the full text', async () => {
  const h = world()
  const p = await tool(h, { action: 'prepare', base: 'main', level: 'full' })
  const brief = briefOf(p.text)
  const cut = brief.replace(/LESSONS[\s\S]*$|lessons: none offered[\s\S]*$/, '')
  expect(cut.length).toBeLessThan(brief.length)
  await noteReviewerCall(h.host, 't1', { prompt: cut })
  const no = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(no.ok).toBe(false)
  expect(no.text).toContain('got a cut brief: the lessons of the prepare text left out')
  expect(await greenReview(h.host, 'app', H2)).toBe(false)
  // refused only by the gate: prepare gives the brief again
  expect(briefOf((await tool(h, { action: 'prepare', base: 'main', level: 'full' })).text)).toBe(brief)
  await noteReviewerCall(h.host, 't1', { prompt: brief })
  const yes = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(yes.ok).toBe(true)
  expect(yes.text).not.toContain('DEGRADED')
  expect(await degradedOf(h.host, 'app', H2)).toBeNull()
})

test('real findings keep the skip', async () => {
  const h = world()
  await noteReviewerCall(h.host, 't1', { prompt: briefOf((await tool(h, { action: 'prepare', base: 'main', level: 'full' })).text) })
  await tool(h, { sha: H2, base: 'main', green: true, review: { ...green, verdict: 'changes-requested', findings: [{ severity: 'major', path: 'src/plain.ts', line: 1, text: 'wrong' }] } })
  expect((await tool(h, { action: 'prepare', base: 'main', level: 'full' })).text).toContain('fix the findings and commit')
})

test('lean_review record: a weaker pass records green but DEGRADED (the store says so); config', async () => {
  const h = world()
  const brief = briefOf((await tool(h, { action: 'prepare', base: 'main', level: 'full' })).text)
  await noteReviewerCall(h.host, 't1', { prompt: brief, model: 'haiku' })
  const r = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('DEGRADED review: pass 1 ran on haiku, planned sonnet')
  expect(await greenReview(h.host, 'app', H2)).toBe(true)
  expect(await degradedOf(h.host, 'app', H2)).toContain('haiku')
  // a degraded green is not "already reviewed": prepare runs again
  expect((await tool(h, { action: 'prepare', base: 'main', level: 'full' })).text).not.toContain('"skip":true')
  h.files.set(`${L}/config.json`, JSON.stringify({ review: { degraded: 'rereview' } }))
  const hard = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(hard.ok).toBe(false)
  expect(hard.text).toContain('config review.degraded is rereview')
  expect(await greenReview(h.host, 'app', H2)).toBe(false)
  expect(await degradedOf(h.host, 'app', H2)).toBeNull()
})

test('lean_review record: the SECURITY PASS block is a stored brief part: a reviewer prompt', async () => {
  const h = world()
  h.files.set(`${L}/config.json`, JSON.stringify({ review: { security: 'on' } }))
  const brief = briefOf((await tool(h, { action: 'prepare', base: 'main', level: 'full' })).text)
  expect(brief).toContain('SECURITY PASS (review.security on')
  const stored = JSON.parse(h.files.get(`${L}/review-briefs/t1.${H2}.full.json`)!) as { k: string; t: string }[]
  expect(stored.find(p => p.k === 'the security pass')?.t).toContain('SECURITY PASS')
  await noteReviewerCall(h.host, 't1', { prompt: brief.replace(/SECURITY PASS[\s\S]*?(?=\n\n|$)/, '') })
  const no = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(no.ok).toBe(false)
  expect(no.text).toContain('got a cut brief: the security pass of the prepare text left out')
  await noteReviewerCall(h.host, 't1', { prompt: brief })
  expect((await tool(h, { sha: H2, base: 'main', green: true, review: green })).ok).toBe(true)
})

test('two passes, one cut: re-running only the cut pass is enough; calls of an older prepare of', async () => {
  const h = host()
  await noteBrief(h.host, 't1', plan({ runs: 2 }), parts)
  await noteReviewerCall(h.host, 't1', { prompt: full })
  await noteReviewerCall(h.host, 't1', { prompt: parts[0]!.t })
  expect((await briefProof(h.host, 'app', 't1', H2)).reasons[0]).toContain('got a cut brief')
  await noteReviewerCall(h.host, 't1', { prompt: full })
  expect(await briefProof(h.host, 'app', 't1', H2)).toEqual({ reasons: [], degraded: [] })
  h.clock.t = (h.clock.t ?? 0) + 60_000
  await noteBrief(h.host, 't1', plan({ runs: 2 }), parts)
  await noteReviewerCall(h.host, 't1', { prompt: full })
  expect((await briefProof(h.host, 'app', 't1', H2)).degraded).toContain('1 of 2 planned reviewer passes ran')
})

test('two calls that end together are both noted', async () => {
  const h = host()
  await noteBrief(h.host, 't1', plan({ runs: 2 }), parts)
  await Promise.all([noteReviewerCall(h.host, 't1', { prompt: full }), noteReviewerCall(h.host, 't1', { prompt: full })])
  expect(await briefProof(h.host, 'app', 't1', H2)).toEqual({ reasons: [], degraded: [] })
})

test('a later prepare of another head, level or area keeps this note: a call is matched by the', async () => {
  const h = host()
  const head = (sha: string) => [{ k: 'the instructions', t: `Range: merge base ${MB}, head ${sha}. The whole change` }, ...parts.slice(1)]
  await noteBrief(h.host, 't1', plan(), head(H2))
  await noteBrief(h.host, 't1', plan({ head: 'd'.repeat(40), level: 'light' }), head('d'.repeat(40)))
  await noteBrief(h.host, 't1', plan({ scope: 'area-1' }), [{ k: 'the instructions', t: `AREA REVIEW area-1 of 2\nRange: merge base ${MB}, head ${H2}.` }])
  await noteReviewerCall(h.host, 't1', { prompt: head(H2).map(p => p.t).join('\n\n') })
  expect(await briefProof(h.host, 'app', 't1', H2)).toEqual({ reasons: [], degraded: [] })
})

// 1.0.60: cut by the thread cap (cap.ts)
test('a brief over the cap is a file line, read to its end', async () => {
  const h = world()
  const big = diff.replace('+1,1', '+1,301') + Array.from({ length: 300 }, (_, i) => `+ "k${i}": {"p": "^a\\\\d+\\t\\"q\\""},`).join('\n') + '\n'
  h.git.handler = (g => (a: string[], o: any) => (a.join(' ').includes(' diff ') ? { exitCode: 0, stdout: big } : g(a, o)))(h.git.handler!)
  const p = await tool(h, { action: 'prepare', base: 'main', level: 'full' })
  const seen = textsOf((await capResult(h.host, 't1', 'mcp__lean-agent__lean_review', { result: [{ type: 'text', text: p.text }] })).result).join('')
  expect(seen).toMatch(/CHANGED CODE ONLY[^]*\nallow-cmd: git -C/)
  const line = /^REVIEWER BRIEF FILE .*$/m.exec(seen)![0]
  const file = line.split(' ')[3]!
  const proof = async (prompt: string, reply?: string) => { await noteReviewerCall(h.host, 't1', { prompt }, reply); return (await briefProof(h.host, 'app', 't1', H2)).reasons[0] }
  expect(await proof(h.files.get(file)!.replace('"k150"', '"k15"'))).toMatch(/left out \(brief #\w{12}: the diff hunks: expected \d+ chars #\w{8}, seen \d+ chars #\w{8}; first difference at char \d+, seen there "\\": {/)
  expect(await proof(line.replace(file, `${file}.cut`))).toContain('got a cut brief')
  expect(await proof(line, 'brief read 0123456789ab')).toContain('names another brief')
  h.files.set(file, h.files.get(file) + ' ')
  expect(await proof(line)).toContain('changed since prepare: run prepare again, then every pass')
  h.files.set(file, h.files.get(file)!.slice(0, -1))
  expect(await proof(line, 'verdict: approve')).toBeUndefined() // no token: only DEGRADED
  expect((await briefProof(h.host, 'app', 't1', H2)).degraded[0]).toMatch(/did not confirm reading the brief file to its end \(brief read \w{12} missing\)/)
  await noteReviewerCall(h.host, 't1', { prompt: line }, `verdict: approve\n${/brief read \w+/.exec(h.files.get(file)!)![0]}`)
  expect((await tool(h, { sha: H2, base: 'main', green: true, review: green })).ok).toBe(true)
})
