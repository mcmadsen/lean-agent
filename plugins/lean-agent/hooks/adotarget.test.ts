// 1.0.51: ado-pr-update {target}: the new target branch of an open PR, read first (open? old target? branch there?), asked every time, never covered by a grant
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { relaxOwnTaskForSpecs } from './owntask'
relaxOwnTaskForSpecs()
import { addActionRequest, checkAction, resetActions } from './deskactions'
import { allowWrites, runGranted } from './deskwrites'
import { recordHumanPrompt } from './humanprompts'
import { resetLocks } from './threads'

const L = '/h/.lean-agent'
const BASE = { org: 'acme', project: 'Shop App', repo: 'shop-api', pr: 42 }
const OWN = { host: 'azure', org: 'acme', project: 'Shop App', repo: 'shop-api', id: 42, url: 'x', since: 1, how: 'you passed pr' }

// canned Azure DevOps answers: the PR (status, target), the refs of the remote
function setup(pr: { status?: string; targetRefName?: string } = {}, refs: string[] | null = ['refs/heads/main', 'refs/heads/release/2.0']) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0, pr: OWN }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0 } }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api\n' } : { exitCode: 1, stdout: '' })
  h.exec.handler = argv => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: 'SECRET-TOKEN-0123456789\n' }
    if (argv[0] === 'curl') {
      const url = argv[argv.length - 1]!
      if (url.includes('/pullRequests/42?')) return { exitCode: 0, stdout: JSON.stringify({ pullRequestId: 42, status: pr.status ?? 'active', targetRefName: pr.targetRefName ?? 'refs/heads/develop', createdBy: { id: 'x' } }) }
      if (url.includes('/refs?')) return refs === null ? { exitCode: 22, stdout: '', stderr: 'HTTP 500' } : { exitCode: 0, stdout: JSON.stringify({ value: refs.map(name => ({ name })) }) }
      return { exitCode: 0, stdout: JSON.stringify({ pullRequestId: 42, url: 'https://dev.azure.com/acme/_apis/x/42' }) }
    }
    return { exitCode: 127, stdout: '', stderr: 'unknown' }
  }
  const patches = () => h.calls.filter(c => c.argv[0] === 'curl' && c.argv.includes('PATCH'))
  return { h, host: h.host, patches }
}

test('a target change is read first and asked with old -> new in the text and the headline; the body is targetRefName', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const made = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' }, why: 'retarget' })
  expect(made.ok, made.text).toBe(true)
  expect(made.request!.text).toBe('target branch: develop -> main')
  expect(made.request!.headline).toContain('from develop to main')
  expect(s.patches()).toHaveLength(0) // nothing was written; the user is asked
  // the plan: PATCH with the full ref name
  const c = checkAction({ kind: 'ado-pr-update', params: { ...BASE, target: 'main', targetFrom: 'develop' } })
  expect(c.ok && c.plan.body).toBe(JSON.stringify({ targetRefName: 'refs/heads/main' }))
  // with a title too: both lines
  const both = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, title: 'Retarget', target: 'release/2.0' } })
  expect(both.request!.text).toBe('title: Retarget\ntarget branch: develop -> release/2.0')
})

test('a thread cannot supply the old target: targetFrom is overwritten by the read, and refused without target', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const made = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main', targetFrom: 'somewhere' } })
  expect(made.request!.text).toBe('target branch: develop -> main')
  const bare = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, title: 'x', targetFrom: 'main' } })
  expect(bare.ok).toBe(false)
  const batch = await addActionRequest(s.host, 't5', { kind: 'batch', params: { items: [{ kind: 'ado-pr-update', params: { ...BASE, target: 'main', targetFrom: 'develop' } }, { kind: 'ado-pr-label', params: { ...BASE, op: 'add', label: 'x' } }] } })
  expect(batch.ok).toBe(false)
  expect(batch.text).toContain('its own request')
  // a kind with a space around it is the same kind: the batch guard trims too
  const spaced = await addActionRequest(s.host, 't5', { kind: 'batch', params: { items: [{ kind: ' ado-pr-update ', params: { ...BASE, target: 'main', targetFrom: 'develop' } }, { kind: 'ado-pr-label', params: { ...BASE, op: 'add', label: 'x' } }] } })
  expect(spaced.ok).toBe(false)
  expect(spaced.text).toContain('its own request')
  // a repo name with parentheses is read like checkReview reads it
  const paren = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, repo: 'app(v2)', target: 'main' } })
  expect(paren.ok, paren.text).toBe(true)
  expect(paren.request!.text).toBe('target branch: develop -> main')
})

test('the same target is a no-op with a plain message; nothing is asked', { timeoutMs: 20_000 }, async () => {
  const s = setup({ targetRefName: 'refs/heads/main' })
  const r = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' } })
  expect(r.ok).toBe(false)
  expect(r.text).toContain('already targets main')
  expect(r.request).toBeUndefined()
})

test('an invalid name is refused (no leading dash, .., refs/, refspec, spaces around), nothing is stripped', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  for (const bad of ['-main', 'a..b', 'refs/heads/main', 'main:other', '+main', ' main', 'main ', 'a b', '', 'main.lock', 'a//b', 42]) {
    const r = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: bad } })
    expect([bad, r.ok]).toEqual([bad, false])
  }
})

test('a closed or abandoned PR is refused, an unknown branch is refused, an unreadable branch list is left to Azure DevOps', { timeoutMs: 20_000 }, async () => {
  const done = setup({ status: 'completed' })
  const r1 = await addActionRequest(done.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' } })
  expect(r1.ok).toBe(false)
  expect(r1.text).toContain('completed, not open')
  const gone = setup({ status: 'abandoned' })
  expect((await addActionRequest(gone.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' } })).ok).toBe(false)
  const nobranch = setup({}, ['refs/heads/main-old']) // (a prefix match is not the branch)
  const r2 = await addActionRequest(nobranch.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' } })
  expect(r2.ok).toBe(false)
  expect(r2.text).toContain('does not exist')
  const blind = setup({}, null)
  expect((await addActionRequest(blind.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' } })).ok).toBe(true)
})

test('a grant on the thread\'s own PR does NOT cover a target change (asked each time); a description still is covered', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  expect(await recordHumanPrompt(s.host, { text: 'update the PR description with the suggestion of t326', wait: false, origin: { kind: 'composer' } })).toBe(true)
  const g = await allowWrites(s.host, 't5', { pr: 42 }, ['update'])
  expect(g.ok, g.text).toBe(true)
  const t = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, target: 'main' } })
  expect(t.ok, t.text).toBe(true)
  expect(await runGranted(s.host, t.request!.id)).toBeNull() // not covered: the user is asked
  expect(s.patches()).toHaveLength(0)
  const t2 = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, description: 'What changed, and why.', target: 'main' } })
  expect(await runGranted(s.host, t2.request!.id)).toBeNull() // a description beside the target does not make it covered
  const d = await addActionRequest(s.host, 't5', { kind: 'ado-pr-update', params: { ...BASE, description: 'What changed, and why.' } })
  expect((await runGranted(s.host, d.request!.id))?.sent).toBe(true) // 1.0.50 behaviour kept
  expect(s.patches()).toHaveLength(1)
})
