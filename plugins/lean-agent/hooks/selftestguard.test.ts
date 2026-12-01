// 1.0.42: the selftest's probe thread must never ask for what the thread guard refuses (field, 1.0.41: its step 2 was a plain Bash `echo $ENABLE_CLAUDEAI_MCP_SERVERS`, refused with
// "run tests and builds with lean_run ...", so the probe proved nothing and cost 112003 usage tokens). This spec reads the probe brief and the job's message to the thread, takes every
// tool and command they name, and runs each through the REAL guard (guard.ts decide, a thread session) and lean_run's own command check (shell.ts analyze). It fails the day a brief
// asks for something the guard refuses.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide } from './guard'
import type { Call } from './guard'
import { analyze } from './shell'
import { coveredBy } from './threadallow'
import { LITE_DEFERRED_TOOLS } from './firstrequest'
import { PROBE_TITLE, probeBrief, resetSelftest, runSelftest } from './selftest'
import type { Env, ProbeIO } from './selftest'

const H = '/h'
const thread = { kind: 'thread', id: 't7' } as const
const ctx = { role: thread, cwd: `${H}/.lean-agent/threads/t7` }

// every tool a text names (a name of the engine's tools or a lean_* tool), and every `command=...` it asks lean_run for
const TOOL_WORDS = /\b(Bash|Agent|Task|Read|Edit|Write|NotebookEdit|Grep|Glob|WebFetch|WebSearch|ToolSearch|Skill|lean_[a-z_]+)\b/g
const mentionedTools = (text: string): string[] => [...new Set(text.match(TOOL_WORDS) ?? [])]
const commandsOf = (text: string): string[] => [...text.matchAll(/\blean_run command=(.+?)\.(?:\n|$)/g)].map(m => m[1]!)
// 1.0.43: the plain Bash read the probe asks for (`Bash command=rg -n -A1 PROBE <cwd>/brief.md (...)`), <cwd> = the thread's working directory
const bashCommandsOf = (text: string): string[] => [...text.matchAll(/\bBash command=(.+?) \(/g)].map(m => m[1]!.replace('<cwd>', ctx.cwd))

// the call each mentioned tool makes, as the brief describes it; a tool the brief names with no call described here is an error of the spec (add it, and the guard judges it)
function callsFor(tool: string, brief: string, servers: string[]): Call[] {
  if (tool === 'ToolSearch') return servers.flatMap(s => [{ tool, query: s, max_results: 3 }, { tool, query: `+${s}`, max_results: 3 }])
  if (tool === 'lean_run') return commandsOf(brief).map(command => ({ tool: 'mcp__lean-agent__lean_run', command }))
  if (tool === 'Bash' && bashCommandsOf(brief).length) return bashCommandsOf(brief).map(command => ({ tool: 'Bash', command })) // a Bash step with its command is judged by the guard; a bare "Bash" (the old brief) is judged bare and refused
  if (tool === 'lean_report') return [{ tool: 'mcp__lean-agent__lean_report', state: 'done', text: 'SELFTEST-PROBE {"env":"true","refused":"","servers":{}}' }]
  return [{ tool }] // Bash, Agent ...: judged bare, and the spec also fails on them being named at all (below)
}

// what the guard refuses of a text that asks a thread for things: [] = nothing
async function refusalsOf(h: ReturnType<typeof fakeHost>, text: string, servers: string[]): Promise<string[]> {
  const out: string[] = []
  for (const tool of mentionedTools(text)) {
    const calls = callsFor(tool, text, servers)
    if (!calls.length) out.push(`${tool}: named, but no call is described for it`)
    for (const call of calls) {
      const why = await decide(h.host, ctx, call)
      if (why) out.push(`${tool}: ${why.slice(0, 120)}`)
      if (tool === 'lean_run') {
        const v = analyze(String(call.command)) // lean_run refuses a push or a forge write (runjob.ts runSummary)
        if (v.push || v.write) out.push(`lean_run: ${call.command} is refused by lean_run itself`)
      }
    }
  }
  return out
}

test('1.0.42: the old probe step (a plain Bash `echo $VAR`) IS refused by the thread guard; the same read through lean_run is not: the cause and the fix, through the real guard', async () => {
  const h = fakeHost(null, { orchestrate: true }) // (the execution model is on in a real thread; the fake host has it off unless a spec opts in)
  const old = await decide(h.host, ctx, { tool: 'Bash', command: 'echo $ENABLE_CLAUDEAI_MCP_SERVERS' })
  expect(old).toContain('run tests and builds with lean_run, or give the step to lean-agent:worker-haiku / lean-agent:reader-haiku')
  for (const command of ['printenv ENABLE_CLAUDEAI_MCP_SERVERS', 'echo $ENABLE_CLAUDEAI_MCP_SERVERS']) {
    expect(await decide(h.host, ctx, { tool: 'mcp__lean-agent__lean_run', command })).toBeNull()
    const v = analyze(command)
    expect([v.push, v.write]).toEqual([false, false]) // (what runSummary checks before it runs the command)
  }
  // printenv of one variable is not a plain Bash call for a thread either: lean_run is the route
  expect(await decide(h.host, ctx, { tool: 'Bash', command: 'printenv ENABLE_CLAUDEAI_MCP_SERVERS' })).toContain('lean_run')
})

test('1.0.42 / 1.0.43: every tool and command the probe brief names is allowed by the thread guard (and none of Agent, Edit, Write is named; Bash only as the ONE plain read-only rg line the allow rules cover); the old brief is caught by the same check', async () => {
  const h = fakeHost(null, { orchestrate: true })
  const servers = ['acme', 'dd', 'ee']
  const brief = probeBrief(servers)
  expect(mentionedTools(brief).sort()).toEqual(['Bash', 'ToolSearch', 'lean_report', 'lean_run'])
  expect(commandsOf(brief)).toEqual(['printenv ENABLE_CLAUDEAI_MCP_SERVERS'])
  // 1.0.43: the Bash step is the class of the field report (rg over a file of the thread's own folder): the guard permits it, and the thread's allow rules cover it, so the engine asks nothing
  expect(bashCommandsOf(brief)).toEqual([`rg -n -A1 PROBE ${ctx.cwd}/brief.md`])
  expect(await decide(h.host, ctx, { tool: 'Bash', command: bashCommandsOf(brief)[0]! })).toBeNull()
  expect(coveredBy(bashCommandsOf(brief)[0]!)).toBe(true)
  expect(await refusalsOf(h, brief, servers)).toEqual([])
  // the tools the probe needs are on the lite thread's first request (ToolSearch is the engine's): none is deferred behind another search
  for (const t of mentionedTools(brief).filter(t => t.startsWith('lean_'))) expect(LITE_DEFERRED_TOOLS).not.toContain(t)
  // the 1.0.41 brief: the check finds the refused Bash step (the spec WOULD have failed)
  const legacy = ['Runtime selftest of lean-agent.', '1. For EACH of these server names run ToolSearch with the name as the query', '2. Run in Bash: echo $ENABLE_CLAUDEAI_MCP_SERVERS', '3. Call lean_report with state done'].join('\n')
  const bad = await refusalsOf(h, legacy, servers)
  expect(bad.some(l => l.startsWith('Bash: ') && l.includes('lean_run'))).toBe(true)
  // a command through lean_run that lean_run itself refuses is caught too
  expect((await refusalsOf(h, 'lean_run command=git push origin main.\n', [])).some(l => l.startsWith('lean_run:'))).toBe(true)
})

test('1.0.42: the selftest job message to the probe thread (the ping) asks for no tool and no command; the thread is started haiku / low with the brief and the servers as needs, nothing else', async () => {
  resetSelftest()
  const h = fakeHost(null, { orchestrate: true })
  h.claude.handler = () => ({ exitCode: 0, stdout: '{"loggedIn":true}' })
  h.files.set(`${H}/.lean-agent/config.json`, JSON.stringify({ selftest: { mcp: ['acme'] } }))
  const log = { brief: '', sent: [] as string[] }
  const io: ProbeIO = {
    start: async brief => {
      log.brief = brief
      h.files.set(`${H}/.lean-agent/threads/t7/thread.json`, JSON.stringify({ id: 't7', title: PROBE_TITLE, project: '', state: 'open', sid: 's7', created: 1, lastWake: 0, delivered: 0 }))
      return { ok: true, id: 't7', text: 'started' }
    },
    send: async (_id, text) => (log.sent.push(text), { ok: true, text: 'queued' }),
    close: async () => ({ ok: true, text: 'closed' }),
    tokens: async () => 1000,
    mcpList: async () => '',
  }
  const env: Env = { root: '/plugin', version: '1.0.42', sid: 's', pane: 'registered', probe: io }
  await runSelftest(h.host, env)
  expect(log.sent).toHaveLength(1)
  expect(mentionedTools(log.sent[0]!)).toEqual([]) // (the ping: "nothing to answer")
  expect(log.brief).toBe(probeBrief(['acme']))
  expect(await refusalsOf(h, log.brief, ['acme'])).toEqual([])
})
