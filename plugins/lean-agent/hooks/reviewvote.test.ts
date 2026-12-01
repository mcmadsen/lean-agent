// 1.0.41: an approve vote is refused only for a PR the USER created, read from the forge (prcreator.ts), never from what the thread's record says about the PR (thread.json pr.how).
// A review thread on someone else's PR may ask for approve / approve-with-suggestions / wait-for-author / reject; the user confirms. Canned curl / gh output ONLY: nothing is ever sent.
// Synthetic names (acme, t5, PR 4321).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addActionRequest, approveAction, bindAnswers, questionOf, resetActions } from './deskactions'
import { recordPassedPr, REVIEW_HOW } from './ownpr'
import { resetPrCreator } from './prcreator'
import { resetOwnTask } from './owntask'
import { resetLocks } from './threads'

const TOKEN = 'SECRET-TOKEN-0123456789'
const L = '/h/.lean-agent'
const ME = '99999999-8888-7777-6666-555555555555'
const OTHER = '12345678-1234-1234-1234-123456789012'
const BASE = { org: 'acme', project: 'Shop App', repo: 'shop-api', pr: 4321 }
const GH = { repo: 'acme/shop', pr: 7 }
const ADO_PR = { host: 'azure', org: 'acme', project: 'Shop App', repo: 'shop-api', id: 4321, url: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api/pullrequest/4321', since: 500_000 }
const GH_PR = { host: 'github', org: 'acme', project: '', repo: 'shop', id: 7, url: 'https://github.com/acme/shop/pull/7', since: 500_000 }
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const adoV = (vote: string, extra: Record<string, unknown> = {}) => ({ kind: 'ado-pr-vote', params: { ...BASE, vote, ...extra } })
const ghV = (event: string) => ({ kind: 'gh-pr-review', params: { ...GH, event, ...(event === 'approve' ? {} : { body: '1 comment: 1 blocking' }) } })
const batch = (items: unknown[]) => ({ kind: 'batch', params: { items } })
const ghC = { kind: 'gh-pr-comment', params: { ...GH, body: 'The helper leaks the handle.' } }
const ME_ADA = { id: ME, providerDisplayName: 'Ada Example', properties: { Account: { $value: 'ada@acme.example' } } }

type World = { creator: unknown; identity: unknown; ghAuthor: string; ghMe: string; prRead: boolean; identityRead: boolean; ghRead: boolean }
function setup(pr: Record<string, unknown> | null = ADO_PR) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  resetPrCreator()
  resetOwnTask()
  h.clock.t = 1_000_000
  const w: World = { creator: { id: OTHER, displayName: 'Ben Example', uniqueName: 'ben@acme.example' }, identity: ME_ADA, ghAuthor: 'ben-example', ghMe: 'ada-example', prRead: true, identityRead: true, ghRead: true }
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0, ...(pr ? { pr } : {}) }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0 } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Shop%20App/_git/shop-api\n' } : { exitCode: 1, stdout: '' })
  h.exec.handler = (argv, c) => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] === 'gh') {
      if (argv.includes('POST')) return { exitCode: 0, stdout: JSON.stringify({ id: 5, html_url: 'https://github.com/acme/shop/pull/7#x' }) }
      const path = argv.find(a => a.startsWith('repos/')) ?? 'user'
      if (!w.ghRead) return { exitCode: 1, stdout: '', stderr: 'not logged in' }
      if (path === 'user') return { exitCode: 0, stdout: JSON.stringify({ login: w.ghMe }) }
      if (path === 'repos/acme/shop/pulls/7') return { exitCode: 0, stdout: JSON.stringify({ head: { sha: SHA }, user: { login: w.ghAuthor } }) }
      return { exitCode: 1, stdout: '', stderr: 'unknown' }
    }
    if (argv[0] === 'curl') {
      const url = argv[argv.length - 1]!
      if (argv[argv.indexOf('-X') + 1] === 'GET') {
        if (url.includes('/_apis/connectionData')) return w.identityRead ? { exitCode: 0, stdout: JSON.stringify({ authenticatedUser: w.identity }) } : { exitCode: 22, stdout: '', stderr: `HTTP 401 with ${TOKEN}` }
        if (url.includes('/pullrequests/4321')) return w.prRead ? { exitCode: 0, stdout: JSON.stringify({ createdBy: w.creator }) } : { exitCode: 22, stdout: '', stderr: 'HTTP 404' }
        return { exitCode: 1, stdout: '' }
      }
      return { exitCode: 0, stdout: JSON.stringify({ id: 1 }) }
    }
    return { exitCode: 127, stdout: '', stderr: 'unknown' }
  }
  const sends = () => h.calls.filter(c => (c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] !== 'GET') || (c.argv[0] === 'gh' && c.argv.includes('POST')))
  const told: string[] = []
  const tell = async (_t: string, text: string) => {
    told.push(text)
  }
  return { h, w, host: h.host, sends, tell, told }
}
type S = ReturnType<typeof setup>
const ask = (s: S, a: { kind: string; params: Record<string, unknown> }) => addActionRequest(s.host, 't5', { ...a, why: 'the review round' })
const REFUSAL = /created by you \(.+\): the mod never approves your own PR|could not read who created the PR: .+/

test('Azure DevOps: a review thread on a PR created by someone else may request every vote; the user confirms and the vote goes out', { timeoutMs: 20_000 }, async () => {
  for (const how of [REVIEW_HOW, 'you passed pr', 'it opened the PR', 'you allowed writes on it', undefined]) {
    const s = setup({ ...ADO_PR, ...(how ? { how } : {}) })
    for (const vote of ['approve', 'approve-with-suggestions', 'wait-for-author', 'reject']) {
      const r = await ask(s, adoV(vote))
      expect([how, vote, r.ok, r.text]).toEqual([how, vote, true, expect.any(String)])
      expect(r.request?.state).toBe('pending') // asked, not sent
    }
    expect(s.sends()).toHaveLength(0)
  }
  const s = setup({ ...ADO_PR, how: REVIEW_HOW })
  const r = await ask(s, adoV('approve'))
  const q = questionOf(r.request!)
  const qq = { question: q.question, options: q.options.map(o => ({ label: o.label, description: o.description })) }
  await bindAnswers(s.host, [qq], { [qq.question]: 'Approve' }, s.tell)
  const o = await approveAction(s.host, r.request!.id, s.tell)
  expect(o.ok, o.text).toBe(true)
  const [w] = s.sends()
  expect(w!.argv).toContain('PUT')
  expect(w!.argv[w!.argv.length - 1]).toBe(`https://dev.azure.com/acme/Shop%20App/_apis/git/repositories/shop-api/pullRequests/4321/reviewers/${ME}?api-version=7.1`)
  expect(w!.stdin).toContain('data-binary = "{\\"vote\\":10}"')
  // a thread with no recorded PR at all gets the same answer; a batch of comments and an approve is one request
  const none = setup(null)
  expect((await ask(none, adoV('approve'))).ok).toBe(true)
})

test('Azure DevOps: a PR created by the signed-in user is refused for approve votes with the creator named, whatever pr.how says; wait-for-author, reject and reset are not', { timeoutMs: 20_000 }, async () => {
  for (const how of [REVIEW_HOW, 'you passed pr', 'it opened the PR', undefined]) {
    const s = setup({ ...ADO_PR, ...(how ? { how } : {}) })
    s.w.creator = { id: ME, displayName: 'Ada Example', uniqueName: 'ada@acme.example' }
    for (const a of [adoV('approve'), adoV('approve-with-suggestions'), batch([{ kind: 'ado-pr-comment', params: { ...BASE, body: 'The handler drops the error.' } }, adoV('approve')])]) {
      const r = await ask(s, a)
      expect([how, r.ok, r.text]).toEqual([how, false, 'this PR was created by you (Ada Example): the mod never approves your own PR; report the review result to the user instead'])
    }
    for (const vote of ['wait-for-author', 'reject', 'reset']) expect([how, vote, (await ask(s, adoV(vote))).ok]).toEqual([how, vote, true])
  }
  // matched by the unique name too (an identity without the id in the PR's createdBy)
  const u = setup()
  u.w.creator = { displayName: 'Ada Example', uniqueName: 'ADA@acme.example' }
  expect((await ask(u, adoV('approve'))).text).toContain('created by you (Ada Example)')
  // a batch with another PR's approve is judged for that PR: item by item
  const b = setup()
  expect((await ask(b, batch([{ kind: 'ado-pr-comment', params: { ...BASE, body: 'The handler drops the error.' } }, adoV('approve')]))).ok).toBe(true)
})

test('Azure DevOps: a creator or a login that cannot be read is a refusal with the reason and the next step, for approve votes only', { timeoutMs: 20_000 }, async () => {
  const noPr = setup()
  noPr.w.prRead = false
  const a = await ask(noPr, adoV('approve'))
  expect(a.ok).toBe(false)
  expect(a.text).toBe('could not read who created the PR: PR 4321 could not be read (no network, no right, or no such PR); an approve vote is not requested without knowing it is not your own PR (az login, then ask again)')
  for (const vote of ['wait-for-author', 'reject', 'reset']) expect([vote, (await ask(noPr, adoV(vote))).ok]).toEqual([vote, true])
  const noMe = setup()
  noMe.w.identityRead = false
  const b = await ask(noMe, adoV('approve-with-suggestions'))
  expect(b.ok).toBe(false)
  expect(b.text).toContain('could not read who created the PR: the az login could not be read')
  expect(b.text).toContain('az login, then ask again')
  expect(b.text).not.toContain(TOKEN)
  expect((await ask(noMe, adoV('wait-for-author'))).ok).toBe(true)
  const empty = setup()
  empty.w.creator = {}
  expect((await ask(empty, adoV('approve'))).text).toContain('could not read who created the PR: PR 4321 was read but names no creator')
  expect(noMe.sends()).toHaveLength(0)
})

test('GitHub: gh-pr-review approve on a PR by someone else is a pending request; the user\'s own PR is refused with the creator; an unreadable login is refused with the reason; request-changes is not read', { timeoutMs: 20_000 }, async () => {
  for (const how of [REVIEW_HOW, 'you passed pr', 'it opened the PR']) {
    const s = setup({ ...GH_PR, how })
    const r = await ask(s, ghV('approve'))
    expect([how, r.ok, r.request?.state]).toEqual([how, true, 'pending'])
    expect((await ask(s, batch([ghC, ghV('approve')]))).ok).toBe(true)
    s.w.ghAuthor = 'Ada-Example' // the gh login of the user, any case
    const mine = await ask(s, ghV('approve'))
    expect([how, mine.ok, mine.text]).toEqual([how, false, 'this PR was created by you (Ada-Example): the mod never approves your own PR; report the review result to the user instead'])
    expect((await ask(s, batch([ghC, ghV('approve')]))).ok).toBe(false)
    expect((await ask(s, ghV('request-changes'))).ok).toBe(true)
  }
  const noLogin = setup(GH_PR)
  noLogin.w.ghMe = ''
  const n = await ask(noLogin, ghV('approve'))
  expect(n.ok).toBe(false)
  expect(n.text).toBe('could not read who created the PR: the gh login could not be read (no gh login, or no network); an approve vote is not requested without knowing it is not your own PR (gh auth login, then ask again)')
  const noRead = setup(GH_PR)
  noRead.w.ghRead = false
  const m = await ask(noRead, ghV('approve'))
  expect(m.ok).toBe(false)
  expect(m.text).toContain('could not read who created the PR: PR 7 could not be read')
  expect((await ask(noRead, ghV('request-changes'))).ok).toBe(true)
})

test('every approve-vote refusal names the creator or the reason the creator could not be read', { timeoutMs: 20_000 }, async () => {
  const texts: string[] = []
  const own = setup()
  own.w.creator = { id: ME, displayName: 'Ada Example' }
  texts.push((await ask(own, adoV('approve'))).text)
  const noPr = setup()
  noPr.w.prRead = false
  texts.push((await ask(noPr, adoV('approve'))).text)
  const noMe = setup()
  noMe.w.identityRead = false
  texts.push((await ask(noMe, adoV('approve-with-suggestions'))).text)
  const ghOwn = setup(GH_PR)
  ghOwn.w.ghAuthor = ghOwn.w.ghMe
  texts.push((await ask(ghOwn, ghV('approve'))).text)
  const ghNo = setup(GH_PR)
  ghNo.w.ghRead = false
  texts.push((await ask(ghNo, ghV('approve'))).text)
  expect(texts).toHaveLength(5)
  for (const t of texts) {
    expect(t).toMatch(REFUSAL)
    expect(t).not.toContain('opened this PR for the user') // the old sentence blamed the thread's record
  }
})

test('the GitHub send re-checks the creator and says it the same way', { timeoutMs: 20_000 }, async () => {
  const s = setup(GH_PR)
  const r = await ask(s, ghV('approve'))
  expect(r.ok).toBe(true)
  s.w.ghAuthor = s.w.ghMe // the PR changed hands between the request and the Approve (or the login did)
  const q = questionOf(r.request!)
  const qq = { question: q.question, options: q.options.map(o => ({ label: o.label, description: o.description })) }
  await bindAnswers(s.host, [qq], { [qq.question]: 'Approve' }, s.tell)
  const o = await approveAction(s.host, r.request!.id, s.tell)
  expect(o.ok).toBe(false)
  expect(o.text).toContain('this PR was created by you (ada-example): the mod never approves your own PR')
  expect(s.sends()).toHaveLength(0)
})

test('the start reply of a review thread says it reviews the PR (created by <name> when the forge could be read), not that it owns it; the other starts keep their line', { timeoutMs: 20_000 }, async () => {
  const s = setup(null)
  const line = (await recordPassedPr(s.host, 't5', 4321, REVIEW_HOW)).line
  expect(line).toBe("t5 reviews PR 4321 (created by Ben Example): its replies and comments on it go out without a question (revoke: Revoke button or 'stop writes'); resolving, votes and merges ask you")
  expect(line).not.toContain('owns')
  expect(JSON.parse(s.h.files.get(`${L}/threads/t5/thread.json`)!).pr).toMatchObject({ id: 4321, how: REVIEW_HOW }) // the recorded relation stays as it was
  // a creator that cannot be read: no name, no guess
  const n = setup(null)
  n.w.prRead = false
  expect((await recordPassedPr(n.host, 't5', 4321, REVIEW_HOW)).line).toBe("t5 reviews PR 4321: its replies and comments on it go out without a question (revoke: Revoke button or 'stop writes'); resolving, votes and merges ask you")
  // the user's own PR reviewed by a thread: the name is the user's, the line is the same
  const m = setup(null)
  m.w.creator = { id: ME, displayName: 'Ada Example' }
  expect((await recordPassedPr(m.host, 't5', 4321, REVIEW_HOW)).line).toContain('t5 reviews PR 4321 (created by Ada Example)')
  // GitHub
  const g = setup(null)
  g.h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://github.com/acme/shop.git\n' } : { exitCode: 1, stdout: '' })
  expect((await recordPassedPr(g.host, 't5', 7, REVIEW_HOW)).line).toContain('t5 reviews PR 7 (created by ben-example): ')
  // the pr passed by the user keeps its own line, and no creator read is made for it
  const p = setup(null)
  p.w.prRead = false
  expect((await recordPassedPr(p.host, 't5', 4321, 'you passed pr')).line).toContain('t5 owns PR 4321 (you passed pr): its replies and moving its own work item to Reviewing go out without a question')
  expect(p.h.calls.filter(c => c.argv[0] === 'curl')).toHaveLength(0)
})
