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
| `node-version` | `node --version` (the `node` the [background jobs](jobs.md) start through the PATH) is 22.6 or newer. 22.18 and newer run the mod's TypeScript with no flag; 22.6 to 22.17 work because the job script restarts itself with `--experimental-strip-types` | Worktree analysis, cleanup, the selftest and the feedback export cannot run. **Install Node 22.18 or newer.** SKIP with the same step when `node` is not found. `lean_doctor check` shows the same row, `node scripts/diagnose.mjs` the line `node: v22.x` |
| `heartbeat` | The hooks module of this session wrote a heartbeat in the last 3 minutes | The mod unloaded or hangs: `node scripts/diagnose.mjs` names the cause. |
| `desk-tools` | Every desk tool (`lean_thread`, `lean_doctor`, `lean_script`, `lean_config`, `lean_memory`) was registered in this session | Tools are missing in this desk: start a new desk session; see [desk-tools-missing.md](desk-tools-missing.md). |
| `desk-baseline` | The desk folder's settings keep Edit / Write / NotebookEdit denied (and Bash asking) even without the plugin | `lean_doctor fix` writes it. |
| `pane` | The pane is registered for this session | `/lean-agent:pane`. |
| `thread-env` | The env a thread's start carries (the function the spawn uses) holds `ENABLE_CLAUDEAI_MCP_SERVERS=true` and none of the desk-only settings (`CLAUDE_CODE_DISABLE_*` of the desk, connectors `false`) in a thread's settings. A desk-only key the desk's own process has is named in the row (a thread started from it may inherit it; the probe shows what a thread really sees), not failed. Your own `ENABLE_CLAUDEAI_MCP_SERVERS=false` is declared, never overridden. | A thread would lose connectors or skills the desk does without. `leantools.ts` `DESK_ENV` / `threadSpawn`. A key a thread may share on purpose is declared in `declared` (selftest.ts `SHARED`). |
| `thread-probe` | **One real thread** (haiku, low) started through the normal start path, asked to list the tools of each requested server, the value of `ENABLE_CLAUDEAI_MCP_SERVERS` it sees, and to call `lean_report done` with them. A script judges the answer. | The thread saw connectors switched off, or reported without the answer line. No report in 5 minutes, or a blocked thread (usage limit, a waiting question), is a SKIP: nothing was proven. |
| `thread-mcp:<name>` | Each requested server or connector has at least one tool of its own in the thread (a tool of another server does not count) | The server is not visible in threads. The row names the env value the thread saw, the line of `claude mcp list` and the scope hint of `lean_doctor mcp`. |
| `deliver` | The real deliver code path in a temp home: it asks, copies after the answer, records the delivery, and an identical second deliver is "already delivered". The temp folder is removed. | Delivering files to your folders would not work. Your own folders and ledgers are never touched. |
| `worktree-registry` | `worktrees.json` reads, and the bounded analysis (at most 40 entries, a time limit per git call) returns in time | The registry is damaged, or git is slow. `lean_doctor fix`. |
| `memory` | A desk item marked `selftest` is written, read back and retired (one retired item stays in `memory/items.json`; it is never injected anywhere) | The memory store is not writable. |
| `config` | `config.json` has no invalid key | `lean_config validate`. |
| `forge` | `gh auth status` / `az account get-access-token` (read-only) for the forge of a project's origin, with the Azure token expiry named; skipped when no project uses that forge | `gh auth login` / `az login`. |
| `message-state` | A message sent to the probe thread went queued -> delivered (-> consumed) | Messages to running threads are not delivered. Only runs with the probe. |
| `disk` | `~/.lean-agent` and the worktrees against `worktrees.warnGB`, from the cached `space.json` (nothing is measured here) | `lean_doctor worktrees`, `lean_doctor cleanup`. |
| `diagnose` | `scripts/diagnose.mjs` finds no cause of trouble (`NO-CAUSE-FOUND`) | The verdict and its next step are in the row. |

## Cost

Everything is a script except `thread-probe`: one haiku thread at low effort, a few steps (ToolSearch per server, one `echo`, one report). It runs **once per
version**: a run by itself never repeats it, and your own run repeats it only when the earlier probe of this version did not pass. The probe's usage tokens
(what the mod already records for the thread) are named in the `thread-probe` row. `selftest.threadProbe: false` skips it.

The probe thread appears in the pane for about a minute, is closed (and its session removed from the app's list) and its folder is deleted. Its done report
reaches the desk like any report, so the desk may mention it once.

Which servers it asks about: the `mcp` lists of the projects' profiles plus config `selftest.mcp`.

## What it does not do

It does not repair anything and blocks nothing. The probe waits at most 5 minutes (starting its session may take up to 20 s, the one check allowed more than 10 s). A thread that cannot be closed keeps its folder and the row names it. The rows of the probe are
written when it finishes (`lean_doctor check` shows the finished selftest); until then the start row says which thread runs.

The checks and their specs: `hooks/selftest.ts`, `scripts/selftest-core.mjs`, `hooks/selftest.test.ts`. The ids are listed in `plugins/lean-agent/selftest-ids.json`.
