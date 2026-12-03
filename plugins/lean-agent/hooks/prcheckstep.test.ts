// 1.0.48 review fix 4 (prcheckstep.ts): the 30 s "shown again" gate is for a GOOD snapshot only; a failed check never blocks the retry.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { prCheckStep } from './prcheckstep'

const L = '/h/.lean-agent'
const GH_PR = { host: 'github', org: 'acme', project: '', repo: 'app', id: 4321, number: 4321, url: 'https://github.com/acme/app/pull/4321', since: 1, how: 'you passed pr' }

function world(ok: boolean) {
  const h = fakeHost(null)
  h.clock.t = 1_800_000_000_000
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, pr: GH_PR }))
  h.files.set(`${L}/threads/t5/pr-check.json`, JSON.stringify({ v: 1, at: h.clock.t - 10_000, ok, pr: 4321, url: GH_PR.url, hash: 'h', lines: [ok ? 'PR 4321: open' : 'check failed: no network (the forge could not be reached)'] }))
  return h
}

test('a failed check 10 s ago: a press starts a job again', async () => {
  const h = world(false)
  const r = await prCheckStep(h.host, '/p', 't5')
  expect(r.text.split('\n')[0]).toMatch(/\(started j\d+: new check/)
  expect(h.calls.filter(c => c.argv[0] === 'sh')).toHaveLength(1)
})

test('a good check 10 s ago is shown again, no job', async () => {
  const h = world(true)
  const r = await prCheckStep(h.host, '/p', 't5')
  expect(r.text.split('\n')[0]).toContain('the forge was not asked again')
  expect(h.calls.filter(c => c.argv[0] === 'sh')).toHaveLength(0)
})
