// The two argv builders of a background session (threadargv.ts). skills-contract.test.sh greps the hooks source: `--resume` is spelled in no other file.
// Synthetic ids only.
import { expect, test } from 'claude-code/testing'
import { resumeArgv, startArgv } from './threadargv'
import { threadSpawnArgv } from './leantools'

const SID = '11111111-2222-3333-4444-555555555555'

test('a resume is exactly: claude --bg --resume <id> -- <message> (any other flag starts a copy of the thread on Claude Code 2.1.332)', () => {
  expect(resumeArgv(SID, 'go on')).toEqual(['claude', '--bg', '--resume', SID, '--', 'go on'])
  // a message that looks like a flag stays the one argument after `--`
  expect(resumeArgv(SID, '--tools x')).toEqual(['claude', '--bg', '--resume', SID, '--', '--tools x'])
  for (const flag of ['--tools', '--settings', '--mcp-config', '--permission-mode', '--plugin-dir', '--model', '--effort', '-n']) expect(resumeArgv(SID, 'm')).not.toContain(flag)
})

test('a start carries the whole set: name, model, effort, remote control, tools, the connectors setting and the mirror, all before the prompt', () => {
  const argv = startArgv({ name: 't1 · a', model: 'sonnet', effort: 'medium', remote: ['--remote-control', 't1 · a'], tools: ['--tools', 'Read,Bash'], spawn: threadSpawnArgv(), mirror: ['--mcp-config', '/h/m.json'], prompt: 'brief' })
  expect(argv.slice(0, 8)).toEqual(['claude', '--bg', '-n', 't1 · a', '--model', 'sonnet', '--effort', 'medium'])
  const at = argv.indexOf('--settings')
  expect(at).toBeGreaterThan(0)
  expect(JSON.parse(argv[at + 1]!).env).toBeTruthy() // the connectors switch (leantools.ts THREAD_SPAWN_ENV)
  for (const flag of ['--remote-control', '--tools', '--settings', '--mcp-config']) expect([flag, argv.indexOf(flag) > 0 && argv.indexOf(flag) < argv.indexOf('--')]).toEqual([flag, true])
  expect(argv.slice(argv.indexOf('--'))).toEqual(['--', 'brief'])
})
