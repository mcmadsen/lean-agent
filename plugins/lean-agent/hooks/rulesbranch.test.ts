// A rules PR (rulesbranch.ts): recognised by a signed marker in the plan record, always a draft, no work item, no id in the branch name.
// Canned input, synthetic names (proj-a, t5).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { RULES_BRANCH, RULES_PR_REFUSE, isRulesPr, rulesMarker, rulesThread } from './rulesbranch'
import { addActionRequest, rulesKinds } from './deskactions'
import { checkBranch, DEFAULT_POLICY } from './branchname'

const L = '/h/.lean-agent'
const P = { ...DEFAULT_POLICY, check: 'warn' as const }

test('branch name: rules/<date>[-slug] needs no work item id; other names are judged as before', () => {
  expect(RULES_BRANCH.test('rules/2026-12-17')).toBe(true)
  expect(RULES_BRANCH.test('rules/2026-12-17-claude-md')).toBe(true)
  expect(RULES_BRANCH.test('rules/learned')).toBe(false)
  expect(checkBranch('rules/2026-12-17-claude-md', P).ok).toBe(true)
  expect(checkBranch('feature/add-page', P).ok).toBe(false)
  expect(checkBranch('rules/learned', P).ok).toBe(false)
})

test('marker: only a rules branch gets one; the signature binds project and branch', async () => {
  const h = fakeHost(null)
  expect(await rulesMarker(h.host, 'proj-a', 'feature/12-x')).toBeNull()
  const m = await rulesMarker(h.host, 'proj-a', 'rules/2026-12-17')
  expect(m?.branch).toBe('rules/2026-12-17')
  expect(m?.sig).toMatch(/^[0-9a-f]{64}$/)
  expect((await rulesMarker(h.host, 'proj-b', 'rules/2026-12-17'))?.sig).not.toBe(m?.sig)
})

test('recognised only with a valid marker in a plan record: the name alone, a forged or other-branch marker do not count', async () => {
  const h = fakeHost(null)
  const m = (await rulesMarker(h.host, 'proj-a', 'rules/2026-12-17'))!
  expect(await isRulesPr(h.host, 'proj-a', ['rules/2026-12-17'])).toBe(false)
  h.files.set(`${L}/proj-a/rules-pr/plan-1.json`, JSON.stringify({ rulesPr: { branch: m.branch, sig: 'f'.repeat(64) } }))
  expect(await isRulesPr(h.host, 'proj-a', ['rules/2026-12-17'])).toBe(false)
  h.files.set(`${L}/proj-a/rules-pr/plan-2.json`, JSON.stringify({ rulesPr: m }))
  expect(await isRulesPr(h.host, 'proj-a', ['rules/2026-12-17'])).toBe(true)
  expect(await isRulesPr(h.host, 'proj-a', ['rules/2026-12-18'])).toBe(false)
  expect(await isRulesPr(h.host, 'proj-a', ['feature/12-x'])).toBe(false)
  expect(await isRulesPr(h.host, 'proj-b', ['rules/2026-12-17'])).toBe(false)
})

test('a thread whose registered worktree is on a marked rules branch is a rules thread; others are not', async () => {
  const h = fakeHost(null)
  const m = (await rulesMarker(h.host, 'proj-a', 'rules/2026-12-17'))!
  h.files.set(`${L}/proj-a/rules-pr/plan-1.json`, JSON.stringify({ rulesPr: m }))
  h.files.set(`${L}/worktrees.json`, JSON.stringify({
    'proj-a/t5': { path: '/w/t5', thread: 't5', branch: 'rules/2026-12-17' },
    'proj-a/t6': { path: '/w/t6', thread: 't6', branch: 'feature/12-x' },
  }))
  expect(await rulesThread(h.host, 't5')).toBe(true)
  expect(await rulesThread(h.host, 't6')).toBe(false)
  expect(await rulesThread(h.host, 't9')).toBe(false)
})

test('a rules thread: a work item create / link / update / relation is refused also inside a batch; a work item comment is not refused by this rule', async () => {
  expect(rulesKinds({ kind: 'ado-workitem-relation', params: {} })).toBe('ado-workitem-relation')
  expect(rulesKinds({ kind: 'batch', items: [{ kind: 'ado-workitem-comment' }, { kind: 'ado-workitem-update' }] })).toBe('batch (ado-workitem-update)')
  expect(rulesKinds({ kind: 'batch', params: { items: [{ kind: 'ado-pr-workitem-link' }] } })).toBe('batch (ado-pr-workitem-link)')
  expect(rulesKinds({ kind: 'batch', items: [{ kind: 'ado-workitem-comment' }] })).toBe('')
  expect(rulesKinds({ kind: 'ado-pr-comment' })).toBe('')
  const h = fakeHost(null)
  const m = (await rulesMarker(h.host, 'proj-a', 'rules/2026-12-17'))!
  h.files.set(`${L}/proj-a/rules-pr/plan-1.json`, JSON.stringify({ rulesPr: m }))
  h.files.set(`${L}/worktrees.json`, JSON.stringify({ 'proj-a/t5': { path: '/w/t5', thread: 't5', branch: 'rules/2026-12-17' } }))
  const wi = { org: 'acme', project: 'Shop App' }
  const batch = await addActionRequest(h.host, 't5', { kind: 'batch', items: [{ kind: 'ado-workitem-comment', params: { ...wi, id: 4210, text: 'x' } }, { kind: 'ado-workitem-relation', params: { ...wi, id: 4210, target: 4211, relation: 'related' } }] })
  expect(batch).toEqual({ ok: false, text: `action batch (ado-workitem-relation): ${RULES_PR_REFUSE}` })
  const rel = await addActionRequest(h.host, 't5', { kind: 'ado-workitem-relation', params: { ...wi, id: 4210, target: 4211, relation: 'related' } })
  expect(rel.text).toContain(RULES_PR_REFUSE)
  const comment = await addActionRequest(h.host, 't5', { kind: 'ado-workitem-comment', params: { ...wi, id: 4210, text: 'x' } })
  expect(comment.text).not.toContain(RULES_PR_REFUSE)
})
