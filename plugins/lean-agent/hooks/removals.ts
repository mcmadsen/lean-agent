// What lean-agent REMOVES from a session (1.0.40): every env switch, deny rule, deferral and refusal list that takes something away from the desk, a
// thread or a lite thread, each with the reason, the capability it costs and the release that added it. A removal is a feature the user does not
// get any more: it is declared here or the contract spec (removals.test.ts) fails.
//
// This file is DATA with no import: scripts/capabilities.mjs reads it with Node (--experimental-strip-types) to write the table of
// docs/capabilities.md, and removals.test.ts compares it with what leantools.ts / deskbaseline.ts really write.
//
// keys (one per thing removed, checked against the code where the code exposes it):
//   env:<NAME>                  an engine switch in the session's env (leantools.ts DESK_ENV / THREAD_ENV)
//   deny:<Tool>                 a deny rule in settings.json (deskSettings() / THREAD_NEVER)
//   setting:<name>              another settings.json key (enableAllProjectMcpServers)
//   baseline-deny:<Tool> / baseline-ask:<Tool>   the desk folder's static baseline (deskbaseline.ts)
//   defer:<what>, guard:<what>  a deferral or a guard refusal (profile.ts, threadlean.ts, guard.ts): named, not enumerable from code
//
// `threads` (env removals of the desk only): what a thread's start does with the desk's value. The engine reads some switches from the PROCESS
// environment, and a thread is started by the desk's process (leantools.ts, the 1.0.39 connectors fix):
//   overridden   the thread has its own value (THREAD_ENV) and the spawn carries it (THREAD_SPAWN_ENV): checked by the spec
//   same         the thread wants the same value (a switch both sides set)
//   inherited    the key is desk-only and a thread that inherits the process environment would carry it: DECLARED here, never silent
export type Removal = {
  id: string
  what: string
  for: 'desk' | 'thread' | 'lite'
  reason: string
  capability: string // the id of the capabilities.json entry this costs (it must exist)
  since: string // the release whose CHANGELOG first names it (1.0.15 = the first release with leantools.ts)
  keys: string[]
  threads?: 'overridden' | 'same' | 'inherited'
}

export const REMOVALS: Removal[] = [
  {
    id: 'desk-connectors-off',
    what: "the account's claude.ai connectors (ENABLE_CLAUDEAI_MCP_SERVERS=false in the desk's settings env; config desk.connectors true leaves it out). Desk only: a thread is false too unless its start asked for a connector (its start flag then says true: thread-connectors-opt-in), and never forced on against the user's own settings",
    for: 'desk',
    reason: 'the desk calls no connector; their tool schemas are tokens on every desk request',
    capability: 'mcp-thread-connector',
    since: '1.0.15',
    keys: ['env:ENABLE_CLAUDEAI_MCP_SERVERS'],
    threads: 'same',
  },
  {
    id: 'desk-cron-off',
    what: "the engine's cron tools (CLAUDE_CODE_DISABLE_CRON)",
    for: 'desk',
    reason: 'the desk schedules nothing itself; lean-agent has its own timers',
    capability: 'desk-tools-present',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_CRON'],
    threads: 'same',
  },
  {
    id: 'desk-explore-plan-agents-off',
    what: 'the Explore and Plan subagents (CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS)',
    for: 'desk',
    reason: 'the desk starts no subagent; two agent entries less in every request',
    capability: 'desk-tools-present',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS'],
    threads: 'inherited',
  },
  {
    id: 'desk-bundled-skills-off',
    what: "the engine's bundled skills (CLAUDE_CODE_DISABLE_BUNDLED_SKILLS)",
    for: 'desk',
    reason: "the desk lists only lean-agent's skills (skilltrim.ts); the bundled ones are text it never reads",
    capability: 'desk-tools-present',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_BUNDLED_SKILLS'],
    threads: 'inherited',
  },
  {
    id: 'desk-git-instructions-off',
    what: "the engine's git instruction text (CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS)",
    for: 'desk',
    reason: 'the desk runs no commit or push (a thread does)',
    capability: 'desk-tools-present',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS'],
    threads: 'inherited',
  },
  {
    id: 'desk-auto-memory-off',
    what: "the engine's auto memory (CLAUDE_CODE_DISABLE_AUTO_MEMORY)",
    for: 'desk',
    reason: "lean-agent's own memory (memory.ts) replaces it",
    capability: 'memory-index',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_AUTO_MEMORY'],
    threads: 'same',
  },
  {
    id: 'desk-advisor-tool-off',
    what: "the engine's advisor tool (CLAUDE_CODE_DISABLE_ADVISOR_TOOL)",
    for: 'desk',
    reason: 'the desk is a router; the advisor schema is tokens on every request',
    capability: 'desk-tools-present',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_ADVISOR_TOOL'],
    threads: 'inherited',
  },
  {
    id: 'desk-builtin-tools-denied',
    what: 'every built-in tool strict mode cannot allow, as a deny rule in the desk folder settings.json (Agent, Task, Edit, Write, WebFetch, Monitor, ...)',
    for: 'desk',
    reason: 'a deny rule takes the tool out of the tool list; a refusal at call time would leave its schema in every request',
    capability: 'desk-guard-refuses-code',
    since: '1.0.15',
    // every deny rule of deskSettings(): BUILTIN_TOOLS minus what the desk may call (guard.ts DESK_TOOLS, SendMessage). A tool added to BUILTIN_TOOLS is denied
    // on the desk by default and must be named here (removals.test.ts), so adding one is a decision.
    keys: [
      'Agent', 'Task', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'EnterWorktree', 'ExitWorktree', 'Monitor', 'TaskCreate', 'TaskGet', 'TaskList',
      'TaskUpdate', 'TaskStop', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'PushNotification', 'ListAgents', 'SendUserFile', 'Workflow', 'Artifact',
      'ArtifactComments', 'ArtifactData', 'DesignSync', 'ListConnectors', 'ListPlugins', 'ListSkills', 'SearchMcpRegistry', 'SearchPlugins', 'SearchSkills',
      'SuggestConnectors', 'SuggestPluginInstall', 'SuggestSkills', 'ShowOnboardingRolePicker', 'ReportFindings', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'REPL',
    ].map(t => 'deny:' + t),
  },
  {
    id: 'desk-project-mcp-off',
    what: "project MCP servers (enableAllProjectMcpServers: false in the desk's settings)",
    for: 'desk',
    reason: "the desk opens in lean-agent's own folder and calls no project server",
    capability: 'mcp-desk-refused',
    since: '1.0.15',
    keys: ['setting:enableAllProjectMcpServers'],
  },
  {
    id: 'desk-baseline-no-edit',
    what: "Edit, Write and NotebookEdit denied in the desk folder's own project settings (the static baseline)",
    for: 'desk',
    reason: 'the guard is the mod; when the app drops the mod mid-session the desk must still not change a file',
    capability: 'desk-static-baseline',
    since: '1.0.39',
    keys: ['baseline-deny:Edit', 'baseline-deny:Write', 'baseline-deny:NotebookEdit'],
  },
  {
    id: 'desk-baseline-ask-bash',
    what: 'Bash asks the user in the desk folder settings (config desk.baselineAsk, default true)',
    for: 'desk',
    reason: 'a shell command needs the user\'s yes whenever the guard is not there to judge it',
    capability: 'desk-static-baseline',
    since: '1.0.39',
    keys: ['baseline-ask:Bash'],
  },
  {
    id: 'desk-guard-mcp-refused',
    what: 'any MCP tool call of the desk that is not lean-agent\'s own or an allowed app server (mcp__ccd_*) is refused by the desk guard',
    for: 'desk',
    reason: 'the desk routes; a server call is thread work (guard.ts deskDenial, DESK_APP_TOOLS)',
    capability: 'mcp-desk-refused',
    since: '1.0.15',
    keys: ['guard:desk-mcp'],
  },
  {
    id: 'thread-connectors-opt-in',
    what: 'ENABLE_CLAUDEAI_MCP_SERVERS=false in the thread settings and in the thread start (--settings) unless the thread asks for a claude.ai connector (its project profile.mcp, its needs, an allow-mcp line of its brief; config threads.connectors auto): then true. Per thread since 1.0.43 (1.0.39 to 1.0.42: true for every thread)',
    for: 'thread',
    reason: "a connector's deferred tool-name list is in the context of every request of a session that has connectors on (docs/mcp.md has the sizes); only a thread that asks for one pays for it. The engine reads the variable from the process environment first, so the start flag names it either way",
    capability: 'thread-connectors-opt-in',
    since: '1.0.43',
    keys: ['env:ENABLE_CLAUDEAI_MCP_SERVERS'],
  },
  {
    id: 'thread-cron-off',
    what: "the engine's cron tools in a thread (CLAUDE_CODE_DISABLE_CRON)",
    for: 'thread',
    reason: 'a thread schedules nothing; its timers are the desk\'s',
    capability: 'thread-report-roundtrip',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_CRON'],
  },
  {
    id: 'thread-bundled-api-skills-off',
    what: 'the claude-api and claude-code bundled skills in a thread (CLAUDE_CODE_DISABLE_CLAUDE_API_SKILL, CLAUDE_CODE_DISABLE_CLAUDE_CODE_SKILL)',
    for: 'thread',
    reason: "two long skill descriptions in every thread's skill listing",
    capability: 'thread-report-roundtrip',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_CLAUDE_API_SKILL', 'env:CLAUDE_CODE_DISABLE_CLAUDE_CODE_SKILL'],
  },
  {
    id: 'thread-auto-memory-off',
    what: "the engine's auto memory in a thread (CLAUDE_CODE_DISABLE_AUTO_MEMORY)",
    for: 'thread',
    reason: "a thread's memory is lean-agent's own (memory.ts)",
    capability: 'memory-index',
    since: '1.0.15',
    keys: ['env:CLAUDE_CODE_DISABLE_AUTO_MEMORY'],
  },
  {
    id: 'thread-builtin-tools-denied',
    what: 'the built-in tools a thread never calls, as deny rules in its settings.json (THREAD_NEVER: plan, cron, task, connector-suggestion, design tools)',
    for: 'thread',
    reason: 'every tool schema is on every request of the thread; a project\'s listed MCP server is never denied',
    capability: 'thread-report-roundtrip',
    since: '1.0.15',
    // every entry of leantools.ts THREAD_NEVER (a tool added there must be named here: removals.test.ts)
    keys: [
      'NotebookEdit', 'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'PushNotification',
      'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'ShowOnboardingRolePicker', 'SuggestConnectors', 'SuggestPluginInstall', 'SuggestSkills',
      'SearchMcpRegistry', 'SearchPlugins', 'SearchSkills', 'ListConnectors', 'ListPlugins', 'ListSkills', 'DesignSync',
    ].map(t => 'deny:' + t),
  },
  {
    id: 'thread-mcp-outside-profile-deferred',
    what: "MCP servers outside the project's profile are deferred in a thread (still found by ToolSearch), never removed",
    for: 'thread',
    reason: 'their tool schemas are tokens on every request; a worker is granted one per job with allow-mcp',
    capability: 'mcp-thread-server',
    since: '1.0.20',
    keys: ['defer:thread-mcp-outside-profile'],
  },
  {
    id: 'thread-worker-mcp-opt-in',
    what: 'a worker (lean-agent subagent) reaches an MCP server only when the brief says allow-mcp: <server> (read-only tools; allow-mcp-write for writes)',
    for: 'thread',
    reason: 'a subagent must not reach a server nobody asked for',
    capability: 'mcp-allow-worker',
    since: '1.0.15',
    keys: ['guard:worker-mcp-allow-only'],
  },
  {
    id: 'lite-thread-plugins-none',
    what: "a thread loads only the lean-agent plugin (config threads.plugins, default none; \"all\" or a list adds more)",
    for: 'lite',
    reason: "every other plugin's skills and tools are tokens on every thread request",
    capability: 'thread-report-roundtrip',
    since: '1.0.20',
    keys: ['defer:thread-plugins'],
  },
  {
    id: 'lite-thread-skills-lean',
    what: "a thread's skills listing keeps lean-agent's skills only (config threads.skills, default lean)",
    for: 'lite',
    reason: 'the engine lists every skill of every plugin in every request',
    capability: 'thread-report-roundtrip',
    since: '1.0.20',
    keys: ['defer:thread-skills'],
  },
  {
    id: 'lite-first-request',
    what: 'a thread started as haiku / low with a one-step brief gets a lite first request (config threads.liteSetup, default true)',
    for: 'lite',
    reason: 'a one-step job needs no orchestration text',
    capability: 'thread-report-roundtrip',
    since: '1.0.32',
    keys: ['defer:thread-lite-first-request'],
  },
]
