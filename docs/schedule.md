# Schedules: adopted scripts and recurring threads on a clock

A script that is **adopted** ([the scripts skill](../plugins/lean-agent/skills/scripts/SKILL.md)) can run on a schedule **by script**: no model, no thread, no tokens.
A recurring job that needs a model (a check through a connector, for example) can be scheduled as a **thread**: a fresh thread with a brief you approved. Both use one scheduler core.

## What it is not: launchd and cron

**The mod is the clock.** Nothing is installed in launchd, cron or any other service. A schedule runs only while the desk's mod runs (the desk session is open).
A slot that falls while the machine sleeps or the mod is not running is run **once** at the next wake or start: the 60 s timer and a check at the session start find
"the newest slot that passed and was not handled yet". Several missed days are one run, never one per day. Slots from before you confirmed the schedule do not count.

## Use

| Order | What it does |
|---|---|
| `lean_script schedule <name> --daily 07:30 --args "--repo demo"` (`name`, `at`) | schedules the adopted script (time in the machine's zone; `--args` is appended to its run line, 400 characters) |
| `lean_thread schedule` (`name`, `trigger` = `--daily 07:00` or `--every 6h`, `text` = the brief, `project`, `model`, `effort`, `needs`) | schedules a recurring thread (not on opus; `--every` 15 min to 7 days) |
| `... at/trigger: list \| pause \| resume \| run-now \| remove` (`reason` = why a pause) | `list`, `pause` and `remove` take power away and need no question |

One schedule per script or thread name; scheduling the same name again with another time, args or brief starts a new question.

## Every approval is asked at the desk

A new schedule is **not live** until you answer the desk's question (`schedule-confirm`, one typed desk request like the other desk actions: the desk shows it with
AskUserQuestion and your Approve is the written yes; the pane has no button for it). The same question comes back for:

- a **new adopted version** of the script (the schedule pauses and asks again; the old hash never runs),
- an **edited brief**, model, needs or time of a scheduled thread,
- **run now** (a run you did not schedule: it starts at the next tick, the regular slots stay as they were),
- **resume** of a schedule that stopped itself after 3 failures (a plain pause by you is lifted without a question).

The question shows what will run: the adopted file's hash and run line (script), or the full brief (thread). An Approve of a question that is out of date (the file or brief
changed again) starts nothing. No tool call can confirm a schedule. The state (`schedule.state`) is in the mod's signed store, and a copy for reading is `~/.lean-agent/schedules.json`.

## A script run

- `scripts/schedule-run.mjs` is started detached (`nice -n 10`) with the run line of the **adopted** file. The environment is **minimal**: `PATH`, `HOME`, `LANG`, `TZ` and
  the variables you set for that schedule in config (`schedule.env`: `{"<name>": {"VAR": "value"}}`). The session's environment, tokens and keys are never inherited.
- **PATH** (1.0.59). The default is `/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin` followed by the absolute folders of the PATH lean-agent got that
  are not in it yet (folders that do not exist, such as the Homebrew ones on Linux, are harmless). `schedule.env` **can** set `PATH` for one schedule: it replaces the
  default, and `$PATH` (or `${PATH}`) in it stands for the default: `{"fe-audit": {"PATH": "/Users/me/.nvm/versions/node/v22/bin:$PATH"}}`. Only absolute folders are
  kept (an empty or relative entry is dropped; nothing left: the default). `HOME`, `LANG` and `TZ` cannot be overridden.
- The runner itself (`scripts/schedule-run.mjs`) is started with the node the jobs use ([jobs.md](jobs.md#which-node-1063)): a run whose node is too old
  fails at once ("the runner did not start: lean-agent jobs need Node >= 22.6 ..."). `schedule.env` reaches only the scheduled command, never the runner.
- A run line always starts with a bare interpreter (`python3 {script}`, `node {script}`): `lean_script` refuses `/opt/homebrew/bin/python3 {script}`, so an adopted
  run line stays the same on every machine. To use another `python3` (macOS: `/usr/bin/python3` is only Apple's shim), put its folder first in the PATH above.
- A start that fails names the cause instead of `exit 127` or `exit null`: `command not found: python3 (PATH=...): set schedule.env {"<name>": {"PATH": "<dirs>:$PATH"}}`
  (the shell said `not found` / `command not found`, or the start failed with ENOENT), or `the run could not start (...)` when the folder it runs in is gone.
- One run per slot. A **failure is never retried**: the slot is spent, the schedule shows `failed`, the next slot runs normally. After **3 failures in a row** it pauses itself
  (said once, in that run's notice). A slot that falls while the previous run still goes is **skipped**, not queued.
- A run is killed at `schedule.timeoutMinutes` (default 10; SIGTERM, then SIGKILL of its process group). A run whose runner is lost (the machine restarted) is failed after the limit plus a minute.
- The script's own files stay where it writes them. Each run's record is `~/.lean-agent/runs/<name>/<name>-<time>.json`: start, end, exit code, duration, args, the last 4 KB of stdout and
  stderr, and the report path **if the script printed one** (a last line `report: /path` or `report written to ~/path`; otherwise "none"). The newest 30 runs are kept.
- ONE desk notice per run: `scheduled script fe-audit-daily: ok in 12 s, report: /h/Downloads/report.md` or `... failed (exit 2) in 3 s, report: none`.

## A thread run

A fresh thread starts at the slot with the approved brief plus a line that it has **no standing approval**: every remote write needs the normal approval, as for any thread.
One run in flight per schedule. The usage window's hold applies (`window.holdAbove`): a held slot says so once and runs once when the window allows. The thread is closed when it reports done;
it is stopped (parked) at `schedule.threadMinutes` (60) or `schedule.threadTokens` (300000 usage tokens), and the run counts as failed. Same notice, no retry, 3-failure pause.

## Where you see them

`lean_doctor` (`check`) and the pane's Health list every schedule: name, time, state (`ok`, `failed`, `paused`, `asking`, `running`, `held`, `not run yet`), next run and last result. The pane only shows
them; a paused, failed or waiting one is a doctor FIX row, and the desk asks the question.

## Settings

`schedule.timeoutMinutes`, `schedule.threadMinutes`, `schedule.threadTokens`, `schedule.env` ([config.md](config.md)).

## DST

`--daily 02:30` on the day the clocks skip that hour runs right after the gap (the same wall time shifted by the gap); on the day an hour repeats it runs at the **first** one, once.
