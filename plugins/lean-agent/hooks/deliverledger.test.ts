// 1.0.36 E: deliver keeps a ledger (path, sha256, size, time, source), says "already delivered, identical", offers Overwrite (typed word or label, a .bak next to it unless
// deliver.keepBackup is false), and the handover carries the finished steps (deliverledger.ts, deliver.ts, handover.ts).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { recordHumanPrompt } from './humanprompts'
import { resetLocks } from './threads'
import { bindDeliverAnswers, deliver, overwriteQuestion } from './deliver'
import { buildHandover } from './handover'
import { readLedger, stepLines } from './deliverledger'

const L = '/h/.lean-agent'
const FILE = `${L}/threads/t5/scratch/deck.pptx`
const T5 = { id: 't5', title: 'x', project: 'app', state: 'open', sid: 's1', created: 1, lastWake: 0, delivered: 0 }

function setup(config: unknown = null) {
  const h = fakeHost(null)
  resetLocks()
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify(T5))
  h.files.set(FILE, 'deck v1')
  h.files.set('/h/Downloads/.keep', '')
  if (config) h.files.set(`${L}/config.json`, JSON.stringify(config))
  const say = (text: string) => recordHumanPrompt(h.host, { text, wait: false, origin: { kind: 'composer' } })
  const ledger = () => readLedger(h.host, '/h', 't5')
  return { h, host: h.host, say, ledger }
}
const cps = (s: ReturnType<typeof setup>) => s.h.calls.filter(c => c.argv[0] === 'cp').map(c => c.argv)

test('a first delivery is recorded: path, sha256 (64 hex), size, time, source', async () => {
  const s = setup()
  await s.say('save the deck in Downloads')
  const r = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(r.ok, r.text).toBe(true)
  const [d] = await s.ledger()
  expect(d).toMatchObject({ path: '/h/Downloads/deck.pptx', source: FILE, size: 7 })
  expect(d!.sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(d!.at).toBe(s.h.clock.t)
  expect(JSON.parse(s.h.files.get(`${L}/threads/t5/deliveries.json`)!).items).toHaveLength(1)
})

test('(a) the same file at the target: "already delivered, identical", no question, no copy, even without the user\'s words; a restart does not matter', async () => {
  const s = setup()
  await s.say('save the deck in Downloads')
  await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  s.h.clock.t += 5 * 60_000
  s.h.calls.length = 0
  s.h.store.clear?.()
  const again = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(again.ok).toBe(true)
  expect(again.text).toContain('already delivered, identical: /h/Downloads/deck.pptx')
  expect(again.text).toContain('no question is needed')
  expect(cps(s)).toEqual([])
  // no recorded words at all (a new session of the desk): still no question
  const t = setup()
  t.h.files.set('/h/Downloads/deck.pptx', 'deck v1') // put there by someone, same bytes
  const r = await deliver(t.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(r.ok).toBe(true)
  expect(r.text).toContain('identical')
  expect(r.text).toContain('not recorded as a delivery of this thread before')
  expect(await t.ledger()).toHaveLength(1)
})

test('(b) a different file: the answer says own / edited / foreign; the typed word "overwrite" replaces it once, the old file is kept as .bak, the new hash is recorded', async () => {
  const s = setup()
  await s.say('save the deck in Downloads')
  await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  const first = (await s.ledger())[0]!
  // the thread rebuilt the deck: the target is the mod's own earlier delivery
  s.h.files.set(FILE, 'deck v2')
  const own: any = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(own.ok, own.text).toBe(false)
  expect(own.text).toContain("the mod's own earlier delivery")
  expect(own.text).toContain('not edited since')
  expect(own.data.targetState).toBe('own')
  expect(own.data.ask).toEqual(overwriteQuestion('t5', 'deck.pptx', 'Downloads', true))
  expect(cps(s).length).toBe(1) // (the first delivery only)
  // the user edited the target meanwhile
  s.h.files.set('/h/Downloads/deck.pptx', 'deck v1 edited by hand')
  const edited: any = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(edited.text).toContain('EDITED since')
  expect(edited.data.targetState).toBe('edited')
  // the user types the word: the file is replaced once
  await s.say('overwrite')
  const done = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(done.ok, done.text).toBe(true)
  expect(done.text).toContain('overwrote /h/Downloads/deck.pptx')
  expect(done.text).toContain('kept as /h/Downloads/deck.pptx.bak')
  expect(s.h.files.get('/h/Downloads/deck.pptx')).toBe('deck v2')
  expect(s.h.files.get('/h/Downloads/deck.pptx.bak')).toBe('deck v1 edited by hand')
  const now = (await s.ledger()).find(d => d.path === '/h/Downloads/deck.pptx')!
  expect(now.sha256).not.toBe(first.sha256)
  expect(s.h.files.get(`${L}/threads/t5/history.jsonl`)).toContain('"overwrote":true')
  // a next deliver of the same file is identical again: no second overwrite
  const again = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(again.text).toContain('already delivered, identical')
  // the overwrite word is the FIRST word of a message: a sentence that only mentions it is not the word (1.0.37)
  s.h.files.set(FILE, 'deck v3')
  await s.say('please do not overwrite anything of mine unless I say so, I will think about it for a while')
  const asked: any = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(asked.ok, asked.text).toBe(false)
  expect(asked.data.ask.question).toContain('Overwrite deck.pptx')
})

test('(b) the label Overwrite and a typed answer to the question both allow ONE overwrite; Save as a new copy gives -2; a bent question allows nothing', async () => {
  const s = setup()
  await s.say('save the deck in Downloads')
  await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  s.h.files.set(FILE, 'deck v2')
  const a: any = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  const asked = [{ question: a.data.ask.question, options: a.data.ask.options }]
  // a bent LABEL, another question, another answer: nothing (1.0.37: the description text is not compared: only the labels)
  await bindDeliverAnswers(s.host, [{ question: a.data.ask.question, options: [{ ...a.data.ask.options[0], label: 'Overwrite everything' }, ...a.data.ask.options.slice(1)] }], { [a.data.ask.question]: 'Overwrite' })
  await bindDeliverAnswers(s.host, asked, { [a.data.ask.question]: 'yes' })
  await bindDeliverAnswers(s.host, asked, { [a.data.ask.question]: 'Do not save' })
  expect((await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })).ok).toBe(false)
  const notes = await bindDeliverAnswers(s.host, asked, { [a.data.ask.question]: 'Overwrite' })
  expect(notes.join()).toContain('overwrite deck.pptx in Downloads')
  const r = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(r.ok, r.text).toBe(true)
  expect(r.text).toContain('overwrote')
  expect(s.h.files.get('/h/Downloads/deck.pptx')).toBe('deck v2')
  // one overwrite only: another change asks again; the free text "overwrite" (the field case) works as the label
  s.h.files.set(FILE, 'deck v3')
  const b: any = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(b.ok).toBe(false)
  await bindDeliverAnswers(s.host, [{ question: b.data.ask.question, options: b.data.ask.options }], { [b.data.ask.question]: 'overwrite' })
  expect((await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })).text).toContain('overwrote')
  expect(s.h.files.get('/h/Downloads/deck.pptx')).toBe('deck v3')
  // the user typed "overwrite" to the plain save question (nothing was there yet when it was asked): it counts, and the file is saved
  const t = setup()
  const q: any = await deliver(t.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(q.data.ask.question).toBe('Save deck.pptx (from t5) to Downloads?')
  const n = await bindDeliverAnswers(t.host, [{ question: q.data.ask.question, options: q.data.ask.options }], { [q.data.ask.question]: 'overwrite' })
  expect(n.join()).toContain('save (and overwrite)')
  expect((await deliver(t.host, { tN: 't5', file: FILE, to: 'Downloads' })).ok).toBe(true)
})

test('deliver.keepBackup false: the overwrite keeps no .bak; a backup that cannot be written changes nothing', async () => {
  const s = setup({ deliver: { keepBackup: false } })
  await s.say('save the deck in Downloads')
  await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  s.h.files.set(FILE, 'deck v2')
  const a: any = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(a.data.ask.options[0].description).toContain('no backup')
  await s.say('overwrite')
  const r = await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(r.text).toContain('no backup kept: deliver.keepBackup is false')
  expect(s.h.files.has('/h/Downloads/deck.pptx.bak')).toBe(false)
  expect(s.h.files.get('/h/Downloads/deck.pptx')).toBe('deck v2')
  // default: a backup that fails stops the overwrite before it changes anything
  const t = setup()
  await t.say('save the deck in Downloads')
  await deliver(t.host, { tN: 't5', file: FILE, to: 'Downloads' })
  t.h.files.set(FILE, 'deck v2')
  await t.say('overwrite')
  t.h.noWrite.add('/h/Downloads')
  const f = await deliver(t.host, { tN: 't5', file: FILE, to: 'Downloads' })
  expect(f.ok).toBe(false)
  expect(f.text).toContain('could not keep the backup')
  expect(t.h.files.get('/h/Downloads/deck.pptx')).toBe('deck v1')
})

test('(c) the handover carries "already delivered, do not redo: <path> sha <8> at HH:MM", the saved drafts, the last pushed commit and the PRs created; empty without any', async () => {
  const s = setup()
  s.h.files.set(`${L}/config.json`, JSON.stringify({ handover: { mode: 'core' } }))
  s.h.files.set(`${L}/threads/t5/brief.md`, '# Build the deck\n')
  s.h.git.handler = () => ({ exitCode: 1, stdout: '' })
  const bare = await buildHandover(s.host, '/h', T5 as any, 'Because.', [])
  expect(bare.prompt).not.toContain('Finished steps')
  await s.say('save the deck in Downloads')
  await deliver(s.host, { tN: 't5', file: FILE, to: 'Downloads' })
  const d = (await s.ledger())[0]!
  s.h.files.set(`${L}/threads/t5/history.jsonl`, [
    JSON.stringify({ ts: s.h.clock.t, kind: 'push', ok: true, sha: 'abc1234def5678abc1234def5678abc1234def56', remote: 'origin', branch: 'feat-x', pr: 'https://example.invalid/acme/app/pull/4321' }),
    JSON.stringify({ ts: s.h.clock.t, kind: 'push', ok: false, sha: 'ffffffffffff', remote: 'origin', branch: 'feat-x' }),
  ].join('\n') + '\n')
  for (const mode of ['core', 'full']) {
    s.h.files.set(`${L}/config.json`, JSON.stringify({ handover: { mode } }))
    const p = (await buildHandover(s.host, '/h', T5 as any, 'Because.', [])).prompt
    expect(p, mode).toContain('## Finished steps (recorded by the mod: do not redo them)')
    expect(p, mode).toMatch(new RegExp(`already delivered, do not redo: /h/Downloads/deck\\.pptx sha ${d.sha256.slice(0, 8)} at \\d\\d:\\d\\d`))
    expect(p, mode).toContain('already pushed, do not redo: commit abc1234def to origin/feat-x')
    expect(p, mode).toContain('already created, do not redo: PR https://example.invalid/acme/app/pull/4321')
    expect(p, mode).not.toContain('ffffffffff') // a failed push is not a finished step
  }
  expect((await stepLines(s.host, '/h', 't5')).length).toBe(3)
})
