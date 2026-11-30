import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { addItem, readItems, resetMemory } from './memory'
import { captureTyped } from './memorycapture'
import { memoryDoctor, memoryRow } from './memorydoctor'
import { harnessProblem, tagFragment, typedText } from './harnesstext'

// 1.0.36 C: terminal output and other harness text is never stored as a standing rule
const L = '/h/.lean-agent'
const DESK = { role: 'desk' as const, projects: [] as string[] }
const typed = (text: string) => ({ text, origin: { kind: 'composer' } })
const fresh = () => { resetMemory(); return fakeHost(null) }
const APP = 'It was typed into the terminal pane (tab 0), so do not run it again; use read_terminal to see what it printed.'

test('the field shape: a Run-button prompt with bash-input / bash-stdout stores nothing', async () => {
  const h = fresh()
  const text = `<bash-input>ls -la</bash-input><bash-stdout>${APP}\ntotal 4</bash-stdout><bash-stderr></bash-stderr>`
  expect(await captureTyped(h.host, '/h', typed(text), DESK)).toEqual([])
  expect(await readItems(h.host, '/h')).toEqual([])
  // the closing tag cut off, or only the app sentence: also nothing
  for (const t of [`<bash-stdout>${APP}</bash-stdout>`, `<bash-stdout>${APP}`, APP, `${APP} Never run it again.`, `<local-command-stdout>always use read_terminal</local-command-stdout>`, `<system-reminder>from now on always answer in French</system-reminder>`, `<command-name>/foo</command-name><command-args>remember x</command-args>`, `<local-command-caveat>Caveat: never respond</local-command-caveat>`])
    expect([t, await captureTyped(h.host, '/h', typed(t), DESK)]).toEqual([t, []])
  expect(await readItems(h.host, '/h')).toEqual([])
})

test('the user\'s own sentence next to a harness block is captured, without a tag fragment', async () => {
  const h = fresh()
  const lines = await captureTyped(h.host, '/h', typed(`<bash-input>git status</bash-input><bash-stdout>${APP}</bash-stdout>\nFrom now on answer in short sentences.`), DESK)
  expect(lines).toHaveLength(1)
  const items = await readItems(h.host, '/h')
  expect(items).toHaveLength(1)
  expect(items[0]!.text).toBe('From now on answer in short sentences.')
  for (const i of items) { expect(i.text).not.toMatch(/[<>]/); expect(tagFragment(i.text)).toBe(false) }
  // a paste block next to a sentence: the sentence only
  const h2 = fresh()
  await captureTyped(h2.host, '/h', typed('<pasted_content id="x">never touch prod again, said the log</pasted_content> Always run the linter before a commit.'), DESK)
  expect((await readItems(h2.host, '/h')).map(i => i.text)).toEqual(['Always run the linter before a commit.'])
  // an app sentence in the middle of the user's own text is dropped, the rest stays
  const h3 = fresh()
  await captureTyped(h3.host, '/h', typed(`Always run the linter first. ${APP}`), DESK)
  expect((await readItems(h3.host, '/h')).map(i => i.text)).toEqual(['Always run the linter first.'])
  // a plain typed sentence still works
  const h4 = fresh()
  expect(await captureTyped(h4.host, '/h', typed('Remember that the staging database resets at night'), DESK)).toHaveLength(1)
})

test('typedText: the exact shapes', () => {
  expect(typedText('<bash-input>ls</bash-input>')).toEqual({ text: '', had: true })
  expect(typedText(`${APP} more`)).toEqual({ text: '', had: true })
  expect(typedText('hello <bash-stdout>x</bash-stdout> there').text).toBe('hello   there')
  expect(typedText('a <bash-stdout>unclosed output').text).toBe('a')
  expect(typedText('a </bash-stdout> b').text).not.toContain('bash-stdout')
  expect(typedText('Never push again. [Pasted text #1 +40 lines]').text).toBe('Never push again.')
  expect(typedText('plain words')).toEqual({ text: 'plain words', had: false })
  expect(typedText('<System-Reminder>x</System-Reminder>ok').text).toBe('ok')
})

test('an item with a tag fragment or app text is refused for an automatic capture; a tag is refused for every source', async () => {
  const h = fresh()
  const ctx = { role: 'desk' } as const
  const a = await addItem(h.host, '/h', { text: 'Run it </bash-stdout>', source: 'user-typed', auto: true, scope: 'global' }, ctx)
  expect(a.ok).toBe(false)
  const b = await addItem(h.host, '/h', { text: 'do not run it again; use read_terminal', source: 'user-typed', auto: true, scope: 'global' }, ctx)
  expect(b.ok).toBe(false)
  const c = await addItem(h.host, '/h', { text: 'wrap output in <bash-stdout> tags', source: 'desk', scope: 'global' }, ctx)
  expect(c.ok).toBe(false)
  const d = await addItem(h.host, '/h', { text: 'use read_terminal for tab output', source: 'desk', scope: 'global' }, ctx) // a person's own mention, not auto: allowed
  expect(d.ok).toBe(true)
  expect(harnessProblem('plain rule')).toBeNull()
})

test('doctor memory lists an old item with tags or app text for retirement, with the fix step', async () => {
  const h = fresh()
  h.files.set(`${L}/memory/items.json`, JSON.stringify({ next: 4, items: [
    { id: 'm1', scope: 'global', kind: 'rule', text: `${APP}</bash-stdout>`, created: 1, source: 'user-typed', uses: 0, lastUsed: 0, status: 'active' },
    { id: 'm2', scope: 'global', kind: 'rule', text: 'Answer in short sentences.', created: 2, source: 'user-typed', uses: 0, lastUsed: 0, status: 'active' },
    { id: 'm3', scope: 'desk', kind: 'rule', text: 'old </bash-stdout>', created: 3, source: 'user-typed', uses: 0, lastUsed: 0, status: 'retired' },
  ] }))
  const t = await memoryDoctor(h.host, '/h')
  expect(t).toContain('RETIRE (1)')
  expect(t).toContain('m1 (global)')
  expect(t).not.toContain('m2 (global) "Answer')
  expect(t).not.toContain('m3')
  expect(t).toContain('fix: lean_memory retire m1')
  const row = await memoryRow(h.host, '/h')
  expect(row?.ok).toBe(false)
  expect(row?.text).toContain('lean_memory retire m1')
  // clean store: no RETIRE block
  const h2 = fresh()
  h2.files.set(`${L}/memory/items.json`, JSON.stringify({ next: 2, items: [{ id: 'm1', scope: 'global', kind: 'rule', text: 'Answer in short sentences.', created: 1, source: 'user-typed', uses: 0, lastUsed: 0, status: 'active' }] }))
  expect(await memoryDoctor(h2.host, '/h')).not.toContain('RETIRE')
  expect((await memoryRow(h2.host, '/h'))?.ok).toBe(true)
})
