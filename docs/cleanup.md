# Automatic cleanup of ~/.lean-agent

`~/.lean-agent` grows without limit: worktrees (the biggest by far), old run folders, logs, saved tool outputs, scratch of threads that closed
long ago. The desk now cleans it up by itself, **once a day, with fixed rules, no model call, and a log of every deletion**.

**1.0.41:** the desk's check only asks "is a pass due?" (two small file reads); the pass itself, the dry run (`lean_doctor cleanup`) and `cleanup now` run as [background jobs](jobs.md).

- It is on by default (`cleanup.auto` true), but **the first pass only lists** what it would remove (one desk notice) and deletes nothing.
  The pass after that (a day later) starts deleting. Type `cleanup now` to run it earlier, or set `cleanup.auto` false to stop it.
- `cleanup.auto` **ask**: every day it lists what would go (a notice and the Health line) and waits for you to type `cleanup now`.
- `cleanup.auto` **false**: off. The switch is read again before every single deletion, so it takes effect at the next check, also in the middle of a pass.
- `lean_doctor cleanup` (read-only dry run): per category what would go, its size, the rule and how to undo it, and what is protected and why.
- `lean_doctor cleanup-run`: one pass now. Only on a message **you typed** ("cleanup now"; a tool or a thread cannot order it; one message = one pass).

## The daily question (1.0.52)

Besides the automatic pass above, lean-agent **asks** once a day whether to clean up, instead of waiting until you think of it or a limit is hit (a memory scope full
at its limit, 56 prune suggestions nobody read, 39 worktrees). It asks at the desk's first quiet moment of the day (the desk is idle, no turn is running) and **only when
something is found**. One question, one choice per group (a group with nothing in it is not asked about):

| Group | What is counted (the existing rules, nothing weaker) | What a yes does |
|---|---|---|
| Memory | rules of closed threads; expired rules (a rule, preference, correction or decision with `until` / `before` / `expires` / `by` followed by a date that has passed; the day itself still counts, a fact is never expired by a date); duplicates (the add's own 0.7 overlap, the same polarity; the used, older one is kept); candidates nobody confirmed for 7 days | retires exactly those items in one write (they stay in the retired list) |
| Worktrees | the worktrees the prune dry run marks SAFE (`lean_doctor worktrees`) and its safe leftover folders | removed one by one in resumable steps, in the background (below); branches stay |
| Branches | local branches whose remote branch is gone (`[gone]`), not checked out anywhere, not main / master / develop / trunk, not owned by an open or parked thread | `git branch -d` (never `-D`): only what git sees as merged goes, the rest is reported as kept |
| Threads | open threads whose session was finished after a done report at least a day ago (not `keep` mode) | closes them like `close tN` (notes and branch stay) |

Options per question: **Clean up**, **Keep**, **Not today**. *Not today* anywhere in the dialog is one press: nothing is removed and the question stays away until tomorrow.
Dismissing the dialog also ends the question for the day.

- **Nothing is removed without your answer.** The counting is a background job (`cleanscan`, no model turn, nothing removed). The desk's model only shows the question: it is
  told to paste the mod's text exactly (the question carries an id and a check code). The answer is read by the mod from the dialog's own result (`bindCleanAnswers`, called
  only by the desk's AskUserQuestion hook, a spec in `skills-contract.test.sh` keeps it so); an `answers` field in the call is refused, free text is no choice, a thread or
  subagent never asks. A question the mod did not write, an expired one or a second answer to the same one does nothing.
- **A yes removes what was offered AND what the same rules find now.** Memory and thread closing run in the mod, the worktrees and branches in a background job
  (`cleanrun`) that analyses again and intersects with the offer.
- **State**: last asked, snoozed until and the waiting question are in the mod's own store, signed with the mod's key. A session cannot edit them; a record that does not
  verify is ignored.
- **Settings**: `cleanup.ask` (true; false = never asks) and `cleanup.askDays` (1 to 30, default 1).
- **Also**: a memory add refused because its scope is full puts that scope's candidates into the same question (the day is not used up); closing a thread offers to retire
  its rules at once; `lean_memory retire` takes many ids in the existing `id` field (`m4,m7,m9` or one per line; up to 200; one call, one write; no new tool field).

### Removing a worktree in steps (1.0.52)

The old `git worktree remove` had a fixed 30 s and could leave a half-deleted folder that git still listed. Now (`worktreeremove.ts`): check (listed, linked, not locked,
nothing uncommitted) → `git worktree move` to a sibling `.removing-<name>-<n>` (a rename: nothing stands at the old path) → remove its ignored folders with their own long
limit (10 min) → `git worktree remove` (never `--force`) → verify with `git worktree list` and the folder. A step that does not finish says UNFINISHED and leaves the
`.removing-*` worktree registered with git; the next prune resumes it (found through `git worktree list`, never through a file). The automatic pass above still uses its own
single `git worktree remove` (bounded by its 60 s rule).

## What is in ~/.lean-agent, who writes it, what the cleanup does

A folder that nothing in the current code writes (`work/`, `bench/`, `tools/`, `maps/`, `cleanup-backup-*`) is a leftover of an older version
or of a manual cleanup: it is treated as stale after its age rule. `N` is the number of days of the rule's key.

| Folder | What writes it | Regenerable? | Rule | Key (default days) | Undo |
|---|---|---|---|---|---|
| `worktrees/<project>/<name>` | the worktree skill / `lean_worktree` (`worktreereg.ts`) | yes: the branch is kept | a SAFE worktree of the prune analysis (clean, nothing unpushed, merged or its PR closed, owner thread closed, no PR open), idle N days: `git worktree remove`, never `--force` | `cleanup.worktreeDays` (7) | the branch is kept: `git worktree add <path> <branch>` |
| `worktrees/<project>/<name>` (orphan folder) | a `git worktree remove` that did not finish, a deleted repository, a crash | no | a SAFE-ORPHAN folder of the prune analysis (no repository lists it, no registry entry, no `.git` of a live worktree or of a clone), idle N days | `cleanup.worktreeDays` (7) | gone |
| `worktrees/<project>/<name>/node_modules`, `.next`, `dist`, `build`, `target`, `.gradle`, `.venv`, `venv`, `__pycache__` | the install and the build of the thread | yes: from the lockfile or manifest that stays | in a KEPT worktree (open or parked thread, unmerged branch) idle N days: only git-ignored dependency and build folders of this allow-list, each only when a lockfile or manifest can recreate it | `cleanup.depsDays` (14) | run the install (and the build) |
| `logs/*` | `modlog.ts` (`mod-errors.jsonl`), `startup.ts` (`startup.json`), `doctor.ts` / `forgewrite.ts` (`doctor.jsonl`, `migrate.jsonl`), the login opener (`opener.log`), `rules-loaded.sh`, `reviewlessons.ts`, `cleanup.ts` (`cleanup.jsonl`) | no (diagnostics only) | a file not modified for N days is removed (`cleanup.jsonl`, the audit trail, is never removed or cut); a file over `cleanup.logMaxMB` (20 MB) that was idle for a day is cut to its newest half | `cleanup.logDays` (30), `cleanup.logMaxMB` (20) | gone |
| `threads/<id>/scratch` | the workers and readers of a thread (`answers.ts`), `checkpoint.ts`, `deskactions.ts` | no (the findings are in `notes.md` and the reports) | the thread is closed and was closed N days ago; the scratch of an open, parked or closing thread is never touched | `cleanup.scratchDays` (30) | gone |
| `threads/<id>/` (temporary files) | atomic writes (`*.tmp-*`), folder locks (`*.lock`), `tmp/` and `temp/` | yes | the thread was closed N days ago; `thread.json`, the inbox with the reports, history, notes and the handover are always kept | `cleanup.threadsClosedDays` (60) | gone |
| `scratch/ext-<project>` | the external review (`reviewext.ts`): a bare repository the PR is fetched into | yes: the next external review fetches it again | an entry untouched for N days | `cleanup.scratchDays` (30) | the next external review fetches again |
| `runs/` | `lean_run` (`runjob.ts`): `<ms>.log` of a test or build run | no (an old log) | a file older than N days | `cleanup.runsDays` (14) | gone |
| `output/` | the output squeeze and cap (`output.ts`, `squeeze.ts`, `cap.ts`), saved reviews (`reviewtool.ts`) | no (the full text of a cut tool output) | a file older than N days (the writer prunes at 7 days only when it saves something) | `cleanup.outputDays` (7) | gone |
| `work/` | nothing in the current code: 0.45 per-run folders (`work/*/gaps.json`, named by `stats.ts` as a leftover) | no, but nothing reads it | an entry untouched for N days | `cleanup.workDays` (30) | gone |
| `bench/` | nothing in the current code (old benchmark runs) | no, but nothing reads it | an entry untouched for N days | `cleanup.benchDays` (30) | gone |
| `tools/` | nothing in the current code (an older version's helper downloads) | probably (unknown: nothing writes it) | an entry untouched for N days | `cleanup.toolsDays` (60) | gone (install it again) |
| `maps/` | nothing in the current code (an older version's map cache) | yes (a cache) | an entry untouched for N days | `cleanup.mapsDays` (30) | regenerated on demand |
| `cleanup-backup-*` | nothing in the current code (the backup of an earlier manual cleanup) | no | a folder untouched for N days | `cleanup.backupDays` (14) | gone |
| `ledger-legacy.jsonl`, `ledger-YYYY-MM.jsonl` | `ledger.ts` (rotation of `ledger.jsonl`) | no (the cost history) | untouched for N days AND fully counted in `rollup.json`: compressed to `.gz`; NEVER deleted | `cleanup.ledgerArchiveDays` (30) | `gzip -d <file>.gz` |

`0` for any key means never. Whatever a key says, **nothing modified in the last 24 hours is touched** (a rule of 1 day or less means 24 hours).
`cleanup.auto` takes `true`, `ask` or `false`. All keys are in `lean_config` (the full list with descriptions is in [config.md](config.md)).

### Never touched by any rule

`ledger.jsonl` (the current ledger), `rollup.json`, `config.json`, `worktrees.json`, `projects.json`, `threads.json`, `memory/`, `desk/`, `scripts/`,
`bin/`, `githooks/`, `legacy-0.45/`, `notices/`, a thread's `thread.json`, `inbox.jsonl`, `history.jsonl`, `notes.md` and handover, and every git branch.
The cleanup may only touch the folders in the table above (a path under another folder is refused by the path guard).

## The dependency folders of a kept worktree

A worktree that is not SAFE (an open or parked owner thread, an unmerged branch, unpushed commits) keeps its source, its branch and its untracked
files. If nobody touched it for `cleanup.depsDays`, only what an install or a build makes again goes. A folder is removed only when **all** of this holds:

- its name is on the allow-list (`node_modules`, `.next`, `dist`, `build`, `target`, `.gradle`, `.venv`, `venv` at the worktree root; `__pycache__` anywhere);
- git lists it as **ignored** (so it is no source and no untracked file you would miss), it holds no tracked file and no change git sees;
- a lockfile or manifest that can recreate it exists at the worktree root (`package.json` or a lockfile for `node_modules`, `Cargo.toml` for `target`,
  `build.gradle` for `.gradle`, a Python manifest for `.venv`, and so on; see `DEP_DIRS` in `cleandeps.ts`);
- the folder itself was not written for `depsDays` days (nothing in it: an install or a build that ran lately keeps it) and, asked again right before the
  removal, not in the last 24 hours;
- nothing in the worktree (outside those folders and `.git`) was modified in the last `depsDays` days and the last commit is older too;
- no running session has its folder in the worktree.

The owner thread's `notes.md` (which its handover carries) then says: *dependencies were removed on `<date>`: run the install first*.
A worktree with no owner thread has the same line in `logs/cleanup.jsonl`.

## Safety, line by line

- **One pass a day at most**: `~/.lean-agent/cleanup.json` holds the time of the last pass; the desk checks every 10 minutes (never at the session start).
  A pass that could not start (the running sessions are unknown) is tried again after an hour. The day is written to that file **before** anything is
  removed, and when the file cannot be written nothing is removed.
- **If what the open threads name cannot be read whole** (a file that exists and fails to read, more than 3000 thread folders), nothing is removed.
- **Bounded**: no operation starts after 60 s of work (planning gets at most 25 s of them; the rest follows the next day); one pass removes at most
  **10 worktrees**, **20 other folders** and **200 files**. An operation that has started is finished.
- **The first pass only lists.** It produces the dry-run text as a notice ("cleanup would free 70 GB: ...: it starts deleting tomorrow; type 'cleanup now'
  to run it, or set cleanup.auto false"). The same list is `lean_doctor cleanup` at any time.
- **Never anything modified in the last 24 hours** (a file by its time; a folder by its own time and by `find -mtime` over everything in it; when the
  check does not answer the item is kept).
- **Never anything an open, parked, closing or unreadable thread references**: its worktree, its scratch, its handover (every path a live thread's
  `thread.json`, `notes.md`, `state.json`, `brief.md`, `scratch/notes.md` or the desk's handover names is protected), and never the working
  folder of a running session (`claude agents`; if the list does not answer, nothing is removed).
- **Every path is checked before every deletion**: absolute, no `..`, inside `~/.lean-agent` and in a folder of the table, not a symbolic link, its real
  path exactly `<real ~/.lean-agent>/<its path>` (no link anywhere in the path), and on the same device as `~/.lean-agent`. A folder is removed with
  `find <real path> -xdev -delete`, so a mount point inside it is not crossed.
- **Worktrees only through `git worktree remove`** (never `--force`: a refusal means KEEP and is logged), orphan folders only after the orphan analysis
  of the worktree prune. Nothing dirty, with unpushed commits, unmerged, or with a PR open goes. **A branch is never deleted.** Note that
  `git worktree remove` deletes the worktree's git-**ignored** files with it (a `.env`, a local database): the prune analysis names them in its line, and
  the cleanup does not look for them separately. Keep such a file out of a worktree you want to keep, or set `cleanup.worktreeDays` to 0.
- **`cleanup.jsonl` itself is never cut or removed by the cleanup** (one short row per deletion; remove it yourself if you do not want the history).
- **Every deletion is logged** to `~/.lean-agent/logs/cleanup.jsonl` (`ts`, what, size, rule, undo, `mode`) as it happens; a log that cannot be written
  stops the pass before the next deletion.
- **Ledger files are compressed, never deleted**: `gzip -k`, then `gzip -t` of the copy, then the original goes; only a file that `rollup.json` has fully counted.
- **The kill switch**: `cleanup.auto` false is read before every deletion. Your own typed `cleanup now` is not stopped by it (you ordered it).

## Where you see it

- One desk notice per pass: *cleaned 12 GB: 9 worktrees (safe to prune, 7+ days idle), 3 orphan folders, dependencies of 4 idle worktrees, logs older than 30 days*.
- One grey line in the Health card and in `lean_doctor check`: the last pass (or the first list).
- `logs/cleanup.jsonl`: one row per deletion (`removed`, `rotated`, `compressed`, or `kept` with why).

## Undo

| What | Undo |
|---|---|
| a worktree | its branch is kept: `git worktree add <path> <branch>` (uncommitted work cannot be there: a dirty worktree is never removed) |
| dependency folders | run the install (and the build) in the worktree |
| logs, scratch, runs, output, work, bench, tools, maps, backups, orphan folders | gone |
| a ledger file | `gzip -d <file>.gz` (the totals are in `rollup.json` anyway) |

## What is not verified

The specs run against a fake host (an in-memory file system and a scripted git). A real 72 GB `worktrees` folder was not run: how many worktrees one
60 s pass removes depends on how fast `find` and `git worktree remove` are on that disk (a big worktree can take a minute); the rest follows on the next days.
On macOS `find -xdev -delete` is used as well, but a mount point nested deeper than the top folder of an item is only protected by `-xdev`, not by the same-device check.

The daily question (1.0.52) is not run live: the specs drive a stand-in for AskUserQuestion's result (the shape is the one the other desk questions read); the multi-question
dialog, "Not today" in one of four questions, the real `git worktree move` on a 10 GB checkout and the desk's `prompt.submit` of the question were not tried in a real session.
