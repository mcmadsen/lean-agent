// 1.0.52: the user can ask for a reviewer model and effort ("review PR 12 on fable at xhigh", "model=opus effort=high"). The reading of those words is a small
// deterministic script (reviewask.ts), never a model. These specs pin the parser, the `model` input spelling that carries the effort too (no new tool field), the
// runner ceiling and what the push gate says about fable and the efforts above high.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { askKey, askSays, ceilingRefusal, isAboveDefault, parseModelInput, parseReviewAsk } from './reviewask'
import { pushReview, writeReview } from './reviews'

test('natural words: "on fable at xhigh", "opus high", "at max effort", model=/effort= pairs, a full model id', () => {
  expect(parseReviewAsk('review PR 12 on fable at xhigh')).toEqual({ model: 'fable', effort: 'xhigh' })
  expect(parseReviewAsk('/lean review PR 12 model=opus effort=high')).toEqual({ model: 'opus', effort: 'high' })
  expect(parseReviewAsk('please review it at max effort')).toEqual({ effort: 'max' })
  expect(parseReviewAsk('review it, opus high')).toEqual({ model: 'opus', effort: 'high' })
  expect(parseReviewAsk('use claude-fable-5-2 for this one')).toEqual({ model: 'fable' })
  expect(parseReviewAsk('with claude-opus-5-5 at extra high')).toEqual({ model: 'opus', effort: 'xhigh' })
  expect(parseReviewAsk('on sonnet, x-high effort')).toEqual({ model: 'sonnet', effort: 'xhigh' })
  expect(parseReviewAsk('Review it ON FABLE AT XHIGH')).toEqual({ model: 'fable', effort: 'xhigh' })
  expect(parseReviewAsk('review.model=fable review.effort=max')).toEqual({ model: 'fable', effort: 'max' })
  expect(parseReviewAsk('effort: medium, model: haiku')).toEqual({ model: 'haiku', effort: 'medium' })
})

test('words that only look like a request are not one: a topic, a level, a file name, a risk', () => {
  for (const t of ['review the fable-ui change on opus-parser', 'use sonnet-migration notes', 'sonnet high priority', 'opus medium risk', 'review PR 12 max 3 findings', '', 'review the opus handling in the guard', 'give me a high level overview', 'check fable.ts at high risk', 'the high bar for this review', 'opus', 'fable', 'a medium sized change', 'low priority, at high volume']) expect(parseReviewAsk(t)).toEqual({})
})

test('a bad key form or two different models is named, never guessed', () => {
  expect(parseReviewAsk('model=gpt-9')).toEqual({ bad: 'model "gpt-9" is not one of haiku, sonnet, opus, fable' })
  expect(parseReviewAsk('effort=turbo')).toEqual({ bad: 'effort "turbo" is not one of low, medium, high, xhigh, max' })
  expect(parseReviewAsk('on opus, no on fable')).toEqual({ bad: 'the request names two models (opus, fable): say one' })
  expect(parseReviewAsk('at high effort, at max effort')).toEqual({ bad: 'the request names two efforts (high, max): say one' })
  expect(parseReviewAsk('model=opus on fable')).toEqual({ bad: 'the request names two models (opus, fable): say one' }) // a conflict is named, never dropped
  expect(parseReviewAsk('model=opus on opus')).toEqual({ model: 'opus' })
  expect(parseReviewAsk('review.model=auto effort=auto')).toEqual({}) // auto = no ask
})

test('the model input carries both: fable, fable:xhigh, opus@high, "opus high", a bare effort; auto and empty are none; a bad effort is an error', () => {
  expect(parseModelInput('fable')).toEqual({ model: 'fable' })
  expect(parseModelInput('claude-fable-5-2')).toEqual({ model: 'fable' })
  expect(parseModelInput('fable:xhigh')).toEqual({ model: 'fable', effort: 'xhigh' })
  expect(parseModelInput(' Opus@High ')).toEqual({ model: 'opus', effort: 'high' })
  expect(parseModelInput('opus high')).toEqual({ model: 'opus', effort: 'high' })
  expect(parseModelInput('xhigh')).toEqual({ effort: 'xhigh' })
  expect(parseModelInput(':max')).toEqual({ effort: 'max' })
  expect(parseModelInput('sonnet')).toEqual({ model: 'sonnet' })
  for (const v of [undefined, null, '', 'auto', '  ', 7]) expect(parseModelInput(v)).toBeNull()
  expect(parseModelInput('fable:turbo')).toEqual({ error: 'effort "turbo" is not one of low, medium, high, xhigh, max' })
  expect(parseModelInput('my-own-model')).toEqual({ model: 'my-own-model' }) // an unknown name goes through as before (expensive.ts treats it as expensive)
})

test('the one-word forms: key for the model input, the words the reply says, and what counts as above the default (sonnet / high)', () => {
  expect(askKey({ model: 'fable', effort: 'xhigh' })).toBe('fable:xhigh')
  expect(askKey({ model: 'opus' })).toBe('opus')
  expect(askKey({ effort: 'max' })).toBe('max')
  expect(askSays({ model: 'fable', effort: 'xhigh' })).toBe('fable at xhigh effort')
  expect(askSays({ effort: 'max' })).toBe('the default model at max effort')
  expect(askSays({ model: 'opus' })).toBe('opus at the usual effort')
  expect(isAboveDefault({ model: 'fable' })).toBe(true)
  expect(isAboveDefault({ model: 'opus', effort: 'low' })).toBe(true)
  expect(isAboveDefault({ effort: 'xhigh' })).toBe(true)
  expect(isAboveDefault({ model: 'sonnet', effort: 'high' })).toBe(false)
  expect(isAboveDefault({ model: 'sonnet' })).toBe(false)
  expect(isAboveDefault({ model: 'haiku', effort: 'medium' })).toBe(false)
})

test('the runner ceiling (readers.model / readers.effort) still applies: an ask above it is refused with the reason and the way out, never lowered', () => {
  expect(ceilingRefusal({}, { model: 'fable', effort: 'max' })).toBeNull() // no preference, no ceiling
  expect(ceilingRefusal({ model: 'sonnet', effort: 'high' }, { model: 'sonnet', effort: 'high' })).toBeNull() // at the ceiling is fine
  expect(ceilingRefusal({ model: 'sonnet' }, { effort: 'max' })).toBeNull()
  const m = ceilingRefusal({ model: 'sonnet' }, { model: 'opus' })!
  expect(m).toContain('opus is above your readers.model ceiling (sonnet)')
  expect(m).toContain('lean_config set readers.model')
  expect(m).toContain('not lowered')
  expect(ceilingRefusal({ model: 'sonnet' }, { model: 'fable' })).toContain('fable is above your readers.model ceiling (sonnet)')
  expect(ceilingRefusal({ model: 'haiku' }, { model: 'sonnet' })).toContain('sonnet is above your readers.model ceiling (haiku)')
  expect(ceilingRefusal({ effort: 'high' }, { effort: 'xhigh' })).toContain('xhigh is above your readers.effort ceiling (high)')
  expect(ceilingRefusal({ effort: 'medium' }, { model: 'sonnet', effort: 'high' })).toContain('high is above your readers.effort ceiling (medium)')
  expect(ceilingRefusal({ model: 'sonnet', effort: 'high' }, { model: 'fable', effort: 'max' })).toMatch(/fable is above.*max is above/)
})

// ---- the push gate: fable is "sonnet or better"; xhigh and max are "high or more" ---------------------------------------------------------------------
const SHA = 'abc1234def5678abc1234def5678abc1234def56'
async function gate(model: string, effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max') {
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app' } }))
  await writeReview(h.host, { green: true, effort, model, sha: SHA, project: 'app' })
  return pushReview(h.host, 'app', SHA)
}

test('the push gate opens for fable and opus at high, xhigh and max, and for sonnet at xhigh; not for haiku, and not below high on any model', async () => {
  for (const model of ['fable', 'claude-fable-5-2', 'opus', 'claude-opus-5-5', 'sonnet']) for (const effort of ['high', 'xhigh', 'max'] as const) expect(await gate(model, effort)).toEqual({ ok: true })
  for (const effort of ['high', 'xhigh', 'max'] as const) expect(await gate('haiku', effort)).toMatchObject({ ok: false, text: expect.stringContaining(`${effort} on haiku`) })
  for (const model of ['fable', 'opus', 'sonnet']) for (const effort of ['low', 'medium'] as const) {
    const r = await gate(model, effort)
    expect(r).toMatchObject({ ok: false })
    expect((r as { text: string }).text).toContain(`the push gate needs a review at high effort (sonnet or better); this one ran at ${effort}`)
  }
})

test('the signed record carries xhigh and max; a record edited to claim a higher effort fails the signature', async () => {
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app' } }))
  const file = await writeReview(h.host, { green: true, effort: 'medium', model: 'fable', sha: SHA, project: 'app' })
  expect(JSON.parse(h.files.get(file)!)).toMatchObject({ effort: 'medium', model: 'fable' })
  h.files.set(file, JSON.stringify({ ...JSON.parse(h.files.get(file)!), effort: 'xhigh' }))
  expect(await pushReview(h.host, 'app', SHA)).toBeNull() // the signature no longer matches: no record at all
  const ok = await writeReview(h.host, { green: true, effort: 'xhigh', model: 'fable', sha: 'd'.repeat(40), project: 'app' })
  expect(JSON.parse(h.files.get(ok)!)).toMatchObject({ effort: 'xhigh', model: 'fable' })
  expect(await pushReview(h.host, 'app', 'd'.repeat(40))).toEqual({ ok: true })
})
