// The desk's question about an expensive model (modelask.ts, modelanswer.ts, approvaltick.ts). Everything is synthetic (proj-a, t1).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addRequest, denyRequest, listRequests, modelAllowed } from './expensive'
import type { ModelRequest } from './expensive'
import { MODEL_APPROVE, MODEL_DENY, MODEL_SONNET, askNotice, dueAsks, modelCheck, modelQuestion, parseRuns, runPlan } from './modelask'
import { bindModelAnswers, modelUnrecorded } from './modelanswer'
import { approvalTick } from './approvaltick'
import { markerOf, newOrReview } from './reviewkind'

const L = '/h/.lean-agent'
const mk = async (h: ReturnType<typeof fakeHost>, extra: Partial<ModelRequest> = {}) => addRequest(h.host, { thread: 't1', model: 'opus', reason: 'the review of proj-a was asked for opus at the usual effort', action: 'review', origin: 'review', asked: true, ...extra })
const deps = () => {
  const told: [string, string][] = []
  const retried: [ModelRequest, string | undefined][] = []
  return { told, retried, d: { tell: async (t: string, x: string) => void told.push([t, x]), retry: async (r: ModelRequest, m?: string) => (retried.push([r, m]), { ok: true, text: `${r.thread} started on ${m ?? r.model}` }), sonnetReview: async () => true } }
}
const ask = (r: ModelRequest, label: string, over: Partial<ReturnType<typeof modelQuestion>> = {}) => {
  const q = { ...modelQuestion(r), ...over }
  return { questions: [{ question: q.question, options: q.options, multiSelect: false }], answers: { [q.question]: label } }
}

test('the canonical question names the model, effort, expected usage, thread and has Approve / Deny / Use sonnet instead', async () => {
  const h = fakeHost(null)
  const r = await mk(h, { effort: 'xhigh', usage: 'about 400k usage tokens', runs: 'You asked for 6 runs' })
  const q = modelQuestion(r)
  expect(q.options.map(o => o.label)).toEqual([MODEL_APPROVE, MODEL_DENY, MODEL_SONNET])
  for (const part of ['Model: opus', 'Effort: xhigh', 'Thread: t1', 'Expected usage: about 400k usage tokens', `[model request ${r.id}, check ${modelCheck(r)}]`]) expect(q.question).toContain(part)
})

test('Approve records the approval by script and tells the review thread; the pane is not needed', async () => {
  const h = fakeHost(null)
  const r = await mk(h)
  const x = deps()
  const a = ask(r, MODEL_APPROVE)
  const notes = await bindModelAnswers(h.host, a.questions, a.answers, x.d)
  expect(notes.join(' ')).toContain('approved opus for t1')
  expect(await modelAllowed(h.host, 't1', 'opus')).toBe(true)
  expect(await listRequests(h.host)).toEqual([])
  expect(x.told[0]![1]).toContain('lean_review prepare again')
  expect((h.files.get(`${L}/threads/t1/history.jsonl`) ?? '')).toContain('user, asked by the desk')
})

test('Approve of a tool call (lean_thread new) runs the call again; Deny ends it with a note; Use sonnet instead starts on sonnet', async () => {
  const h = fakeHost(null)
  const r = await mk(h, { action: 'new', origin: 'tool' })
  const x = deps()
  let a = ask(r, MODEL_APPROVE)
  expect((await bindModelAnswers(h.host, a.questions, a.answers, x.d)).join(' ')).toContain('t1 started on opus')
  const h2 = fakeHost(null)
  const r2 = await mk(h2, { action: 'new', origin: 'tool' })
  const x2 = deps()
  a = ask(r2, MODEL_DENY)
  expect((await bindModelAnswers(h2.host, a.questions, a.answers, x2.d)).join(' ')).toContain('denied opus for t1')
  expect(await modelAllowed(h2.host, 't1', 'opus')).toBe(false)
  expect((await listRequests(h2.host))[0]!.state).toBe('denied')
  const h3 = fakeHost(null)
  const r3 = await mk(h3, { action: 'new', origin: 'tool' })
  const x3 = deps()
  a = ask(r3, MODEL_SONNET)
  expect((await bindModelAnswers(h3.host, a.questions, a.answers, x3.d)).join(' ')).toContain('t1 started on sonnet')
  expect(x3.retried[0]![1]).toBe('sonnet')
  expect(await modelAllowed(h3.host, 't1', 'opus')).toBe(false)
})

test('Deny of a review tells the thread; Use sonnet instead restarts the review on sonnet passes (marker ask becomes sonnet, no expensive pass)', async () => {
  const h = fakeHost(null)
  const marker = { kind: 'review', project: 'proj-a', ref: '12', ask: { model: 'opus' }, ts: 1 }
  await h.host.store.set('review.marker.t1', marker)
  const r = await mk(h)
  const x = deps()
  const real = { ...x.d, sonnetReview: async (t: string) => { const m = await markerOf(h.host, t); await h.host.store.set(`review.marker.${t}`, { ...m!, ask: { ...m!.ask, model: 'sonnet' } }); return true } }
  const a = ask(r, MODEL_SONNET)
  const notes = await bindModelAnswers(h.host, a.questions, a.answers, real)
  expect(notes.join(' ')).toContain('chose sonnet instead')
  expect((await markerOf(h.host, 't1'))!.ask!.model).toBe('sonnet')
  expect(x.told[0]![1]).toContain('No opus / fable pass')
  const h2 = fakeHost(null)
  const r2 = await mk(h2)
  const x2 = deps()
  const d = ask(r2, MODEL_DENY)
  await bindModelAnswers(h2.host, d.questions, d.answers, x2.d)
  expect(x2.told[0]![1]).toContain('DENIED')
})

test('a question that is not the canonical one, a free-text answer, a multi-select or an unknown request is not recorded', async () => {
  const h = fakeHost(null)
  const r = await mk(h)
  const x = deps()
  let a = ask(r, MODEL_APPROVE, { question: modelQuestion(r).question.replace('Model: opus', 'Model: sonnet') })
  expect((await bindModelAnswers(h.host, a.questions, a.answers, x.d)).join(' ')).toContain('NOT recorded')
  a = ask(r, 'yes please')
  expect((await bindModelAnswers(h.host, a.questions, a.answers, x.d)).join(' ')).toContain('NOT recorded')
  expect(modelUnrecorded(r, modelQuestion(r).question, modelQuestion(r).options, true, MODEL_APPROVE)).toContain('multiSelect')
  expect(modelUnrecorded(r, modelQuestion(r).question, [{ label: 'Approve' }], false, MODEL_APPROVE)).toContain('labels')
  expect(await modelAllowed(h.host, 't1', 'opus')).toBe(false)
  const gone = { questions: [{ question: 'x [model request m1-9, check 000000000000]' }], answers: { 'x [model request m1-9, check 000000000000]': 'Approve' } }
  expect((await bindModelAnswers(h.host, gone.questions, gone.answers, x.d)).join(' ')).toContain('no such request')
})

test('the run plan: "1 opus and 5 sonnet runs" is 6 asked, 4 per review run (limit per review, 6 per session); the opus pass is kept', () => {
  expect(parseRuns('backend review give it 1 opus and 5 sonnet runs')).toEqual([{ model: 'opus', n: 1 }, { model: 'sonnet', n: 5 }])
  expect(parseRuns('one opus pass and two sonnet')).toEqual([{ model: 'opus', n: 1 }, { model: 'sonnet', n: 2 }])
  expect(parseRuns('review on opus')).toEqual([])
  const p = runPlan(parseRuns('1 opus and 5 sonnet runs'))
  expect([p.asked, p.runs, p.limit]).toEqual([6, 4, 'per review'])
  expect(p.mix).toEqual([{ model: 'opus', n: 1 }, { model: 'sonnet', n: 3 }])
  expect(p.text).toContain('asked for 6 reviewer runs')
  expect(p.text).toContain('at most 4 reviewer passes (limit per review; 6 per session)')
  expect(p.text).toContain('4 will run: 1 opus + 3 sonnet')
  expect(runPlan([{ model: 'opus', n: 1 }, { model: 'sonnet', n: 2 }]).text).toContain('all 3 run')
})

test('lean_thread new for a review with an opus ask: the reply has the canonical question, the run count and the limit, and no pane wording', async () => {
  const h = fakeHost(null)
  const created: unknown[] = []
  const create = async (i: any) => (created.push(i), { ok: true, text: 't1 created', data: { id: 't1' } })
  await h.host.fs.write(`${L}/config.json`, '{}')
  const out = await newOrReview(h.host, '/p', { project: 'proj-a', review: { pr: 12 }, text: 'backend review give it 1 opus and 5 sonnet runs' }, create)
  expect(out.ok).toBe(true)
  const [r] = await listRequests(h.host)
  expect(r!.model).toBe('opus')
  expect(out.text).toContain(JSON.stringify(modelQuestion(r!).question))
  expect(out.text).toContain('asked for 6 reviewer runs')
  expect(out.text).toContain('limit per review')
  expect(out.text).toContain('Use sonnet instead')
  expect(out.text).not.toMatch(/pane/i)
  expect(JSON.stringify(created)).toContain('Run plan (by script')
})

test('an approval open for 2 minutes is named to the desk once; the minutes come from threads.approvalNoticeMinutes', async () => {
  const h = fakeHost(null)
  const r = await mk(h)
  expect(await approvalTick(h.host)).toEqual([])
  h.clock.t += 119_000
  expect(await approvalTick(h.host)).toEqual([])
  h.clock.t += 2_000
  const n = await approvalTick(h.host)
  expect(n).toHaveLength(1)
  expect(n[0]!.id).toBe(r.id)
  expect(n[0]!.text).toContain(r.id)
  expect(n[0]!.text).toContain('t1')
  expect(n[0]!.text).toContain('opus')
  expect(await approvalTick(h.host)).toEqual([]) // once
  const h2 = fakeHost(null)
  await h2.host.fs.write(`${L}/config.json`, JSON.stringify({ threads: { approvalNoticeMinutes: 5 } }))
  await mk(h2)
  h2.clock.t += 200_000
  expect(await approvalTick(h2.host)).toEqual([])
  h2.clock.t += 120_000
  expect(await approvalTick(h2.host)).toHaveLength(1)
  expect(dueAsks([{ id: 'a', thread: 't1', what: 'x', since: 0 }], 9e9, 1, new Set())).toEqual([])
  expect(askNotice({ id: 'a1-1', thread: 't2', what: 'a reply', since: 0 }, 180_000)).toContain('waited 3 min')
})

test('an approval notice is cleared once its ask is no longer open; the toast key is the request id', async () => {
  const h = fakeHost(null)
  const r = await mk(h)
  h.clock.t += 121_000
  const n = await approvalTick(h.host)
  expect(n.map(x => x.id)).toEqual([r.id])
  const f = `${L}/notices/approval-${r.id}.txt`
  expect(h.files.has(f)).toBe(true)
  await denyRequest(h.host, r.id, 'desk')
  expect(await approvalTick(h.host)).toEqual([])
  expect(h.files.has(f)).toBe(false)
})

test('a review ask deduped to a request the user already denied says so and offers no question', async () => {
  const h = fakeHost(null)
  const create = async () => ({ ok: true, text: 't1 created', data: { id: 't1' } })
  await h.host.fs.write(`${L}/config.json`, '{}')
  const i = { project: 'proj-a', review: { pr: 12 }, text: 'backend review give it 1 opus and 5 sonnet runs' }
  await newOrReview(h.host, '/p', i, create)
  const [r] = await listRequests(h.host)
  await denyRequest(h.host, r!.id, 'desk')
  const out = await newOrReview(h.host, '/p', i, create)
  expect(out.text).toContain(`The user already denied opus for t1 (request ${r!.id}): there is no question to ask`)
  expect(out.text).not.toContain(JSON.stringify(modelQuestion(r!).question))
  expect(out.text).not.toContain('AskUserQuestion')
})
