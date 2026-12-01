// 1.0.30: the review writes of an Azure DevOps PR (vote, update, reviewer, policy queue, work item unlink, label): typed, the exact text, approval bound to the request id,
// the same executor (token on stdin, never in argv / log), the own-PR default only for the narrow kinds. Canned curl / az output ONLY: nothing is ever sent.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { ACTION_KINDS, addActionRequest, answerAction, approveAction, bindAnswers, checkAction, questionOf, renderingOf, resetActions } from './deskactions'
import { runOwnPr } from './ownpr'
import { resetLocks } from './threads'

const TOKEN = 'SECRET-TOKEN-0123456789'
const L = '/h/.lean-agent'
const ME = '99999999-8888-7777-6666-555555555555'
const PROJECT_ID = '11111111-2222-3333-4444-555555555555'
const REPO_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const PR = { host: 'azure', org: 'acme', project: 'Shop App', repo: 'shop-api', id: 4321, url: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api/pullrequest/4321', since: 500_000 }
const BASE = { org: 'acme', project: 'Shop App', repo: 'shop-api', pr: 4321 }
const PRS = 'https://dev.azure.com/acme/Shop%20App/_apis/git/repositories/shop-api/pullRequests/4321'

type Reply = { exitCode: number; stdout: string; stderr?: string }
function setup(opts: { reads?: (url: string) => Reply | null; write?: Reply; owns?: boolean } = {}) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  h.clock.t = 1_000_000
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, ...(opts.owns === false ? {} : { pr: PR, workItems: [1234] }) }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0 } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api\n' } : { exitCode: 1, stdout: '' })
  h.exec.handler = argv => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] !== 'curl') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    const url = argv[argv.length - 1]!
    if (argv[argv.indexOf('-X') + 1] === 'GET') {
      const own = opts.reads?.(url)
      if (own) return own
      if (url.includes('/_apis/connectionData')) return { exitCode: 0, stdout: JSON.stringify({ authenticatedUser: { id: ME } }) }
      if (url.includes('/pullrequests/4321')) return { exitCode: 0, stdout: JSON.stringify({ createdBy: { id: 'bbbbbbbb-1111-2222-3333-444444444444', displayName: 'Ben Example' } }) } // 1.0.41: an approve vote reads who created the PR (someone else here; reviewvote.test.ts has the rest)
      return { exitCode: 0, stdout: JSON.stringify({ id: url.includes('/_apis/projects/') ? PROJECT_ID : REPO_ID }) }
    }
    return opts.write ?? { exitCode: 0, stdout: JSON.stringify({ id: 77, url: 'https://dev.azure.com/acme/_apis/x/77' }) }
  }
  const sends = () => h.calls.filter(c => c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] !== 'GET')
  const told: string[] = []
  const tell = async (_t: string, text: string) => {
    told.push(text)
  }
  return { h, host: h.host, sends, told, tell }
}
type S = ReturnType<typeof setup>

const ask = async (s: S, kind: string, params: Record<string, unknown>) => {
  const r = await addActionRequest(s.host, 't5', { kind, params, why: 'the review round' })
  expect(r.ok, r.text).toBe(true)
  return r.request!
}
// the user presses Approve on the desk's own question (the canonical one), then the desk sends
const approve = async (s: S, v: Awaited<ReturnType<typeof ask>>) => {
  const q = questionOf(v)
  const qq = { question: q.question, options: q.options.map(o => ({ label: o.label, description: o.description })) }
  await bindAnswers(s.host, [qq], { [qq.question]: 'Approve' }, s.tell)
  return approveAction(s.host, v.id, s.tell)
}
const noToken = (s: S) => {
  for (const c of s.h.calls) expect(`${c.argv.join(' ')}`).not.toContain(TOKEN)
  expect([...s.h.files.values()].join('\n')).not.toContain(TOKEN)
}
// the own-PR default: the request is made, then the default decides (a request it does not cover waits for the user: denied here so nothing stays open)
const own = async (s: S, kind: string, params: Record<string, unknown>) => {
  const made = await addActionRequest(s.host, 't5', { kind, params, why: 'the review round' })
  expect(made.ok, made.text).toBe(true)
  const r = await runOwnPr(s.host, made.request!.id)
  if (!r?.sent) await answerAction(s.host, made.request!.id, 'deny', 'pane')
  return r
}

// ---- 1 ado-pr-vote ---------------------------------------------------------------------------------------------------------------------
test('ado-pr-vote: every vote is the REST value of az repos pr set-vote, rendered exactly, and anything else is refused', () => {
  const want: Record<string, number> = { approve: 10, 'approve-with-suggestions': 5, reject: -10, reset: 0, 'wait-for-author': -5 }
  for (const [vote, n] of Object.entries(want)) {
    const c = checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote } })
    expect([vote, c.ok]).toEqual([vote, true])
    if (!c.ok) continue
    expect([c.plan.method, c.plan.contentType, JSON.parse(c.plan.body)]).toEqual(['PUT', 'application/json', { vote: n }])
    expect(c.plan.url).toBe(`${PRS}/reviewers/${encodeURIComponent('<your reviewer id>')}?api-version=7.1`)
    expect(c.plan.text).toContain(`vote "${vote}" (${n})`)
    expect(c.plan.headline).toContain('PR 4321')
  }
  expect(checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote: 'Approve With Suggestions' } }).ok).toBe(true) // the words, any case
  for (const vote of ['approved', 'merge', '10', '', 'complete']) expect([vote, checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote } }).ok]).toEqual([vote, false])
  expect(checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote: 10 } }).ok).toBe(false) // a number is not a word
  expect(checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote: 'approve', reviewer: 'someone-else' } }).ok).toBe(false) // never another identity's vote
  expect(checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote: 'approve', pr: 'x' } }).ok).toBe(false)
  expect(ACTION_KINDS['ado-pr-vote']).toContain('wait-for-author')
  const a = checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote: 'approve' } })
  const b = checkAction({ kind: 'ado-pr-vote', params: { ...BASE, vote: 'reject' } })
  if (a.ok && b.ok) expect(renderingOf(a.plan)).not.toBe(renderingOf(b.plan)) // the hash differs: an approval never carries over to another vote
})

test('ado-pr-vote: only an approved request is sent; "me" is read by a GET of connectionData at send time; the token is on stdin only', { timeoutMs: 20_000 }, async () => {
  const s = setup({ owns: false }) // (1.0.31: a thread never approves the PR it opened)
  const v = await ask(s, 'ado-pr-vote', { ...BASE, vote: 'approve-with-suggestions' })
  expect(v.text).toContain('vote "approve-with-suggestions" (5)')
  const refused = await approveAction(s.host, v.id, s.tell)
  expect(refused.ok).toBe(false) // no human Approve yet
  expect(s.sends()).toHaveLength(0)
  const o = await approve(s, v)
  expect(o.ok, o.text).toBe(true)
  const [w] = s.sends()
  expect(w!.argv).toContain('PUT')
  expect(w!.argv[w!.argv.length - 1]).toBe(`${PRS}/reviewers/${ME}?api-version=7.1`)
  expect(w!.stdin).toContain('Content-Type: application/json')
  expect(w!.stdin).toContain('data-binary = "{\\"vote\\":5}"')
  expect(w!.stdin).toContain(`Bearer ${TOKEN}`)
  const reads = s.h.calls.filter(c => c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] === 'GET')
  // at the request: who the login is and who created the PR (an approve vote is never for the user's own PR); at the send: "me" again, for the reviewer id in the URL
  expect(reads.map(c => c.argv[c.argv.length - 1])).toEqual(['https://dev.azure.com/acme/_apis/connectionData?api-version=7.1-preview.1', 'https://dev.azure.com/acme/Shop%20App/_apis/git/repositories/shop-api/pullrequests/4321?api-version=7.1', 'https://dev.azure.com/acme/_apis/connectionData?api-version=7.1-preview.1'])
  noToken(s)
  expect(o.text).not.toContain(TOKEN)
  const again = await approveAction(s.host, v.id, s.tell)
  expect(again.ok).toBe(false) // one approval, one vote
  expect(s.sends()).toHaveLength(1)
})

test('ado-pr-vote: when the identity cannot be read, nothing is written and the request stays unused', { timeoutMs: 20_000 }, async () => {
  for (const bad of [{ exitCode: 22, stdout: '', stderr: `HTTP 401 with ${TOKEN}` }, { exitCode: 0, stdout: JSON.stringify({ authenticatedUser: { id: 'not-a-guid' } }) }, { exitCode: 0, stdout: 'not json' }]) {
    const s = setup({ reads: url => (url.includes('connectionData') ? bad : null) })
    const v = await ask(s, 'ado-pr-vote', { ...BASE, vote: 'reject' })
    const o = await approve(s, v)
    expect(o.ok).toBe(false)
    expect(o.text).toContain('nothing was written')
    expect(o.text).not.toContain(TOKEN)
    expect(s.sends()).toHaveLength(0)
  }
})

test('ado-pr-vote: the own-PR default covers ONLY a reset on the owned PR; approve, approve-with-suggestions, reject and wait-for-author are asked, and so is a reset on another PR', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  for (const vote of ['reject', 'wait-for-author']) {
    const r = await own(s, 'ado-pr-vote', { ...BASE, vote })
    expect([vote, r]).toEqual([vote, null])
  }
  for (const vote of ['approve', 'approve-with-suggestions']) {
    // 1.0.41: asked (not covered by the default) when the PR was created by someone else, whatever the thread's record of the PR says ...
    const r = await own(s, 'ado-pr-vote', { ...BASE, vote })
    expect([vote, r]).toEqual([vote, null])
  }
  expect(await own(s, 'ado-pr-vote', { ...BASE, pr: 9999, vote: 'reset' })).toBeNull() // not the owned PR
  expect(s.sends()).toHaveLength(0)
  const r = await own(s, 'ado-pr-vote', { ...BASE, vote: 'reset' })
  expect(r?.sent).toBe(true)
  expect(r?.line).toContain('vote "reset" (0)')
  expect(s.sends()).toHaveLength(1)
  const none = setup({ owns: false })
  expect(await own(none, 'ado-pr-vote', { ...BASE, vote: 'reset' })).toBeNull() // a thread without a PR of its own is always asked
  expect(none.sends()).toHaveLength(0)
  const mine = setup({ reads: url => (url.includes('/pullrequests/4321') ? { exitCode: 0, stdout: JSON.stringify({ createdBy: { id: ME, displayName: 'Ada Example' } }) } : null) })
  for (const vote of ['approve', 'approve-with-suggestions']) {
    // ... and refused (1.0.31) only when the user created it, with the creator named (reviewvote.test.ts has the unreadable and GitHub variants)
    const r = await addActionRequest(mine.host, 't5', { kind: 'ado-pr-vote', params: { ...BASE, vote }, why: 'the review round' })
    expect([vote, r.ok, r.text]).toEqual([vote, false, 'this PR was created by you (Ada Example): the mod never approves your own PR; report the review result to the user instead'])
  }
})

// ---- 2 ado-pr-update -------------------------------------------------------------------------------------------------------------------
test('ado-pr-update: title, description, draft and status active | abandoned are one PATCH, rendered exactly', () => {
  const c = checkAction({ kind: 'ado-pr-update', params: { ...BASE, title: 'Digest: retry on 429', description: 'Line one.\nLine two with "quotes".', draft: true, status: 'abandoned' } })
  expect(c.ok).toBe(true)
  if (!c.ok) return
  expect([c.plan.method, c.plan.url, c.plan.contentType]).toEqual(['PATCH', `${PRS}?api-version=7.1`, 'application/json'])
  expect(JSON.parse(c.plan.body)).toEqual({ title: 'Digest: retry on 429', description: 'Line one.\nLine two with "quotes".', isDraft: true, status: 'abandoned' })
  expect(c.plan.text).toBe('title: Digest: retry on 429\ndescription: Line one.\nLine two with "quotes".\ndraft: true\nstatus: abandoned')
  const one = checkAction({ kind: 'ado-pr-update', params: { ...BASE, draft: false } })
  if (one.ok) expect(JSON.parse(one.plan.body)).toEqual({ isDraft: false }) // only what is named is sent
  const re = checkAction({ kind: 'ado-pr-update', params: { ...BASE, status: 'Active' } })
  if (re.ok) expect(JSON.parse(re.plan.body)).toEqual({ status: 'active' })
  for (const params of [{}, { title: '' }, { title: 'x'.repeat(401) }, { description: 'x'.repeat(4001) }, { draft: 'yes' }, { status: 'pending' }, { status: 5 }, { title: 'a‮b' }, { title: 'ok', reviewers: ['x'] }])
    expect([JSON.stringify(params), checkAction({ kind: 'ado-pr-update', params: { ...BASE, ...params } }).ok]).toEqual([JSON.stringify(params), false])
})

test('ado-pr-update: completing, auto-complete, squash / merge options, bypass-policy and delete-source-branch are refused with the reason: the user does this by hand', () => {
  const hand = [
    { status: 'completed' },
    { status: 'Completed' },
    { autoComplete: true },
    { autoCompleteSetBy: { id: 'x' } },
    { completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true } },
    { mergeStrategy: 'squash' },
    { squashMerge: true },
    { bypassPolicy: true, bypassReason: 'urgent' },
    { deleteSourceBranch: true },
    { mergeCommitMessage: 'x' },
    { title: 'fine', completionOptions: {} }, // a fine title does not carry the rest
  ]
  for (const extra of hand) {
    const c = checkAction({ kind: 'ado-pr-update', params: { ...BASE, ...extra } })
    expect([JSON.stringify(extra), c.ok]).toEqual([JSON.stringify(extra), false])
    if (!c.ok) expect(c.text).toContain('the user does this by hand')
  }
  const other = checkAction({ kind: 'ado-pr-update', params: { ...BASE, title: 'x', reviewers: [] } })
  expect(other.ok).toBe(false)
  if (!other.ok) expect(other.text).toContain('unknown param "reviewers"') // an unknown param is the plain refusal
  // not even inside a batch
  const batch = checkAction({ kind: 'batch', items: [{ kind: 'ado-pr-update', params: { ...BASE, status: 'completed' } }] })
  expect(batch.ok).toBe(false)
  if (!batch.ok) expect(batch.text).toContain('the user does this by hand')
})

test('ado-pr-update: sent only after the user\'s Approve, with the exact PATCH; the own-PR default never covers it', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pr-update', { ...BASE, title: 'Digest: retry on 429', draft: false })
  expect((await approveAction(s.host, v.id, s.tell)).ok).toBe(false)
  expect(s.sends()).toHaveLength(0)
  const o = await approve(s, v)
  expect(o.ok, o.text).toBe(true)
  const [w] = s.sends()
  expect(w!.argv).toContain('PATCH')
  expect(w!.argv[w!.argv.length - 1]).toBe(`${PRS}?api-version=7.1`)
  expect(w!.stdin).toContain('data-binary = "{\\"title\\":\\"Digest: retry on 429\\",\\"isDraft\\":false}"')
  noToken(s)
  const t = setup()
  expect(await own(t, 'ado-pr-update', { ...BASE, title: 'Own PR, still asked' })).toBeNull()
  expect(await own(t, 'ado-pr-update', { ...BASE, status: 'abandoned' })).toBeNull()
  expect(t.sends()).toHaveLength(0)
})

// ---- 3 ado-pr-reviewer -----------------------------------------------------------------------------------------------------------------
test('ado-pr-reviewer: add is a PUT of the reviewer (required or not), remove a DELETE; the reviewer is named as the API takes it', () => {
  const R = 'dev.reviewer@example.test'
  const add = checkAction({ kind: 'ado-pr-reviewer', params: { ...BASE, op: 'add', reviewer: R, required: true } })
  expect(add.ok).toBe(true)
  if (add.ok) {
    expect([add.plan.method, add.plan.url, add.plan.contentType]).toEqual(['PUT', `${PRS}/reviewers/${encodeURIComponent(R)}?api-version=7.1`, 'application/json'])
    expect(JSON.parse(add.plan.body)).toEqual({ id: R, isRequired: true })
    expect(add.plan.text).toBe(`add reviewer ${R} (required) to PR 4321 of shop-api`)
  }
  const opt = checkAction({ kind: 'ado-pr-reviewer', params: { ...BASE, op: 'ADD', reviewer: 'Dev Reviewer' } })
  if (opt.ok) expect([JSON.parse(opt.plan.body), opt.plan.url.endsWith('/reviewers/Dev%20Reviewer?api-version=7.1')]).toEqual([{ id: 'Dev Reviewer', isRequired: false }, true])
  const id = 'bbbbbbbb-1111-2222-3333-444444444444'
  const rm = checkAction({ kind: 'ado-pr-reviewer', params: { ...BASE, op: 'remove', reviewer: id } })
  expect(rm.ok).toBe(true)
  if (rm.ok) {
    expect([rm.plan.method, rm.plan.url, rm.plan.body]).toEqual(['DELETE', `${PRS}/reviewers/${id}?api-version=7.1`, ''])
    expect(rm.plan.text).toBe(`remove reviewer ${id} from PR 4321 of shop-api`)
  }
  for (const params of [{ op: 'replace', reviewer: id }, { op: 'add' }, { op: 'add', reviewer: '' }, { op: 'add', reviewer: '..' }, { op: 'add', reviewer: 'a\u0007b' }, { op: 'add', reviewer: 'x'.repeat(201) }, { op: 'remove', reviewer: id, required: true }, { op: 'add', reviewer: id, required: 'yes' }, { op: 'add', reviewer: id, vote: 10 }, { reviewer: id }])
    expect([JSON.stringify(params), checkAction({ kind: 'ado-pr-reviewer', params: { ...BASE, ...params } }).ok]).toEqual([JSON.stringify(params), false])
  const slash = checkAction({ kind: 'ado-pr-reviewer', params: { ...BASE, op: 'add', reviewer: 'a/../b' } })
  if (slash.ok) expect(slash.plan.url).toContain('/reviewers/a%2F..%2Fb?') // never a second path segment
})

test('ado-pr-reviewer: sent after Approve (PUT with the body, DELETE with no body), token on stdin; never covered by the own-PR default', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const id = 'bbbbbbbb-1111-2222-3333-444444444444'
  const add = await ask(s, 'ado-pr-reviewer', { ...BASE, op: 'add', reviewer: id, required: true })
  const rm = await ask(s, 'ado-pr-reviewer', { ...BASE, op: 'remove', reviewer: id })
  expect((await approveAction(s.host, add.id, s.tell)).ok).toBe(false)
  expect(s.sends()).toHaveLength(0)
  expect((await approve(s, add)).ok).toBe(true)
  expect((await approve(s, rm)).ok).toBe(true)
  const [put, del] = s.sends()
  expect(put!.argv).toContain('PUT')
  expect(put!.argv[put!.argv.length - 1]).toBe(`${PRS}/reviewers/${id}?api-version=7.1`)
  expect(put!.stdin).toContain(`data-binary = "{\\"id\\":\\"${id}\\",\\"isRequired\\":true}"`)
  expect(del!.argv).toContain('DELETE')
  expect(del!.argv[del!.argv.length - 1]).toBe(`${PRS}/reviewers/${id}?api-version=7.1`)
  expect(del!.stdin).not.toContain('data-binary')
  noToken(s)
  const t = setup()
  expect(await own(t, 'ado-pr-reviewer', { ...BASE, op: 'add', reviewer: id })).toBeNull()
  expect(await own(t, 'ado-pr-reviewer', { ...BASE, op: 'remove', reviewer: id })).toBeNull()
  expect(t.sends()).toHaveLength(0)
})

// ---- 4 ado-pr-policy-queue -------------------------------------------------------------------------------------------------------------
const EVAL = 'cccccccc-1111-2222-3333-444444444444'
test('ado-pr-policy-queue: a PATCH of the policy evaluation, the id must be a GUID', () => {
  const c = checkAction({ kind: 'ado-pr-policy-queue', params: { ...BASE, evaluationId: EVAL.toUpperCase() } })
  expect(c.ok).toBe(true)
  if (c.ok) {
    expect([c.plan.method, c.plan.url, c.plan.contentType, c.plan.body]).toEqual(['PATCH', `https://dev.azure.com/acme/Shop%20App/_apis/policy/evaluations/${EVAL}?api-version=7.1-preview.1`, 'application/json', '{}'])
    expect(c.plan.text).toBe(`queue policy evaluation ${EVAL} of PR 4321 of shop-api again`)
  }
  for (const evaluationId of ['', '12', '../x', `${EVAL}/../y`, `${EVAL}?x=1`, 5, undefined]) expect([String(evaluationId), checkAction({ kind: 'ado-pr-policy-queue', params: { ...BASE, evaluationId } }).ok]).toEqual([String(evaluationId), false])
  expect(checkAction({ kind: 'ado-pr-policy-queue', params: { ...BASE, evaluationId: EVAL, policyId: 'x' } }).ok).toBe(false)
})

test('ado-pr-policy-queue: sent only after Approve; the own-PR default never covers it', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pr-policy-queue', { ...BASE, evaluationId: EVAL })
  expect((await approveAction(s.host, v.id, s.tell)).ok).toBe(false)
  expect(s.sends()).toHaveLength(0)
  expect((await approve(s, v)).ok).toBe(true)
  const [w] = s.sends()
  expect(w!.argv).toContain('PATCH')
  expect(w!.argv[w!.argv.length - 1]).toContain(`/_apis/policy/evaluations/${EVAL}?api-version=7.1-preview.1`)
  noToken(s)
  const t = setup()
  expect(await own(t, 'ado-pr-policy-queue', { ...BASE, evaluationId: EVAL })).toBeNull()
  expect(t.sends()).toHaveLength(0)
})

// ---- 5 ado-pr-workitem-unlink ----------------------------------------------------------------------------------------------------------
const LINK_URL = `vstfs:///Git/PullRequestId/${PROJECT_ID}%2F${REPO_ID}%2F4321`
const relations = (...rels: { rel: string; url: string }[]) => (url: string): Reply | null => (url.includes('/_apis/wit/workitems/1234?') ? { exitCode: 0, stdout: JSON.stringify({ id: 1234, relations: rels }) } : null)
const OTHER = { rel: 'ArtifactLink', url: `vstfs:///Git/PullRequestId/${PROJECT_ID}%2F${REPO_ID}%2F9999` }
const PARENT = { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://dev.azure.com/acme/_apis/wit/workItems/1200' }

test('ado-pr-workitem-unlink: a PATCH of the work item that removes the PR\'s link by position (a test op guards it); workItem is the same field as workitem', () => {
  const c = checkAction({ kind: 'ado-pr-workitem-unlink', params: { ...BASE, workitem: 1234 } })
  expect(c.ok).toBe(true)
  if (!c.ok) return
  expect([c.plan.method, c.plan.url, c.plan.contentType]).toEqual(['PATCH', 'https://dev.azure.com/acme/Shop%20App/_apis/wit/workitems/1234?api-version=7.1', 'application/json-patch+json'])
  expect(JSON.parse(c.plan.body).map((o: { op: string }) => o.op)).toEqual(['test', 'remove'])
  expect(c.plan.text).toBe('remove the link of PR 4321 of shop-api from work item 1234')
  expect(c.params).toEqual({ ...BASE, workitem: 1234 })
  const camel = checkAction({ kind: 'ado-pr-workitem-unlink', params: { ...BASE, workItem: '1234' } })
  expect(camel.ok && camel.params.workitem).toBe(1234)
  expect(camel.ok && renderingOf(camel.plan)).toBe(renderingOf(c.plan)) // the same request either way
  for (const params of [{}, { workitem: 0 }, { workitem: 'x' }, { workitem: 1234, workItem: 99 }, { workitem: 1234, rel: 'x' }])
    expect([JSON.stringify(params), checkAction({ kind: 'ado-pr-workitem-unlink', params: { ...BASE, ...params } }).ok]).toEqual([JSON.stringify(params), false])
})

test('ado-pr-workitem-unlink: the work item is read, the link found by its url (any case or encoding) and removed at its position, with the test op on that url; the token stays on stdin', { timeoutMs: 20_000 }, async () => {
  const s = setup({ reads: relations(PARENT, OTHER, { rel: 'ArtifactLink', url: LINK_URL.replace(/%2F/g, '/').toLowerCase() }) })
  const v = await ask(s, 'ado-pr-workitem-unlink', { ...BASE, workitem: 1234 })
  expect((await approveAction(s.host, v.id, s.tell)).ok).toBe(false)
  expect(s.sends()).toHaveLength(0)
  expect((await approve(s, v)).ok).toBe(true)
  const [w] = s.sends()
  expect(w!.argv).toContain('PATCH')
  expect(w!.argv[w!.argv.length - 1]).toBe('https://dev.azure.com/acme/Shop%20App/_apis/wit/workitems/1234?api-version=7.1')
  expect(w!.stdin).toContain('Content-Type: application/json-patch+json')
  const sent = JSON.parse(/data-binary = "(.*)"\n/.exec(w!.stdin!)![1]!.replace(/\\"/g, '"').replace(/\\\\/g, '\\'))
  expect(sent).toEqual([{ op: 'test', path: '/relations/2/url', value: LINK_URL.replace(/%2F/g, '/').toLowerCase() }, { op: 'remove', path: '/relations/2' }])
  const reads = s.h.calls.filter(c => c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] === 'GET').map(c => c.argv[c.argv.length - 1])
  expect(reads).toContain('https://dev.azure.com/acme/_apis/wit/workitems/1234?$expand=relations&api-version=7.1')
  noToken(s)
})

test('ado-pr-workitem-unlink: no link to that PR, or an unreadable work item: nothing is written, and the other links are never touched', { timeoutMs: 20_000 }, async () => {
  for (const reads of [relations(PARENT, OTHER), relations(), (url: string) => (url.includes('/wit/workitems/') ? { exitCode: 22, stdout: '', stderr: `HTTP 404 ${TOKEN}` } : null), (url: string) => (url.includes('/wit/workitems/') ? { exitCode: 0, stdout: 'nope' } : null)]) {
    const s = setup({ reads })
    const v = await ask(s, 'ado-pr-workitem-unlink', { ...BASE, workitem: 1234 })
    const o = await approve(s, v)
    expect(o.ok).toBe(false)
    expect(o.text).toContain('nothing was written')
    expect(o.text).not.toContain(TOKEN)
    expect(s.sends()).toHaveLength(0)
  }
})

test('ado-pr-workitem-unlink: the own-PR default covers it only for the owned PR AND an owned work item; any other is asked', { timeoutMs: 20_000 }, async () => {
  const s = setup({ reads: relations(OTHER, { rel: 'ArtifactLink', url: LINK_URL }) })
  const r = await own(s, 'ado-pr-workitem-unlink', { ...BASE, workitem: 1234 })
  expect(r?.sent).toBe(true)
  expect(r?.line).toContain('remove the link of PR 4321 of shop-api from work item 1234')
  expect(s.sends()).toHaveLength(1)
  expect(await own(s, 'ado-pr-workitem-unlink', { ...BASE, workitem: 777 })).toBeNull() // a work item the thread does not own
  expect(await own(s, 'ado-pr-workitem-unlink', { ...BASE, pr: 9999, workitem: 1234 })).toBeNull() // not the owned PR
  expect(s.sends()).toHaveLength(1)
})

// ---- 6 ado-pr-label --------------------------------------------------------------------------------------------------------------------
test('ado-pr-label: add is a POST of the name, remove a DELETE of that label', () => {
  const add = checkAction({ kind: 'ado-pr-label', params: { ...BASE, op: 'add', label: 'needs rebase' } })
  expect(add.ok).toBe(true)
  if (add.ok) {
    expect([add.plan.method, add.plan.url, add.plan.contentType, JSON.parse(add.plan.body)]).toEqual(['POST', `${PRS}/labels?api-version=7.1`, 'application/json', { name: 'needs rebase' }])
    expect(add.plan.text).toBe('add label "needs rebase" to PR 4321 of shop-api')
  }
  const rm = checkAction({ kind: 'ado-pr-label', params: { ...BASE, op: 'Remove', label: 'needs rebase' } })
  expect(rm.ok).toBe(true)
  if (rm.ok) expect([rm.plan.method, rm.plan.url, rm.plan.body]).toEqual(['DELETE', `${PRS}/labels/needs%20rebase?api-version=7.1`, ''])
  for (const params of [{ op: 'toggle', label: 'x' }, { op: 'add' }, { op: 'add', label: '' }, { op: 'add', label: 'x'.repeat(41) }, { op: 'add', label: 'a/b' }, { op: 'remove', label: '..' }, { op: 'add', label: 'a\u0007b' }, { op: 'add', label: 5 }, { label: 'x' }, { op: 'add', label: 'x', color: 'red' }])
    expect([JSON.stringify(params), checkAction({ kind: 'ado-pr-label', params: { ...BASE, ...params } }).ok]).toEqual([JSON.stringify(params), false])
})

test('ado-pr-label: sent after Approve (POST with the name, DELETE with no body), token on stdin', { timeoutMs: 20_000 }, async () => {
  const s = setup({ owns: false })
  const add = await ask(s, 'ado-pr-label', { ...BASE, op: 'add', label: 'ready' })
  const rm = await ask(s, 'ado-pr-label', { ...BASE, op: 'remove', label: 'ready' })
  expect((await approveAction(s.host, add.id, s.tell)).ok).toBe(false)
  expect(s.sends()).toHaveLength(0)
  expect((await approve(s, add)).ok).toBe(true)
  expect((await approve(s, rm)).ok).toBe(true)
  const [post, del] = s.sends()
  expect(post!.argv).toContain('POST')
  expect(post!.argv[post!.argv.length - 1]).toBe(`${PRS}/labels?api-version=7.1`)
  expect(post!.stdin).toContain('data-binary = "{\\"name\\":\\"ready\\"}"')
  expect(del!.argv).toContain('DELETE')
  expect(del!.argv[del!.argv.length - 1]).toBe(`${PRS}/labels/ready?api-version=7.1`)
  expect(del!.stdin).not.toContain('data-binary')
  noToken(s)
})

test('ado-pr-label: the own-PR default covers a label on the owned PR, not on another PR and not for a thread that owns none', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const r = await own(s, 'ado-pr-label', { ...BASE, op: 'add', label: 'ready' })
  expect(r?.sent).toBe(true)
  expect(r?.line).toContain('add label "ready" to PR 4321 of shop-api')
  expect(await own(s, 'ado-pr-label', { ...BASE, pr: 9999, op: 'add', label: 'ready' })).toBeNull()
  expect(s.sends()).toHaveLength(1)
  const none = setup({ owns: false })
  expect(await own(none, 'ado-pr-label', { ...BASE, op: 'remove', label: 'ready' })).toBeNull()
  expect(none.sends()).toHaveLength(0)
})

// ---- the table as a whole ---------------------------------------------------------------------------------------------------------------
test('the six review writes: all asked (approval bound to the request id), batched like any kind, and a batch with an approve vote is never the own-PR default', { timeoutMs: 20_000 }, async () => {
  for (const kind of ['ado-pr-vote', 'ado-pr-update', 'ado-pr-reviewer', 'ado-pr-policy-queue', 'ado-pr-workitem-unlink', 'ado-pr-label']) expect(Object.keys(ACTION_KINDS)).toContain(kind)
  const items = [
    { kind: 'ado-pr-label', params: { ...BASE, op: 'add', label: 'ready' } },
    { kind: 'ado-pr-vote', params: { ...BASE, vote: 'reject' } }, // (an approve of the thread's own PR is refused at the request, 1.0.31)
  ]
  const b = checkAction({ kind: 'batch', items })
  expect(b.ok).toBe(true)
  const s = setup()
  const made = await addActionRequest(s.host, 't5', { kind: 'batch', items, why: 'the review round' })
  expect(made.ok, made.text).toBe(true)
  expect(await runOwnPr(s.host, made.request!.id)).toBeNull() // one item the default does not cover: the user is asked about the whole batch
  expect(s.sends()).toHaveLength(0)
  const mixed = checkAction({ kind: 'batch', items: [items[0], { kind: 'ado-pr-label', params: { ...BASE, pr: 5, op: 'add', label: 'x' } }] })
  expect(mixed.ok).toBe(false) // one batch is for ONE PR
})
