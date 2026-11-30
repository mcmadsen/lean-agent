// The desk's static baseline (deskbaseline.ts): written ONCE into the desk folder's own settings, merged with what is there, never elsewhere.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { check, fix } from './doctor'
import { deskBaselineRow, ensureDeskBaseline, fixDeskBaseline, mergeBaseline } from './deskbaseline'

const FILE = '/h/lean-agent-desk/.claude/settings.json'
const parsed = (h: any) => JSON.parse(String(h.files.get(FILE)))

test('written once: deny Edit / Write / NotebookEdit and ask for Bash, and nothing else is written', async () => {
  const h = fakeHost(null)
  expect(await ensureDeskBaseline(h.host)).toBe('written')
  expect(parsed(h).permissions.deny).toEqual(['Edit', 'Write', 'NotebookEdit'])
  expect(parsed(h).permissions.ask).toEqual(['Bash'])
  expect(parsed(h).permissions.allow).toBeUndefined() // never an allow
  expect([...h.files.keys()].filter(k => !k.startsWith('/h/lean-agent-desk/'))).toEqual(['/h/.lean-agent/desk/baseline.json']) // the desk folder, and the small record of which entries are ours; never a project
  expect(JSON.parse(String(h.files.get('/h/.lean-agent/desk/baseline.json')))).toEqual({ ask: ['Bash'] })
})

const CFG = '/h/.lean-agent/config.json'
const OURS = '/h/.lean-agent/desk/baseline.json'

test('desk.baselineAsk false: no ask is written, only the deny; the row does not ask for it', async () => {
  const h = fakeHost(null)
  h.files.set(CFG, JSON.stringify({ desk: { baselineAsk: false } }))
  expect(await ensureDeskBaseline(h.host)).toBe('written')
  expect(parsed(h).permissions).toEqual({ deny: ['Edit', 'Write', 'NotebookEdit'] })
  expect(h.files.has(OURS)).toBe(false)
  expect((await deskBaselineRow(h.host)).ok).toBe(true)
  expect(await fixDeskBaseline(h.host)).toContain('already in place')
})

test('switching it off removes the ask the baseline added, never one the user wrote; switching it on again adds it back', async () => {
  const h = fakeHost(null)
  await ensureDeskBaseline(h.host) // ours: Bash
  expect(parsed(h).permissions.ask).toEqual(['Bash'])
  h.files.set(CFG, JSON.stringify({ desk: { baselineAsk: false } }))
  expect(await ensureDeskBaseline(h.host)).toBe('written')
  expect(parsed(h).permissions.ask).toBeUndefined()
  expect(JSON.parse(String(h.files.get(OURS)))).toEqual({ ask: [] })
  h.files.delete(CFG)
  await ensureDeskBaseline(h.host)
  expect(parsed(h).permissions.ask).toEqual(['Bash'])
  // the user's own ask: present before the baseline ran, so never recorded as ours and never removed
  const u = fakeHost(null)
  u.files.set(FILE, JSON.stringify({ permissions: { ask: ['Skill', 'Bash'] } }))
  await ensureDeskBaseline(u.host)
  expect(u.files.has(OURS)).toBe(false)
  u.files.set(CFG, JSON.stringify({ desk: { baselineAsk: false } }))
  await ensureDeskBaseline(u.host)
  expect(parsed(u).permissions.ask).toEqual(['Skill', 'Bash'])
  // ours plus the user's other entries: only ours goes
  const m = fakeHost(null)
  m.files.set(FILE, JSON.stringify({ permissions: { ask: ['Skill'] } }))
  await ensureDeskBaseline(m.host)
  expect(parsed(m).permissions.ask).toEqual(['Skill', 'Bash'])
  m.files.set(CFG, JSON.stringify({ desk: { baselineAsk: false } }))
  await ensureDeskBaseline(m.host)
  expect(parsed(m).permissions.ask).toEqual(['Skill'])
  expect(await ensureDeskBaseline(m.host)).toBe('present')
})

test('idempotent: a second run changes nothing and writes nothing', async () => {
  const h = fakeHost(null)
  await ensureDeskBaseline(h.host)
  const text = h.files.get(FILE)
  const writes = h.writes.length
  expect(await ensureDeskBaseline(h.host)).toBe('present')
  expect(h.files.get(FILE)).toBe(text)
  expect(h.writes.length).toBe(writes)
  expect(await fixDeskBaseline(h.host)).toContain('already in place')
})

test('merged, never replaced: every other key and entry the file has stays', async () => {
  const h = fakeHost(null)
  h.files.set(FILE, JSON.stringify({ model: 'sonnet', env: { A: '1' }, permissions: { allow: ['Read(./x)', 'Bash'], deny: ['WebFetch', 'Edit'], ask: ['Skill'], additionalDirectories: ['/h/.lean-agent'] }, hooks: { x: [] } }))
  expect(await ensureDeskBaseline(h.host)).toBe('written')
  const s = parsed(h)
  expect(s.model).toBe('sonnet')
  expect(s.env).toEqual({ A: '1' })
  expect(s.hooks).toEqual({ x: [] })
  expect(s.permissions.allow).toEqual(['Read(./x)', 'Bash']) // an entry of the user's stays (the app's order deny > ask > allow makes Bash ask anyway)
  expect(s.permissions.additionalDirectories).toEqual(['/h/.lean-agent'])
  expect(s.permissions.deny).toEqual(['WebFetch', 'Edit', 'Write', 'NotebookEdit']) // Edit was there: not twice
  expect(s.permissions.ask).toEqual(['Skill', 'Bash'])
})

test('a Bash the user denies outright is stricter than ask: no ask is added; a file that does not parse is left alone', async () => {
  const h = fakeHost(null)
  h.files.set(FILE, JSON.stringify({ permissions: { deny: ['Bash', 'Edit', 'Write', 'NotebookEdit'] } }))
  expect(await ensureDeskBaseline(h.host)).toBe('present')
  expect((await deskBaselineRow(h.host)).ok).toBe(true)
  h.files.set(FILE, '{ not json')
  expect(await ensureDeskBaseline(h.host)).toBe('unparsable')
  expect(h.files.get(FILE)).toBe('{ not json')
  expect((await deskBaselineRow(h.host)).ok).toBe(false)
  expect(mergeBaseline([])).toBeNull()
})

test('doctor: check says "desk static baseline: missing" until fix creates it, then ok', async () => {
  const h = fakeHost(null)
  h.files.set('/p/opener/open-desk.sh', '#!/bin/sh\n')
  const rowOf = async () => (await check(h.host, '/p')).find(r => r.includes('desk static baseline'))
  expect(await rowOf()).toMatch(/^FIX\s+desk static baseline: missing/)
  const out = await fix(h.host, '/p')
  expect(out.lines.some(l => l.includes('desk static baseline written'))).toBe(true)
  expect(await rowOf()).toMatch(/^ok\s+desk static baseline: ok/)
  expect(parsed(h).permissions.ask).toEqual(['Bash'])
  expect(parsed(h).permissions.deny).toEqual(expect.arrayContaining(['Edit', 'Write', 'NotebookEdit', 'Agent'])) // the tool trim of fix is merged in the same file
  expect(parsed(h).permissions.deny).not.toContain('ExitPlanMode')
  const again = await fix(h.host, '/p')
  expect(again.lines.some(l => l.includes('desk static baseline already in place'))).toBe(true)
})

test('an older desk file that denied the plan tools gets them back (the app requires them)', async () => {
  const h = fakeHost(null)
  h.files.set('/p/opener/open-desk.sh', '#!/bin/sh\n')
  h.files.set(FILE, JSON.stringify({ permissions: { deny: ['EnterPlanMode', 'ExitPlanMode', 'Agent'] } }))
  await fix(h.host, '/p')
  expect(parsed(h).permissions.deny).not.toContain('ExitPlanMode')
  expect(parsed(h).permissions.deny).not.toContain('EnterPlanMode')
  expect(parsed(h).permissions.deny).toContain('Agent')
})
