// 1.0.64 (field 1.0.62: reopened threads saved "Answer status requests ..." as a rule, m263): text lean-agent writes into a prompt is never captured.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { readItems, resetMemory } from './memory'
import type { Ctx, Item } from './memory'
import { captureTyped } from './memorycapture'
import { harnessItems } from './memorydoctor'
import { MOD_SENTENCES, harnessProblem, modPrompt } from './harnesstext'
import { STATUS_RULE, resumeLead } from './handover'
import { BOOT_PROMPT } from './bootresume'
import { LIMIT_PROMPT } from './limits'
import { MOD_SEND_PREFIX } from './modsend'
import { wakeMark } from './delivery'

const L = '/h/.lean-agent'
const T1: Ctx = { role: 'thread', id: 't1', project: 'proj-a' }
const DESK: Ctx = { role: 'desk', projects: ['proj-a'] }
const typed = (text: string, kind = 'composer') => ({ text, origin: { kind } })
const fresh = () => {
  resetMemory()
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'proj-a', state: 'open' }))
  return h
}

test('the literal copies stay equal to the texts the mod really writes', () => {
  for (const s of [STATUS_RULE, resumeLead('x'), BOOT_PROMPT, LIMIT_PROMPT, `${MOD_SEND_PREFIX}:\nhi`, wakeMark(3)]) expect([s, modPrompt(s)]).toEqual([s, true])
  for (const m of MOD_SENTENCES) expect([STATUS_RULE, resumeLead('x'), BOOT_PROMPT, LIMIT_PROMPT].some(s => s.includes(m))).toBe(true)
})

test('the report line, a wake, a restart lead and a desk message are never captured, in a thread or the desk, typed origin or not', async () => {
  const h = fresh()
  const line = 'Answer status requests with a short lean_report as a side effect, never as the whole turn.'
  const prompts = [
    line,
    `Resume the work now (task: fix the login page). ${line}\n\nFrom now on always run the specs.\n\n${wakeMark(4)}`,
    `${MOD_SEND_PREFIX}:\nalways use the staging database\n${wakeMark(5)}`,
    `${BOOT_PROMPT} Never push without a review.`,
    `${LIMIT_PROMPT} Always commit small.`,
  ]
  for (const p of prompts) for (const ctx of [T1, DESK]) for (const kind of ['composer', 'sdk']) expect([p.slice(0, 30), await captureTyped(h.host, '/h', typed(p, kind), ctx, true)]).toEqual([p.slice(0, 30), []])
  expect(await readItems(h.host, '/h')).toEqual([])
})

test('a thread\'s own start brief (a review or Fix brief too) is not captured; the user\'s words typed into the thread are', async () => {
  const h = fresh()
  h.files.set(`${L}/threads/t1/brief.md`, 'Review PR 12 of proj-a. Never approve it yourself; always report the findings.\n')
  expect(await captureTyped(h.host, '/h', typed('Worktree: /w/t1-a (branch t1-a)\n\nReview PR 12 of proj-a. Never approve it yourself; always report the findings.'), T1, true)).toEqual([])
  expect(await captureTyped(h.host, '/h', typed('From now on answer in short sentences.'), T1, true)).toEqual([expect.stringContaining('remembered')])
})

test('a rule saved from mod text by an older version is listed by the doctor for retirement', () => {
  const item = (id: string, text: string) => ({ id, text, scope: 'thread:t1', status: 'active' }) as unknown as Item
  expect(harnessItems([item('m263', 'Answer status requests with a short lean_report as a side effect, never as the whole turn.'), item('m2', 'always run the specs')]).map(b => b.id)).toEqual(['m263'])
  expect(harnessProblem('always run the specs')).toBe(null)
})
