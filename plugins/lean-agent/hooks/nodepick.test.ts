// 1.0.63 which node the jobs start (nodepick.ts): field 1.0.62, an nvm Node 16 first on the PATH; every job died on a SyntaxError after a 30 s wait. Fake host.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { resetJobFake } from './jobfake'
import { askJob, jobTick, resetJobTick } from './bgjob'
import { check } from './doctor'
import { checkValue, REGISTRY } from './configkeys'
import { nodeOk, pickNode } from './nodepick'
import { nodeVersionOf } from '../scripts/selftest-core.mjs'

const NVM = '/h/.nvm/versions/node'
// node binaries by path and the version each prints; PATH as the app gave it (old node first)
function world(nodes: Record<string, string>, path: string, cfg?: unknown, mode = 0o755) {
  resetJobFake()
  const h = fakeHost(null)
  for (const p of Object.keys(nodes)) { h.files.set(p, 'bin'); h.perms.set(p, { uid: 501, mode }) }
  if (cfg) h.files.set('/h/.lean-agent/config.json', JSON.stringify(cfg))
  h.exec.handler = a => (a[0] === 'sh' ? { exitCode: 0, stdout: '' } : a[1] === '--version' && nodes[a[0]!] ? (nodes[a[0]!] === 'hang' ? { exitCode: 124, stdout: '' } : { exitCode: 0, stdout: `${nodes[a[0]!]}\n` }) : { exitCode: 127, stdout: '' })
  const env = h.host.env.get
  h.host.env = { get: async (n: string) => (n === 'PATH' ? path : env(n)) }
  const versions = () => h.calls.filter(c => c.argv[1] === '--version')
  return { h, versions }
}
const OLD_FIRST = { [`${NVM}/v16.20.2/bin/node`]: 'v16.20.2', [`${NVM}/v20.11.0/bin/node`]: 'v20.11.0', [`${NVM}/v22.20.0/bin/node`]: 'v22.20.0', '/usr/bin/node': 'v18.19.0' }

test('node versions: parse and the minimum 22.6 (module.register is 20.6, type stripping 22.6)', () => {
  expect(nodeVersionOf('v16.20.2')).toMatchObject({ major: 16, minor: 20, patch: 2, text: '16.20.2' })
  expect(['v16.20.2', 'v20.6.0', 'v22.5.1', 'v22.6.0', 'v22.18.0', 'v24.1.0', 'junk'].map(t => nodeOk(nodeVersionOf(t)))).toEqual([false, false, false, true, true, true, false])
})

test('the picker: an old nvm node first on the PATH, the newest new-enough one is chosen and kept', async () => {
  const { h, versions } = world(OLD_FIRST, `${NVM}/v16.20.2/bin:/usr/bin:/bin`)
  expect(await pickNode(h.host)).toEqual({ ok: true, node: `${NVM}/v22.20.0/bin/node`, version: '22.20.0' })
  expect(versions().every(c => c.timeoutMs === 2_000)).toBe(true)
  expect(versions().some(c => c.argv[0] === '/usr/bin/node')).toBe(false) // (shadowed by the first PATH node: never probed)
  const n = versions().length
  expect(await pickNode(h.host)).toMatchObject({ node: `${NVM}/v22.20.0/bin/node` }) // from the store: no process
  expect(versions().length).toBe(n)
  // a new-enough first node of the PATH is used as before (the others are asked in parallel, within ~3 s)
  const w = world({ ...OLD_FIRST, '/opt/node24/bin/node': 'v24.1.0' }, '/opt/node24/bin:/usr/bin')
  expect(await pickNode(w.h.host)).toEqual({ ok: true, node: '/opt/node24/bin/node', version: '24.1.0' })
  expect(w.versions()[0]!.argv[0]).toBe('/opt/node24/bin/node')
  // no node the mod can see: plain `node` as before (job.mjs says itself when it is too old)
  expect(await pickNode(world({}, '').h.host)).toEqual({ ok: true, node: 'node', version: '' })
})

test('only old nodes: the job fails at once as a failed job (no start, no 30 s wait); the doctor row says FIX', async () => {
  const { h } = world({ [`${NVM}/v16.20.2/bin/node`]: 'v16.20.2', [`${NVM}/v20.11.0/bin/node`]: 'v20.11.0' }, `${NVM}/v16.20.2/bin:/usr/bin`)
  const r = await askJob(h.host, { root: '/plug', version: '1.0.63', kind: 'check', args: {}, reuse: false })
  expect(r.text).toBe(`could not start the doctor check job: lean-agent jobs need Node >= 22.6 (this is v16.20.2 at ${NVM}/v16.20.2/bin/node): lean_config set jobs.node <absolute path of a node 22.18+>, or put a newer Node first on the PATH`)
  expect(r.started).toBeUndefined()
  expect(h.calls.some(c => c.argv[0] === 'sh')).toBe(false)
  expect(JSON.parse(h.files.get('/h/.lean-agent/jobs/current.json')!)).toMatchObject({ id: 'j1', state: 'error' }) // (the timers' backoff and the notice see it)
  expect((await askJob(h.host, { root: '/plug', version: '1.0.63', kind: 'check', args: {}, reuse: false, backoffMs: 300_000 })).text).toContain('not started: the last doctor check job (j1) failed')
  expect((await check(h.host, '/plug')).find(l => l.includes('Node >= 22.6'))).toMatch(/^FIX  lean-agent jobs need Node >= 22\.6 \(this is v16\.20\.2 at /)
})

test('a good nvm node: the job starts with its absolute path, the doctor row names it', async () => {
  const { h } = world(OLD_FIRST, `${NVM}/v16.20.2/bin:/usr/bin`)
  const r = await askJob(h.host, { root: '/plug', version: '1.0.63', kind: 'check', args: {}, reuse: false })
  expect(r.started).toBe(true)
  expect(h.calls.find(c => c.argv[0] === 'sh')!.argv.slice(5, 7)).toEqual([`${NVM}/v22.20.0/bin/node`, '/plug/scripts/job.mjs'])
  expect(await check(h.host, '/plug')).toContain(`ok   node 22.20.0 at ${NVM}/v22.20.0/bin/node (background jobs: worktrees, cleanup, selftest)`)
})

test('config jobs.node: used as given, an old one is refused with its version, sensitive path key', async () => {
  const good = world(OLD_FIRST, `${NVM}/v16.20.2/bin`, { jobs: { node: '~/.nvm/versions/node/v20.11.0/bin/node' } })
  expect(await pickNode(good.h.host)).toEqual({ ok: false, text: `config jobs.node names ${NVM}/v20.11.0/bin/node (v20.11.0): lean-agent jobs need Node >= 22.6; lean_config set jobs.node <absolute path of a node 22.18+>, or unset it` })
  const set = world(OLD_FIRST, `${NVM}/v16.20.2/bin`, { 'jobs.node': '/usr/bin/node' })
  expect(await pickNode(set.h.host)).toMatchObject({ ok: false })
  const e = REGISTRY.find(x => x.key === 'jobs.node')!
  expect(e).toMatchObject({ type: 'path', sensitive: true })
  expect(checkValue(e, '/opt/n/bin/node').ok).toBe(true)
  expect(checkValue(e, 'node').ok).toBe(false)
  expect(checkValue(e, '/opt/n/bin/python3').ok).toBe(false)
})

test('unsafe or silent nodes: relative jobs.node, writable or in-project nodes are refused; no answer is not kept', async () => {
  for (const node of ['bin/node', '~x/node']) expect(((await pickNode(world(OLD_FIRST, "", { jobs: { node } }).h.host)) as any).text).toContain('must be an absolute path')
  expect(checkValue(REGISTRY.find(x => x.key === 'jobs.node')!, '~x/bin/node').ok).toBe(false)
  const wr = world({ [`${NVM}/v22.20.0/bin/node`]: 'v22.20.0', '/o/bin/node': 'v16.20.2' }, '/o/bin', undefined, 0o775)
  expect(await pickNode(wr.h.host)).toMatchObject({ ok: false }) // (group-writable: never run)
  const pj = world({ '/r/acme/node_modules/.bin/node': 'v24.1.0', '/o/bin/node': 'v16.20.2' }, '/o/bin', { jobs: { node: '/r/acme/node_modules/.bin/node' } })
  pj.h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ acme: { path: '/r/acme' } }))
  expect(((await pickNode(pj.h.host)) as any).text).toContain('not a regular executable file outside your projects')
  const q = world({ '/o/bin/node': 'hang' }, '/o/bin')
  expect(await pickNode(q.h.host)).toMatchObject({ ok: false, quiet: true, text: expect.stringContaining('/o/bin/node did not answer --version') })
  expect(q.versions().map(c => c.timeoutMs)).toEqual([2_000, 5_000]) // (asked again with a longer bound)
  expect(q.h.store.get('nodePick')).toBeUndefined()
})

test('a job that ended with the guard\'s old-node error drops the kept pick', async () => {
  const { h } = world(OLD_FIRST, `${NVM}/v16.20.2/bin`)
  resetJobTick()
  await pickNode(h.host)
  h.files.set('/h/.lean-agent/jobs/current.json', JSON.stringify({ id: 'j3', kind: 'check', state: 'error', started: h.clock.t, finished: h.clock.t, pid: 0, error: 'lean-agent jobs need Node >= 22.6 (this is v16.20.2 at /x/node)' }))
  await jobTick(h.host)
  expect(h.store.get('nodePick')).toBeNull()
})
