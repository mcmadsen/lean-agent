// 1.0.52: `since` is honoured by prepare and its plan, and "is this sha green?" is a lookup (lean_review status). Canned git, made-up names.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { checkSince } from './reviewsince'
import { pushReview, writeReview } from './reviews'

const L = '/h/.lean-agent'
const H1 = 'a'.repeat(40)
const H2 = 'c'.repeat(40)
const MB = '1'.repeat(40)
const STRAY = 'e'.repeat(40)
const OLD = '9'.repeat(40) // a commit of the base branch, older than the merge base
const diff = (n: number) => ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', `@@ -1 +1,${n} @@`, ' x', ...Array.from({ length: n - 1 }, (_, k) => `+l${k}`)].join('\n') + '\n'
function setup(cfg: Record<string, unknown> = {}) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  if (Object.keys(cfg).length) h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout: string) => ({ exitCode: 0, stdout })
    if (s.includes('rev-parse --verify')) {
      const r = a[a.length - 1]!.replace('^{commit}', '')
      if (r === 'nope') return { exitCode: 1, stdout: '' }
      return ok((r === 'HEAD' || r === 'feat' ? H2 : r === 'v1' || r === 'aaaaaaa' ? H1 : /^[0-9a-f]{40}$/.test(r) ? r : 'b'.repeat(40)) + '\n')
    }
    if (s.includes('show-ref')) return { exitCode: /refs\/heads\/main$/.test(s) ? 0 : 1, stdout: '' }
    if (s.includes('merge-base --is-ancestor')) { const [x, y] = a.slice(-2); return { exitCode: x === H2 || x === STRAY || (x === MB && y === OLD) || (y === H1 && x !== MB) ? 1 : 0, stdout: '' } }
    if (s.includes('merge-base')) return ok(MB + '\n')
    if (s.includes('--name-status')) return ok('M\tsrc/a.ts\n')
    if (s.includes(' diff ')) return ok(a[a.length - 2] === H1 ? diff(3) : diff(40))
    return { exitCode: 1, stdout: '' }
  }
  return h
}
const tool = (h: any, input: Record<string, unknown>) => threadTool(h.host, 't1', 'lean_review', input)
const green = (sha: string, extra: Record<string, unknown> = {}) => ({ project: 'app', sha, green: true, effort: 'high' as const, model: 'sonnet', base: 'main', mb: MB, level: 'full' as const, ...extra })

test('checkSince: a short sha, branch or tag resolves; the head, a non-ancestor and an unknown name are said with the reason', async () => {
  const h = setup()
  const git = async (...a: string[]) => h.git.handler!(a, {} as never)
  expect(await checkSince(git as any, 'aaaaaaa', H2)).toEqual({ sha: H1 })
  expect(await checkSince(git as any, 'v1', H2)).toEqual({ sha: H1 })
  expect(await checkSince(git as any, 'feat', H2)).toMatchObject({ nothing: true })
  expect(await checkSince(git as any, STRAY, H2)).toMatchObject({ why: expect.stringContaining('not an ancestor') })
  expect(await checkSince(git as any, 'nope', H2)).toMatchObject({ why: expect.stringContaining('no delta was planned and no full range either') })
  expect(await checkSince(git as any, 'a..b', H2)).toMatchObject({ why: expect.stringContaining('not a sha, branch or tag') })
})

test('prepare with since: the head itself = nothing to review; a non-ancestor is refused with the reason; never a silent whole range', async () => {
  const h = setup()
  const none = await tool(h, { action: 'prepare', base: 'main', branch: 'feat', since: H2, level: 'full' })
  expect(none.ok).toBe(true)
  expect(none.text).toContain('is the head')
  expect(none.text).toContain('nothing to review')
  expect(none.text).not.toContain('LEAN-REVIEW-PREP')
  const bad = await tool(h, { action: 'prepare', base: 'main', branch: 'feat', since: STRAY, level: 'full' })
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('not an ancestor')
  expect(bad.text).toContain('no full range was planned')
})

test('prepare with since = an ancestor with no stored record, by short sha or tag: a delta of since..head only', async () => {
  const h = setup()
  for (const since of [H1, 'aaaaaaa', 'v1']) {
    const r = await tool(h, { action: 'prepare', base: 'main', branch: 'feat', since, level: 'full' })
    expect(r.ok).toBe(true)
    expect(r.text).toContain('RE-REVIEW')
    expect(r.text).toContain(`diff ${H1}...${H2}`)
  }
})

test('the plan of a delta says DELTA since..head with the delta counts; a full range says why and what avoids it, with costs', async () => {
  const h = setup({ review: { askAboveTokens: 1000 } }) // any review asks: the plan is shown
  const d = await tool(h, { action: 'prepare', base: 'main', branch: 'feat', since: H1, level: 'full' })
  expect(d.ok).toBe(false)
  expect(d.text).toContain(`DELTA since ${H1.slice(0, 8)}..${H2.slice(0, 8)} only`)
  expect(d.text).toContain('Only since..head is reviewed')
  expect(d.text).toContain('Other route: the whole range')
  expect(d.text).not.toContain(`PLAN: range`)
  const f = await tool(h, { action: 'prepare', base: 'main', branch: 'other', level: 'full' })
  expect(f.ok).toBe(false)
  expect(f.text).toContain(`range ${MB.slice(0, 8)}..${H2.slice(0, 8)}`)
  expect(f.text).toContain('FULL RANGE because no since was named')
  expect(f.text).toContain('lean_review prepare since:')
})

test('status of a head without a record names the nearest stored green as the cheaper delta start', async () => {
  const h = setup()
  await writeReview(h.host, green(H1))
  await h.host.store.set('review.carry.app', { [H1]: { open: [], reuse: [], coverage: [], branch: '', ts: 5 } }) // (what prepare/record keep: the shas this tool knows)
  const r = await tool(h, { action: 'status', sha: H2, branch: 'feat' })
  expect(r.text).toContain('no stored record for')
  expect(r.text).toContain(`cheaper than a full review: lean_review prepare with since: ${H1}`)
  expect(r.text).toContain(`${H1.slice(0, 8)} green (ancestor)`)
})

test('status: no stored record says so, why, and what writes one; no model, no plan', async () => {
  const h = setup()
  const r = await tool(h, { action: 'status', sha: '81db69bedc', branch: 'feat' })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('no stored record for')
  expect(r.text).toContain('NOT a record and never counts for the push gate')
  expect(r.text).toContain('lean_review record with sha = the full head sha')
  expect(r.text).toContain('push gate for this sha: no green record, closed')
  expect(r.text).not.toContain('lean_ask')
})

test('status: whole-range green, a gap-free delta green and the gate for a head; a gap or a low effort closes it', async () => {
  const h = setup()
  await writeReview(h.host, green(H1))
  const whole = await tool(h, { action: 'status', sha: H1, branch: 'feat' })
  expect(whole.text).toContain('GREEN')
  expect(whole.text).toContain('effort high')
  expect(whole.text).toContain('whole range from merge base 11111111: yes')
  expect(whole.text).toContain('push gate for this sha: OPEN')
  await writeReview(h.host, green(H2, { from: H1 }))
  const delta = await tool(h, { action: 'status', sha: H2, branch: 'feat' })
  expect(delta.text).toContain(`delta review from ${H1.slice(0, 8)}`)
  expect(delta.text).toContain('OPEN')
  expect(delta.text).toContain(`delta ${H1.slice(0, 8)}..${H2.slice(0, 8)}`)
  expect((await pushReview(h.host, 'app', H2, '/r/app'))?.ok).toBe(true)
  // the short sha and the head by name give the same answer
  const named = await tool(h, { action: 'status', sha: 'aaaaaaa', head: 'feat', branch: 'feat' })
  expect(named.text).toContain('push gate for head cccccccc: OPEN')
  // a green below the gate's effort never opens it, and the status says why
  const h2 = setup()
  await writeReview(h2.host, green(H1, { effort: 'medium' }))
  const low = await tool(h2, { action: 'status', sha: H1, branch: 'feat' })
  expect(low.text).toContain('closed')
  expect(low.text).toContain('high effort')
})

test('status needs a sha; an unknown name is said', async () => {
  const h = setup()
  expect((await tool(h, { action: 'status', branch: 'feat' })).ok).toBe(false)
  const r = await tool(h, { action: 'status', sha: 'nope', branch: 'feat' })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('is not a commit')
})

test('since at or below the merge base is refused (that is the whole range or more); the record path resolves since like prepare', async () => {
  const h = setup()
  for (const since of [MB, OLD]) {
    const r = await tool(h, { action: 'prepare', base: 'main', branch: 'feat', since, level: 'full' })
    expect(r.ok).toBe(false)
    expect(r.text).toContain('merge base')
    expect(r.text).not.toContain('LEAN-REVIEW-PREP')
  }
  // a delta plan is confirmed by the same prepare with confirm: true (the yes is for since..head)
  const c = setup({ review: { askAboveTokens: 1000 } })
  expect((await tool(c, { action: 'prepare', base: 'main', branch: 'feat', since: H1, level: 'full' })).ok).toBe(false)
  const go = await tool(c, { action: 'prepare', base: 'main', branch: 'feat', since: H1, level: 'full', confirm: true })
  expect(go.ok).toBe(true)
  expect(go.text).toContain('RE-REVIEW')
})
