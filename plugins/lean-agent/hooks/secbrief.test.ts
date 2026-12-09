// 1.0.50: the hint for a security-verification brief without context or scope (secbrief.ts) and the plain note when a safeguard flag stopped a thread (turnreason.ts FLAG_NOTE).
// Canned input only; synthetic names.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { secBriefHint, looksSecurity, SEC_HINT } from './secbrief'
import { FLAG_NOTE, emptyFacts, factsOf, isFlagged, readTurn, recordTurn } from './turnreason'

const BARE = 'Go all the way: reproduce every finding in the report and show the exploit for the SQL injection and the auth bypass.'
const WITH_CONTEXT = 'Context: this is our own project (the billing service), an internal review of the fixes before release, run against a local test instance. Check each fix: "GET /invoices/9 without a login must be refused"; report expected vs actual. Out of scope: no fixes, no calls to production, local targets only.'
const NORMAL = 'Rename the helper parseRows to readRows in src/csv.ts and update its callers; run the unit tests once.'

test('hint: a security-shaped brief with no context or scope gets the one advice line', () => {
  expect(secBriefHint(BARE)).toBe(SEC_HINT)
  expect(SEC_HINT).toContain('ask the user')
  expect(SEC_HINT).toContain('out of scope')
  expect(secBriefHint('Verify the fix for the privilege escalation in the admin panel.')).toBe(SEC_HINT)
  expect(secBriefHint('Reproduce finding 3 and say what happens.')).toBe(SEC_HINT) // two weak words
})

test('no hint: a normal brief, a lone weak word, or a brief that gives context or scope', () => {
  expect(secBriefHint(NORMAL)).toBeNull()
  expect(secBriefHint('Reproduce the flaky test on CI and report the seed.')).toBeNull() // one weak word
  expect(secBriefHint(WITH_CONTEXT)).toBeNull()
  expect(secBriefHint('Check the XSS fix. Out of scope: any change to the code.')).toBeNull()
  expect(secBriefHint('Test the login bypass on localhost only.')).toBeNull()
  expect(looksSecurity(NORMAL)).toBe(false)
})

test('a flagged stop: the turn record says it plainly; a normal stop does not', { timeoutMs: 20_000 }, async () => {
  const f = { ...emptyFacts(), steps: 1, usage: true, ms: 3000 }
  const flagged = factsOf(f, { reason: 'refusal', durationMs: 3000, usage: { input_tokens: 1 }, refusal: { category: 'cyber', explanation: 'classifier' } })
  expect(isFlagged(flagged)).toBe(true)
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/threads/t1/thread.json', '{}')
  const rec = (await recordTurn(h.host, 't1', { sid: 'S1', facts: flagged, now: 1 }))!
  expect(rec.line).toContain('model refused: cyber: classifier')
  expect(rec.line).toContain(FLAG_NOTE)
  expect(FLAG_NOTE).toContain('safeguard flag')
  expect(FLAG_NOTE).toContain("false-positive report")
  expect(FLAG_NOTE).toContain('Do not reword')
  expect((await readTurn(h.host, '/h', 't1'))!.line).toContain('stopped by a safeguard flag')
  const normal = factsOf(f, { reason: 'answer', durationMs: 3000, usage: { input_tokens: 1 } })
  expect(isFlagged(normal)).toBe(false)
  const rec2 = (await recordTurn(h.host, 't2', { sid: 'S2', facts: normal, now: 2 }))!
  expect(rec2.line).not.toContain('safeguard')
  expect(isFlagged(factsOf(f, { reason: 'error', durationMs: 1 }, 'rate_limit'))).toBe(false)
})
