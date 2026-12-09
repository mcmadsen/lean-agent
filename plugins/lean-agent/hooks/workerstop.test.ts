// A worker that ends on its turn limit gets a note for the thread (changed files, unknown build state, last command, advice) made by script (workerstop.ts).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { changedFiles, limitNote, limitStop, limitStopNote, noteLimitStop, oversizeBrief, takeLimitNote } from './workerstop'

const W = 'lean-agent:worker-haiku'
const trail = { cmd: 'npm test -- --run', dir: '/h/wt/app/src' }

test('a limit stop of a worker: the changed files, unknown build state, the last command and the advice', async () => {
  const h = fakeHost(null)
  h.files.set('/h/wt/app/src/a.ts', '')
  h.git.handler = a => (a.includes('status') ? { exitCode: 0, stdout: ' M src/a.ts\n?? src/b.ts\nR  old.ts -> new.ts\n' } : { exitCode: 1, stdout: '' })
  const note = await limitStopNote(h.host, { stop_reason: 'error_max_turns' }, { type: W, hit: false, trail })
  expect(note).toContain('worker-haiku stopped on its turn limit')
  expect(note).toContain('3 changed files: src/a.ts, src/b.ts, new.ts')
  expect(note).toContain('build and test state unknown')
  expect(note).toContain('last command: `npm test -- --run`')
  expect(note).toContain('narrower brief')
  expect(h.calls.some(c => /reset|checkout|clean/.test(c.argv.join(' ')))).toBe(false) // never changes the tree
  // the step budget of the guard counts as a limit stop too
  expect(await limitStopNote(h.host, {}, { type: W, hit: true, trail })).toContain('3 changed files')
})

test('a normal stop (and a reader) gets no note', async () => {
  const h = fakeHost(null)
  h.files.set('/h/wt/app/src/a.ts', '')
  h.git.handler = () => ({ exitCode: 0, stdout: ' M src/a.ts\n' })
  expect(await limitStopNote(h.host, { last_assistant_message: 'done: edited src/a.ts' }, { type: W, hit: false, trail })).toBeNull()
  expect(await limitStopNote(h.host, { stop_reason: 'error_max_turns' }, { type: 'lean-agent:reader-haiku', hit: true, trail })).toBeNull()
  expect(limitStop({ last_assistant_message: 'x'.repeat(2000) + ' max turns' }, false)).toBe(false) // a long report that mentions it is a report
})

test('a clean tree says so; a failing git status degrades to a plain note', async () => {
  const h = fakeHost(null)
  h.files.set('/h/wt/app/src/a.ts', '')
  h.git.handler = () => ({ exitCode: 0, stdout: '' })
  const clean = await limitStopNote(h.host, { stop_reason: 'max_turns' }, { type: W, hit: false, trail })
  expect(clean).toContain('tree is clean')
  expect(clean).not.toContain('build and test state unknown')
  h.git.handler = () => ({ exitCode: 128, stdout: '', stderr: 'not a git repository' })
  const bad = await limitStopNote(h.host, { stop_reason: 'max_turns' }, { type: W, hit: false, trail })
  expect(bad).toContain('changed files are unknown')
  expect(bad).toContain('build and test state unknown')
  const none = await limitStopNote(h.host, { stop_reason: 'max_turns' }, { type: W, hit: false, trail: {} }) // no folder known
  expect(none).toContain('changed files are unknown')
  expect(none).toContain('last command: none seen')
})

test('the note is handed over once; the porcelain parser and the file cap', () => {
  noteLimitStop('ag1', 'the note')
  expect(takeLimitNote('ag1')).toBe('the note')
  expect(takeLimitNote('ag1')).toBeNull()
  expect(changedFiles('')).toEqual([])
  expect(changedFiles(' M a.ts\n')).toEqual(['a.ts'])
  expect(changedFiles('?? "a b.ts"\n')).toEqual(['a b.ts'])
  const many = limitNote(W, Array.from({ length: 14 }, (_, i) => `f${i}.ts`), 'x')
  expect(many).toContain('14 changed files')
  expect(many).toContain('(+2 more)')
  expect(many).not.toContain('f12.ts')
  expect(limitStop({ stop_reason: 'end_turn', last_assistant_message: 'fixed the max turns bug' }, false)).toBe(false) // a reason is given: the words do not count
})

test('an oversize edit brief gets a warning line; a small one and a lookup do not', () => {
  expect(oversizeBrief('job: edit\nfix a.ts', 'edit')).toBe('')
  expect(oversizeBrief('job: edit\nchange a.ts b.ts c.ts d.ts e.ts', 'edit')).toContain('names 5 files')
  expect(oversizeBrief('job: edit\n1. rename x\n2. fix tests\n3. update docs', 'edit')).toContain('lists 3 steps')
  expect(oversizeBrief('fix a.ts b.ts c.ts d.ts e.ts', null)).toContain('names 5 files') // no job line: checked
  expect(oversizeBrief('job: lookup\na.ts b.ts c.ts d.ts e.ts f.ts', 'lookup')).toBe('')
})
