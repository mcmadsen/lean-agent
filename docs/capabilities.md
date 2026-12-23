# Capabilities that must keep working

Releases 1.0.29 to 1.0.39 came in eleven days with a dozen changes each, and features the user relies on (the MCP servers in a thread among them) broke without a spec noticing: the mod's specs run against a fake host, and nothing asked "can a thread that requests a connector reach it?". This page is the answer in three parts:

1. a **registry** of what the user relies on, each with checks that run (`plugins/lean-agent/capabilities.json`),
2. a table of **removals**: everything the mod takes out of a session by env, deny rule or deferral, each naming the capability it costs (`hooks/removals.ts`),
3. a **release check** that runs both before a release (`node scripts/release-check.mjs`, [docs/release.md](release.md)).

## The registry

`plugins/lean-agent/capabilities.json`:

```json
{ "version": 1, "capabilities": [ {
  "id": "mcp-thread-connector",
  "title": "A thread can reach a claude.ai connector it requested",
  "area": "mcp",
  "why": "one line: what the user loses when it breaks",
  "owner": ["hooks/leantools.ts", "hooks/threads.ts"],
  "severity": "must",
  "checks": [
    { "kind": "spec", "file": "mcpscope.test.ts", "name": "start and resume spawn the thread with the connectors switch true" },
    { "kind": "selftest", "id": "thread-mcp" },
    { "kind": "manual", "steps": "what to do by hand, when no script can" }
  ] } ] }
```

| field | rule |
|---|---|
| `id` | unique, lower-case words joined by `-`; the name a CHANGELOG uses |
| `area` | `desk`, `thread`, `review`, `pr`, `deliver`, `mcp`, `pane`, `memory`, `budget`, `worktrees`, `feedback`, `setup` |
| `why` | one line, 20 to 240 characters |
| `owner` | files that implement it (relative to `plugins/lean-agent` or the repo root); each must exist |
| `severity` | `must` (a release that breaks it does not ship) or `should` |
| `checks` | at least one. `spec`: a file of `hooks/` (a `*.test.ts`, `*.test.tsx`, or `*.test.sh`) and `name`, a part (at least 12 characters) of a test title in that file (of the file's text for a `.sh`). `selftest`: an id of the runtime selftest (`selftest-ids.json`, `thread-mcp:<server>` names a probed server). `manual`: steps for what no script can see |

A `must` capability needs at least one `spec` or `selftest`: manual steps alone are not a check.

`node scripts/capabilities.mjs` (also run by `node scripts/release-check.mjs` and the CI plugin job) fails when an entry is malformed, an id repeats, an entry has no check, a spec file or test name does not exist, an owner file is gone, a selftest id is unknown, the generated copy or the tables below are stale, or the registry is smaller than `capabilities.floor.json`. `hooks/capabilities.test.ts` runs the shape rules inside the mod's own spec run (a spec cannot read the JSON file, so `hooks/capabilitydata.ts` is the generated copy: `node scripts/capabilities.mjs --write` writes it and raises the floor).

### Removing or renaming a capability

A capability is removed on purpose, never by accident: lower `plugins/lean-agent/capabilities.floor.json` by hand and name each removed id in the CHANGELOG as `Removed capability: <id>`, with the reason. A rename keeps the count (a rename in the CHANGELOG as `Renamed capability: <old> -> <new>`). Adding one is `node scripts/capabilities.mjs --write` after the edit.

### Adding a spec to a capability

Name the real test: a part of its title, as written in the `test('...')` call. Renaming a spec then fails the registry check until the entry follows, so a spec cannot be deleted or reworded without the capability it protects being looked at.

<!-- capabilities:start -->

#### desk (18)

| id | what | severity | checks |
|---|---|---|---|
| `desk-tools-present` | The desk has its lean_* tools and the app's own tools | must | 3 specs · selftest desk-tools |
| `desk-guard-refuses-code` | The desk guard refuses reading and changing code | must | 2 specs |
| `desk-static-baseline` | The desk keeps a read-only limit when the app drops the mod | must | 2 specs · selftest desk-baseline |
| `desk-no-prompt-for-own-state` | The desk looks at lean-agent's own state (inbox rows, handoff notes, reports) without a permission prompt | must | 6 specs · selftest desk-no-read-prompt |
| `desk-restart-continue` | Restart desk and the "." continue | must | 3 specs |
| `desk-error-boundary` | A failing hook is recorded and never takes the desk down | should | 2 specs |
| `desk-heartbeat` | The mod writes its heartbeat | should | 1 spec · selftest heartbeat |
| `approvals-exact-labels` | Approvals use the exact labels, once, and refuse anything else | must | 3 specs |
| `effort-defaults` | The desk defaults to medium effort and the reviewer's effort is the user's choice | should | 4 specs |
| `desk-never-slow` | The desk never slows down: heavy work runs as a background job, not in a hook, tool call or timer | must | 7 specs · selftest node-version |
| `jobs-node-checked` | Jobs and the schedule runner start a node that is new enough, or fail at once naming it | must | 4 specs |
| `desk-recent-table` | The desk ends a reply with a compact table of recent threads and their deliveries (built by the mod) when there is news, and never repeats it | must | 10 specs |
| `desk-handlers-fast` | Every desk handler stays inside its budget: session.start 300 ms, ui.render 50 ms, a timer tick 100 ms, a desk tool call 500 ms; heavy work is a job | must | 17 specs |
| `approve-all-window` | The user can approve the routine remote writes of all threads for x minutes, and nobody else can | must | 9 specs |
| `revoke-all-approvals` | The user can see and revoke every approval that lets something happen without a question, in one order | must | 11 specs |
| `overview-command` | The user can list what the pane displays as plain tables in chat, built by script from the pane's own view | must | 8 specs |
| `split-warning-no-false-alarm` | The "split this task" warning does not fire on logs, dependency files or a brief that only lists or removes, and names its 3 biggest contributors | must | 3 specs |
| `security-brief-hint-and-flag-stop` | A security-verification brief without context or scope gets one advice line (never a block); a thread stopped by a safeguard flag is named so in its alert and not nudged | should | 3 specs |

#### thread (16)

| id | what | severity | checks |
|---|---|---|---|
| `thread-report-roundtrip` | A thread starts, works and ends with lean_report | must | 8 specs · selftest thread-probe |
| `thread-resume-exact` | A resume carries the session id and no other flag | must | 10 specs |
| `thread-env-no-desk-inherit` | A thread does not inherit desk-only settings | must | 3 specs · selftest thread-env · manual |
| `thread-handover` | The handover carries what the next session needs | must | 3 specs |
| `thread-stuck-restart` | A stuck or over-limit thread is restarted with its handover | must | 3 specs |
| `thread-message-states` | A message to a thread is queued, delivered or read, and says which | must | 2 specs · selftest message-state |
| `thread-keep-going` | A thread that announces a next step is continued | should | 4 specs |
| `thread-orchestrated-start` | A new thread starts with the right model, folder and brief | must | 3 specs |
| `thread-no-direct-questions` | Threads and workers never ask the user directly | should | 2 specs |
| `ci-wait` | lean_run ci waits for a running build inside the tool | must | 3 specs |
| `remote-write-outcome-to-thread` | A thread is told the outcome (id, url, status) of every remote write that is sent | must | 3 specs |
| `thread-no-permission-prompt` | A thread never sits on a permission prompt for a read-only command | must | 7 specs · selftest thread-permission |
| `waiting-report-not-forwarded` | A thread's report that only says it still waits is held (one per 30 minutes goes through); a fact, question, state change, blocked, done or error always does | must | 3 specs |
| `first-request-ceiling` | The lean-agent part of a thread's first request (tool schemas, guide, skills and agent listing) stays under a measured ceiling | must | 2 specs |
| `adopted-scripts-visible-and-counted` | An adopted script run through lean_run is counted, its rule line is never dropped silently, a thread is told it exists, and an update with only already accepted reasons is a refresh | must | 7 specs |
| `thread-no-leftover-remote-session` | A thread session does not register as a Remote Control session unless threads.remoteControl is on, and the ones that exist are named | must | 4 specs |

#### review (11)

| id | what | severity | checks |
|---|---|---|---|
| `push-gate-needs-high-review` | The push gate opens only for a green review at high effort on sonnet or better | must | 5 specs |
| `review-asked-model-effort` | A reviewer model and effort the user asks for run exactly as asked, or the review says why not | must | 5 specs |
| `push-gate-delta-chain` | The push gate takes a delta review only as a gap-free chain from a whole-range green of the same merge base | must | 3 specs |
| `review-one-plan` | A big review asks the user once: one plan with range, areas, passes, tokens and restarts | should | 2 specs |
| `review-prepare-record` | A review is prepared, recorded and saved per pass | must | 3 specs |
| `review-push-gate` | git push needs a signed green review for the pushed commit | must | 4 specs |
| `approvals-one-path` | One approval, one path: the remote branch the user saw, one question for sha + branch + no-green-review, a shared worktree pushable, a held send never twice or reported unsent after it went out | must | 9 specs |
| `review-report-gate` | A reviewer that ends without a report is not accepted as a review | must | 3 specs |
| `learn-from-prs` | Learn from PRs learns the user's own 5 newest merged PRs once; no approve-all for review comments | must | 6 specs |
| `review-prs-owner-filter` | review-learn reads the owner's own PRs and says which filter it applied | must | 5 specs |
| `review-lessons` | Review lessons are learned and offered to the next review | should | 3 specs |

#### pr (9)

| id | what | severity | checks |
|---|---|---|---|
| `forge-writes-via-actions` | Forge writes go only through desk actions | must | 3 specs · selftest forge |
| `ado-work-item-writes` | Azure DevOps work items: create, update and link through actions | must | 4 specs |
| `pr-comments-batch-vote` | PR comments go as one batch with one vote | must | 3 specs |
| `pr-guide-checks` | PR title, template and work item are checked before opening | should | 2 specs |
| `approvals-standing` | A standing approval covers one PR or work item and ends with it | must | 4 specs |
| `review-vote-on-others-pr` | A review thread can request an approve vote on someone else's PR | must | 6 specs |
| `pr-check-desk-report` | A pressed Check PR / Check / Check PRs sends ONE report to the desk, queued while the desk is busy; other checks send none and the report never counts as the user's words | must | 5 specs |
| `pipeline-run-action` | A thread can queue a pipeline run through a typed desk action | should | 5 specs |
| `ado-commit-links` | A bare commit hash in Azure DevOps PR text becomes a link to the commit | must | 3 specs |

#### deliver (4)

| id | what | severity | checks |
|---|---|---|---|
| `deliver-new` | deliver copies a thread's file to the user's folder | must | 2 specs · selftest deliver |
| `deliver-identical` | deliver of an identical file says so and copies nothing | must | 1 spec |
| `deliver-overwrite` | deliver never overwrites a different file without the user's choice | must | 2 specs |
| `deliver-standing-rule` | A standing deliver rule passes an unedited target and asks about an edited one | should | 2 specs |

#### mcp (8)

| id | what | severity | checks |
|---|---|---|---|
| `mcp-thread-server` | A thread can reach the MCP server it requested | must | 3 specs · selftest thread-mcp · manual |
| `mcp-thread-connector` | A thread can reach a claude.ai connector it requested | must | 3 specs · selftest thread-mcp · manual |
| `thread-connectors-opt-in` | A thread that requests a connector gets it; a thread that does not pays nothing for connectors | must | 11 specs · selftest thread-env, thread-probe · manual |
| `mcp-allow-worker` | A worker reaches a server only through allow-mcp | must | 4 specs |
| `mcp-write-grant-by-user` | A worker's MCP write needs the user's Allow, recorded by the desk | must | 11 specs |
| `mcp-desk-refused` | The desk refuses an MCP tool with the reason and the way | should | 1 spec |
| `mcp-env-variable` | A missing MCP server variable is reported and can be set | should | 1 spec |
| `mcp-local-mirror` | A project-local MCP server is mirrored into the thread, never with a secret | should | 2 specs |

#### pane (5)

| id | what | severity | checks |
|---|---|---|---|
| `pane-opens` | The pane opens beside the chat and shows the session cards | must | 2 specs · selftest pane |
| `pane-late-load` | The pane opens when the app loads the mod after the session started | must | 1 spec |
| `pane-cheap-refresh` | The pane refresh runs no git, du or claude call | must | 2 specs |
| `pane-thread-cards` | Each thread has its own pane with state, diff and last report | should | 2 specs |
| `pr-check-from-overview` | A thread card shows its PR as a link and a Check PR button: a read-only check (comments, pipeline failures, conflicts, state) that runs as a job and never on the render path or a timer | must | 17 specs |

#### memory (2)

| id | what | severity | checks |
|---|---|---|---|
| `memory-capture-harness` | Memory capture never stores the harness's own text | must | 3 specs · selftest memory |
| `memory-index` | The memory index is ranked and bounded | should | 2 specs |

#### budget (5)

| id | what | severity | checks |
|---|---|---|---|
| `budget-window-caps` | Token caps per 5 h window warn at 80 % and 100 % | must | 3 specs |
| `budget-weekly-cap` | The 7-day cap is read and shown next to the 5 h window | should | 2 specs |
| `budget-usage-display` | Token usage is counted with the plan's weights and shown by model, agent and thread | should | 5 specs |
| `budget-short-view` | /lean-agent:budget show is a short view: 12 lines, one time zone, the desk named desk, both windows, the top 5 threads and a 7 d pace line | must | 3 specs |
| `budget-attribution-summary` | lean_doctor summary answers "what is using my budget" in one view of 14 lines at most: the answer first, the top 5 threads split into main, workers, readers and reviewers, who triggered the reviewers, a PR across threads, a share warning once a day | must | 8 specs |

#### worktrees (3)

| id | what | severity | checks |
|---|---|---|---|
| `worktree-create-adopt` | Worktrees are created and adopted under one registry | must | 2 specs · selftest worktree-registry |
| `worktree-prune` | Worktree prune removes only clean, merged worktrees of closed threads | must | 2 specs |
| `worktree-bounded` | Worktree analysis is bounded, cached and timed out | must | 2 specs |

#### feedback (2)

| id | what | severity | checks |
|---|---|---|---|
| `feedback-export` | Feedback export writes an anonymised file | must | 3 specs |
| `feedback-drafts` | Feedback drafts carry their version and say when they are old | should | 2 specs |

#### setup (6)

| id | what | severity | checks |
|---|---|---|---|
| `setup-first-run` | Set up and Open desk on a fresh install | must | 3 specs · selftest login |
| `doctor-check-fix` | lean_doctor check reports and fix repairs | must | 3 specs |
| `diagnose-script` | The plain-node diagnose script names one verdict | must | 5 specs · selftest diagnose |
| `plugin-update-path` | claude plugin update lean-agent reaches a running desk and its threads | must | 2 specs · selftest plugin |
| `cleanup-auto` | Automatic cleanup of ~/.lean-agent removes only what is safe | must | 3 specs · selftest disk |
| `config-validate` | lean_config lists, sets and validates settings | must | 3 specs · selftest config |

<!-- capabilities:end -->

## Removals

A removal is something the mod takes out of a session so that session does not pay for it in tokens, or does not do it at all. Each is a feature somebody may rely on, so each is declared in `plugins/lean-agent/hooks/removals.ts` (`REMOVALS`: what, for desk / thread / lite, why, which capability it costs, since which release) and `hooks/removals.test.ts` fails when:

- a key of `DESK_ENV` or `THREAD_ENV` (`hooks/leantools.ts`), a deny rule of the desk or of a thread (`BUILTIN_TOOLS` minus what the desk may call, `THREAD_NEVER`), a key of the desk's settings fragment or an entry of the static baseline (`hooks/deskbaseline.ts`) has no declared removal for that session,
- an entry names a key the code no longer has, or a capability that is not in the registry,
- a desk-only env key reaches what a thread's start receives (its settings env and its `--settings` flag), or a key both sides set with different values is not named by the flag. The engine reads some switches from the process environment first, and a thread is started by the desk's process: that is how the desk's `ENABLE_CLAUDEAI_MCP_SERVERS=false` made connectors unreachable in threads until 1.0.39.

"In a thread" says what a thread's start does with the desk's value: `overridden` (the thread has its own and the flag carries it), `same`, or `inherited` (desk-only: declared, so it is a decision and not an accident). **Known gap:** `inherited` is a declaration, not a fix. Whether the process environment really carries these four switches (no Explore / Plan agents, no bundled skills, no git instructions, no advisor) into a thread was verified live only for the connectors switch; the manual check of `thread-env-no-desk-inherit` is how to look, and the way to undo one is a value in `THREAD_ENV` and `THREAD_SPAWN_ENV`. The `since` column is the release whose CHANGELOG first names the removal (1.0.15 is the first release with `leantools.ts`).

<!-- removals:start -->

| id | for | what is removed | why | capability it costs | since | in a thread |
|---|---|---|---|---|---|---|
| `desk-connectors-off` | desk | the account's claude.ai connectors (ENABLE_CLAUDEAI_MCP_SERVERS=false in the desk's settings env; config desk.connectors true leaves it out). Desk only: a thread is false too unless its start asked for a connector (its start flag then says true: thread-connectors-opt-in), and never forced on against the user's own settings | the desk calls no connector; their tool schemas are tokens on every desk request | `mcp-thread-connector` | 1.0.15 | same |
| `desk-cron-off` | desk | the engine's cron tools (CLAUDE_CODE_DISABLE_CRON) | the desk schedules nothing itself; lean-agent has its own timers | `desk-tools-present` | 1.0.15 | same |
| `desk-explore-plan-agents-off` | desk | the Explore and Plan subagents (CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS) | the desk starts no subagent; two agent entries less in every request | `desk-tools-present` | 1.0.15 | inherited |
| `desk-bundled-skills-off` | desk | the engine's bundled skills (CLAUDE_CODE_DISABLE_BUNDLED_SKILLS) | the desk lists only lean-agent's skills (skilltrim.ts); the bundled ones are text it never reads | `desk-tools-present` | 1.0.15 | inherited |
| `desk-git-instructions-off` | desk | the engine's git instruction text (CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS) | the desk runs no commit or push (a thread does) | `desk-tools-present` | 1.0.15 | inherited |
| `desk-auto-memory-off` | desk | the engine's auto memory (CLAUDE_CODE_DISABLE_AUTO_MEMORY) | lean-agent's own memory (memory.ts) replaces it | `memory-index` | 1.0.15 | same |
| `desk-advisor-tool-off` | desk | the engine's advisor tool (CLAUDE_CODE_DISABLE_ADVISOR_TOOL) | the desk is a router; the advisor schema is tokens on every request | `desk-tools-present` | 1.0.15 | inherited |
| `desk-builtin-tools-denied` | desk | every built-in tool strict mode cannot allow, as a deny rule in the desk folder settings.json (Agent, Task, Edit, Write, WebFetch, Monitor, ...) | a deny rule takes the tool out of the tool list; a refusal at call time would leave its schema in every request | `desk-guard-refuses-code` | 1.0.15 |  |
| `desk-project-mcp-off` | desk | project MCP servers (enableAllProjectMcpServers: false in the desk's settings) | the desk opens in lean-agent's own folder and calls no project server | `mcp-desk-refused` | 1.0.15 |  |
| `desk-baseline-no-edit` | desk | Edit, Write and NotebookEdit denied in the desk folder's own project settings (the static baseline) | the guard is the mod; when the app drops the mod mid-session the desk must still not change a file | `desk-static-baseline` | 1.0.39 |  |
| `desk-baseline-ask-bash` | desk | Bash asks the user in the desk folder settings (config desk.baselineAsk, default true) | a shell command needs the user's yes whenever the guard is not there to judge it | `desk-static-baseline` | 1.0.39 |  |
| `desk-guard-mcp-refused` | desk | any MCP tool call of the desk that is not lean-agent's own or an allowed app server (mcp__ccd_*) is refused by the desk guard | the desk routes; a server call is thread work (guard.ts deskDenial, DESK_APP_TOOLS) | `mcp-desk-refused` | 1.0.15 |  |
| `thread-connectors-opt-in` | thread | ENABLE_CLAUDEAI_MCP_SERVERS=false in the thread settings and in the thread start (--settings) unless the thread asks for a claude.ai connector (its project profile.mcp, its needs, an allow-mcp line of its brief; config threads.connectors auto): then true. Per thread since 1.0.43 (1.0.39 to 1.0.42: true for every thread) | a connector's deferred tool-name list is in the context of every request of a session that has connectors on (docs/mcp.md has the sizes); only a thread that asks for one pays for it. The engine reads the variable from the process environment first, so the start flag names it either way | `thread-connectors-opt-in` | 1.0.43 |  |
| `thread-cron-off` | thread | the engine's cron tools in a thread (CLAUDE_CODE_DISABLE_CRON) | a thread schedules nothing; its timers are the desk's | `thread-report-roundtrip` | 1.0.15 |  |
| `thread-bundled-api-skills-off` | thread | the claude-api and claude-code bundled skills in a thread (CLAUDE_CODE_DISABLE_CLAUDE_API_SKILL, CLAUDE_CODE_DISABLE_CLAUDE_CODE_SKILL) | two long skill descriptions in every thread's skill listing | `thread-report-roundtrip` | 1.0.15 |  |
| `thread-auto-memory-off` | thread | the engine's auto memory in a thread (CLAUDE_CODE_DISABLE_AUTO_MEMORY) | a thread's memory is lean-agent's own (memory.ts) | `memory-index` | 1.0.15 |  |
| `thread-builtin-tools-denied` | thread | the built-in tools a thread never calls, as deny rules in its settings.json (THREAD_NEVER: plan, cron, task, connector-suggestion, design tools) | every tool schema is on every request of the thread; a project's listed MCP server is never denied | `thread-report-roundtrip` | 1.0.15 |  |
| `thread-mcp-outside-profile-deferred` | thread | MCP servers outside the project's profile are deferred in a thread (still found by ToolSearch), never removed | their tool schemas are tokens on every request; a worker is granted one per job with allow-mcp | `mcp-thread-server` | 1.0.20 |  |
| `thread-worker-mcp-opt-in` | thread | a worker (lean-agent subagent) reaches an MCP server only when the brief says allow-mcp: <server> (read-only tools; allow-mcp-write for writes) | a subagent must not reach a server nobody asked for | `mcp-allow-worker` | 1.0.15 |  |
| `lite-thread-plugins-none` | lite | a thread loads only the lean-agent plugin (config threads.plugins, default none; "all" or a list adds more) | every other plugin's skills and tools are tokens on every thread request | `thread-report-roundtrip` | 1.0.20 |  |
| `lite-thread-skills-lean` | lite | a thread's skills listing keeps lean-agent's skills only (config threads.skills, default lean) | the engine lists every skill of every plugin in every request | `thread-report-roundtrip` | 1.0.20 |  |
| `lite-first-request` | lite | a thread started as haiku / low with a one-step brief gets a lite first request (config threads.liteSetup, default true) | a one-step job needs no orchestration text | `thread-report-roundtrip` | 1.0.32 |  |

<!-- removals:end -->

Adding a removal: add the key to the code and an entry (or a key in an existing entry) to `removals.ts`, in the same change; then `node scripts/capabilities.mjs --write` rewrites the table above.
