// 1.0.48: a review thread only coordinates (prepare, the reviewer passes, merge): its own default effort is medium. The reviewers it starts keep their effort, and the push gate reads the
// effort the REVIEWER ran at (signed in the record), never the thread's. `lean_thread new effort:` and config `threads.effort` still win.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { newOrReview } from './reviewkind'
import { pushReview, writeReview } from './reviews'

const SHA = 'abc1234def5678abc1234def5678abc1234def56'
const L = '/h/.lean-agent'

async function created(cfg: unknown, input: Record<string, unknown> = {}) {
  const h = fakeHost(null)
  h.files.set('/root/templates/review-brief.md', 'Review {{label}} of {{project}}')
  if (cfg !== undefined) h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  let seen: any
  await newOrReview(h.host, '/root', { action: 'new', project: 'app', review: { pr: 12 }, ...input }, async x => ((seen = x), { ok: true, text: 't4 started', data: { id: 't4' } }))
  return seen
}

test('a review thread defaults to sonnet / medium; an explicit effort and config threads.effort still win; a plain thread is untouched', async () => {
  expect(await created(undefined)).toMatchObject({ model: 'sonnet', effort: 'medium' })
  expect(await created({})).toMatchObject({ model: 'sonnet', effort: 'medium' })
  expect(await created({}, { effort: 'high' })).toMatchObject({ effort: 'high' }) // the call names it
  expect(await created({}, { effort: 'low' })).toMatchObject({ effort: 'low' })
  expect(await created({ threads: { effort: 'high' } })).toMatchObject({ effort: 'high' }) // config threads.effort wins over the review default
  expect(await created({ threads: { effort: 'nonsense' } })).toMatchObject({ effort: 'medium' }) // a bad value is ignored, as for any thread
  expect(await created({ threads: { effort: 'high' } }, { effort: 'medium' })).toMatchObject({ effort: 'medium' }) // the call beats the config
})

// the gate: the review thread runs at medium in both cases; only the effort the reviewer ran at (signed in the record) decides
async function gate(reviewerEffort: 'high' | 'medium') {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t4/thread.json`, JSON.stringify({ id: 't4', title: 'Review PR #12', project: 'app', state: 'open', model: 'sonnet', effort: 'medium', effortSet: true }))
  await writeReview(h.host, { green: true, effort: reviewerEffort, model: 'sonnet', sha: SHA, project: 'app' })
  return pushReview(h.host, 'app', SHA)
}

test('the push gate reads the reviewer\'s effort, not the review thread\'s: a thread at medium whose reviewer ran at high opens it; one whose reviewer ran at medium does not', async () => {
  expect(await gate('high')).toEqual({ ok: true })
  const r = await gate('medium')
  expect(r).toMatchObject({ ok: false })
  expect((r as { text: string }).text).toContain('the push gate needs a review at high effort (sonnet or better); this one ran at medium')
})
