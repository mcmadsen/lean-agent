// 1.0.50: the model / effort preference for workers and readers (runnerpref.ts, the guard's runnerDenial) and the stats split by model and effort (runnerstats.ts). Canned input only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide } from './guard'
import { REGISTRY } from './configkeys'
import { prefOf, judge, prefLine } from './runnerpref'
import { record } from './budget'
import { statsText } from './stats'

const L = '/h/.lean-agent'
const ROOT = '/plug'
const HOUR = 3_600_000
const AGENTS: [string, string, string][] = [['worker-haiku', 'haiku', 'low'], ['worker-sonnet', 'sonnet', 'medium'], ['worker-opus', 'opus', 'medium'], ['reader-haiku', 'haiku', 'low'], ['reader-sonnet', 'sonnet', 'medium']]
const cfg = (h: ReturnType<typeof fakeHost>, o: unknown) => h.files.set(`${L}/config.json`, JSON.stringify(o))
const call = (o: Record<string, unknown>) => ({ tool: 'Agent', prompt: 'do it', description: 'a step', ...o })
function guarded() {
  const h = fakeHost(null)
  for (const [n, m, e] of AGENTS) h.files.set(`${ROOT}/agents/${n}.md`, `---\nname: ${n}\nmodel: ${m}\neffort: ${e}\n---\nbody\n`)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'shop' }))
  const run = (e: any) => decide(h.host, { role: { kind: 'thread', id: 't1' }, cwd: '/r/app', root: ROOT }, e)
  return { h, run }
}
const WS = { subagent_type: 'lean-agent:worker-sonnet' }

test('keys unset: nothing changes (a sonnet worker with its reason, a sonnet reader, an effort override all go)', async () => {
  const { h, run } = guarded()
  expect(await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: needs reasoning' }))).toBeNull()
  expect(await run(call({ subagent_type: 'lean-agent:reader-sonnet', prompt: 'job: lookup\nwhy-sonnet: trace' }))).toBeNull()
  expect(await run(call({ subagent_type: 'lean-agent:worker-haiku', effort: 'high' }))).toBeNull()
  expect(h.files.has(`${L}/runner-escalations.jsonl`)).toBe(false)
  expect(await prefLine(h.host)).toBe('preference: workers: not set; readers: not set')
})

test('workers.model haiku: sonnet above it is refused with the allowed call; haiku goes; why-sonnet is the recorded escalation', async () => {
  const { h, run } = guarded()
  cfg(h, { workers: { model: 'haiku' } })
  const no = (await run(call({ subagent_type: 'lean-agent:worker-haiku', model: 'sonnet', prompt: 'job: edit\nrename a' })))!
  expect(no).toContain('model sonnet is above your preference haiku')
  expect(no).toContain('lean-agent:worker-haiku')
  expect(no).toContain('why-sonnet')
  expect(no).toContain('Nothing was started')
  expect((await run(call({ ...WS, prompt: 'job: edit\nrename a' })))!).toContain('above your preference haiku') // the type's own model counts too
  expect(await run(call({ subagent_type: 'lean-agent:worker-haiku', prompt: 'job: edit\nrename a' }))).toBeNull()
  expect(await run(call({ subagent_type: 'lean-agent:reader-sonnet', prompt: 'job: lookup\nwhy-sonnet: x' }))).toBeNull() // readers have their own keys
  expect(h.files.has(`${L}/runner-escalations.jsonl`)).toBe(false)
  expect(await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: needs the type system' }))).toBeNull()
  const log = h.files.get(`${L}/runner-escalations.jsonl`)!
  expect(log).toContain('"type":"worker-sonnet"')
  expect(log).toContain('model sonnet over haiku (why-sonnet)')
  expect(log).toContain('"thread":"t1"')
})

test('effort: a runner above workers.effort is refused; the call with the lower effort or a why-effort line goes; haiku at low is never touched', async () => {
  const { h, run } = guarded()
  cfg(h, { 'workers.model': 'sonnet', 'workers.effort': 'low' })
  expect((await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x' })))!).toContain('effort medium is above your preference low') // worker-sonnet's own effort is medium
  expect(await run(call({ ...WS, effort: 'low', prompt: 'job: edit\nwhy-sonnet: x' }))).toBeNull()
  expect((await run(call({ ...WS, effort: 'high', prompt: 'job: edit\nwhy-sonnet: x' })))!).toContain('effort high is above')
  expect(await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x\nwhy-effort: a long refactor' }))).toBeNull()
  expect(h.files.get(`${L}/runner-escalations.jsonl`)).toContain('effort medium over low (why-effort)')
  expect(await run(call({ subagent_type: 'lean-agent:worker-haiku', prompt: 'job: edit\nrename a' }))).toBeNull()
})

test('effort ceiling: xhigh and max rank above high; an effort named nowhere (call and agent file) is refused with a text asking for an explicit one, the agent file\'s own effort counts', async () => {
  const { h, run } = guarded()
  cfg(h, { workers: { model: 'sonnet', effort: 'high' } })
  for (const ef of ['xhigh', 'max', 'MAX']) expect([ef, ((await run(call({ ...WS, effort: ef, prompt: 'job: edit\nwhy-sonnet: x' }))) ?? '').includes(`effort ${ef.toLowerCase()} is above your preference high`)]).toEqual([ef, true])
  expect(await run(call({ ...WS, effort: 'xhigh', prompt: 'job: edit\nwhy-sonnet: x\nwhy-effort: a long refactor' }))).toBeNull() // the recorded escalation still works
  expect(judge({ effort: 'high' }, { type: 'worker-sonnet', model: 'sonnet', effort: 'xhigh', prompt: '' }).deny).toContain('above your preference high')
  expect(judge({ effort: 'high' }, { type: 'worker-sonnet', model: 'sonnet', effort: 'high', prompt: '' })).toEqual({})
  // the agent file names no effort and the call none: the runner inherits the session's effort, so it is unknown: refused
  h.files.set(`${ROOT}/agents/worker-sonnet.md`, '---\nname: worker-sonnet\nmodel: sonnet\n---\nbody\n')
  const no = (await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x' })))!
  expect(no).toContain('its effort is not stated')
  expect(no).toContain('pass an explicit effort')
  expect(no).toContain('effort "high"')
  expect(await run(call({ ...WS, effort: 'medium', prompt: 'job: edit\nwhy-sonnet: x' }))).toBeNull() // stated: judged as before
  // no effort ceiling set: an unstated effort is not judged (today's behaviour)
  cfg(h, { workers: { model: 'sonnet' } })
  expect(await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x' }))).toBeNull()
})

test('the bare spelling (worker-sonnet, reader-sonnet) is the same type: the model and effort ceilings apply to it too', async () => {
  const { h, run } = guarded()
  cfg(h, { workers: { model: 'haiku', effort: 'low' }, readers: { model: 'haiku' } })
  const w = (await run(call({ subagent_type: 'worker-sonnet', prompt: 'job: edit\nrename a' })))!
  expect(w).toContain('model sonnet is above your preference haiku') // the type's own model, read from the lean-agent agent file
  expect(w).toContain('effort medium is above your preference low')
  expect((await run(call({ subagent_type: 'reader-sonnet', prompt: 'job: lookup\nx' })))!).toContain('above your preference haiku')
  expect((await run(call({ subagent_type: 'worker-haiku', model: 'sonnet', prompt: 'job: edit\nx' })))!).toContain('model sonnet is above')
  expect(await run(call({ subagent_type: 'worker-haiku', prompt: 'job: edit\nx' }))).toBeNull() // still allowed: haiku at low
  expect(await run(call({ subagent_type: 'worker-sonnet', prompt: 'job: edit\nwhy-sonnet: x\nwhy-effort: y' }))).toBeNull() // the recorded escalations work for the bare spelling too
  expect(h.files.get(`${L}/runner-escalations.jsonl`)).toContain('"type":"worker-sonnet"')
  // a user's own agent of another name is theirs
  expect(await run(call({ subagent_type: 'my-worker-sonnet', prompt: 'x' }))).toBeNull()
})

test('the preference never rewrites UP: a lower call than the key goes as it is', async () => {
  const { h, run } = guarded()
  cfg(h, { workers: { model: 'sonnet', effort: 'high' } })
  expect(await run(call({ subagent_type: 'lean-agent:worker-haiku', prompt: 'job: edit\nrename a' }))).toBeNull()
  expect(await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x' }))).toBeNull()
  expect(judge({ model: 'sonnet', effort: 'high' }, { type: 'worker-haiku', model: 'haiku', effort: 'low', prompt: '' })).toEqual({})
})

test('per job type: the job key wins over the kind key; no job line = the kind key; readers and workers are separate', async () => {
  const { h, run } = guarded()
  cfg(h, { workers: { model: 'sonnet', modelByJob: { lookup: 'haiku' } }, 'readers.effortByJob.check': 'low', 'readers.modelByJob.run': 'haiku' })
  expect((await run(call({ ...WS, prompt: 'job: lookup\nwhy-sonnet: x' })))).toBeNull() // why-sonnet is an escalation over the lookup ceiling (logged)
  expect(h.files.get(`${L}/runner-escalations.jsonl`)).toContain('"job":"lookup"')
  expect((await run(call({ subagent_type: 'lean-agent:worker-haiku', model: 'sonnet', prompt: 'job: lookup\nx' })))!).toContain('above your preference haiku')
  expect(await run(call({ subagent_type: 'lean-agent:worker-haiku', model: 'sonnet', prompt: 'job: edit\nx' }))).toBeNull() // edit: the kind key is sonnet
  expect(await run(call({ subagent_type: 'lean-agent:worker-haiku', model: 'sonnet', prompt: 'x' }))).toBeNull() // no job line
  const r = await run(call({ subagent_type: 'lean-agent:reader-sonnet', prompt: 'job: check\nwhy-sonnet: x' }))
  expect(r).toContain('effort medium is above your preference low')
  expect(await run(call({ subagent_type: 'lean-agent:reader-haiku', prompt: 'job: check\nx' }))).toBeNull()
  expect((await run(call({ subagent_type: 'lean-agent:reader-sonnet', model: 'sonnet', prompt: 'job: run\nx' })))!).toContain('above your preference haiku')
})

test('the 5h throttle still wins above the window; worker-opus is never produced by a preference and keeps its own refusal', async () => {
  const { h, run } = guarded()
  h.files.set(`${L}/desk/windows.json`, JSON.stringify({ v: 1, at: h.clock.t, windows: [{ kind: 'five_hour', percentUsed: 74, resetsAt: h.clock.t + 2 * HOUR }, { kind: 'seven_day', percentUsed: 40, resetsAt: h.clock.t + 3 * 86_400_000 }] }))
  cfg(h, { workers: { model: 'sonnet' } })
  expect((await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x' })))!).toContain('haiku only') // the preference allows sonnet, the throttle does not
  cfg(h, { workers: { model: 'haiku', effort: 'low' } })
  expect((await run(call({ ...WS, prompt: 'job: edit\nwhy-sonnet: x' })))!).toContain('haiku only') // the throttle is judged first
  const op = (await run(call({ subagent_type: 'lean-agent:worker-opus', model: 'haiku' })))
  expect(op === null || !String(op).includes('your preference')).toBe(true)
  const h2 = guarded()
  cfg(h2.h, { workers: { model: 'haiku', effort: 'low' } })
  const opus = (await h2.run(call({ subagent_type: 'lean-agent:worker-opus' })))!
  expect(opus).not.toContain('your preference') // opus needs the user's approval (expensive.ts): its own refusal, not a preference's
  expect(judge({ model: 'haiku' }, { type: 'worker-opus', model: 'opus', effort: 'medium', prompt: '' })).toEqual({})
  expect(REGISTRY.filter(e => /^(workers|readers)\.(model|modelByJob)/.test(e.key)).every(e => !(e.values ?? []).includes('opus'))).toBe(true) // no key can name opus
})

test('prefOf: nested and flat spellings, a bad value is as unset, the job key wins', () => {
  expect(prefOf({ workers: { model: 'Haiku', effort: 'bogus' } }, 'workers', null)).toEqual({ model: 'haiku' })
  expect(prefOf({ 'workers.model': 'opus' }, 'workers', null)).toEqual({}) // opus is no value
  expect(prefOf({ workers: { model: 'haiku', effortByJob: { edit: 'low' } } }, 'workers', 'edit')).toEqual({ model: 'haiku', effort: 'low' })
  expect(prefOf({ workers: { model: 'haiku' } }, 'workers', 'nonsense')).toEqual({ model: 'haiku' })
  expect(prefOf({ workers: { model: 'haiku' } }, 'readers', null)).toEqual({})
  expect(REGISTRY.filter(e => /^(workers|readers)\.(model|effort)(ByJob\.|$)/.test(e.key)).length).toBe(20)
})

test('the runner row carries its own effort; stats split runners by model AND effort, per agent type and in total, with shares and what a setting could move', async () => {
  const h = fakeHost(null)
  h.clock.t = Date.UTC(2026, 10, 18, 12)
  const u = (out: number) => ({ input_tokens: 1000, output_tokens: out, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
  await record(h.host, { role: 'thread', tN: 't1', agent: 'lean-agent:worker-sonnet', reffort: 'medium', effort: 'high', tmodel: 'sonnet' }, 'claude-sonnet-5-5', u(1000))
  await record(h.host, { role: 'thread', tN: 't1', agent: 'lean-agent:worker-sonnet', reffort: 'low', effort: 'high', tmodel: 'sonnet' }, 'claude-sonnet-5-5', u(1000))
  await record(h.host, { role: 'thread', tN: 't1', agent: 'lean-agent:worker-haiku', reffort: 'low', effort: 'high', tmodel: 'sonnet' }, 'claude-haiku-4-5', u(1000))
  await record(h.host, { role: 'thread', tN: 't1', agent: 'lean-agent:reader-sonnet' }, 'claude-sonnet-5-5', u(1000)) // no effort recorded
  await record(h.host, { role: 'thread', tN: 't1', effort: 'high', tmodel: 'sonnet' }, 'claude-sonnet-5-5', u(4000)) // the session itself
  expect(h.files.get(`${L}/ledger.jsonl`)).toContain('"reffort":"medium"')
  cfg(h, { workers: { model: 'haiku' } })
  const t = await statsText(h.host)
  const sec = t.slice(t.indexOf('runners by model x effort'))
  expect(sec).toContain('preference: workers haiku / any; readers: not set')
  expect(sec).toMatch(/worker-sonnet {2}sonnet \/ medium {2}6k tokens/) // (1000 + 5 x 1000)
  expect(sec).toMatch(/worker-sonnet {2}sonnet \/ low {2}6k tokens/)
  expect(sec).toMatch(/worker-haiku {2}haiku \/ low/)
  expect(sec).toMatch(/reader-sonnet {2}sonnet \/ \? /) // an old row: model split, effort not recorded
  expect(sec).toMatch(/of the total {2}\d+ req/)
  expect(sec).toMatch(/a runner setting could move: 18k tokens \(\d+% of the total\) ran on a stronger model than haiku/)
  expect(sec).toContain('No factor in budget.weights')
  expect(t).not.toContain('(1 day(s) of the window were folded before 1.0.50')
})
