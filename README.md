# lean-agent

Token-frugal orchestration for Claude Code, as one plugin. A **desk** session in the Claude desktop app routes work to
**threads** (background Claude sessions, one folder each); cheap **workers** do the mechanical parts; learned
**path-scoped rules** replace long project briefings; review gates, private projects and token budgets keep it safe and
cheap. Version 1.0 is pure Claude Code: skills, subagents, a TypeScript mod and plain state files. There is no CLI and no
Python.

- [How it fits together](#how-it-fits-together)
- [Install](#install)
- [Upgrade from 0.45](#upgrade-from-045)
- [Use](#use)
- [Where is what](#where-is-what)
- [Skills](#skills)
- [Execution model](#execution-model)
- [Workers](#workers)
- [Fixed overhead](#fixed-overhead)
- [Learned rules](#learned-rules)
- [Compare](#compare)
- [Guards](#guards)
- [If the desk tools are missing](#if-the-desk-tools-are-missing)
- [Development](#development)
- [License](#license)

## How it fits together

| Piece | What it is |
|---|---|
| **Desk** | A local Claude desktop session in `~/lean-agent-desk`. Its generated `CLAUDE.md` makes it a router: it never reads code or edits files, it starts and talks to threads |
| **Threads** | Background sessions (`claude --bg`), one folder each under `~/.lean-agent/threads/tN`, visible in the Claude app. A thread works in its own git worktree and reports back with `lean_report` / `lean_ask` / `lean_goal` |
| **Workers** | Subagents a thread starts: haiku for routine edits, sonnet by default, opus only when the user asks for it and approves it at the desk; read-only readers and a reviewer (always sonnet) |
| **Pane** | The desk's side pane: what waiting, one card per thread, the inbox by thread, usage tokens and the desk's context at a glance ([The pane](docs/pane.md)) |
| **Opener** | A login item that waits for the Claude app (never launches it) and opens a new session in the desk folder through the app's `claude://code/new?folder=…` link (`open`; `claude --desktop` only as the last fallback) |
| **Rules** | What the `learn` skill writes per project: short `paths:`-scoped rules that load only when a matching file is read |

The desk and threads talk through small files under `~/.lean-agent`: a message to a thread is queued and handed over
once at the thread's next tool call (or, if the thread is idle, by waking it once). A thread's report reaches the desk
the same way. A thread that is running is never resumed; an idle one is woken at most once per 30 seconds.

## Install

Requirements: Claude Code 2.1.327 or newer, the Claude desktop app, macOS for the login opener (the plugin itself also
runs without it).

```sh
claude plugin marketplace add mcmadsen/lean-agent
claude plugin install lean-agent@lean-agent
```

1. Open the Claude app and start a new **local** session in any folder (no desk needed yet).
2. Type `/lean-agent-setup` (or type `/lean-agent` and press **Set up lean-agent**). No model turn and no tool are
   needed: it creates `~/lean-agent-desk`, installs the opener at `~/.lean-agent/bin/open-desk.sh` plus the launch agent
   `com.lean-agent.desk`, and trusts the desk folder. In a session that is not the desk, `/lean-agent` then shows
   **Open desk** (it never launches the Claude app); or start a new local session in `~/lean-agent-desk`.
3. From the next login the desk opens by itself once the Claude app is running.

## Upgrade from 0.45

1. Quit a hosted 0.45 desk if one is running.
2. `claude plugin update lean-agent`.
3. Nothing else: the first local Claude session you start unloads the old `com.lean-agent.up` service at once and runs the
   migration. Only if the status line or the desk pane says "lean-agent 1.0: run migrate in the desk", open the desk and type `migrate`.

Migration is one-time and idempotent (it writes `~/.lean-agent/migrated-1.0.json`):

| 0.45 data | What happens |
|---|---|
| projects, handovers, reviews, passes, memory, todos, worktrees, config, ledger | kept as they are |
| goals without a thread, open questions to the desk | converted to `goals.json` / `questions.jsonl`; the old files are archived |
| **threads** | **all open threads are closed**; nothing is carried over. A readable list stays in `~/.lean-agent/legacy-0.45/closed-threads.md` |
| recipes | become project skills: `~/.lean-agent/<project>/skills/<name>/SKILL.md` |
| cards | moved to `legacy-0.45/`; run the `learn` skill per project to build rules |
| service, window, cap, update files and locks | moved to `legacy-0.45/` |
| old `com.lean-agent.up` service | unloaded; its plist archived |
| old `lean-agent` command on PATH | removed (1.0 has no CLI) |

The CLI commands are gone. What each one did now lives in a skill (see [Skills](#skills)) or in the pane. The old
`lean-agent-map` pane is retired.

## Use

Talk to the desk in plain language. It starts a thread for anything that touches code:

- "Fix the flaky login test in the api project": the desk calls `lean_thread new`, the thread works in a worktree and
  reports; the report appears in the pane and in the desk's next answer.
- "Tell t2 to also update the changelog": queued for t2, handed over at its next step.
- "What is everyone working on?": the `goals` skill lists one line per thread.
- "Park t3", "close t1", "reopen t3": flips the thread's state; closing also stops a finished-but-alive session and clears
  the goal. Reopening a **closed** thread starts a new session in the same folder with a handover built from its brief, notes,
  reports and remembered items (the old conversation is never resumed).
- After a restart nothing is running. A thread's card offers **Resume** for threads that had a session and **Start** for the
  ones that never started. **Close** (press twice) and **Close all done** never touch a working thread; closed threads sit in a
  collapsed "Closed (N)" with **Reopen**. Section headers fold and unfold; an inbox row expands to its full text.
- Threads send a question or a done / blocked report straight to the desk's session; the inbox and the pane keep every report.
- A thread stopped by the usage limit shows "paused until 16:00" and is resumed by the desk two minutes after the reset, once per
  reset and never when you parked or closed it (`{ "desk": { "autoResume": false } }` turns it off; [spec](docs/usage-limit-resume.md)).

### Thread detail pane and the new-thread form

Two more panes open beside the desk pane (the desk pane's buttons call them; `openThreadPane(host, surface, id)` and
`openNewThread(host, surface)` in `hooks/threadpane.tsx` and `hooks/newthread.tsx`).

- **Thread pane** (`lean-agent-thread-<tN>`, titled "tN · title"; one per thread, several may be open and each redraws from its own
  thread's files): the brief (first four lines, expandable), goal, project, model/effort, state, branch and worktree path (from
  `worktrees.json`), the diff stat against the base (`git -C <worktree> diff --stat <base>...HEAD`, bounded to 12 files; the base is the
  review record's, else the project's default branch), the review record for HEAD (green only when its signature verifies, passes, open
  findings), the usage tokens of the window and the total (the ledger's rollup, 120 days), the last 10 reports newest first (a row expands), the queued messages
  and the buttons **Open session** (stops an idle process, then the `claude://resume` link, the same path as "Open tN"), **Restart** and
  **Close** (press twice; Close never touches a working thread) and **Refresh**. (Since 1.0.33 the pane is cards, folded: see "The session's own pane" in "The pane overview" in [docs/pane.md](docs/pane.md); the content listed here is in those cards.) A closed or missing thread shows one short card. Data is
  read through short caches (session listing 8 s, git 15 s, cost 30 s), so many open panes do not multiply the work.
- **New thread** (`lean-agent-new-thread`): a title field, a project (the registered ones or none), model (default, haiku, sonnet, opus;
  opus is labelled "needs your approval at the desk"),
  effort (default, high, medium, low; "default" leaves the field out, so sonnet / high or `config.json` `threads.model` /
  `threads.effort` apply exactly as for the tool), a multi-line brief (the engine's `Input` takes `rows`) and **Start**. Start runs the tool's own `new`
  code, no model turn, then opens the new thread's pane. Picking opus shows a note and a Reason field (why sonnet is not enough);
  Start then creates the thread but starts no session: the request waits in "Waiting" (see "Expensive models"). An empty title or brief, a title or brief that is too long and a project that
  is no longer registered are said inline, before any folder exists; a failed start keeps what you typed.
- Both are desk-only (elsewhere they say so). The pane's open/fold state is kept in the mod, not in `$.state`, so a mod reload folds it again.

### Thread sessions: what "running" means, wake, names, leftovers

`claude agents --json --all` (its `state` working / idle / done, and the process) is the source; the thread's own queue says whether
anything is read. `lean_thread list`, the pane cards, the thread pane and the send / wake replies show one of:

| shown | meaning |
|---|---|
| running | the process is alive and the turn is going |
| idle, N unread queued | the process may be alive but the turn ended (a listed `status` that still says busy does not make it running) |
| stuck | a queued message has been unread for `threads.stuckMinutes` (config.json, default 10): no tool call and no inbox read (a working session reads its queue at every tool call) |
| stalled | alive and working, but no tool call and no report (the thread's or a worker's) for `threads.stallMinutes` (default 10), or a message unread that long; red, one notice per stall; `threads.stallRestart: true` restarts it by script |
| done / parked | the session ended or finished, or you parked the thread |

- **send** to an idle session wakes it (stops a lingering process, resumes with the batch); a send within 30 s of the last wake, or to a
  stuck session, only queues and says so ("queued, session idle: wake or restart it", or the stuck line), and the list shows the unread
  count. A reply never says "running" for an idle or stuck session.
- **wake** (and **resume**) wakes an **idle** session even when nothing is queued (the prompt is the task) and replaces a **stuck**
  session whose turn ended (stops it, starts a new session with the handover, queued messages included). A plain `send` never
  replaces a stuck session. A session that is still **working** is never stopped by send, wake or resume, even when it looks stuck
  (one tool call that runs longer than `threads.stuckMinutes`, or a subagent wait, reads no queue: raise the setting for long builds);
  only `restart` replaces it (its current step is lost). A session that waits on a prompt for you is never "stuck".
- A `[working]` report of a session that is not running is marked stale in the list, the card and the thread pane. A start whose
  session ended its turn without a tool call (idle moments after the start; later, the ledger shows no request beyond the first and the
  thread reported nothing since the start) is reported loudly: "started, but it ended its turn at once: wake it with the task".
  Nothing here has been checked against a live session's real `state` values yet.
- **The prompt starts with the task**: "Resume the work now (task: ...). Answer status requests with a short lean_report as a side
  effect, never as the whole turn." (the task is the goal, else the first line of the brief). Restart, wake and the handover all start
  that way, and the thread guide says the same: a status request arriving mid-work gets one short report and the work goes on.
- **Names.** Every fresh start and restart passes `-n "tN · title"`, then `"tN(2) · title"`, `"tN(3) · title"` for each session that
  replaces an older one (1.0.62: the number up front, so a narrow session list does not cut it; a session listed under the 1.0.61 form
  `"tN · title (2)"` is not a wrong name). After a start or wake the name is read back from `claude agents`; when the app lists another one, the reply says so.
  Claude Code 2.1 names a background session only when it starts (`claude --bg -n`; `claude --bg --resume <id>` takes no flags) and
  has no command or flag to rename one, so lean-agent leaves the name as it is (it does not edit the app's files); the doctor
  row says which sessions show another name, and a restart gives the right one.
- **Superseded sessions.** After a fresh session replaces an old one, every older session of the thread still listed is removed from
  the app's list with `claude rm <id>`, in the thread's folder and in its worktree alike (its conversation is kept; `claude rm` deletes
  only a worktree Claude Code made with `-w`, never a `git worktree add` worktree such as a thread's: checked live; never
  `--discard-unpushed`, never `--force-remove-worktree`; never a session that works or waits on a prompt, never the one just started;
  an idle old process is stopped first). Every skip and refusal is logged in the thread's `history.jsonl` with its reason, said in the
  reply and shown on the thread's card ("old session t3(2) · title stays in the app's list: <reason>") with **Clean old sessions**.
  `{ "threads": { "removeOld": false } }` keeps them all. The doctor row **stale thread sessions** lists them with the last reason;
  `doctor fix` and its **Clean old sessions** button remove them the same way. Details: [threads.md](docs/threads.md#old-sessions-in-the-apps-list-1062).
- **A restart or fresh start says what it costs**: "new session: handover about 3.2k usage tokens (first turn, estimate); the old
  session's conversation is not resumed" (the handover at about four characters a token, counted as uncached input;
  the guide and tool listing are not counted).
- The thread's `CLAUDE.md` is regenerated from `thread.json` at every fresh start (no stale `model:` line after a model change), and
  says that tools which start the shell in the worktree are fine while the thread itself never `cd`s (absolute paths, `git -C`).

`/lean-agent` opens the pane. Threads run with an allow-list: Edit, Write and Bash inside their own worktrees and the
lean-agent folder without asking. Pushes stay behind the review gate and the private-project rule.

## Where is what

This page is the front page. The long reference moved to [docs/](docs/README.md) with its text unchanged; [docs/README.md](docs/README.md) also lists every section by its old heading, so a quoted section name ("The pane overview", "Context size", ...) leads to its file.

| Topic | Where | In short |
|---|---|---|
| Settings | [docs/config.md](docs/config.md) | Every `config.json` setting with type, default and when it applies (the table is generated from the registry: `node scripts/config-table.mjs --check`), and how `lean_config` changes it |
| The desk pane | [docs/pane.md](docs/pane.md) | The pane top to bottom: header, Health, Sessions, notifications, dismiss, the optional look; the 1.0.30 and 1.0.32 / 1.0.33 layouts |
| Approvals and typed actions | [docs/actions.md](docs/actions.md) | What happens when Claude Code denies a thread's action; remote writes (PR replies, comments, work items, Azure DevOps PR writes) go through the desk after your yes |
| Approve-all for x minutes | [docs/approve-all.md](docs/approve-all.md) | `/lean-agent:approve-all 30`: routine remote writes go out without a question for that time; what is covered, the risk, how to stop it |
| Reviews and the push gate | [docs/review.md](docs/review.md) | The review record, the green-HEAD push gate, changed-code-only reviews, PR guidelines and votes, inline review comments |
| Threads | [docs/threads.md](docs/threads.md) | The desk restart, a thread's checkpoint restart, waiting threads, large PRs by area, message delivery, threads that stop or hold |
| Context size | [docs/context.md](docs/context.md) | Desk and thread context limits, keep mode, what a restarted thread receives |
| Memory | [docs/memory.md](docs/memory.md) | `remember` without bloating context; the store that carries a session over |
| Budget and window | [docs/budget.md](docs/budget.md) | Usage-token budgets, the 5 h / 7 d window, fewer turns, cheaper roles, visible cost |
| Worktrees | [docs/worktrees.md](docs/worktrees.md), [docs/worktree-space.md](docs/worktree-space.md) | Cleaning up worktrees: prune; orphan folders, what is measured, `worktrees.warnGB` |
| Background jobs and timers | [docs/jobs.md](docs/jobs.md), [docs/timers.md](docs/timers.md) | The desk never runs heavy work itself: the worktree analysis, prune, cleanup, selftest and export are jobs; what every timer may spend |
| Automatic cleanup | [docs/cleanup.md](docs/cleanup.md) | The daily cleanup of `~/.lean-agent`: rules by days, what is protected, the first pass only lists, the log, undo |
| MCP servers and connectors | [docs/mcp.md](docs/mcp.md) | Connectors on in threads, the project-local MCP mirror, `lean_doctor mcp`, `desk.connectors`, `threads.mirrorMcp` |
| Deliver and feedback | [docs/deliver-feedback.md](docs/deliver-feedback.md) | Files for your folders (`lean_thread deliver`); where the feedback export goes |
| Doctor | [docs/doctor.md](docs/doctor.md) | MCP servers that need a variable (`lean_doctor mcp-env`); the missing desk tools (`/lean-agent:status`, the `MOD-*` verdicts) are in [docs/desk-tools-missing.md](docs/desk-tools-missing.md), a desk that loses them while it runs in the app in [docs/desk-tools-lost-in-the-app.md](docs/desk-tools-lost-in-the-app.md) |
| Selftest | [docs/selftest.md](docs/selftest.md) | After an update: what works on this machine (`lean_doctor selftest`, "run the selftest") |
| Troubleshooting | [docs/troubleshooting.md](docs/troubleshooting.md) | Refusals, stuck threads and other trouble, with the fix |
| State files | [docs/state-files.md](docs/state-files.md) | What is under `~/.lean-agent` |
| Per-version notes | [docs/versions.md](docs/versions.md) | 1.0.35 and 1.0.36 notes that belong to no topic page |
| Developing | [docs/development.md](docs/development.md) | Tests, the generated config table, the doc link check, the README size rule |
| Releases | [docs/capabilities.md](docs/capabilities.md), [docs/release.md](docs/release.md) | The capabilities that must keep working (each with a check), what the mod removes from a session, the release check script |
| Design | [docs/design-1.0.md](docs/design-1.0.md), [docs/live-map-design-brief.md](docs/live-map-design-brief.md), [docs/usage-limit-resume.md](docs/usage-limit-resume.md) | The 1.0 design notes, the designer brief for the pane, the usage-limit resume spec |

## Skills

| Skill | Use |
|---|---|
| `config` | list, show, change, reset and validate settings through `lean_config` (`/lean-agent:config [key [value]]`), never by hand-editing `config.json` |
| `thread` | start, message, wake, park, close, list threads |
| `goals` | one line per thread; the chaser asks a thread that has been quiet for an hour for a status |
| `handover` | write a handover note for the next session |
| `worktree` | create, list, remove and bulk-clean (prune) worktrees under `~/.lean-agent/worktrees` and sync learned rules into them |
| `branch` | branch names the way the project wants them (no `lean/` prefix, optional type and task id) |
| `pr` | pull requests on GitHub (`gh`) or Azure DevOps (`az`), by the origin URL: a thread opens and updates them, the desk only reads status |
| `ado` | Azure DevOps reads for a thread (built in, no adopted script): a PR's review threads in full, wait for builds, wait for a PR to merge ([docs/ado-helpers.md](docs/ado-helpers.md)) |
| `review` | every review: `/lean-agent:review <pr\|branch\|sha\|url> [base]` on the desk starts a review thread; in a thread it reviews the worktree (or someone else's ref, read-only) in passes and records the verdict |
| `review-learn` | learn from review comments on pull requests |
| `learn` | write path-scoped rules for a project |
| `rules-pr` | draft PR with optimised Claude files (CLAUDE.md, `.claude/rules`) for a project; needs the user's yes to push like any push |
| `compare` | what a session costs at start vs a clean Claude Code session (overhead), or one read-only task both ways with a judge |
| `scripts` | scripts over models: propose, audit, adopt and reuse small scripts (`lean_script`) |
| `todo` | the user's to-do list in `~/.lean-agent/todo.json` |
| `stats`, `budget` | what sessions and workers cost, which rules load, caps |
| `find` | search lean-agent's own state (threads, notes, memory, handovers, saved output, reviews) |
| `feedback` | draft a bug report (posting needs the user's OK), or `/lean-agent-feedback`: one anonymised export file written by the mod, copied to `feedback.folder` or offered as a public GitHub issue per `feedback.destination` (never without the Approve card) |
| `lean-mode` | work frugally on long unattended runs |
| `doctor` | check and repair the install, migrate from 0.45 |

## Execution model

All work goes to small workers; the guard enforces it (hooks/orchestrate.ts), no text has to be remembered. `lean.orchestrate` in
`~/.lean-agent/config.json` (default `true`; `false` = the behaviour before this section, every rule below off).

| Who | May do | Refused with |
|---|---|---|
| desk | `lean_*` tools, AskUserQuestion, Skill, Read / read-only Bash inside `~/.lean-agent` only (each result cut to `deskToolResultChars`, default 6000) | "the desk routes: start or ask a thread (lean_thread new / send)" |
| thread | `lean_*` tools (incl. `lean_run`), Agent (workers), `git status/log/add/commit/worktree/diff --stat…`, its own thread-folder files, at most `threads.directReads` (default 3) direct Reads per turn of ≤ 200 lines | "one step for a small worker: lean-agent:worker-haiku (allow-edit: <path>) / lean-agent:reader-haiku" |
| worker / reader | ONE step, a tool-call budget (`workers.steps` default 24 is the ceiling; per job below), answer ≤ 30 lines; never starts agents | at the budget: "return what you have; the thread splits the rest" |

- Haiku by default: an Agent call to `worker-sonnet` / `reader-sonnet` needs a prompt line `why-sonnet: <reason>`; opus stays under the
  pane approval. A worker brief is at most `workers.briefChars` (default 3000); at most `threads.workers` (default 4) run at once.
- An Agent result of a worker / reader is cut to `agentResultChars` (default 6000, head + tail); the full text is a file under
  `~/.lean-agent/output/`.
- Small workers and the reviewer passes do not count against a user `agents.cap`.
- `lean_run` runs a test / build command with its output in `~/.lean-agent/runs/<ts>.log` and returns the exit code, the failing test
  names and the last 40 lines; a thread never reads the stream. Other Bash for a thread (tests, builds, sed, node…) is refused.
- `lean_run {command: "gates"}` runs the project's gates (type check, tests, lint) by the mod, no model call: `gates.commands`
  (`[{name, cmd}]`, at most 8) or, when empty and `gates.auto` is on, the `typecheck` / `lint` / `test` scripts of package.json
  (pnpm / yarn / npm by lockfile). The reply is `gates: N of M pass` and the first 20 failing lines. `gates commit <message>` also
  commits the worker's own files (secret-like names left out; never on main / master / trunk / develop / dev or a detached HEAD;
  never amends, never pushes) when all are green and `gates.commitOnGreen` is true.
- `lean_run {ci: {...}}` is a read-only CI check that waits INSIDE the tool (a thread and its workers may call it; no model turn per
  check): `{host: "ado", org, project, id | ids | branch, waitMinutes}` runs `az pipelines runs show --id <n> --org ... --project ...`
  (`runs list --branch` without an id); `{host: "github", repo, id | ids | pr | branch, waitMinutes}` runs `gh run view <id> --json
  status,conclusion,jobs,...`, `gh pr checks` or `gh run list --branch`. argv only, from a fixed table of read-only subcommands (a write
  subcommand or a write flag is refused before anything runs). It polls every 45 s (waiting in a `sleep` process, never
  the hook clock) until every run finished or `waitMinutes` (0-30, default 10; one call waits at most 9) is over and returns ONE line
  per run: id, status / result, the failed stage / job / step / test names, the URL; or "build N still inProgress after 9 min: call
  again". A failed run is an error result; a timeout is not. `id` (alias `build`) takes the run id a run action returned.
- `hooks/preflight.ts` (`preflightText`) computes a fresh start's facts by script: branch, HEAD, `git status --short`, diff stat, last
  report line, open tasks, PR / work-item reference.
- `lean_doctor context [session]` measures a session from its transcript by script: tokens added by tool and result size, the ten
  largest single results, delegated against direct tokens, the Haiku share.

## Workers

Agent definitions in `plugins/lean-agent/agents/`:

| Agent | For |
|---|---|
| `lean-agent:worker-haiku` | small mechanical edits, renames, formatting, simple lookups. Use first for anything routine |
| `lean-agent:worker-sonnet` | ordinary implementation, tests, bug fixes (default) |
| `lean-agent:worker-opus` | hard design or debugging, only when the user asks for it; never a default, and refused unless the user approved opus for that thread at the desk |
| `lean-agent:reader-haiku`, `lean-agent:reader-sonnet` | read-only lookup and analysis |
| `lean-agent:reader-mcp` | read-only lookup through ONE MCP server / connector the thread granted for that job (`allow-mcp:`), haiku |
| `lean-agent:reviewer` | read-only review of a diff |
| `lean-agent:explorer` | explores one area for the `learn` skill |
| `lean-agent:auditor` | read-only audit of one candidate script (`scripts` skill) |

**Readers and the reviewer** (and only our own agent types) run these read-only shell commands without a grant: `git -C <checkout>
log|show|diff|status|rev-parse|merge-base|ls-files` and `rg`, `grep`, `find`, `ls`, `wc`, `head`, `tail`, `cat`, `sed -n`, `stat`,
`file`, `diff`, `jq`, `tree`, `sort` (no `-o`), `uniq` (one operand), `cut`, `tr`, `nl`, joined by `|`, on paths inside `~/.lean-agent` and
the registered projects. A glob (`src/*.ts`) is allowed when every file it can match is inside those folders (no `..`, no link out, no
name that could read as a flag), `2>/dev/null` is allowed, and `rg`/`grep` with no path search the current folder when it is inside
them. Still refused: any other redirect, `;`, `&&`, `||`, `$(...)`, backticks, `xargs`, `cd` (use absolute paths), `sort -o`, `uniq in out`,
a path outside the roots. A worker whose edit is refused for a path outside its `allow-edit` grant stops and reports that path.

Defaults (mistakes are expensive where the work happens): threads run on sonnet / effort high (`config.json` `threads.model` /
`threads.effort` override; `lean_thread new|start` `model` / `effort` override per thread); the desk is sonnet / high again (the opus pin of 1.0.10 and 1.0.11 is reverted; `lean_doctor fix` replaces it; a `config.json` `desk.model` / `desk.effort` you set wins);
`worker-sonnet`, `worker-opus` and `reader-sonnet` run at effort medium (a worker does one briefed task; the thread that briefs it
carries the reasoning), `reviewer` and `auditor` at high (a missed finding costs more than the tokens), the haiku agents and the explorer at low.

**Expensive models.** Opus (or anything that is not haiku or sonnet: a deny-by-default test, so fable and unknown names count) needs
your approval, and only your press in the desk pane gives it; no `lean_thread`, `lean_doctor` or `lean_script` action, no `config.json`
value (a session can write the lean-agent folder) and no message can. `lean_thread new|start|reopen|restart|resume` that asks for one,
with a reason, does NOT start the thread: the request (thread, model, effort, reason) is shown read-only in "Waiting", and the reply gives the desk a canned question
with **Approve**, **Deny** and **Use sonnet instead**; your Approve there is the written yes the mod records. Approve starts it
on that model; Deny, or no answer, leaves it unstarted. Inside sessions the guard refuses an Agent call to `worker-opus` or to any agent
whose model resolves to an expensive one, an Agent `model` override to one, a Bash `claude ... --model <x>` (or `-m`), a `lean_compare`
on one and a review on opus without your approval ("opus needs the user's approval: report it and stop"; the thread reports blocked, and the
refusal is a card to approve or deny). An approval is signed (HMAC, the review key in the mod's own store), for ONE thread (or the desk)
and ONE model family, ends when the thread closes and after 24 h at most, and is logged in the thread's `history.jsonl` with the time and
what was approved. A desk the app started on an expensive model is switched to sonnet / high at start; when that cannot be done a red
"Waiting" row says so. Your own `/model` or the app's menu is your choice and is never blocked. `lean_doctor stats` shows the opus
share of the window's usage tokens with the threads on it, and `check` has a FIX row when opus is over 40 % of the last 7 days' usage tokens.

A worker's last line is `LEAN-FEEDBACK {...}`: `missing` context becomes an entry in the project's `gaps.jsonl` (three
for one area mark its rules stale) and `remember` items go to shared memory. A long Bash result is squeezed (head, tail
and every error kept; the full text is saved under `~/.lean-agent/output/`) and each role sees only the tools it needs.

## Fixed overhead

What every request carries before any work is the cost that repeats. `lean_doctor overhead` (desk; optional `session` id to read a
transcript) measures it by script, no model, per role: the role's template (CLAUDE.md text), the agent definition, the skills listing
(name + description of the skills for that role) and lean-agent's own tool schemas, as chars / 4. With a session transcript it adds the first
request's usage against the measured parts (the rest is the engine's system prompt plus built-in and MCP tool schemas, which no file holds)
and what the transcript names of MCP (servers, tool names, instructions). This repository's own files (1.0.15, tool schemas estimated from source):

| role | template | agent | skills | lean tools | total |
|---|---:|---:|---:|---:|---:|
| desk | 1056 | 0 | 998 | 2788 | 4842 |
| thread | 1567 | 0 | 1109 | 4510 | 7186 |
| worker-haiku | 0 | 572 | 0 | 0 | 572 |
| reader-haiku | 0 | 754 | 0 | 0 | 754 |
| reader-sonnet | 0 | 781 | 0 | 0 | 781 |
| worker-sonnet | 0 | 598 | 0 | 0 | 598 |
| reviewer | 0 | 3099 | 0 | 0 | 3099 |
| auditor | 0 | 855 | 0 | 0 | 855 |

**First request of a thread, part by part (1.0.32).** `node scripts/first-request.mjs [--tools-from <claude plugin test output>] [--from tN]` prints it (chars / 4; the engine's own rows come from a recorded `context-parts.json`, else "unknown"). On the leanest defaults a thread's fixed base is about 12k tokens: engine system prompt and built-ins 2.9k, lean-agent tools 3.1k, guide 3.0k, skills 1.0k, agents 0.9k, memory index up to 0.4k, rules 0.7k.
**Lite setup (`threads.liteSetup`, default true).** A thread started as haiku / low with a one-step brief (under 600 characters, at most one numbered or bulleted item, no sequencing word such as then, next, finally, "and also", no review, PR, work item or push in it; the same detection decides the immediate report nudge) gets a guide without the review, PR, work item, forge and memory lines ("ask the desk") and `lean_review`, `lean_script`, `lean_goal`, `lean_remember` behind ToolSearch: -3.0k tokens (guide -1.2k, tools -1.9k); the report rule and `lean_report` stay.
The skills (1.0k) and agent listings (0.9k) are each under the 1k worth cutting and stay for every thread.

After the rule text diet (1.0.15), the guides, in tokens:

| text | before | after | change |
|---|---:|---:|---:|
| `templates/front-desk.md` | 3222 | 1056 | -67% |
| `templates/thread.md` | 2679 | 1567 | -42% |
| `skills/thread/SKILL.md` | 4683 | 1352 | -71% |

**Removing tools instead of refusing them.** A refusal at call time leaves the tool's schema in every request. What was found (engine
types, `claude --help`, the engine binary), and what each way does:

- Agent frontmatter `tools:` is a hard allow-list for a subagent (a call to any other tool is refused, and its schema is not sent); left
  out, the agent gets every tool its parent has, MCP included. `disallowedTools:` removes names from that, and takes MCP server specs
  (`mcp__server`, `mcp__server__*`, `mcp__*`). `maxTurns:` is a frontmatter key (a backstop; the guard's step budgets are the rule).
  `skills:` preloads skills; left out, none. `agents/*.md` carry minimal `tools:` lists (readers and the reviewer / auditor / explorer:
  Read, Grep, Glob, Bash; workers: + Edit, Write): no Agent, no skill, no MCP tool, nothing else.
- A deny rule in `settings.json` `permissions.deny` without a pattern was believed to take the tool out of the model's tool list; measured in 1.0.19 it does NOT remove its schema from the request (`--tools` does). `hooks/leantools.ts`
  exports `deskSettings()` (every built-in the desk's strict mode cannot allow, the claude.ai connectors, project MCP servers, cron,
  bundled skills, the engine's git text, auto-memory) and `threadSettings({ mcp, extraDeny })` (the built-ins a lean-agent thread never
  calls: plan mode, worktree, cron, task list, the install / suggest / search tools, notebook edit), and `mergeSettings(base, fragment)`.
- The mod's own `tool.list` hook already cuts the desk's pool (`trimTools`, `config.json` `tools.<role>.drop` on top); that shapes what the
  model is shown and holds for every agent. The settings fragments add the same cut BEFORE the mod loads and in a folder session
  opened from the app.
- Engine switches in settings `env` (found in the engine binary, unverified live): `ENABLE_CLAUDEAI_MCP_SERVERS=false`,
  `CLAUDE_CODE_DISABLE_CRON`, `..._EXPLORE_PLAN_AGENTS`, `..._BUNDLED_SKILLS`, `..._CLAUDE_API_SKILL`, `..._CLAUDE_CODE_SKILL`,
  `..._GIT_INSTRUCTIONS`, `..._AUTO_MEMORY`, `..._ADVISOR_TOOL`.
- Cannot be removed: the engine's system prompt, the schemas of the tools a role really uses (Bash and Edit are the big ones), the
  plugin skills listing (it is trimmed to the role's skills, not to nothing) and lean-agent's own tool schemas (each is used).
  `--tools`, `--strict-mcp-config` and `--bare` exist for a session you start yourself; a background thread is started by `claude --bg`
  and its settings file is the only lever.

**MCP is opt-in per job.** No worker or reader has an MCP tool by default. A thread grants a server for ONE job with a brief line
`allow-mcp: <server>[, <server>]` (a connector's display name works: `Datadog` matches `mcp__claude_ai_Datadog__*`) and starts
`lean-agent:reader-mcp` (haiku; the one definition without a `tools:` list, because an allow-list cannot name servers that vary: it
removes the edit, agent, web and skill tools with `disallowedTools`). The guard records the line like `allow-cmd` and lets exactly that
server's tools through for that worker, read-only ones only: a tool whose name starts with create, update, delete, upsert, edit, run, trigger,
execute, send and similar verbs (or has a write word in it) is refused with "needs `allow-mcp-write: <server>` plus the user's approval through
the desk". `allow-mcp-write` is recorded but a worker alone is never let through; the thread reports it with `lean_report`. Another server, no
grant, an unresolved agent type: refused. The grant belongs to the job and ends with it. The MCP result is cut by the same output cap
(`toolResultChars`, saved in full) and the worker's answer by the `lookup` schema below. A project's `profile.mcp` (the `learn` skill's
profile) is respected: a listed server is never in a deny rule, and `threadSettings` never disables a connector at all (it is only removed from the desk).

**Return schemas and fail fast.** The first line of a worker brief names the job: `job: lookup|edit|run|check`. The Agent result is cut
to the job's schema and marked `[lean-agent: result outside the <job> schema, trimmed to ...]`; a conforming result is untouched:

| job | result | tool calls |
|---|---|---:|
| lookup | `answer:` (<= 20 lines), `refs: path:line, ...` | 12 |
| edit | `files:`, `diffstat:`, `result: pass\|fail`, `note:` (one line) | 20 |
| run | `result: pass\|fail`, <= 20 lines | 6 |
| check | `result: pass\|fail`, <= 20 lines | 12 |

Since 1.0.34 the budgets are lookup 12, edit 20, check 12 (run stays 6): in the 1.0.33 field data the runs that hit the old caps (edit 16, lookup 10)
needed only about 2 more calls, and a worker that is cut off costs a whole extra worker start. The reviewer keeps its 16 (`REVIEWER_STEPS`; the
export has only its refusal count, not how many calls those runs still needed). The brief cap (`workers.briefChars`, 3000) is unchanged.

`config.json` `workers.stepsByJob: { "lookup": 5, ... }` sets the budgets; `workers.steps` stays the ceiling. At the budget the guard refuses
further calls ("return what you have in the <job> schema") and the worker's `maxTurns` is the hard stop. `workers.requireJob: true` refuses a
brief without the job line (default off: such a brief keeps `workers.steps` and no schema). Retries are counted per thread and brief
(`why-sonnet:` lines and spacing ignored): the first run is allowed, the second identical brief only with a `why-sonnet:` line, the third is
refused ("split the job differently or report blocked"), never a loop; a changed brief starts again.

## Learned rules

`learn` explores each area of a repository with `lean-agent:explorer` subagents and writes at most 25 lines per area to
`~/.lean-agent/<project>/rules/<area>.md` with `paths:` frontmatter. The `lean_rules` tool copies them as real files
into `<repo>/.claude/rules/lean-agent/` (symlinked rule folders do not load) and keeps them out of git through
`.git/info/exclude`: nothing shows in `git status` and nothing is committed. Worktrees get their own copy through the
`worktree` skill. Recipes become `lean-agent-<name>` skills the same way.

An area is stale after a commit touches many of its files, its manifest changes or workers report gaps for it; the
desk then says "rules for X are stale: re-learn when you touch it". `stats` lists rules that never loaded (and says "loading unverified" when no load was ever recorded).

### Rules PR: the team gets what lean-agent learned

Learned rules live in `~/.lean-agent`, so only the user benefits. Ask the desk "propose a rules PR for `<project>`": it routes
the work to a thread with the `rules-pr` skill, which opens a **draft** PR that improves the project's own Claude files
(every `CLAUDE.md`, `.claude/rules/*.md` at any depth): path-specific sections move out of the always-loaded files into a path rule,
corrections and traps lean-agent saw again and again are added **to the file that already owns that code** (never a parallel
setup), stale and duplicate lines go. Before anything is committed the thread shows you a per-line table (line, owner file, keep or
drop, why). The push and the PR follow the usual flow (the thread reports "ready to push", the desk asks you, nothing is pushed
without your yes).

No model counts anything. `lean_rules` `pr-plan` reads the repo's Claude files (tracked or not; `CLAUDE.local.md` counts for
tokens but is never changed), the rule-load log, the review lesson store and the workers' "missing context" reports, and writes
`~/.lean-agent/<project>/rules-pr/plan-<date>.json`, `.md` and `.lines.jsonl` (a second run the same day writes `plan-<date>-2...`:
no plan is overwritten; the line trace names, for every learned line, the learned rule it came from, its owner file and the decision):

| What | How it is decided |
|---|---|
| tokens per session before -> after | characters / 4 of every file that loads in every session (root and `.claude` `CLAUDE.md`, rules without `paths:`) vs only in an area |
| sections to move | an always-loaded section whose heading or text names one folder or glob that exists in the repo (not one that holds most of the repo) |
| map | every `CLAUDE.md`, `AGENTS.md`, `.claude/{rules,skills,agents,commands}` file at any depth with its `paths:` scope, the docs they link, `docs/*.md` and READMEs |
| rules to add | a lean rule loaded in at least 3 sessions over at least 7 days (`config.json` `rulesPr.minSessions`, `minDays`), never one marked stale. Each line goes to its **owner**: the rule file whose `paths:` covers the code, else the nearest nested `CLAUDE.md`, else a doc they link, else a new file in the folder the repo already uses for that area (with the reason no owner fitted); the owner's index file is named |
| which lines | a line is dropped when the map already says it (any file, any section; word overlap is only a pre-filter, near matches are flagged for the writer), when it is a restated command, version, file list or description of the code, a session note (own clone, worktree, shell, tool use, a current bug), stale, or names lean-agent, thread ids, costs, personal paths, emails or ticket numbers. Each kept line is tagged with its evidence (code fact, user correction, review comment, one-off session lesson); only corrections, review themes and traps are upstreamed |
| stale lines | backticked paths and symbols the repo no longer has (`remove` when every name is gone, `review` when only some are); relative paths are resolved beside and above the file, generated or git-ignored paths are skipped; the counts go to you, never into the PR |
| duplicates | lean rules and lessons whose lines are anywhere in the map, and repo lines said twice (the copy that loads in fewer sessions goes) |
| missing context | workers' `missing` reports clustered by words, recurring and not covered by any rule |

The PR body says only what changes for the team: which files, one line each on why. The token table, the tool's own counts and
its findings go to you, not into the PR. After the PR merged, `lean_rules` `retire-upstreamed` (dry run unless
`apply: true`, which needs `ref: origin/main`: only merged, committed text counts) retires the lean rules and review lessons whose
text now lives in the repo files into `rules-pr/retired/<date>-<time>/` so nothing loads twice; `lean_rules` `check` lists the duplicates that remain.

## Compare

"Is lean-agent worth its overhead on this project?" `lean_doctor` `compare` (the desk) answers it without a model judging
anything: in the project folder with lean-agent switched off (`--settings` with `enabledPlugins` false for the installed
`lean-agent@...`), in a throw-away thread-shaped folder and in the desk folder it runs `claude -p "Reply with OK."
--output-format json` and `claude -p "/context"` (local, free) and prints clean / thread / desk side by side: the first
turn's input tokens (measured) and cost, and `/context`'s categories (system prompt, system tools, MCP tools, custom agents,
memory files, skills, messages). On the clean column it switches skills and MCP servers off one at a time to show each share.
The suggestions below the table name the concrete step: another plugin's skills or an MCP server to leave out of the project
profile (`lean_thread profile`: outside it a server is deferred, not removed; the sizes shown are definition sizes, mostly deferred,
not first-turn cost, and a server or plugin the project's threads really used reads "keep"), a big memory file to move into path
rules, rules that never loaded, gaps that look like script candidates. Runs cost a few cents and are capped at $0.25.

**Project profile.** A project can carry an allow-list of MCP servers and plugins (`~/.lean-agent/<project>/profile.json`, written
by `lean_thread profile`, learned from what its threads really called with `fill`). Threads of that project start with it:
plugins outside it are switched off in the thread's settings, MCP servers outside it are deferred (still found by ToolSearch).
`needs: ["azure-devops"]` on `lean_thread new` adds a server for one thread. A project without a profile loads everything, as before.

Task mode (the `compare` skill, run in a thread, only after the user agrees to the cost) runs one read-only task clean and as
a thread on the same model and effort, then a haiku judge compares correctness and completeness only. Reports are saved as
`~/.lean-agent/compare/<date>-<project>.md` with a `history.jsonl`: names and numbers only, never file contents, the task or
the answers; a private project is never compared. `lean_doctor` `compare` with `mode: history` lists them.

## Guards

All fail closed (a guard that throws denies):

- **Desk strict mode**: the desk may read lean-agent state and use its own tools; it may not edit code or run builds. Its shell is limited to read-only status commands (`gh pr view|list|status`, `gh search prs`, `az repos pr list|show`, `git -C <dir> log|status|remote get-url`).
- **Push gate**: see above. The review must be green for the commit each pushed ref points at (not just HEAD).
- **Forge writes by shell (1.0.34)**: a thread (orchestration on or off, private project or not) and every subagent run only READS of `az` / `gh` /
  `curl` / `wget`. For `az` under `repos|boards|devops|pipelines|artifacts` the last word of the command path must be a read verb (`list`, `show`, `query`,
  `get`, `download`, `diff`, `list-*`, `show-*`); `az devops invoke` and `az rest` only as GET without a body. For `gh` under `pr|issue|release|repo|workflow|run|...`
  the verb must be `view|list|diff|checks|status|...`; `gh api` only as GET without fields. curl / wget to a forge host with a method other than GET or
  a body are writes. Every other form (`az repos pr work-item add`, `az boards work-item update`, `gh pr create|merge`, `gh release create`,
  `gh api -X POST`, also in `bash -c`, after `FOO=1`, or in a `python3 -c` argv list) is refused with the action kinds and, where one exists, the closest one
  (`closest kind: ado-pr-workitem-link`). What the user told the thread in its own session is not the desk's approval. Before 1.0.34 a thread's own
  `az` / `gh` passed as "judged by the other guards", which only judge private projects. A link of a PR to a work item that is not yours is refused with
  "linking this PR to WI 4210 changes a work item assigned to <name>, not you: not linking it (say 'link WI 4210 anyway' in the chat to allow once)". Since 1.0.35 the words must NAME the work item ("link WI 4210 anyway", "move WI 4210 anyway" for a state change); the plain "link it anyway" counts only when exactly ONE link request waits for the desk, and then only for that one.
  `git tag` (read forms `-l`, `--list`, `-n`, `--contains`, `--points-at`, `--format` ...), `git describe`, `gh release view|list` are reads for a subagent;
  creating or deleting a tag or a release stays refused.
- **Guarded branches** (every repo): a plain `git push` to `main`, `master`, `develop` or `release/*` (or a project's own `guards.push-deny`
  list in `projects.json`, even an empty one) is refused in the shell guard and in the pre-push hook: "Push your own branch and open a
  pull request". Pushes to a local path or `file://` URL are not checked (`LEAN_AGENT_PUSH_GUARD_LOCAL=1` checks them); the session
  env `LEAN_AGENT_PUSH_GUARD_OVERRIDE=1` skips the check. The hook trusts only `private.list` and refuses pushes (fail closed) when it
  is missing or older than `projects.json`; open any lean-agent session to refresh it.
- **Private projects**: an allow-list, review or not, no override. `git push` and `git remote add|set-url` are refused. Every `gh` or `az`
  call found anywhere in a command (also inside `bash -c`, `$(...)`, backticks, subshells, after `;` `&&` `|`, with global flags such as
  `gh -R o/r`) must be read-only, or the whole command is denied: `gh pr view|list|diff|checks|status`, `gh issue view|list|status`,
  `gh repo view|list`, `gh run view|list`, `gh auth status`, `gh api` with no write method or field flags, `az ... list|show|query|get`.
  Subcommands are matched by position, so `gh issue list --label release` passes. Commands that cannot be parsed (unbalanced quotes,
  `eval`, a `$variable` as program name) are denied. Everything else (gist, workflow run, secret set, ...) is denied as not on the list.
  `git fetch|log|status` pass. A whole-text check also refuses `git push`, `gh ... create|comment|merge`, `-c core.hooksPath=` and
  `GIT_CONFIG_COUNT/KEY_*` anywhere in the command, quoted or not. Residual risk: `ssh`, `flock` and `parallel` are parsed, but code inside `python -c` or other interpreters' strings, `awk system()`
  and `eval` with variables is not; `git push` from them is still refused by the pre-push hook, a backstop installed for
  thread sessions (it chains to the repo's own hooks, husky and git-lfs included, and fails closed if its private list is unreadable;
  `--no-verify` skips it, which is why the shell check refuses that). Other projects only get the push gate and the protected-branch / `--force` guard.
- **Workers**: readers are read-only; an edit grant is explicit (`allow-edit`).

## If the desk tools are missing

`/lean-agent:doctor` runs `scripts/diagnose.mjs` (node, no mod): its first line is a verdict and the next step; only `NOT-DESK-FOLDER` says
to start a new session. Table: [docs/desk-tools-missing.md](docs/desk-tools-missing.md).

## Development

```sh
claude plugin validate plugins/lean-agent
sh plugins/lean-agent/opener/open-desk.test.sh   # opener, with a fake pgrep and claude
sh plugins/lean-agent/hooks/rules-loaded.test.sh
sh plugins/lean-agent/hooks/githooks.test.sh   # hook wrappers (private check + chaining), real git in temp repos
claude plugin test plugins/lean-agent            # mod specs (*.test.ts, *.test.tsx); no sign-in needed
```

Design notes: [docs/design-1.0.md](docs/design-1.0.md). The designer brief for the pane:
[docs/live-map-design-brief.md](docs/live-map-design-brief.md).

## License

MIT
