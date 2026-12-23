# Timers, hooks and tool actions: what the desk's mod may spend

The rule (1.0.41, from a field report): **the desk has no slow downs, it needs to run agents.** The desk's mod does only milliseconds of work per hook, tool call and timer.
Everything heavier (the worktree analysis, size measuring, cleanup passes, the selftest's probe wait, the feedback export, orphan analysis, anything that spawns more than one process
or reads more than about 1 MB) runs **outside the mod**, as a detached background job ([jobs.md](jobs.md)) or in an agent.

What happened: a desk with 44 worktree folders (33 listed by git) and about 2000 thread folders showed "MOD-SLOW: a lean-agent hook ran for 927 s (369 slow hooks in this session, the last:
timer 10s #10 2.1 s)". Two causes, both found by reading and by the counting spec below:

- `show the worktrees` ran the whole analysis (git per worktree, `du` per folder, the orphan walk) inside ONE tool call. Each command had a timeout, the whole had none.
- The desk's 5 to 60 s timers each listed EVERY thread folder and read every `thread.json` (the wake sweep and the finish sweep did it twice a tick, plus delivery, continue, stall,
  restart, budget ...), and the pane's refresh built its view the same way. A tick that reads 2000 files costs seconds. The timer called `timer 10s #10` is the first-turn watch: it listed
  all folders to find the one or two threads with a restart record.

## Cost classes

| Class | What a handler may do per run |
|---|---|
| `instant` | no process (the mod's own file helpers `mv` / `rm` / `tee` / `mkdir` do not count), no directory scan (a listing of more than 50 entries), no file over 1 MB read, at most 60 file operations |
| `light` | at most ONE process (timeout at most 15 s; `claude agents` is listed once per 10 s for all timers together), no scan, at most 150 file operations: the work is O(live threads) |
| `job` | starts a background job and returns at once: exactly one detached `sh`, a few file reads, no git, no `du` |
| `report` | an explicit, user-asked report or setup step; O(live threads), never O(every folder); each one has its own measured ceiling that may not grow |

`hooks/desknever.test.ts` runs every handler of this table in a big desk (44 worktrees, 2000 thread folders of which 15 live, a 27 MB ledger, git that would throw if it were run) through a
counting host and fails when a handler exceeds its class, spawns a process it should not, or costs more with 2000 folders than with 200 (it walks the live threads, never every folder).
It also fails when the desk registers a timer that has no row here. The capability is `desk-never-slow` (`capabilities.json`).

What made the timers cheap: `hooks/threadidx.ts` keeps `~/.lean-agent/threads-live.json` (the open and parked threads, the newest closed ones, a count; `threads.ts save()` keeps it current,
a background job builds it and rebuilds it every 6 hours); the first-turn watch has its own small index; `ensureGitHooks` runs at most once a minute in the 10 s sweep; the pane's
view is built at most every 8 s and for the live threads only.

## Timers (the desk)

Measured in the big desk, one steady-state run (file operations, with the thread folders at 2000 and at 200: the same). `#` is the number in the mod's error log
("timer 10s #11 = first-turn watch"): the order of registration.

| # | Period | Name | Class | File ops | What it does |
|---|---|---|---|---|---|
| 0 | 10 s | delivery sweep | light | 115 | wake sweep, finish sweep, unread reports, the direct-send / unanswered-question watch |
| 1 | 10 s | selftest start | job | 5 | is a selftest due (once per version)? then START the selftest job. The probe thread's answer is read by the JOB, not by a timer |
| 2 | 10 s | continue pending | instant | 47 | a turn that ended with "next:" is continued by script |
| 3 | 5 s | held replies | instant | 0 | a covered reply held for its window is sent. Each tick also hands the desk's outcome teller to `deskactions.ts` (`setOutcomeTeller`: one assignment, no work); what it does when a released hold has been sent is the "outcome message" below |
| 4 | 10 s | approve-all end | instant | 0 | an [approve-all](approve-all.md) window that is over: one summary to the user and the desk (two or three store reads, nothing while none is stored) |
| 5 | 60 s | goal chaser | instant | 6 | a goal untouched for an hour gets one status message |
| 6 | 60 s | usage-limit resume | light | 32 | a thread blocked by the usage limit is resumed after the reset; a thread a machine restart killed is resumed (`bootresume.ts`) |
| 7 | 30 s | desk compaction | instant | 2 | the desk compacts itself over its context limit |
| 8 | 30 s | parent-guide guard | instant | 4 | a stale parent guide that reappears (stat only) |
| 9 | 30 s | scheduled sends | instant | 1 | due lines of `scheduled.jsonl` go to their thread |
| 10 | 30 s | thread auto-restart | light | 18 | a thread over its context limit is restarted once idle |
| 11 | 10 s | first-turn watch | instant | 2 | a restarted session that shows no sign of work: one kick, one alert (it reads its own index file; 1.0.40 listed every folder: 2.1 s a tick) |
| 12 | 30 s | older-version restart | light | 1 | idle threads on an older plugin version are restarted from their handover |
| 13 | 10 s | checkpoint restart | light | 17 | a thread that called `lean_run checkpoint` is restarted by script |
| 14 | 15 s | model change | light | 16 | a stored model / effort is applied by one restart once idle |
| 15 | 15 s | login watch | instant | 17 | threads that cannot run because the login failed: one alert |
| 16 | 30 s | az login watch | instant | 1 | the Azure DevOps login: one alert, one "works again" |
| 17 | 30 s | stall watch | light | 120 | a working session with no tool call for `threads.stallMinutes`: one notice |
| 18 | 60 s | plan windows | instant | 1 | a notice at 80 % and 90 % of a plan window |
| 19 | 10 min | cleanup check | job | 5 | is the daily cleanup due? then START the cleanup job (1.0.40 ran the whole pass inside this timer) |
| 20 | 60 s | cleanup question | job | 5 | is the once-a-day cleanup question due (config, one store read)? then START the scan job; with today's scan, tell the idle desk to ask the ONE question (1.0.52) |
| 21 | 60 s | budget parks | light | 113 | low-priority threads parked while the 5 h window is hot; weekly stop; soft checkpoint / budget |
| 22 | 60 s | thread index | job | 1 | is the live-thread index missing or 6 h old? then START the index job |
| 23 | 15 s | job progress | instant | 1 | one stat of the job pointer, a read of under 4 KB when it changed: the Health row "job j1: 18 of 44" and ONE notice when a job finished; a pressed PR check's report is submitted to an idle desk (a store read only while one may wait) |
| 24 | 15 s | doctor rows | job | 4 | the pane's Health rows: adopts the rows of a finished `check` / `fix` job (one stat of the pointer, one read), STARTS a check job when there are none, they were dropped or are 10 minutes old (1.0.42 ran the whole doctor check inside the pane's render) |
| 25 | 60 s | schedules | instant | 1 | scheduled scripts and threads ([schedule.md](schedule.md)): one signed-store read; a due slot starts ONE detached runner (one `sh`, like a job) or a fresh thread; a finished run is ONE desk notice. A catch-up of the same tick runs at the session start |
| 26 | 5 s | pane refresh | instant | 0 | `ui.invalidate`: the pane renders again (its cost is the `ui.render` hook, below) |
| 27 | 15 s | toasts | light | 2 | toasts for what is waiting and for done reports (shares the pane's view, built at most every 8 s) |
| 28 | 60 s | heartbeat | instant | 1 | the heartbeat file (one small write at most every 30 s), so an idle desk shows as alive |
| 29 | 1 s | loop tick | instant | 0 | measures the event loop (arithmetic only; `MOD-BUSY` reads it); also starts what the session start queued (`hooks/afterstart.ts`) |

Two paths that are not timers of their own but run inside them, each with a row in `desknever.ts`:

| Path | Class | File ops | What it does |
|---|---|---|---|
| pane approvals count | light | 40 | the number behind "Revoke all approvals (N)" and a thread card's button: the approvals list (`revokeall.ts`) over the LIVE threads of the index and their grants, built once per cold view build (at most every 8 s), never a scan of the folders. 1.0.41 first listed every folder (2471 operations in the big desk): it now reads `threads-live.json`. 1.0.47: it also counts the own-PR lines of the pane (the view hands the notices it already read; a caller without them lists the notices folder once and reads the `ownpr_*` files, at most 500), the same cost with 2000 folders as with 200 |
| pane PR rows | instant | 12 | 1.0.48: each live thread's card with a PR: its link and the last "Check PR" snapshot (`pr-check.json`, one read per thread with a PR; no process, no forge call). The check itself is a job started by the button or `lean_thread pr-check` (a `job` row of the tool table in `desknever.test.ts`); **no timer polls a forge**. 1.0.61: My open PRs draws `my-prs.json` (one read); the forge's list is read only by the Check PRs job |
| outcome message | light | 48 | the thread is told what a sent request did (id, link, status): one internal message into its inbox (a closed thread is not reopened). Called by the hold timer (a released hold), by an Approve and by the pane; the one process is the once-a-minute git hook refresh every `lean_thread` call makes |

The model rows of `lean_doctor check` / `stats` and the stale-session row read the live threads and the newest 60 closed ones, not every folder, and the "N closed" count of `lean_thread list` is the index's (a drift is healed by its 6-hour rebuild).

A thread session has its own two: the status line every 5 s (reads the thread's own files) and the heartbeat. They are not part of the desk's table.

## Hooks that run on every prompt and tool call

| Hook | Class | File ops | Notes |
|---|---|---|---|
| `prompt.submit` (the user's typed prompt: records it, relays, rules) | instant | 59 | no process |
| `tool.call` (the guard: every Read, Bash, Edit ... of the desk) | instant | about 20 | plus the mod's own file helpers; never git, never `du` |
| `ui.render` (the pane) | light | see the next section | no process since 1.0.43 (budget 50 ms, "Budgets" below) |
| the others (`turn.complete`, `session.compact`, `session.start` ...) | instant | | `startup.test.ts` proves the session start runs no git and no `du` for the registry; the slowest run of each hook kind is in `~/.lean-agent/logs/startup.json` |

## The pane's view (the `ui.render` hook)

The pane refreshes every 5 s. The 5 s timer's refresh reuses a view under 8 s old (`loadViewCached`); a mount, a pressed button or a resize builds it now: the live threads, the newest 40 closed ones and a closed one that still has an
unread message. Cold build in the big desk: 486 file operations (40 of them the approvals count, below), no scan, no process, the same with 200 folders (class `light`, ceiling 600 operations and 10 listings).
Since 1.0.43 a refresh the 5 s timer asked for never waits for the rebuild: a view up to a minute old is shown at once and the rebuild runs on in the background (the cold build is about 490 engine calls, 1.5 s at
3 ms each); only a mount, a press, a resize or no view at all waits for one. The render starts no process and runs no doctor check: the sessions come from the agents snapshot (below) and the Health rows from the last check job's rows in memory. 1.0.42's render ran the doctor
check (four processes, 900 file operations) every 30 s and `claude agents` every 10 s: 2.0 to 4.1 s per render in the field.

## The render path (1.0.48, "desk-handlers-fast")

Field 1.0.44 and 1.0.45: slow `ui.render` records of 2.5 to 4.6 s with the phase "process tail -c 0.2 s, 600 to 900 file ops" and one "tail:toast baseline 4.3 s, 596 file ops". Measured on 1.0.47 in a canned desk
(`hooks/renderpath.test.tsx`: 2000 thread folders, 15 live threads, 12 open with a worker grant, 55 rows in the list, a 50 MB usage ledger, a toast baseline file, 200 inbox rows): every build of the view still ran
`tail -c +N` on the usage ledger (the window's rows are re-read whenever the ledger has grown, and every request of every session grows it; the per-host memo never held because the pane makes a new host each render) and spawned the
sessions refresh, and read `config.json` 47 times, `memory/items.json` 18 times and every `thread.json` 2 to 3 times. The 600 to 900 operations of the field were this, not the named process: the process was 0.2 to 0.4 s of 2.5 to 4.6 s.

What the render does now: it reads memory and snapshot files only, each file at most once per build (`hooks/renderhost.ts`: a build-scoped memo, and a count of the real file operations and the time of every named step).

- no process: the usage ledger is read by the 15 s toast tick (`warmUsage`, the ONE tail) and by tool calls; the render reads the snapshot from memory (`ledger.ts` snapshot; with none yet: `rollup.json` as it is, no rows, and a ledger of at most 1 MB by one `fs.read`). The sessions refresh is the tick's and the 10 s delivery sweep's, never the render's.
- no directory listing of the thread folders (the live index, `threadidx.ts`); the 4 to 9 listings that remain are the projects, the scripts, the notices and the desk's folder.
- the 5 s timer's refresh keeps what changes slowly: a CLOSED row (`thread.json`, `notes.md`) for 20 s and the slow files of a live card (`context.json`, `contextstop.json`, `checkpoint.json`, `grants.json`, `history.jsonl`, `notes.md`) for 30 s. A mount, a press and a resize read them again. A card can therefore show a push record, a grant or a context size up to 30 s late on a timer refresh.
- the slow log's `phase` covers the whole call: "render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s)", then "rest: N file ops" for what ran outside the view (the cards, another handler's work meanwhile), so the next field record says which step was slow.

Measured on the canned desk (counts of the engine's own fs / process events; NOT the user's real desk, where thread and file counts differ; wall time is not asserted). Spawns do not count the mod's own file helpers (`mv`, `rm`, `tee`, `mkdir`):

| Phase | 1.0.47 spawns | reads | stats | lists | exists | 1.0.48 spawns | reads | stats | lists | exists | fs total before / after |
|---|---|---|---|---|---|---|---|---|---|---|---|
| first render of the pane (mount, both surfaces) | 2 (`sh` sessions refresh, `tail -c +N`) | 476 | 7 | 9 | 2 | 0 | 595 | 5 | 8 | 3 | 494 / 611 (see below) |
| render after a state change (press: ack all) | 3 (sh, tail, `mv` helper) | about 475 | about 3 | about 9 | 2 | 0 (+1 `mv` helper: the ack write) | 299 | 2 | 4 | 2 | about 490 / 308 |
| view build, cold (mount; view builder alone) | 2 | 475 | 6 | 9 | 2 | 0 | 292 | 2 | 4 | 2 | 493 / 300 |
| second render, cached (timer, view under 8 s old) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 / 0 |
| refresh (timer, view 9 s old, the background rebuild) | 2 | 472 | 5 | 9 | 1 | 0 | 91 | 2 | 4 | 1 | 487 / 98 |
| render right after a state change (view builder alone) | 1 | 475 | 5 | 8 | 2 | 0 | 292 | 2 | 4 | 2 | 490 / 300 |
| the 15 s toast tick's usage read (new) | | | | | | 1 (`tail`) | 11 | 3 | 2 | | about 15 |

The first mount of a desk session is two cold builds in the spec's engine (611 = 2 x 300 plus the mount): the pane's first mount renders twice there; both are fresh builds by design (a mount builds now). The numbers do not change with the number of folders (200 or 2000: same counts, asserted). Ceilings the specs pin (`renderpath.test.tsx`, `desknever.ts`): cached render at most 10 operations (measured 0), timer refresh at most 111 (measured 98 in 1.0.48; 1.0.61 adds the one read of `my-prs.json`), a build the user asked for (mount, press) at most 330 (measured 300) and the first mount at most 640; every phase 0 spawns, the refresh at most 6 listings.

Where the target was not reached: a build the user asked for (mount, press, resize) is 300 operations, not 120. The floor is the live threads' own state: 15 live threads read `thread.json`, `inbox.jsonl`, `consumed.json`, `waiting.json`, `activity.json` and, fresh, six more each (165), plus the desk's own 40 shared files. It does not depend on the 2000 folders. Going below needs one per-thread card snapshot file written by the thread's events, which is a larger change than this fix.

## The agents snapshot and the doctor rows (1.0.43)

`claude agents --json --all` takes 2 to 4 s on a desk with hundreds of sessions. The timers that want the running sessions (checkpoint restart, delivery sweep, usage-limit resume, continue, stall, restart ...) and the pane's
view used to wait for it (4.3 and 6.0 s, 6.1 s, 2.2 s, 2.0 to 4.1 s in the field log). Now `hooks/agentsnap.ts` keeps `~/.lean-agent/agents-live.json` `{ at, rows }`: a detached low-priority `sh` (one spawn that
returns at once, one running at a time) writes it atomically; a handler reads it (a stat, a read only when it changed) and asks for a refresh when it is older than 10 s, never waiting for it. The refresh is bounded (30 s: a hung `claude` is killed, one refresh at a time, a run marker claimed atomically). A snapshot older than a
minute, a failed listing (`{ at, exit }`) and "none yet" are no listing (`null`), which every caller already reads as "do not act on a guess". A call that ACTS on the answer right away (a stop, a restart, a resume,
`lean_thread restart`) still asks `listAgents`: fresh, awaited, the user's own order.

The pane's Health rows come from `hooks/doctorsnap.ts`: the "doctor rows" timer starts a `check` job (key `pane`, silent) when there are no rows, a press dropped them or they are 10 minutes old, and adopts the rows of
the newest finished `check` or `fix` job. A press that changes the setup keeps the old rows on screen until the new ones are there.

A known limit: the role lookup by session id reads the live index; in the first minute after an update, before the index job has built it, a desk with more than 100 folders looks at the 150 newest folders only, so a live
thread older than that, resumed in that minute, is recognised by its folder (a thread's own working directory), not by its session id.

## Budgets (1.0.43, "desk-handlers-fast")

The wall-time budget of each handler of the desk. One call to the engine ($.fs, $.process, $.env ...) costs about 3 ms, so a budget is also a number of calls: `hooks/slowphase.ts` has the numbers, the specs
(`deskfast.test.ts`, `desknever.test.ts`) fail above them (the counts are exact, the wall time uses 10 times the budget so a loaded CI machine does not fail it). The slow log (`logs/mod-errors.jsonl`) names the
`phase`: the longest process or step that overlapped the slow record ("process claude agents 2.1 s, 480 file ops") and the `budget` of its handler.

| Handler | Budget | What makes it that | 1.0.42 in the field (one desk session) |
|---|---|---|---|
| `session.start` | 300 ms | the session id is looked up in the live-thread index (15 reads), HOME is asked once per host, the rules sync of a thread, the heartbeat prune, the git hook wrappers and the pane's first toast pass run AFTER the hook (`afterstart.ts`: the 1 s loop tick or the first prompt) | 5.3 to 5.4 s, every start: a scan of all 2000 thread folders (list + a `thread.json` read each) for the session id, twice for a thread |
| `ui.render` | 50 ms | memory and small snapshot files only: the agents snapshot, the doctor rows, the 8 s view cache; no process, no scan (1.0.48: also no usage-ledger tail, every file once per build: "The render path") | 2.0 to 4.1 s, one every 30 to 60 s |
| a timer tick | 100 ms | the live index and the agents snapshot; anything heavier is a job (`job` class) | checkpoint restart 4.3 and 6.0 s, delivery sweep 6.1 s, usage-limit resume 2.2 s (each waited for `claude agents`) |
| a desk tool call | 500 ms of the mod's own work | `lean_doctor check` / `fix` and the heavy actions are jobs; `lean_thread` actions read the live threads | `lean_doctor check` 2.1 and 3.4 s, `fix` 2.2 s, `lean_thread new` 2.3 s (twice), `approve-action` 3.1 s |
| a waiting tool (`lean_run`) | not counted | the call waits for a child process the thread asked for (a test run, a CI check) with the desk's loop free: no slow record, no MOD-SLOW | 4.8 to 37.6 s, logged as slow |

What is left of the 500 ms for `lean_thread new` / `start` / `restart` and `approve-action` is the call's own child process: `claude --bg` (the session starts) and the forge request (curl or gh). They are
awaited, not computed: the loop is free while they run, and the slow record's `phase` says `process claude --bg 2.1 s` or `process curl`. Making the start itself a job needs a reply that carries the new session id
later (a "started, result follows" protocol for `thread.json`'s `sid`): it is not in this release.

## Tool actions

| Tool action | Class | Notes |
|---|---|---|
| `lean_doctor worktrees`, `cleanup`, `selftest`, `export`, `remote-sessions` | job | answer "started jN ..." at once, or the fresh result (under 5 minutes) of an earlier job, or the progress of the running one |
| `lean_doctor prune-worktrees`, `cleanup-run` | instant when refused; job when ordered | the typed-order gate is checked in the mod; the removal is a job |
| `lean_doctor job [name]` | instant | the newest jobs, or one job with progress, partial results and the result |
| `lean_doctor check`, `fix` | job | 1.0.43: both start a background job (`jobwork.ts` `checkWork` / `fixWork`) and answer "started jN: doctor check, a few seconds; ask: show job jN" at once; the rows are in the job's result and, for the pane, in memory (`doctorsnap.ts`). 1.0.42 ran them in the tool call: 2.1 and 3.4 s (check), 2.2 s (fix), with four to 55 processes and 900 file operations. The worktree rows of a check come from the last analysis job. The `fix` also puts the desk's model pin back (engine calls, a few reads) |
| `lean_doctor stats` | report | 2300 file operations (reads the usage rollup, the ledger tail and the threads that have usage) |
| `lean_doctor` mcp, context, overhead, window, memory, refusals, mcp-env, dismiss-old-desk, restart-older, budget-reset, handover | report | a few dozen file operations at most |
| `lean_thread list` | report | the live threads (`closed` and `all` list every folder: the user's own ask) |
| `lean_thread projects` | report | under 100 file operations |
| `lean_thread action-list` | report | 130 file operations: it ends with the list of every approval (one `grants.json` read per live thread, never a folder scan) |
| `lean_thread revoke-all` | report | without the user's typed order it only lists and refuses (130 file operations); with the order it takes every approval back, a write per grant (173 file operations in the big desk, 12 live threads each holding a worker grant; ceiling 300). The pane's "Revoke all approvals" press is the same code |

## Adding a timer or a tool action

Add its row to `hooks/desknever.ts` (period, name, class, a `run`) and, for a tool action, to `TOOLS` in `hooks/desknever.test.ts`. A timer needs a name in `every(...)` in
`register.tsx` (the mod's error log prints `timer 10s #11 = first-turn watch`, so a slow one names itself). A handler that needs more than its class allows is not a timer: start a job.
