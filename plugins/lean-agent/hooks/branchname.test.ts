import { expect, test } from 'claude-code/testing'
import { branchNote, checkBranch, policyOf, suggestBranch, DEFAULT_POLICY } from './branchname'

const P = { ...DEFAULT_POLICY, check: 'warn' as const }

test('a name of the form <type>/<id>-<slug> is ok; thread-id, no type, no id, other type fail with reasons', () => {
  expect(checkBranch('bugfix/20345-upgrade-lib', P).ok).toBe(true)
  expect(checkBranch('feature/AB-77-add-page', P).ok).toBe(true)
  const t = checkBranch('t99-upgrade-lib-x', P)
  expect(t.ok).toBe(false)
  expect(t.reasons.join(' ')).toContain('thread id')
  expect(t.reasons.join(' ')).toContain('no type prefix')
  expect(checkBranch('feature/add-page', P).reasons).toEqual(['no work item id after the type'])
  expect(checkBranch('chore/20345-x', P).reasons[0]).toContain('"chore" is not one of')
})

test('a suggestion appears only when a work item id is known; it drops the thread id and picks the type', () => {
  expect(checkBranch('t99-upgrade-lib-x', P).suggest).toBeUndefined()
  expect(checkBranch('t99-upgrade-lib-x', P, { workItem: 20345 }).suggest).toBe('bugfix/20345-upgrade-lib-x')
  expect(suggestBranch('fix/flaky-test', P, 5)).toBe('bugfix/5-flaky-test')
  expect(suggestBranch('add-login', P, 5)).toBe('feature/5-add-login')
  expect(suggestBranch('feature/add-login', P, 5)).toBe('feature/5-add-login')
})

test('policy: off checks nothing; requireId false accepts no id; custom types; config nested or flat', () => {
  expect(checkBranch('t1-x', policyOf({ branches: { check: 'off' } })).ok).toBe(true)
  const lax = policyOf({ 'branches.requireId': false })
  expect(checkBranch('feature/add-page', lax).ok).toBe(true)
  expect(checkBranch('feature/8-add-page', lax).ok).toBe(true)
  const c = policyOf({ branches: { types: ['feat', 'fix'], check: 'ask' } })
  expect(c.check).toBe('ask')
  expect(checkBranch('fix/12-a', c).ok).toBe(true)
  expect(checkBranch('feature/12-a', c).ok).toBe(false)
  expect(policyOf(null)).toEqual(DEFAULT_POLICY)
  expect(DEFAULT_POLICY.check).toBe('off')
})

test('note: rename advice, no-work-item advice, and an open PR is warn only', () => {
  expect(branchNote('bugfix/1-a', P, {})).toBeNull()
  expect(branchNote('t3-a', P, { workItem: 9 })).toContain('git branch -m t3-a bugfix/9-a'.replace('bugfix', 'feature'))
  expect(branchNote('t3-a', P, {})).toContain('ado-workitem-create')
  const pr = branchNote('t3-a', P, { workItem: 9, hasPr: true })!
  expect(pr).toContain('cannot be renamed')
  expect(pr).not.toContain('git branch -m')
})

test('nit 4: type prefix and slug are case-sensitive by default; the config may spell a type with capitals', () => {
  expect(checkBranch('Feature/20345-add-page', P).ok).toBe(false)
  expect(checkBranch('Feature/20345-add-page', P).reasons[0]).toContain('must be written "feature"')
  expect(checkBranch('feature/20345-Add-Page', P).ok).toBe(false)
  expect(checkBranch('BUGFIX/20345-x', P).ok).toBe(false)
  expect(checkBranch('feature/AB-77-add-page', P).ok).toBe(true) // the id keeps its own letters
  expect(checkBranch('Feature/20345-add-page', P, { workItem: 20345 }).suggest).toBe('feature/20345-add-page')
  expect(DEFAULT_POLICY.types.every(t => t === t.toLowerCase())).toBe(true)
  const caps = policyOf({ branches: { types: ['Feature'], check: 'warn' } })
  expect(checkBranch('Feature/9-a', caps).ok).toBe(true)
  expect(checkBranch('feature/9-a', caps).ok).toBe(false)
})
