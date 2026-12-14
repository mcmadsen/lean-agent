// 1.0.52: the short approval question. A PR update is asked with a compact header (what changes against the PR the desk read), only the changed sections of the description and the path of
// the full exact text; the SIGNED text, and the text that is sent, are always the whole of it, whatever the display shows. Synthetic names only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { relaxOwnTaskForSpecs } from './owntask'
relaxOwnTaskForSpecs()
import { addActionRequest, answerAction, approveAction, bindAnswers, listActions, questionOf, resetActions } from './deskactions'
import { resetLocks } from './threads'

const L = '/h/.lean-agent'
const BASE = { org: 'acme', project: 'Shop App', repo: 'shop-api', pr: 42 }
const SECTIONS = (e2e: string) => ['Intro', '', '## Change', 'adds the cache', '', '## E2E', e2e, '', '## Review', 'fine', '', '## Follow-ups', 'none', '', 'Related work items: AB#100'].join('\n')
const OLD = SECTIONS('ran the suite')

function setup(cfg: Record<string, unknown> = {}, pr: Record<string, unknown> | null = { title: 'Add cache', description: OLD, isDraft: false, targetRefName: 'refs/heads/develop', status: 'active' }) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0, ...cfg } }))
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 9e12, delivered: 0 }))
  h.exec.handler = argv => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: 'SECRET-TOKEN-0123456789\n' }
    if (argv[0] === 'curl') {
      if (argv[argv.indexOf('-X') + 1] === 'GET') return pr ? { exitCode: 0, stdout: JSON.stringify({ pullRequestId: 42, ...pr }) } : { exitCode: 22, stdout: '', stderr: 'HTTP 404' }
      return { exitCode: 0, stdout: JSON.stringify({ id: 77, url: 'https://dev.azure.com/acme/_apis/x/77' }) }
    }
    return { exitCode: 127, stdout: '', stderr: 'unknown' }
  }
  const sentBodies = () => h.calls.filter(c => c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] !== 'GET').map(c => {
    const line = (c.stdin ?? '').split('\n').find(l => l.startsWith('data-binary = '))
    return line ? (JSON.parse(JSON.parse(line.slice('data-binary = '.length))) as Record<string, unknown>) : null
  })
  return { h, host: h.host, sentBodies }
}
type S = ReturnType<typeof setup>
const ask = async (s: S, kind: string, params: Record<string, unknown>) => {
  const r = await addActionRequest(s.host, 't5', { kind, params, why: 'x' })
  expect(r.ok, r.text).toBe(true)
  return r.request!
}
const NEXT = SECTIONS('ran the suite\nran it twice') + ', AB#200'

test('a PR update is asked with a header, only the changed sections, and the path of the full text; the other sections are only counted', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pr-update', { ...BASE, title: 'Add cache layer', description: NEXT, draft: true })
  const q = questionOf(v).question
  expect(q).toContain('t5 wants to update PR 42')
  expect(q).toContain('title: "Add cache" -> "Add cache layer"')
  expect(q).toContain('## E2E +1 -0')
  expect(q).toContain('## Follow-ups +1 -1')
  expect(q).toContain('work items added: AB#200')
  expect(q).toContain('draft: false -> true')
  expect(q).toContain('3 sections unchanged')
  expect(q).toContain('[changed] ## E2E\nran the suite\nran it twice')
  expect(q).not.toContain('## Change\nadds the cache') // an unchanged section is not printed
  expect(q).toContain(`${L}/approvals/${v.id}.txt`)
  expect(q.length).toBeLessThan(1500)
  // the file holds the whole exact text
  const file = s.h.files.get(`${L}/approvals/${v.id}.txt`)!
  expect(file).toContain(NEXT)
  expect(file).toContain('draft: true')
  expect(v.text).toContain(NEXT) // the view's text (the signed one) is whole
})

test('the signed text equals the sent text, whatever the display shows (partial, full, or the PR unreadable)', { timeoutMs: 30_000 }, async () => {
  for (const [cfg, pr] of [[{}, undefined], [{ approvalFullText: true }, undefined], [{}, null]] as const) {
    const s = pr === null ? setup(cfg, null) : setup(cfg)
    const v = await ask(s, 'ado-pr-update', { ...BASE, description: NEXT })
    const shown = questionOf(v).question
    const reqs = (await s.host.store.get('action.requests')) as { id: string; hash: string }[]
    expect(reqs.find(r => r.id === v.id)!.hash).toBe(v.hash) // the hash is that of the whole text, not of what is shown
    expect((await answerAction(s.host, v.id, 'approve', 'pane')).ok).toBe(true)
    expect((await approveAction(s.host, v.id)).ok).toBe(true)
    const sent = s.sentBodies()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.description).toBe(NEXT) // exactly what the thread asked for, byte for byte
    expect(v.text).toBe(`description: ${NEXT}`)
    if (cfg.approvalFullText || pr === null) expect(shown).toContain(NEXT) // the whole text is displayed
    else expect(shown).not.toContain('## Change\nadds the cache')
  }
})

test('actions.approvalFullText shows the whole text of an update; an unreadable PR does too, and says so', { timeoutMs: 20_000 }, async () => {
  const full = questionOf(await ask(setup({ approvalFullText: true }), 'ado-pr-update', { ...BASE, description: NEXT })).question
  expect(full).toContain('## Change\nadds the cache')
  expect(full).toContain('The exact text that will be sent')
  const blind = questionOf(await ask(setup({}, null), 'ado-pr-update', { ...BASE, description: NEXT })).question
  expect(blind).toContain('could not be read')
  expect(blind).toContain('## Change\nadds the cache')
})

test('the size line and the text check warning are kept; an unchanged description is said so', { timeoutMs: 20_000 }, async () => {
  const big = `${OLD}\n\n## More\n${'x'.repeat(3700)}`
  const q = questionOf(await ask(setup(), 'ado-pr-update', { ...BASE, description: big })).question
  expect(q).toMatch(/size: description \d+ of 4000 characters \(9\d%\), over 90%: warned/)
  expect(q).toContain('Azure DevOps text check:')
  expect(q).toContain('[added] ## More')
  const same = questionOf(await ask(setup(), 'ado-pr-update', { ...BASE, description: OLD, draft: true })).question
  expect(same).toContain('description unchanged')
  expect(same).not.toContain('## Change')
})

test('a target change keeps its "from -> to" and the PR as read; the file of a long comment is named; short comments are unchanged', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const q = questionOf(await ask(s, 'ado-pr-update', { ...BASE, target: 'develop2' })).question
  expect(q).toContain('target: develop -> develop2')
  const long = await ask(s, 'ado-pr-comment', { ...BASE, body: 'word '.repeat(400) })
  const lq = questionOf(long).question
  expect(lq).toContain('size: 2000 characters')
  expect(lq).toContain(`${L}/approvals/${long.id}.txt`)
  expect(lq).toContain('word '.repeat(400).trim()) // a new text has nothing to diff against: shown whole
  const short = await ask(s, 'ado-pr-comment', { ...BASE, body: 'the cache key ignores the tenant id' })
  expect(questionOf(short).question).not.toContain('Full exact text')
})

test('the options are short and keep their labels; nothing is sent by asking; files of requests no longer kept are removed', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pr-update', { ...BASE, description: NEXT })
  expect(questionOf(v).options.map(o => o.label)).toEqual(['Approve', 'Deny', 'Edit first'])
  for (const o of questionOf(v).options) expect(o.description.length).toBeLessThan(60)
  expect(s.sentBodies()).toHaveLength(0)
  expect((await listActions(s.host)).map(x => x.id)).toContain(v.id)
  s.h.files.set(`${L}/approvals/a1-1.txt`, 'old')
  await ask(s, 'ado-pr-update', { ...BASE, title: 'Another title' })
  expect(s.h.files.has(`${L}/approvals/a1-1.txt`)).toBe(false)
  expect(s.h.files.has(`${L}/approvals/${v.id}.txt`)).toBe(true)
})

test('the partial question is deterministic: it goes through bindAnswers as asked; a missing or altered file shows the whole text instead; the flat config key works', { timeoutMs: 30_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pr-update', { ...BASE, description: NEXT })
  const q = questionOf(v)
  const notes = await bindAnswers(s.host, [{ question: q.question, options: q.options }], { [q.question]: 'Approve' }, async () => undefined)
  expect(notes.join(' ')).not.toContain('NOT recorded')
  expect((await approveAction(s.host, v.id)).ok).toBe(true)
  expect(s.sentBodies()[0]!.description).toBe(NEXT)
  // the file is gone or was altered: no path is named and the whole text is shown (nothing is hidden behind a file that is not there)
  for (const damage of ['remove', 'alter']) {
    const t = setup()
    const w = await ask(t, 'ado-pr-update', { ...BASE, description: NEXT })
    if (damage === 'remove') t.h.files.delete(`${L}/approvals/${w.id}.txt`)
    else t.h.files.set(`${L}/approvals/${w.id}.txt`, 'something else')
    const lq = questionOf((await listActions(t.host)).find(x => x.id === w.id)!).question
    expect(lq).not.toContain('Full exact text')
    expect(lq).toContain('## Change\nadds the cache')
  }
  // a sections-reordered description is not called unchanged
  const swapped = OLD.replace('## Change\nadds the cache\n\n## E2E\nran the suite', '## E2E\nran the suite\n\n## Change\nadds the cache')
  const rq = questionOf(await ask(setup(), 'ado-pr-update', { ...BASE, description: swapped })).question
  expect(rq).toContain('order or spacing changed')
  expect(rq).toContain('## Change\nadds the cache')
  // the flat spelling of the key
  const flat = setup()
  flat.h.files.set(`${L}/config.json`, JSON.stringify({ 'actions.approvalFullText': true, actions: { holdSeconds: 0 } }))
  expect(questionOf(await ask(flat, 'ado-pr-update', { ...BASE, description: NEXT })).question).toContain('## Change\nadds the cache')
})
