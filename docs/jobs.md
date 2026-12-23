# Background jobs

Since 1.0.41 the desk's mod never runs a heavy step itself ([timers.md](timers.md) has the rule and the table). A heavy step is a **job**: a standalone node script
(`scripts/job.mjs`) that the mod starts detached and at low priority, and that writes its progress to `~/.lean-agent/jobs/`.

| Kind | Started by | What it does |
|---|---|---|
| `worktrees` | `show the worktrees` (`lean_doctor worktrees`, a thread's `lean_worktree prune`) | the whole worktree analysis: git per worktree, the orphan folders, the size cache (`space.json`, one `du` at a time, cut at 5 s: "too big to measure (cut at 5 s)"); keeps the rows the doctor's check shows |
| `prune` | `prune the worktrees` after your typed order | removes the SAFE worktrees and orphan folders (`git worktree remove`, never `--force`); the gate is checked in the mod before it starts |
| `cleanscan`, `cleanrun` | the daily cleanup question (1.0.52): `cleanscan` counts the four groups (read-only, a 60 s timer starts it at a quiet moment once a day); `cleanrun` removes what you said yes to | counting; removal of the offered worktrees (resumable steps) and gone-remote branches |
| `cleanup` | the daily check, `lean_doctor cleanup` (a dry run), `cleanup now` | the automatic cleanup pass or its dry run; the gate of `cleanup now` is checked in the mod |
| `selftest` | once per version, or "run the selftest" | the checks (60 s at most), then the wait for the probe thread's answer (5 minutes at most): in the job, never in a desk timer |
| `export` | `/lean-agent-feedback`, the pane's Feedback export, `lean_doctor export` | builds the anonymised export file (it reads ledgers and transcripts) |
| `remotes` | `lean_doctor remote-sessions` (1.0.68) | lists the Remote Control sessions closed threads left (ids, titles), read from their transcripts; changes nothing ([threads.md](threads.md#remote-control-rows-in-the-apps-sidebar-1068)) |
| `prlearn` | the pane's **Learn from PRs** (1.0.69) | reads your 5 newest merged PRs per registered project and writes the new reviewer comments to `~/.lean-agent/<project>/pr-learn/`; the desk's job timer starts the threads ([review.md](review.md#learn-from-prs-1069)) |
| `index` | a 60 s check, silent | rebuilds `threads-live.json`, the list of live threads the desk's timers walk |
| `check`, `fix` | `lean_doctor check` / `fix` (1.0.43), and for `check` the 15 s "doctor rows" timer (key `pane`, silent: no notice) | the doctor's check (or the setup repair, then a check) in a process of its own; the rows are in the job's result and in `doctor-rows.json`, which the pane reads. 1.0.42 ran them in the tool call (2.1 to 3.4 s) and the pane's render ran the check every 30 s |

## What you see

- The desk answers at once: `started j1: worktree analysis, 44 worktrees, about 2 min; it runs outside the desk (low priority) and the desk stays free; ask: show job j1`. The same
  question again while it runs shows its progress; a finished result younger than 5 minutes is shown without starting anything.
- The pane's Health shows `job j1 worktrees: 18 of 44 (2 min)` while it runs and for ten minutes after, and the desk gets ONE notice when it finished (or failed, or was interrupted).
- `lean_doctor job` lists the newest jobs; `lean_doctor job j1` shows one: progress, the partial results found so far, and the result. "show job" is enough to ask for it.
- A job that does not finish: the file says `interrupted` when its process is gone (a new session never reads "running" for good), or `stopped by its own deadline` after
  `jobs.maxMinutes` (default 15); what it found stays in the partial results. Since 1.0.66 a running job writes its file at least every 20 s; one that is silent for 2 minutes
  reads `no sign of life for 3 min` for every reader (the desk's answer, `show job`, the Health line). That is not an end (a laptop that slept wakes the job, and its real
  end is told): it still holds its group, and you can cancel it. A job whose work stops waiting for anything is marked failed by its own script instead of ending silently;
  a job with no pid 30 s after its start reads as failed for every reader.
- **Cancel a job**: `lean_doctor job j1 cancel` (action `job`, name `j1 cancel`); every "is still running" answer names it. It writes `jobs/j1.cancel`, which the runner
  reads at each write (within 20 s) and then ends itself as `cancelled by you`. When `ps -ww` shows that pid still runs this job's script, its children (`pkill -TERM -P`) and the
  runner get TERM; once the process is gone (or never started) the job is marked failed and its locks are freed at once. When it still runs or cannot be checked the
  answer says so and the locks stay until the runner has stopped. (The runner shares the desk's process group, so the group is not signalled; a grandchild may finish its step.)

## How it works

- A job waits only for a running job that writes the same state (1.0.66; up to 1.0.65 every job waited for any other): a job of its own kind, or one of its group.
  Groups (`GROUPS` in `scripts/bgjob-core.mjs`): `wt` = `worktrees`, `prune`, `cleanup`, `cleanrun`, `fix` (worktrees, branches, the registry `worktrees.json`, `space.json`);
  `doctor` = `check`, `fix` (`doctor-rows.json`, the setup files). The read-only kinds (`prcheck`, `prlearn`, `check`, `cleanscan`, `budget`, `index`, `export`, `selftest`) run beside a
  cleanup. `jobs/lock-<group>.json` names the pid of each; a second job of the group refuses while that process lives, and the mod answers "job j1 is still running ...
  to stop it: lean_doctor job j1 cancel" instead of starting one. Two jobs that run at once share the pointer (the Health line); every end is also a row of `jobs/ended.json` (the newest 12), which the 15 s timer reads when it changed, so the desk is told of each end once (`jobs/told.json` keeps the ids).
- Files, all written atomically: `jobs/<id>.json` (kind, started, pid, state, progress done / total, partial lines, result, finished, error), `jobs/current.json` (a pointer under 4 KB:
  what the mod's 15 s timer reads), `jobs/<id>.args.json`, `jobs/<id>.log` (what the script printed: the reason when it did not start), `jobs/told.json` (the job the desk was told about).
  The newest 30 are kept.
- The script needs no mod. It loads the mod's own analysis code (`hooks/*.ts`) through node's type stripping (node 22.18 or newer; with 22.6 to 22.17 it restarts itself with
  `--experimental-strip-types`; older node: see [Which node](#which-node-1063)) and a node host (`scripts/jobhost.mjs`): the analysis code is the same code the mod's specs run,
  so there is one spec set. It keeps working if the mod unloads or the session ends. The protocol (`scripts/bgjob-core.mjs`) is plain functions, shared by the mod and the script.
- Start command (one process spawn that returns at once): `sh -c 'log=$1; shift; nice -n 10 "$@" >"$log" 2>&1 </dev/null &' sh <log> <node> <plugin>/scripts/job.mjs <kind> <id> --home <home> --args <file>`.
- Typed orders (`prune the worktrees`, `cleanup now`) are recorded by the desk's own `prompt.submit` hook, in the mod's store: the job cannot see that store, so the mod checks and spends
  the order BEFORE it starts the job. A cleanup that finds nothing could be looked at does not give the order back (the user types it again).

- A timer that starts a job (the selftest once per version, the daily cleanup, the thread index) does not start the same kind again for an hour (ten minutes for the index) after a failed or interrupted one:
  the failure is announced once and "show job" has the reason; the desk is never left starting a job every 10 s.
- A typed order is checked and spent only when no job runs: while one does, the desk answers "job j1 is running ... your order is not used: ask again when it has finished".
- An analysis is reused for 5 minutes, but not after a prune or a cleanup pass finished: what it listed may be gone.
- Until the live-thread index is built (the first minute after an update, or when its job cannot run), the desk's timers walk the 150 newest thread folders: never nothing, never every folder.

- 1.0.48: `prcheck` is a job kind too (the card's **Check PR** button and `lean_thread pr-check tN`; [pane.md](pane.md#the-pr-on-a-card-and-check-pr-1048)). It is started only by that button or step, never by a timer, and it only
  reads the forge (GET) and writes `threads/<tN>/pr-check.json`. 1.0.67: started by a button, its end is a [report to the desk](pane.md#the-report-to-the-desk-1067) instead of the one-line notice.

## Which node (1.0.63)

**Requirement: Node 22.6 or newer** for the jobs (the doctor check and fix, the PR check, the selftest, the worktree analysis, cleanup, export) and
for the [schedule runner](schedule.md); 22.18 or newer needs no flag. Why 22.6: the job loads the mod's `.ts` files through node's type stripping
(22.6 with `--experimental-strip-types`, on by default from 22.18), and its loader hook needs `module.register` (20.6 / 18.19), which Node 16 does not have.

The mod picks the node to start (`hooks/nodepick.ts`), without a model and before the start:

1. config `jobs.node`: an absolute path (`/...` or `~/...`; a sensitive key: set only on your own words or your Approve, since it chooses the program the mod runs). It must be a regular executable file that group and others cannot write, outside your registered projects and `~/.lean-agent/worktrees`. Too old or unsafe: the start is refused, the reply names it.
2. else the first `node` of the PATH (absolute entries only), when it is 22.6 or newer (what ran before 1.0.63); later PATH entries, which the shell would never run, are not asked;
3. else the newest new-enough one of nvm (`~/.nvm/versions/node/*`), fnm, asdf, `/opt/homebrew/bin`, `/usr/local/bin` and Volta, each only when it is such a safe file.

The probes run in parallel (`--version` 2 s, about 3 s in all); the pick is kept in the mod's store for a day per (`jobs.node`, PATH) and the
binary's real path, and after a day the same node is asked again first; a refusal is kept 5 minutes. A node that does not answer `--version` is
asked once more (5 s), and that refusal ("did not answer --version") is not kept; a scheduled run then waits for the next tick without spending its
slot or counting a failure. A job that ends with the guard's old-node error drops the kept pick. When no node is new enough the job is not started:
it is recorded as a failed job at once (so the timers' backoff, the notice and the Health card see it), e.g. `could not start the doctor check job: lean-agent jobs need Node >= 22.6 (this
is v16.20.2 at ~/.nvm/versions/node/v16.20.2/bin/node): lean_config set jobs.node <absolute path of a node 22.18+>, or put a newer Node first on the PATH`
(up to 1.0.62: "the job did not start within 30 s"). When the mod sees no node at all it starts plain `node` as before.

`scripts/job.mjs` is a guard with no static import: its first log line is `lean-agent job <kind> <id>: node v22.20.0 at <path>`; on an older node
it prints the same message, marks the job failed (job file and pointer) and ends, instead of the SyntaxError
`The requested module 'node:module' does not provide an export named 'register'`. The doctor's node row names the node it picked and its version (FIX below 22.6).

Field 1.0.62 (macOS, nvm with 16, 20 and 22): the app's PATH had Node 16 first, and `env.PATH` in `~/.claude/settings.json` did not change what the
mod's processes got (the mod starts a job through the engine's process runner; that its environment comes from the app and not from the settings'
`env` is the likely reason, not verified). Set `jobs.node` instead (or make nvm's default a 22: `nvm alias default 22`).

## Run one by hand

```sh
node <plugin>/scripts/job.mjs worktrees j99 --home "$HOME" --args /dev/null
```

It writes `~/.lean-agent/jobs/j99.json` like any job (create `{"id":"j99","kind":"worktrees","started":0,"state":"starting"}` there first so its id is known), and prints nothing.
The settings are `jobs.maxMinutes` and `heavy.deadlineSeconds` ([config.md](config.md)).
