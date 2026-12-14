// The rules PR extends the repo's own setup (rulespr.ts, rulesowner.ts): the map, the owner of a line, the duplicate pool, the "needed?" gate,
// evidence tags, the stale-rule guard, one file per plan run. A made-up repo; everything is computed without a model.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { buildPlan, renderPlan } from './rulespr'
import { chooseOwner, evidenceOf, gate, globCovers, linksOf, placeNew } from './rulesowner'
import { threadTool } from './delivery'

const L = '/h/.lean-agent'
const NOW = Date.UTC(2026, 5, 20, 12, 0, 0)
const ago = (days: number) => Math.floor((NOW - days * 86_400_000) / 1000)

const X_RULE = `---
paths:
  - "area/**"
---
# Area rules
- Webhook retries must keep the idempotency key stored in the ledger row, never generate a new one.
- Background jobs are described in [the retry notes](../../../docs/retry.md).
`
const RETRY_DOC = '# Retries\n\n## Limits\n\nRetries are capped at five attempts with exponential backoff between them.\n'
const INDEX = '# Rules of area\n\n- [x.md](x.md): webhook retries\n- [y.md](y.md): settlement\n'
const LEARNED = `---
paths:
  - "area/**"
---
# area
- Retried webhooks must keep the idempotency key stored in the ledger row, never generate a new one.
- Retries are capped at five attempts, with exponential backoff between attempts.
- The settlement job must run after the export job, or the totals are off by one day.
- Run \`pnpm test\` to run the tests of the area.
- Use a separate worktree per branch in your own clone to avoid mixing builds.
- The module uses Node 18.2 and the \`zod\` 3.22 package for input schemas.
- Keep \`area/a.ts\`, \`area/b.ts\` and \`area/c.ts\` side by side.
- The exporter reads the ledger table and writes one csv per day to the output folder.
`
const TRACKED = ['CLAUDE.md', 'package.json', 'area/a.ts', 'area/b.ts', 'area/c.ts', 'area/.claude/rules/x.md', 'area/.claude/rules/README.md', 'docs/retry.md', 'lib/z.ts']

function setup(o: { files?: Record<string, string>; tracked?: string[]; learned?: string; extraRules?: Record<string, string>; learn?: any } = {}) {
  const h = fakeHost(null)
  h.clock.t = NOW
  const f = (p: string, t: string) => h.files.set(p, t)
  f(`${L}/projects.json`, JSON.stringify({ proj: { path: '/repo' } }))
  f('/repo/CLAUDE.md', '# Shop\n\nThis repo is a small shop monorepo with an area folder and a lib folder.\n')
  f('/repo/area/.claude/rules/x.md', X_RULE)
  f('/repo/area/.claude/rules/README.md', INDEX)
  f('/repo/docs/retry.md', RETRY_DOC)
  for (const [p, t] of Object.entries(o.files ?? {})) f(`/repo/${p}`, t)
  f(`${L}/proj/rules/area.md`, o.learned ?? LEARNED)
  for (const [n, t] of Object.entries(o.extraRules ?? {})) f(`${L}/proj/rules/${n}`, t)
  if (o.learn) f(`${L}/proj/learn.json`, JSON.stringify(o.learn))
  const names = ['area.md', ...Object.keys(o.extraRules ?? {})]
  const rows = names.flatMap(n => [12, 9, 3, 1].map((d, i) => ({ ts: ago(d), src: 'loader', rule: n, project: 'proj', session: `${n}${i}`, trigger: 'Read', sha: 'a' })))
  f(`${L}/logs/rules-loaded.jsonl`, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  h.git.handler = (a0: string[]) => {
    const a = a0[0] === '-C' ? a0.slice(2) : a0
    const tracked = [...TRACKED, ...(o.tracked ?? [])]
    const list = (n: string[]) => ({ exitCode: 0, stdout: n.join('\0') + '\0' })
    if (a[0] === 'ls-files') return a.includes('--ignored') ? list([]) : list(tracked)
    if (a[0] === 'rev-parse') return { exitCode: 0, stdout: 'abc\n' }
    if (a[0] === 'worktree') return { exitCode: 0, stdout: 'worktree /repo\nHEAD a\nbranch refs/heads/main\n\n' }
    if (a[0] === 'check-ignore') return { exitCode: a[a.length - 1]!.startsWith('dist/') ? 0 : 1, stdout: '' }
    return { exitCode: 1, stdout: '' }
  }
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'proj' }))
  return h
}
const plan = async (h: ReturnType<typeof setup>, o: any = {}) => {
  const r = await buildPlan(h.host, 'proj', o)
  if (!r.ok) throw new Error(r.text)
  return r.plan
}

test('a learned rule for area/** extends area/.claude/rules/x.md: no root rule file, lines said there or in a linked doc are dropped', async () => {
  const p = await plan(setup())
  expect(p.upstream).toHaveLength(1)
  const u = p.upstream[0]!
  expect(u).toMatchObject({ rule: 'area.md', target: 'area/.claude/rules/x.md', merge: true, paths: ['area/**'] }) // its own paths, not the learned rule's copy
  expect(u.owner).toMatchObject({ kind: 'rule', exists: true, index: 'area/.claude/rules/README.md' })
  expect(p.upstream.some(x => x.target.startsWith('.claude/rules/'))).toBe(false)
  expect(p.files.some(f => f.path === 'area/.claude/rules/x.md' && f.load === 'scoped')).toBe(true)
  expect(u.text).toContain('settlement job must run after the export job')
  expect(u.text).not.toContain('idempotency') // x.md says it, in other words
  expect(u.text).not.toContain('five attempts') // the linked doc says it
  const by = Object.fromEntries(p.lines.map(l => [l.text.slice(0, 18), l]))
  expect(by['Retried webhooks m']).toMatchObject({ decision: 'drop', owner: 'area/.claude/rules/x.md' })
  expect(by['Retried webhooks m']!.why).toContain('area/.claude/rules/x.md:')
  expect(by['Retries are capped']!.why).toContain('docs/retry.md')
})

test('A: the map lists every setup file with its scope, and the docs they link', async () => {
  const h = setup({ tracked: ['AGENTS.md', 'lib/CLAUDE.md', '.claude/skills/s/SKILL.md', '.claude/agents/a.md', '.claude/commands/c.md', 'README.md'], files: { 'AGENTS.md': '# Agents\nSee [retry](docs/retry.md).\n', 'lib/CLAUDE.md': '# lib\n- Keep helpers pure in this folder.\n', '.claude/skills/s/SKILL.md': '---\nname: s\n---\n# s\nA skill text that has several words.\n', '.claude/agents/a.md': '# a\nan agent text', '.claude/commands/c.md': '# c\na command text', 'README.md': '# Readme\nThe shop.\n' } })
  h.files.set('/repo/.claude/rules/lean-agent/x.md', 'a synced copy')
  const m = Object.fromEntries((await plan(h)).map.map(e => [e.path, e]))
  expect(Object.keys(m).sort()).toEqual(['.claude/agents/a.md', '.claude/commands/c.md', '.claude/skills/s/SKILL.md', 'AGENTS.md', 'CLAUDE.md', 'README.md', 'area/.claude/rules/README.md', 'area/.claude/rules/x.md', 'docs/retry.md', 'lib/CLAUDE.md'])
  expect(m['area/.claude/rules/x.md']).toMatchObject({ kind: 'rule', paths: ['area/**'], links: ['docs/retry.md'] })
  expect(m['lib/CLAUDE.md']).toMatchObject({ kind: 'claude', paths: ['lib/**'] })
  expect(m['AGENTS.md']).toMatchObject({ kind: 'agents', links: ['docs/retry.md'] })
  expect(m['docs/retry.md']).toMatchObject({ kind: 'doc' })
  expect(renderPlan(await plan(h))).toContain('## Map of the repo')
})

test('B: owners in order: a rule file that covers the paths, then the nearest nested CLAUDE.md, then a linked doc, then a new file in the repo\'s own folder', () => {
  const e = (path: string, kind: any, paths: string[] = [], links: string[] = []) => ({ path, kind, paths, tokens: 10, tracked: true, links, via: '' })
  const map = [e('CLAUDE.md', 'claude'), e('svc/.claude/rules/a.md', 'rule', ['svc/**']), e('svc/api/CLAUDE.md', 'claude', ['svc/api/**']), e('tools/docs/guide.md', 'doc'), e('CLAUDE.md', 'claude', [], ['tools/docs/guide.md'])]
  const texts = new Map<string, string>()
  expect(chooseOwner(map, texts, { name: 'r.md', paths: ['svc/api/**'] })).toMatchObject({ file: 'svc/.claude/rules/a.md', kind: 'rule' }) // the rule file first, even under a nested CLAUDE.md
  expect(chooseOwner(map, texts, { name: 'r.md', paths: ['svc/api/**'] }).why).toContain('already cover')
  expect(chooseOwner(map.filter(x => x.path !== 'svc/.claude/rules/a.md'), texts, { name: 'r.md', paths: ['svc/api/v1/**'] })).toMatchObject({ file: 'svc/api/CLAUDE.md', kind: 'claude' })
  expect(chooseOwner(map, texts, { name: 'r.md', paths: ['tools/**'] })).toMatchObject({ file: 'tools/docs/guide.md', kind: 'doc', load: 'none' })
  const none = chooseOwner(map, texts, { name: 'r.md', paths: ['other/**'] })
  expect(none).toMatchObject({ kind: 'new', file: 'other/.claude/rules/r.md', exists: false }) // the repo keeps rules per area, never at a root folder it does not use
  expect(none.newReason).toContain('per area')
  expect(chooseOwner(map, texts, { name: 'r.md', paths: [] })).toMatchObject({ file: 'CLAUDE.md', kind: 'root' })
  expect(chooseOwner([e('CLAUDE.md', 'claude')], texts, { name: 'r.md', paths: ['a/**'] })).toMatchObject({ file: 'CLAUDE.md', kind: 'root' }) // no rule folder anywhere
  expect(placeNew([e('.claude/rules/g.md', 'rule', [])], 'lib/x', 'n.md')).toMatchObject({ path: '.claude/rules/n.md' })
  expect(globCovers('area/**', 'area/sub/**')).toBe(true)
  expect(globCovers('area/sub/**', 'area/**')).toBe(false)
  expect(globCovers('**/*.ts', 'area/**/*.ts')).toBe(true)
  expect(linksOf('a/b/c.md', 'x [d](../d.md#h) [e](https://x.y/e.md) @docs/f.md\n@/g.md')).toEqual(['a/d.md', 'g.md'])
  expect(linksOf('a/c.md', '[d](./d.md) and\n@docs/f.md\n')).toEqual(['a/d.md', 'a/docs/f.md'])
})

test('B: a repo with no rule folder near the area gets its new file where the repo keeps rules, and says why', async () => {
  const h = setup({ learned: LEARNED.replace(/area\/\*\*/, 'lib/**'), tracked: [] })
  const u = (await plan(h)).upstream[0]!
  expect(u).toMatchObject({ target: 'lib/.claude/rules/area.md', merge: false })
  expect(u.owner.newReason).toContain('no rule file covers lib/**')
  expect(u.owner.kind).toBe('new')
})

test('D, E, F: the gate drops restated commands, versions, file lists, code descriptions and session notes; evidence is tagged', async () => {
  const p = await plan(setup())
  const row = (s: string) => p.lines.find(l => l.text.startsWith(s))!
  expect(row('Run `pnpm test`')).toMatchObject({ decision: 'drop' })
  expect(row('Run `pnpm test`').why).toContain('restated command')
  expect(row('The module uses Node')!.why).toContain('version')
  expect(row('Keep `area/a.ts`')!.why).toContain('file list')
  expect(row('The exporter reads')!.why).toContain('describes the code')
  expect(row('Use a separate worktree')).toMatchObject({ decision: 'drop', evidence: 'one-off session lesson' })
  expect(row('Use a separate worktree').why).toContain('session note')
  expect(row('The settlement job')).toMatchObject({ decision: 'keep', evidence: 'code fact' })
  expect(p.lines.filter(l => l.decision === 'keep')).toHaveLength(1)
  // a user correction or a repeated review comment stays even when it names a command; a session note never does
  expect(gate('Reviewers asked that the format step runs `pnpm fmt` first.', [])).toMatchObject({ decision: 'keep', evidence: 'user correction' })
  const lessons = [{ id: 7, family: 'review-checklist', topic: 'other', text: 'Every new endpoint validates its input schema before the handler runs.', paths: [], keywords: [], source: 'x', added: '2026-01-01' }] as any
  expect(evidenceOf('Every new endpoint validates its input schema before the handler runs.', lessons)).toEqual({ tag: 'review comment', from: 'lesson #7' })
  expect(gate('In your clone, always run the build in a worktree first.', []).decision).toBe('drop')
  expect(gate('The current bug in the parser makes it fail on empty files right now.', []).why).toContain('current bug')
})

test('F: a rule marked stale is never upstreamed', async () => {
  const p = await plan(setup({ learn: { sha: 's', areas: { area: { globs: ['area/**'], sha: 's', lines: 8, stale: 'rules for area are stale' } } } }))
  expect(p.upstream).toEqual([])
  expect(p.lines.every(l => l.decision === 'drop' && l.why === 'its rule is marked stale')).toBe(true)
  expect(p.notes.join('\n')).toContain('marked stale')
})

test('C: a near line is flagged for the writer to read, not dropped on words alone', async () => {
  const h = setup({ learned: LEARNED + '- The idempotency key of a ledger row must be stored by the webhook handler for later retries.\n' })
  const p = await plan(h)
  const l = p.lines.find(x => x.text.startsWith('The idempotency key of a ledger row'))!
  expect([l.decision, l.why]).toEqual(['keep', 'a rule or trap the code does not show'])
  expect(l.near).toContain('area/.claude/rules/x.md:')
})

test('I: generated and ignored paths are unknown, a relative path is resolved beside the file and above it', async () => {
  const h = setup({ tracked: ['area/CLAUDE.md', 'area/src/deep/file.ts', 'scripts/run.sh'], files: { 'area/CLAUDE.md': '# area\n\n- Output goes to `dist/out.js` and `coverage/lcov.info` after a build of the area.\n- Start with `src/deep/file.ts` and `scripts/run.sh` before changing the area code.\n- Old helpers are in `src/gone/old.ts` and `src/gone/older.ts` of the area code.\n' } })
  const s = (await plan(h)).stale.filter(x => x.file === 'area/CLAUDE.md')
  expect(s.map(x => x.line)).toEqual([5]) // the first line: generated; the second: found by walking up; only the third has names that are gone
  expect(s[0]!.missing).toEqual(['src/gone/old.ts', 'src/gone/older.ts'])
})

test('J: every plan run keeps its files; the line trace names the learned rule and the owner of every line', async () => {
  const h = setup()
  const a = await threadTool(h.host, 't1', 'lean_rules', { action: 'pr-plan' })
  const b = await threadTool(h.host, 't1', 'lean_rules', { action: 'pr-plan' })
  expect(a.text).toContain(`${L}/proj/rules-pr/plan-2026-06-20.json`)
  expect(b.text).toContain(`${L}/proj/rules-pr/plan-2026-06-20-2.json`)
  expect(h.files.has(`${L}/proj/rules-pr/plan-2026-06-20.json`)).toBe(true)
  const rows = h.files.get(`${L}/proj/rules-pr/plan-2026-06-20-2.lines.jsonl`)!.split('\n').filter(Boolean).map(x => JSON.parse(x))
  expect(rows).toHaveLength(8)
  expect(rows.every(r => r.rule === 'area.md' && r.owner === 'area/.claude/rules/x.md' && r.plan === 'plan-2026-06-20-2.json')).toBe(true)
  expect(rows.filter(r => r.decision === 'keep').map(r => r.text)).toEqual(['The settlement job must run after the export job, or the totals are off by one day.'])
})

test('G: the plan text carries the per-line table (owner, keep or drop, why) for the user', async () => {
  const md = renderPlan(await plan(setup()))
  expect(md).toContain('## Per-line table')
  expect(md).toContain('| area.md | The settlement job must run after the export job, or the totals are off by one day. | area/.claude/rules/x.md | keep |')
  expect(md).toContain('update its index area/.claude/rules/README.md')
})
