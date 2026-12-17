// 1.0.52: a requested reviewer model and effort, end to end through the existing tools (no new tool field): the `model` input of lean_review prepare carries
// "<model>[:<effort>]"; a review thread started with the words in its `text` keeps them in its marker (the mod's store). Rules pinned here:
//  1 an explicit request beats review.model / review.effort for that one review
//  2 fable counts as sonnet-or-better for the push gate (reviewask.test.ts), xhigh / max as high-or-more
//  3 the plan / reply says which model and effort run when that is above the default
//  4 a runner ceiling (readers.model / readers.effort) refuses the ask with the reason: never a silent downgrade, never a wrong model
//  5 the reply never claims an effort that was not applied: the thread must pass `effort` on the reviewer's Agent call, and say so when it cannot
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { grantModelApproval, listRequests } from './expensive'
import { newOrReview, markerOf } from './reviewkind'
import { pushReview } from './reviews'
import { planText } from './reviewplan'
import { noteReviewerCall } from './reviewbrief'

const L = '/h/.lean-agent'
const H2 = 'c'.repeat(40)
const MB = 'm'.repeat(40)
const newFileDiff = (path: string, ...body: string[]) => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${body.length} @@`, ...body.map(b => `+${b}`)].join('\n') + '\n'
const plainDiff = newFileDiff('src/plain.ts', 'export function plain1() {}')
function setup(cfg?: unknown) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  if (cfg !== undefined) h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout: string) => ({ exitCode: 0, stdout })
    if (s.includes('rev-parse --verify')) { const r = a[a.length - 1]!.replace('^{commit}', ''); return /^[0-9a-f]{40}$/.test(r) ? ok(r + '\n') : r === 'HEAD' ? ok(H2 + '\n') : ok('b'.repeat(40) + '\n') }
    if (s.includes('show-ref')) return { exitCode: /refs\/heads\/main$/.test(s) ? 0 : 1, stdout: '' }
    if (s.includes('merge-base --is-ancestor')) return { exitCode: a[a.length - 2] === H2 ? 1 : 0, stdout: '' }
    if (s.includes('merge-base')) return ok(MB + '\n')
    if (s.includes('--name-status')) return ok('A\tsrc/plain.ts\n')
    if (s.includes(' diff ')) return ok(plainDiff)
    return { exitCode: 1, stdout: '' }
  }
  return h
}
const tool = (h: any, input: Record<string, unknown>) => threadTool(h.host, 't1', 'lean_review', input)
const rec = (h: any, sha: string) => JSON.parse(h.files.get(`${L}/app/reviews/${sha}.json`)!)
const meta = (r: { text: string }) => JSON.parse(r.text.split('\n')[0]!.replace('LEAN-REVIEW-PREP ', ''))
const FULL = { action: 'prepare', base: 'main', level: 'full' }
const green = { verdict: 'approve', findings: [], reuse: [{ symbol: 'plain1', candidate: '', verdict: 'justified-new', why: 'nothing else in this module does this job at all' }], searches: [{ for: 'plain', found: 'none' }] }

test('an asked model and effort (the model input "fable:xhigh") run exactly that: the line says it, the effort is passed on the Agent call, the record signs both and the gate opens', async () => {
  const h = setup()
  await grantModelApproval(h.host, { scope: 't1', model: 'fable', reason: 'the user asked' })
  const r = await tool(h, { ...FULL, model: 'fable:xhigh' })
  expect(r.ok).toBe(true)
  expect(meta(r)).toMatchObject({ model: 'fable', runs: 1, effort: 'xhigh' })
  expect(r.text).toContain('reviewer: fable (asked by the user: fable at xhigh effort)')
  expect(r.text).toContain('reviewer effort: xhigh (asked by the user): pass effort: "xhigh" on each reviewer Agent call')
  expect(r.text).toContain('above the default (sonnet, high)') // rule 3: the cost line
  expect(r.text).toContain('never claim an effort that was not applied') // rule 5
  const rr = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(rr.ok).toBe(true)
  expect(rec(h, H2)).toMatchObject({ green: true, model: 'fable', effort: 'xhigh' })
  expect(await pushReview(h.host, 'app', H2)).toEqual({ ok: true })
})

test('rule 1: the ask beats review.model and review.effort for that one review; the next prepare without an ask is back on the config', async () => {
  const h = setup({ review: { model: 'opus', effort: 'low' } })
  const a = await tool(h, { ...FULL, model: 'sonnet:high' })
  expect(meta(a)).toMatchObject({ model: 'sonnet' })
  expect(a.text).toContain('reviewer: sonnet (asked by the user: sonnet at high effort)')
  expect(a.text).toContain('pass effort: "high"')
  expect(a.text).not.toContain('above the default') // sonnet at high IS the default
  await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(rec(h, H2)).toMatchObject({ model: 'sonnet', effort: 'high' })
  const again = setup({ review: { model: 'opus', effort: 'low' } }) // no ask: the config's opus is wanted again (needs the pane approval: sonnet meanwhile, as before 1.0.52)
  const cfg = await tool(again, FULL)
  expect(cfg.text).toContain("a review on opus (config.json review.model) needs the user's approval")
})

test('an effort alone: "xhigh" keeps the model the config or the risk rules choose', async () => {
  const h = setup()
  const r = await tool(h, { ...FULL, model: 'xhigh' })
  expect(meta(r)).toMatchObject({ model: 'sonnet', effort: 'xhigh' })
  expect(r.text).toContain('reviewer: sonnet')
  expect(r.text).toContain('pass effort: "xhigh"')
  expect(r.text).toContain('above the default (sonnet, high)')
})

test('a fable review that the user did not approve for this thread is NOT run on sonnet: the request waits in the pane and prepare stops with the reason', async () => {
  const h = setup()
  const r = await tool(h, { ...FULL, model: 'fable:xhigh' })
  expect(r.ok).toBe(false)
  expect(r.text).toContain("fable needs the user's approval for this thread")
  expect(r.text).toContain('No other model is used in its place')
  expect(r.text).not.toContain('LEAN-REVIEW-PREP')
  expect(await listRequests(h.host)).toMatchObject([{ thread: 't1', model: 'fable', action: 'review', origin: 'review', state: 'pending' }])
  await tool(h, { ...FULL, model: 'fable:xhigh' })
  expect(await listRequests(h.host)).toHaveLength(1) // asking again is the same request
  await grantModelApproval(h.host, { scope: 't1', model: 'fable', reason: 'ok' })
  expect((await tool(h, { ...FULL, model: 'fable:xhigh' })).ok).toBe(true)
})

test('rule 4: a runner ceiling still applies: fable above readers.model sonnet and xhigh above readers.effort high are refused with the reason, nothing is lowered or requested', async () => {
  const h = setup({ readers: { model: 'sonnet', effort: 'high' } })
  await grantModelApproval(h.host, { scope: 't1', model: 'fable', reason: 'ok' })
  const m = await tool(h, { ...FULL, model: 'fable' })
  expect(m.ok).toBe(false)
  expect(m.text).toContain('fable is above your readers.model ceiling (sonnet)')
  expect(m.text).toContain('not lowered')
  const e = await tool(h, { ...FULL, model: 'sonnet:xhigh' })
  expect(e.ok).toBe(false)
  expect(e.text).toContain('xhigh is above your readers.effort ceiling (high)')
  expect(await listRequests(h.host)).toEqual([])
  expect((await tool(h, { ...FULL, model: 'sonnet:high' })).ok).toBe(true) // within the ceiling
  // the per-job key wins: the reviewer is a check
  const j = setup({ readers: { model: 'sonnet', effortByJob: { check: 'medium' } } })
  expect((await tool(j, { ...FULL, model: 'sonnet:high' })).text).toContain('high is above your readers.effort ceiling (medium)')
})

test('an ask below high says it does not open the push gate and the record carries it; the gate refuses it; a bad effort in the ask is refused', async () => {
  const h = setup()
  const r = await tool(h, { ...FULL, model: 'sonnet:medium' })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('reviewed at medium effort (asked by the user); this review does not open the push gate')
  await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(rec(h, H2)).toMatchObject({ effort: 'medium', model: 'sonnet' })
  expect(await pushReview(h.host, 'app', H2)).toMatchObject({ ok: false, text: expect.stringContaining('ran at medium') })
  const bad = await tool(h, { ...FULL, model: 'fable:turbo' })
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('effort "turbo" is not one of low, medium, high, xhigh, max')
})

test('config review.effort xhigh / max applies without an ask and a push-bound review is never lowered below it', async () => {
  const h = setup({ review: { effort: 'xhigh' } })
  const r = await tool(h, FULL)
  expect(meta(r)).toMatchObject({ effort: 'xhigh' })
  expect(r.text).toContain('pass effort: "xhigh"')
  const low = setup({ review: { effort: 'medium' } }) // push-bound stays high, as before
  expect(meta(await tool(low, FULL)).effort).toBeUndefined()
})

test('a review thread started with "on fable at xhigh" in its text keeps the ask in its marker, says what will run and files the approval request; prepare then needs no model input', async () => {
  const h = fakeHost(null)
  h.files.set('/root/templates/review-brief.md', 'Review {{label}} of {{project}}')
  let seen: any
  const make = async (x: any) => ((seen = x), { ok: true, text: 't4 started', data: { id: 't4' } })
  const r = await newOrReview(h.host, '/root', { action: 'new', project: 'app', review: { pr: 12 }, text: 'review PR 12 on fable at xhigh' }, make)
  expect(r.ok).toBe(true)
  expect(await markerOf(h.host, 't4')).toMatchObject({ kind: 'review', ask: { model: 'fable', effort: 'xhigh' } })
  expect(seen.model).toBe('sonnet') // the thread only coordinates; the REVIEWER runs on fable
  expect(seen.text).toContain('The user asked for this review on fable at xhigh effort')
  expect(seen.text).toContain('model "fable:xhigh"')
  expect(r.text).toContain('reviews on fable at xhigh effort')
  expect(r.text).toContain('above the default (sonnet, high)')
  expect(r.text).toContain("fable needs your approval")
  expect(await listRequests(h.host)).toMatchObject([{ thread: 't4', model: 'fable', origin: 'review', state: 'pending' }])
  // a plain review thread has no ask
  const plain = await newOrReview(h.host, '/root', { action: 'new', project: 'app', review: { pr: 13 }, text: 'review the opus handling' }, async x => ({ ok: true, text: 't5 started', data: { id: 't5' } }))
  expect(await markerOf(h.host, 't5')).not.toHaveProperty('ask')
  expect(plain.text).not.toContain('reviews on')
})

test('the marker\'s ask reaches prepare when the call names no model; a bad ask or a ceiling refuses the thread before it is created', async () => {
  const h = setup()
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  await h.host.store.set('review.marker.t1', { kind: 'review', project: 'app', ref: '12', ts: 1, ask: { model: 'opus', effort: 'high' } })
  await grantModelApproval(h.host, { scope: 't1', model: 'opus', reason: 'ok' })
  const r = await tool(h, FULL)
  expect(meta(r)).toMatchObject({ model: 'opus' })
  expect(r.text).toContain('reviewer: opus (asked by the user: opus at high effort)')
  // started with a ceiling above the ask: refused, nothing created
  const c = fakeHost(null)
  c.files.set(`${L}/config.json`, JSON.stringify({ readers: { model: 'sonnet' } }))
  let created = false
  const no = await newOrReview(c.host, '/root', { action: 'new', project: 'app', review: { pr: 12 }, text: 'on opus at high' }, async () => ((created = true), { ok: true, text: 'x', data: { id: 't9' } }))
  expect(no.ok).toBe(false)
  expect(no.text).toContain('opus is above your readers.model ceiling (sonnet)')
  expect(created).toBe(false)
  const bad = await newOrReview(c.host, '/root', { action: 'new', project: 'app', review: { pr: 12 }, text: 'model=gpt-9' }, async () => ((created = true), { ok: true, text: 'x', data: { id: 't9' } }))
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('model "gpt-9" is not one of haiku, sonnet, opus, fable')
  expect(created).toBe(false)
})

test('rule 3: the plan question names the asked reviewer when it is above the default, and says nothing for the default', async () => {
  const p = { project: 'app', mb: MB, head: H2, files: 3, lines: 90, areas: 1, passes: 1, tokens: 1_200_000, limits: ['prepare: cost'] }
  expect(planText({ ...p, reviewer: 'fable at xhigh effort' }, false)).toContain('1 reviewer pass on fable at xhigh effort (asked by the user, above the default sonnet / high: it costs more than the estimate)')
  expect(planText(p, false)).not.toContain('asked by the user')
})

test('an asked review is never skipped as "already reviewed": not by the model input, not by the ask a review thread keeps', async () => {
  const h = setup()
  await noteReviewerCall(h.host, 't1', { prompt: (await tool(h, FULL)).text })
  await tool(h, { sha: H2, base: 'main', green: true, review: green })
  const skipped = await tool(h, FULL)
  expect(skipped.text).toContain('"skip":true') // no ask: the earlier record answers
  await grantModelApproval(h.host, { scope: 't1', model: 'fable', reason: 'ok' })
  expect(meta(await tool(h, { ...FULL, model: 'fable' })).model).toBe('fable')
  await h.host.store.set('review.marker.t1', { kind: 'review', project: 'app', ref: '12', ts: 1, ask: { model: 'fable', effort: 'xhigh' } })
  expect(meta(await tool(h, FULL))).toMatchObject({ model: 'fable', effort: 'xhigh' })
})
