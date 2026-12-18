# State files

Moved out of the [README](../README.md) (the text is unchanged). The files under `~/.lean-agent` and what each one holds. Index of all docs: [README.md](README.md).

## State files

Everything is plain JSON or JSONL under `~/.lean-agent` (one folder, resolved from `$HOME`):

| File | Content |
|---|---|
| `threads/tN/thread.json`, `brief.md`, `inbox.jsonl` | a thread, its brief and queued messages |
| `threads/tN/context.json` | the thread session's context size at its last turn end (`tokens`, `at`, `sid`), written by the thread's own mod |
| `desk/inbox.jsonl`, `goals.json`, `questions.jsonl` | what threads reported, goals, open questions |
| `<project>/rules`, `skills`, `gaps.jsonl`, `reviews/`, `learn.json` | per-project learning and reviews |
| `scripts/candidates/<name>/`, `scripts/<name>/`, `<project>/scripts/<name>/`, `scripts/uses.jsonl`, `decisions.jsonl` | proposed and adopted scripts (script, `meta.json`, recipe `SKILL.md`), their uses and the user's overrides |
| `<project>/scripts-dropped.json` | the script rule lines the size cap dropped at the last rebuild, with the `_project` size, its maximum and the retire candidates (1.0.59) |
| `memory/`, `todo.json`, `worktrees.json`, `handovers/` | shared notes and lists |
| `config.json`, `ledger.jsonl` | settings and usage |
| `jobs/<id>.json`, `jobs/current.json`, `jobs/lock.json`, `jobs/<id>.log`, `jobs/told.json` | background jobs (1.0.41, [jobs.md](jobs.md)): one job's progress and result, the pointer the desk's timer reads (under 4 KB), the pid that runs now, what the script printed, the job the desk announced |
| `threads-live.json`, `first-turn-watch.json` | the open and parked threads (and the newest closed ones) the desk's timers walk instead of every folder; the threads with a restart record to watch ([timers.md](timers.md)) |
| `agents-live.json`, `doctor-rows.json` | the desk's two snapshots (1.0.43, [timers.md](timers.md)): the sessions a detached refresh listed (`{ at, rows }` or `{ at, exit }`; the timers and the pane read it, never `claude agents` themselves) and the rows of the last doctor check or fix job (the pane's Health) |
| `budget-summary.json`, `budget-share-warned.json` | 1.0.47 ([budget.md](budget.md)): the last usage summary a job wrote (`{ at, days, text }`, what the desk answers with while the rollup was never folded) and the day each thread was last told it used a big share of the week (`{ tN: day }`) |
| `bin/open-desk.sh`, `logs/opener.log`, `migrated-1.0.json`, `legacy-0.45/` | opener, its log, migration marker and archive |
| `mcp-env.json` (user-only, `chmod 600`), `mcp-env-import.json` | MCP variables a thread gets from a command or a value; what the 0.45 import did (names only) |

Writes are atomic (temp file then rename); appends are single `O_APPEND` writes; a damaged file reads as empty.
