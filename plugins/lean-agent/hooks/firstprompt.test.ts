// 1.0.44: the lean-agent part of a thread's FIRST request cannot grow unnoticed. This spec pins the tool schemas (measured 3120 tokens at 1.0.44, chars / 4, with a ~4% margin);
// the guide, the skills listing and the agent listing are pinned by `node scripts/first-request.mjs --check` (CEILING there), which hooks/skills-contract.test.sh runs.
// Raise a ceiling only on purpose, in the same commit, and say why in the CHANGELOG. (hooks/toolbudget.test.ts keeps the wider 4.5k / 6k caps.)
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { resetLocks } from './threads'

export const THREAD_TOOLS_CEILING = 3250

type Spec = { name: string; description?: string; inputSchema?: unknown; isDeferred?: boolean }
const size = (s: Spec): number => JSON.stringify({ name: s.name, description: s.description ?? '', input_schema: s.inputSchema ?? {} }).length

test('a thread session registers at most 3250 tokens of lean-agent tool schemas (the first-request ceiling)', { timeoutMs: 20_000 }, async ($, on) => {
  resetLocks()
  const h = fakeHost(on)
  const specs: Spec[] = []
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: '', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  h.files.set('/p/templates/thread.md', '# {{id}}')
  h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  on('tool.register', (_: any, e: any) => { specs.push(e); return { value: { tool: `mcp__lean-agent__${e.name}` } } })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/h/.lean-agent/threads/t1', surface: 'desktop', isInteractive: true } as any)
  const rows = specs.filter(s => !s.isDeferred).map(s => [s.name, size(s)] as const).sort((a, b) => b[1] - a[1])
  const tokens = rows.reduce((n, [, c]) => n + c, 0) / 4
  ;(globalThis as any).console?.log(`first prompt ceiling, tool schemas of a thread: ${Math.round(tokens)} of ${THREAD_TOOLS_CEILING} tokens: ${rows.map(([n, c]) => `${n} ${Math.round(c / 4)}`).join(', ')}`)
  expect(tokens).toBeLessThanOrEqual(THREAD_TOOLS_CEILING)
  expect(tokens).toBeGreaterThan(2000) // (a registration that found nothing would pass the ceiling for the wrong reason)
})
