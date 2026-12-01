# If the desk tools are missing

A session without `lean_doctor` / `lean_thread` is not always "outside the desk folder". `/lean-agent:doctor` then runs
`scripts/diagnose.mjs` (plain node: no mod, no `lean_*` tool, no model call, changes nothing). You can also run it yourself in a terminal:
`node <plugin folder>/scripts/diagnose.mjs [--session <id>]`. Its first line is ONE verdict with the exact next step; the lines after it are the
facts it rests on: the folder (by real path) against `~/lean-agent-desk`, the session id (the skill's argument, `CLAUDE_CODE_SESSION_ID`, or a labelled
guess from the newest session file), the old-desk record (`~/.lean-agent/desk/old-desk.json`) and the current desk (`~/.lean-agent/desk.json`), the
login (`claude auth status`), the plugin's installed version and state (`claude plugin list --json`, else the registry and `enabledPlugins` settings)
against this copy, and what `/lean-agent-setup` checks (desk folder, trust, opener script, launch agent).

| Verdict | What it means | The step |
|---|---|---|
| `OLD-DESK` | this session is the desk that Restart desk replaced (the session id is the one `desk/old-desk.json` records) | continue in the newest session of `~/lean-agent-desk`; what you type here is not seen by the new desk |
| `PLUGIN-DISABLED` | lean-agent is installed but switched off (`claude plugin list`, or `enabledPlugins` false in a settings file) | `claude plugin enable lean-agent`, then `/reload-plugins` |
| `LOGIN` | the Claude login expired or is gone: the mod's flag check cannot answer, so its hooks module is not loaded | `claude auth login`, then send one more message (the module loads at a turn start) |
| `PLUGIN-OLD` | the session loaded another lean-agent version than the installed one, or the installed one is older than this copy | `claude plugin update lean-agent`, then open the desk again |
| `MOD-CRASHED` | the mod's own error log (`~/.lean-agent/logs/mod-errors.jsonl`) or its heartbeat holds errors for THIS session: a hook, a render or a timer threw (the mod caught it, wrote it down and went on) | type `/reload-plugins --force`; send `~/.lean-agent/logs/mod-errors.jsonl` with your feedback (it holds no file contents) |
| `MOD-SLOW` | a step of the mod ran 10 s or longer, or five ran over 2 s (a thread's lean_* tool that ran long, a tool call and a compaction do not count; a desk tool such as `lean_doctor` does from 10 s). The verdict NAMES the culprits: "a lean-agent step ran for 927 s: lean_doctor worktrees ... the worst: lean_doctor worktrees 927 s at 14:02; timer 10s #10 (first-turn watch) 369 x 2.1 s" | for a heavy step: ask the desk "show the worktrees" (a background job answers at once), then "show job"; for a timer: `/reload-plugins --force` and send `~/.lean-agent/logs/mod-errors.jsonl` |
| `MOD-BUSY` | `~/.lean-agent/logs/startup.json` shows, for THIS session, a start phase or an event-loop gap over 5 s: the mod was blocked ("the mod was blocked for 51 s at 13:31: its event loop did not answer; 44 worktrees are registered"); a busy mod cannot answer the app's own calls (the app reconciles the MCP tool servers when it warms a session) and may be dropped | type `/reload-plugins --force`; send `~/.lean-agent/logs/startup.json` with your feedback; `show the worktrees` when many are registered |
| `MOD-UNLOADED` | a heartbeat exists for this session, is older than 3 minutes, and the session is in use: the mod ran here and then stopped without the session ending (Claude Code turned the hooks module off in this process: its own flag check or the login) | `claude auth status`; type `/reload-plugins --force`; if the tools do not come back, send one more message; only then open a new session in `~/lean-agent-desk` (the handover is ready, or the desk record names a session) |
| `MOD-NEVER-LOADED` | no heartbeat file for this session although the plugin is installed and enabled, in a desk or thread folder | look for the `hooks module not loaded` line at the top of the session; type `/reload-plugins --force`; one more message; a new session last |
| `NOT-DESK-FOLDER` | the session runs outside `~/lean-agent-desk` (by real path) | start a NEW session in `~/lean-agent-desk` (or **Open desk** in `/lean-agent`) |
| `SETUP-MISSING` | desk folder, its trust or the opener script is missing | `/lean-agent-setup` |
| `NO-CAUSE-FOUND` | nothing wrong from outside | send one more message in this session; `claude auth status`; `/lean-agent-setup` |

**The window (1.0.43).** `MOD-CRASHED`, `MOD-SLOW` and `MOD-BUSY` count only records of **this session** (its id) written in the **last 60 minutes**. Older records of the same session are ONE line,
`history: 14 slow hooks before 2026-12-01 10:02, last: timer 10s #10 (first-turn watch): not counted`, and the verdict (`NO-CAUSE-FOUND`) names the worst of them and says they are older than the window; the
`counted:` line says what was counted. Before 1.0.43 the records of the 1.0.40 timers (fixed in 1.0.41) kept `MOD-SLOW` alive for as long as the session lived, and the selftest failed on it. The heartbeat's own
counters carry no time of any record, so they are named in the history line and never decide a verdict. A step that is slow **now** is in the window: the handler the verdict names is the one to look at.

The `MOD-*` verdicts come after the causes outside the mod (`OLD-DESK`, `PLUGIN-DISABLED`, `LOGIN`, `PLUGIN-OLD`) and before the folder: they read what the mod left
behind. The mod writes `~/.lean-agent/heartbeat/<session id>.json` (`ts`, `role` desk or thread, `cwd`, `version`, `lastEvent`, `errors`, `lastError`, `slow`) at the
session's start and then at most once per 30 s from the hooks it runs anyway and a 60 s tick (one small atomic write; files older than 2 days are removed at a session's
start), and `~/.lean-agent/logs/mod-errors.jsonl` (`ts`, `kind` error or slow, `sid`, `event`, `message`, the first 5 stack lines, `version`; at most 20 records a minute, 200 KB,
the newest half kept; the home folder is written as `~`). A session counts as in use when the check runs inside it (the environment names it) or its transcript was written in the
last 10 minutes.

## /reload-plugins --force

`/reload-plugins --force` is a Claude Code command that the USER types in the chat box of the session; a model cannot type a slash command, so the desk guide says "tell the
user to type it". It is what worked for a user whose desk lost its tools, `/lean-agent` and the pane in the middle of a session: those three come from the mod and vanish together
when Claude Code stops running its hooks module. It is not in Claude Code's plugin reference (that names `/reload-plugins` only), so it may change; the plain `/reload-plugins`,
one more message (the module loads at a turn start once the engine's flag check answers) and, last, a new session in `~/lean-agent-desk` are the other ways back.

## Without the mod: `/lean-agent:status` and `/lean-agent:pane`

Both are plain files: `/lean-agent:status` is the skill `skills/status/SKILL.md` (offered to the desk and to threads, so the model can run the check by itself; a skill is
invoked by name like `/lean-agent:doctor`), `/lean-agent:pane` is `commands/pane.md` (no skill is named pane; a command with the name of a skill is skipped by the app). They run `node ${CLAUDE_PLUGIN_ROOT}/scripts/diagnose.mjs --session ${CLAUDE_SESSION_ID}` through Bash (the doctor skill's run line) and report its first line and the
next step. `/lean-agent:pane` adds: when the `mod:` line says `ALIVE` and no `MOD-*` verdict came, type `/lean-agent` (the pane is the mod's own UI; the desk opens it by itself),
else "the pane cannot show until the mod is back" and the step of the verdict. There is no command named `lean-agent` in the plugin: the mod registers `/lean-agent`. The generated
desk guide carries one line: with the lean_* tools missing, run `/lean-agent:status` first, make no plan and no task list, and tell the user to type `/reload-plugins --force`.
In strict mode the desk may run exactly that script (`node <a lean-agent folder>/scripts/diagnose.mjs [--session <id>]`) and nothing else with `node`.

## A module that loads late

When the engine loads the hooks module after the session began (its flag check answered later), `session.start` may never reach it. The first hook that runs (`turn.start`,
`prompt.submit`, `tool.call`, `turn.complete`) then registers the four commands (`/lean-agent`, `-feedback`, `-restart-desk`, `-setup`), decides the role (which opens the desk's
pane once) and writes the first heartbeat. A session whose `session.start` did run is unchanged.

## The mod catches its own errors

Every hook, every `ui.render` handler and every timer tick runs through one boundary (`hooks/boundary.tsx`): an exception is written to `mod-errors.jsonl` and answered as if the
hook were not there (`next(e)`; a lean_* tool answers its own error text, a command a text, a pane render a red "pane error" card; the generic tool guard still fails closed). The
engine itself skips a hook that throws or outruns its budget; the boundary makes that visible. Not wrapped: `turn.step`, a streaming hook the engine's static check does not let a
plain wrapper sit on. A hook over 2 s is logged as slow; over 10 s the desk also gets ONE notice per session ("a lean-agent hook took 14 s: event X"). `heartbeat.errors` and
`lastError` carry the counts. The feedback export has one section, "Mod errors since the last export" (a count per event and the three latest messages, anonymised).

## How long the start takes, and a blocked process

`~/.lean-agent/logs/startup.json` keeps the last 20 sessions: `sid`, `at`, `phases` (milliseconds of `register`, `session.start`, the role setup, each step of it over 50 ms with its
name (`step:tool pool refresh`, ...), and the slowest run of each hook kind, `hook:prompt.compose` ...), `maxLoopGapMs` / `maxLoopGapAt` (a 1 s tick measures how late it comes: the
time the process was blocked), the number of registry worktrees (a file read) and the last heartbeat. It is written at the end of the session start and then at most once a minute,
and only when something changed. A slow-hook log cannot show a blocked process (the hooks are not even called while it is blocked); the late tick can.

The start-up paths were audited for the worktree registry (git or `du` per entry). Found and changed: `lean_worktree list` asked git for every registry entry (`delivery.ts`; now
at most 40 per call, 5 s each), `fix` did the same without a bound (`worktreereg.ts pruneStale`; the same bounds), the doctor's three worktree rows ran on every pane refresh
(`doctor.ts`; now only in a heavy check, otherwise only the rows an earlier one kept), and the analysis itself (`worktreeprune.ts`: 5 s per command, 40 per call, 5-minute cache).
Not on the registry and left as they are: `push.ts` and `reviewtool.ts` ask git about ONE thread's own worktrees when that thread pushes or reviews; `denial.ts`, `selfedit.ts`,
`deliver.ts` and `preflight.ts` only read `worktrees.json`. Session start, each hook kind, the tool registration and the pane run no git and no `du` for the registry:
`hooks/startup.test.ts` proves it with 44 entries whose git answers after 2 s.

## Heavy work never runs in the desk

1.0.41: the desk's mod does only milliseconds of work per hook, tool call and timer. The worktree analysis, a prune, the cleanup, the selftest, the feedback export and the live-thread index run as
**background jobs** (a detached node process, low priority, one at a time): the desk call answers at once ("started j1 ... ask: show job j1"). What each hook, tool action and timer is allowed to
do is a table with a spec that fails when a handler exceeds it: [timers.md](timers.md); the jobs themselves: [jobs.md](jobs.md).

## Look at the worktrees without the mod (safe terminal commands)

When the desk is stalled or its tools are gone, these commands only READ. Nothing here deletes, moves or prunes anything; deleting is a separate decision (the desk's "prune the worktrees"
after you typed it). `du` over a huge tree can take minutes: run it in a second terminal, it does no harm.

How big is each worktree folder, biggest first, and the total:

```sh
du -sk ~/.lean-agent/worktrees/*/* 2>/dev/null | sort -rn | head -50
du -sh ~/.lean-agent/worktrees
```

Which worktrees git knows for a repository, and which it would drop (a dry run: it removes nothing):

```sh
git -C <repo> worktree list
git -C <repo> worktree prune --dry-run -v
```

Folders under a worktrees directory that git does NOT list (orphans; read-only: `git worktree list`, `grep`, `printf`). Tested with `sh` (dash):

```sh
repo=<the project's main checkout>
dir=$HOME/.lean-agent/worktrees/<project>
listed=$(git -C "$repo" worktree list --porcelain | grep '^worktree ' | cut -c10-)
for d in "$dir"/*/; do
  d=${d%/}
  [ -d "$d" ] || continue
  if printf '%s\n' "$listed" | grep -Fxq "$d"; then :; else printf 'not listed by git: %s\n' "$d"; fi
done
```

What a lean-agent job or hook is doing (a job is a node process named `job.mjs`; its progress and log are plain files):

```sh
ps -eo pid,etime,args | grep job.mjs
tail ~/.lean-agent/jobs/*.log
cat ~/.lean-agent/jobs/current.json
```

## Heavy work is bounded

The doctor's worktree analysis (a git call per worktree, `du` per SAFE one) used to run uncached on every doctor check, and the pane's Health card ran that check every 30 s; a
timed-out run kept going. Now: every git / `du` of the analysis has a 5 s timeout, at most 40 worktrees (and 40 registry entries, and 40 orphan folders) are analysed per call (the
rest is named "not analysed: N more"), the answer is kept 5 minutes per repository (by its worktree list, the registry and the rules of the run), `claude agents` has a timeout and
one listing at a time, and the pane's refresh shows only what an explicit step (`lean_doctor check`, `worktrees`, `fix`, `/lean-agent-setup`, the feedback export) kept; it computes
nothing. See [worktree-space.md](worktree-space.md) for the orphan folders and the size warning.

`desk.json` naming another session is shown as a fact only: just the mod writes it, so a new desk whose hooks module is not loaded leaves it stale,
and calling that session "old" would hide the real cause. `PLUGIN-OLD` compares versions only when the script lives in the plugin cache (a dev copy
gets a note). A login that `claude auth status` still calls logged in is never `LOGIN`, whatever its expiry time says.

The table is in the order the script decides in; the facts below the verdict still show every finding. Only `NOT-DESK-FOLDER` says "start a new
session". The old desk itself keeps `lean_doctor` and `lean_thread` (the role comes from the folder), and every prompt typed there gets one line:
"this desk was replaced by a newer one at 09:41 UTC (the newest session in ~/lean-agent-desk): continue there. Anything you type here is not seen by
the new desk".

## What the script cannot see

Whether the engine loaded the hooks module in the live process. The engine says so at the top of the session:

```
lean-agent: hooks module not loaded: hooks modules are turned off for installed plugins in this process: this wake's flag fetch has not answered the rollout switch; they load at a turn start once it reads on
```

That line means the engine's own flag check has not answered (an expired login, or no network): fix that (`LOGIN`), then send one more message. Nothing
else in this session loads the mod until it does.
