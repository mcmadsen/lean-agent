// What a session carries before any work: its tool schemas. Settings fragments that REMOVE what the desk / a thread never uses (a deny
// rule without a pattern takes the tool out of the model's tool list; a refusal at call time would still leave its schema in every request).
//
//   deskSettings()                the desk's folder settings.json fragment: every built-in tool strict mode cannot allow, the
//                                 claude.ai connectors, project MCP servers, and the engine's own extras (cron, bundled skills, git text)
//   threadSettings(opts?)         a thread's fragment: the built-ins lean-agent threads never call (and the connectors switch at its default,
//                                 false: threads.ts overrides it for a thread that asks for a connector, connectors.ts). Connectors and MCP servers are NEVER
//                                 removed here (a thread's profile only defers them, profile.ts, and a worker is granted one per job
//                                 with `allow-mcp:`): a server listed in the project's profile.mcp is also kept out of any deny rule
//   mergeSettings(base, fragment) the fragment merged into an existing settings object (deny lists united, env merged, nothing else touched)
//
// The thread settings writer lives in threads.ts: add `leanThreadSettings` there (see the README "Fixed overhead").
import { DESK_MOD_TOOLS, DESK_PLAN_TOOLS, DESK_TOOLS } from './guard'
import { nameMatches, serverOf } from './profile'
import { ALLOW_RULES } from './threadallow'
import { atomicWrite, dirOf, mkdirp } from './state'
import type { Host } from './state'

export type ToolsSettings = { permissions: { deny: string[]; allow?: string[] }; env: Record<string, string>; enableAllProjectMcpServers?: boolean }

// every built-in tool name this plugin knows of (a deny rule for a name an engine does not have is harmless)
export const BUILTIN_TOOLS: readonly string[] = [
  'Agent', 'Task', 'Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'NotebookEdit', 'WebFetch', 'WebSearch', 'TodoWrite', 'Skill', 'ToolSearch', 'AskUserQuestion',
  'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'Monitor', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TaskStop',
  'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'PushNotification', 'SendMessage', 'ListAgents', 'SendUserFile', 'Workflow',
  'Artifact', 'ArtifactComments', 'ArtifactData', 'DesignSync', 'ListConnectors', 'ListPlugins', 'ListSkills', 'SearchMcpRegistry', 'SearchPlugins',
  'SearchSkills', 'SuggestConnectors', 'SuggestPluginInstall', 'SuggestSkills', 'ShowOnboardingRolePicker', 'ReportFindings', 'ListMcpResourcesTool',
  'ReadMcpResourceTool', 'REPL',
]

// a lean-agent thread orchestrates: it reads, edits, runs, delegates and reports. These it never calls.
export const THREAD_NEVER: readonly string[] = [
  'NotebookEdit', 'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'PushNotification',
  'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'ShowOnboardingRolePicker', 'SuggestConnectors', 'SuggestPluginInstall', 'SuggestSkills',
  'SearchMcpRegistry', 'SearchPlugins', 'SearchSkills', 'ListConnectors', 'ListPlugins', 'ListSkills', 'DesignSync',
]

// env switches of the engine (settings.json `env`), found in the engine's binary: their effect on a live session is the engine's
// The engine reads this variable from its PROCESS environment before it looks at a folder's settings (checked live, 2.1.332: a folder
// settings.json `env` of "true" does not beat a process value of "false"; `--settings '{"env":..}'` does). A thread is started by the desk's
// process, so what the desk's own settings put in its environment reaches the spawn: the thread's flag (threadSpawnArgv) must name it.
export const CONNECTORS_ENV = 'ENABLE_CLAUDEAI_MCP_SERVERS'
export const DESK_ENV: Record<string, string> = { // every key has an entry in removals.ts (the contract spec removals.test.ts fails otherwise)
  [CONNECTORS_ENV]: 'false', // the account's connectors: the desk calls none (its own server is a plugin's, not a connector)
  CLAUDE_CODE_DISABLE_CRON: '1',
  CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS: '1', // the desk starts no subagent: no Explore / Plan entries
  CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1', // the desk lists only lean-agent's skills (skilltrim.ts); the bundled ones are text it never reads
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1', // the desk runs no commit or push
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1',
}
export const THREAD_ENV: Record<string, string> = { // same: every key, and THREAD_NEVER / BUILTIN_TOOLS, is declared in removals.ts
  [CONNECTORS_ENV]: 'false', // 1.0.43: the connectors are PER THREAD (connectors.ts): false like the desk unless the thread asks for one (its start then carries "true")
  CLAUDE_CODE_DISABLE_CRON: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_API_SKILL: '1', // two long skill descriptions in every thread's skill listing
  CLAUDE_CODE_DISABLE_CLAUDE_CODE_SKILL: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', // a thread's memory is lean-agent's own (memory.ts)
}

const uniq = (l: string[]) => [...new Set(l)]

// the desk may call DESK_TOOLS (guard.ts) and lean-agent's own tools; everything else built in is removed
// SendMessage is the engine's gate for the mod's own `$.session.send` (deliver-to-thread.ts, desk -> thread): a session whose deny list or tool pool lacks the tool is refused with
// "this session has no SendMessage tool" (seen live; the pool cut is squeeze.ts trimTools), so the desk keeps it (guard.ts DESK_MOD_TOOLS). The desk MODEL still never calls it (guard.ts deskDenial).
// `connectors` (config desk.connectors, default false): true = the desk's env does not switch the claude.ai connectors off. (Strict mode still
// routes: the desk's tool pool and guard stay lean-agent's own; the connectors' tools are for threads.)
export function deskSettings(opts: { connectors?: boolean } = {}): ToolsSettings {
  const env = { ...DESK_ENV }
  if (opts.connectors) delete env[CONNECTORS_ENV]
  return { permissions: { deny: BUILTIN_TOOLS.filter(t => !DESK_TOOLS.includes(t) && !DESK_MOD_TOOLS.includes(t)) }, env, enableAllProjectMcpServers: false }
}

// What a thread's `claude --bg` START carries so the connectors flag is the thread's own, whatever the desk's process has: `--settings` with the variable
// (the flag layer beats a process value, checked live). 1.0.43: "true" only for a thread that asked for a connector (or config threads.connectors on),
// "false" for every other, like the desk (connectors.ts decides). A resume carries nothing (the session keeps its saved options).
export const THREAD_SPAWN_ENV: Record<string, string> = { [CONNECTORS_ENV]: THREAD_ENV[CONNECTORS_ENV]! } // the default: connectors off
export const threadSpawnEnv = (connectors = false): Record<string, string> => ({ ...THREAD_SPAWN_ENV, [CONNECTORS_ENV]: connectors ? 'true' : 'false' })
// 1.0.68: unless config threads.remoteControl is on, a user-wide remoteControlAtStartup must not register each thread session as a remote session no close removes
export const REMOTE_OFF = { remoteControlAtStartup: false } as const
// ONE merged `--settings`: `connectors` null = the user's own refusal (no env), `remote` true = threads.remoteControl on
export const threadSpawnArgv = (connectors: boolean | null = false, remote = false): string[] => {
  const s = { ...(connectors === null ? {} : { env: threadSpawnEnv(connectors) }), ...(remote ? {} : REMOTE_OFF) }
  return Object.keys(s).length ? ['--settings', JSON.stringify(s)] : []
}
// the argv of a thread's session start, without the connectors env when the user's own settings switch the connectors off (never forced on against that)
// (argv only: the `--settings` layer is the one checked live to beat a process value; whether a spawn `env` merges with or replaces the process
// environment was not verified, so none is passed)
export async function threadSpawn(h: Host, home: string, connectors = false, remote = false): Promise<{ argv: string[] }> {
  return { argv: threadSpawnArgv((await userDisablesConnectors(h, home)) ? null : connectors, remote) }
}
// the user's own refusal of connectors (~/.claude/settings.json env or disableClaudeAiConnectors)
export async function userDisablesConnectors(h: Host, home: string): Promise<boolean> {
  try {
    const s = JSON.parse(String(await h.fs.read(`${home}/.claude/settings.json`)))
    const v = s?.env?.[CONNECTORS_ENV]
    return s?.disableClaudeAiConnectors === true || (v !== undefined && /^(false|0|no|off)$/i.test(String(v).trim()))
  } catch {
    return false
  }
}

// `mcp`: the project's profile.mcp (profile.ts), `extraDeny`: tools the user dropped (config.json tools.thread.drop style names)
export function threadSettings(opts: { mcp?: string[]; extraDeny?: string[] } = {}): ToolsSettings {
  const keep = (t: string) => {
    const s = serverOf(t)
    return !s || !(opts.mcp ?? []).some(x => nameMatches(x, s)) // a deny rule on a listed server's tool is never written
  }
  // `allow`: the narrow read-only rules of threadallow.ts (1.0.43): a thread is a background session and a prompt nobody answers stalls it
  return { permissions: { deny: uniq([...THREAD_NEVER, ...(opts.extraDeny ?? [])]).filter(keep), allow: [...ALLOW_RULES] }, env: { ...THREAD_ENV } }
}

// the fragment merged into a settings object: deny lists united, allow lists united (only where the fragment has one), env merged
export function mergeSettings(base: any, f: ToolsSettings): any {
  const b = base && typeof base === 'object' && !Array.isArray(base) ? base : {}
  const perm = b.permissions && typeof b.permissions === 'object' && !Array.isArray(b.permissions) ? b.permissions : {}
  const deny = uniq([...(Array.isArray(perm.deny) ? perm.deny.filter((x: unknown) => typeof x === 'string') : []), ...f.permissions.deny])
  const allow = f.permissions.allow ? { allow: uniq([...(Array.isArray(perm.allow) ? perm.allow.filter((x: unknown) => typeof x === 'string') : []), ...f.permissions.allow]) } : {} // (the user's own entries first, kept)
  const env = { ...f.env, ...(b.env && typeof b.env === 'object' && !Array.isArray(b.env) ? b.env : {}) }
  return { ...b, permissions: { ...perm, ...allow, deny }, env, ...(f.enableAllProjectMcpServers === undefined || 'enableAllProjectMcpServers' in b ? {} : { enableAllProjectMcpServers: f.enableAllProjectMcpServers }) }
}

// the names the thread settings writer imports (threads.ts has its own threadSettings)
export const leanDeskSettings = deskSettings
export const leanThreadSettings = threadSettings

// the desk folder's settings.json with deskSettings() merged in (the doctor's fix step)
export async function mergeDeskSettingsFile(h: Host, path: string, opts: { connectors?: boolean } = {}): Promise<boolean> {
  let cur: unknown = {}
  if (await h.fs.exists(path)) {
    try {
      const t = String(await h.fs.read(path))
      cur = t.trim() ? JSON.parse(t) : {}
    } catch {
      return false
    }
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return false
  }
  await mkdirp(h, dirOf(path))
  const c: any = cur
  if (opts.connectors && c.env && typeof c.env === 'object' && String(c.env[CONNECTORS_ENV]).toLowerCase() === 'false') delete c.env[CONNECTORS_ENV] // desk.connectors true: the "false" lean-agent wrote earlier goes
  const merged = mergeSettings(cur, deskSettings(opts))
  merged.permissions.deny = merged.permissions.deny.filter((x: string) => !DESK_MOD_TOOLS.includes(x) && !DESK_PLAN_TOOLS.includes(x)) // an older file denied SendMessage (the mod's direct delivery needs it) and, until 1.0.38, the plan tools (the app's instructions require them)
  await atomicWrite(h, path, JSON.stringify(merged, null, 2) + '\n')
  return true
}
