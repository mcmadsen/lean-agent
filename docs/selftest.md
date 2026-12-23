# The runtime selftest

The specs run on a fake host. They cannot tell you that, on **your** machine, after an update, a connector is still reachable from a thread, the login is
valid, the mod is loaded or a file still reaches your Downloads folder. The selftest checks those things for real, reads only, and says in one line each what
is wrong and what to do next.

**1.0.41:** the selftest runs as a [background job](jobs.md): the desk starts it and answers at once; the checks and the wait for the probe thread's answer (5 minutes at most) happen in the
job process, not in a desk timer. "show job" shows the result.

```
selftest: 14 ok, 1 fail (connector Acme in threads), 2 skipped
FAIL thread-mcp:Acme: connector Acme has no tools in a thread (the thread saw ENABLE_CLAUDEAI_MCP_SERVERS=false; claude mcp list: not listed). Next: lean_doctor mcp shows where Acme is configured ...
SKIP forge: no project has a GitHub or Azure DevOps origin to check
```

## How to run it

| How | What happens |
|---|---|
| Type **run the selftest** in the desk (`lean_doctor selftest`) | Every check, at most 10 s per check and 60 s in all. Failures and skips are listed with their next step; `name: all` lists the passes too. |
| By itself, once per version | The first desk start of a version that differs from `~/.lean-agent/selftest.json` waits 2 minutes and for an idle desk (never in a turn), then runs once. Config `selftest.auto` (default on). |
| `node plugins/lean-agent/scripts/selftest.mjs` in a terminal | Only the checks that need no mod (login, plugin, node-version, forge, disk, diagnose). The others show as SKIP. It writes no file; `--json` prints the items. Exit code 1 when a check failed. |
| `lean_doctor check` | One row: `ok selftest: 14 ok`, `FIX selftest: ... 1 fail (...)`, or the grey note `selftest not run for 1.0.40: type "run the selftest"`. It only reads `selftest.json`. |

Never from the pane's refresh and never from a hook on the hot path. A failure is **one** desk notice at the next turn and a Health FIX row; nothing is blocked.

The result is `~/.lean-agent/selftest.json`: `version`, `ts`, `items` (id, PASS / FAIL / SKIP, reason, next step, milliseconds), the summary line and the probe state.

## What each check proves

| id | Proves | A failure means |
|---|---|---|
| `login` | `claude auth status` says logged in | Threads cannot call the model. Run `claude auth login` in a terminal. |
| `plugin` | lean-agent is installed, enabled, and the installed version equals the running code | The update is installed but an old mod is running (Restart desk), or the plugin is switched off. |
| `node-version` | `<node> --version` of the node the [background jobs](jobs.md#which-node-1063) start (config `jobs.node`, the PATH, nvm ...) is 22.6 or newer. 22.18 and newer run the mod's TypeScript with no flag; 22.6 to 22.17 work because the job script restarts itself with `--experimental-strip-types` | Worktree analysis, cleanup, the selftest and the feedback export cannot run. **Install Node 22.18 or newer.** SKIP with the same step when `node` is not found. `lean_doctor check` shows the same row, `node scripts/diagnose.mjs` the line `node: v22.x` |
| `heartbeat` | The hooks module of this session wrote a heartbeat in the last 3 minutes | The mod unloaded or hangs: `node scripts/diagnose.mjs` names the cause. |
| `desk-tools` | Every desk tool (`lean_thread`, `lean_doctor`, `lean_script`, `lean_config`, `lean_memory`) was registered in this session | Tools are missing in this desk: start a new desk session; see [desk-tools-missing.md](desk-tools-missing.md). |
| `desk-baseline` | The desk folder's settings keep Edit / Write / NotebookEdit denied (and Bash asking) even without the plugin | `lean_doctor fix` writes it. |
| `desk-no-read-prompt` | **1.0.45.** The desk reads its own state without a permission prompt: `~/.lean-agent` is an additional directory of the desk folder's settings (the Read tool needs no prompt there) and `lean_thread inbox` (the inbox rows and handoff notes, no shell) answers. Nothing widens the desk's Bash | `lean_doctor fix` adds the directory. |
| `pane` | The pane is registered for this session | `/lean-agent:pane`. |
| `thread-env` | **1.0.43:** the connectors switch is per thread, so the row builds the START of three threads with the functions the real start uses (the connectors decision of `connectors.ts`, the settings fragment, the spawn argv) and compares what each carries with what it should: a thread that asks for **no connector** carries `ENABLE_CLAUDEAI_MCP_SERVERS=false`, a thread that asks for one (a made-up `claude_ai_Acme`) carries `true`, and the probe's own start carries `true` only when `selftest.mcp` or a project profile names a connector. (`threads.connectors` `on`: all three `true`; `off`: all three `false`.) A wrong value is a FAIL naming the thread and the cost: `false was due: it would carry the connectors' tool list in every request` / `true was due: it could not reach the connector it asked for`. No desk-only setting (`CLAUDE_CODE_DISABLE_*` of the desk) may be in a thread's settings. A desk-only key the desk's own process has is named in the row (a thread started from it may inherit it; the probe shows what a thread really sees), not failed. Your own `ENABLE_CLAUDEAI_MCP_SERVERS=false` is declared, never overridden. The PASS row says what it proves: `a thread's START carries ENABLE_CLAUDEAI_MCP_SERVERS=false for a thread that asks for no connector and true for one that does (the start settings; the probe proves what the thread sees)`. When the probe was skipped, blocked, silent, refused or over its cost cap the row says `start flags only: not proven in a live thread`. | A thread would pay for connectors it did not ask for, or lose the connector it asked for. `leantools.ts` `threadSpawn`, `connectors.ts`. A key a thread may share on purpose is declared in `declared` (selftest.ts `SHARED`). |
| `thread-probe` | **One real thread** (haiku, low, the lite start) started through the normal start path. It looks up each requested server with ONE `ToolSearch` (`max_results` 3, a second query only when the first found nothing), reads `ENABLE_CLAUDEAI_MCP_SERVERS` with `lean_run` (`printenv`), and ends with `lean_report done` and one `SELFTEST-PROBE` line. A script judges the answer: the env it saw must be what its own start carried (**1.0.43:** `true` when it asked for a connector, `false` when it did not). The row prints the usage tokens it used, the cap and the connectors probed. | The thread asked for a connector and saw connectors switched off (`connectors off in threads`), asked for none and saw them on (`connectors on in a thread that asked for none`), or reported without the answer line, or used more than `selftest.probeMaxTokens` (see below). **SKIP** (nothing was proven, and the row says why and what to do): `usage limit: ...` (wait for the reset, then "run the selftest"), `the thread guard refused <step>: "<its own text, 160 characters>"` (a bug of the probe brief: `lean_doctor export`, tell the desk), `the thread did not report in 5 minutes` (answer what waits in the pane, then "run the selftest"), `the thread reported blocked: "..."`. |
| `thread-permission` | **1.0.43.** The same probe thread makes ONE plain Bash call of the class a thread really makes: `rg -n -A1 PROBE <its folder>/brief.md` (the thread guard permits it; the allow rules of [thread-permissions.md](thread-permissions.md) cover it). PASS: it reported `"bash":"ok"`. | **FAIL** `a thread prompts for a read-only command: permission rules missing (<command>)`: the probe thread sat on a permission prompt for a Bash command for 20 s (its own mod recorded it, `permission-wait.json`). `lean_doctor fix` writes the rules into live thread folders; `lean_thread allow-rule tN <class>` for one. **SKIP**: the thread said the call did not run as asked, or did not say. The step is within the probe's 12 calls (so at most 4 servers are probed) and its token cap. |
| `thread-mcp:<name>` | Each requested server or connector has at least one tool of its own in the thread (a tool of another server does not count). The row names the count it saw (at most 3, never a list) and the first tool; `found after the second query` when the name query alone found nothing | `no tools found for <name>: not connected for threads (lean_doctor mcp shows the scope; ...)`: the row also names the env value the thread saw, the line of `claude mcp list` and the scope hint of `lean_doctor mcp`. |
| `deliver` | The real deliver code path in a temp home: it asks, copies after the answer, records the delivery, and an identical second deliver is "already delivered". The temp folder is removed. | Delivering files to your folders would not work. Your own folders and ledgers are never touched. |
| `worktree-registry` | `worktrees.json` reads, and the bounded analysis (at most 40 entries, a time limit per git call) returns in time | The registry is damaged, or git is slow. `lean_doctor fix`. |
| `memory` | A desk item marked `selftest` is written, read back and retired (one retired item stays in `memory/items.json`; it is never injected anywhere) | The memory store is not writable. |
| `config` | `config.json` has no invalid key | `lean_config validate`. |
| `forge` | `gh auth status` / `az account get-access-token` (read-only) for the forge of a project's origin, with the Azure token expiry named; skipped when no project uses that forge | `gh auth login` / `az login`. |
| `message-state` | A message sent to the probe thread went queued -> delivered (-> consumed) | Messages to running threads are not delivered. Only runs with the probe. |
| `disk` | `~/.lean-agent` and the worktrees against `worktrees.warnGB`, from the cached `space.json` (nothing is measured here) | `lean_doctor worktrees`, `lean_doctor cleanup`. |
| `diagnose` | `scripts/diagnose.mjs` finds no cause of trouble (`NO-CAUSE-FOUND`). **1.0.43:** only records of **this session** written in the **last 60 minutes** count for `MOD-CRASHED`, `MOD-SLOW` and `MOD-BUSY`; older records are one `history:` line and never fail the selftest. The row says what it counted and the window: `[counted: this session's records since 2026-12-01 10:02 (the last 60 min): 0 errors, 0 slow hooks; history: 14 slow hooks before 2026-12-01 10:02, last: timer 10s #10 (first-turn watch): not counted]`. (The 1.0.42 selftest of a desk with 14 slow records of the 1.0.40 timers, fixed in 1.0.41, kept failing: `MOD-SLOW` never went away.) | The verdict and its next step are in the row, with the culprits named. A slow step that is still in the window is real: the handler it names is the one to look at (docs/timers.md, a timer; a `lean_doctor` action runs as a job since 1.0.41). |

## Cost

Everything is a script except `thread-probe`: one haiku thread at low effort, a few steps (one ToolSearch per server, one `lean_run printenv`, one report). It runs **once per
version**: a run by itself never repeats it, and your own run repeats it only when the earlier probe of this version did not pass. The probe's usage tokens
(what the mod already records for the thread) are named in the `thread-probe` row. `selftest.threadProbe: false` skips it.

**Connectors and the cap (1.0.43).** The 1.0.42 probe on a machine with a monitoring connector and a few more used **44,875** usage tokens against the cap of 40,000: since 1.0.39 every thread had the
claude.ai connectors on, and a connector's tool-name list (hundreds of names for a monitoring server) is in every request of the thread ([docs/mcp.md](mcp.md) has the sizes, estimated: about
17,000 usage tokens over a 13-request probe for 665 names). The connectors are per thread now, so **the probe asks for connectors only when `selftest.mcp` or a project profile names one**; the cap follows what it asked for:

| the probe asks for | cap (`selftest.probeMaxTokens` not set) | the row says |
|---|---|---|
| no connector (the default: no `selftest.mcp`, no profile `mcp` list that names a connector) | **40,000** | `the probe used N tokens, cap 40000 (connectors probed: none)` |
| one or more connectors (their tool lists are in its context on every request) | **80,000** | `the probe used N tokens, cap 80000 (connectors probed: acme-metrics)` |

A number you set with `lean_config set selftest.probeMaxTokens <n>` is used for both. **The floor of the lite probe with connectors off** is the thread's first request (about 12,000 tokens, `node scripts/first-request.mjs`,
column 1) written to the cache once and read back on the 2 further requests of a probe with no server to look up (`lean_run printenv`, `lean_report`): about 20,000 usage tokens, **estimated from that table, not measured**
(no probe could be run where this was written; the real number is `probe.tokens` of `~/.lean-agent/selftest.json` after the first run of 1.0.43, and each server looked up adds a request of about 1,500 tokens plus the tool
schemas it returns). Under the old rule a probe of one server was 3 to 13 requests of 12,000 tokens plus the connector lists.

**The cost cap (1.0.42, `selftest.probeMaxTokens`, default 40000 usage tokens; 80000 when connectors are probed, 1.0.43).** The first probe (1.0.41) used 112003 usage tokens. Why: its brief was three numbered steps, so the probe
thread did not get the small ("lite") first request that a one-step haiku brief gets (the full thread guide and every tool schema, on every request); it asked for "the tool
names" of each server with no limit, so a server with hundreds of tools put them all into the thread's context, where every later call read them again; and nothing stopped it. Now the
brief is one short paragraph, and the mod starts the probe lite explicitly (whatever the server names say: a server called `github` would otherwise make the brief "not lite"). It asks for at most 3 tools per query (the count and the first name, never a list), allows 2 calls per server (at most 5 servers are probed) and 12 in all, no
sub-agents, and the selftest job reads the usage the mod records for the thread every 5 seconds: when it passes the cap before the thread has reported, the job stops it (`claude stop`, through
`lean_thread close`) and the row says `FAIL-COST: the probe used N tokens, cap M (connectors probed: <names, or none>): ...` (1.0.43; before: `... cap M: a server with a huge tool list? tell the desk`). A probe that reported but used more than the cap is a
FAIL-COST too (its server rows stay; the `thread-env` row then says "start flags only", because the probe is not counted as a clean proof). When the usage cannot be read the row says the cap was not enforced. Raise the cap with `lean_config set selftest.probeMaxTokens <n>` (at least 1000); a probe that passes under it names both numbers.

**Why the first probe was blocked (1.0.41).** Its step 2 was a plain Bash call, `echo $ENABLE_CLAUDEAI_MCP_SERVERS`. A thread's own Bash is limited by the execution model
(`orchestrate.ts`: a `$` is not a plain command), so the call was refused with "run tests and builds with lean_run ..."; the thread stopped instead of trying another way. The brief now
reads the value with `lean_run` (`printenv ENABLE_CLAUDEAI_MCP_SERVERS`, the thread's own route for running commands, which the guard lets through), never asks a thread for a Bash call, and
says: a refused call is retried through `lean_run`; if that refuses too the exact text goes into the report line (`refused`) and the other items are still answered. The spec
`selftestguard.test.ts` reads the brief, takes every tool and command it names and runs each through the real guard for a thread session: it fails the day a brief asks for something the guard refuses.

The probe thread appears in the pane for about a minute and is closed (and its session removed from `claude agents`; the desktop app may still show it, [threads.md](threads.md#rows-of-closed-threads-in-the-desktop-app-1070)) only after the job has read its answer, found it blocked, hit
the 5 minute limit or stopped it at the cap; then its folder is deleted. **A `lean_thread send` to the probe thread afterwards answers "no thread": that is expected**, the thread is gone on
purpose. When the probe did not pass (cost cap, blocked, refused, silent) `selftest.json` keeps `probeSession` (thread, session id, transcript path and why) until the next probe, so the
conversation can be read: the transcript lists every tool result and its size. Its done report reaches the desk like any report, so the desk may mention it once.

Which servers it asks about: the `mcp` lists of the projects' profiles plus config `selftest.mcp`.

## What it does not do

It does not repair anything and blocks nothing. The probe waits at most 5 minutes (starting its session may take up to 20 s, the one check allowed more than 10 s). A thread that cannot be closed keeps its folder and the row names it. The rows of the probe are
written when it finishes (`lean_doctor check` shows the finished selftest); until then the start row says which thread runs.

The checks and their specs: `hooks/selftest.ts`, `scripts/selftest-core.mjs`, `hooks/selftest.test.ts`. The ids are listed in `plugins/lean-agent/selftest-ids.json`.
