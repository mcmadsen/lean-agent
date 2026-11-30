// 1.0.37 (field feedback "deliver: a saved 'overwrite without asking' rule does not stop the overwrite question"): a user-typed standing delivery rule lets deliver overwrite the
// mod's own unedited delivery without the question; the typed word counts only as the FIRST word of a message; the question's options are a list, the hint a separate last line;
// the answer is matched by LABEL (deliver.ts, deliverrule.ts, memory.ts, memorycapture.ts).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { recordHumanPrompt } from './humanprompts'
import { resetLocks } from './threads'
import { bindDeliverAnswers, deliver, deliverQuestion, overwriteQuestion } from './deliver'
import { readLedger } from './deliverledger'
import { deliverRules, fileOf, parseDeliverRule, remindsDeliver, ruleLine } from './deliverrule'
import { captureTyped } from './memorycapture'
import { addItem, listItems, readItems, resetMemory } from './memory'
import { memoryTool } from './memorytool'

const L = '/h/.lean-agent'
const T5 = { id: 't5', title: 'x', project: 'app', state: 'open', sid: 's1', created: 1, lastWake: 0, delivered: 0 }
const PLAN = `${L}/threads/t5/scratch/plan.md`
const NOTES = `${L}/threads/t5/scratch/notes.md`
const REMEMBER = '/lean-agent:remember "Overwrite plan.md in Downloads without asking me."'

function setup(config: unknown = null) {
  const h = fakeHost(null)
  resetLocks()
  resetMemory()
  for (const t of ['t5', 't9']) h.files.set(`${L}/threads/${t}/thread.json`, JSON.stringify({ ...T5, id: t }))
  h.files.set(PLAN, 'plan v1')
  h.files.set(NOTES, 'notes v1')
  h.files.set('/h/Downloads/.keep', '')
  h.files.set('/h/Desktop/.keep', '')
  if (config) h.files.set(`${L}/config.json`, JSON.stringify(config))
  const say = (text: string) => recordHumanPrompt(h.host, { text, wait: false, origin: { kind: 'composer' } })
  // what the desk's prompt.submit does with a typed prompt: record it, then capture a remember command
  const type = async (text: string) => {
    await say(text)
    return captureTyped(h.host, '/h', { text, wait: false, origin: { kind: 'composer' } }, { role: 'desk', projects: [] })
  }
  const go = (file = PLAN, extra: Record<string, unknown> = {}, tN = 't5') => deliver(h.host, { tN, file, to: 'Downloads', ...extra }) as Promise<any>
  const cps = () => h.calls.filter(c => c.argv[0] === 'cp').map(c => c.argv)
  return { h, host: h.host, say, type, go, cps }
}

test('the 4-delivery sequence of the field report: deliver, rule, deliver passes, deliver again passes (an unedited target)', async () => {
  const s = setup()
  // 1. the first delivery (the user said where)
  await s.say('save the plan in Downloads')
  const one = await s.go()
  expect(one.ok, one.text).toBe(true)
  // 2. a new version: the target is the mod's own delivery, the question comes
  s.h.files.set(PLAN, 'plan v2')
  const two = await s.go()
  expect(two.ok).toBe(false)
  expect(two.data.targetState).toBe('own')
  // 3. the user types the rule (the command)
  const lines = await s.type(REMEMBER)
  expect(lines.join('\n')).toContain('remembered')
  expect(lines.join('\n')).toContain('applies to deliver of plan.md in Downloads when the target is your last delivery, unedited')
  const [rule] = await deliverRules(s.host, '/h')
  expect(rule).toMatchObject({ scope: 'desk', file: 'plan.md', folder: 'Downloads' })
  // the message that holds the rule is NOT the typed word "overwrite" (it was, by accident, in the field: that is why the next delivery passed once and the one after asked again)
  const three = await s.go()
  expect(three.ok, three.text).toBe(true)
  expect(three.text).toContain(`your standing rule ${rule!.id}`)
  expect(three.text).toContain("it was the mod's own earlier delivery")
  expect(s.h.files.get('/h/Downloads/plan.md')).toBe('plan v2')
  expect(s.h.files.get('/h/Downloads/plan.md.bak')).toBe('plan v1')
  // 4. and again: the ledger holds the hash of what the mod delivered last, so the rule still applies
  s.h.files.set(PLAN, 'plan v3')
  const four = await s.go()
  expect(four.ok, four.text).toBe(true)
  expect(s.h.files.get('/h/Downloads/plan.md')).toBe('plan v3')
  expect(s.h.files.get('/h/Downloads/plan.md.bak')).toBe('plan v2')
  // 5. a fifth, after a restart of the desk (an empty store): the rule is in the memory file, not in a store key
  s.h.store.clear?.()
  s.h.files.set(PLAN, 'plan v4')
  const five = await s.go()
  expect(five.ok, five.text).toBe(true)
  expect((await readLedger(s.host, '/h', 't5')).find(d => d.path === '/h/Downloads/plan.md')!.sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(s.h.files.get(`${L}/threads/t5/history.jsonl`)).toContain('your standing rule')
  // the words the rule rests on are not spent: no recorded prompt was used up by it
  expect(s.cps().filter(c => c.includes('-f')).length).toBe(3)
})

test('an edited target, or one the ledger does not know, is asked about anyway, and the question says why the rule did not apply', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  await s.type(REMEMBER)
  // the user edited the target since the last delivery
  s.h.files.set(PLAN, 'plan v2')
  s.h.files.set('/h/Downloads/plan.md', 'plan v1, edited by hand')
  const edited = await s.go()
  expect(edited.ok).toBe(false)
  expect(edited.text).toContain('plan.md was edited since the last delivery')
  expect(edited.text).toContain('did not apply')
  expect(edited.data.targetState).toBe('edited')
  expect(s.h.files.get('/h/Downloads/plan.md')).toBe('plan v1, edited by hand') // nothing changed
  // a target the mod never delivered for this thread
  const t = setup()
  await t.type(REMEMBER)
  t.h.files.set('/h/Downloads/plan.md', 'somebody else\'s plan')
  const foreign = await t.go()
  expect(foreign.ok).toBe(false)
  expect(foreign.text).toContain('is not a delivery the mod recorded for t5')
  expect(foreign.text).toContain('did not apply')
  expect(foreign.data.targetState).toBe('foreign')
})

test('the rule needs the user\'s typed words, the right file, folder and scope; a desk add that loosens a safety rule stays refused and names the command', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  s.h.files.set(PLAN, 'plan v2')
  // the desk's own lean_memory add of the same words: refused (it loosens a safety rule), the refusal names the user's command
  const add = await memoryTool(s.host, '/h', { action: 'add', text: 'Overwrite plan.md in Downloads without asking me.', scope: 'desk' })
  expect(add.ok).toBe(false)
  expect(add.text).toContain('/lean-agent:remember')
  expect(add.text).toContain('typed')
  expect((await deliverRules(s.host, '/h')).length).toBe(0)
  expect((await s.go()).ok).toBe(false)
  // an item the desk wrote (source desk) is no user-typed rule even when its words say so
  await mutateItems(s, [{ id: 'm1', scope: 'desk', kind: 'rule', text: 'Overwrite plan.md in Downloads without asking me.', created: 1, source: 'desk', uses: 0, lastUsed: 0, status: 'active' }])
  expect((await deliverRules(s.host, '/h')).length).toBe(0)
  expect((await s.go()).ok).toBe(false)
  // a candidate is no rule; a retired one neither
  await mutateItems(s, [{ id: 'm1', scope: 'desk', kind: 'rule', text: 'Overwrite plan.md in Downloads without asking me.', created: 1, source: 'user-typed', uses: 0, lastUsed: 0, status: 'candidate' }])
  expect((await s.go()).ok).toBe(false)
  await mutateItems(s, [{ id: 'm1', scope: 'desk', kind: 'rule', text: 'Overwrite plan.md in Downloads without asking me.', created: 1, source: 'user-typed', uses: 0, lastUsed: 0, status: 'retired' }])
  expect((await s.go()).ok).toBe(false)
  // another file, another folder, another thread's scope: no
  const item = (text: string, scope = 'desk') => ({ id: 'm1', scope, kind: 'rule', text, created: 1, source: 'user-typed', uses: 0, lastUsed: 0, status: 'active' })
  await mutateItems(s, [item('Overwrite notes.md in Downloads without asking me.')])
  expect((await s.go()).ok).toBe(false)
  await mutateItems(s, [item('Overwrite plan.md in Desktop without asking me.')])
  expect((await s.go()).ok).toBe(false)
  await mutateItems(s, [item('Overwrite plan.md in Downloads without asking me.', 'thread:t9')])
  expect((await s.go()).ok).toBe(false)
  expect((await s.go(PLAN, {}, 't9')).ok).toBe(false) // (t9 has no delivery of its own: the file is not its either)
})

// writes the memory file by hand (the rule texts the add path would refuse for a desk)
async function mutateItems(s: ReturnType<typeof setup>, items: unknown[]) {
  s.h.files.set(`${L}/memory/items.json`, JSON.stringify({ next: 9, items }))
  resetMemory()
}

test('scopes and spellings that DO apply: global, the thread\'s own, no folder named, a ~/ path; keepBackup false keeps no .bak', async () => {
  for (const [text, scope] of [['Overwrite plan.md in Downloads without asking me.', 'global'], ['Overwrite plan.md in Downloads without asking me.', 'thread:t5'], ['replace plan.md without asking', 'desk'], ['Overwrite ~/Downloads/plan.md, no need to ask.', 'desk'], ['Always overwrite plan.md in Downloads, don\'t ask me.', 'desk']] as const) {
    const s = setup({ deliver: { keepBackup: false } })
    await s.say('save the plan in Downloads')
    await s.go()
    s.h.files.set(PLAN, 'plan v2')
    await mutateItems(s, [{ id: 'm1', scope, kind: 'rule', text, created: 1, source: 'user-typed', uses: 0, lastUsed: 0, status: 'active' }])
    const r = await s.go()
    expect([text, scope, r.ok, r.text.slice(0, 120)]).toEqual([text, scope, true, r.text.slice(0, 120)])
    expect(s.h.files.get('/h/Downloads/plan.md')).toBe('plan v2')
    expect(s.h.files.has('/h/Downloads/plan.md.bak')).toBe(false)
    expect(r.text).toContain('no backup kept: deliver.keepBackup is false')
  }
})

test('parseDeliverRule: a named file + overwrite / replace + without asking; a negation, a missing file or a missing "without asking" is no rule', () => {
  expect(parseDeliverRule('Overwrite plan.md in Downloads without asking me.')).toEqual({ file: 'plan.md', folder: 'Downloads' })
  expect(parseDeliverRule('overwrite ~/Documents/reports/plan-v2.pdf without asking')).toEqual({ file: 'plan-v2.pdf', folder: '~/Documents/reports' })
  expect(parseDeliverRule('always replace deck.pptx on the Desktop, no need to ask')).toEqual({ file: 'deck.pptx', folder: 'Desktop' })
  expect(parseDeliverRule('Overwrite plan.md in Downloads')).toBeNull() // no "without asking": it asks
  expect(parseDeliverRule('Do not overwrite plan.md without asking me')).toBeNull()
  expect(parseDeliverRule('never overwrite plan.md, ask me every time, but do not ask about notes')).toBeNull()
  expect(parseDeliverRule('Overwrite the plan without asking me')).toBeNull() // no file named
  expect(parseDeliverRule('use tabs, e.g. in Go files, and replace nothing without asking')).toBeNull()
  expect(fileOf('save it as report.final.docx please')).toEqual({ file: 'report.final.docx', folder: '' })
  expect(ruleLine({ id: 'm1', scope: 'desk', text: '', file: 'plan.md', folder: 'Downloads' })).toBe('overwrite plan.md in Downloads without asking (typed by you)')
})

test('what /lean-agent:remember says: what the rule will do, or that it has no effect on deliver; lean_memory list shows the source', async () => {
  const s = setup()
  expect(remindsDeliver('Overwrite plan.md in Downloads without asking me.')).toContain('applies to deliver of plan.md in Downloads when the target is your last delivery, unedited')
  const some = await s.type('/lean-agent:remember "Overwrite plan.md in Downloads, thanks."')
  expect(some.join('\n')).toContain('this has no effect on deliver')
  const other = await s.type('/lean-agent:remember "use tabs in Go files" always')
  expect(other.join('\n')).not.toContain('deliver')
  const rule = await s.type(REMEMBER)
  expect(rule.join('\n')).toContain('applies to deliver of plan.md')
  const list = await listItems(s.host, '/h')
  expect(list).toMatch(/Overwrite plan\.md in Downloads without asking me\..*source user-typed/)
  expect(await memoryTool(s.host, '/h', { action: 'list' })).toMatchObject({ ok: true })
})

test('a message that STARTS with "overwrite" is the typed answer; one that only mentions it is not', async () => {
  for (const [text, ok] of [['overwrite', true], ['Overwrite', true], ['OVERWRITE it', true], ['overwrite - and also write feedback about the question', true], ['Overwrite it', true], ['  overwrite plan.md', true], ['please overwrite it', false], ['I would not overwrite plan.md, it has my edits', false], ['do not overwrite', false], ['overwritten files are fine', false], ['overwrite-protect it', false]] as const) {
    const s = setup()
    await s.say('save the plan in Downloads')
    await s.go()
    s.h.files.set(PLAN, 'plan v2')
    expect((await s.go()).ok).toBe(false) // the question
    await s.say(text)
    const r = await s.go()
    expect([text, r.ok]).toEqual([text, ok])
  }
})

test('with NO question pending, a long message that merely starts with "Overwrite" is a coding instruction, not the word; a question or a condition is no answer either', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  s.h.files.set(PLAN, 'plan v2')
  s.h.files.set('/h/Downloads/plan.md', 'somebody else\'s file') // a foreign file at the target
  await s.say('Overwrite the old config with the new defaults and run the tests, then tell me what failed')
  expect((await s.go()).ok).toBe(false)
  // ... a short one, or one that names the file, still is
  await s.say('Overwrite plan.md in Downloads, and also run the tests so we know the build is fine')
  expect((await s.go()).ok).toBe(true)
  // the answer typed in the dialog: a question or a condition after the word is no yes
  s.h.files.set(PLAN, 'plan v3')
  const q = await s.go()
  for (const a of ['Overwrite? no, save a copy', 'overwrite only if it is identical', 'overwrite, but not notes.md']) {
    await bindDeliverAnswers(s.host, [{ question: q.data.ask.question, options: q.data.ask.options }], { [q.data.ask.question]: a })
    expect([a, (await s.go()).ok]).toEqual([a, false])
  }
})

test('a text with the opposite in another sentence is no rule; the verb, the clause and the file are in one sentence', () => {
  expect(parseDeliverRule("Ask me before you overwrite plan.md. Don't ask when replacing notes.txt.")).toBeNull()
  expect(parseDeliverRule('Overwrite plan.md in Downloads without asking me. Overwrite notes.md without asking too.')).toBeNull() // two files: say one each
  expect(parseDeliverRule('Overwrite plan.md in Downloads without asking me. It is my working copy.')).toEqual({ file: 'plan.md', folder: 'Downloads' })
})

test('the typed word is spent by one overwrite; the remember command is never the word', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  s.h.files.set(PLAN, 'plan v2')
  await s.go()
  await s.say('overwrite')
  expect((await s.go()).ok).toBe(true)
  s.h.files.set(PLAN, 'plan v3')
  expect((await s.go()).ok).toBe(false) // the same message does not allow a second one
  // the command that holds the words "Overwrite plan.md" is no typed answer (a rule without "without asking" has no effect either)
  await s.say('/lean-agent:remember Overwrite plan.md in Downloads')
  expect((await s.go()).ok).toBe(false)
})

test('two pending questions: the typed word applies to one call and the answer names it and the question that is still open; a file nobody asked about is not covered', async () => {
  const s = setup()
  await s.say('save the plan and the notes in Downloads')
  await s.go()
  await s.go(NOTES)
  s.h.files.set(PLAN, 'plan v2')
  s.h.files.set(NOTES, 'notes v2')
  expect((await s.go()).ok).toBe(false)
  expect((await s.go(NOTES)).ok).toBe(false)
  await s.say('overwrite')
  const r = await s.go()
  expect(r.ok, r.text).toBe(true)
  expect(r.text).toContain('overwrote /h/Downloads/plan.md')
  expect(r.text).toContain('the question for notes.md is still open')
  expect(s.h.files.get('/h/Downloads/notes.md')).toBe('notes v1')
  const n = await s.go(NOTES)
  expect(n.ok).toBe(false) // the word is spent
  // a third file, never asked about, while a question is open: the word does not cover it
  const t = setup()
  await t.say('save the plan and the notes in Downloads')
  await t.go()
  await t.go(NOTES)
  t.h.files.set(PLAN, 'plan v2')
  t.h.files.set(NOTES, 'notes v2')
  await t.go() // only plan.md is asked about
  await t.say('overwrite')
  const other = await t.go(NOTES)
  expect(other.ok).toBe(false)
  expect((await t.go()).ok).toBe(true)
})

test('the question is a list, one option per line "Label: description"; the typed-word hint is a separate last line, never part of an option', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  s.h.files.set(PLAN, 'plan v2')
  const a = await s.go()
  const lines = a.text.split('\n')
  const q = overwriteQuestion('t5', 'plan.md', 'Downloads', true)
  for (const o of q.options) expect(lines).toContain(`- ${o.label}: ${o.description}`)
  expect(lines.indexOf(`- ${q.options[0]!.label}: ${q.options[0]!.description}`)).toBeLessThan(lines.indexOf(`- ${q.options[2]!.label}: ${q.options[2]!.description}`))
  expect(lines[lines.length - 1]).toBe('You may also type "overwrite" (first word of your message).')
  expect(q.options.some(o => /type|overwrite"/i.test(o.description))).toBe(false)
  expect(lines.filter((l: string) => l.startsWith('- ')).length).toBe(3)
  expect(a.text).not.toContain(' | ')
  expect(a.data.ask).toEqual(q)
  // the save question: the same list form, no typed-word hint
  const t = setup()
  const b = await t.go()
  const sq = deliverQuestion('t5', 'plan.md', 'Downloads')
  for (const o of sq.options) expect(b.text.split('\n')).toContain(`- ${o.label}: ${o.description}`)
  expect(b.text).not.toContain('may also type')
})

test('the answer is matched by LABEL: a description with the hint sentence appended (what the desk pasted in the field) is accepted; a bent label or question is not', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  s.h.files.set(PLAN, 'plan v2')
  const a = await s.go()
  const q = a.data.ask
  const pasted = [...q.options.slice(0, 2), { ...q.options[2], description: `${q.options[2].description}. The user may also type "overwrite". Then call deliver again.` }]
  // another label, another question: nothing
  await bindDeliverAnswers(s.host, [{ question: q.question, options: pasted.map((o: any) => ({ ...o, label: o.label === 'Overwrite' ? 'Overwrite!' : o.label })) }], { [q.question]: 'Overwrite' })
  await bindDeliverAnswers(s.host, [{ question: q.question + ' ', options: pasted }], { [q.question + ' ']: 'Overwrite' })
  await bindDeliverAnswers(s.host, [{ question: q.question, options: pasted }], { [q.question]: 'yes' })
  expect((await s.go()).ok).toBe(false)
  const notes = await bindDeliverAnswers(s.host, [{ question: q.question, options: pasted }], { [q.question]: 'Overwrite' })
  expect(notes.join()).toContain('overwrite plan.md in Downloads')
  const r = await s.go()
  expect(r.ok, r.text).toBe(true)
  expect(r.text).toContain('overwrote')
  // the free text typed in the dialog: the first word decides, however long the rest is
  s.h.files.set(PLAN, 'plan v3')
  const b = await s.go()
  const typed = await bindDeliverAnswers(s.host, [{ question: b.data.ask.question, options: pasted }], { [b.data.ask.question]: 'overwrite - and also write feedback about this question and the options it showed me, they were hard to read' })
  expect(typed.join()).toContain('overwrite plan.md in Downloads')
  expect((await s.go()).ok).toBe(true)
  s.h.files.set(PLAN, 'plan v4')
  const c = await s.go()
  await bindDeliverAnswers(s.host, [{ question: c.data.ask.question, options: pasted }], { [c.data.ask.question]: 'I would not overwrite this' })
  expect((await s.go()).ok).toBe(false)
  // "Save as a new copy" and "Do not save" by label as well
  const copy = await bindDeliverAnswers(s.host, [{ question: c.data.ask.question, options: pasted }], { [c.data.ask.question]: 'Save as a new copy' })
  expect(copy.join()).toContain('new copy')
  const d = await s.go()
  expect(d.ok, d.text).toBe(true)
  expect(s.h.files.get('/h/Downloads/plan-2.md')).toBe('plan v4')
})

test('a standing rule is a memory item: retire (the Health card\'s Revoke) takes it away at once', async () => {
  const s = setup()
  await s.say('save the plan in Downloads')
  await s.go()
  await s.type(REMEMBER)
  const [rule] = await deliverRules(s.host, '/h')
  const gone = await memoryTool(s.host, '/h', { action: 'retire', id: rule!.id })
  expect(gone.ok).toBe(true)
  s.h.files.set(PLAN, 'plan v2')
  expect((await s.go()).ok).toBe(false)
  expect((await readItems(s.host, '/h')).find(i => i.id === rule!.id)!.status).toBe('retired')
})

test('a text the desk adds after the user typed the command stays source desk: it is no standing delivery rule (only the user\'s own command makes one)', async () => {
  const s = setup()
  await s.say(REMEMBER)
  const o = await addItem(s.host, '/h', { text: 'Overwrite plan.md in Downloads without asking me.', scope: 'desk', source: 'desk' }, { role: 'desk' })
  expect(o.ok, o.text).toBe(true)
  expect(o.item!.source).toBe('desk')
  expect((await deliverRules(s.host, '/h')).length).toBe(0)
  // without the user's typed command the same add stays refused
  const t = setup()
  const no = await addItem(t.host, '/h', { text: 'Overwrite plan.md in Downloads without asking me.', scope: 'desk', source: 'desk' }, { role: 'desk' })
  expect(no.ok).toBe(false)
})
