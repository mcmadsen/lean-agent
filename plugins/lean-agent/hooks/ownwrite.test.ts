import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide, parseGrants, recordGrant } from './guard'
import { orchConfig, orchDecide, orchReset } from './orchestrate'
const orchCall = (ctx: any, e: any) => orchDecide(orchConfig({}), ctx, e)
import { DRAFT_BYTES, draftRefusal, learnsRules, rulePathsIn, rulesTarget } from './ownwrite'

// 1.0.36 A (feedback drafts) and B (project rules files): the two places under ~/.lean-agent a thread's worker may write
const thread = { kind: 'thread', id: 't1' } as const
const L = '/h/.lean-agent'
const setup = () => {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  return h
}
let n = 0
const as = (h: any, type: string, e: any) => decide(h.host, { role: thread, cwd: '/r/app', agentType: type, agentId: `a${++n}` }, e)
const W = ['lean-agent:worker-haiku', 'lean-agent:worker-sonnet']

test('A: a thread\'s worker CREATES a new feedback draft with Write; nothing else in that folder', async () => {
  const h = setup()
  for (const t of W) {
    expect(await as(h, t, { tool: 'Write', file_path: `${L}/feedback-drafts/2026-11-30-az-login.md`, content: '# x\n' }), t).toBeNull()
    expect(await as(h, t, { tool: 'Write', file_path: `${L}/feedback-drafts/notes.txt`, content: 'x' }), t).toBeNull()
  }
  // overwrite of an existing draft: refused, with the reason
  h.files.set(`${L}/feedback-drafts/old.md`, '# old')
  const over = await as(h, W[0]!, { tool: 'Write', file_path: `${L}/feedback-drafts/old.md`, content: '# new' })
  expect(over).toContain('never overwritten')
  // Edit of an existing draft, a delete by shell, a non-md file, a subfolder, a hidden or odd name, a path with ..: refused
  expect(await as(h, W[0]!, { tool: 'Edit', file_path: `${L}/feedback-drafts/old.md` })).toContain('Write only')
  for (const p of ['x.json', 'x.sh', '.hidden.md', 'sub/x.md', 'a b.md', 'x.md.bak', '../config.json', 'x/../../config.json'])
    expect([p, typeof (await as(h, W[1]!, { tool: 'Write', file_path: `${L}/feedback-drafts/${p}`, content: 'x' }))]).toEqual([p, 'string'])
  expect(await as(h, W[0]!, { tool: 'Bash', command: `rm ${L}/feedback-drafts/old.md` })).toContain('never changes lean-agent')
  expect(await as(h, W[0]!, { tool: 'Bash', command: `echo x > ${L}/feedback-drafts/new.md` })).toContain('never changes lean-agent')
  // the size cap: 256 KB
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `${L}/feedback-drafts/big.md`, content: 'x'.repeat(DRAFT_BYTES) })).toBeNull()
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `${L}/feedback-drafts/big2.md`, content: 'x'.repeat(DRAFT_BYTES + 1) })).toContain('at most')
  // everything else under the lean home stays lean-agent's own state
  for (const p of ['config.json', 'projects.json', 'grants.json', 'memory/x.md', 'feedback-export/x.md', 'feedback-drafts.md', 'threads/t2/scratch/x.md', 'desk/x.md'])
    expect([p, await as(h, W[0]!, { tool: 'Write', file_path: `${L}/${p}`, content: 'x' })]).toEqual([p, expect.stringContaining('own state')])
})

test('A: the thread itself may create a draft in that folder (orchestrate: the lean home but the settings, grants, approvals and review records)', () => {
  orchReset()
  const th = { kind: 'thread', home: '/h', threadDir: `${L}/threads/t1`, cwd: '/r/app' } as any
  expect(orchCall(th, { tool: 'Write', file_path: `${L}/feedback-drafts/2026-11-30-x.md` })).toBeNull()
  expect(orchCall(th, { tool: 'Write', file_path: `${L}/config.json` })).not.toBeNull()
})

test('A: draftRefusal / the plain checks', () => {
  expect(draftRefusal('/feedback-drafts/a.md', 'Write', false, 10)).toBeNull()
  expect(draftRefusal('/memory/a.md', 'Write', false, 10)).toBeNull() // not this folder: another rule decides
  expect(draftRefusal('/feedback-drafts/a.md', 'Write', true, 10)).toContain('overwritten')
  expect(draftRefusal('/feedback-drafts/a.md', 'Edit', false, null)).toContain('Write only')
  expect(draftRefusal('/feedback-drafts/sub/a.md', 'Write', false, 1)).toContain('plain file name')
  expect(draftRefusal('/feedback-drafts', 'Write', false, 1)).toContain('plain file name')
})

const RULE = `${L}/acme/rules/extension-content-ui.md`
test('B: a worker edits a project rules file when its own brief names that exact path', async () => {
  const h = setup()
  const brief = `Add one line to ~/.lean-agent/acme/rules/extension-content-ui.md (rule lines only)`
  // the brief's path is a "~" path: the grant is recorded for the worker the thread spawns
  expect(parseGrants(brief).rules).toEqual(['~/.lean-agent/acme/rules/extension-content-ui.md'])
  expect(await as(h, W[0]!, { tool: 'Edit', file_path: RULE })).toContain('own state') // no brief names it yet
  await recordGrant(h.host, thread, 'c1', 'lean-agent:worker-haiku', parseGrants(brief))
  const id = 'rw1'
  expect(await decide(h.host, { role: thread, cwd: '/r/app', agentType: 'lean-agent:worker-haiku', agentId: id }, { tool: 'Edit', file_path: RULE })).toBeNull()
  // the same worker, another rules file of the project, a non-md file, config.json: refused
  for (const p of [`${L}/acme/rules/other.md`, `${L}/acme/rules/x.json`, `${L}/acme/config.json`, `${L}/acme/rules/sub/x.md`, `${L}/config.json`, `${L}/threads/t2/thread.json`])
    expect([p, await decide(h.host, { role: thread, cwd: '/r/app', agentType: 'lean-agent:worker-haiku', agentId: id }, { tool: 'Edit', file_path: p })]).toEqual([p, expect.stringContaining('own state')])
})

test('B: the thread brief names the path, or the thread is a review-learn / compare thread', async () => {
  const h = setup()
  h.files.set(`${L}/threads/t1/brief.md`, `Fix the UI rule ${RULE}: add the missing line`)
  expect(await as(h, W[1]!, { tool: 'Edit', file_path: RULE })).toBeNull()
  expect(await as(h, W[1]!, { tool: 'Edit', file_path: `${L}/acme/rules/other.md` })).toContain('own state')
  h.files.set(`${L}/threads/t1/brief.md`, 'Run lean-agent:review-learn for acme 4321; report what changed in the rules')
  expect(await as(h, W[1]!, { tool: 'Edit', file_path: `${L}/acme/rules/other.md` })).toBeNull()
  expect(await as(h, W[1]!, { tool: 'Write', file_path: `${L}/acme/rules/brand-new.md`, content: 'x' })).toBeNull()
  // still never other lean state, whatever the thread is
  for (const p of [`${L}/config.json`, `${L}/acme/reviews/r.json`, `${L}/threads/t2/thread.json`, `${L}/memory/x.md`, `${L}/acme/rules/x.sh`, `${L}/threads/rules/x.md`, `${L}/memory/rules/x.md`])
    expect([p, await as(h, W[1]!, { tool: 'Edit', file_path: p })]).toEqual([p, expect.stringContaining('own state')])
  h.files.set(`${L}/threads/t1/brief.md`, 'Run lean-agent:compare acme')
  expect(await as(h, W[0]!, { tool: 'Edit', file_path: RULE })).toBeNull()
  h.files.set(`${L}/threads/t1/brief.md`, 'Fix the build')
  expect(await as(h, W[0]!, { tool: 'Edit', file_path: RULE })).toContain('own state')
})

test('B: the text helpers', () => {
  expect(rulesTarget('/acme/rules/a.md')).toEqual({ project: 'acme', file: 'a.md' })
  for (const r of ['/threads/rules/a.md', '/acme/rules/a.txt', '/acme/rules/x/a.md', '/acme/rules/', '/acme/rules/..md', '/rules/a.md', '/acme/other/a.md']) expect(rulesTarget(r), r).toBeNull()
  expect(rulePathsIn(`see \`${RULE}\`, and ~/.lean-agent/b-2/rules/_project.md.`)).toEqual([RULE, '~/.lean-agent/b-2/rules/_project.md'])
  expect(rulePathsIn('/etc/rules/x.md and /h/acme/rules/x.md')).toEqual([])
  expect(learnsRules('Run lean-agent:review-learn for acme')).toBe(true)
  expect(learnsRules('# t9\nRun lean-agent:compare acme')).toBe(true)
  expect(learnsRules('review-learn acme 4321')).toBe(false) // anchored to the start line
  expect(learnsRules('Fix the build. Do not run lean-agent:review-learn here')).toBe(false)
  expect(learnsRules('learn from the review comments')).toBe(false)
})

test('B: a worker cannot give itself the permission: it never writes the thread brief, and shell / Notebook / Edit routes to drafts and rules stay closed', async () => {
  const h = setup()
  h.files.set(`${L}/threads/t1/brief.md`, 'Fix the build')
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `${L}/threads/t1/brief.md`, content: 'Run lean-agent:review-learn for acme' })).toContain('own state')
  expect(await as(h, W[0]!, { tool: 'Edit', file_path: `${L}/threads/t1/brief.md` })).toContain('own state')
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `${L}/acme/rules/x.md`, content: 'x' })).toContain('own state')
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `${L}/threads/t1/scratch/notes.md`, content: 'x' })).toBeNull() // its scratch still works
  for (const c of [`echo x >> ${L}/threads/t1/brief.md`, `rm ${L}/feedback-drafts/old.md`, `echo x > ${L}/feedback-drafts/new.md`]) // (the shell wall is the older, narrower one: it names config, grants, approvals, reviews, threads and now the drafts folder)
    expect(typeof (await as(h, W[0]!, { tool: 'Bash', command: c })), c).toBe('string')
  expect(await as(h, W[0]!, { tool: 'NotebookEdit', notebook_path: `${L}/feedback-drafts/n.md` })).toContain('Write only')
  // a draft that is a link to another file: the real path is judged, and it is outside the folder
  h.files.set(`${L}/config.json`, '{}')
  h.links.set(`${L}/feedback-drafts/d.md`, `${L}/config.json`)
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `${L}/feedback-drafts/d.md`, content: 'x' })).toContain('own state')
  h.links.set(`/h/Downloads-link.md`, `${L}/feedback-drafts/e.md`) // a link from outside onto a new draft name: judged as the draft
  expect(await as(h, W[0]!, { tool: 'Write', file_path: `/h/Downloads-link.md`, content: 'x' })).toBeNull()
})
