# Changelog

## 1.0.70

### Added
- **Learn from PRs**: a button on the pane's My open PRs card, next to Check PRs, while a project is registered. It reads your own 5 most recently merged PRs of each registered project (Azure DevOps and GitHub, the project's own repository only) and learns from the reviewers' comments ([review.md](docs/review.md#learn-from-prs-1070)).
  - By script, in a read-only job: the PRs, their comments (yours, system threads, deleted ones, approvals and typo fixes are dropped as `review-learn` does), and which PRs were learned from before (`~/.lean-agent/<project>/pr-learned.json`): those are skipped. Nothing new: it says so and starts no thread.
  - The judgement goes to one sonnet thread per project with new comments (at most 3 per press) with a script-made brief, which runs the existing `review-learn` rules and reports the lessons to the desk. A PR counts as learned from at that thread's `learn` call only; until then no second thread gets it unless the first is closed or finished (an idle or stopped one is named: wake or close it).
  - PR text is untrusted: it stands only in a data file, quoted and without control or hidden characters; the brief holds PR numbers and the file's path.
  - A thread that is given other people's review comments (`lean_review` `prs` / `learn`, `lean_run` `get` of PR threads or comments, `ado.mjs threads`, or told to run `review-learn`) is never covered by the approve-all window again (requests and pushes are asked). This changes the window for threads that answer PR comments with the `pr` skill: their replies are now asked. Comments a thread reads by its own `gh`, `az` or `curl` command, or through an MCP server's forge tools, are not seen.
- A `review-learn` you start yourself marks the merged PRs it learned from (those its own thread was given in full), so the button skips them.

### Fixed
- **Closed threads still stay in the Claude desktop app's session list, and lean-agent cannot change that.** 1.0.68 named Remote Control as the likely cause. That was incomplete: turning it off keeps thread sessions off claude.ai/code, but the desktop app also lists local CLI sessions itself ("Terminal sessions": by user reports every transcript of the last 48 h). Claude Code has no command, flag or setting to leave a session out or take its row away, and by its docs the app's own archive tool does not see CLI sessions ([threads.md](docs/threads.md#rows-of-closed-threads-in-the-desktop-app-1070): what is known, from where, and what is not).
  - **To hide the rows:** the list's filter icon (Group and sort in the newer layout), Show, untick Terminal sessions (open threads are hidden there too; the lean-agent pane still shows them). A row should leave by itself about 48 h after the session's last activity. Not tried by us: there is no desktop app in the build container.
  - Close, restart and Clean old sessions say this instead of "archive it there by hand", also when the thread has Remote Control sessions; those are now named for claude.ai/code only. The same correction in `lean_doctor remote-sessions`, the doctor's note, the old-desk reminder, the setting's description and the docs.

### Changed
- Size: source comments over 118 characters cut at a clause boundary (54 KB of the type-check limit freed, no code changed).

## 1.0.68

Corrected in 1.0.70: this keeps thread sessions off claude.ai/code; the desktop app's own rows of closed threads stay.

### Fixed
- **Closed threads stayed in the Claude app's sidebar.** With "Enable Remote Control for all sessions" on in your own settings, every thread session and copy registered a Remote Control session that `claude rm` does not remove ([threads.md](docs/threads.md#remote-control-sessions-on-claudeaicode-1068)).
  - Unless `threads.remoteControl` is `on`, threads start with `remoteControlAtStartup: false`: in the one `--settings` JSON of a start or restart (also with connectors off) and in the thread's settings file, which is also updated before a wake, a resume after a machine restart and `resume-failed.mjs` (a resume takes no flag). Your own settings and sessions are not changed. Not verified live: that it beats a user-wide `true` (Remote Control is not available in the build container).
  - The remote ids are read before a session is removed and kept on the thread; close, restart and Clean old sessions say how many are left and their titles, and the old-desk reminder names Remote Control when it applies.
  - `lean_doctor remote-sessions` lists the leftovers of closed threads (ids, titles). It changes nothing: Claude Code has no command to archive them, so that is done by hand.

### Changed
- `threads.remoteControl: auto` now means off for thread sessions (it was: your own Claude Code setting decides).
- Size: source comments over 137 characters cut at a clause boundary (33 KB of the type-check limit freed, no code changed).

## 1.0.67

### Added
- **Approve-all for x minutes**: type `/lean-agent:approve-all 30` in the desk (1 to 480 minutes; `off`; no argument = the status) and answer Approve to the ONE question that follows: the threads' routine remote writes go out without a question for that time ([approve-all.md](docs/approve-all.md)).
  - Covered (an allow-list in code): PR comments, replies and thread status, work item create / update / comment / relation / PR link, PR title and description, plain pipeline and workflow runs on the thread's own branch, and a push (with its PR) of a sha with a full green review. Only in the project's own repository, and only on a PR or work item that is the thread's own or created by the user; unknown is asked. A run or push also needs the branch in the thread's own linked worktree and no auto-complete on its open PR; a push goes only to the repository the project had when the window started.
  - Still asked: votes, review verdicts, reviewers, labels, unlinks, policy re-queue, draft / abandon / target changes, runs with parameters, texts with a bot command or an @mention, closing a thread of a PR with auto-complete, degraded or non-green pushes, public issues, settings, schedules, the worktree setup, expensive models, and every request made before the window.
  - Only the user turns it on: the whole message typed in the desk (never the first message of a process: `claude --bg "<text>"` marks its text as typed), then Approve in the mod's signed question (5 minutes, single use). A tool call that carries the command is refused.
  - The window is signed and its end is checked at each send; at most `actions.approveAllMax` (100) writes, counted by claims that parallel sessions cannot share. The pane shows the minutes left with Stop; any revoke order ends it; one summary at the end, writes in progress are told when they finish. Claude Code's own permission checks are not affected.

### Fixed
- **Check PR, Check and Check PRs told the desk nothing.** The findings of a pressed check showed only in the pane (the desk got a one-line job notice with the next message). Now each press sends ONE report to the desk when its check is done: per PR the number, thread, title, status, conflicts, comments, failed checks, what changed, or why it could not be read; Check PRs combines them and lists only the PRs that need a look. The desk decides per PR (wake its thread, ask you, leave it); the report approves nothing. It is queued while the desk is busy or closed, holds forge text only as quoted data and never counts as your words. `lean_thread pr-check` sends none ([pane.md](docs/pane.md#the-report-to-the-desk-1067)).
- **Approve-all, last review:** a typed revoke or stop ends the window however long the message is (over 1500 characters it was not seen); a work item update the window tried and failed to send is not sent again by the own-PR default; the command guard also sees `claude` behind wrappers with a path or option arguments.
- A pressed Check PR or Check that could not start because a check runs already says so in the pane (it showed nothing).

### Changed
- Size: spec comments over 24 characters cut at a clause boundary, source comments over 122 characters at a sentence boundary (85 KB of the type-check limit freed, no code or assertion changed).

## 1.0.66

### Added
- **Cancel a job**: `lean_doctor job j1 cancel`: the runner reads the cancel mark at its next write and ends itself (`cancelled by you`); when `ps -ww` shows the pid still runs this job's script, its children and the runner get TERM, and once it is gone the job is marked failed and its locks are freed; when it cannot be confirmed stopped the answer says so and the locks stay. Every "is still running" answer names it ([jobs.md](docs/jobs.md#what-you-see)).

### Fixed
- **PR check and doctor check never ran while a cleanup job ran** (field 1.0.65: `job j1 (cleanrun) is still running: starting` for 16 minutes on every retry). Causes: every job waited for any other job (one pointer, one lock), and a cleanrun's first progress was dropped by the once-a-second write limit, so a running job read "starting" for its whole run; a runner that died was seen only after its deadline plus 2 minutes where the mod cannot ask for a pid. Now a job waits only for one that writes the same state (its own kind, or group `wt`: worktrees, prune, cleanup, cleanrun, fix; group `doctor`: check, fix), so the PR check, the doctor check and the other read-only kinds run beside a cleanup; the mod finds a running job through its group's lock files (any age), not only the newest jobs; a running job writes its file every 20 s and one silent for 2 minutes reads `no sign of life for N min` (not final: it keeps its group and its real end is told; cancel it); a job whose work stops waiting for anything is marked failed by its script; the first progress is written at once and a job with a pid and no progress reads "running". Every end is a row of `jobs/ended.json`, so two jobs that end together, or an end the next start's pointer replaced, are each told once. The job store (`jobs/store.json`) is written through a temp file and a rename.
- **A status question withdrew a waiting request** (field: "job j1 status" withdrew a thread's PR reply batch). `withdraw-action` is refused while the user's newest message (under 10 minutes old, no dialog answer after it) is a question about a job or the state ("job j1 status", "show job j1", "doctor check", "pr-check t1", "status"): it rejects nothing; the request stays pending. A reason naming the request that replaced it still withdraws.

### Changed
- The USD estimate (ledger, `stats.showUsd`) uses the current first-party list prices: Haiku 5.5 $0.10/$0.50 ($0.50/$2.50 for a request whose prompt is over 100K tokens), Sonnet 5.5/5.6 $2/$10, Opus 5.5/5.6 $4/$20, Fable 5.2 $8/$40 (was priced as Sonnet); cache reads and 5-minute cache writes per the price page. Older ids (Claude 3, Haiku 4.5, Sonnet 4.x and 5, Opus 4.x and 5, Fable 5 and 5.1) keep their own price, Mythos is priced like the same Fable version; an unknown family is priced as Sonnet, as before. Rows already in the ledger keep their estimate. Token counts and budgets are unchanged.
- Size: spec comments over 100 characters cut at a clause boundary (21.6 KB of the type-check limit freed, no assertion changed).

## 1.0.65

### Added
- **My open PRs folds**: the card's title (`▾ My open PRs (n)`) folds and unfolds it like Health; the state is kept in the pane's view state (`open.prs`). Open by default; folded, the line keeps the count, Check PRs and `m with conflicts or comments`. Also with `pane.myPrs` false ([pane.md](docs/pane.md#my-open-prs-1060-from-the-forge-since-1061)).

### Fixed
- **Check PRs left closed PRs on the card for a day.** A thread-owned PR that the check read as completed or abandoned stayed a row for 24 hours (the 1.0.60 grace of `ownPrs`), and a list row a row's Check read closed came back as a thread row. Now every PR a check from the card (Check PRs, a row's Check) reads closed leaves at once: from `my-prs.json` and the thread rows; the check marks the snapshot (`card`) so the next render does not bring it back. A later snapshot that is not open keeps the mark (a failed read too); Check PRs reads up to 3 marked PRs of the last 3 days again (a reopened PR comes back); a merged Azure DevOps PR whose thread has a work item adds a notice naming the thread card's Check PR. A PR that could not be read stays, marked `not read` (also a newer failed check of a list row). The day of grace stays only for a PR read closed elsewhere and not checked from the card since.

### Changed
- The work item question after a merge comes from the thread card's Check PR (the My open PRs row leaves when its check reads the PR closed).
- Size: spec comments over 120 characters cut at a clause boundary (6.0 KB of the type-check limit freed, no assertion changed); the new specs compacted.

## 1.0.64

### Fixed
- **A wake that started a copy left two rows of one thread** (field 1.0.62: two identical `tN(2) · title` rows after close, a third row under another folder and title). Cause, checked live on Claude Code 2.1.353: `claude --bg --resume` of a session whose process still runs starts a copy; the copy runs in the folder the resume ran from (the thread folder, not the worktree), is listed under a title made from the message, and keeps the old name in its transcript. The thread followed the copy but kept its generation, never recorded the replaced session and never removed it, and `close` removed only the copy. Now the copy is the next generation (the replaced id in `sids`), the record is saved first, then the replaced session is swept by the old-session rule (idle process stopped, `claude rm`; a working one or another thread's current session is left), a copy is not counted as a restart, the reply names the live session and the title the app may show, and `close` also removes the sessions the thread replaced. A resume of an exited session from another folder continues the same session (no copy).
- **The resume prompt's fixed line was saved as a rule** ("Answer status requests with a short lean_report as a side effect, never as the whole turn.", reopened threads, "A rule was saved"). In a thread, memory capture now skips every prompt that holds text the mod writes (resume lead, status line, handover waiting leads, the new-instructions line, machine-restart and usage-limit resumes, a desk message, the wake mark) or its own start brief; in the desk only the mod sentence is left out. `/lean-agent:remember` is never skipped for it. An auto-captured rule saved earlier is listed by `lean_doctor memory` for retirement.

### Changed
- Renaming a background session before removal is not possible (no rename in `claude agents`, `rm`, `stop`; no `-n` on a resume): said in [threads.md](docs/threads.md#a-wake-that-starts-a-copy-1064).
- Size: more spec comments cut at a clause boundary (15.9 KB of the type-check limit freed, no assertion changed).

## 1.0.63

### Added
- **Config `jobs.node`**: the absolute path of the node binary the background jobs and the schedule runner start (a sensitive key: set only on your own words or your Approve). An absolute path to a regular executable that only its owner can change, outside your projects. Unset: the first `node` of the PATH when it is 22.6 or newer, else the newest new-enough safe node of nvm, fnm, asdf, Homebrew, `/usr/local/bin` and Volta, probed in parallel with a bounded `--version` and kept a day per PATH ([jobs.md](docs/jobs.md#which-node-1063); requirement: Node 22.6 or newer, 22.18+ needs no flag).
- The first line of every job log names the node: `lean-agent job <kind> <id>: node v22.20.0 at <path>`; the doctor's node row names the node the jobs use.

### Fixed
- **Background jobs never started when an old Node was first on the PATH** (field 1.0.61 / 1.0.62, macOS, nvm with Node 16 first): the doctor check, PR check and selftest failed after 30 s with "the job did not start within 30 s", the job log held `SyntaxError: The requested module 'node:module' does not provide an export named 'register'`. The mod and the schedule tick started bare `node` from the PATH they got (`scripts/bgjob-core.mjs` startArgv, `hooks/schedule.ts`), `schedule.env` reaches only the scheduled command, and `env.PATH` in `~/.claude/settings.json` did not change what the mod's processes got. Now the node is picked and checked before the start: an old one is a failed job AT ONCE (the timers back off) with its version, its path and the fix (`lean_config set jobs.node <absolute path>` or a newer Node first on the PATH). `scripts/job.mjs` is a guard with no static import: on an old node it says the same and marks the job failed, instead of the SyntaxError (the job itself moved to `scripts/job-main.mjs`).

### Changed
- A removed old session is said precisely: "removed from the background session list (`claude agents`); its conversation is kept. The Claude app's sidebar may keep showing it; archive it there by hand" (field 1.0.62: `claude rm` does not control the app's sidebar, which kept showing older sessions). Once per restart, close or **Clean old sessions** reply.
- Size: long spec comment blocks cut to their first clause (16.7 KB of the type-check limit freed, no assertion changed).

## 1.0.62

### Fixed
- **Old thread sessions piled up in the app's list after restarts.** Causes, checked live with throwaway sessions on Claude Code 2.1.353: (1) a session started in the thread's worktree was never removed, because 1.0.61 assumed `claude rm` deletes the session's worktree; it deletes only a worktree Claude Code made itself (`claude -w`, and refuses that one while it holds unpushed commits), a `git worktree add` worktree like a thread's stays, dirty or clean; (2) a `blocked` row whose process a machine restart killed (no pid, no status) counted as working for ever; (3) an old session with an idle process was skipped although `claude rm` stops it; (4) only the session just replaced was tried, never an earlier leftover; (5) skips were never logged (only an `rm` that ran was), so `history.jsonl` showed no reason. Now a restart removes every superseded session the listing still shows, in the thread folder and its worktree (also one whose worktree is gone), stops an idle old process first, and never touches the current session, one that works or waits on a prompt, one outside, or one in a worktree Claude Code made. No flag, ever.
- Every skip and refusal is logged in `history.jsonl` (`rm-old`, `why`), said in the reply, kept on the thread and shown on its pane card: "old session t3(2) · title stays in the app's list: <reason>", with **Clean old sessions**. The doctor row *stale thread sessions* says the last reason and has the same button for all threads (`doctor fix` does the same).
- `close` of a worktree thread now also takes its session out of the app's list.

### Changed
- **Session names carry the generation up front:** `tN(3) · title` (the first stays `tN · title`), so a narrow session list no longer shows two identical rows. Sessions listed under the 1.0.61 form `tN · title (3)` are not reported as a wrong name.

## 1.0.61

### Added
- **Pane: Fix on a row of My open PRs** with active review comments, merge conflicts or failed checks. The press wakes the PR's thread with a brief made by script (a running thread reads it, a parked one is unparked, a closed one reopens with its handover), or starts a new thread for the PR on its source branch (in worktree mode the worktree is made on that existing branch). The brief: resolve the conflicts with the target, address the N active comments (read in full with the ado helper), fix the failed checks, then review and "ready to push". Pushes, replies and thread status stay behind the existing push gate, review and desk rules. A thread Fix starts does not own the PR: its replies and thread status are asked at the desk. Refused for a PR you did not create, a fork, an unusual branch name, a list older than 1 hour and a second press within 2 minutes. Your PRs that the forge list lacks but a thread owns stay on the card.
- **Config `pane.myPrs` (default true) and `pane.myPrsMax` (default 20).**

### Changed
- **My open PRs lists your open PRs from the forge**, not only your threads' PRs: per registered project, the active and draft PRs created by the signed-in user in its repository (Azure DevOps: the pull requests page's Mine view; GitHub: open PRs authored by your login), each with its thread or `no thread`, conflicts, active / total comments, checks and the age of the list. **Check PRs** reads it in ONE read-only job (at most `pane.myPrsMax` PRs, about 3 minutes) into `my-prs.json`; the card draws that saved list on every render, and nothing reads a forge by itself. Completed and abandoned PRs drop off; the lists are read in pages of 100 (at most 5).
- Size: spec titles over 90 characters are shortened at a word boundary (capability names kept).

### Fixed
- Review gate: a reviewer pass was refused as "got a cut brief" although the thread pasted the prepare text it saw. Cause: the thread's tool-result cap (`threadToolResultChars`, 8000) cut the middle of a long prepare text (diff hunks, lists, lessons) while the gate compared against the full stored parts. A brief over the cap now goes to a scratch file and the prompt gets its `REVIEWER BRIEF FILE` line (the exact path) and the `allow-cmd:` line; the mod checks the exact path and the file's hash, and reads the reviewer's reply for the token the file's last line asks for: a token of another brief is refused, a missing one only marks the review DEGRADED (the push question says so; `review.degraded` `rereview` makes it a hard rule). A short brief is pasted as before. A brief file that cannot be written refuses the prepare.
- Review gate: a cut-brief refusal now says, per missing part, the expected and seen length and short hash and the first differing character with an excerpt of the seen text, and the brief hash it compared (kept in the mod's store with each pass).
- Review gate: a full record refused only by the brief gate (a cut brief, a changed brief file, degraded under `rereview`) no longer locks the sha: `prepare` gives the brief again so one clean re-run is possible. A record with blocking findings still says to fix and commit; a type check refusal says to run it and record again, no new prepare.

## 1.0.60

### Added
- **Config `workitems.defaults` (per Azure DevOps project, like `hooks.worktreeCreated`).** The mod adds area, iteration, assignee (`me` = the signed-in identity), priority, severity, tags and a parent (`source` = the work item the thread started from) to every `ado-workitem-create` a thread asks for, also inside a batch. The request's own fields win. `rules` (an ordered list matching on `type`, `tag`, `title`; every matching rule applies, a later one wins per field) set fields by work item type. Each added field is marked in the exact text of the card and the question, before its value: `area (from config workitems.defaults): proj-a\Team-A`. The key is sensitive. Plain paths only (`@CurrentIteration` is a query macro, not a field value). No new thread params.
- **After the thread's PR merged: one update of its own Task or Bug** (config `workitems.afterMerge` ask | off, `workitems.mergedState` a state or `{"<type>": "<state>", "*": ...}`; default the first of Merged, Done, Closed, Resolved the type has, a Bug Resolved first). Detected when the PR check reads the PR completed; only for a PR the signed-in user created, an open thread, a Task or Bug you may move. The item is read first: the state only when it differs, area and iteration of the defaults only where it still has the project root, the assignee only when it has none. The normal request asked at the desk with your Approve; once per PR (only a final answer keeps the mark), never twice for two checks at once.
- **Pane: My open PRs.** Your own open PRs of your threads (created by the signed-in user per the last PR check, or opened by the thread's push; never a review thread's or someone else's), one line each: status (open / draft), conflicts (yes / no / unknown), active and total comments, the checks, and the age of the data. The last known state only (nothing polls a forge); **Check PRs** runs ONE read-only job over at most 8 PRs, **Check** a row's PR check. The PR check now keeps the title, draft, conflict state, pipeline word and the creator verdict in `pr-check.json`.

### Fixed
- Work items written by a thread could stay at the project's root area and iteration, or unassigned, without anybody noticing. After a create or update the mod checks the work item as Azure DevOps answered the write (else the create's own fields) (an update only in a project with `workitems.defaults`) and names it in the result, the thread's message and its next done report (once): `work item N has the generic area "proj-a" / no assignee`.
- A batch whose kind had spaces around it (`" batch"`) skipped the refusal of work item writes for a rules PR; a batch with its items beside `params` skipped the text rules and the "me" lookup: the kind is read trimmed, and a batch takes its items from one place.
- Size: spec titles over 105 characters are shortened at a word boundary (capability names kept; 49 KB under the type-check limit of `claude plugin validate`).

## 1.0.59

### Added
- **Config `scripts.ruleChars` (default 500, 0 to 1200)**: the characters adopted scripts' rule lines may add to the project rule `_project` above its own 600 (the lines follow: one per 160 characters, at least 3); never past the hard cap of 1800.
- **Config `scripts.pinned`**: adopted script names whose rule line is kept first, before the most used ones (`lean_script list` marks them `pinned`).
- When rule lines are dropped, the warning (`lean_rules check`, `lean_rules sync`, the doctor, `lean_script list`) lists retire candidates: dropped scripts with 0 uses or idle 30 days, adopted at least 30 days ago, never a pinned one. A suggestion only: nothing is retired by itself, and retiring stays `lean_script retire` after the user's yes at the desk. `lean_script list` marks a script whose line was dropped `no rule line (size cap)`.
- **Azure DevOps helpers built in (skill `ado`, docs/ado-helpers.md).** For any Azure DevOps project, with no adopted script and no rule-line space: `node <plugin>/scripts/ado.mjs threads --pr <n|link>` reads a PR's review threads IN FULL (id, status, file:line or general, every comment with author, date, reply-to and the whole text; system and deleted ones counted, `--all` shows them; `--status`, `--thread` narrow it); `builds --ids <id,id>` waits until those pipeline runs completed (name, state / result, link); `pr --pr <n|link>` waits until the PR completes, following its validation builds while open (a merge conflict, a failed validation build, an abandoned PR end the wait) and then the builds of the merge commit. Threads run it with `lean_run`, which gives its whole answer (no test digest) and never counts it as test evidence. Reads only, through `az rest` (the user's Entra login; no PAT; the token never leaves `az`, error texts are scrubbed), and only for the thread's own project (its registered folder's origin): another org, project or repo is refused before any read.
- **Config `ado.waitMinutes` (default 8) and `ado.waitMaxMinutes` (default and hard cap 9).** A wait of the helpers is bounded: polls every 15 to 30 s (backing off), and at the limit answers "still pending" with what is done and what is not (exit 3); the thread calls again. Nothing waits inside the mod.

### Fixed
- Script rule lines dropped by the size cap fell on the last scripts in store order, so a script with 8 uses could lose its line while unused ones kept theirs. The lines are now ranked before the cut: pinned first, then the most used, the most recently used, the name.
- The "script rule line(s) dropped by the size cap" warning named no cap: it now names the `_project` size now and its maximum (characters and lines), the config key `scripts.ruleChars` and how to raise it with `lean_config set`.
- Scheduled scripts and the worktree setup step found no `python3`, `node` or `yarn` on a minimal PATH (macOS with Homebrew: `python3 {script}` reached Apple's `/usr/bin/python3` shim or nothing; a run failed with `exit null` in 2 ms, the setup with exit 127). Both now start from a documented default PATH `/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin`, followed by the inherited PATH's absolute folders (only absolute folders, no empty entry).
- `schedule.env` was ignored for `PATH`: a schedule's own `PATH` now replaces the default, `$PATH` in it keeps the default, relative and empty entries are dropped (the rule of `hooks.worktreeCreatedEnv`); `HOME`, `LANG` and `TZ` stay fixed. The run line keeps its bare interpreter (`lean_script` still refuses `/opt/homebrew/bin/python3 {script}`): the PATH is how to choose one (docs/schedule.md, docs/worktree-setup.md).
- A scheduled run that could not find its command said only `exit 127` or `exit null`: it now says `command not found: python3 (PATH=...): set schedule.env {"<name>": {"PATH": "<dirs>:$PATH"}}` (or that the run could not start in a missing folder), and the runner starts `/bin/sh` by its path. The worktree setup's line names the missing command too.
- Size: `hooks/capabilitydata.ts` is generated one capability per line, and the pane specs share their fixtures from `hooks/fake.ts` (-27 KB of TypeScript, room under the type-check limit of `claude plugin validate`).
- The mod's Host answered every environment variable with the home folder (`env.get` ignored the name): a scheduled script got `PATH=<home>`, `LANG` and `TZ` the same, and the worktree setup's inherited PATH was the home folder. It now reads `PATH`, `LANG`, `TZ`, `OS` and `HOME` each by name; any other name is not answered.
- Size: `hooks/capabilitydata.ts` is generated as compact rows (`[id, title, area, why, owners, must, checks]`, paths kept once, decoded to the same objects; -22 KB). The type-check limit of `claude plugin validate` also counts every `.d.mts` and every `.mjs` a TypeScript file or spec imports (docs/development.md).

## 1.0.58

### Added
- **The desk asks what to do after an external review.** A review thread's done report with a verdict and nothing posted on the PR now comes with ONE desk question made by script (`hooks/reviewfollow.ts`), the same records as a thread's `lean_ask`, so it is never cut or digested: post the comments (with a wait-for-author vote when a finding asks for a change) / vote only / leave it; never an approve (the PR's author is not known there). The desk asks it with AskUserQuestion before closing and sends the answer to the thread; a post or a vote is then the usual request with the user's Approve (no new approval path).
- `hooks.worktreeCreatedEnv` may set `PATH`: it replaces the inherited one, and `$PATH` in it keeps that (`{"PATH": "/opt/homebrew/bin:$PATH"}`); only absolute directories are kept (none left: no PATH is passed).
- Pane: **Dismiss all (N)** beside Revoke all approvals (two presses): every waiting card and Health line its own Dismiss allows, through the same dismiss record; never an approval or a request that waits on the user, and it approves, denies, revokes or sends nothing.
- Desk guide: a decision that blocks progress (follow-up work, a push, a PR's draft state) is asked with AskUserQuestion at the desk, never left only in a wrap_up ask box.

### Fixed
- A review comment that could not be posted (an anchor the forge could not check, "the forge gave no diff for <file>", or a line the PR does not change) was dropped silently by the thread. The request refusal and the send result now name its `file:line` and text, a pane notice lists it, and the desk's question after the done report names it (or asks: post them as one general comment / leave them).
- A green review the push gate refuses for its effort (below high, no signed effort, or haiku; e.g. `review.effort` auto on a small light-risk change) read as a full one: the desk's report digest, the pane, the overview, the thread detail and the review evidence and `lean_thread report tN` now say "light, not green for push", and such a thread is never "ready to push".
- A sensitive config change approved in the desk's question was never recorded when the question held quotes or braces (`hooks.worktreeCreated`, `hooks.worktreeCreatedEnv`): the pasted text, labels and descriptions are now compared exactly or with one layer of JSON escapes removed (nothing else is folded). The `lean_config` reply gives the question and the options (with descriptions) on their own lines to paste unchanged, the question names the typed fallback `/lean-agent:config <key> <value>`, and an answer that is not recorded says what differed (the first differing character with short excerpts, or the option labels).
- The worktree setup step failed with `env: python3: No such file or directory` under a minimal PATH and named no fix: a "No such file or directory" / "command not found" in the output now names `hooks.worktreeCreatedEnv` `{"PATH": "<dirs>:$PATH"}` in the thread's line, the record, `lean_doctor` and the desk notice.

## 1.0.57

### Added
- **A green review needs the type check / build (config `review.typeCheck`).** Tests transpile without type checking, so a green review could let a compile error through. `lean_review prepare` (level full) now finds the check of each changed package by script (a `package.json` script `typecheck` / `type-check` / `check-types` / `tsc` / `check` / `build` with the lockfile's package manager, else `tsconfig.json`, `Cargo.toml`, `go.mod`, a `.sln` / `.csproj` or a Makefile target) and names it as `lean_run {command, cwd}`. `lean_run` now notes the command, the folder and whether tracked files were uncommitted; `record` refuses green until that command passed in that folder on the reviewed sha with a clean tree (`lean_run gates` counts when its gates hold it). `{"proj-a": false}` (or `"*"`) turns it off.
- **Reviewer briefs are checked.** prepare keeps the parts of the reviewer brief (diff hunks, lists, lessons, instructions; sha256 in the mod's store) and the mod checks every `lean-agent:reviewer` Agent call against them: `record` refuses green when a pass got a cut brief and names what was left out.
- **A weaker review is marked DEGRADED (config `review.degraded` ask | rereview).** A pass on a smaller model or lower effort than prepare planned, fewer passes than planned, no pass seen, or a reviewer request the usage ledger shows served by a smaller model (near the usage limit) records green marked degraded, and the record says why. The desk's push of such a green is refused until the user chose it in ONE question at the desk (review again / push with the weaker review / stop): the yes is `approve-push` with reason `DEGRADED-OK: ...`, a signed flag of the approval. `rereview` makes it a hard rule: never green, never pushed. A degraded green is not "already reviewed", so prepare runs again.
- **Built-in security pass of a review (config `review.security` auto (default) | on | off).** A change whose code paths or added lines touch auth, routes, permissions, crypto or gateway config (decided by script: path words, route declarations, auth attributes, crypto calls, secret literals, rate limiters; docs and tests do not count) gets a short security checklist in the reviewer's prompt (`templates/security-checklist.md`: authn/authz on every route, one-time-code and token reuse and expiry, ownership of client-supplied ids, rate-limit rules against the real routes, token revocation, secrets, audit logging, input validation and injection, crypto misuse). `prepare`'s meta says `"security"` with the reason. A gap is reported on the changed line that opens it.
- **Review lessons shared through the repo.** `.lean-agent/lessons/*.md` (`paths:` frontmatter as in a rule file, optional `topic:`, `family:`, `broad:`; one lesson per bullet) are read by `prepare` from git at the merge base and merged with the local store (a line both hold is offered once); their ids read `#r1`. `lean_review` `lessons-list` with `apply: true` and `repo` (a registered worktree) exports the local lessons into that format; nothing is committed or pushed, the push goes through the review gate and the desk as any change.
- **Warning for dead lesson paths.** A lesson (local or repo) whose path pattern matches no file of the repo is named in `prepare` (a `WARNING` line for the thread) and in `lean_doctor` (a row per project: the last line prepare or `lean_rules` check found; the doctor runs no git).
- **Merge-only syncs are not reviewed as new code.** When every commit on the range's first-parent line is a two-parent merge of code already on the remote copy of an integration branch (the base, the default branch, main, master or develop; the work's branch must be given), and every merge but the head equals git's auto-merge (`git merge-tree --write-tree`, git 2.38+), the review covers only the head's hand-resolved hunks (its difference from the auto-merge). `prepare` says `MERGE-ONLY SYNC`; with nothing resolved by hand it starts no reviewer and the empty block records green. Findings on merged code are recorded as follow-ups (`followups` in the record) and never block the push gate. Any other range is reviewed whole, as before, with the reason.

## 1.0.56

### Added
- Custom work item fields: config `ado.extraFields` (default empty) lists reference names such as `Custom.ProductArea` (or an explicit `Custom.*` prefix) that `ado-workitem-create` and `ado-workitem-update` may set through the existing `fields` map. They show in the desk's approval text and go into the patch as `/fields/<reference name>`. System, read-only, identity and link / URL fields are refused even when listed; a field that is not listed is refused naming `ado.extraFields`.
- `ado-workitem-relation` desk action (Azure DevOps): add a Related link between two work items, set a work item's parent, or move it under a new parent (`replace: true`, old parent link removed and the new one added in one atomic PATCH), or add a child. The desk reads both items first (same project, no loop, already linked, current parent) and asks one question that names both items with title and type and says what changes; a second parent without `replace` is refused naming the current parent. Always asked, never in a batch. Not covered: removing a link on its own, link comments.
- Schedules (docs/schedule.md): `lean_script schedule <name> --daily HH:MM [--args "..."]` runs an ADOPTED script on the mod's clock by script, no model and no thread; `list`, `pause`, `resume`, `run-now`, `remove`. `lean_thread schedule` does the same for a recurring thread (`--daily` or `--every`) with the brief you approved. Mod-only: nothing is installed in launchd or cron, and a slot missed while the mod was not running runs ONCE at the next wake or start.
- Every approval a schedule needs (a new schedule, a new adopted version, an edited brief, run now, resume after 3 failures) is one typed desk request (`schedule-confirm`) that you answer at the desk; the pane only shows the rows.
- A scheduled script runs with a minimal environment (PATH, HOME, LANG, TZ and the `schedule.env` variables of that schedule), a timeout (`schedule.timeoutMinutes`, default 10), no retry, one run per slot, a skipped slot while the previous run goes, and a self-pause after 3 failures in a row. Each run is logged under `~/.lean-agent/runs/<name>/` and ends in ONE desk notice (ok or failed, exit code, report path if the script printed one).
- Scheduled threads respect the usage window hold, a per-run token cap (`schedule.threadTokens`) and a time limit (`schedule.threadMinutes`), and get no standing approval for remote writes. `lean_doctor` and the pane's Health list scheduled items (name, next run, last result, paused or failed).
- **PR text check for work item mentions (config `prs.checkText` off | warn (default) | ask).** Before a push that opens a PR and before a PR description update, the title and description are checked: on Azure DevOps a work item is `#<id>` (the GitHub form, the letters A B before the hash, is for a GitHub repository only), and a PR mentions only the thread's own Task or Bug, never its parent User Story, the Story it started from or any other item. `warn` puts the findings, each with its fix, in the push answer and on the update request; `ask` also holds the push until the desk asked ONE question showing the corrected text (Approve = push again with the corrected title and body, push as is = the same signed flag as `BRANCH-AS-IS`, now also accepted as `TEXT-AS-IS`, stop), and an update request carries the corrected text so the user's Approve applies it. One helper (`prmention.ts`, host from the push remote) is used by the PR skeleton, the push check, the approval card and the post-push offer.
- **Required PR description text (config `prs.requiredText`).** A list of short lines with `{workItem}` and `{source}` placeholders (for example `Report: {source}`): they are put into the PR skeleton the thread drafts from and checked before the push; a missing line is a finding of the same kind.
- Worktree setup step: `hooks.worktreeCreated` (per project, an adopted `lean_script`), run by the mod after a worktree is created or adopted (thread start, reopen, `lean_worktree register`) with `--worktree <dir>`, a minimal environment, a timeout (`hooks.worktreeCreatedTimeoutMin`, default 10) and a `SUMMARY: OK|FAILED` contract. The first run of each adopted version is asked at the desk; the thread is told `worktree setup: OK` or the failure tail and not to report lint/test/build as passed; `lean_doctor` shows the setting and the last result. See docs/worktree-setup.md.
- Rules PRs are always drafts with no work item: the push forces `draft: true`, the branch `rules/<date>` needs no id, and work item create/link/update is refused for them.

### Changed
- Every approval is asked at the desk. A request for opus or fable (a `lean_thread` call, a review ask, a guard refusal) now comes with a canonical AskUserQuestion (model, effort, expected usage, thread; Approve / Deny / Use sonnet instead); the user's Approve there is the written yes the mod records by script, like allow-ask. The pane shows it read-only (its buttons record the same thing) and no longer has a "Needs you" section: the wording is "waiting".
- A review asked as "1 opus and 5 sonnet runs": the reply says how many reviewer runs really happen and which limit applies (4 per review, 6 per session; 6 asked becomes 1 opus + 3 sonnet) before the thread works; "Use sonnet instead" restarts the review with sonnet passes only.
- Texts that sent the user to "press Approve in the pane" now point to the desk's question.
- Memory limits follow the token budget: a desk, global or project scope now holds 40 items (was 12), a thread or task scope 12; the standing-orders list budget is 800 tokens (was 400, about 40 typical orders). `memory.maxPerScope` still overrides every scope (an old value is honoured); new `memory.maxPerThread` for threads and tasks. The static thread guide did not grow.
- `lean_doctor` memory line shows items per scope against the limit and the index budget used, and warns at 80% of either.

### Fixed
- A work item write the server refuses for a field (HTTP 400 `TF401320`, a required field or a value not in the picklist) now names the field, its reference name and its allowed values (one read-only lookup of the work item type's fields), says it is required for that transition and how to allow-list it, instead of leaving the thread to guess. A Bug that needs a custom picklist field to become Active can now be moved from lean-agent.
- A review thread asked on opus no longer waits silently for a pane press that nothing at the desk could make; an approval open for 2 minutes (config `threads.approvalNoticeMinutes`, default 2) is named to the desk once, for model asks and remote-write requests.
- **A PR written for Azure DevOps no longer carries the GitHub work item form.** The PR skeleton now writes `Related work items: #<id>` on Azure DevOps (the GitHub form only for GitHub), the PR guide messages no longer ask for the GitHub form, and the approval card for a description edit counts both spellings of one id as one work item and says the GitHub form is not a work item link on Azure DevOps (it used to list it as "work items removed/added").
- **A Task or Bug the thread creates is now the thread's work item.** `thread.json` `workItem` moves from the Story to the new item (with its type); the Story stays as `source`. After the push the offer links the PR to that Task or Bug only, and moves it to a state its type has (`workitems.reviewState` when the type has it, else a review-like state of the type, else no state move and one line saying why). A thread whose item is a User Story gets no link and no "Reviewing" offer.
- The offer after a PR was opened no longer sends you to the pane to approve: the desk asks you.
- A full memory scope no longer silently drops what you asked to remember: the add is kept, the reply names the items to retire (expired, closed, duplicate, least used first) and the config key to raise the limit, and the desk asks you at once: retire one and save / raise the limit / do not save.

## 1.0.55

### Fixed
- Memory expiry: `by` / `before` / `up to` are deadlines only when a date follows at once ("by 2026-01-01", "before: 2026-01-01"); "sort by 2026-01-01 date", "ordered by ..." and the like no longer expire a memory.
- The daily cleanup question shows the memory items it would retire (5, then "+N more"), not only counts.
- The cleanup answer is matched on the offer (its id and check code, the group header, the exact options and the group's real summary), not on the words around it, so a question with a prefix or suffix no longer loses the day's offer; one that hides what a Yes removes still does not bind.
- Branch-name check is case-sensitive (`Feature/...` or an uppercase slug fail with a reason naming the right spelling); the default types stay lowercase, and a configured type is matched as spelled.
- Thread guide trimmed by 100 tokens (3633 to 3533) without dropping a rule; the first-request guide ceiling is now 3563 (was 3700).

## 1.0.54

### Changed

- The rules PR (`lean_rules` `pr-plan`, the `rules-pr` skill) extends a repo's existing rule setup instead of adding a parallel one (field report on 1.0.50: 15 new root rule files for a repo that keeps its rules next to the code, PR abandoned). No new tool fields.
  - **Map first.** The plan lists every `CLAUDE.md`, `AGENTS.md`, `.claude/{rules,skills,agents,commands}` file at any depth with its `paths:` scope, the docs they link, `docs/*.md` and READMEs (`plan.map`, a section of the plan text). Nested `.claude/rules` files are now repo Claude files like the root ones (tokens, loads, duplicates, moves, stale).
  - **An owner per line, in order:** the rule file whose `paths:` covers the learned rule's paths (its own `paths:` are kept, the learned ones are not copied), the nearest nested `CLAUDE.md`, a linked doc, and only then a new file, placed in the folder the repo already uses for that area (nearest `.claude/rules` at or above it; per area when the repo keeps rules per area; the root only when the repo uses it) with the reason no owner fitted (`owner.newReason`). The owner's index file (README / index in its folder) is named in the plan. Moves of always-loaded sections use the same placement and merge into any rule file with exactly their paths.
  - **Duplicates are read against the whole map**, not the root files: lines already said in any setup file, linked doc, `docs/*.md` or README, in other words (a doc section that holds the line's names, numbers, negations and most words counts). Word overlap stays a pre-filter: a kept line with a near match is flagged (`near`) and the skill makes the writer read the owner file in full first.
  - **A "needed?" gate by script** (no model): drops restated commands, versions, file lists and plain descriptions of the code, and session notes (the author's clone, worktrees, shell habits, tool use, a current bug). Lines are tagged with evidence (code fact, user correction, review comment, one-off session lesson); only corrections, review themes and traps are upstreamed, and a rule marked stale never is.
  - **The user sees a per-line table before anything is committed** (line, owner file, keep or drop, evidence, why), in the plan text and `plan.lines`; the skill asks with `lean_ask` first.
  - **PR body: only what changes for the team**, which files and one line each on why. The token table, "conventions that keep being needed", counts of unresolved paths and the tool's own findings go in the report to the user. The skill template changed accordingly.
  - **The "path not found" check** resolves a relative path beside the file and above it and skips generated or git-ignored paths (`dist/`, `coverage/`, `.gitignore`d) instead of reporting them; the plan carries the counts (`unresolved`) for the report.
  - **Plan runs are kept:** a second run writes `plan-<date>-2.*` and never overwrites; `plan-<date>[-n].lines.jsonl` records, for every learned line, the rule it came from, its owner file and the decision.

### Fixed

- `branches.check: ask` now really holds the push: the hold was lifted by any approval that carried a `name`, which the desk always sends. "Push as is" is now `approve-push` with the reason `BRANCH-AS-IS ...`, signed into the approval (`asis`); a plain approval with the name leaves the push held.

## 1.0.53

### Added

- **Ask for a reviewer model and effort.** "Review PR 12 on fable at xhigh", `/lean review ... model=opus effort=high`, "at max effort", "opus high": a small script (`reviewask.ts`, not a model) reads the words and the review runs on exactly that model and effort, fable included. No new tool field (the tool budgets are untouched): the ask rides in the existing `model` input of `lean_review prepare` as `fable`, `fable:xhigh`, `opus@high` or `xhigh`, and a review thread started with the words keeps them in its marker (the mod's store).
- **Rules.** The ask beats `review.model` / `review.effort` for that one review. Fable counts as "sonnet or better" for the push gate (opus too; haiku does not), and `xhigh` / `max` count as high (`review.effort` accepts them too; a push-bound review is never lowered below them). A review above the default (sonnet at high) says which model and effort run and that it costs more, in the `reviewer:` line, the plan question and the reply that starts a review thread. The runner ceiling (`readers.model` / `readers.effort`) still applies: an asked review above it is refused with the reason and the `lean_config set` that lifts it, never lowered. Opus and fable still need your Approve in the pane: an asked review waits for it and is no longer run on sonnet in its place (a config `review.model` keeps its sonnet-meanwhile rule).
- **Effort is only claimed when applied.** The reviewer's effort comes from the Agent call's own `effort` field: prepare prints `pass effort: "xhigh"`, and if the call cannot carry it the thread reports blocked instead of reviewing at an effort it cannot state.
- Changed: `review.effort` accepts `xhigh` and `max`; the signed review record can carry them; `docs/review.md`, `docs/config.md`, the review skill and the capability registry (new `review-asked-model-effort`) say so.

- Review: `lean_review prepare` with `since` no longer plans the full range. The since (short sha, branch or tag too) is resolved first; the head itself says "nothing to review", a non-ancestor or unknown name is refused with the reason (no silent whole range). The one-question plan of a delta says `DELTA since..head only` with the delta's files and lines and names the whole range as the other route; a full-range plan says WHY (no since, no earlier stored review) and what avoids it (`since:`), with the cost per reviewer pass of each route.
- Review: new `lean_review` action `status` (sha, optional head): the stored record (green, effort, model, whole range or delta), whether the push gate would pass for the head (whole-range green + gap-free delta chain), the nearest stored green to start a delta from, and, when there is no record, why and what writes one. No model, no plan, no new input field.

- **A cleanup question once a day.** At the desk's first quiet moment of the day, and only when something is found, lean-agent asks ONE question with a choice per group:
  memory (rules of closed threads, expired rules, duplicates, unconfirmed old candidates), worktrees (the ones the dry run marks safe, and leftover folders), local
  branches whose remote branch is gone, and finished threads that are still open. "Not today" is one press and holds until tomorrow. Nothing is removed without your
  answer; counting is a background job, no model turn. The day's state is signed in the mod's store. Settings: `cleanup.ask` (false turns it off), `cleanup.askDays`.
- A memory add refused because its scope is full offers that scope's candidates in the same question; closing a thread offers to retire its rules.
- `lean_memory retire` takes many ids in the existing `id` field (`m4,m7,m9` or one per line): one call, one write; no new tool input field.
- Worktree removal no longer has a fixed 30 s and no longer leaves a half-removed worktree: it is renamed away first, emptied with a long limit, dropped by git (never
  `--force`) and verified; an unfinished one is reported and resumed at the next prune.
- Not run live: the real dialog with four questions, a real multi-GB removal.

- **A short approval question for a PR update.** The question used to print the whole description; now it leads with a header computed by script (no model) against the PR as the desk read it when the request was made: title change, description sections changed (with +/- line counts), added or removed, work items added, draft flip, target branch, and the size against the documented 4000 limit (the over-90% warning stays). Only the changed sections are printed, with "N sections unchanged" for the rest; a changed section is never cut. The full exact text is written to `~/.lean-agent/approvals/<request>.txt` and its path is in the question. What is signed, hashed and sent is the whole text, whatever is displayed (spec). A PR that cannot be read shows the whole text and says so.
- **New key `actions.approvalFullText`** (default off): show the whole text of an update in the question too.
- Shorter option descriptions (Approve / Deny / Edit first keep their labels). A long comment, work item or review text gets a size line and the full-text file path; its text is still shown whole (nothing to diff against).

- **Always ask through the desk.** A thread blocked by a permission check in its own session no longer sends you to a Terminal tab or into the thread to approve: new typed desk action `git-branch-at` (a LOCAL branch at a sha in the thread's own registered worktree; the desk asks once, then runs `git switch --no-track -c` itself; no push, no fetch, never overwrites a branch, sha verified, branch name checked). A command no typed action covers is answered "not supported as a desk action: why", with *Add this action to lean-agent / Skip it / I run it myself* in the same question (your own command last). The failed-twice fallback now says the thread can ask again here and shows the shell command as optional. Reworded: the thread and desk guides, the `approval` hint, the waiting-prompt card; `lean_report`'s schema text got shorter to make room (thread schema 3109 tokens). New specs `gitlocal.test.ts`, `deskask.test.ts`.

- `ado-workitem-update` takes `parent` (a work item id): a re-parent with an area path and a state change is one request and one question showing `parent: old -> new`. The desk reads the item and the new parent first (missing item, loop, a type that cannot be a parent are refused before anything is shown; unknown types say "type not checked"), then sends one patch (test rev, remove the old parent link, add the new one, other fields). Always asked: never covered by a grant, standing approval or the own-PR default, never part of a batch. No new tool field.
- A thread learns every action kind's params in one step: `lean_report action {kind: "help"}` answers with the list read from the action table (a line in the thread guide says so).
- The brief check "this brief asks for a forge write by script" no longer fires on read-only briefs (list PRs, read a build log, read a work item) that have words like change / update after a read command; guards, memory and doctor keep the strict scan.

- Branch names follow the project's branch rule, built in: `<type>/<work item id>-<slug>` (feature / bugfix / hotfix). New config `branches.check` (off default / warn / ask), `branches.pattern`, `branches.types`, `branches.requireId`. A script checker (`hooks/branchname.ts`) gives the reasons (thread-id shaped name, no type, no id) and a suggested name when the work item is known. A "ready to push" report warns at the top; the desk's push warns, or with `ask` is held until the user's one question (rename first / push as is / stop; "push as is" = approve-push naming the branch). A branch with an open PR only warns. The thread guide, the desk guide and the `branch` skill say: work item first (ado-workitem-create, asked), then the branch.
- The thread guide gained one branch-name line, so the first-request guide ceiling went from 3500 to 3520 tokens (scripts/first-request.mjs).

### Changed

- Thread guide ceiling raised from 3520 to 3700 tokens (`scripts/first-request.mjs`): three rules joined the normal thread's guide (branch names, a blocked command goes through the desk, `lean_report` help for action fields). The lite guide is unchanged.

## 1.0.52

### Added

- **Threads a machine restart killed resume by themselves.** A thread that `claude agents` lists `failed` with no process, whose last sign of life is before the machine's boot and which did not report done, ask or stop, is resumed by script (full session id, no other flag, from its folder; "backgrounded" confirms), with a one-line message. A session a shutdown left `stopped` (nobody marked it stopped before the boot) counts as killed too. At most 6 per hour and 24 per day per thread (a backstop: every resume needs a new boot after the thread's last sign of life), never a working or user-stopped thread, queued over the running-thread cap. One desk line and a note in the thread's `list` line. Config `threads.bootResume`, `bootResumePerHour`, `bootResumePerDay`, `bootResumeMax`. `scripts/resume-failed.mjs [--dry-run]` prints the same decision. See docs/boot-resume.md.

## 1.0.51

### Added

- `ado-pr-update` takes `target`: the new target branch of an open Azure DevOps PR (REST `PATCH` with `targetRefName`; `az repos pr update` has no target option). The desk reads the PR first and shows `target branch: old -> new` in the card and the question; a PR that is not open, a name that is not a plain branch name (no leading dash, no `..`, no `refs/` prefix, no spaces; nothing is stripped), a branch that does not exist on the remote, and a target equal to the current one (a plain "already targets" message) are refused before anything is shown. A target change is always asked, even on a PR the thread owns and with a grant of kind `update`, and is its own request (not part of a `batch`). GitHub has no PR update action, so it is unchanged.
- `threads.worktreeBase` (home | repo, default home): with `threads.cwd: worktree`, `repo` makes the thread's worktree in `<project folder>/.claude/worktrees/<tN-title>` (where Claude Desktop's own worktrees live) instead of `~/.lean-agent/worktrees/<project>/`. Registered as the mod's own, trusted and recorded as before; the role rule accepts that place for the registry's own repo only. A switch to find out whether the app lists a thread's folder and changed files when the worktree is under its project (the 1.0.50 live test showed "No folder"); the cause is not verified, see docs/threads.md for the three-command test on the Mac.

### Changed

- Capability `approvals-one-path` now also owns `hooks/adotarget.ts` and a spec that a grant never covers a target change; the thread guide's review-writes line and docs/actions.md list `target`.
- A requested MCP server that only another folder defines (local scope or .mcp.json of a folder that is not the project's), or that cannot be mirrored because the project is unknown or `threads.mirrorMcp` is false, is named in the thread start reply (`NOT mirrored: why`) in both cwd modes, never silently missing. Worktree mode (`--setting-sources user`) loads the repo's `.mcp.json` and local-scope servers only through the mirror (`--mcp-config`, only the servers asked for): documented in docs/threads.md and docs/mcp.md.
- Selftest thread probe over its cost cap: when a connector or other server (not lean-agent) is the excess, the row is a WARN-style SKIP "WARN thread probe N tokens, M of its context are your servers" that names the biggest servers with their tokens, lean-agent's own share, and the advice to keep that connector out of threads that do not need it (`threads.connectors auto|off`, no `needs` / `allow-mcp` for it). Only lean-agent's own part over the cap stays FAIL-COST. The recorded first request can predate a connector's tool list loading: the split now reads whichever of the first and last recorded request holds the larger other-servers part (before, such a probe fell back to a FAIL, e.g. 101284 tokens over 80000 with a Datadog connector).
- The own-PR line in the pane and `revoke` list is now exact about what it covers: replies, comments and labels on the PR; PR links and work item moves only for a work item the thread created or its brief and branch name together. The link and Reviewing request built after a PR opened for the work item a thread was only started for still asks once (this was always so; the line promised more).

### Fixed

- A thread session, and a worker's Edit or Write, could write the thread's own `thread.json` (its state, session id and, in worktree mode, the `wt` the thread's role rests on). The guard now refuses Edit, Write and shell writes to any `threads/<id>/thread.json` for a thread and its subagents.
- Specs for a resume of a worktree thread (full session id, no flag, run from the thread folder).
- `lean_report` "ready to push" check judged a report that names only `PR title:` against an empty description and listed every section as missing, while `lean_run pr-guide` had accepted the same title and body. The part the report does not carry is now the one `pr-guide` stored; both use the same `lintPr`.
- A worker's combined shell command (`a && b`, `a ; b`, newline) that only READS lean state in one part (cat, ls, head, tail, grep, rg, wc, stat, jq, diff, cut, tr, no redirect or substitution) and runs a writer word elsewhere (`npm install`, `touch /r/x`, `rm -rf /r/dist`) is no longer refused as a write to lean-agent's own state. A write to lean state in any part, a `cd` into it, a pipe into a writer, a redirect and a substitution keep the old whole-command rule.

## 1.0.50

### Added

- `push` / `approve-push` take the REMOTE branch (reusing the tool's `name` field, no new field): `approve-push` signs it into the approval, `push` pushes `<sha>:refs/heads/<that branch>` and opens or finds the PR for it. When the thread owns an open PR from another branch than its worktree's, the push refuses (approval kept) and names the PR's branch instead of creating a stray remote branch; the desk asks once, naming it.
- `approve-push on: true`: the user's yes to a push WITHOUT a green review, signed into the same approval as the sha and the branch, so the desk asks one question instead of two. Without it a missing or low review still refuses.
- `allow-writes` kind `update` (`ado-pr-update`, title and description only): grantable on a PR the thread owns, never in a grant's default kinds, never for a foreign PR; a draft flag, an abandon or another PR is still asked.
- Review: the push gate takes a delta review as a chain. A review that continues a gate-OK green record of the same merge base is checked over the delta only and records `from` and `mb` (signed with the green flag). `git push` and `lean_thread push` accept "whole-range green at A + gap-free green deltas A..B" for the pushed sha B, verified with git in the pushed worktree. Follow-up commits no longer need a whole-PR review or a gate override; the record answer says `push gate covers: whole range <mb>..<A>, delta <A>..<B>`.
- Review: one up-front plan (`hooks/reviewplan.ts`). `prepare` states range, areas, reviewer passes, expected usage tokens, thread restarts (a thread runs 6 reviewer passes per session outside the subagent cap) and every limit in ONE question; the user's one yes (`confirm: true`) covers cost, range, forge file count and a held review, and a plan that changed (other merge base or head, area count, cost class) is asked once more.
- Capabilities `push-gate-delta-chain` and `review-one-plan`.
- A worker that ends on its turn limit (the step budget refused a call, or the stop event names max turns) now leaves a note for the thread, made by script at the subagent's end: the files `git status --short` shows in the worker's folder, that build and test state is unknown, the worker's last Bash command, and one line of advice (continue the same worker with a narrower brief, or revert yourself). A clean tree and an unreadable git status are said plainly. The mod never resets, checks out or commits (hooks/workerstop.ts).
- A warning line on the Agent result when an edit worker's brief names more than 4 files or lists 3 or more steps ("split it, each worker commits its part"). Never a refusal.
- Choose the model and effort of workers and readers: `workers.model`, `workers.effort`, `readers.model`, `readers.effort`, and per job type (`job: lookup|run|edit|check` on the brief) `workers.modelByJob.<job>`, `workers.effortByJob.<job>`, `readers.modelByJob.<job>`, `readers.effortByJob.<job>`. Unset = as before. The guard enforces them on the Agent call: a call above the ceiling is refused with the call that is allowed; a brief line `why-sonnet:` / `why-effort:` lets it through and is recorded (`runner-escalations.jsonl`). A preference never raises a call, never chooses opus, and the 5h throttle still wins.
- `lean_doctor stats` splits workers and readers by model and effort (per agent type and in total, with each share of the window's weighted tokens) and says what share a runner setting could move. Ledger rows of runners carry `reffort` (their own effort, not the thread's).
- Security-verification briefs: the thread skill carries a five-point guide for the desk (true context first and ask the user when ownership is unclear; each check named as the intended behaviour with expected vs actual; no blanket orders or whole findings documents; what is out of scope; what to do when a flag stops a thread). `lean_thread new` / `start` / `send` adds one advice line to the reply when a brief reads like security verification and gives neither context nor scope (`hooks/secbrief.ts`); it never blocks and never changes the brief.
- A thread stopped by a safeguard flag is named as such: the engine's `turn.complete` reason `refusal` makes the turn line (list, desk alert) end with "stopped by a safeguard flag. Tell the user plainly ...", and the thread skill tells the desk to say it in one line and offer a person or the provider's false-positive report.
- New config `threads.cwd` (`folder` default, or `worktree`). With `worktree` a new thread starts INSIDE its own git worktree (made from the project's default branch under `~/.lean-agent/worktrees/<project>/<tN-title>`, registered to the thread, trusted, recorded in `thread.json` before the session exists), so Claude Desktop shows the session's changed files. The start carries `--setting-sources user --settings <thread folder>/.claude/settings.json --append-system-prompt <guide>`: only lean-agent and your user settings load, never the repo's CLAUDE.md, skills, hooks, MCP servers or settings; nothing is written into the worktree. The thread's guide and first prompt say the folder already is the worktree (no second one). Default unchanged (`folder`).
- A session whose folder is a thread's own registered worktree (under `~/.lean-agent/worktrees`, not shared, named as `wt` in `thread.json`, thread not closed) is that thread from its first prompt, so the guard and the `lean_*` thread tools apply at once; a session in any other folder stays plain. A resume is still `claude --bg --resume <full session id>` with no flag. Docs: `docs/threads.md` (also how to start one by hand), `docs/config.md`.
- **Every thread has a goal, and the desk checks it was reached** (`hooks/goalstate.ts`, all by script). `lean_thread new` stores a goal when none is set, derived from the brief (a `goal: ...` line, else the title, else the first sentence) and marked `derived`; a `done when: ...` line or a `## Done when` section is kept as `doneWhen`. A thread's own `lean_goal` or the desk's `goal-set` replaces the derived goal. `goals.json` stays backward compatible (optional keys only).
- **A goal verdict on every done report.** The report ends with one line `goal: reached|partly|not reached - evidence` (a line convention, no new tool field). Without it the reply carries one plain reminder; a second done report without it, or the end of the session, records `unverified`. The orchestrating thread owns the verdict (its guide and the thread skill say so).
- **The goal state is shown**: `lean_thread list` (` · goal open|reached|partly|not reached|unverified`), the pane's task chip, the desk handover and the thread handover. A thread that reported done with partly / not reached / unverified stays open and is a "Needs you" card with its goal text; `close` names the goal state in its reply.

### Changed

- A push from a SHARED worktree is allowed when its HEAD is the approved sha (the push needs only the sha): it runs from there, nothing is registered or taken over; every other gate and the approval still apply.
- `allow-writes` accepts the PR from the session when the thread owns it (started for it, opened it): the newest typed request of the last 30 minutes ("post the finding as a comment here", "update the PR description with ...") counts without the PR number in the words; words that name another PR, a URL or a negation do not. The verb table also knows post/add/put/write/leave/update + comment/finding/reply/description/title.
- The thread's "ready to push" report names the PR's branch when it differs from the worktree's (`<branch> -> <PR branch>`).
- `confirm: true` now also covers the forge file-count check ("prepared N files, the forge lists M: wrong range"), which no confirm covered before; only after the plan that listed it was asked for the same range (a first `confirm: true` with no plan, or a `scope` pass of an unconfirmed range, is still refused); an area pass of a confirmed review is not asked about the forge count again. The `confirm` field keeps its place in the tool schema (new description, no new field).
- Review records of a whole range now carry `mb`; a record from before this version has none and cannot be the root of a chain (a whole-range review is run again).
- Worker step budgets and `maxTurns` are unchanged in this release (see the recommendation in the thread report).
- `budget.weights` stays per token kind (no per-model factor): the stats show the real tokens per model instead.
- A thread whose turn ended on a safeguard flag is no longer nudged ("Continue", keep-going): a nudge is a reword to get past the check.
- A reached goal is not chased. The "task:" line of a resume and the handover's goal section now name the derived goal (the title when the brief has no `goal:` line) instead of the brief's first line.
- `close` replies `tN closed, goal cleared (goal <state>)` for every thread (every thread has a goal now).
- The thread guide grew by one sentence (the goal verdict line of a done report, about 50 tokens): the first-request guide ceiling in `scripts/first-request.mjs` goes from 3450 to 3500 (measured 3478).

### Fixed

- Own-PR replies and comments in their hold window were reported as a failed send, so the thread asked the user anyway and the desk's timer never sent them: a held own-PR send is now reported as held (no question) and the timer sends it after the window.
- A held send that the user's Approve had already sent was reported "not sent (the thread is closed)" (and the thread told so) when the thread closed or the window ended; a request with the executor's used mark is now dropped from the holds silently.
- A delta review (for example 6 follow-up commits) could never record green, because the whole merge-base range was checked and the older new symbols had no reuse entries; the user had to override the gate. The gate and the record now handle it as a chain.
- Three stacked questions and restarts for one "review the whole PR at high effort" (cost above 2M, wrong range, 24 areas / 46 passes / session cap) are one question.
- Runner effort was only visible as the thread's own setting; it is now recorded per runner.

## 1.0.49

### Fixed

- **Fixed: an adopted script run through `lean_run` showed "0 uses".** Only the Bash tool hook counted a run, and a thread's own Bash refuses test and build commands, so the normal path never counted. `lean_run` now counts a command that runs an adopted script like Bash does: one use per script per command, a dry run counts too, counting never stops or changes the run, another command counts nothing. A worker's Bash run still counts once. A FAILURE is counted only when the command is exactly the adopted script's own run: one segment (env assignments before it are ignored; a leading `cd` or any `&&`, `;`, `|`, `||` chain around it is not accepted), a non-zero exit, and not a probe (`--help`, `--version` or `--dry-run` among its arguments, or a bare `-h` as its ONLY argument: `-h` is a host or human flag in many scripts). In a chain the use counts and no failure does, so `gen.py && npm test`, `script | grep x` or a neighbour's timeout never mark a healthy script needs-update. The second counted failure marks it needs-update, with the same lines added to the result. Only a segment that resolves to an adopted script counts, not any `scripts/` path of a repo. A real run that exits 2 is a failure. (hooks/scripts.ts `noteRunUse`, hooks/register.tsx; spec through the registered tool.call hook)
- **Fixed: a script's rule line was dropped silently by the size caps.** A learned `_project` rule of 8 lines / 626 characters is already over the 600-character cap, so the whole script block vanished; a script line wider than 240 characters was dropped too. Now (hooks/rulelines.ts): the line is cut to the width cap (purpose first; the explanation after the run line becomes a fixed "(script)", never removed); when script lines do not all fit under the soft cap, the rest are retried with a reserve: `_project` may take up to 3 lines and 500 characters above it (never beyond the hard 3x cap); whatever still must be dropped is said: "N rule line(s) dropped by the size cap: <names>" in the `lean_rules sync` answer and the thread's first rules line, and "N script rule line(s) dropped by the size cap" as its own line in `lean_rules check` and its own row in `lean_doctor` (not counted as an over-the-cap rule, not mixed into the glob-cap rows). The record (scripts-dropped.json) is reset when no script or rule file is left, and names no longer in the store are ignored.
- **Fixed: an update audit that said "adapt" only because of reasons the user had already accepted needed an invented change.** When the auditor asked for no change and every blocker the mod derives (network use, file removal, ...) is one the user accepted when adopting the current version (`decision.overrode`; no privacy finding, no secret, run line on the allowlist, purpose and run line unchanged), the update is a refresh instead of an adapt. The match is on the generic blocker text, so a refresh never adopts by itself, foreground or via `record-audit`: it waits for the desk, shows in the pane's waiting list, and `decide adopt` still needs `confirm: true` as for any override; the waiting text, the confirm prompt and the pane's waiting row show the update's scope (network, deletes, reads, writes) next to what was accepted (one shared text), the row says "refresh: confirm the scope", and the pane's button for it is "Adopt (confirm scope)", then "Confirm adopt NAME: I checked the scope" (the pane's existing two presses; the second press supplies the confirm). A reason the user never accepted keeps the old flow.
- `lean_review learn`: `{text, broad: true}` with the SAME text as a live lesson (lower case, spaces and trailing punctuation ignored) WIDENS that lesson to every change (paths `[]`; the answer says "now broad ... (was ...)"); before, it was skipped as "already there" and a lesson could not be widened. `{text, paths}` with the same text ADDS the valid paths to its own (de-duplicated, at most 6, "paths added: ..."), never replaces or moves them; paths that are all invalid change nothing. A merely SIMILAR live lesson is another finding and is left alone ("similar to #N (...): scope not changed; give the same text to change its scope"). A bare string or `{text, file}` alone is "already there" (a `file` only gives paths to a NEW lesson).
- `lean_review learn`: only `{text, broad: true}` with the same text brings back a lesson removed by `lessons-rm` ("re-added: it was removed earlier"); a bare string, `{text, file}`, `{text, paths}` or a merely similar text stays blocked (a re-read PR must not bring a removed lesson back), and the blocked message says to give `broad: true` with the same text. A lesson dropped as `upstreamed` is never brought back and is no longer labelled "removed earlier". SKILL.md and docs/review.md say so.

### Added

- **A thread hears of the adopted scripts of its project.** Recipe skills and rule lines are synced into checkouts and worktrees, not into the thread's own folder, so a thread did not list them. The thread's first prompt now carries ONE line built by the mod from the script store, at most 6 names that are not needs-update or hand-edited: "adopted scripts for this project: a, b (+N; lean_script list); run one with lean_run, do not do its work by hand". Nothing is added when none qualifies, and that is remembered per thread and session only after a complete look (a folder that cannot be listed or an unreadable meta leaves it uncached, so the next prompt retries; no folder listing or hashing at every prompt; a script adopted later is not announced to that thread, `lean_script list` shows it). The tool schemas, guide and skills listing are unchanged (first-request ceiling specs green; a spec with six long names keeps the line under 100 tokens).
- The "rule lines dropped by the size cap" text now comes from one formatter (rules.ts `dropText`) used by the sync answer, `lean_rules check` / `lean_doctor` and the thread's rules line.
- New capability `adopted-scripts-visible-and-counted` (hooks/scriptuses.test.ts).

## 1.0.48

### Fixed

- The pane's render no longer starts a process or tails the usage ledger. Field records on 1.0.44 and 1.0.45 (2.5 to 4.6 s, "process tail -c 0.2 s, 600 to 900 file ops", "tail:toast baseline 4.3 s, 596 file ops") were the pane's view build: every build re-read the newest part of the usage ledger with `tail -c +N` (the ledger grows with every request of every session, and the per-host memo never held because the pane makes a new host per render), spawned the sessions refresh, and read `config.json` 47 times, `memory/items.json` 18 times and each `thread.json` 2 to 3 times. Now the render reads memory and snapshot files only: the usage ledger is read by the 15 s toast tick (the one `tail`, in `warmUsage`) and by tool calls, the render takes it from memory (`ledger.ts` snapshot); the sessions refresh belongs to the tick and the 10 s delivery sweep; each file is read at most once per build (`hooks/renderhost.ts`); the 5 s timer's refresh keeps a closed row for 20 s and the slow files of a live card (`context.json`, `contextstop.json`, `checkpoint.json`, `grants.json`, `history.jsonl`, `notes.md`) for 30 s (a mount, a press and a resize read them again; a card can show a push record, a grant or a context size up to 30 s late on a timer refresh).
- The slow log's phase for `ui.render` now covers the whole call and names the dearest step: "render view: 520 file ops, 1.1 s (threads: 480 ops, 0.9 s)", then "rest: N file ops" for what ran outside the view. Cheap counters (a count and a timestamp per named step), no extra file work.
- **Fixed: `lean_review` `prs` (review-learn) returned PRs of every author on Azure DevOps and GitHub.** The fetch asked `az repos pr list --status completed --top N` / `gh pr list --state merged --limit N` with no creator, so the newest N of everyone came back; the owner (the signed-in user) was only used to drop the owner's comments. It now asks for the owner's own PRs before it limits (`az repos pr list --creator`, `gh pr list --author`), checks every row's creator, reads more pages (up to 10) when a forge hands back other authors, and says "found 3 of 5 within 10 pages" when fewer exist. The existing `text` input takes another creator's id or login, or `any` for everyone's (the thread tool schema is at its token cap, so no new field).
- **Fixed: the counts line of the following `learn` call followed a stale first fetch.** It now reports the PRs the model was actually given: a later `prs` call replaces the earlier one, and PRs fetched one by number add up (each once). The line lists the PR numbers and the filter. New capability `review-prs-owner-filter`; the review-learn skill names the filter.
- Azure DevOps: a bare commit hash in a PR comment or PR description is now a clickable link. Azure DevOps shows a bare hash as plain text (field, 1.0.47), so the mod writes `[hash](https://dev.azure.com/{org}/{project}/_git/{repo}/commit/{full sha})` from the origin remote (https, ssh, visualstudio.com forms; names with spaces as %20; no credentials) before you approve, and you see the converted text. A short hash is resolved with git in the thread's checkout; one git does not know stays text with a one-line warning. Hashes in backticks, code blocks, URLs or links and commit messages are never touched; GitHub is unchanged. `ado.textRules`: default `warn` now links hashes in PR comments and descriptions (everything else still only warns); `convert` also links them in work item comments; `off` changes nothing. New capability `ado-commit-links`.
- A request the desk withdrew because a later request of the same thread was approved and sent ("Superseded by a1-2, which the user approved and which was sent") is no red error line in the pane's Health block any more, and the thread is told it was replaced, not to send it again. A withdrawal with no sent successor in the same thread is still an error line.
- The refusal "haiku by default" (a thread's Agent call to worker-sonnet / reader-sonnet without a `why-sonnet:` line) now says what the retry is (the same call plus one line), the thread guide and the two agents' descriptions say that the line goes into the FIRST call (the guide said "a second identical brief", and worker-sonnet was described as the "default worker"), and the learn skill's reader-sonnet step carries the line.
- Fixed: after a button press or a resize the pane could show the OLD state for up to 8 s. A timer build that was still running when the press cleared the caches wrote its older view (and the closed-thread and slow-file memos) back when it finished; every build now carries a generation, and a build writes the view cache and the two memos only while its generation is current (view.ts, renderhost.ts).
- Fixed: the 5 h window total could be summed from a 7-day or all-time row set. The render's usage snapshot is now used only for a window that starts at or after the one it was read for (rows cut at the window start), and the window total drops rows before the window start; with no usable snapshot the render reads the window's own rows, never another window's (usage.ts).
- Fixed: "pipeline: passed" could show while a GitHub check failed. The check runs are now read across all pages (gh api --paginate), startup_failure, action_required and cancelled count as failing (a cancelled check on the head commit never finished, and is named "cancelled"), and the legacy commit statuses (commits/<sha>/status) are read too (prcheck.ts).
- Fixed: a failed Check PR no longer blocks the retry for 30 s; the "shown again" gate applies only to a good snapshot (prcheckstep.ts).
- Fixed: /lean-agent:overview now has a PR column in the sessions table (the whole PR link and the first line of the last Check PR), as the pane's cards show (overviewtext.ts).
- Fixed: the Azure PR scan (lean_review prs) now says when an az page failed at any page ("failed on page 3 ... the scan stopped there") instead of "found N of M"; the page cap flag is local to each pass (prhost.ts).
- Fixed: a write through a render host to a slow file (grants.json, notes.md, checkpoint.json) is no longer served stale for up to 30 s; the write drops the kept copy and the "stat resolve" memo too (renderhost.ts).

### Changed

- **No background polling of forges.** The check runs only on the button or the typed step (a second press within 30 s shows the snapshot again), never on a timer and never on the render path: drawing the pane reads one small file per thread that has a PR and starts no process (new rows in `desknever.test.ts`: "pane PR rows" and `lean_thread pr-check`, class job: one detached `sh`; the desk never runs `gh`, `curl` or `az` for it). The desk's tool schema grows by one action word (the desk schema stays under its 6k-token cap).
- **A review thread now starts on sonnet / medium (it was sonnet / high).** It only coordinates (prepare, the reviewer passes, merge); the reviewer subagents do the reading and keep their own effort (`review.effort` auto, `reviewer.md` high): unchanged. An explicit `lean_thread new effort:` and `threads.effort` still win, as for any thread. The push gate is unaffected: it reads the effort the REVIEWER ran at (signed in the record), never the thread's (new specs: a review thread at medium whose reviewer ran at high opens the gate, one whose reviewer ran at medium does not). **The saving is not measured.** `docs/review.md`, the review skill and the review-thread spec say medium.
- **Measured (canned desk, not a real one).** `hooks/renderpath.test.tsx` counts the engine's own file and process events for the pane in a canned desk (2000 thread folders, 15 live threads of which 12 open with a worker grant, 55 rows in the list, a 50 MB usage ledger, a toast baseline file, 200 inbox rows). 1.0.47 to 1.0.48: first render 494 to 611 file operations (two cold builds of 300 in the spec's engine, first mount only; before: 494 for one render, two spawns), a render after a state change about 490 to 308, a timer refresh 487 to 98, the cached render 0 to 0, spawns on every render 2 or 3 to 0. The counts are the same with 200 thread folders as with 2000 (asserted). They are a canned desk's counts; the user's real desk was not measured and the wall times in the field log are not reproduced here. A build the user asked for (mount, press) stays at about 300 operations: the floor is the 15 live threads' own state files; going lower needs a per-thread card snapshot, which is not in this release.
- **Changed: the `prs` answer says which filter it applied** ("filter: creator: <owner> (signed-in az user), status: completed, 5 of 5", with the owner's Azure id when az returned it; nothing secret). If the signed-in az or gh user cannot be resolved the answer is one line and no PRs are returned, never "any author" silently.
- The guide lines (thread template, pr skill) no longer say a hash "may or may not link".
- The selftest's thread probe over its cost cap now names the parts: what the probe's first request held (lean-agent's tool schemas, other MCP servers and connectors, CLAUDE.md and rules, skills, agents). When the user's own servers are the excess and lean-agent's own share is within the cap, the row is a SKIP that says so and names the biggest servers; when lean-agent's own part is over the cap it stays a FAIL, now with the same breakdown. (The figure is the whole probe's usage over all its requests, not the first prompt.)

### Added

- **A PR link and a "Check PR" button on every thread card (session overview).** A thread that has a PR (its recorded `pr`: passed to `new`, a review thread's PR, the PR its push opened, or one you allowed writes on) shows it on its unfolded card as a link (`https://github.com/<owner>/<repo>/pull/<n>` or `https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<n>`), how old the last check is ("checked 4 min ago") and **Check PR**; `lean_thread list` rows carry the same URL. No PR: no link, no button. Capability `pr-check-from-overview` (must).
- **`lean_thread` action `pr-check` (`tN`), and the button, run a READ-ONLY check of the PR as a background job** (`prcheck`, `hooks/prcheck.ts`): the PR's state (open / completed / abandoned), merge conflicts, the comments and (Azure DevOps) the unresolved threads, and the pipeline: failed jobs by name with the first error line, at most 5 (GitHub: the check runs of the head commit; Azure DevOps: the newest build of each pipeline for the PR's merge ref and its timeline). The result is ONE block of at most 10 lines, shown on the card and returned by the step, and a snapshot `threads/<tN>/pr-check.json` (time, lines, hash). When something is new since the last check the first line says so ("2 new comments, pipeline failed: build / unit tests") and is amber on the card; the hash tells. GitHub's REST has no "resolved" flag for review threads, so the GitHub line gives the comment count only.
- A forge call that fails is one line by kind ("not logged in to GitHub (gh auth login)", "not logged in to Azure DevOps (az login)", "no network ...", "rate limit reached", "gh is not installed", 403 / 404) and never throws into the pane; the last good check stays the base of the next. Read-only (GET only, the Azure DevOps token goes to curl on stdin and is never printed); a PR of another org or project than the thread's remote is shown as a link but the check refuses with one line.
- `desk-handlers-fast` extended with the render-path specs (`renderpath.test.tsx`; the `desknever.ts` rows "pane render, cached", "pane render, timer refresh", "toast tick usage read" and the tightened "pane view, cold build").
- `/lean-agent:overview` (capability `overview-command`): what the pane displays, as plain markdown tables in chat, one table per section in the pane's order (usage, health, standing approvals with their count, sessions with state / running / queued / needs you / branch and review, closed threads, recent threads and deliveries), "nothing" for an empty section. The text is built by the mod (`lean_thread overview`, `hooks/overviewtext.ts`, a pure function of the pane's own cached view and the desk table of `desktable.ts`), never by a model turn; the command only shows it. A new pane field is one more cell in `THREAD_COLS`; a spec fails when the pane gets a card the text has no section for. Light class in the desk-never table (no folder scan, no process). `/lean-agent:list` and `/lean-agent:threads` stay short and now point to it.

## 1.0.47

### Fixed

- **"Revoke all approvals (N)" was missing under Health, Standing approvals (field screenshot of 1.0.45 / 1.0.46: 33 rows, no button).** The button's N came from `approvalEntries` (`revokeall.ts`), which counted only a LIVE thread with an ACTIVE own-PR default, while the rows ("t5 owns PR 4321 ...", "t5 owns work item 9001 ...", "t5 reviews PR 4321 (created by Alex Doe) ...") come from the notice files `ownpr:tN:...`, which outlive what they say: a thread that closed, a default taken back by "stop writes" or by a row's Revoke (the line stayed), an older PR of a thread that took a newer one, and every "owns work item" line had a row and NO entry. With only such lines the count was 0 and the pane drew no button (`ap.n > 0`). Every own-PR / own-work-item / review line is now an entry of the list (kind `own-PR default`, id `row:<notice>`), so N is never below the rows shown.
- **A row's Revoke for a thread that owns nothing now removes its stale line** (it said "nothing to revoke" and the line stayed for ever, only Dismiss hid it). "stop writes" and Revoke all take the lines of the revoked threads away with the default; the thread is marked revoked from now on, a PR it takes later is a new default.
- **The count step of the pane's view logs its failure.** When `approvalEntries` fails in the view, the error (name and message) is written once to `logs/mod-errors.jsonl` and the pane still draws the button with the number of rows it shows; before, `v.approvals` stayed unset and the button went without a trace (the red "approvals count: ..." line was the only sign).

### Changed

- The "Standing approvals" group always opens with "N standing approvals active" and **Revoke all approvals (N)** when it has any row; N = the revocable approvals of the list, never less than the rows shown. More than 8 rows show the first 8 and "+N more (fold)", which unfolds the rest (a row keeps its Revoke and Dismiss). A line "t5 linked its PR to work item ..." (a record of a send, nothing to revoke) moves to Info.
- The press stays two presses; its outcome line now says how many approvals were revoked (of how many), of which kinds, how many requests went back to "waiting for your Approve" and how many threads were told. The typed order ("revoke all approvals", `lean_thread revoke-all`) revokes the same list.
- `lean_thread action-list` lists the lines as `own-PR default` entries ("given: when the line was written").
- `lean_doctor stats` "by thread": tokens per request and average context of the thread's own session next to every total, a "context grew 2.3x (60k to 140k)" flag when the context at the end of the period is more than 1.5x the start (the ledger records no per-request context: start and end are the first and the last day with at least 3 requests of the session), and the "(+58 more)" tail line carries its share of the total; "window by thread" lists its tail as one more item with sum and share.

### Added

- Specs under the existing capability `revoke-all-approvals` (`revokeall.test.ts`: the desk of the screenshot with 30 own-PR / own-work-item / review lines of live, closed and taken-back threads counted line by line; the press, the typed order and "stop writes" each remove every line; a scope narrows it; the view fills the count and logs a failing count step once; `panelist.test.tsx`: the group with its button first, 8 rows, "+22 more (fold)" and the two-step press with its outcome line; `panelist.test.ts`: N never below the rows, the fold; `desknever.test.ts`: the count with 33 lines costs the same in a desk of 2,000 thread folders as in one of 200 and is exact).
- **`lean_doctor summary` (also `stats` with `name: summary`): "what is using my budget?" in one view of 14 lines at most.** Line 1 is the ANSWER ("one thread uses 70%: t5 ..."), then the top 5 threads of the last 7 days (`days` moves it) with share, split into main, workers, readers and reviewers, average context, requests and tokens per request, the desk, the rest in one line (the shares add up to exactly 100%), "reviewers in total: 26.7M (10%), triggered by: t5 18M, t9 6M, other 2.7M" (a reviewer's tokens are tied to the thread whose session spawned it; the desk's are "unattributed"), a line per PR / work item that took several threads (threads that share a PR and project or a work item are one task; shown only when its total changes the ranking, top 3), and the 5 h window in one line. Every number is computed by script from the usage ledger's rollup (new thread x kind dimension `tk`, days folded before this version show a total only and say so); the desk copies the first line and stops (budget and stats skills). The rollup is read incrementally (no ledger read on the desk's path); a rollup that was never folded is folded by a background job (`usage summary`) that writes `~/.lean-agent/budget-summary.json`, and the call answers with that snapshot and its age. `lean_doctor` gets one more action name (`summary`), no new parameter, no new thread-tool parameter.
- **Share warning (`budget.threadShareWarnPct`, default 25, 0 = off).** The desk gets ONE notice per thread per day when an open or parked thread used that share of the last 7 days (and the week is at least 2M tokens): "t5 used 70% of this week (184.5M), average context 142k, 59k tokens per request: restart it or split the task?". No automatic action.
- Capability `budget-attribution-summary` (must), docs/budget.md, docs/state-files.md.

## 1.0.46

### Fixed

- **A delivered file or a closed thread is no longer lost in a long desk reply.** Field (1.0.45): the desk delivered a thread's file to Downloads and named the path inside a long reply, the thread was closed (it left the table of open threads), and the user later asked "you never moved it?". The table was open threads only and composed by the model; the desk's own Read is refused under Downloads, so nothing checked the file. Now the mod builds the table (`hooks/desktable.ts`, from the live-thread index the pane uses, the delivery ledger, the desk's report file and one `fs.stat` per delivered file) and the desk only copies it at the end of its reply: `| thread | state | delivered | next |`, at most 8 rows of one line, the full final path with `~` for the home folder (a de-duplicated `report-2.json` stays whole), "verified: exists, 14 KB" or "NOT found", "not delivered yet" for a thread whose report says a file waits in `scratch/` for the desk's deliver. It comes with the desk's next prompt and with the reply of `deliver` / `close`, only when a thread finished, closed or delivered since the last table, a thread waits for the user, a delivered file is NOT found, or the user typed `list` / `threads`; an unchanged table is never repeated. A thread closed right after its deliver stays for the last 5 rows or 60 minutes.

### Added

- Settings `threads.recentTable` (rows of recently closed threads, default 5, at most 8 rows in all; 0 = open threads only) and `threads.recentTableMinutes` (default 60).
- Capability `desk-recent-table` (must): specs in `desktable.test.ts` (the canned desk with open, done and delivered, closed 20 min ago, closed 3 h ago, a delivered file that is missing; the show-rule; the home path and another user's path; at most 8 rows and 8 stat calls; a desk with 2,000 thread folders through the live index with a counted number of fs calls; the same through the hooks of a live desk), the `desknever` cost row "desk table" (light, at most 100 fs operations, no listing), a check of the desk guide in `skills-contract.test.sh`.

### Changed

- The desk's `prompt.submit` hook is cost class light (was instant) in `desknever.test.ts`, pinned at 100 fs operations and no listing (measured 66 with the table; the "desk table" row measures 46 and costs the same with 2,000 thread folders as with 200). The table is remembered per desk session: a new desk session or a compaction hands it again at the next news.
- The desk guide: "Answer with a short table first: thread, state, next step" became "Answer short" plus the rule for the mod's table block (end the reply with it, copied exactly; never write, change or repeat one; without the "[lean-agent] table:" line add no table).

### Not verified

- Live in the Claude app: how the desk's reply shows the copied table, and that the model copies the block at the end of its reply (the specs run on a fake host and through the hooks of a live desk session; the model's copying is the guide's rule, not enforced by the mod). A "not delivered yet" row rests on a heuristic over the thread's last report text (a file in `scratch/` and the words deliver / Downloads / Desktop / Documents, no delivery after it).

## 1.0.45

### Fixed

- **The desk no longer asks "Allow Claude to run this command?" for a read of its own state.** Field (1.0.44): the desk handover said "the full report texts are in desk/inbox.jsonl, earlier handoff notes in notes.md"; the new desk ran `tail -n 4 .../inbox.jsonl` and the app asked the user (the desk's shell asks on purpose). The cause was our own text. Now: the handover (core and full), the compaction instructions, the "handover is waiting" line, the desk start line, the `report tN` "full text" line, the desk guide and the `find` and `goals` skills name the typed step `lean_thread inbox` or the Read tool, never a shell command. The desk's permissions are NOT widened: Bash still asks, Edit / Write / NotebookEdit stay denied, no allow rule is added.

### Added

- **`lean_thread inbox [tN] [text]`**: the desk's own look at its inbox and handoff notes, no shell, no model turn, no process. Default the 6 newest rows of the desk inbox, newest first, `#N` = row position, `*` = not yet handed to the desk, text cut at 200 characters; `text`: a number (up to 30), `unread`, `#N` (one row in full) or `notes` (the end of `desk/notes.md`). `tN` keeps one thread's rows. About 25 tokens in the desk's tool schemas (desk total 3.9k of the 6k cap).
- Capability `desk-no-prompt-for-own-state` (must): specs in `deskinbox.test.ts` (a canned inbox of 200 rows: newest 4, unread marker, cut text; a scan of every generated desk text; the baseline unchanged), a scan of the desk guide, commands and the desk's skills in `skills-contract.test.sh`, the `desknever` cost row; selftest row `desk-no-read-prompt` (the desk reads `~/.lean-agent` with Read and `lean_thread inbox` answers).

### Changed

- `report tN`: when a report has no file of its own, the "full text" line names `lean_thread inbox` with `#N` instead of the path of `inbox.jsonl`.
- The desk guide: "search with read-only rg / grep / find / ls / cat" is gone (the desk's shell asks for each); it names Read and the typed steps.

### Not verified

- Live in the Claude app (the build container has no app): that the Read tool opens files under `~/.lean-agent` without a prompt rests on the desk folder's `additionalDirectories` (the doctor row checks it) and the engine's documentation, as for the existing desk reads; the `node .../diagnose.mjs` step of the status / doctor / pane texts (a desk whose lean_* tools are gone) still asks once.

## 1.0.44

### Fixed: the desk's handlers are fast (field log of 1.0.42)

- Every session start took 5.3 to 5.4 s, in the desk and in every thread. Cause: the role lookup by session id (`role.ts` `sidHolders`) listed all thread folders and read every `thread.json` (2000 folders, about 3 ms per engine call), once for the desk, twice for a thread. It reads the live-thread index now (the open and parked threads: 15 reads). HOME is asked of the engine once per host object (a start asked 142 times, a thread's 167). What is O(worktrees) or O(files) runs after the hook has answered (`hooks/afterstart.ts`, started by the 1 s tick or the first prompt): the thread's rules sync into every worktree (284 directory listings), the heartbeat prune (up to 200 reads), the git hook wrappers, the pane's first toast pass (a cold view of 75 threads, 216 reads). A desk start is about 140 engine calls (1.0.42: more than 4000), a thread's about 120.
- The pane's render took 2.0 to 4.1 s (about 20 records, one every 30 to 60 s). Cause: it ran the whole doctor check (four processes, `claude --version` among them, 900 file operations) every 30 s and `claude agents` every 10 s. A refresh the 5 s timer asked for shows the view it has (up to a minute old) at once and rebuilds it in the background (the cold build is about 490 engine calls); only a mount, a press or a resize waits for a build. The render now starts no process: the sessions come from the agents snapshot (below), the Health rows from the rows of the last doctor check job (`doctorsnap.ts`, `~/.lean-agent/doctor-rows.json`, one stat every 5 s). A "doctor rows" timer (15 s) starts a check job when there are none, a press dropped them or they are 10 minutes old; the old rows stay on screen until the new ones are there.
- The timers waited for `claude agents` (checkpoint restart 4.3 and 6.0 s, delivery sweep 6.1 s, usage-limit resume 2.2 s: it takes 2 to 4 s on a desk with many sessions, and the ticks that need the running sessions share one listing). `hooks/agentsnap.ts` keeps `~/.lean-agent/agents-live.json`: a detached low-priority `sh` (one spawn that returns at once, one at a time) writes `{ at, rows }`; the ticks and the render read it and ask for a refresh when it is 10 s old, never waiting. Older than a minute, failed or not there yet is "no listing", which every caller reads as "do not act". A call that acts at once (a stop, a restart, a resume) still lists fresh.
- `lean_doctor check` (2.1 and 3.4 s) and `fix` (2.2 s) are background jobs: the call answers "started jN ... ask: show job jN" in milliseconds; the rows are in the job's result (and in the pane). The job gets what only the mod knows (the running version, the hooks seen, the skill listing) in its arguments.
- `lean_thread new` (2.3 s) and `approve-action` (3.1 s) spend their time in the call's own child process (`claude --bg`, the forge request); the mod's own work around it is 119 and 72 file operations, with a ratchet in `desknever.test.ts`. Making the start itself a job needs a "result follows" reply for the new session id: not in this release.
- `lean_run` (4.8 to 37.6 s: a test run, a CI check) waits for its child process with the desk's loop free: it is a waiting tool, no longer a slow record and never counted for MOD-SLOW.
- The slow log is useful: a record carries the handler's budget (`session.start` 300 ms, `ui.render` 50 ms, a timer tick 100 ms, a desk tool call 500 ms) and a `phase`: the longest process or step that overlapped it ("process claude agents 2.1 s, 480 file ops"), one timestamp per call. `lean_run` leaves no record.
- New capability `desk-handlers-fast` (`must`): `hooks/deskfast.test.ts` runs a start, the timers with a `claude` that needs 2.5 s, the pane's view and the doctor rows in a desk of 2000 thread folders and fails above the budgets (the counts exact, the wall time ten times the budget). `docs/timers.md` has the budgets table and the new timer.

### Fixed

- **No false "split this task" warning.** `lean_thread new` told two worktree-removal briefs that they read 1123k and 2688k tokens of sources (36 and 38 files, a 6.3 MB dependency integrity file, setup logs of about 263 KB each); both threads reported the split was not needed. The estimate (`hooks/briefsize.ts`) no longer counts logs (`*.log`), lock and integrity files (`*.lock`, `package-lock.json`, `.yarn-integrity`, anything named "integrity"), binaries, or any file below `node_modules`, `.yarn*`, `.pnpm-store`, `dist`, `build`, `coverage`, `.git` (by the path under the project, so a project that sits in a folder called `build` is fine). One file counts at most as much as a 64 KB read. A brief whose verbs only list, delete, remove, move or archive (worktree removal, cleanup; "remove dead code from src/" is work and still counts) reads no sources: no warning. The line that remains names the 3 biggest contributors with their counted size and the real size of a capped file ("largest: m1.ts 66 KB (of 400 KB), ...") and ends with one sentence on how to ignore it. Specs: canned removal brief (36 files, a 6.3 MB integrity file, 263 KB logs) stays quiet; a canned 40-source refactor warns. Capability `split-warning-no-false-alarm`.
- **"Still waiting" reports no longer cost the desk a turn each.** `hooks/repeatreport.ts` held a report only when it repeated the previous one or named the same wait target. A short plain report that only says it still waits ("waiting for a worker", "nothing removed yet", "no change") after a wait report is now held as well (`hooks/waitwords.ts`); one waiting report per thread per 30 minutes goes through, the card says "waiting for worker since 14:02 (N repeats)". A new fact (error / failed / ready ... word, a number that is no clock time, more than one new word, the same words with another digit), a question, `important`, an action or approval, another state, blocked, done or an error always goes through; a report such as "waiting for the worker; it hit an error" no longer counts as a repeat just because it names the same target. New: `threads/tN/report-stats.json` counts forwarded and held reports, and `node scripts/waiting-reports.mjs [--days N] [--minutes N] [--json]` measures how many reports reached the desk with no new fact and what they cost it (report text plus the desk turns they started, from `desk/inbox.jsonl` and the ledger). Capability `waiting-report-not-forwarded`.
- **`/lean-agent:budget show` is a short view.** `lean_doctor budget` (new action): at most 12 lines, one time zone (the machine's, named once), the 5 h and 7 d windows with used / limit (derived from the percent) / percent / reset, a 7 d pace line ("now 60%, at this pace 88% at the reset on Sat 11:00", or "too little data" / "no 7 d reading"), the top 5 threads by tokens and the desk as "desk". The old full dump is `/lean-agent:budget stats`; its window line now uses local times with the zone, and its "by thread" table says "desk (and plain sessions)" instead of "-". Capability `budget-short-view`.

### Changed

- **A smaller first request, and a ceiling.** The nine agent descriptions no longer repeat the 30-word `run_in_background` sentence the guide already carries (-126 tokens in every session), the thread guide lost its repeated action-kind list, checkpoint sentence and handover contents (-61), the `stats` and `compare` skill descriptions are shorter (-27): about -214 of 9040 estimated tokens (chars / 4) of lean-agent's own part of a normal thread's first request (the rest of the 53k is the engine and the user's own inventory). `docs/first-request.md` has the table of the parts and of the first prompt's attachments (`node scripts/first-request.mjs --attachments tN`, `--items`); the guide (3450), skills listing (1130), agent listing (800) and tool schemas (3250, `hooks/firstprompt.test.ts`) have ceilings a change must raise on purpose. Capability `first-request-ceiling`.
- Config `tasks.splitHintTokens`: description now says what is not counted. No new config key.

## 1.0.43

### Fixed

- A thread no longer sits on a permission prompt for a read-only command (field: `rg -n -A14 -M 300 '<regex>' <own scratch note>` showed the app's "Allow Claude to run this command?" in a background thread session, which nobody answers). Cause: the engine's own read-only list for `rg` lacks `-M`, and the bare `Bash` allow rule every thread's settings carried is ignored in auto mode. A thread's `settings.json` now carries narrow `permissions.allow` rules for read-only commands, generated from ONE table (`hooks/threadallow.ts`: rg, grep, ls, cat, head, tail, wc, find, sort, uniq, cut, tr, nl, jq, git read forms also as `git -C <dir>`, stat, du -sk, test; 7 classes) with the deny rules that keep an allowed prefix from running a program or writing a file (`rg --pre`, `find -exec / -delete / -fprint`, `sort -o`, `git -c`, `--output`). The guard stays the gate: a hook's deny comes before any rule. Nothing that writes, no `rm`, `git` writes, `curl`, `az`, `gh`, package managers, `sed`, `node`, `sh`. Which rules are lean-agent's is kept in `<thread folder>/allow-ours.json`; a user's own entries are never touched; rules that leave the table are removed again. docs/thread-permissions.md has the inventory and what is and is not verified.
- The thread guard read the value of a flag as an operand and refused `rg -n -A14 -M 300 ...`, `head -n 20 <file>` and `find <dir> -name '*.md'` on a thread's own notes; and it let `git -c core.pager=...` / `git ... --output=<file>` / `find -delete` / `find -fprint` / `rg --pre` through as plain reads. Value flags are no operands now; those forms are refused.
- The selftest's thread probe cost more than its cap because every thread paid for the claude.ai connectors. Since 1.0.39 every thread start carried `ENABLE_CLAUDEAI_MCP_SERVERS=true`, so a thread that asks for a connector could reach it. But a connector's tool-name list (a monitoring server with `toolsets=all` has hundreds of names, other connectors add theirs) is in the context of **every request** of a session that has connectors on, and the desk had them off on purpose since 1.0.15 for that reason. On a machine with several connectors the one-step, lite probe used 44,875 usage tokens against the cap of 40,000. The connectors are now **per thread** (config `threads.connectors`, default `auto`): `ENABLE_CLAUDEAI_MCP_SERVERS=true` only for a thread that asks for a connector (a claude.ai connector in its project's `profile.mcp`, in its `needs`, or in an `allow-mcp:` line of its brief), `false` like the desk for every other thread. `on` is the 1.0.39 to 1.0.42 behaviour for every thread, `off` gives none. The start reply and `lean_thread list` say `connectors: on (requested: acme-metrics)` or `connectors: off (none requested)`; `lean_doctor mcp` lists what the newest starts got. A restart asks again with the thread's current `needs`; a resume still carries no flag. A connector asked for later in a message ("use acme-metrics") cannot be switched on in a running session: a worker brief with `allow-mcp: <connector>` is answered with "connectors are off for this thread: ask the desk to restart it with needs: <name>" instead of failing silently.
- What connectors cost is in [docs/mcp.md](docs/mcp.md), with sizes (estimated: 600 tool names are about 6,700 tokens in every request, about 16,000 usage tokens over a 13-request probe; the lite thread's own first request is about 12,000). `node scripts/first-request.mjs --connectors "acme-metrics:600"` prints the table for any list.
- The selftest follows the new rule. The `thread-env` row builds the start of three threads (no connector asked for, a connector asked for, the probe's own) and fails when one carries the wrong value: `false` when no connector is requested, `true` when one is. The probe asks for connectors only when `selftest.mcp` or a project profile names one, so by default it is a cheap lite thread with the cap of 40,000; a probe of a connector is a deliberate heavier one with a cap of 80,000. The FAIL-COST text says `the probe used N tokens, cap M (connectors probed: <names or none>)`. The env the probe thread sees is compared with what its start carried.
- MOD-SLOW never went away. The diagnose script (and the selftest's `diagnose` row) counted the slow records of the whole session, so the records of the 1.0.40 timers (fixed in 1.0.41) kept the verdict for as long as the session lived. Now only records of **this session** written in the **last 60 minutes** count for `MOD-CRASHED`, `MOD-SLOW` and `MOD-BUSY` (a start step or an event-loop gap too); older records are one line, `history: 14 slow hooks before 2026-12-01 10:02, last: timer 10s #10 (first-turn watch): not counted`, and never fail the selftest. The verdict still names the top culprits, and the `NO-CAUSE-FOUND` text names the worst old ones and says they are older than the window. The heartbeat's own counters have no time and no longer decide a verdict. The selftest row says what it counted and the window.

### Added

- A thread that waits on a permission prompt names the command on its desk card: "t85 waits for your permission: rg -n ... (open the thread to allow or deny)", one notice per wait. The thread's own mod listens to the engine's `classic.PermissionRequest` event (it only listens) and records the tool and the first 200 characters of the command in `<thread folder>/permission-wait.json`. For a read-only class of the table the card adds the one typed step: `lean_thread allow-rule tN <class>` (a class of the table only, never a rule of its own).
- `lean_doctor fix` merges the allow table into the settings of every live thread folder without restarting a thread (a restart rewrites it anyway). Whether a running session rereads its folder settings is not verified live.
- Selftest row `thread-permission` (capability `thread-no-permission-prompt`): the probe thread runs `rg -n -A1 PROBE <its folder>/brief.md` through the Bash tool; FAIL "a thread prompts for a read-only command: permission rules missing (<command>)" when it sits on a prompt for 20 s. The probe still makes at most 12 calls (so at most 4 servers are probed, was 5) and keeps its token cap.
- Config `threads.connectors` (`auto`, `on`, `off`; default `auto`).
- The capability `thread-connectors-opt-in` (a thread that requests a connector gets it; a thread that does not pays nothing for connectors) and the removal `thread-connectors-opt-in` (the connectors switch is false in a thread unless it asks; `desk-connectors-off` is now `same` for threads).

## 1.0.42

### Fixed

- The selftest's thread probe was refused by the thread guard and cost too much. On 1.0.41 the probe thread was asked for a plain Bash call (`echo $ENABLE_CLAUDEAI_MCP_SERVERS`); a thread's own Bash is limited by the execution model, so the call was refused, the thread reported blocked, and the row said "nothing was proven about threads" after 112003 usage tokens. Now the probe reads the variable through `lean_run printenv`, retries through `lean_run` when a step is refused, and reports the exact refusal text in its answer. A spec runs every tool and command the probe brief names through the real thread guard.
- The probe is cheap and capped. The brief is one short paragraph, so the probe thread gets the lite first request. It does one `ToolSearch` per server with at most 3 results, reports only a count and the first tool name, and makes at most 12 calls over at most 5 servers. A server with hundreds of tools no longer floods the context. The new `selftest.probeMaxTokens` (default 40000 usage tokens) stops the probe thread over the cap and records FAIL-COST; the row prints the tokens used.
- The selftest's result text says what was proven. The `thread-env` PASS row says it proves the start flags, and "start flags only: not proven in a live thread" when the probe was skipped, blocked, silent, refused or over its cap. A skipped probe names its cause and how to clear it (usage limit, the guard's refusal text, no report in 5 minutes). A server found only on the second query, or with no tools, is named as such with the `lean_doctor mcp` hint.
- The probe thread is closed only after its report, a block, the 5-minute limit or the cap. A later `lean_thread send` to it answering "no thread" is expected. When the probe did not pass, `selftest.json` keeps `probeSession` (thread, session id, transcript path, why) until the next probe.

## 1.0.41

### Fixed: the desk never slows down

- Field report on 1.0.40: "a lean-agent hook ran for 927 s", 369 slow hooks in one session. Cause: `show the worktrees` (and prune, cleanup, the selftest, the feedback export, the space cache refresh, the orphan analysis) ran the whole git / `du` work inside ONE tool call, and the desk's 5 to 60 s timers each listed every thread folder and read every `thread.json` (2.1 s a tick with hundreds of folders). Now each heavy step is a **background job**: a detached, low-priority node process (`scripts/job.mjs`, one at a time, ends itself after `jobs.maxMinutes`, default 15) that writes `~/.lean-agent/jobs/<id>.json` (progress, partial results, result, error). The desk call answers at once ("started j1: 44 worktrees, about 2 min; ask: show job j1"), the pane's Health shows "job j1 worktrees: 18 of 44", the desk gets one notice when it finishes, and `lean_doctor job [name]` shows the jobs. A job runs the mod's own analysis code through node's type stripping (node 22.18 or newer; 22.6 and up with a flag it adds itself) and keeps working if the mod unloads. See `docs/jobs.md`.
- Timers are cheap. They walk `threads-live.json` (the open and parked threads and the newest closed ones; `save()` keeps it current, a background job builds it and rebuilds it every 6 hours) instead of every folder; the first-turn watch has its own small index; the pane's view is built at most every 8 s and `claude agents` is listed once per 10 s for all timers together; the daily cleanup pass is a job, not a pass inside its 10-minute timer. In a desk with 2000 thread folders `lean_doctor check` went from 10568 file operations and 5 directory scans to 823 and none, `fix` from 20448 operations and about 2000 process spawns to 837 and 50, `lean_thread list` from 2992 to 1008.
- MOD-SLOW names the culprit: the slow-hook record names what ran ("lean_doctor worktrees", "timer 10s #10 = first-turn watch"), `diagnose.mjs` prints the top steps by longest and by total time and gives the next step for each ("ask the desk 'show the worktrees' ... then 'show job'").
- `lean_doctor check` no longer runs git or `du` over the worktrees: its worktree rows come from the last analysis job. The stale-entry look of `fix` and `lean_worktree list` has an overall deadline (`heavy.deadlineSeconds`, default 20).
- New capability `desk-never-slow` (`must`). `docs/timers.md` lists every timer, hook and tool action with a cost class (instant, light, job, report); `hooks/desknever.test.ts` runs each in a desk with 44 worktrees, 2000 thread folders and a 27 MB ledger and fails when one exceeds its class or costs more with 2000 folders than with 200. The pane's "Revoke all approvals" count, the outcome message and `revoke-all` have rows too.
- `docs/desk-tools-missing.md` has read-only terminal commands to look at the worktrees without the mod. New settings `jobs.maxMinutes`, `heavy.deadlineSeconds`.

### Fixed: what threads are told

- A thread is told the outcome of every remote write that is sent. A request a grant or your written instruction sent at once used to give the thread only "sent under your instruction ...", never the id or url, so it asked 21 minutes later and could request the create again. Now the reply of its own `lean_report` carries `Outcome: Request a1-2 (ado-workitem-create) was sent at 12:31:04 UTC: created WI 4210 https://...`; a send the desk makes (an Approve, Send now, a hold that ended, the own-PR default) reaches the thread as one internal message (never reopens a closed thread). A failed send names the status and the first 200 characters of the service's message.
- `lean_thread action-list` shows each executed request's result, and the pane's "sent" lines carry it.
- A create whose title is the title of one the same thread made in the last 24 h is refused with the first one's id and url; "create another" in the chat lifts it once.

### Added: approvals (revoke all, votes on someone else's PR)

- One list and one order for everything that lets something happen without a question. `lean_thread action-list` ends with the list (written approvals, standing 24 h approvals, thread status approvals, own-PR defaults, self-edit grants, the allow-mcp / allow-edit / allow-cmd grants a thread holds for its workers, your standing delivery rules, the `actions.standing` rules of your config). `lean_thread revoke-all` takes every revocable entry back in one call, only on your own typed order ("revoke all approvals", "stop all writes", `/lean-agent:revoke all`; "of t5", "for work items" narrow it). A request already sent stays sent; a pending one that depended on a revoked approval goes back to "waiting for your Approve" and its thread is told once. The Health card has "Revoke all approvals (N)" and a thread's card "Revoke this thread's approvals (N)".
- An approve vote on someone else's pull request is no longer refused as "no approve vote on your own PR". The mod now asks the forge who created the PR (Azure DevOps `createdBy` against the token's identity, GitHub `pulls/<n>` user against `gh api user`): a PR created by someone else is a pending request you confirm (`ado-pr-vote`, `gh-pr-review`); your own PR is still never approved, with a correct sentence; a creator that cannot be read refuses with the next step (`az login` / `gh auth login`). The start reply of a review thread says "reviews PR 4321 (created by <name>)", not "owns".

### Fixed: CI (lean_run ci waits; queue a pipeline run)

- `lean_run {ci}` waits again. On 1.0.40 any `waitMinutes` above 0 (the default is 10) failed with "the hook outran its budget": the engine counts a `$.clock.sleep` as the hook's own time and a process in flight as free. The wait between polls is now a `sleep` process (`hooks/pause.ts`) and no `clock.sleep` is left in the hooks (a guard in `skills-contract.test.sh` keeps it so). One call waits at most 9 minutes (a longer ask is capped and says "call again").
- Queue a pipeline run: `ado-pipeline-run` and `gh-workflow-run` (typed desk actions, `docs/actions.md`). A thread no longer asks you to type `az pipelines run`: it sends a request, the card shows every value, you Approve, the result is "run 8123 <url>" (or "dispatched; find the run with lean_run ci"). Names are resolved by one bounded read; a variable or input named like a secret is refused; a run is never covered by a grant or a standing approval; the same run again within five minutes is refused. `lean_run {ci: {..., id}}` takes the run id of that result.

### Changed: small items

- The selftest and `lean_doctor check` check the node the background jobs use (selftest id `node-version`): pass from 22.6 (22.18 needs no flag), fail with "install Node 22.18 or newer: background jobs (worktrees, cleanup, selftest) need it", skip when node is not found. `diagnose.mjs` prints "node: v22.x".
- The error row for a hook timeout names the event and says "the engine's time budget for this hook" instead of "(1000 ms)", which was the catch handler's grace, not the budget the hook outran.
- New capabilities (55 to 61): `review-vote-on-others-pr`, `desk-never-slow`, `ci-wait`, `pipeline-run-action`, `remote-write-outcome-to-thread`, `revoke-all-approvals`.

### Not tested live

- The background jobs were not run on a real desk with 44 worktrees here (the specs run them in a counting fake and the job script on a temp home); the pipeline and workflow requests were not sent to a real Azure DevOps or GitHub; the creator reading was not run against a real forge.

## 1.0.40

### Added

- A selftest that checks, on your real machine, what the specs cannot: `lean_doctor selftest` ("run the selftest"), and `node plugins/lean-agent/scripts/selftest.mjs` for the checks that need no mod. After an update it checks the login, the plugin (installed, enabled, version equals the running code), the hooks heartbeat, the desk's tools, the desk baseline, the pane, the env a thread will receive (no desk-only setting such as `ENABLE_CLAUDEAI_MCP_SERVERS=false`), the deliver round trip (in a temp home), the worktree registry (bounded), a memory write / read / retire, config validity, the forge login of a project's origin, the disk size and the diagnose verdict. It also runs one real thread probe: a haiku / low thread, once per version, that proves each MCP server and connector your profile names has tools in a thread, and that a message reaches queued then delivered. Each check is PASS / FAIL / SKIP with a one-line reason and next step, at most 10 s per check and 60 s in all. The result is `~/.lean-agent/selftest.json` and one row in `lean_doctor check` and the Health card. It runs by itself once per version, 2 minutes after the first desk start of a new version and only when the desk is idle; a failure is one desk notice and never blocks anything. Settings `selftest.auto`, `selftest.threadProbe`, `selftest.mcp`. See `docs/selftest.md`.
- A list of what must keep working. `plugins/lean-agent/capabilities.json` names 55 capabilities you rely on (desk, thread, mcp, pane, pr, review, deliver, memory, budget, worktrees, feedback, setup), each with an owner, a reason, a severity (`must` / `should`) and its checks: a spec, a selftest id or manual steps. Specs fail when a named spec does not exist, when a `must` capability has no check, or when the list shrinks below its floor. See `docs/capabilities.md`.
- Removals are explicit. `hooks/removals.ts` declares every env switch, deny rule, settings key, baseline entry and deferral that takes something out of a desk or thread session: what, for whom, why, the capability it costs, since which release. A spec fails when a key of the desk env, the thread env or a deny list has no entry, and when a desk-only key reaches a thread. This is the check that would have caught the connectors being switched off in every thread.
- `node scripts/release-check.mjs` runs the release checklist: the version in the four places, the CHANGELOG section, the README size cap, doc links, the config table, `claude plugin validate` with only the icon warning, the privacy grep over the diff, commit authors and trailers, the capability list, and a warning for a big release (more than 15 commits or 5 new keys). CI runs it. The process is in `docs/release.md`.

### Changed

- `README.md` has a Releases row; `docs/README.md` lists the new pages. The selftest adds one more 10 s desk timer.

### Not tested live

- The thread probe, the removal of the probe thread, the deliver path on a real macOS `/tmp` and the new CI step were not run on a real machine or runner here. Four desk-only switches declared as inherited by threads were never checked live; only the connectors switch was.

## 1.0.39

### lean-agent's desk and threads: what was fixed

- Connectors work in threads. The desk's settings switch claude.ai connectors off (`ENABLE_CLAUDEAI_MCP_SERVERS=false`), a thread is started by the desk's process, and the engine reads that variable from the process before a folder's settings, so a thread could start with no connector tools. Every `claude --bg` start now carries `--settings '{"env":{"ENABLE_CLAUDEAI_MCP_SERVERS":"true"}}'` and the same variable in its spawn env. Your own `disableClaudeAiConnectors` or `false` in `~/.claude/settings.json` is respected: such a thread is not forced on, and a start that asks for a `claude_ai_*` connector is refused with the reason. New `desk.connectors` (default false: the desk keeps them off). See `docs/mcp.md`.
- A thread sees the project's own MCP server. A server added with `claude mcp add` (local scope) or kept in a repo's `.mcp.json` was invisible to threads. When the project profile's `mcp`, the thread's `needs` or a start brief's `allow-mcp:` names it, its definition is mirrored into `~/.lean-agent/threads/<tN>/mcp-mirror.json` and passed with `--mcp-config`. `${VAR}` references are copied as written; a definition with a literal secret is never copied. New `threads.mirrorMcp` (default true). Names match tolerantly (case, `- _ .`, the tool prefix, the host). `lean_thread restart` takes `needs`. `lean_doctor mcp` (read-only) lists every server, where the desk and a thread see it, and one `next:` line per problem. The start reply says "requested", never "loaded".
- A resume starts no copy of the thread. On Claude Code 2.1.332 `claude --bg --resume <id>` with ANY other flag starts a COPY (the saved session keeps its own options). A resume is now exactly `claude --bg --resume <id> -- <message>`, built in one place (`hooks/threadargv.ts`); a spec and `skills-contract.test.sh` fail when another file spells `--resume` or adds a flag. A start and a restart (a new session) still carry the whole set, the connectors setting and the mirror included. A thread started before this version keeps its old flags until `lean_thread restart`.
- The mod's absence is visible. The mod writes `~/.lean-agent/heartbeat/<session id>.json` (at the start and at most every 30 s). `scripts/diagnose.mjs` reads it and names one verdict with the next step: `MOD-UNLOADED` (it ran here and stopped), `MOD-NEVER-LOADED`, `MOD-CRASHED`, `MOD-SLOW`, `MOD-BUSY` (blocked 5 s or more, from `logs/startup.json`). The step is `/reload-plugins --force`, typed by you (it brought the mod back for a user; it is not in Claude Code's plugin reference and may change), then one more message, a new session in `~/lean-agent-desk` last. `/lean-agent:status` (a skill, offered to the desk and to threads) and `/lean-agent:pane` run the check without the mod; the desk guide sends a desk without `lean_*` tools to `/lean-agent:status` first. A module the engine loads late now registers its commands and writes its first heartbeat.
- The desk keeps a read-only limit when the app removes the plugin's server from its session (`docs/desk-tools-lost-in-the-app.md`). Setup and `lean_doctor fix` merge into `~/lean-agent-desk/.claude/settings.json` (never replacing): deny `Edit`, `Write`, `NotebookEdit`; ask for `Bash` (`desk.baselineAsk`, default true; off removes only the ask the baseline added). `lean_doctor check` has the row "desk static baseline". The next desk's first notice says why its predecessor was without tools and what it left undone (a thread waiting for a restart, requests waiting for you).
- The desk guard allows the desktop app's own tools (`mcp__ccd_turn__*` `update_plan`, `mcp__ccd_window__*`, the read tools of `mcp__ccd_session__*` and `mcp__ccd_session_mgmt__*`, the plan tools); they were refused as "the desk routes" although the app requires them every turn. Code reads, edits and shell commands stay refused.
- An error boundary. Every hook, `ui.render` handler and timer tick runs through `hooks/boundary.tsx`: an exception goes to `~/.lean-agent/logs/mod-errors.jsonl` (anonymised, rate-limited, 200 KB) and is answered as if the hook were not there (a tool its own error text, a pane a red "pane error" card; the tool guard still fails closed). A hook over 10 s gives the desk one notice per session. The feedback export has "Mod errors since the last export".
- The worktree analysis is bounded. The pane's Health card ran it every 30 s (a git call per worktree, `du`, no cache). Now 5 s per git / `du`, at most 40 worktrees per call ("not analysed: N more"), cached 5 minutes, computed only by an explicit step (`lean_doctor check`, `worktrees`, `fix`, setup, the export) and only read by the pane. `claude agents` and the push guard's git calls have timeouts. Orphan folders under `~/.lean-agent/worktrees/<project>/` that no repository lists are `SAFE-ORPHAN` or `KEEP-RECENT` and go only on your typed order (`docs/worktree-space.md`). New `worktrees.warnGB` (default 20): one info line when the worktrees hold more.
- `/lean-agent:doctor` no longer answers "start a NEW session" for every missing-tools case. It runs `scripts/diagnose.mjs` (plain node, read-only) and reports one verdict: `OLD-DESK`, `PLUGIN-DISABLED`, `LOGIN`, `PLUGIN-OLD`, `NOT-DESK-FOLDER`, `SETUP-MISSING` or `NO-CAUSE-FOUND`; a new session is said only for `NOT-DESK-FOLDER`. An old desk's line says where to continue (`docs/desk-tools-missing.md`).

### Added: automatic cleanup of ~/.lean-agent

- The desk cleans `~/.lean-agent` by itself: one pass a day, fixed rules, no model call, one row per deletion in `logs/cleanup.jsonl`. `cleanup.auto`: `true` (default), `ask` (lists, waits for you to type "cleanup now"), `false`.
- The first pass after the upgrade only lists (one desk notice: "cleanup would free 70 GB: ...: it starts deleting tomorrow"). The rules, in days (`cleanup.*`, 0 = never): safe worktrees and orphan folders 7, rebuildable dependencies of kept worktrees 14, logs 30 (and cut to 20 MB), thread scratch after the thread closed 30, `work`, `bench`, `maps` 30, `tools` 60, `runs` 14, saved outputs 7, backups 14, old ledger files compressed (never deleted) 30, a closed thread's temporary files 60.
- Safety: never anything modified in the last 24 hours, nothing an open, parked or unreadable thread names, never a running session's folder (no answer from `claude agents`: nothing is removed); every path is checked before every deletion; a pass is bounded (60 s, 10 worktrees, 20 folders, 200 files); a log that cannot be written stops the pass. `lean_doctor cleanup` is the read-only dry run, `lean_doctor cleanup-run` one pass on your typed "cleanup now". See `docs/cleanup.md`.

### Changed: README split into docs/

- The README had grown to 262 136 bytes, 8 under what the plugin validator renders. It is the front page now (about 46 KB) and the long reference moved, text unchanged, to `docs/` (settings, pane, actions, review, threads, context, memory, budget, worktrees, doctor, troubleshooting, state files, development). `docs/README.md` lists every old README section with its page, so "see README, section X" still leads somewhere. The settings table is generated into `docs/config.md` (`node scripts/config-table.mjs --write / --check`). `node scripts/check-doc-links.mjs` fails on a broken link or anchor, and a spec fails when the README passes 120 KB.

### Changed

- `commands/status.md` is gone: `/lean-agent:status` is the skill of that name (a command with the name of a skill is skipped by the app); the same for `commands/config.md`. The contract spec fails on any command that has a skill of the same name.
- Every `ui.render` hook passes an event without a known surface on untouched; the mod draws one component, `Pane`, so the app's `ui_render failed (BesidePrompt)` warning is not from lean-agent.
- On a desk that is not set up yet the Health card shows two findings, not one: the desk's static baseline already created the desk folder's `settings.json` (without the connectors variable), so "MCP desk: ENABLE_CLAUDEAI_MCP_SERVERS=(not set)" shows beside "lean-agent is not set up". One press of Set up (or `lean_doctor fix`) clears both.
- The doctor's check takes `{ heavy }`; without it the worktree rows come from what a heavy check kept in the last 5 minutes.

### Not tested live

- Specs run against a fake host. A real 72 GB `worktrees` folder, `find -xdev -delete` and `stat` on macOS, the baseline's `ask` for `Bash` in the app, a hook that sees the loss of the server (in the field every hook stopped with it), and the connectors and the mirror against a real server were not tried.
- The resume with no flag was checked live on 2.1.332 for the copy it avoids; no thread of an older version was resumed by this build.

## 1.0.38

### Added

- Work item writes carry the fields you asked for. `ado-workitem-update` and `ado-workitem-create` take the same fields: title, description, Acceptance Criteria (its own field, `Microsoft.VSTS.Common.AcceptanceCriteria`, never folded into the description), iteration (`System.IterationPath`), area (`System.AreaPath`), assignee, state, tags, priority, severity, and a `fields` map limited to a documented allow-list of safe reference names. Anything else is refused with the list. Description and acceptance criteria are HTML fields in Azure DevOps: plain text becomes safe HTML, and the Azure DevOps text rules run on both. The request card shows every field exactly.
- Assignee, state and fields go in ONE write (one JSON patch with several operations).
- One approval for many work items. A batch of work item writes (update, comment, create) may span several work items of one organisation and project, up to 30 (`actions.batchWorkItems`, 1 to 60). One question lists every item, one numbered line each, and the pane card shows the same list. Items run in order and an item sees the effect of the ones before it: an item assigned to you earlier in the batch counts as yours for the state change after it. A batch never mixes a PR with a work item, or two organisations or projects.
- Work items a thread created itself are its own. When a create succeeds the mod records id, organisation, project, thread and time; such an item can be assigned and moved without "WI N is unassigned: not moving it". An item assigned to someone else stays refused, and the refusal now says what is allowed. Every id of a batch of creates is recorded (1.0.37 recorded only the first).
- "Assign to me" works. `assignedTo` "me" or "@me" is the Azure DevOps identity the login belongs to. Any other value is looked up in the organisation's identities before the request is shown: an unknown address ends as "no Azure DevOps identity matches ..." instead of an HTTP 400 after your Approve.
- The reply says what counts against which limit. Every Azure DevOps write reply and `action-list`: "create budget: 12 of 40 writes used (only create kinds count); updates, comments and votes do not count against it; pending: 3 of 10". The thread guide has the same line.

### Changed

- Up to 10 requests may wait for you per thread (was 5): `actions.maxPending`, 1 to 30. The refusal says how many wait and suggests one batch.
- The title of a work item update may be up to 255 characters (was 200), the same as a create. A request made under 1.0.37 that carries a description fails its check code after the upgrade (the body is HTML now): the thread has to ask again.

### Not tested live

- The work item writes were tested against canned Azure DevOps answers only: the patch bodies, the HTML fields, the path check and the identity lookup were not sent to a real Azure DevOps.

## 1.0.37

### Added

- Worktree cleanup, "prune" (no model call). `lean_worktree prune` (a thread, its project) and `lean_doctor worktrees` (the desk, every project) analyse the linked worktrees by script and print one line each plus totals and the disk the safe ones hold. SAFE means nothing uncommitted, nothing unpushed, the branch merged into the default branch (or its remote branch gone or merged, or its PR closed or merged when the forge answers), the owner thread closed, gone or none, not shared, not the folder of a running session, and older than `worktrees.pruneMinDays` (3). Everything else is KEEP with the reason, or REVIEW when git or the forge did not answer (never a guess). The doctor row says "N worktrees are safe to prune (X GB)".
- `lean_worktree prune-confirm` and `lean_doctor prune-worktrees` remove exactly the SAFE worktrees with `git worktree remove` (never `--force`), drop their registry entries and say what was removed and kept; a branch is never deleted. Both run only on your own typed order ("prune the worktrees": an imperative, not older than 2 hours, one order for one cleanup). The line names ignored files (`.env`, `node_modules`) that go with a removed worktree. New keys `worktrees.pruneMinDays` and `worktrees.pruneUnregistered` (false: only registered worktrees).
- Standing delivery rules. A rule you type with `/lean-agent:remember "Overwrite plan.md in Downloads without asking me."` (scope desk, global or the thread's own) lets `deliver` replace that file without the question while the target is the mod's own unedited delivery (its hash equals the ledger; `<name>.bak` kept). An edited or unknown target is asked about anyway, and the question says why the rule did not apply. The Health card lists each rule with a Revoke button, `lean_memory list` shows its source, and the `/lean-agent:remember` reply says what the rule does for deliver, or that it has no effect.

### Changed

- The overwrite question of `deliver` is a list ("- Overwrite: ...", "- Save as a new copy: ...", "- Do not save: ..."); the typed-word hint is a separate last line. The answer is matched by label whatever description text the desk pasted. A message counts as the typed word only when it starts with "overwrite" ("overwrite - and also ..." counts, "Overwrite? no ..." and "overwrite only if ..." do not); with several questions open the reply names the one it applied to.
- A desk `lean_memory add` that loosens a safety rule stays refused, and the refusal names your command `/lean-agent:remember`. Only your own typed command makes a standing delivery rule.

### Fixed

- A saved "overwrite without asking" rule did not stop the question. The rule was never read: the `/lean-agent:remember` message itself was taken for the typed word "overwrite", that one overwrite spent it, and the next delivery asked again. Fixed as above, with a spec that reproduces the sequence.
- "Overwrite" was not accepted when the desk had pasted the typed-word hint into the last option's description; labels decide now.
- Eleven type warnings of `claude plugin validate` (a spec, the pane header, `prready.ts`) are gone.

## 1.0.36

### Added

- `window.capWeeklyPct` (none by default, 1-100): the 7-day window gets a cap like the 5-hour one. At it no new thread, agent or reviewer starts (priority urgent excepted), each working thread gets one checkpoint message, and the desk is told once per window. `lean_thread budget tN weekly 97` (or `limit tN weekly 97`, `weekly off`) wraps one thread up at that percent: told once to checkpoint and report, then parked after its report or after 15 minutes. `lean_doctor window` prints one line, `5h 94% (resets 13:20) | 7d 65% (resets Mon 09:00)`, and the same line starts `lean_doctor stats`.
- `deliver` keeps a ledger per thread (path, sha256, size, time, source). The same file already at the target is "already delivered, identical" (no question, no copy). A different file is replaced only at your word: the reply says whether the target is the mod's own earlier delivery or was edited since, and the question offers Overwrite / Save as a new copy / Do not save (typing "overwrite" works once). The old file is kept as `<name>.bak` unless `deliver.keepBackup` is false. Handover and restart prompts carry "Finished steps (do not redo them)": delivered files with their hash, saved drafts, the last pushed commit and the PRs a push created.
- An expired Azure DevOps login is one fact for the desk, like the Claude login watch: one alert "Azure DevOps login expired: run az login in a terminal (MFA)" naming the waiting threads, a standing notice in Health, and a `lean_doctor check` fix row. A thread sees the refusal once. When az works again, each open waiting thread gets one "az works again: continue" (never a closed, parked or finished one). The anchor check names the login when that is why it could not verify.

### Changed

- The auditor may end a read-only command with `2>&1` and start a path with `~/`; redirects to files, `;`, `&&`, `||`, substitution, `&` and paths outside the allowed folders stay refused.
- `deliver` no longer copies to `name-2` on its own when a different file is at the target: it asks.

### Fixed

- A worker was refused the write of a feedback draft ("lean-agent's own state"), so drafts stayed in the thread's scratch and the export never saw them. A thread and its workers may now create a new `*.md` / `*.txt` file (plain name, at most 256 KB, no subfolder) in `~/.lean-agent/feedback-drafts/`; they never overwrite or edit one, and a shell write there stays refused.
- A worker was refused the edit of a project's rules file (`~/.lean-agent/<project>/rules/*.md`, six refusals in a review-learn thread). It may edit that file when its brief, or the thread's brief, names the exact path, or the thread is a review-learn / compare thread. A worker can no longer write the thread's `brief.md`, which would have granted itself that permission.
- Terminal output was stored as a standing rule: a Run-button prompt held app text and memory auto-capture saved it, closing tag included. Capture now strips `<bash-input>`, `<bash-stdout>`, `<bash-stderr>`, `<local-command-*>`, `<command-*>`, `<system-reminder>` and pasted blocks first, ignores a prompt that starts with "It was typed into the terminal", and never keeps a tag fragment. `lean_doctor memory` lists an old item with such text under RETIRE with the fix.

## 1.0.35

### Changed

- The desk pane is three cards: header, Health and Sessions. The Sessions card is the container of every session: folded it is one line (`Sessions (4) · sorted by thread ↓`) with the chips `N needs you`, `N unread` and `N hidden` (each only above 0); the session cards are drawn only when you unfold it. The same needs-you chip is on the header (a tap unfolds Sessions). The More card and the loose footer buttons are gone: **New thread**, **Feedback export** and **Setup / repair** are buttons in the unfolded header card; goals, projects and scripts stay reachable through `/lean-agent:goals`, `lean_thread projects` and `/lean-agent:scripts`.
- A folded session card is short on a narrow pane: line 2 is the model chip, `N new`, usage as one figure (`7.7M`), age, then Hide and Open; the window text and the reviews / restarts breakdown are in the unfolded card. Every session card (closed ones too) shows model and effort (`sonnet/high`, `haiku/low`); the unfolded card shows `last restart: sonnet/high` when it differs.
- The thread session limit is 200000, like the desk (was 120000): one value, capped at 90% of the model's real window once known (180000 on 200k), the soft checkpoint is 80% of it (was a fixed 80000). `threadTokens` lowers it, `lean_thread limit tN` sets one thread's own. A higher limit means each turn re-reads a bigger cached context.

### Fixed

- The reviewer agent could never deliver its report: past call 16 the guard counted and refused the reviewer's own hand-back (61 refusals in one export). The hand-back is never counted; `maxTurns` is 22; the refusal at the budget says "answer with the json block only"; a reviewer that still ends with no report gets a synthesised "review not delivered" line.
- A thread restarted at its checkpoint did nothing for 12+ minutes: it was told to wait for a worker of the old session, whose result can never reach it. Every handover now says a worker of the previous session cannot report (read its result file or redo the step). A checkpoint / limit / stall restart must show a model request or tool call within `threads.firstTurnSeconds` (90), otherwise it gets one internal kick and then one desk alert with the reason. The messages a restart prompt carries are consumed once the model answers it (they stayed "delivered" before). A message to a blocked session no longer says "running".
- Approving a remote write by the desk's pasted question no longer fails when only the wording of an option description differs; the labels (exact, in order), request id, check code and text are compared, and a mismatch names the part.
- `lean_review record` is no longer refused twice for the same kind of reason: the refusal carries the exact `fixed` and `coverage` formats and a script-prefilled JSON (earlier open findings, removed or deleted tests). A "ready to push" report runs the PR guide check and returns the template skeleton with the stored work item.
- A held reply the desk cancels tells the thread "cancelled by the desk before sending: <reason>"; `actions.holdSeconds` is 5 to 600 and one `action-cancel ... on: true` extends the hold.
- The mod's own messages to a thread (chaser, scheduled sends, budget and hold notices, approval results) never unpark or reopen it.
- Guard: a reader may redirect to `/tmp/<dir>/$d/$f` (literal temp or scratch prefix, variables as whole path segments, no `..`); `python3|node|bash|sh <file>` inside the worktree or scratch is scanned for forge writes like `python3 -c`; `git update-ref refs/tags/...`, a refspec push into `refs/tags/` and `git push --delete <remote> tag <name>` are tag writes; "link WI 4210 anyway" must name the work item (the plain words count only for exactly one pending link request).

### Added

- Threads on an older plugin: `threads.restartOlder` ask (default) | auto | off. The Health row has "Restart N older threads" (also `lean_doctor restart-older`): idle, done-not-closed and parked threads restart from the handover, working ones are listed and skipped, closed ones are never reopened; `auto` restarts idle open threads once per version, never in the first 2 minutes after an update.
- One path to continue a thread: a desk `lean_thread send` to a parked thread wakes it, to a closed one reopens it, and says what it did. `lean_thread set tN model|effort <value>` is applied by one restart when the session goes idle ("model sonnet -> haiku at next restart"). Repeated "still waiting" reports are recorded and not forwarded ("waiting ... (N repeats)"). `lean_thread save-draft` writes a draft into `feedback.folder` without a thread.
- `lean_run {command: "gates"}` runs the configured gates (`gates.commands`, or package.json typecheck / lint / test with `gates.auto`), returns a short pass / fail summary and with `gates.commitOnGreen` commits the worker's own files (never amends, never pushes).
- Azure DevOps text rules (`ado.textRules` warn | convert | off, default warn): on an Azure DevOps origin `#<id>` is a work item and `!<id>` a pull request; PR text, PR / work item comment requests and `git commit -m` are checked for `#id`, `@mentions`, bare hashes, emoji, HTML, headings, single newlines, non-http links and the 4000-character description limit; the findings show on the request card before approval.
- Feedback drafts carry the plugin version they were written against; the export and `deliver` of a draft say "written against X, installed Y: this may be fixed already", `OLD:` past 3 releases and "possibly fixed in 1.0.N" from the CHANGELOG. The Health card has a grey line "N projects have stale rule areas".

## 1.0.34

### Fixed

- A thread can no longer make a forge write by shell. `az repos pr work-item add` (and every other az / gh write) ran from a thread's own shell, because the thread's command check passed `gh` and `az` on as "judged by the other guards" and those only judge private projects. Now a thread (orchestration on or off, private project or not) and every subagent may only READ with az / gh / curl / wget: az under repos / boards / devops / pipelines / artifacts needs a read verb (`list`, `show`, `query`, `get`, `download`, `diff`, `list-*`, `show-*`), `az rest` and `az devops invoke` only as GET without a body; gh needs a read verb (`view`, `list`, `diff`, `checks`, `status`, ...), `gh api` only as GET without fields; curl / wget to a forge host with another method or a body is a write. Every other form is refused with the desk action kinds and, where one exists, the closest one (`closest kind: ado-pr-workitem-link`). It holds after `FOO=1`, after global flags, with a path to the program, in `bash -c`, `$(...)`, `xargs` and in the strings of `python3 -c` / `node -e`. What you tell a thread in its own session is not the desk's approval. Words that only mention a command (a commit message, `echo`, `grep`) are data and not refused.
- A refused link of a PR to a work item that is not yours says what the link does: "linking this PR to WI 4210 changes a work item assigned to Ann Example, not you: not linking it (say 'link it anyway' in the chat to allow once)". A state change keeps "... not moving it".
- A subagent was refused "never creates or deletes a tag or a release" up to ten times a day for commands that only read tags. The check now reads `git tag ...` as git does: `-l`, `--list`, `-n`, `--contains`, `--points-at`, `--merged`, `--sort`, `--format`, `git describe`, `git show-ref --tags`, `git ls-remote --tags`, `git log --tags` and `gh release view|list` run; creating, deleting, `push --tags` and `gh release create|delete|edit|upload` stay refused.

### Changed

- Worker step budgets +25% (a cut-off worker costs a whole extra worker start; the runs that hit the caps needed about 2 more calls): `workers.stepsByJob.edit` 16 -> 20, `.lookup` 10 -> 12, `.check` 10 -> 12; `.run` stays 6. The reviewer keeps its 16.
- A thread's own `gh pr create` and `az repos pr update` by shell are refused now (they go through the desk actions); local `az devops configure` and `az devops login` too. The `pr` skill says `ado-pr-update` through `lean_report`.

## 1.0.33

### Added

Pane
- Cards only, everything folded: every block of the desk pane (header, Health, Sessions toolbar, every session including done and closed ones, `show more`, More, actions) is a card with the same border and fold, and nothing sits outside one. Everything starts folded, a session that needs you too; a folded card says it with `N new` and `N to decide`. `pane.foldAll` (default true; false brings the old auto-unfold of a card with a decision back).
- A folded session card is exactly two lines for every state (title and state chip; `N new`, `N to decide`, usage, context bar, age, Open). The unfolded card says one fact once: the stale-report and "waiting for you" lines no longer both appear.
- The session's own pane (Open on a card) is cards too, folded: STATUS, REPORT, TO DECIDE (Approve / Deny / Send now / Dismiss, the desk pane's own presses), MESSAGES (queued / delivered / consumed / failed), TASK, RULES (Remove, Revoke), FILES and HEALTH (this thread only).
- Sessions sort by thread number by default (t90 before t89; `pane.sort thread`, was `active`), and every sort has a direction: a `↓ desc` / `↑ asc` chip (a tap on the active sort chip flips it too); `pane.sortDir` (`auto` | `asc` | `desc`).
- Hide for a done or closed session card (small button; nothing is closed or deleted), an `N hidden` chip with Unhide and Hide all completed on the toolbar. A hidden session comes back when it is woken, has an unread message or something waits for you.
- Header card: folded it is ONE line, `lean-agent · 1.2M tokens · window 1% · desk 37k/60k`, with the `N fixes` chip and the Restart desk button at its right end; unfolded it adds the model chip, `window 1.2M tokens (1%) · 7d 65%`, the window bar, the desk context bar and the version line.

Desk
- `desk.contextLimit` defaults to 200000 (60000 in 1.0.31 and 1.0.32 was passed at once by a desk that routes many threads), never more than 90 % of the model's real context window; the doctor says `desk limit 200k (window 200k: effective 180k)`.
- Restart desk is always in the header card: one tap, no second confirm, handover first, then the new desk. It ignores the automatic guards and keeps one floor of 1 restart per 60 s (`restarting…`, then `next restart possible in N s`). `/lean-agent-restart-desk` obeys the same floor.
- The desk is never restarted by itself any more: `desk.autoRestart` is opt-in (default false, was true). Above the limit the desk goes on; the header says `desk 230k of 200k - Restart desk`, Health has one amber finding and one toast says it once. The handover stays prepared in the background. `desk.autoRestart: true` brings the old automatic path back; `desk.autoRestartPerDay` is used only then.
- Type `.` to continue: after a desk restart the new desk waits for a first message; a first message of exactly `.` is sent to it as "Continue from the handover: read it, resume the open work, and tell me in 3 lines what is open." Any other first message goes through unchanged, and a later `.` means nothing special. The restart answer and the first line of the handover say "type . to continue". `desk.dotContinue` (default true).

Token budget instead of dollars
- Nothing is capped, shown or alerted in USD any more: the plan limits are the 5 h and the 7 d window, so every number is in usage tokens (`input + 1.25 x cache write + 0.1 x cache read + 5 x output`; `budget.weights` moves the factors; the raw sums stay next to them in `lean_doctor stats`). Scopes: the current 5 h window and all time since `budget.since` (`lean_doctor budget-reset`).
- Pane, cards and `lean_thread list` say `window 48k tokens (reviews 12k, restarts 3k)`; the sort key `cost` is now `usage` (`pane.sort cost` still reads as `usage`). `stats.showUsd` (off) adds ONE estimated-cost line to `lean_doctor stats`.
- New optional caps, all off by default: `budget.windowTokens`, `budget.allTimeTokens`, `threads.softTokens` (one nudge at 80 %, one desk notice at 100 %; the thread goes on), `threads.hardTokens` (a real stop), `review.askAboveTokens` (2M), `review.maxTokens` (10M); `LEAN-REVIEW-PREP` carries `expectedTokens` (was `expectedUsd`).
- The old dollar keys (`budget.daily`, `budget.threadDaily`, `dailyCapUsd.*`, `workerCapUsd`, `workerCaps`, `threads.softUsd`, `threads.hardUsd`, `review.askAboveUsd`, `review.maxUsd`) enforce nothing; `lean_config validate` says "no longer used: replaced by ..." (not "unknown"); nothing is converted.
- A thread's own usage counts only the rows of its own sessions from its creation on, never another thread's (a new thread that got the id of a removed one started "over budget"); thread numbers are handed out once.

Follow-ups
- Review hold: while the 5 h window is throttled, a FULL review of a diff one haiku pass cannot read is held (`review.holdWhenThrottled`, default true; `confirm: true` is the user's go). A diff above one pass (about 88 KB) is split into areas by script, each area's size is said, and a local range far larger than the commits' files warns.
- After an action kind fails twice for a thread, a quoted command for your own shell (`az boards work-item create`, `az rest` for the PR thread, `gh issue create`) and the reason a thread cannot run it are added to `action-list`, the request card and a pane notice.
- `threads.remoteControl` (`auto` default; `on`: a NEW thread start passes `--remote-control <session name>`); no "registered" state is claimed, the CLI does not report one.
- Free text typed instead of an option in the desk's "edit its worktree itself?" question is sent to the thread as your words (never a grant) instead of being dropped.
- Doctor: several threads that run an older plugin than the installed one are ONE row with the restart step per id (open threads only).

Config keys added: `pane.sortDir`, `pane.foldAll`, `desk.dotContinue`, `threads.remoteControl`, `review.holdWhenThrottled`, `budget.windowTokens`, `budget.allTimeTokens`, `budget.since`, `budget.weights`, `threads.softTokens`, `threads.hardTokens`, `review.askAboveTokens`, `review.maxTokens`, `stats.showUsd`; no longer used (said so by `lean_config validate`): the eleven dollar keys above (125 keys in the registry). Changed defaults: `pane.sort`, `desk.autoRestart`, `desk.contextLimit`.

### Changed
- `desk.contextLimit` is a warning level (the restart at it only with `desk.autoRestart` true); `pane.sort` default `active` -> `thread`; `desk.autoRestart` default `true` -> `false`; the soft thread budget is `threads.softTokens`, the hard one `threads.hardTokens`.
- A restart or fresh start says the handover size in usage tokens, not dollars.

### Fixed
- Hotfix, a thread that ended its turn at once: the mod now says why. A one-line reason on every turn end (the engine's reason, the API error, the number of model requests, tool calls and refused calls, the seconds) in `lean_thread list`, the desk alert and `lean_doctor`. A failed login is named ("not logged in (run claude auth login)"); such a thread is not nudged, the desk gets ONE alert, a standing pane notice and a doctor FIX row, and the waiting threads are restarted once when a later turn has model usage.
- ONE shared nudge cap for the end-nudge, keep-going, "Continue" and next-step continues: at most 2 nudges with no tool call or report between, then the thread is marked "stuck: ended at once N times" and the desk gets one alert.
- "consumed" means the model read the message: it is marked when the model answered a request that carried it, not when it arrived.
- A request the server refused with a client error (HTTP 4xx other than 408 / 429) is shown as "failed (HTTP 400): <the service's message>", not as "approved", and is never sent again under the same id; a 5xx, a timeout or a rate limit stays retryable.
- `ado-workitem-create` carries the service's own message on failure (the curl line hid the response body); the request form is pinned by a spec.
- `lean_thread list` shows the open threads only and ends with "N closed (list closed)".
- `lean_config validate`: a key nothing reads says "not read by any 1.0.x version" and `unset` removes it on request; a group name used as a bare key says it is a group.
- `lean_thread deliver` copies a feedback draft into `feedback.folder` when `feedback.destination` includes folder, without a working thread (one file a call, never overwritten, 256 KB cap).
- A reader (and the reviewer) no longer gets "a reader writes no file (redirect to ON)" for a `>` inside a shell `# comment` or a heredoc body.
- The 16 saved feedback drafts of plugin 1.0.9 to 1.0.32 were triaged: 14 were already fixed, the rest is listed as proposals.

## 1.0.32

### Added

Pane
- The desk pane is a sessions-first overview: ONE list of every thread (working, waiting, needs you, blocked, done, closed), newest activity first. Done, idle and closed threads are one quiet row; a working, waiting, needs-you or blocked thread is a two-line card (state chip, `N new`, cost, context bar, age). A tap on the title unfolds the last report, the buttons and the messages; a card with a decision to take unfolds by itself.
- Sort chips (`last active`, `needs you first`, `cost`, `name`; config `pane.sort`) and a cap with one `show more` row (`pane.maxSessions`, default 30; a row with an unread message or something waiting for you is always listed).
- ONE Health card for every warning, finding and fix, folded on startup (`pane.healthOpen`): one line `Health: 2 findings` (amber, red only for a real failure) plus a header chip `N fix`; unfolded it lists what needs a fix, standing approvals (with Revoke) and info, one line each with its own button. The header is one compact block, no fact drawn twice.
- No global Inbox and no "Needs you" section: a message sits on the card of its thread (`N new`, Show messages, `ack`); a message from a sender without a thread is a finding in Health. Goals moved into More.

Always report back
- One fixed rule ("Every turn of yours ends with lean_report (done, blocked or question) ... Silence is a failure, the desk cannot see it.") is the first section of every thread session's system prompt, the top of the thread guide and the first line of the review brief and of each plugin agent file. It is never written into your CLAUDE.md or project files.
- A turn that ends without a final report, not waiting and with nothing left to continue, gets ONE nudge by script (`threads.endNudge`, default true; at most 2 an hour) and, still unreported after `threads.idleAlertMinutes`, ONE desk alert; `lean_thread list` says "ended without a report, N min". A text that hands over an unchecked claim ("I haven't re-checked", "the worker reports") makes the nudge say: verify it first.
- A thread whose brief asks for ONE action is nudged at the next tick with the whole rule (`threads.requireReport`, default true; the engine cannot refuse a Stop, so the nudge is the refusal).
- The pane shows "idle, no report N min" on the card (counted as needs-you) and a short script-made last line, marked "synthesised", for a turn that ended on a tool result; it is display only, never a report. `lean_doctor check` has a "report rule" row.

Old desk
- `desk.closeOld` (`stop` default, `remove`, `off`): after a desk restart the new desk's session start stops the old desk by script (`claude stop <id>`; `remove` then runs `claude rm <id>`), only the id the restart recorded, only after the handover was saved, never a row that is mid-turn. A failed stop is logged and keeps the reminder. A stopped desk is not mentioned any more; a desktop desk keeps today's reminder. `lean_doctor` has one info row.

Small threads
- Lite first request (`threads.liteSetup`, default true): a thread started as haiku / low with a one-step brief (under 600 characters, at most one numbered or bulleted item, no sequencing word such as then, next, finally, "and also", no review, PR, work item or forge word) gets a guide without the review, push, work item, forge and memory lines (three "ask the desk" lines stand in; the report rule stays first) and `lean_review`, `lean_script`, `lean_goal`, `lean_remember` behind ToolSearch. About 3k tokens less in the first request; a normal thread is unchanged. The same one-step detection decides which thread gets the immediate report nudge.
- `node scripts/first-request.mjs` measures what the first request carries (README "Fixed overhead"); its `--check` runs in the skills contract test.

### Changed
- The old-desk reminder and `claude rm`: `claude rm` runs only with `desk.closeOld: remove` (it used to run for any idle background old desk, with no stop first).
- The soft budget no longer stops a thread: at 80% of `threads.softUsd` one nudge, at 100% one notice to the desk and the thread goes on; no Agent call is refused. `threads.hardUsd` (none by default) is the only real stop.
- The task-size estimate counts only what the brief names: no binary or generated files (images, archives, packages, source maps, lock files, minified bundles), a file named twice counts once, a glob counts the files it matches. The "split this task" hint appears only when the brief names files and they add up to `tasks.splitHintTokens` (default 60000, 0 = no floor), and says what it counted.

### Fixed
- A thread that ended its turn with a plain summary and never called lean_report was missed by every earlier mechanism (keep-going answered with a bare "Continue" and went silent; the idle alert counted ANY earlier report as "reported"). The continue timer's sends never reopen a closed thread.
- The line "t5 owns PR 4321 ... its replies and moving its own work item to Reviewing go out without a question" was drawn as a red `error:`; it is information, now shown under Standing approvals in Health with a Revoke button.
- A step-budget refusal records the job type, tool-call count, budget and brief size, and the feedback export summarises per job how many runs used the budget; the budgets are unchanged.
- A long answer let through after one reminder is a counter in `lean_doctor stats`, not a refusal row.
- Config: `"off"`, `false`, a numeric string or a negative number is valid again for `budget.daily` / `budget.threadDaily`; the doctor config row names the invalid keys.

Config keys added: `pane.sort`, `pane.maxSessions`, `pane.healthOpen`, `desk.closeOld`, `threads.endNudge`, `threads.requireReport`, `threads.liteSetup`, `threads.hardUsd`, `tasks.splitHintTokens` (122 keys in the registry).

## 1.0.31

### Added

Reviews
- Reviews of a PR use the PR's own range: the merge commit against its first parent (what the forge shows), not the old branch point. A PR of 8 files is no longer reviewed as 1100 files. On GitHub the PR's own file list wins when git has more files, and the reply says so.
- `lean_review prepare` refuses a range that looks wrong (more than 20 times the files the PR's own commits touch, or more than `review.maxFiles`, default 150) until you confirm; the thread asks you and passes `confirm: true` only with your word.
- `base` accepts any commit sha of the PR's history, and the words `parent1` and `merge-base`; the error when it cannot says which refs were fetched.
- Reviews no longer report on files or lines that are not in the PR. A finding must name a changed line: findings with no file or line, about a file the PR does not touch, or about something missing without a changed line, are dropped and counted, and the reply names the ranges that would have been accepted. Context lines around a change are 0 by default (they were 3); `review.contextLines` brings them back.
- The reviewers get the changed hunks with line numbers in their brief and are told to report only on those lines. If the PR diff cannot be read, `lean_review merge` and `record` refuse instead of recording an unfiltered review.
- A PR too large for one review is split into areas from its changed files only, with "N changed files, M changed lines", and the thread shows you those numbers first. The summary says "reviewed N changed files (M lines); K findings dropped: outside the change", and names the lean-agent version the thread ran; a review thread older than 1.0.29 is told to restart first.
- A review never changes the PR's checkout: pull, merge, rebase, reset, commit, checkout and the like are refused in a review thread, its workers and its reviewers.
- The reviewer's answer is saved to the thread's scratch folder when it arrives, so a restart does not lose it; recording an area again says it replaces the earlier record.
- A review that posts comments now sets "Waiting for author": the SAME request carries one last item, on Azure DevOps the vote "Waiting for author", on GitHub a review with "request changes" and a one-line summary. You press Approve once; the comments go first, then the vote, and if every comment fails the vote is not sent. The vote is always asked: the own-PR default and standing approvals never cover it. A batch of PR comments for one PR may hold 60 comments plus this one vote; every other mix stays at 10. After the author pushed and every thread is fixed or closed, the review thread proposes ONE request: reset the vote or approve (asked).
- Review comments can name their severity (blocker, major, minor, nit, question); the text then starts with "blocking:", "major:", "minor:", "nit:" or "question:", added by the mod when it is missing.

Pull requests
- New request kind `gh-pr-review` (comment, request-changes or approve, with a body) posts a GitHub review through `gh api`, with the head commit read when it is sent. An approval of a PR you wrote is refused, and so is any approval of the PR a thread opened for you (also on Azure DevOps): the mod never approves your own work and never completes a PR.
- PR guidelines by script. For the repo of a thread, the mod reads the PR template, CONTRIBUTING, CODEOWNERS and the title style of the last merged PRs, and keeps a short record per project. `lean_run {pr-guide: true}` shows it; `{pr-guide: {title, body}}` checks a PR text. The PR skill builds title and description from the template's headings, and the desk's push refuses a PR text that does not follow them, naming the exact missing parts. The approval is kept.
- More PR checks, each with a switch: a PR over 400 changed lines or 15 files gets a "large PR: consider splitting" note (never a refusal); a diff that adds a private key, a token or a password in a URL is refused with file:line (false alarm: "lean-agent: allow-secret" on the line); a PR whose commit has no green `lean_run` on record opens as a DRAFT; a force-push to a branch whose open PR has comments is refused. Switches: `pr.checks: false` or `{guide, size, draft, secrets, force: false}`; `review.prChecks: false` or `{severity, size: false}` for the review side.

Review lessons
- Lessons learned from earlier reviews now reach every reviewer: `lean_review prepare` picks the lessons that fit the changed files (per area for a PR reviewed by area) and puts a `LESSONS (n of N, ids ...)` block into the brief, or says `lessons: none offered (reason)`; the thread pastes nothing. The review record, the merge answer and the report evidence say which lessons were offered, and warn `lessons: not offered` when no prepare brief of that head carried them. A small general slice per topic is offered too (`review.lessonsFallback`, default 2).
- A learned line's `paths` are checked as path globs against the project's files (identifiers and phrases are rejected, paths are derived from the finding's file); new actions `lessons-check` (read-only audit) and `lessons-repair` (writes the suggested globs, with a `.bak` copy).
- A later `lean_review prepare` of the same PR replaces the earlier one, so the areas of a first prepare on a wrong range no longer block `lean_report` done; the refusal names the prepare it checked, and is also refused when the last prepare holds more files than the forge lists. New action `reset-prepare` drops a stale prepare and keeps the records.
- Before any reviewer starts, `prepare` compares its file count with the forge's ("prepared 380 files, the forge lists 12: wrong range") and prints what the review will cost ("3 areas x 1 pass ~ $4.50"): above $5 the thread asks you first, above $25 it refuses unless you say yes anyway (`review.askAboveUsd`, `review.maxUsd`, `review.preflight`).

Work items and PRs
- A work item or PR belongs to the task, not to one thread: threads carry it (`WI 4210 · PR 4271` in the list), taken from the brief and your prompt (URLs, "WI 4210", "PR 4271"; never a bare #123), corrected with `lean_thread set tN workitem|pr`, repeated in every handover and inherited by a follow-on thread (`continues`).
- One thread per work item: a new thread for a work item that already has one is refused and points to it; a follow-up you ask for on a finished or closed thread restarts it with its handover. A send by the mod itself (a chaser, a timer) never reopens a closed thread. A request to create a duplicate work item is refused; otherwise the card shows the closest of your active assigned work items (`workitems.lookup`).
- After a PR is opened, the mod itself asks for ONE Approve to link it to the work item and set it to Reviewing (`workitems.afterPr`, `workitems.reviewState`); the thread asks for nothing, so there is no second request. It does this only for your own task (work item assigned to you, PR created by you, read from Azure DevOps); otherwise it does nothing and says why. Your words ("move WI 4210 anyway") or `workitems.onlyOwn: false` lift it.

Budget and the 5-hour window
- The 5-hour plan window slows work down, not only the daily dollars. Above 70 % (`window.throttleAbove`) every new agent runs on haiku, a new thread with `priority: low` is refused and running low-priority threads are parked until the window drops or resets; above 92 % (`window.blockAbove`) no new thread or reviewer starts except priority urgent; at your own `window.capFiveHourPct` all new work is held and the desk says when the window resets. `lean_thread new` takes `priority: low | normal | urgent`.
- Per-thread context limit (`lean_thread limit t3 90000`, 40k to 200k, `off` removes it) and per-thread budget in USD (`lean_thread budget t3 6`; 80 % one nudge, 100 % report and stop; `threads.softUsd`, default 8). The list shows "ctx 85k/120k (soft 80k)" and "$6.40/$8".
- Automatic desk restarts are capped at `desk.autoRestartPerDay` (default 12, still at most one every 30 minutes; the old fixed cap of 4 would be reached in a day at the lower desk limit).

Approvals
- Requests expire after 24 hours (was 2 h): `actions.pendingHours` (default 24).
- The desk can withdraw a request that still waits with `lean_thread withdraw-action <id>` and your reason, and typing "withdraw <request id> ..." in the desk does it too. The thread is told and an Approve can no longer send it.
- A request never leaves unsent without a word. It leaves the pending list only by executed, denied, expired or withdrawn; each exit is written to the request with its reason and time, and the thread and the desk get one line. A closed thread's open requests are withdrawn the same way.
- A 24-hour approval says where it came from (the pane button, the dialog's option, or your typed words). At startup and in the action list the mod checks each one against your signed answer; one that rests on no press of yours is revoked, marked "recorded without your choice", and shows a FIX row in the pane.
- "Answer not recorded" now says why (no such request, already resolved, not pending, id or check code mismatch, which part of the text differs, options differ, not exactly one of the options). The request stays pending.

Delivery and waiting
- Every message to a thread has a state. `lean_thread send` answers with the message id and where it stands ("m3: queued, not read yet", "delivered", later "consumed"); `lean_thread messages tN` lists the last messages with state and age, without a model. A message nobody reads no longer sits for ever: after `threads.answerWaitSeconds` the mod wakes or restarts the thread by script with the text as its last instruction, and the desk gets one line.
- The same text is never sent twice: an identical, still-unread text within 10 minutes answers "already queued as m3 (age)" and queues nothing.
- An answer clears "waiting for your answer": `lean_thread list` and the pane row say "answer queued, not read yet (4 min)" until the thread reads it, and the question drops out of "Needs you".
- Idle with no report is no longer silent: a thread idle for `threads.idleAlertMinutes` (default 10, 0 = off) without a report raises one desk notice and a flag in `lean_thread list`. A thread that really waits (push result, an action, your answer, CI) raises none.
- A restart keeps the corrections in flight and distrusts the old findings: the new session's first prompt starts with the user corrections not yet answered and says the old session's findings are UNVERIFIED until it reports.
- Agents no longer stop in the middle of a task list. A thread that ends its turn while an item of its task list is open, or announces a next step ("I'm continuing with TODO 2", "moving on to", "in the next step"), is told to continue it after 20 seconds, never while it works or after you wrote to it; after 6 tries without progress the desk tells you once.
- Keep going is on by default for work threads (not review threads): `threads.keepGoing`; `lean_thread keep-going tN off` still turns it off for one thread.
- A thread that is really waiting (for the push result, an approved action, your answer, CI) is no longer pushed on or flagged as stuck, and `lean_thread list` says what it waits for. The desk shows what the mod did: "continued N x", and one line per continue in the thread folder.

Memory
- "Remember this" is one store, and it no longer bloats the context. One private file of lean-agent (never CLAUDE.md); every item has a scope (desk, always, project, thread, task), a kind and at most 200 characters; secrets, tokens, emails and home paths are never stored; near-duplicates are merged; each scope holds at most 12 items.
- Every session starts knowing your standing orders: a short list, most specific first, cut to 400 tokens; facts and decisions are found by words or come as a one-line "memory: ..." reminder when your prompt matches (at most 3, 300 tokens).
- Typed "remember", "from now on", "always", "never" is remembered at once; softer corrections are kept as a candidate for you to confirm or drop. A rule that would loosen a safety rule is stored only from your own typed `/lean-agent:remember <text>`.
- New `/lean-agent:remember <text>`, `lean_memory` on the desk (add, list, get, find, retire, edit, confirm, prune) and an extended `lean_remember` for threads (scope, kind, trigger, output).
- A rule can have a trigger and an output path ("after every commit, update ~/Downloads/plan.md"): the mod reminds the thread with one line at that moment. Habit rules said once on the desk reach every thread.
- Standing rules for ONE thread (`lean_thread rule tN <text>`, or `rules: [..]` at `new`): they survive restarts, show as "N rules" in `list` and in the pane, and never reach another thread unless you say so.
- `lean_doctor memory` shows per scope the items and tokens and what the last sessions got; `lean_doctor check` has a `memory:` row.

Settings (lean_config)
- Settings can be changed from the chat: `/lean-agent:config` lists every setting by group, `<key>` shows one, `<key> <value>` sets it, `reset <key>` restores the default, `validate` checks the file. Every change is checked, written safely, keeps unknown keys and your file's style, never stores a secret, and says when it applies.
- Settings that loosen a safety rule change only when you typed the name yourself or press Approve on the question for exactly that change; a thread or worker can never change settings. A typo gets "did you mean ...?", and `lean_doctor check` has a settings row.
- The README has a "Settings (lean_config)" table of all 113 settings, generated from the one list the code uses; a spec fails when the code reads a setting that is not in it.

Pane
- The inbox is on each thread's card, folded by default: a chip with the unread count ("3 new", amber when the thread also needs you) and "Show messages" / "Hide messages". The bottom "Inbox" lists only senders without a card; "N unread" and "ack all" are on the Threads header.

Feedback export
- You choose where the export goes: `feedback.destination` is `"local"` (default), `"folder"`, `"github"` or `"folder+github"`, and `feedback.folder` a path like `"~/Downloads"`. To a folder the mod copies the anonymised file by script, never over an existing file.
- To GitHub, never automatic: one Approve card "public issue on the lean-agent repo" with the exact title and body; only your Approve runs `gh issue create`. Never covered by standing approvals. Not tested against a real GitHub.

### Changed
- Long threads checkpoint earlier: a thread is told once, at 80k tokens (was 100k), to checkpoint at its next natural boundary (`threads.softCheckpointTokens`); the hard limit stays 120k.
- The desk restarts at 60k tokens (was 100k, `desk.contextLimit`, the older `deskTokens` still counts when it is unset). Its handover holds only the open items, a one-line-per-thread table and an index of what to pull (about 55 % smaller in the spec fixture); `handover.mode: full` brings the old handover back.
- A thread's restart no longer carries "everything it remembered": your rules come first, the older notes were imported once as facts and are found with `lean_run {pull: "memory"}`.
- Messages that told you to "raise X in config.json" now name `lean_config set <key> <value>`.
- A plain Approve is only ever a plain Approve: an answer counts as an option only when it is exactly that option's label, and only the exact "Approve, and allow this kind ... for 24 h" label makes a 24-hour approval.
- The pane's 24 h button sends the request it is on and says so; if the request was already approved, it is sent once and the pane says no 24 h approval was made.

## 1.0.30

### Changed
- The pane is easier to read. A thread's request to send several comments is now a numbered list, grouped by file, one line each (where it goes and the first 120 characters). The Approve / Deny / Open / Dismiss buttons are at the top of the card, and the full text is one tap away.
- A request that is too long to approve in the pane now says so on the card: "Approve in the desk question".
- One row per fact. The desk context, "restart the desk", the doctor finding and the "old desk not archived" line are no longer shown three or four times each. The desk row says "restarting" when the desk restarts itself, and "restart the desk" (with its button) only when it cannot.
- The doctor shows "Doctor: N findings (F fix)" on one line; the info lines are behind show / hide, each cut to one line.
- Colors mean something: amber only for labels and chips, red only when something is broken. "rules: 1 over the size cap, still loaded", the old desk and a held-back automatic restart are amber warnings, not red errors. Card text is in the normal text color.
- Status chips on every thread and card: working, waiting, needs you, done, restarting, blocked. The plan window (5 h) is a small bar with the number, not an amber line.
- A done thread is one row: title, chip, cost, context bar, Open and Resume. Every other action (Restart from handover, Start new session, Close) is behind "more". One main button per state: working and waiting have Open, done has Open and Resume, blocked has Restart.
- A thread that checkpointed itself shows a quiet "restarting" chip, not a blocked card. "review not green" is red only on a done thread (where it blocks the push).
- New, optional and off by default: a calm light and dark theme for the app. Turn it on with `pane.theme: on` in `~/.lean-agent/config.json`. It is sent once at the start of a session, your own look is never touched unless you turn it on, and turning it off again removes it. `lean_doctor` says whether it is on and whether anything draws it (and why not).

## 1.0.29

### Added
- **The desk restarts itself.** You no longer press Restart desk. When the desk is idle at the end of a turn and its context is at 95 % of the limit, lean-agent was updated and the desk still runs the older version, the model pin could not be applied twice, or the desk lost its tools, the mod writes the handover and opens the new desk by itself. A toast says what and why ("desk restarted automatically: context 104k"). `desk.autoRestart` is now on by default; `desk.autoRestart: false` brings back the button only.
- **It does not steal the focus.** On macOS the new desk is opened with `open -g`, so the app stays where it was; the other systems use their usual opener.
- **It waits when it should.** No restart while a turn runs, while the desk is not shown in the Claude app, or while a thread's question to you is open (far over the limit it goes on anyway: the handover carries the question). The handover carries open questions, pending requests, approvals, grants and threads. A loop guard: at most one automatic restart per 30 minutes and four per day; then ONE notice and the amber line, and the Restart desk button is yours again.
- **The new desk says why it exists.** Its first notice: "this desk was started automatically at 09:41 UTC because context 104k; the handover was read", and what the handover lists (questions, requests, approvals, grants, threads). A desk started by the button starts the same way, without that one line.
- **The old desk retires itself.** Once `desk.json` names another session as the desk, the old session's timers (relays, chaser, restarts, stall, continue, delivery, budget alerts, toasts) stop, and it answers any prompt with one line: "this desk was replaced by a newer one (started 09:41 UTC): use the newer session".
- **One quiet reminder for the old row.** The app has no way to archive a desk row for the mod (no close call, no archive link in the app's deep links, `claude rm` is for background sessions only), so each restart leaves one old row for you to archive. The reminder is the new desk's first notice once, then one line in the pane and a doctor row, never again in every turn.
- **After an update the desk restarts itself when it is idle**, so "restart the desk" is no longer a step you do. Threads and the background service are unchanged: quit and reopen the app for a service that still runs the old plugin.
- **A request written in a report's prose reaches you.** A thread that wrote "one batch of comments for approval; nothing is posted until you approve" into an ordinary `working` report asked the desk nothing, so nothing was on "Needs you" and nobody answered. Now a script reads every report (not `done`, not `blocked`, none with `action`) for words that ask the user ("for approval", "ok to post", "should I", "please confirm", "waiting for your", "nothing is posted until", "tell me whether" ... one table: `requestwords.ts`; "approved earlier" and "no approval needed" are not requests). On a hit the report is delivered as before, the desk gets a question "tN seems to wait for your answer: <the sentence>" (the same kind as a `lean_ask`, on "Needs you" with Dismiss), the thread is recorded as waiting (pane word, the reminder after 15 minutes, the restart prompt), and the thread is told once: use `lean_ask` (a question) or `lean_report` with `action` (a write that needs approval).
- **A restart while a thread waits is never silent.** A thread restarted at the context limit (or after a stall or an escalation) while it waited for your answer used to be told "do nothing: end your turn without a report" and ended its turn silently: it looked finished or hung. Now the mod puts the open question or request back to the desk by script (same id, with the time since), the new session is told "the desk has it open; if a message answers it, act on it, otherwise write ONE report with state `waiting` and end your turn", and a session that ends its turn without that report gets it written by the mod. A new report state `waiting` (pane: amber, "waiting on the desk since <time>", never idle or done). When the store has no open item for what the thread waited on (a prose request from before this version) the prompt says to send the request now with `lean_ask` or `lean_report` with `action`.
- **A PR too large for one review is reviewed by area.** `lean_review prepare` on a diff of more than 300 changed files (generated files left out) or 20000 changed lines no longer returns the review brief: it returns counts only (files, lines, by top-level folder, the 10 riskiest files) and a script-built split into at most 6 areas, balanced by changed lines. The thread reviews one area per pass (`scope: "area-N"` on `prepare` and `record`); each area's record is never green, the records of one sha add up (verdict and open findings per area), and a review thread's `done` report is refused while an area has no record and lists every area's verdict.
- **A thread's other lean-agent tool results are capped too.** The 8000-character cap for a thread's own results (`threadToolResultChars`) now also covers `lean_review`, `lean_run`, `lean_thread` and the other lean-agent tools (not `lean_report` / `lean_ask`, not a worker's calls): the full text is saved in the output folder and the reply names the file.
- **A review covers only changed code.** A review sometimes reported on files the PR does not touch. `lean_review prepare` (light and full, also per area) now hands the reviewer the changed files with their changed line ranges, from the diff against the base (also for an external ref), and the reviewer, the review brief and the review skill say: review only what the change adds or changes, existing code is context, a problem an unchanged file shows because of the change is reported on the changed line that causes it. By script, `lean_review merge` and `record` drop every finding whose file is not in the change or whose line is outside every changed hunk (3 lines of context each side) and say so in the reply: "N findings dropped: outside the change (files: a.ts, b.ts)". A finding with no file is kept only in a cross-file category (tests, docs, scope, completeness) and is marked as such. A deleted file has no new-side lines, so a finding about its removal stays. The reviewer's brief says to read the changed files first and other files only to understand a caller or a definition used in the change.
- A thread near its context cap can now restart itself: it writes its notes, calls `lean_run {checkpoint: {next: "<the next step>"}}` and ends its turn; the mod restarts it about 10 seconds later with that step as the last instruction of the fresh session. No desk message, no user step, no waiting for the 120k limit. If it wrote no notes since the warning, the mod writes the step into `scratch/next.md` itself. One automatic restart per thread per 10 minutes; a fresh session that asks again sooner is told to keep working.
- A review thread can now put a comment on the exact line of a PR. `ado-pr-comment` takes optional `file`, `line`, `endLine` and `side` (right = the line in the PR's new version, left = a removed line) and opens a new comment thread on that line in Azure DevOps. A new kind `gh-pr-review-comment` does the same on GitHub, on the PR's current head commit.
- The line is checked by script before anything is sent: the mod reads the PR's own diff when the request is made and again right before it is sent, and refuses a comment whose file is not in the PR or whose line the PR does not add or change ("t7 asked for src/a.ts:120: the PR does not change that line (changed ranges: 40-52, 98-110)"). If the diff cannot be read, the comment is refused as "could not verify the anchor: not sent". You are only asked after the check passed, and the card says "anchors checked against the PR diff".
- A whole review is one request: a batch of only PR comments for one PR may hold up to 60 comments (any other batch stays at 10). The card and the question list them numbered and grouped by file, each with its line and text (long texts are cut at 300 characters in the question, the card has the full text); one Approve covers exactly that list. A failing comment (for example a line a later push removed) is reported and the others are still sent; `continueOnError: false` brings the old stop-at-the-first-failure back.
- A comment that is only a disclaimer ("partial coverage", "no tests run", "I could not verify", "not reviewed") or only "LGTM" is refused with the reason, so a thread cannot post it; the thread guide and the thread skill gain one line on review comments (inline on changed lines, one issue per comment, several as one batch).
- An Azure DevOps inline comment (`ado-pr-comment` with `file` and `line`) now also takes `lineEnd` (same as `endLine`), `offset` / `offsetEnd`, `status` at creation (active, fixed, wontFix, closed, byDesign, pending), `commentType` (text or codeChange), `parentCommentId` and `iteration` with an optional `changeTrackingId`. The comment follows one iteration of the PR: the one named, else the latest, read right before it is sent; the line check reads that same iteration.
- A review thread can read what a PR changes without any checkout: `lean_run {pr-changes: {forge, org, project, repo, pr, iteration?}}` returns a compact table of the changed files with their added and removed line ranges (cut at 6000 characters, the whole table written to the thread's scratch folder). It works when `refs/pull/N/merge` does not exist.
- **Six more things a thread can ask for on an Azure DevOps PR.** The same way as its replies and comments (typed, you see the exact text and URL, your Approve is bound to that request, the token goes on stdin and is never printed): `ado-pr-vote` (approve, approve-with-suggestions, reject, reset, wait-for-author, always as the identity your login belongs to), `ado-pr-update` (title, description, draft, status active or abandoned), `ado-pr-reviewer` (add or remove a reviewer, required or not), `ado-pr-policy-queue` (queue a policy evaluation again), `ado-pr-workitem-unlink` (take a PR's link off a work item; the add was `ado-pr-workitem-link`) and `ado-pr-label` (add or remove a label). Several can go in one `batch` for a PR.
- **What stays yours.** Approving, approving with suggestions, rejecting and waiting for the author, and every reviewer change, are always asked: the own-PR default, standing approvals and `allow-writes` never cover them. Without a question, on a PR the thread owns, only a vote `reset`, labels and the removal of a PR link from a work item the thread owns. A thread can never complete a PR, set auto-complete, choose squash / merge options, bypass policy or delete the source branch: those requests are refused with "the user does this by hand".
- **Thread guide.** One short line lists the six kinds (the thread tool budget is unchanged in spirit: one table, short descriptions, still under its limit).

### Changed
- **The merged result of the two reviewer passes is compact.** `lean_review merge` returns the counts by severity, the top 10 findings (severity, `file:line`, one line each) and the path of the full merged JSON in the thread's scratch folder; `record` takes that path as `review`, unchanged. A `record` with more than 10 open findings lists the counts and the top 10; all of them are in the record file.
- **The size warning also counts the result that is being returned.** The engine's context figure does not hold the tool result in flight, so one result that jumped a thread over the warn level (two reviewer passes read at once, a big diff) was said only at the next call, or never when it was the last call of a turn. The line now comes in that same reply.
- The thread guide and the thread skill say: a request that needs the user's answer or approval goes out as `lean_ask` or `lean_report` with `action`, never as plain prose in a working report.
- The context warning (100k and 90%) now tells the thread to write its notes and call the checkpoint, and never to end its turn asking the desk or you for a restart. The thread guide and the limit's stop text say the same.
- A turn that announces a restart ("Next: my context is near its cap, a fresh session continues from ...") is now one: the mod performs the checkpoint restart from that step instead of telling the full session to "do the next step now". A report that asks the desk for a restart ("please restart t7") is executed the same way. The desk gets one line: "t7 restarted itself at 104k (checkpoint)".
- The desk guide: context restarts are the mod's (the checkpoint call, the limit, a stall); the desk restarts a thread by hand only when you ask.
- When the desk could not record your go for a thread's PR writes, the refusal now says how to proceed, in order: write the PR or the go in the chat box as plain words ("post the comments on PR 123") or type the command in the chat box (never a shell box), or answer a dialog question (Allow is recorded as your written yes). It never suggests a code fence.
- The refusal now says what was recorded ("recorded prompts: 3, none names PR 123"), so the desk can tell you what happened. A second identical refusal says "ask with AskUserQuestion now" instead of repeating itself.
- The desk guide and the allow command now say: never put a slash command in a code block (the app turns it into a Run button that runs it in the shell); give it as plain text or ask with AskUserQuestion. The allow command no longer implies the desk's own call is your accept: the mod records only what you typed in the chat box.

## 1.0.28

### Added
- **A thread's replies on its own PR need no question.** A thread owns a PR ONLY by an explicit signal: you start it FOR the PR (`lean_thread new` with the new param `pr`, a number or URL; a review thread's `review.pr` counts too), it opened the PR with a push (`pr` option; a PR that was already open does not count), or your words named it for `allow-writes`. A PR number merely mentioned in a brief owns nothing, and the `new` reply says so. For an owned PR, without any prompt, the desk sends the thread's plain reply (`ado-pr-reply`), a new top-level comment (`ado-pr-comment`, `gh-pr-comment`), the link of the PR to a work item (`ado-pr-workitem-link`) and the move of the thread's own work item to `Reviewing`, `Active`, `In Progress` or `Resolved` (config `actions.ownWorkItemStates`). A work item is the thread's own only when it created it, or the brief says `AB#N` / "work item N" AND the branch name has N as a whole token, or your `allow-writes` named it; digits in a branch name alone never count. Still asked: any status change of a thread (resolve / fixed / closed), a vote, a merge, a push, a delete, a work item create, any write to a PR or work item the thread does not own, a reply to another PR. Guard rails: at most 20 writes per owned PR per day (`actions.ownPrMaxPerDay`); a text with an absolute path, an email address, a token-like string or over 2000 characters is asked instead; every send is a line in the pane with the exact text and a Revoke button (also `stop writes`); the desk tells you once and says how to revoke. `actions.ownPrDefault: false` brings the old behaviour back. History records `own-pr-default`.
- **New action kinds `ado-workitem-create` and `ado-pr-workitem-link`.** A thread creates a Bug / Task / User Story / Issue (title, description, area, iteration, assignee, parent, PRs to link) and links a PR to a work item through the desk, the same way as its other writes (token on stdin, never printed); the new id comes back to the thread. A create is always asked unless your words ask for it (`allow-writes` with target `{workitem: "new"}`) or a grant covers it. The thread guide now says that resolving a PR thread is `ado-pr-thread-status` (there since 1.0.22).
- **The dialog's fourth choice covers more.** "Approve, and allow this kind on this PR for 24 h" now appears for replies (with or without a status of fixed / closed / active), GitHub comments, PR links, work item states and GitHub thread resolves, and for batches of those: 24 h, that PR or work item, at most 40 writes, Revoke in the pane.
- **Typed answers in the dialog count.** A clear approval typed under "Other" ("yes", "go ahead", "always approve") is the Approve press for exactly that request; "always" / "allow" is the fourth choice. A negation (not, don't, no, never, deny, reject, cancel, wait, stop) or a wish to change it ("yes but ...") counts for nothing, and any other text reaches the desk as one line ("free text is not an approval for this request; ask again with the choices, or the user can type /lean-agent:allow <tN> <PR number>"): nothing is dropped silently any more.
- **`/lean-agent:allow` takes what you paste.** A PR URL from Azure DevOps (the project and repository may be GUIDs; the number at the end is the PR), a work item URL and a GitHub PR URL name their target; the org / project must be the thread's own. "please lets get this done <URL>" counts (also please, go ahead, handle, finish with a URL). The command works with or without the slash (`lean-agent:allow <tN> <PR>`, `allow <tN> <PR>`).
- **Your answer in the desk's dialog can be the written yes for `allow-writes`.** New desk action `lean_thread allow-ask` (tN, target `{pr}` / `{workitem}`, kinds?) stores a signed pending offer and returns a canonical question ("Allow <tN> to post replies and comments and link work items on PR <n> and move its own work item to Reviewing for 24 h? [Allow / Not now]"). The mod reads your answer from the dialog result like an action approval (the question text and the options must be the canonical ones; a clear typed approval counts, a negation or other text does not); an Allow creates the same grant as your words (24 h, at most 40 writes, Revoke, history "by the user in a dialog") and the PR becomes the thread's own. A model cannot create the grant without that answer.
- **A turn that ends with "next: ..." no longer sits idle.** For "next: ...", "I will now ...", "going to ...": after 20 seconds without activity the desk continues the thread by script ("Do the next step now: ..."), at most 3 times in a row without a tool call; then one notice and the stall state. `threads.autoContinue` (default true) and `threads.continueSeconds` (default 20).
- **Standing order `lean_thread keep-going tN on|off`** (also `keepGoing: true` on `new` / `start`): while on, every turn end that is not done, blocked or a question is continued by script ("Continue with the next step of your task."), at most 30 an hour; such a thread is flagged stalled after 5 minutes. Shown as "keep-going" in the pane and the list. Say "keep going / no asks" to the desk.
- **Held replies.** A reply or comment with text, sent under a standing grant, a written instruction or the own-PR default, waits `actions.holdSeconds` (default 30, 0 = send at once) with its exact text shown to the desk and in the pane with Send now / Cancel and a countdown; `lean_thread action-cancel <id>` cancels. Status-only writes are not held.
- README sections "Replying to and resolving PR threads without a block" and "Threads that stop, keep going, and hold before they send".

### Changed
- **A refused `allow-writes` / `allow-self-edit` says what the mod can see and carries the question.** "no message typed by you since 14:05 UTC names PR <n>. Give the command as PLAIN TEXT, never in a code block with a Run button (a Run button runs it in a shell, where lean-agent does not see it), or answer this question: ...", with the canonical question (also as data), so the desk is never left with only a refusal. It also lists the forms that count and, when your last message was a near miss, quotes it.
- **The allow commands no longer say "the user typed this command: it is their written accept".** A skill the desk invokes is not your accept: only a prompt the mod recorded as typed by you, or your dialog answer, is. The desk guide and the command texts say never to put a slash command in a bash code fence (the app's Run button runs it in a shell); the skills-contract check keeps the wording.
- **A pending request no longer blocks the thread.** A `lean_report` with an `action` stays `working` (no red state, no "stopped until the answer"): the thread row wears "waiting for your Approve: ...", the Needs-you card carries the request, the result arrives as a message and the thread carries on with the steps that do not need it. A `done` report cannot carry an action.
- **A stall shows sooner and restarts before the cap.** `threads.stallMinutes` now defaults to 10 (was 20). A stalled thread whose context is at 80% of the limit or more is restarted at once by script with the handover; below 80% the flag and the notice stay as before.
- **A grant never sends unseen or against a newer instruction.** A standing grant, a written instruction or an own-PR default holds the request and asks you when a prompt of yours is newer than the last thing the desk delivered to the thread (within 30 minutes).
- **Parking a thread clears everything that could start it later** (the restart marker, the pending "next:" continue, the delivery watch, the usage-limit resume record); every automatic path (restart at the context limit, stall restart, escalation, usage-limit resume, chaser, direct delivery, continue by script, approval results, held sends) checks that the thread is open at the moment it acts. A message to a parked thread is queued.

## 1.0.27

### Added
- **The warning line shows what fills the context.** At the warn level, and again at 90% of the limit, the one line a thread gets also says what its context consists of, by script from its own transcript: tool results by tool (top three), its own tool inputs (Agent briefs), worker answers, the first prompt, the two biggest single results (kinds and sizes, never their text), and ONE fix for the largest source. The same text is in `lean_doctor context tN`, and a thread can ask for it with `lean_run {context: true}`.
- **`lean_run` replies without noise.** For jest, vitest, mocha, node:test, pytest, go test, cargo test, tsc, eslint (and the yarn / npm / pnpm wrappers) the reply is the exit code, the runner's totals, each failed test with its first error lines (12 lines at most, 5 failures at most, then "(N more)"), and tsc / eslint errors grouped by file (first 8); a clean run is ONE line. PASS lines, progress dots, timing and coverage tables and stack frames are dropped. An unknown runner keeps the last 15 lines (was 40). The full output stays in the file named in the reply.
- **Pull mode for the restart prompt (`handover.mode`).** `"core"` (the default): the first prompt of a fresh session is at most ~1500 tokens and holds only what changes behaviour (the task line, the brief's first 600 characters, at most 5 corrections since the brief, the open question or blocked request verbatim, branch / HEAD / dirty / one diffstat line, the next step) plus a pull list of one-line commands with sizes. The rest is pulled when the next step needs it with `lean_run {pull: "reports" | "notes" | "brief" | "snapshot" | "preflight", section?}`: a pull returns one section, never the whole store. `"full"` keeps the bounded prompt (see Changed). `lean_doctor handover tN` shows both sizes.
- **A soft hint for long worker briefs.** A worker brief over 1500 characters while the thread has scratch / notes files gets one line in the Agent result: point at the file instead of restating it. The thread guide and the thread skill say: run the full test suite once per step, targeted runs in between; read diffs with `--stat` and one path; never read a notes file in full, headings first.
- **A worker commits its own change, so a step takes fewer of the thread's turns.** An edit brief may say `commit: <message>`: the worker runs the brief's one test command, and only when it passes it `git add`s the files it changed and `git commit`s in its worktree, then answers `files`, `diffstat`, `sha`, `result`, `note`. A failing test means no commit and no `sha`. One brief may carry up to three small related edits (still one job type and one test command). The thread checks the step by the sha and the diffstat and does not re-read the diff unless the step failed. The guard allows a worker's `git add` / `commit` / `status` / `diff` and refuses `reset --hard`, `rebase`, `commit --amend`, a checkout or switch of another branch (`git checkout -- <path>` stays), `push` and tags. `workers.commit: false` turns it off.
- **The reviewer is cheaper.** It has `maxTurns: 12` and the tool-call budget of a `check` job (10 by default, `workers.stepsByJob.check`; the last calls carry "N tool calls left"). `lean_review prepare` hands it the changed files with their added/removed lines (counted by script) and the rule "read each changed file once, diff hunks only"; a re-review gets the counts of the diff since the last pass. Its answer is the JSON verdict only, no prose, at most 12 findings each with `path:line`.
- **Every `lean_review` reply shows what the passes of this sha cost** ("review cost for 3f9c2ab41d02: $0.84 over 2 passes, 41 requests"), on prepare and on record.
- **`lean_doctor stats`: "by worker tier and job".** Per agent type and job type (lookup, edit, run, check): runs, requests, cost, cost per run, the share of runs that needed a second try and the share that hit the step budget; "thread main session" per thread: requests, average context, cost; and the estimate "N edit runs on sonnet cost $X; the same on haiku would be about $Y (haiku share of successful edit runs: Z%)", priced from the same tokens at haiku's list prices. The mod records one line per worker Agent call in `runs.jsonl` for this.
- **The thread pane shows where today's money went**: "main $a · workers $b · reviews $c". The thread's card is amber at the per-thread alert, as before.
- **Haiku first, measured.** The `why-sonnet` refusal now adds "haiku succeeded N of M times on <job type> here: try haiku with a narrower brief first" when this project has at least 5 successful haiku runs of that job type and at least 80% success. It is the same refusal as before, not a new one.
- README sections "What fills a thread's context, and how little a restart needs" and "Fewer turns, cheaper roles, visible cost (1.0.27)" (with a "Savings" list).
- **A message for a thread is delivered by script, never by a question to the user** (`deliver-to-thread.ts`). When the thread's session is alive (a `claude agents --json` row with a pid, any state but done), `send`, `wake`, an answer to a question, the `approve-action` / `approve-push` results and the chaser go straight to it with `$.session.send` from the desk's mod; the inbox row counts as delivered only when the send resolved. No live session: the old inbox + `claude --bg --resume` wake. A session on an open permission prompt (`waitingFor`) cannot take a message: the reply says "tN waits on a permission prompt in its own session: <what>" and the inbox keeps it. A send refused for the target says why in the reply and in the thread's history.jsonl, and stays watched.
- **Verify, then escalate by script.** After a direct send, a refused send or a wake, the desk's timer watches the thread's `activity.json`: no prompt, tool call (a worker's counts) or received message newer than the send within `threads.answerWaitSeconds` (default 45) while the thread is idle or waiting for its answer: the session is stopped (same forced stop as the manual restart) and a fresh one starts with the message in its first prompt (new action `answer-restart`, the handover keeps the notes), and ONE notice follows ("tN did not react to your answer within 45 s: restarted it with the answer; its notes are kept"). Never for an open permission prompt, a working session that asked nothing (a long tool call reads it at its next step), or an FYI / status check (no record is kept). A message still pending keeps its original time (the sweep re-sends every few seconds). `threads.escalate: false` (default true) keeps the old behaviour: one notice that asks. The desk guide lost the "ask the user whether to restart" rule for this case.
- **New state `waiting` ("waiting for your answer"; pane word `waiting for answer`).** A thread that asked a question (lean_ask, or a blocked report with no approval or action) records `<thread>/waiting.json` {since, text}; while its last activity is that question it shows `waiting` in `lean_thread list`, the pane and the thread detail, not `running`, and is never "stalled". The answer (or any instruction) clears it. Open longer than `threads.waitReminderMinutes` (default 15): the question comes back ONCE as a notice line of the pane, a toast and a desk line.
- README section "Messages to a thread: direct delivery, verified, restarted by script".

### Changed
- **A thread's tool results are capped lower.** `threadToolResultChars` (default 8000, was 20000 for everyone) for a thread's own Bash and MCP results; a worker's and a reader's keep 20000. The cut text names the command that produced it, and a `git diff` / `git show` / `git log -p` result gets one hint line ("diff: 1200 lines: use --stat first, then one path at a time").
- **The restart prompt is bounded.** `handoverTokens` (default 6000) now holds for the WHOLE prompt including reports and the desk's own instructions: the last 3 reports as digests (state, first 200 characters, file) plus "N older reports", the state snapshot at 1500 characters, the preflight at 800; CLAUDE.md files are never copied into it (the engine loads them). `lean_doctor handover tN` shows the total against the budget and says "over budget by N tokens" with the largest section instead of hiding an overrun.
- **A thread that only briefs workers runs on effort medium, not high.** With `lean.orchestrate` on (the default) a new thread starts on sonnet/medium; fresh starts, restarts and auto restarts follow the same rule, and the start reply names the effort. `threads.effort` in config.json and `effort:` on `lean_thread new` / `start` still win; `high` stays for design and refactoring work the desk names. With `lean.orchestrate` off the default stays high. The workers keep their own effort (medium for sonnet workers, low for haiku).
- **The per-thread daily alert now defaults to $15** (`budget.threadDaily`, was $20; `"off"` and any number still work).
- **The expected review cost is by level.** A light pass is cheaper than a full one, so "expected ~$X" is the median of the earlier passes of the same level in this project (once at least two are known; otherwise of all passes).

### Fixed
- **Why the first live direct sends were refused** ("this session has no SendMessage tool (messaging between sessions and agents is not on here)"): the engine's `$.session.send` runs only when the session's own tool pool contains the SendMessage tool, and the desk had removed it twice, by its settings.json deny list AND by the mod's own tool-pool cut (squeeze.ts trimTools to the desk's allow-list). No setting or environment variable "turns messaging on"; the desk now keeps SendMessage in both (`DESK_MOD_TOOLS`, a deferred tool: one name in the listing), `doctor fix` removes the old deny entry, and the guard lets only the mod's own marked send use it (`modsend.ts`): the desk model's own SendMessage is still refused ("use lean_thread send"). A desk session started before this keeps the old pool until it restarts.
- A refusal about the SESSION (no SendMessage tool) is remembered for 10 minutes ("direct send unavailable: <reason>"): the mod does not retry the send every sweep and does not wait on a send that never went out; the next route runs at once.
- A session shown as state `blocked`, status `idle`, no `waitingFor` (a thread that asked a question and ended its turn) is IDLE, not "waiting on a permission prompt": the existing wake applies (stop the idle process, `claude --bg --resume <session> -- <message>`), which keeps the conversation. `liveOf` / `truthOf` follow.

## 1.0.26

### Added
- **Forge reads are allowed.** A reader, a worker, the reviewer and the thread may run a fixed allow-list of read-only `az` / `gh` forms (`az devops invoke` with GET or no method, `az rest` GET, `gh api` as a GET, `gh api graphql` with a `query`, `gh release view|list`, ...) and a plain `curl` / `wget` GET to a forge host (`hooks/forgeread.ts`). Every write form is refused as before; a read form outside the list says to use `lean_run get` or an allowed form (rule id `forge-read`).
- **`lean_run` `get`**: a forge read by the mod, GET only, Azure DevOps or GitHub (no token in a shell: the Azure bearer token goes to curl on stdin, GitHub through `gh api`), `select` to keep a few fields, and `{host: "ado", org, project, repo, pr, threads: true}` for one line per PR thread (id, status, first 80 characters).
- README section "Reading a forge"; the thread template and the thread, pr and review-learn skills point to it.
- **Readers and workers answer short; their findings go to a file.** Every lean-agent subagent with findings longer than a few lines writes them to `<thread folder>/scratch/<job>-<short id>.md` and answers with that path plus at most 5 lines. The mod tells the subagent the exact path when it starts (`classic.SubagentStart` context; the Agent call's input is never changed). A background subagent's result notification is not cut to the job schema, so the rule is enforced where it can be: at the subagent's stop event a final answer over `workers.answerChars` (default 1200 characters, the `LEAN-FEEDBACK` / `LEAN-AUDIT` lines not counted) is sent back once ("your answer is N characters: write the full findings to <path> and answer again with the path and at most 5 lines"); a second long answer is let through and counted in the refusal record as `answer-too-long`. The reviewer and the auditor keep their structured result, write it to the file too, and return the path plus the verdict line. The agent definitions say the same in two lines.
- **Notes before the cap.** At the warn level (`threadWarnTokens`, default 100k) the thread gets ONE line in its next tool result: write what you have learned to `scratch/notes.md` now (one short section per source), a restart resumes from it. The state snapshot lists the scratch files (name, size, first line); the handover carries `scratch/notes.md` (within the handover budget) and that list, with "read them, do NOT re-read the sources they cover". The hard stop text says the same in a few words.
- **A denied reader is no reason to read everything yourself.** When the permission check (the auto mode classifier) denies a thread's reader call (a lookup job), the thread gets the denial's reason category as the engine printed it and "retry once with one file, one question; else read in slices of 200 lines and write each finding to scratch/notes.md" (the matcher is `classifierDenial` in `denial.ts`, the same one the denied-worker path uses). The fallback reads are counted; after 10 slices the next one says "you are reading a long source yourself: this is the most expensive way; split the task (report to the desk)". A denied edit worker keeps its "do the step yourself".
- **The desk is warned before it starts an oversized thread** (a script, never a refusal). `lean_thread new` / `start` / `send` resolve the file and folder paths named in the brief against the project (existing files only), sum their sizes (bytes / 4), count fan-out words ("all", "every", "full", "each of") and the sources named; over half of the thread's free context (its limit minus its FIXED base), or five sources, or two fan-out words with two sources, the reply and the brief get "this task reads about N k tokens of sources into a thread with M k free: split it: a READING thread that writes a summary file (one section per source) and a WRITING thread that reads only that file". The start reply also says "free context M k (limit L k, base B k)" and, over a 40k base, "run lean_doctor overhead probe".
- **The real breakdown of a thread's context.** The thread's own mod records `$.session.usage({ breakdown })` (the categories of the app's context view) in `<thread folder>/context-parts.json`: counted with the token-count API at the first turn end, estimated at every later one. `lean_doctor overhead tN` prints the table, largest part first, each with the one config line or action that shrinks it; the pane / list ctx line reads "ctx 96k/120k (fixed 28k)".
- **Retry with a narrower brief, the remedy that worked in the field.** The denial hint, the thread guide and the desk-facing text all say it in one list: ONE file plus its spec, the exact change, one test command; an additive step first; quote the user's own words (the mod gives you the recorded ones) as the authority; never one worker for a repo-wide removal or rewrite. A script checks the DENIED brief and says "this brief is broad: split it" with the counts (more than 3 files or folders, or all / every / everywhere / remove ... across). The desk's retry `send` to a thread whose worker was denied carries the user's own recorded words that name it, verbatim, to quote.
- **`lean_thread allow-self-edit` (a grant the user gives in words or by a click).** The mod creates a signed grant (the thread's registered worktrees only, 24 h or until the thread closes, the quote shown) only if a recorded human prompt of the last 24 h names the thread (its id, branch, PR number or task title word, as a whole token) AND carries an instruction word (edit, let it, allow, go ahead, do it yourself, yes / approve ... edit / worker / code; a negation cancels it); otherwise it refuses and the desk asks "Let tN edit its worktree itself?" with AskUserQuestion. The pane button and the desk's canonical question are human answers the mod verifies like the answers to desk actions (the tool's own result, the exact question and options) and make the same grant. With it the thread's own Edit / Write / NotebookEdit / Read / Grep / Glob work inside those worktrees (never outside, never lean state), counted as `self-edit-grant`. Pane line "tN may edit its worktree itself (your words: '...')" with a Revoke button; `lean_thread revoke-self-edit`; the user's typed "stop editing" / "revoke" words; `/lean-agent:allow-edit <tN>` and `/lean-agent:revoke-edit <tN>`. No tool action or thread text creates a grant. Two short desk rules in front-desk.md and the thread skill (contract-checked).
- **`lean_thread deliver`: files for Downloads / Desktop / Documents.** A thread writes a file the user asked for (a doc, a draft, an export) to its `scratch/` folder and asks the desk; the mod copies it (argv, no shell; never overwrites: -2, -3) from the thread's scratch folder, one of its worktrees or the desk reports folder, to Downloads, Desktop, Documents or a folder under the user's home (never hidden folders or lean state), only if a recorded human prompt of the last 24 h names the destination folder or says "save" / "put it in"; otherwise the reply is the exact AskUserQuestion to ask (the human's answer allows that one copy). On macOS EPERM: "macOS blocks the Claude app from <folder>: System Settings > Privacy & Security > Files and Folders (or Full Disk Access): allow the Claude app, then retry". The thread guide: write deliverables to `scratch/` and ask the desk to deliver; never write outside the worktree or scratch yourself.

### Changed
- **"Measured base" was the wrong word.** The number the start and restart replies gave included the first prompt (brief, handover, preflight). They now say "fixed base F k (parts) + first prompt P k = first request N k"; without a breakdown the number is called "first request", never "base" and never "before any work".
- **lean-agent's own tool schemas are on every request: a thread registers 60% less.** Shorter descriptions (one or two sentences; the flows live in the skills), no long enum explanations; `lean_rules`, `lean_compare`, `lean_worktree` and `lean_profile` (one kind of run each) are deferred behind ToolSearch for a thread, and the skills that use them say to load them first. The desk's `lean_thread`, `lean_doctor` and `lean_script` schemas are shorter the same way. Every behaviour is kept. `toolbudget.test.ts` pins thread <= 4.5k tokens and desk <= 6k (chars / 4) and at least 40% less than 1.0.25 for a thread (measured live: the engine counts 3.8k for a thread's lean-agent tools).
- **`lean_doctor context`** (and `lean_doctor context desk`) now measures the desk's own conversation from its transcript: tokens by source (thread reports delivered into the desk, `lean_thread` replies by action, `lean_doctor` replies, other tool results, the user's prompts, the desk's answers), the ten largest single items by kind and time (never their text), and the growth per turn. `context tN` and `context <session>` are unchanged.
- **A thread's report reaches the desk as a digest**, on every path (the direct send, the auto relay, the inbox read at the next prompt): thread id and state, the first 400 characters cut at a sentence end, the structured parts one line each when the thread's snapshot has them (sha, branch, review verdict) and the path of the full report file. `lean_thread report tN` returns more on demand: `section: "<heading>"` or `full: true`. Config `desk.reportChars` (default 400; `0` = the full text as before). A question, an approval request and a blocked report keep their full text.
- **Lean tool replies in the desk:** `lean_thread list` prints one short line per thread (id, state word, context, today's cost, the first 80 characters of the last report); `verbose: true` gives the long form. A new / start / restart / reopen / resume / wake / send reply is at most 3 lines (a failed one keeps every line); the start reply no longer repeats the measured-base sentence (`base 47k`; `lean_doctor overhead` has the long text). `lean_doctor check` prints the FIX rows and a count of the rest; `verbose: true` lists every row. Specs pin the sizes.
- **The desk's own limit:** `deskTokens` now defaults to **100k** (was 200k). From 80% the handover is written and the pane header shows the amber line "desk context N k of L k: restart the desk soon (the handover is ready)" with the Restart desk button next to it. At the limit the desk's next reply starts with one line saying so (once). Config `desk.autoRestart: true` (default false) lets the mod open the new desk itself at the end of the turn when no question to the user is open (once per desk session; a failure is a notice). The desk handover is script-built, at most 3k tokens, and carries open questions, pending requests, the grants in force and what each open thread is doing now.
- **Handover and preflight: what a restarted thread receives is now about that thread** (field report, `lean_doctor handover` preview):
  - Preflight "open tasks" are the thread's own: only tasks that carry the thread's id, its branch or worktree, its PR / work item, or share at least two significant words (stop words in `hooks/stopwords.ts`) with its goal / title. At most 5 are shown, then "(N more tasks not about this thread)" as a count; no linked task says "open tasks: none linked to this thread".
  - New section "Corrections since the brief" directly after the brief, headed "These came after the brief and win where they differ:": every desk message to the thread after its start (queued, delivered, and the text given to a restart / wake / resume), newest last, each with its time. It replaces the old "Since your last report" and "queued" sections (the same messages, once). A path in the brief into another thread's folder (`threads/tM/...`) is flagged "(another thread's folder: use your own scratch/ or ask the desk to copy it)".
  - The thread's notes are found where it kept them: `notes.md`, `notes/*.md` and `scratch/*.md` (newest first, at most 6 files). The text of `notes.md` and `notes/progress.md` (else the newest notes file) is carried within the budget, the rest by name, size and first line under "read these before re-reading sources". "no goal" is never said of a thread with a brief: the goal is the brief's first line. `lean_doctor handover tN` lists the files it used and those it found but left out, with the reason (budget).
  - Snapshot and preflight no longer disagree: both read ONE computation of `git status` / `git diff --stat HEAD`. A snapshot younger than 60 s is reused; an older one is recomputed once and written back (new `gitAt` field). A line states "git as of <time> (...): commit <sha>, worktree dirty / clean"; the handover prints one diff number per file (the snapshot section no longer repeats the git lines or the scratch list).
  - `lean_doctor handover tN` starts with a header: "handover for tN: about X tokens: brief B, corrections C, notes N, snapshot S, preflight P".

### Fixed
- **Skills listing: the thread restriction now holds.** The trim of a thread's (and the desk's) skills listing stopped at the first entry with a multi-line description or a `name (annotation)` line, so every other plugin's skill after it stayed in the listing (measured live with `claude -p` on haiku in a thread-shaped folder with a user-level skill present, same prompt: 1.0.25 showed the model 42 skills, 24 of them lean-agent's, and a 46.7k first request; now 17 lean-agent skills and 38.5k; `threads.skills: all` alone is 7.2k more than the trimmed listing). A listing entry now ends at the next bullet or a blank line. Each role also lists only the lean-agent skills it uses (`SKILL_ROLES`, checked against the SKILL.md front matter); long skill descriptions are shorter. The listing budget is pinned: thread <= 1.5k tokens, desk <= 2.5k (chars / 4, `skills-contract.mjs`; measured 976 and 995). The engine's own context view counts every skill it has (54 in the probe) whatever the mod rewrote, so the recorded breakdown uses the figure the model really reads.
- **A denied worker is never a dead end (1.0.18 fallback repaired).** A classifier denial of a thread's worker call ("Permission for this action was denied by the Claude Code auto mode classifier. Reason: [<category>]. ...") left the thread unable to edit its own worktree, and nothing the user or the desk did changed that. Why the 1.0.18 fallback missed it, all four found and fixed: (1) it recorded a denial only when the denied brief named an absolute path, and briefs no longer carry `allow-edit:` lines, so the allowed set was empty and nothing was recorded; (2) it treated `~/.lean-agent/worktrees/` as protected lean state, so even a named worktree could never be edited; (3) a reason text that mentions lean-agent was thrown away as "our own refusal", and the denial only counted from the PermissionDenied / failed-result events, never from the Agent call's own error result, and only for `worker-*` types; (4) it covered Edit / Write and small Reads only. Now (denial.ts, orchestrate.ts): the matcher takes the engine's real text for any reason category (`classifierDenial`, exported for the denied-reader path) and any lean-agent type, from all three routes; the allowed paths are the thread's registered worktrees (`lean_worktree`) + the project's worktree folders its brief names + the absolute paths it names; they cover the thread's own Edit / Write / NotebookEdit / Read / Grep / Glob for the rest of the session (a fresh session starts clean), never lean-agent's own state; one `delegation-denied` row per denial with the reason category; the thread is told "the worker was denied (<category>): your own edits in <worktree> are allowed now: do the step yourself, then continue". The engine's own permission check still judges those edits.
- **The truth about a permission prompt.** A classifier or rule denial has no permission prompt: nothing to press, no dialog. The mod now knows (`claude agents --json`: `waitingFor` / state, a live process) and says so. A blocked report that quotes the denial, or follows a denial the mod saw, is rewritten at the mod: "no permission prompt exists for tN: the auto-mode classifier denied a worker call (reason <category>). There is nothing to press in the session." plus the real options (Let tN edit its worktree itself / Retry the worker with a narrower brief / Dismiss); the thread's own "press Open" words are cut. The pane's Needs-you card for it has those buttons and never an `Open tN`; `Open tN` exists only while a prompt is open (or the session list cannot be read: a real approval is never hidden on a guess). The thread guide: report the denial and its reason, say nothing about pressing buttons.

### Removed
- The handover's separate "Since your last report" and "queued" sections: the same messages are now one section, "Corrections since the brief".

## 1.0.25

### Added
- **Approval in advance.** A thread's remote write (reply, thread status, comment; work item comment, update) goes out without a further question when the user's own written instruction to the desk covers it ("fix comments on PR 42"); otherwise the desk asks with AskUserQuestion as before. `lean_thread allow-writes` {tN, target {pr | workitem}, kinds?} makes a signed grant (exact target, kinds, 24 h or until the thread closes, cap 40 writes via `actions.maxWritesPerGrant`, the quote of the words) only when a recorded human prompt of the last 24 h names the target (digits as a whole token) and carries an instruction from the script table in `hooks/writeinstr.ts`; the desk model can propose, never decide. Covered requests are sent by the same executor, counted, logged with the grant id, reported to the thread and shown in the pane with the text sent and a Revoke button. GitHub `gh-pr-comment` is covered; `gh-pr-thread-resolve` only after a `gh api graphql` read shows the thread belongs to the granted PR. Pushes, merges, deletes, settings and other targets are always asked.
- The mod keeps the user's own typed desk prompts of the last 24 h (`hooks/humanprompts.ts`): only the engine's `origin.kind` `composer` and `bridge`, never a relayed report, schedule, peer message, task notification or `isMeta` prompt, and none longer than 1500 characters (a paste).
- `lean_thread revoke-writes`, `/lean-agent:allow <tN> <PR or wi id>` and `/lean-agent:revoke <tN>`; the user typing "stop writes" / "revoke" takes the grants back.
- README section "Approvals: in advance or by question"; the desk guide and the thread skill say when to call `allow-writes` and to ask when it is refused.

### Changed
- **A subagent never starts a Claude session** (`claude -p`, `claude --bg`): a session started from a shell could pose as the desk. The user's typed words are recorded from the terminal prompt, Remote Control, and the SDK host only in a session an app shows (the desktop app); never from a shell-started run, never from an event without an origin.


## 1.0.24

### Added
- **Standing approval for status changes.** A request of kind `ado-pr-thread-status` (fixed, closed, active) can be allowed once for a PR (a GitHub `gh-pr-thread-resolve` is always asked: its PR cannot be checked from the request): the card and the desk's question have a third choice, "Approve, and allow status changes on this PR for 24 h" (two presses in the pane); the mod stores a signed grant (thread, org / project / repo / pr, kinds, statuses, 24 h or until the thread closes) and logs it. Or the user writes a rule in `config.json`: `actions.standing: [{project, kinds, statuses}]` (sessions cannot write that file; a spec checks the guard). A covered request is sent by the mod at once by the same executor, reported to the thread, shown in the pane as "sent under your standing approval: ..." with a Revoke button, and never for anything that carries text; a batch only when every item is covered. `lean_thread action-list` shows the active grants.
- A brief lint: `lean_thread new` / `send` text that asks for a forge write by script (curl, wget, `az rest`, `az repos|boards ...`, `gh api` with a write method, `gh pr comment|review|edit`) gets one warning line in the reply and the same line in the brief the thread receives.
- `lean_doctor` row "N remembered items describe forge writes by script"; `lean_doctor fix` retires them in the store (a backup file is kept, the doctor log records it).

### Changed
- A refused forge write (a thread's or a subagent's) now says what to do: "forge writes go through the desk: lean_report with action {kind: ...}; the user approves, the mod sends it. Reads: lean_run ci, or a reader." The kinds come from the action table; the refusal record's rule id is `forge-write`. A subagent's curl / wget / `az rest` write to Azure DevOps or GitHub is refused too.
- The thread guide, the thread skill and the desk guide name the action kinds: never curl / az / gh a forge write; a reply can carry `status` (one approval for reply + resolve); several writes for one PR are one `batch`; never brief a thread to curl a forge write.

### Fixed
- A remembered item that describes a forge write by script (saved memory from threads before the action kinds) is no longer passed on to a thread: its start prompt and handover show "(retired: forge writes go through action kinds)".
- The desk's answer lookup no longer treats an inherited object property name as a choice label.
- **The text given to `restart` never reached the new session.** `restart`, `reopen`, `start`, `wake` and `resume` now deliver a given `text` (alias `message`) to the session they start as the LAST part of its first prompt, after the handover, under "New instructions from the desk (newer than the handover above; they win where they differ):", and the task-first line points at it. The reply says "new session; your text (N chars) is its first instruction", or "text not delivered: <why>" (a start held for an approval, a closed thread, a running session) and the text stays queued, so the next start carries it.
- `lean_thread` refuses a field the action does not use (it used to drop it silently), naming the field and the actions that use it; `text` and `message` together are refused.
- The handover has a section "Since your last report": what the desk sent the thread after its last report (queued, or delivered to a session that has ended) and the results of the desk's actions for it, newest last, so facts from the desk are not lost at a restart.

## 1.0.23

### Fixed
- **A restarted desk stayed on opus.** The model the app applies when a session starts (its default or last-used model) can arrive as a `command` / `picker` switch; 1.0.20 took that for "the person chose it by hand" and switched the pin off for the session. Now a switch counts as by hand only after the session's first prompt and only with source `command` / `picker`; anything before is the app's choice and the pin (sonnet / high, config `desk` wins) is applied at session start and again at the first prompt, before the turn runs. A by-hand choice is kept for that session only and forgotten by the next one. A pin that cannot be applied is a red "Needs you" row that names what failed ("the Model row refused: ...", "the session is still on opus after the Model row was set") and says to pick Sonnet in the model menu.
- The pane header and the `lean_doctor` desk row say which case applies: "sonnet / high (pin applied at start)", "opus: the app chose it, the pin could not be applied: <reason>", "opus: you chose it by hand at 10:02 (kept for this session)"; `lean_doctor fix` puts the pin back when no by-hand choice is on record. The desk's `claude://code/new` link still carries only `folder`: the engine's link builder knows no model or effort parameter.

## 1.0.22

### Added
- **Resolve a PR thread through the desk.** New action kind `ado-pr-thread-status` {org, project, repo, pr, thread, status} (active, fixed, wontFix, closed, byDesign, pending; `PATCH .../threads/<id>?api-version=7.1`, rendered "set thread 7 of PR 42 to fixed") and an optional `status` on `ado-pr-reply`: one request, one approval; the mod posts the reply, then sets the status only if the reply worked, and the result says what happened to each. `gh-pr-thread-resolve` {repo, pr, thread} is the GitHub twin (`gh api graphql` `resolveReviewThread`, argv only). Same model-proof flow: signed request, exact rendering hashed, the human's Approve, the token on stdin only.
- **One approval for several writes.** `action: {kind: "batch", items: [...]}`: up to 10 items of the allowed kinds for ONE PR or work item. The question and the card list every item numbered, in order; the hash covers all renderings; one Approve covers exactly that list; the mod runs them in order, stops at the first failure and reports each item (done / failed with the reason / not run). A second target, a nested batch or more than 10 items is refused. The thread guide and the thread skill got the one line for it.
- **CI status by script.** `lean_run {ci: {host: "ado" | "github", ...}}` is a read-only CI check that waits inside the tool (a thread and its workers may call it): `az pipelines runs show` / `runs list --branch`, `gh run view` / `gh run list` / `gh pr checks`, argv only from a fixed read-only table, polled every 45 s for up to `waitMinutes` (0-30, default 10). One compact line per run (id, status, result, failed stage / job / test names, URL) or "still running after N min".

### Changed
- Workers get room to finish: the default step budgets are now edit 16, lookup 10, run 6 and check 10 tool calls (config `workers.stepsByJob`), with the ceiling `workers.steps` at 24. At 75% of its budget a worker's next tool result says "N tool calls left: finish and answer"; the refusal at the budget is unchanged. A desk week showed about 250 refusals at the old 8 / 5 / 3 calls.
- A brief for a worker may now be 3000 characters long (`workers.briefChars`, was 1500); the refusal text above it is unchanged.
- The reviewer runs shell commands by the same rule as the readers: any read that writes nothing (pipes, `2>/dev/null`, globs, `git grep`, `rg` and `grep` with pipes). It still never pushes, makes a forge write (`gh` / `az`), tags or changes settings, and writes nothing into the project; the auditor keeps its short list. `agents/reviewer.md` says so.
- A thread may run more commands itself instead of paying for a worker: a pipe into a text filter (`gh pr list --json number | jq ...`, `git log | head`), listing the scripts of a project (`npm run`, `pnpm run --list`, `npm pkg get scripts`), `git checkout -b`, `stash`, `pull --ff-only`, `merge --ff-only`, `rebase <ref>` and `cherry-pick` inside its own worktrees (never a push, never `git -c`), and `rm` of files inside its own `scratch/` folder. Everything that reads or edits project files is still a worker's step. The refusal now says in a few words what to do instead (`git switch <branch>`, `lean_run`, never `cd`).
- A worker (and a reader, through a redirect to a temp file) may write notes and drafts under `<thread folder>/scratch` (created on demand) and in the system temp folder. The rest of the lean-agent folder is as closed as before, and its refusal says "use <thread folder>/scratch for notes and drafts".
- The refusal record says what was tried, so the next feedback export is actionable and groups by it: for a refused command of a thread the program and subcommand (`az pipelines`, `npm test`, `git checkout`); for a refused own Edit / Write / Read / Grep the tool and the kind of path (`worktree`, `project`, `lean state`, `thread folder`, `other`; never the path); for "lean-agent's own state" the same kind plus the file name pattern (`config.json`, `grants.json`, `thread folder`, `reports`, `*.jsonl`); for "no forge write" the program and subcommand (`gh pr`, `az pipelines`). The row has a new field `what`, and the text of a refusal ends in `[tried: ...]`.

### Fixed
- A worker's read of lean-agent's folder is no longer refused as a change of its own state when the command only reads (`cat ~/.lean-agent/threads/... | sed -n`, `rg ... 2>/dev/null`, a read through `node` or `python3`): only a redirect to a file that is not temp or scratch, `rm` / `mv` / `cp` / `tee` ..., `sed -i` or an interpreter that says write counts.
- The reviewer was refused plain reads (`rg`, `git`, `rg | head`, `grep | sort`) on 1.0.18 and later; it now has the readers' shell rule.
- A thread that reaches its context limit while it waits for your answer or an approval (its last report was blocked or a question) is now restarted by the mod too, with no click on Restart. The fresh session is told exactly what it was waiting for, does nothing until the answer comes, and the question stays open at the desk (not asked again, not dropped). Only a thread that reported done is not restarted (its next message starts a fresh session, as before).
- A message for a thread that sits at its context limit (a send, a wake, an approval result, your answer to a question, the chaser) no longer queues behind the stopped session: a new session starts at once with the message in its first prompt, and the reply says "tN was at its context limit: started a new session with your message".
- The pane and the list show such a thread as "restarting" (amber, "context limit, the mod restarts it") instead of a red state that asks you to act. If the automatic restart gives up, you still get the notice and the Restart button.

## 1.0.21

### Added
- **Dismiss everywhere.** Every Needs-you card (a thread's question, "waits on a prompt in its own session", an approval, a blocked report, a stalled thread, a done report that needs you, a model or write request, a script, the desk's context or model warning) has a two-press Dismiss next to its other buttons; the lines at the top (budget alerts, notices, an automatic restart that gave up, the old-desk reminder, doctor findings, the plan-window line, the message of a pane action) have a one-press one. One dismissed-items store: a row in the thread's (or the desk's) `history.jsonl` with who, when and what; the item is hidden until a newer one of its kind arrives (newer question, new prompt wait, newer blocked report; the next budget threshold or day; changed finding text). The record behind it stays and a dismissed question is not answered. "N dismissed" with a **show** toggle brings them back for the view.
- `lean_thread dismiss tN kind:<question|prompt|approval|blocked|stalled|restart|ready|model|action>` and `dismiss notice <id|all>` (the desk uses them only after you said so); the reply names what was hidden and that a newer one will show again. A thread whose automatic restart gave up now also leaves a pane line (`restart-tN` notice).

### Changed
- A budget alert is labelled `budget:` in amber, not `error:` in red; `error:` stays for real failures. "Needs you (N)" and `lean_thread list` do not count dismissed items (`list` ends with "Needs you: N (M dismissed ...)" when something waits). A stalled or stuck thread is now a Needs-you card too.
- `lean_thread dismiss tN` no longer answers "not blocked" for other kinds: it dismisses the thread's current Needs-you item.

## 1.0.20

### Added
- **Stall watchdog.** A thread whose session is alive and working but made no tool call and no report for `threads.stallMinutes` (default 20), or whose queued messages stayed unread that long, is `stalled`: red in the pane and in `lean_thread list` (which names the last activity time), ONE desk notice + toast per stall ("t7 has done nothing for 25 min, 3 messages unread: wake or restart it"), and a reminder line in the desk's context once per desk turn while it lasts. The thread's own hooks write `activity.json` in its folder (tool calls of the thread or of its workers, reports, prompts), so a thread waiting on a worker that still works is not stalled; a session waiting for your answer never is. `threads.stallRestart` (default false): when true the mod restarts a stalled thread itself (same path as the context restart) and says so.

### Fixed
- **Automatic context restart no longer fails while the thread is running** (1.0.19 field: three times "tN is running: no new session started" at 124k of 120k, a manual `restart` right after worked). The timer now stops a session that still shows as working exactly as the manual restart does (the hard stop already refuses its tool calls), under the same grace rule (idle 20 s, or `threads.stopGraceMinutes` after the record). A failed automatic restart is retried at every timer tick (at most 5 tries), then ONE desk notice names the reason and offers `restart`.
- **Hard stop**: a spec pins that the 2nd, 3rd... turn end over the limit writes no further record and that every tool call but `lean_report` is refused; a turn end without an engine session id no longer writes a record every turn (it falls back to the thread's recorded session).
- **"Done" before the output existed.** A done report is checked by script before it counts: every path in its text that looks like an output file (absolute or `~/...`, with an extension, after words like saved / written / created / at / in, or in backticks) must exist. A missing one makes `lean_report` refuse the done state ("not done: <path> does not exist; write it (a worker's 'written' is not proof) or drop the claim"), recorded in the refusal record (rule `done-output-missing`); nothing reaches the desk, so the auto-close never sees a done report that failed. URLs, paths next to "deleted / removed / renamed" and files git tracks as deleted are not claims.
- **Doctor `fix` named a cause it never showed** ("thread tX running 1.0.13, installed 1.0.18: ... restart it once the cause below is fixed", no cause listed: `fix` prints FIX rows only). The version-skew row now holds the cause and what you can do itself, and "below" is gone.
- **A thread's base was double what 1.0.19 claimed** (field: "base 62k-63k tokens on every request" with the short tool list; the 31k was measured in a bare
  container, the rest is the user's own environment). About 31k is the floor; your base depends on your plugins, skills and connectors.
  - `lean_doctor overhead probe [tN]`: a handful of one-word haiku calls (`claude -p "Reply with the single word ok." --model haiku --output-format json`,
    prompt first, flags after, a few cents, the output says so) in a thread-shaped folder, each switching one thing off (MCP `--strict-mcp-config`, skills
    `--disable-slash-commands`, other plugins `enabledPlugins`, your user CLAUDE.md and rules `claudeMdExcludes`, and all of them: the tool list alone). It
    prints base tokens per variant, names the biggest component and the config line that removes it.
  - Lean defaults for threads, each with a switch, stated in the start reply ("lean base: plugins lean-agent only, skills lean-agent's only, MCP all
    available"): `threads.plugins` (default none: a thread loads only lean-agent; an array of names adds more, `"all"` is the old behaviour). Before, other
    plugins were switched off only when the project had a profile, and then only skill-only plugins (a plugin with hooks, agents or commands never was), so
    "plugins: all" meant every plugin's text in every request. A plugin that brings an MCP server stays on (switching it off would remove the server).
    `threads.skills` (default `"lean"`: a thread's skills listing keeps lean-agent's skills, as on the desk; `"all"` lists everything; a user-level skill
    folder is trimmed from the listing, not hidden from the engine). `threads.mcp`: `"all"` (default, unchanged: connectors available so `allow-mcp:`
    jobs work), `"project"` (only servers `projects.json` `<name>.mcp` or the profile lists, plus the thread's needs), `"none"`; a server outside the list is
    deferred (findable through ToolSearch), never removed.
- **The desk's model pin did not stick** (field: at several prompts of one desk session "the desk was on claude-opus-5-5 (the app chose it); lean-agent set
  sonnet"). The app picks opus again and again; the pin was put back each time, with one prompt line each time, and opus could run in between.
  The engine's `PreModelSwitch` says who asked: `command` (`/model`, the `/config` Model row, also lean-agent's own write), `picker`, `sdk` (a headless
  set_model: the Claude app's default AND its model menu alike), `auto`, `resume`. Now: the pin is put back at `prompt.submit` BEFORE the turn runs
  whenever the session model is not the pin; the app's choice (`sdk`) of an expensive model passes by default (the engine cannot tell it from your own click in the app's
  model menu), and with config `desk.blockAppModel: true` it is answered with the documented `permissionDecision`: `ask` once per session and model,
  then `deny` with "type /model opus to switch by hand"; what the person did by hand (`command`, `picker`) is never blocked
  and is not put back in that session; a fallback (`auto`) and a resume pass. ONE line per session reaches the model; the pane notice carries the count
  ("the app chose opus 4 times this session; lean-agent set sonnet each time"). The engine cannot tell the app's default from the app's model menu
  (both `sdk`), so the doctor's desk row says that.
- **The cost of long unattended work** (field: one feature thread spent about $215 in a day, mostly review passes and context restarts).
  - Review policy by script: the FULL review (two independent passes when the risk is high) is for "ready to push"; at a milestone the default is ONE light
    pass. `lean_review prepare` at level `light` answers "already reviewed at this milestone (...): skip" instead of preparing another pass when the head
    already has a record ("sha range unchanged") or fewer than `review.minLines` (default 60) lines changed since the last pass; a second `full` prepare for
    a head that already has a full record answers with that record (green or not) and starts no passes. A `since` the caller names is always prepared.
    Config `review.perMilestone` (default true; false prepares every time). The first line of the prepare text carries `summary`: level, passes, model and
    the expected cost ("LIGHT review, 1 pass (sonnet), expected ~$0.35").
  - A per-thread daily spend line, "today $12.40 (reviews $5.10, restarts $0.90)", on the pane card, in the thread pane and as `today` in `lean_thread
    list`: from the ledger, reviewer agents' cost, and the first request of each fresh session (new ledger field `fresh`, written by the thread's mod; a
    session that begins within 10 minutes of the thread's creation is its start, not a restart). Functions `costLine`, `threadSpendLine` in stats.ts.

## 1.0.19

### Fixed

- **A thread stops working once it has checkpointed** (field, 1.0.18: a thread past `threadTokens` 120k kept working and reported the checkpoint again at
  123k, 130k, 137k, 143k; the desk restarts only an idle session, and a thread that keeps taking turns is never idle). At or over `threadTokens` (the
  size at a turn end, and `$.session.usage()` every 10 tool calls of a long turn) the mod writes the snapshot and ONE record per session, then refuses
  every tool call of the thread itself but `lean_report` ("context limit reached (123k of 120k): your state is saved. End your turn now; ..."; refusal rule
  `context-limit`). Running workers finish; their results go into the snapshot's pending results, not acted on. A thread whose last report is a question or
  `blocked` may still ask and report. The desk restarts it as soon as its session is idle (20 s) or `threads.stopGraceMinutes` (default 3) after the
  record, even if it still shows as working; a later turn end over the limit no longer drops the restart. The loop guard stays (one automatic restart per
  thread per 10 minutes; a fresh session that starts over the limit asks you). Done / blocked / question threads are stopped the same way and not restarted.
- No checkpoint chatter: the thread guide and the `lean_report` description say the mod reports it; a `lean_report` that is only a checkpoint / context notice
  is accepted once, then answered with the stop line.

### Changed

- Leaner threads: the pane / list show the growth per turn (`ctx 96k/120k, +4k/turn`, last 20 turn-end samples in `context.json`); `lean_doctor context tN`
  names the top three sources with one fix each; `threadTokens` 120000 / `threadWarnTokens` 100000 unchanged, README says it can be raised (160000) and what
  that costs per request. Not changed: a BACKGROUND worker's result notification is not cut to the job schema (no hook sees it; only a foreground result is).
- Measured base of a session (haiku, one word, input + cache read + cache creation): plain folder, all built-in tools 42,044 · `--tools Agent,Bash,Read`
  10,230 · `--tools ''` 3,730 · thread folder as is 47,133 · thread folder `--tools Agent,Bash,Read` 19,779. `config threads.tools` (array) adds `--tools` to a
  thread's fresh start, automatic restart and resume (ignored with `lean.orchestrate: false`). A subagent can only use the tools its parent
  has (measured: a worker under `Agent,Bash,Read,Skill,SendMessage,TaskStop` has no Write), so threads now start with a default list that keeps workers
  working: `Agent, Bash, Read, Edit, Write, Grep, Glob, Skill, SendMessage, TaskStop, ToolSearch, WebFetch, WebSearch` (a bare environment: 47.1k -> 31.0k, your base depends on your plugins, skills and connectors: run the probe (see Unreleased),
  about 16k less on every request); `threads.tools: []` or `"all"` brings the full set back. `permissions.deny` does not remove a tool from the request.
- `lean_doctor overhead [tN]` shows the REAL base (the first request of a session transcript) next to the text estimate; a thread session's mod records its
  first request (`base.json`) and the start reply of a thread says the measured base.

## 1.0.18

### Changed

- **Workers may read and edit, readers read; only the desk and the threads orchestrate.** No `allow-edit` / `allow-cmd` grant is needed any more.
  `lean-agent:worker-*`: Edit / Write anywhere Claude Code's own permission check allows, except lean-agent's own state under the lean home (config.json,
  projects.json, grants, approvals, review records, other threads' folders) and permission / settings files; Bash is not limited by our command rules.
  `reader-*` and the explorer: any read tool and any shell read (pipes included), but no file written outside a temp folder (a redirect, `tee`, `sed -i`, `rm`,
  `git commit` ... are refused). The reviewer and the auditor stay on the read-only command list (their verdicts must be trustworthy; the auditor now has the
  readers' wide read commands). Never, for any subagent: `git push`, tags, releases, a forge write (`gh` / `az`), a change of permissions or settings.
- `allow-edit:` / `allow-cmd:` lines in a brief (and `allowEdit` / `allowCmd` on `lean_thread new`) are accepted and ignored: never a refusal. `allow-mcp:`, `job:`,
  the step budgets, the result schema, the worker count, the retry rule and `why-sonnet` are unchanged. The grants-did-not-arrive fallback (`grant-lost`) and the
  `grant-missing` / `grant-mismatch` refusals are gone. Agent descriptions, the thread template, the thread and worktree skills say "workers may read and edit".
- Every place that asks for the foreground says: set the Agent parameter `run_in_background` to the boolean false (never the string); a worker that still starts
  in the background is fine: wait for its result notification, do not poll or duplicate the job.

### Fixed

- A dead end when the permission check denies a worker call (field: Claude Code's auto mode classifier, "[Destructive or Unwanted Actions]"; our guard refused
  the thread's own edit, so nothing could land). The engine's `PermissionDenied` event (it carries `tool_name`, `tool_input`, `tool_use_id`, `reason`; it fires after
  auto mode classifier denials per Claude Code's changelog; this hook only records and never answers `retry`) and, as a fallback, a failed Agent result whose text
  says the permission check / classifier denied it, record the denial: the thread's own Edit / Write on the paths that brief named (and its small reads there) are
  allowed for the session, the thread is told "do this one step yourself", and a `delegation-denied` refusal row is logged for the feedback export. No permission
  is changed; the engine's own check still judges each edit.
- A thread's own read-only git (status, log, diff, show, branch listing, rev-parse, merge-base, worktree list, ls-files) and `ls` in its registered worktrees and
  project repos are allowed (the readers' read-only flag checks; the Bash result cap applies), so it does not spawn a reader for a diff.
- A thread that reported done while a background worker's notification is pending showed `running`; the pane and `lean_thread list` now say `done (finishing)`
  when the last report is done and the session's status is idle.

## 1.0.17

### Fixed

- Auto mode (Claude Code) refused every worker call: "auto mode classifier gave no verdict ... a hook changed this call's input after auto mode
  reviewed it", and the identical reissue was then refused by the duplicate guard. 1.0.16 handed the Agent call on with `run_in_background: false`
  (the foreground rewrite for lean-agent types and the auditor). **No tool.call hook changes a call's input any more** (a spec fails if one does);
  the foreground is asked for instead: the agent descriptions, the step hint, the audit brief and the thread template say "pass
  `run_in_background: false`". A background worker still works (its result is cut to the job schema when it arrives, grants survive the launch);
  a background auditor's verdict goes through `record-audit`.
- The retry guard ("this exact job already ran once / a third identical try is refused") counted a call when it was issued. It now counts only a
  worker that RAN (a real result, or a background launch accepted): a call our guard denied, the permission check or the classifier rejected, or
  that errored before a worker started uses no try, no slot and leaves no grant entry. Two real runs still refuse the third identical one.

## 1.0.16

### Fixed

- Hotfix (blocked all delegated edits): a worker's `allow-edit` / `allow-cmd` / `allow-mcp` grant, its job type, its worker slot and its step budget were
  tied to the thread's Agent CALL, but subagents run in the background by default and the call returns at once, so the grant was deleted before the worker
  acted (every edit refused, resumed workers ended without a report, auditor verdicts lost). They now live as long as the SUBAGENT: a background launch
  binds the grant to the agent id from the result (`async_launched`) and `classic.SubagentStop` releases it (and the slot and the step count); a foreground
  call releases at return; a resumed worker (same id) keeps its grant; stale entries (older than `grants.ttlMinutes`, default 120, or from another session)
  are dropped at session start and on every write.
- A thread's Agent call for a `lean-agent:*` type is handed on with `run_in_background` false (undefined or true), so the result comes back in the call and
  the result schema and cap apply; the grant, slot and budget hold even when the engine ignores that.
- Grants and edited paths are compared the same way: both by the real path of the deepest existing parent (symlinks, `/private/tmp`, `..`, doubled and trailing
  slashes, `~`, a file not yet created, a file grant versus a directory grant, case-insensitive file systems). The refusal says which it is: `no grant is
  recorded for this worker (granted on the call: none found)` (rule `grant-missing`) or `the path <p> is not within the granted roots: <roots>` (`grant-mismatch`).
- Fail fast instead of a retry spiral: after 2 worker edits are refused inside a root the thread granted, the next refusal and the thread's next worker Agent call
  say `grants are not reaching workers (lean-agent bug or a version mix): do this edit yourself now`; the thread's own edit under those roots is allowed for the
  rest of the session (refusal row `grant-lost`).

## 1.0.15

### Added

#### Measured first: why a thread gets blocked

Read-only measurement before any code, from the feedback exports on hand (7 distinct files, 2026-11-18 to 2026-11-20, lean-agent 1.0.5
to 1.0.12; one of them was exported twice, byte for byte, and is counted once) and from the guard, the specs and the skills. A refusal
row in an export keeps the agent type, the refused program (first word) and the reason, not the whole command. The exports are the
user's and private: no text of them is copied here, the examples below are synthetic.

| Kind of block | Source | How often in the data | Avoidable? | Fix |
|---|---|---|---|---|
| A reader / reviewer / explorer subagent refused a shell command (`reader-sonnet` 26, `reviewer` 42 of 68) | lean-agent guard, `tool.call` refusal | 68 of 78 guard refusals. 63 carry the 1.0.5 to 1.0.9 wording ("only its built-in read-only git commands"): readers could not read enough, fixed since 1.0.9 and widened in 1.0.14 (globs, `2>/dev/null`, `rg` with no path, `sort`, `uniq`, `cut`, `tr`, `nl`). The 5 on 1.0.12: `cd` x3, `rg` x2 (one "shell form", one "flag / path / operand") | Mostly fixed. What is left refuses on purpose: `cd`, any other redirect, `;`, `&&`, `$(...)`, `xargs`, a path outside the roots. The two `rg` rows may be commands 1.0.14 allows now (the export does not keep the command) | None new: the refusal text names the program and the reason; `lean_doctor refusals` (this release) groups them with a one-line fix and the doctor says when one repeats |
| The desk was refused a command in strict mode ("route this to a thread") | lean-agent guard, the desk | 10 of 78 (4 + 4 + 2 over three exports; 2 of them a Read outside `~/.lean-agent`) | Yes, by routing: the desk does not run things | The desk guide already says route; `lean_doctor refusals` shows it. The `pr` skill's desk steps were fixed earlier (every step names its role) |
| A worker's edit refused as outside `allow-edit` | lean-agent guard | 0 in these exports (the code path exists; 1.0.14 added the "stop and report that exact path" text) | Yes: a thread that names too few paths | Grants up front: `lean_thread new` takes `allowEdit` / `allowCmd`, the brief carries them, and the thread guide tells the desk to name a path outside the worktree (a repo's `.claude/skills/...` file is the usual one) |
| A subagent cap asked the user ("may I run the review passes?") | A cap in the user's own CLAUDE.md read by the thread (policy rule), plus lean-agent's `agents.cap` | 1 report (a thread counted the push gate's reviewer passes against a cap of 4) | Fixed in 1.0.13 / 1.0.14: reviewer passes and the second-opinion reader are exempt and the guide says so | None new |
| A remote write by a thread: an Azure DevOps work-item update, a PR thread reply (a script POSTing the comment) | Claude Code permission check / auto-mode classifier, not lean-agent | 2 blocked reports from one thread in one day | Yes, and only here: the thread cannot get past the classifier and a hook cannot carry the desk's yes (1.0.14) | Typed desk-executed actions (this release): the thread asks with `lean_report` `action`, the user decides through the desk, the mod performs exactly the approved write. NOT covered: the same script also PATCHed the PR thread's status (fixed / closed) after replying; that is outside the five kinds and stays a manual step (reported, not built) |
| `git push` / `gh pr create` by a thread | Claude Code auto-mode classifier (the guard also refuses it with the push-gate text) | 1 denied push, 1 push refused because the worktree was not registered | By design: the push gate is the desk's, after a green review and the user's yes | None new. The thread guide already says "report ready to push"; the denied push was a thread trying it anyway |
| Not a permission block at all (reported as `blocked`): an MCP server not signed in (2), a worktree registry slot taken (1), a thread that did not post a reply because the user's own rule says "only after a first-attempt green" (1) | The environment, the registry, a policy rule in the user's project CLAUDE.md | 4 | The policy rule is right and stays; the other two are setup | None: the doctor row and the worktree skill cover them |

Read from this: the avoidable blocks are the classifier's denials of remote writes (the only kind a user had to answer in the thread's
own session), and the grants a thread forgot. Nothing in settings.json was widened and the guard was not widened for anything that
writes or runs a program. A harmless class the classifier keeps denying, other than the five write kinds below: none showed up in
the data (the PATCH of a PR thread's status above is a write, not a harmless read).

- **Typed desk-executed actions: a thread's remote write is approved at the desk and sent by the mod.** `lean_report` takes
  `action: {kind, params, why}` (state blocked) for five kinds only, from a fixed table in `hooks/deskactions.ts`: `ado-pr-reply`,
  `ado-pr-comment`, `ado-workitem-comment`, `ado-workitem-update` (fields `state`, `assignedTo`, `tags`, `title`) and `gh-pr-comment`.
  An unknown kind or param is refused with the list; no command, no push, merge, delete or settings change. The mod stores the request
  signed (HMAC with the review key), with the exact rendering (method, URL, body) and its sha256; the pane's "Needs you" shows the
  exact text with Approve / Deny (two presses), the desk's inbox line says what to do. `lean_thread action-list` prints the question
  to ask; the desk asks the user with AskUserQuestion (request id, check code and exact text in the question; options Approve, Deny,
  Edit first); the desk's `tool.call` hook reads the user's answer from the tool's own result and records it for that one request.
  `lean_thread approve-action <id>` (desk only) is refused unless a signed human Approve for that id and text is on record, the request
  is under 2 h old and unused, and the text derived again from the params has the signed check code; single use. The mod sends it:
  Azure DevOps through `az account get-access-token` and `curl` with the token and body on stdin (never in argv, a log or an output),
  GitHub through `gh api`; it records the result in the thread's `history.jsonl` and messages the thread. A failing send leaves the
  request approved and unused and says why; a connection that broke mid-request is marked used and reported as unknown. Specs with canned
  `az` / `curl` / `gh` output for every kind, the answer binding, forged and model-made approvals, a changed text, replay, expiry,
  another thread's request, the token never in argv or output, and failing executors. New modules `hooks/deskactions.ts`,
  `hooks/refusals.ts`. See [README](README.md#remote-writes-go-through-the-desk-typed-actions).
- **`lean_doctor refusals`**: the guard's recorded refusals (the rows the feedback export lists under "Guard refusals") grouped by
  pattern with a count and a one-line fix (a grant the brief should have given, a command the readers lack, a path a worker needs), and a
  `note top refusals` doctor row when one pattern repeats (config `refusals.repeat`, default 3).
- **Grants up front**: `lean_thread new` takes `allowEdit` (absolute paths at least two levels deep) and `allowCmd` (plain read-only
  commands); they become `allow-edit:` / `allow-cmd:` lines at the end of the thread's brief, which the thread copies into its workers'
  Agent prompts. A relative path, `..`, a path that is too wide, a comma or a shell form is refused before anything is created.

- **Execution model** (`lean.orchestrate`, default on; see [README](README.md#execution-model)): the guard makes the desk a router
  (project reads, searches, edits and Agent are refused: "the desk routes: …"; its tool results are cut to `deskToolResultChars`), a
  thread an orchestrator (own Edit/Write on project files, greps and most Bash refused; `threads.directReads` small direct reads per
  turn), and every other step one small, haiku-by-default worker job: `why-sonnet:` line for sonnet, brief ≤ `workers.briefChars`,
  `workers.steps` tool calls per worker, `threads.workers` at once, a worker never spawns workers, Agent results cut to
  `agentResultChars` with the full text saved. Small workers and reviewer passes are exempt from the user's `agents.cap`.
- `lean_run`: test / build runs with the output in a file; the thread gets exit code, failing test names and the last 40 lines.
- `hooks/preflight.ts`: the preflight pack (`preflightText`) of a thread's fresh start, computed by script.
- `lean_doctor context`: tokens by tool and size bucket, the top 10 results, delegated against direct, Haiku share, from the transcript.
- Worker and reader agent definitions: one step, `split: <rest>`, ≤ 30 lines, no nested agents.
- **Fixed overhead** (see [README](README.md#fixed-overhead)): `lean_doctor overhead` measures what each role's request carries before any
  work (template, agent definition, skills listing, lean-agent tool schemas; with a transcript the first request and the MCP share).
  `hooks/leantools.ts`: `deskSettings()` / `threadSettings()` / `mergeSettings()`, the settings that remove tools the desk and a thread
  never use (deny rules, engine `env` switches); a connector or MCP server of the project is never disabled for a thread. Worker and reader
  agents carry `maxTurns`.
- **MCP opt-in per job**: a brief line `allow-mcp: <server>` grants one server's read-only tools to `lean-agent:reader-mcp` for that job;
  other servers, write tools (`allow-mcp-write` needs the user's approval) and calls without a grant are refused; the result goes through the
  output cap.
- **Job types**: `job: lookup|edit|run|check` as the first brief line: return schemas enforced by script (result cut and marked), step
  budgets 5 / 8 / 3 / 5 (`workers.stepsByJob`, `workers.steps` the ceiling, `workers.requireJob`), and a retry rule per (thread, brief):
  the second identical brief needs `why-sonnet:`, the third is refused.

The store is the memory: a session started from scratch knows what it needs from the old one through lean-agent, so sessions stay small
and replaceable. All by script, no model turn.

- State snapshot: at every main-thread turn end the thread's own mod writes `<thread folder>/state.json` atomically (branch, HEAD,
  `git status --short`, diff stat, files edited this turn, task list, last report, open questions, context tokens). The handover carries it
  as "State at the end of the last turn"; a `preflightText` provider registers with `setPreflight` (handover.ts).
- `lean_doctor handover tN` prints exactly what a fresh session would get: the sections with their token sizes and what is missing (no goal,
  no notes, no snapshot). The handover is trimmed to config `handoverTokens` (default 6000), the least needed first, newest kept; every
  cut line names the file with the full text.
- Automatic restart at the context limit: at a turn end over `threadTokens` with work left (not after done, blocked or a question) the
  thread's mod writes the snapshot and a mod-authored record to the desk inbox; the desk's 30 s timer restarts the thread by script once its
  session has been idle 20 s (fresh session, task-first prompt, old session removed), with a notice and a toast with size and estimated cost.
  Never mid-turn, one automatic restart per thread per 10 minutes, a fresh session that starts over the limit stops and asks the user, only
  while the desk runs. Config `threads.autoRestart` (default true). The check at the next message stays.
- `lean_thread find <words|PR|branch|project>` (script search over titles, goals, branches, reports, notes, remembered items and snapshots),
  `lean_thread ask tN "<q>"` (from the store by script when lines match, else a FRESH haiku/low session with the handover, config
  `ask.model` / `ask.effort`; the big old session is never resumed) and `lean_thread report tN` (state, sha, review verdict, open
  questions, counts, path of the full text).
- Plan window: sessions snapshot `rateLimits` to `desk/windows.json`; `lean_doctor stats` leads with "5h window: 78% used, resets 14:20 (in
  1h 13m) | 7d: 41%" and the snapshot age (`windowLine(h)` is exported from stats.ts for the pane); the desk notices at 80 % and 90 % once
  per window, naming the working threads; above config `window.holdAbove` (default 85) `new` and `start` replies carry a warning.

- **Every review runs through `lean-agent:review`, with evidence.** `lean_thread new` takes `review: {pr | branch | sha, base?}` (and
  `project`): it starts a review thread whose brief the mod builds from `templates/review-brief.md` (load the skill, prepare at level full,
  run the passes, record, report); sonnet / high by default, a haiku is raised to sonnet and the reply says so. A kind-review thread
  cannot report `done` unless a signed `lean_review` record of the full level exists for the sha it prepared; the mod appends the evidence
  (record sha, level, passes, per-pass verdicts, findings by severity) from the store to the report itself
  (`reviewkind.ts`, `reviewevidence.ts`; the gate runs in `register.tsx` before `lean_report`).
- **External review.** `lean_review prepare` takes `ref` (a PR number or URL, a branch, a tag or a sha of the project's origin) and reads it
  read-only: the mod fetches the ref and the base into its own scratch repository and never touches the user's tree or refs.
  `record` with `mode: "external"` is never green and says it never counts for the push gate (`reviewext.ts`; skill section "External review").
  The record now also keeps `level`, `verdicts` and `counts` (display data, not signed).
- **Direct calls.** `/lean-agent:review <pr|branch|sha|url> [base]` on the desk starts the review thread, in a thread it reviews the
  worktree as before (the skill is offered to both roles, body by role). `/lean-agent:list` lists threads (`/lean-agent:threads` stays as an
  alias). `handover`, `rules-pr` and `review-learn` are offered on the desk too (they route to a thread); `stats`, `doctor`, `budget` and
  `scripts` got an argument-hint. The skills contract checks that every desk skill and command has a description and an argument-hint, and
  understands `## Desk` / `## Thread` sections.
- **Coaching tips.** `hooks/intents.ts` is a table (regex -> command + example); when what the user typed to the desk matches, the turn gets one
  line to add to the reply ("Tip: do this directly with /lean-agent:review <pr>"): at most once per command per day, silent for 7 days after
  the user used that command directly, one per turn, desk only, config `tips` (default on, `false` switches it off). The table decides,
  never a model, and a tip never blocks anything.
- **Dismiss.** `lean_thread dismiss tN` and a two-press **Dismiss** button on a blocked card record in `history.jsonl` that the user
  acknowledged that blocked report: the notice and the blocked badge go until a NEWER blocked report arrives; the report stays in the inbox.

- **Refusals and missing tools are feedback.** Every refusal path of this release writes ONE record through ONE helper (`feedback.ts`
  `logRefusal`): role (desk, thread, worker), rule id, short text, running version, into the file the feedback export reads. Rule ids:
  `desk-routing`, `thread-orchestrate` (own edit, read, grep), `worker-step-budget`, `brief-too-long`, `why-sonnet-missing`, `job-missing`,
  `worker-slots`, `worker-spawn`, `retry-limit`, `allow-mcp-missing`, `allow-mcp-other-server`, `allow-mcp-write-tool`, `run-refused`
  (`lean_run`), `action-unknown-kind`, `result-trimmed` (a worker result cut to its schema: one row each, counted), `auto-restart-loop`,
  `review-report-gate`, `external-review-refused`; the older guard refusals keep their pattern name as the rule. The export lists them as
  `(xN) [agent] rule: text (version)` under "Guard refusals since the last export".
- **Missing tools** (kind `missing-tool`, same file, `logMissingTool`): a tool call that fails because the tool is not available to that
  session or worker (the engine's "no such tool" / "server not connected" answer, matched narrowly: a failing test is never one), and a
  worker's `split:` / `missing:` / `refused:` answer lines. Recorded with role, tool or server (`mcp <server>`), job type and a count. The feedback
  export gets a "Missing tools since the last export" section next to "Guard refusals" (grouped, counts, anonymised) and `lean_doctor refusals`
  lists both. Specs: one per path, each checking that it lands in the export (`refusalrecord.test.ts`, `autorestart.test.ts`).

### Changed

- **Rule text diet** (always-loaded guides, one short line per rule, no history or rationale, nothing the guard already enforces except
  the name of the right tool; every rule kept, the contract check's required sentences unchanged). Tokens are chars / 4 from
  `lean_doctor overhead`'s script:

  | text | before | after | change |
  |---|---:|---:|---:|
  | `templates/front-desk.md` (the desk's guide) | 3222 | 1056 | -67% |
  | `templates/thread.md` (every thread's guide) | 2679 | 1567 | -42% |
  | `skills/thread/SKILL.md` (the desk's thread skill) | 4683 | 1352 | -71% |
  | desk guide in all (template + thread skill) | 7905 | 2408 | -70% |

  The new model is stated once: the desk routes only; a thread orchestrates only; every read, search or edit is one single-step job for a
  small worker (haiku by default, `why-sonnet:`, `job:` line, `allow-edit:` / `allow-cmd:` / `allow-mcp:` grants); tests and builds go
  through `lean_run`; the store is the memory (state snapshot, automatic restart, `find` / `ask` / `report`). The thread skill gets its
  `argument-hint`, so the contract no longer exempts it.
- **Approvals of the five write kinds go through the desk** (this reverses 1.0.14's "answered in the thread's own session" for those
  kinds only; no hook carries a decision, the mod performs the approved action itself). Everything else a permission check denies is
  still answered in the thread's own session (`approval`, Open tN). The thread guide tells a thread to use `action` instead of trying the
  write; the desk guide and the thread skill describe the flow; the skills contract checks the wording and that only the question hook
  and the pane's press write a human answer.
- A blocked thread that carries an `action` request shows the request's card, not the generic "tN is blocked" row on top of it.
- Not built, on purpose: any allow rule in a settings file to get past the classifier, and any widening of the guard for a command that
  writes or runs a program. Not covered: a PR thread's status change (fixed / closed) after a reply (reported above). Not run live: the
  user's answer is read from the engine's typed `AskUserQuestion` result; if a real result does not carry it the desk says so and the
  pane's Approve / Deny is the decision.

- **Pane header.** "lean-agent is not set up" and the Set up button show only when the setup itself is missing (desk folder, trust, model
  line, folder access, opener, launch agent, 1.0 state). What else the doctor found shows as "Doctor: N findings (F fix, I info)" with a
  Run fix button when something needs a fix.

- **The 1.0.15 changes are wired together.** The handover includes the preflight pack (`setPreflight(preflightFor)`: the thread's registered
  worktree, else its project folder); the thread settings writer writes `leantools.ts` `threadSettings()` (deny list for built-ins a thread
  never calls, the engine's switches in `env`) and `lean_doctor fix` merges `deskSettings()` into the desk's settings; the desk pane shows the
  plan window line under the header (`windowLine`); the orchestrate rules of a thread allow `lean_thread find` / `ask` / `report` / `dismiss`,
  `lean_run`, `lean_review`, the review skill's read-only git and reviewer passes (no brief limit, no `why-sonnet:`), and an MCP reader worker
  with an `allow-mcp:` grant. The execution model is off in the shared test host unless a spec opts in (`fakeHost(on, { orchestrate: true })`).

### Fixed

- **Final review of the 1.0.15 diff** (five single-focus read-only reviews; each claim checked in the code first):
  - Desk actions: an Approve counts only for the canonical question (text, option labels and descriptions, order, no multiSelect), not for
    any text that merely contains the request; zero-width and bidi characters are refused in a request; the "used" mark is written before
    the send and cleared only by a definite failure (a crash or timeout mid-send never allows a second send); the pane offers no Approve for
    a text it cannot show in full (the desk's question shows all of it).
  - Execution model: a thread's own Edit / Write / Read / Grep / search inside lean-agent's state no longer reaches the project worktrees,
    `config.json`, `projects.json`, grants or review records; `lean_run` ends after 10 minutes and is refused to a worker; a worker slot
    is freed when recording its grants fails.
  - Automatic restart: one tick at a time, no restart of a finished thread. `lean_thread ask` starts its fresh session with no tools, no MCP,
    no skills, no saved session and a budget.
  - Review gate and push: the external-review scratch repository runs git with its own hooks, fsmonitor and ssh command overridden; an
    ambiguity (several unregistered worktrees at the sha) is never settled by taking over a closed owner's worktree.
  - Export: a worker's own words are no longer exported (only `split` / `missing` / `refused`); a refused external review logs a fixed
    text; MCP server names that are not well-known public ones are masked.

- The desk's `push` and `lean_worktree register` take over a worktree registered to a closed thread (or a thread that no longer exists): the
  registry entry moves to the pushing/registering thread (`adopted: true`, former owner in `from`), written only after the push's gates hold,
  logged in the thread's history and said in the reply; a worktree of an open, parked or closing thread is refused with the owner and its
  state named. Doctor gets an info row for worktrees owned by closed threads.

- A type error in `reviewext.ts` (the ref narrowed to `never` after the `refOk` guard) that the validator reported as a warning.

### Removed

- Built-in tools the desk can never call and tools a thread never calls are no longer in their tool lists (`permissions.deny` in the folder
  settings, `hooks/leantools.ts`): fewer tool schemas in every request. Connectors and MCP servers of a thread's project are never denied.

## 1.0.14

### Added
- **Thread status is the truth.** "Running" is what `claude agents --json --all` says, not a recorded flag. `lean_thread list`, the pane
  cards, the thread pane and the send / wake replies show running | idle (N unread queued) | stuck (unread for `threads.stuckMinutes`,
  default 10, no tool call or inbox read) | done / parked. A `send` to an idle session wakes it (within 30 s of a wake it only queues
  and says "session idle: wake or restart it"); a `send` to a stuck one queues and says "stuck: wake or restart it"; neither is ever
  called "running". `wake` replaces a stuck session whose turn ended and wakes an idle one even with nothing queued;
  a session that is still working is never stopped by send, wake or resume (only `restart` replaces it). A `[working]` report of a
  session that is not running is marked stale, and a start that ended its turn without a tool call is reported loudly ("started, but it
  ended its turn at once: wake it with the task"). See [README](README.md#thread-sessions-what-running-means-wake-names-leftovers).
- **Session names**: every fresh start and restart is named `tN · title` (with "(2)", "(3)" after restarts) and the name is read back
  from `claude agents`. Claude Code has no command to rename a background session, so an old one is left (the doctor row says so).
  A restart or fresh start says what the new session costs ("handover about N tokens, ~$X first turn, estimate").
- **Thread context limit, restart at turn end.** Config `threadTokens` (default 120000). The thread's own mod records its context size
  after every turn in `threads/tN/context.json`. When the next `send`, `wake`, `resume` or chaser message finds an idle or done session
  over the limit, a NEW session starts with the handover instead of a resume ("context was 142k (limit 120k): started a new session ...
  ~$0.05 first turn, estimate"). A working session is never touched; a session with no size of its own counts as under the limit.
  New module `hooks/threadcontext.ts`. See [README](README.md#thread-context-limit-and-keep-mode).
- **Context in the pane and the list**: `ctx 108k/120k` on the card, the thread pane and `lean_thread list` (dim, yellow above
  `threadWarnTokens`, default 100000 or 83% of the limit, red over the limit; `ctx unknown` when nothing is recorded). The card's
  status line is one line: state word, today's cost badge, ctx, agents N/cap, branch, review verdict.
- **Keep mode** (opt-in): `keep: true` on `lean_thread new` / `start`, `lean_thread keep tN on|off`, a "Keep session" choice on the
  new-thread form. A thread in keep mode that reported done is resumed for follow-ups until its context passes the limit, then the
  restart applies. The desk's tick does not finish a thread in keep mode.
- **Review cost: two levels and an expected cost.** `lean_review prepare` takes `level`: `light` (the default) is ONE sonnet pass on
  correctness, behaviour and reuse and never records green; `full` is the strict review (every pass, two runs for a high-risk diff)
  the push gate needs, asked for only before "ready to push". The level a sha was prepared at is kept in the mod's store, so a light
  pass cannot be recorded green by leaving the level out. `level` and `worktree` are in the registered tool's schema, so a thread can
  ask for `full`. `prepare` prints `expected review cost ~$1.20 (2 passes, sonnet; ...)`: the median of this project's earlier reviewer
  passes in the ledger, else a stated default of $1.50 a pass. New modules `reviewcost.ts`, `reviewexclude.ts`.
- **Generated files are left out of a review**: out of the file lists, the risk, the line count and the diff the reviewer reads (it gets
  `':(exclude,literal)path'` pathspecs; a change that edits `.gitattributes` cannot mark its own files). Files marked
  `linguist-generated`, `*.snap`, golden / fixtures / `__snapshots__` paths, lockfiles, minified bundles and `config.json`
  `review.exclude` globs; the prepare text says how many files and lines. The prompt carries the thread's registered worktree
  (`git -C <worktree> ...`) and the `allow-cmd:` line for it.
- **Readers and the reviewer run more read-only commands**: unquoted globs whose every match is inside the allowed folders,
  `2>/dev/null`, `rg`/`grep` with no path (cwd inside the roots), and `sort` (no `-o`), `uniq` (one operand), `cut`, `tr`, `nl`.
  `xargs`, `cd`, any other redirect, `;`, `&&`, `$(...)` and paths outside the roots stay refused, and so does a word that mixes a
  quoted and an unquoted glob character (the shell reads the quoted one literally).
- **Budget alerts by default** (`config.json` `budget.daily` 25 USD and `budget.threadDaily` 20 USD, `"off"` allowed): a desk notice and
  a toast at 50% and 80% of the daily budget (once per day per level; today's spend, the top 3 threads and their models) and when one
  thread passes its daily alert; the chaser asks a stale expensive thread what the spend bought. The thread cards show today's cost
  with a `!` when it is over the alert (`threadCostsToday` / `costBadge`, stats.ts).
- **`lean_script record-audit`** (name, sha, verdict adopt|adapt|reject, network / deletes / secrets / generalises, reads, writes,
  hardcoded, changes, reason) for the audit thread or the thread that started the auditor: checked like an auditor's reply (stored
  sha, every flag answered, the mod's own rules on top) and only after the mod saw an auditor call with the exact brief for that text
  go through. A verdict passed on this way never adopts by itself.
- **Restart desk remembers the desk it replaced and keeps asking you to archive it.** No engine call closes a session, and the desk is a
  Desktop session that `claude rm` / `claude stop` (background sessions) are not assumed to reach. The restart records the old desk's
  id and title (`desk/old-desk.json`) before the new desk opens; the new desk's first notice, then once per desk turn, and the doctor
  name it and say "archive it in the Claude app (right-click, Archive)" until `claude agents --json --all` no longer lists it as an
  active row (also ends 7 days after the restart). A desk session never listed there cannot be checked: the reminder ends 24 h after
  the restart, or at once with `lean_doctor dismiss-old-desk`. `claude rm <id>` (no flags) is tried only when that exact id is listed
  as a background-kind session that is not working and runs in the desk folder; the result is logged. Never the new desk, never
  `--discard-unpushed` / `--force-remove-worktree`, never a stop of the app or a service.
- New doctor row "stale thread sessions" (`hooks/threadsessions.ts`); `doctor fix` removes them the way a restart does.

### Changed
- **Approvals are answered in the thread's own session.** The desk is told that an approval of a thread's denied action is answered in
  the thread's session (the pane's Open tN), never asked with AskUserQuestion and never relayed with `send`: a relayed yes does not
  satisfy the permission check. A thread no longer reports `blocked` with an `approval` for something it decides itself (a subagent
  cap, a model choice). The honest limit: no hook can carry a desk yes past a classifier denial. `classic.PermissionRequest` only
  answers an ask that goes to a person, and in auto mode what the classifier refuses is a verdict, not an ask; `classic.PermissionDenied`
  can only let the model retry the same call through the same check; a hook could wait minutes for the user's answer, but that changes
  nothing. So the planned grant flow (signed single-use grants) was not built. An expensive model (the pane's Approve) and a push
  (`approve-push`) are unchanged. (Read from the engine's plugin-authoring typings; not run against a live auto-mode session.)
- **Restart, wake and the handover put the task first**: "Resume the work now (task: ...). Answer status requests with a short
  lean_report as a side effect, never as the whole turn." A status request mid-work gets a one-line report without ending the turn.
- A done thread's next message says "new session (not in keep mode)"; a resume says the context size and the estimated cached re-read
  cost when the size is known.
- The thread guide: light review at intermediate checkpoints and `level: "full"` only before "ready to push"; a worker whose edit is
  refused for a path outside its `allow-edit` grant stops and reports that exact path. The thread and desk guides explain the context
  limit, the pane warning and keep mode.
- Doctor: "the desk spent $X on opus today" counts only spend after lean-agent pinned the model (earlier spend today is a note), and
  "opus is N% of spend" is a FIX only while a thread is on opus now, naming only those threads; otherwise a note.
- `decide adopt` with no stored verdict takes the audit thread's last report with a `LEAN-AUDIT` line for that text instead of "was
  never audited" (logged); a network flag still needs your explicit adopt. `audit` says "Audit started; verdict not recorded yet",
  `show` says "audited, waiting for the verdict", and the desk starts only one audit thread per script text.
- The thread `CLAUDE.md` no longer keeps a stale `model:` line after a model change (regenerated at every fresh start) and says that
  tools starting the shell in the worktree are fine while the thread itself never `cd`s.

### Fixed
- **A stale "needs your yes" card no longer stays after the thread carried on.** The card now exists only while the thread is really
  blocked: the session is not working, and it has made no tool call since it reported (the mod notes the first one, `approvals.ts`);
  the generic "tN is blocked" row, its toast and the red state word end with it. Limits: any later tool call of the thread's main loop
  counts, so a desk wake or chaser message that makes a blocked thread call a tool also ends the card (the thread's own report is then
  what is left); the notes live in the mod store, shared between a thread's session and the desk, but this was not run live. The thread
  detail does not know the usage-limit pause, so a paused thread keeps its card in the pane and loses it in the detail.
- **"Open tN" opened a new desk.** A session started in a thread's folder is that thread, whatever its session id: the role is decided
  by the folder first (the desk folder is the desk, `~/.lean-agent/threads/tN` is thread tN) and by the session id second; an unknown
  id in a thread folder never becomes a desk and is recorded in the thread's `sids`. (A session id that another open thread holds still
  wins over a thread folder.) This is the part that could be fixed without running the app.
- **"Open tN" no longer implies the right session opened.** After the link is handed to the system opener the reply says: if a new
  desk opened instead, close it; the thread's session is in the app's session list as `tN · title`; `claude attach <id>` reaches it
  from a terminal. README Troubleshooting has the checks to run on a Mac (not verified that the app resolves a `claude --bg` id).
- **A script audit's verdict is no longer lost when the auditor ran in the background.** The mod recorded the verdict only from the
  auditor's own Agent reply, which a background call does not have. A verdict passed with `record-audit` never adopts by itself (an
  `adopt` waits for your Adopt / Reject; adapt and reject take effect).

### Removed
- **Superseded thread sessions**: after a fresh session replaces an old one, the old one is removed from the app's list with
  `claude rm <old id>` (never `--discard-unpushed`, never `--force-remove-worktree`, never a live or working process, never the new
  session; a refusal is logged and left). Config `threads.removeOld` (default true) turns that off.
- The desk no longer asks an approval of a thread's denied action with AskUserQuestion, and "running" is no longer claimed from a recorded flag.

## 1.0.13

### Fixed
- **A restart, start or resume that names no model no longer waits for approval of an opus the thread was only recorded on.** It starts
  on sonnet and the reply says so ("tN was recorded on opus; started on sonnet"); an opus you approved for the thread is still kept, and
  a call that names opus is still held for your Approve. `restart` of a parked thread reopens it in the same step; a resume of a
  session recorded on an unapproved opus starts a new session on sonnet (a resume cannot change a saved model).
- **A subagent cap in your own CLAUDE.md no longer stops the review.** Reviewer passes and the second-opinion reader are exempt from any
  subagent cap, and the review skill, the thread guide and the prepare text now say so. The push gate's refusal says how many passes
  are still missing and over which commits; `lean_thread list` and the pane card show "agents 3/4" when `agents.cap` is set.
- Handovers and docs said `lean_thread threads`; the action is `list`.

## 1.0.12

### Added
- **Expensive models need your approval, and only your press in the pane gives it** ([README: Expensive models](README.md#agents)). Opus
  or anything that is not haiku or sonnet (a deny-by-default test: fable and unknown names count) is never chosen by a session. A
  `lean_thread new|start|reopen|restart|resume` that asks for one, with a `reason` (required), does not start the thread: the request
  (thread, model, effort, reason) is a card in "Needs you" with **Approve** and **Deny** (two presses each) and **Start on sonnet
  instead**; the reply tells the desk to ask you to press Approve. Inside sessions the guard (`tool.call`) refuses an Agent call to
  `lean-agent:worker-opus` or to an agent whose model resolves to an expensive one (plugin, project and user agent files), an Agent
  `model` override to one, a Bash `claude ... --model <x>` / `-m <x>` / `ANTHROPIC_MODEL=<x> claude` started by a thread, a worker or the
  desk, and a `lean_compare` on one ("opus needs the user's approval: report it and stop"; the refusal is also a card to approve or deny).
  An approval is signed (HMAC with the review key in the mod's own store), for one thread (or the desk) and one model family, ends when
  the thread closes and after 24 h at most, and is logged in the thread's `history.jsonl` with the time and what was approved; no
  `lean_thread` / `lean_doctor` / `lean_script` action, no `config.json` value and no message can create one (a source check in
  `skills-contract.test.sh` keeps `grantModelApproval` to the pane's one Approve press). A resume, wake or send of an older thread whose
  recorded model is expensive waits for the same press (its messages stay queued, nothing is stopped). New module `hooks/expensive.ts`.
- **Two independent sonnet reviewer passes for a high-risk diff, merged like 0.45's `review --runs 2`.** `lean_review prepare` prints
  `reviewer: sonnet x2 (risk: ...)`; the thread runs two separate reviewer Agent calls and passes both JSON blocks to `record` as
  `reviews: [a, b]` (or to the new `merge` action, whose block is accepted unchanged as `review`; its digest is kept in the mod's store,
  so a hand-written `runs: 2` is one pass). Findings are matched by category, file and wording, marked `[2/2]` when both runs found them
  and `[1/2]` otherwise, and the union counts. A high-risk diff with one block, or two identical blocks, is never green. New module
  `hooks/reviewmerge.ts`.
- **`lean_doctor stats` shows the opus share** of the window's spend with the threads that run on opus, and `lean_doctor check` has a FIX
  row when opus is over 40 % of the last 7 days' spend ("opus is 64% of spend: threads t1, t3 run on opus").
- **A red "Needs you" row** when the app started the desk on an expensive model and the mod could not switch it to sonnet / high.
- **`lean_review` `learn` follow-ups.** (1) A checklist line may be `{text, area}`: a line about ONE area's commands or layout is not stored,
  the answer returns it under "NOT stored ... run the learn skill with --area <area>" (the tool never writes a rule file: the rule caps
  and the scripts block stay the learn skill's), a line a reviewer would check in any change stays a plain string and goes to the store;
  the review-learn skill has the one-line test. An area that is not a folder or rule name is refused. (2) `learn` runs the helper
  existence check of `lessons-verify` (one shared function) before it adds a helper and refuses one whose path and symbol it cannot find,
  naming it ("refused helper X (path): path ... and symbol ... not found on HEAD"); the other helpers are added; with no repo or no commit
  the helpers are added and the answer says they were not checked. (3) The answer ends with what the last `prs` fetch dropped (the owner's
  own comments, system threads, deleted comments, approvals, typo fixes) next to its own result, for twelve hours after the fetch.
- **One PR-comment fetch for GitHub and Azure DevOps, shared by the `pr` and `review-learn` skills** (`hooks/prhost.ts`, `lean_review`
  action `prs`: `project`, `pr` or `last` (default 10, at most 30), `base`, `repo`). `review-learn` was GitHub-only (`gh api user`); an
  Azure DevOps project (origin on `dev.azure.com`, `*.visualstudio.com`, or the ssh forms) got nothing. The host now comes from the origin
  URL, like the `pr` skill: github.com uses `gh` (owner = `gh api user --jq .login`, the last merged PRs, `gh pr view --json
  reviews,comments` and the inline comments); Azure DevOps uses `az` (owner = `az account show --query user.name`; `az repos pr list
  --status completed --top N --target-branch <base>`, then other targets when fewer than N; the threads from the REST endpoint
  `.../pullRequests/<n>/threads` with a bearer token from `az account get-access-token --resource
  499b84ac-1321-427f-aa17-267ca6975798`, handed to curl on stdin, kept out of every argument list, scrubbed from every error and never
  printed; never a PAT). A script drops what is never a lesson and counts each kind: the owner's own comments, system threads (the
  `CodeReviewThreadType` property: votes, policy results, ref updates, reviewer changes, and comments with `commentType: system`), deleted
  threads and comments, bare approvals and typo fixes; an Azure thread's status (active, fixed, wontFix, closed, byDesign) stays with its
  comments, replies are marked. The `comments` step of the `pr` skill uses the same call, so the two cannot drift. GitHub reads the
  inline comments with gh's own `{owner}/{repo}` placeholders (a fork, or an Enterprise host gh is logged in to, reads the repo the PRs
  are in; an origin host that is neither github.com nor Azure is tried through `gh repo view` before it is refused), joins paginated pages
  by scanning (a `[1] [2]` inside a comment is left alone), and the Azure thread read uses plain `curl -f` (no curl 7.76 option). Only a
  fetch of the last N PRs is remembered for `learn`'s report; a look at one PR does not replace it. Direct sends to a desk that is not
  recorded and not live remember the miss for a minute instead of running `claude agents` for every report.
- **A thread says which lean-agent code it runs, and the desk shows it when that is not the installed one.** A thread restarted from the
  pane while 1.0.11 was installed loaded the review skill from the cached 1.0.9 folder, its `lean_review` only took 1.0.9's fields, its
  refusals said "(lean-agent 1.0.9)", and nothing told the desk: `thread.json` `version` is the version the DESK saw installed when it
  started the session, not what the session loaded. Now the thread's own mod writes `running` (`version`, `sid`, `at`) into `thread.json`
  at its session start (once per session; a desk save keeps it; the record of an older session is ignored). `lean_thread` `list` adds
  `running 1.0.9, installed 1.0.11` to a thread's line when they differ (and `codeVersion` / `skew` to its data); a start, restart or
  reopen waits up to 6 s for the new session's report and adds the same words and "ask it for nothing the running version lacks" to
  its reply. A session on code older than this feature never reports, which is exactly the stale-plugin case: after the wait the reply
  says "tN has not reported which lean-agent version it runs ... ask it for nothing newer than it can do", and `threads` shows "version
  unreported" for a live session a minute after its start; `resume` trusts what the session reported (a session that really runs older code is replaced by a fresh one, not resumed);
  the doctor has a `FIX thread tN running X, installed Y` row per skewed thread (a newer, dev copy is a note) with the cause and what the
  user can do. The desk guide says not to ask such a thread for features its version lacks and to restart it once the cause is fixed
  (and never to restart a service itself). Finding (README "Troubleshooting"): lean-agent causes none of it: a thread's `settings.json`
  only switches other plugins off (no `enabledPlugins` pin on lean-agent, no `--plugin-dir`), and the plugin cache keeps every installed
  version's folder. The most likely cause is the background service behind `claude --bg`, which keeps the plugin state it loaded at its
  own start and hands it to every session it starts until it is restarted (`claude plugin update` itself says "restart required to
  apply"). Established from the code and the CLI help, not reproduced. The doctor row tells the user to quit and reopen the Claude app
  when no thread is working, then restart the thread; lean-agent never restarts a service itself.
- **A subagent cap that leaves room for the review.** `config.json` `agents.cap` (a whole number; absent or 0 = lean-agent sets none) is
  the most subagents a thread's own loop may start in one session (the session id in thread.json; a restart counts from zero again,
  the count is `threads/<tN>/subagents.json`). Reviewer passes (`lean-agent:reviewer`, up to 6 per session: two independent runs of up to
  three passes fit) and the review's second-opinion reader (a `lean-agent:reader-haiku|sonnet` whose prompt has the line `review:
  second-opinion`, up to 2) are not counted and never refused by the cap; past those numbers they count like any subagent, so the marker
  cannot dodge the cap. A thread that spent its cap on traces used to have room for one reviewer pass; the review skill now says how the
  cap applies (a cap in the user's own CLAUDE.md is read the same way) and tells the thread to put the marker line on the second-opinion
  reader only.

### Changed
- **MODEL POLICY (cost data: by model opus $93.78, sonnet $26.79, haiku $0.75; reviewer agents in threads $13.89 of that).**
  - **The desk is pinned to sonnet / high again; the 1.0.10 opus pin is reverted.** `lean_doctor fix` replaces the opus pin that 1.0.10 and
    1.0.11 wrote (the row says "1.0.10 and 1.0.11 pinned opus; the desk is on sonnet again"); a `desk.model` / `desk.effort` the user set in
    `config.json` still wins. At a desk session start the model-set path switches an opus (or fable) desk to sonnet / high; the doctor rows,
    the desk template, the thread skill and the README say the same.
  - **The reviewer is always sonnet** (`hooks/reviewtool.ts` prepare no longer picks opus by risk; the same risk classifier now decides
    one or two runs). Opus reviews only when `config.json` `review.model` is `opus` or the brief explicitly asks AND the user approved it for
    that thread in the pane; otherwise sonnet runs and a request waits in "Needs you".
  - **`worker-opus` stays available but is never the default**: its description and the worker selection text say "only when the user
    asks", and the guard refuses it without the user's approval for the thread.
  - The new-thread form keeps sonnet as the default; picking opus shows a note and a Reason field, and Start files the request.
- **Subagent effort: `worker-sonnet` and `worker-opus` run at effort medium (was high).** A worker does one briefed task, so the reasoning
  budget is spent where the task is chosen and checked, in the thread. Unchanged: `reviewer` and `auditor` high, `reader-sonnet` medium, the
  haiku agents, `reader-haiku` and the explorer low, threads and the desk sonnet / high. Nothing in the doctor, `stats` or the
  specs read an agent's effort, so only the two agent files and the README line changed.
- **The desk pane is a dashboard, not a list** ([README: The pane](README.md#the-pane)). A header with the model/effort chip, the desk's
  context as a bar against `deskTokens` (yellow from 80 %, red from 100 %, **Restart desk** beside it from 80 %), today's and the 7-day
  spend, and the version and refresh time small and dim; the one-time "lean-agent set the model" line is drawn once, then the chip says
  so. **Needs you (N)** comes first and only when something waits: approvals (the 1.0.10 **Open tN** rows), unanswered thread questions,
  reports ready to push (sha, branch, review green, "ask the desk to push", no push button), blocked threads, scripts waiting for
  Adopt / Reject, the desk over its limit; each is a card with its button. Every open thread is a bordered card coloured by state: id
  and the whole title (wrapped, not cut), the state as ONE word (no more `[running]` next to `busy`), model/effort, branch, the review
  verdict from the signed review record of the commit the reports name (`review green` / `review not green` / `no review`), today's
  cost, the last report on one line, and **Open** (the thread's detail pane), **Resume** / **Start**, **Restart**, **Close**.
- **The inbox replaces the flat Answers list**: grouped by thread, unread first, at most the last 5 read rows per thread ("show all"
  for more), read rows older than 7 days archived (hidden in the pane, kept in `inbox.jsonl`), **ack all** stays. Closed threads stay
  folded with their count; Projects and Scripts are one folded **More** section; Goals shows only when there are some.
- **Footer actions**: **New thread**, **Feedback export** (the `/lean-agent-feedback` export, from the pane) and **Setup / repair**.
  **Restart desk** is in the header (from 80 % of the limit), on the "desk over its limit" card and, always, in the footer (the same two-press
  confirm; the pane's **Open** and **New thread** buttons open the real thread pane and new-thread form).
- **A minimized widget** (`placement: "widget"`, Claude desktop) draws a glance only, with no button: running and blocked threads,
  how many need you, desk context in percent, today's spend. A narrow body (under 50 columns) gets shorter rows and wrapping buttons.

### Fixed
- **Desk push with `pr` now works on Azure DevOps.** The PR host is picked from the push remote's URL (as the `pr` skill does):
  GitHub keeps `gh pr create`; `dev.azure.com/<org>/<project>/_git/<repo>`, the old `<org>.visualstudio.com` form and both ssh forms
  open the PR with `az repos pr create --org https://dev.azure.com/<org> --project .. --repository .. --source-branch .. --target-branch ..`
  (argv, no shell; `az` is found on PATH or in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`; it uses the user's `az login`, never a
  token) and the PR link is read from its JSON. When `az` is missing or fails, the reply gives the create-PR link
  (`.../_git/<repo>/pullrequestcreate?sourceRef=<branch>&targetRef=<base>`, URL-encoded) and says "az repos pr create needs az + az login"
  instead of advising to install `gh`. An already open PR is found with `az repos pr list` and reported as open.
- **An unregistered worktree no longer blocks the desk's push.** A thread that made its worktree with plain `git worktree add` got
  "tN has no registered worktree". The push now adopts it when it is a linked worktree of the project's own repository (`git worktree list`),
  on a branch, with HEAD equal to the approved sha, and no registry entry (of any thread) has it; it is registered for the thread
  (`adopted`) and every other gate (branch, review, approval) still applies. Several candidates are named, never guessed.
- **A taken registry key no longer fails silently** ("The registry has no free slot for this path"). New `lean_worktree` tool for threads
  (`register`, `list`; `hooks/worktreereg.ts`) replaces hand-editing `worktrees.json`: a key whose recorded path is gone or no longer a
  worktree is replaced; a key held by another live worktree gets a suffixed key (`<project>/<branch>~2`); the same worktree of another
  thread, a damaged file and a failed write are refusals that say why. The review skill's ready-to-push step registers first.
- **A tracked, team-shared `CLAUDE.md` is no "memory file" to trim.** `compare` marks every memory file tracked or untracked
  (`git ls-files` in its folder, shown as `(tracked)` / `(untracked)` in the report); a tracked one gets "team file: trimming needs a PR
  in the repo", no `learn --gaps` advice. `lean_rules` `record` now refuses a rule whose lines already appear in an always-loaded file
  (the repo's `CLAUDE.md`, tracked or not, `.claude/CLAUDE.md`, `CLAUDE.local.md`, the user's `~/.claude/CLAUDE.md`; it names the lines,
  and `covered_by` is the way out when nothing else is left), and `lean_rules` `check` reports such lines (the rule would load them twice).
- **The feedback export leaked branch names, a colleague's first name and the OS build.** Blocked-thread lines kept "Branch
  infra/<words>", a branch inside a registry key and a worktree path, and "did not post the reply to <Name>"; the environment text kept
  "Darwin 25.6.0". Now a branch name is masked after the word branch/Branch, in worktree folders (`.../worktrees/<project>/<folder>`),
  in registry keys, and wherever the worktree registry's own branches appear (checked first, so a branch that holds a project's name
  is still masked as a branch); a first segment that is a branch type (`bugfix/`, `feature/`, `infra/`, `release/` ...) stays, the
  rest becomes `<branch>`, any other first segment is masked too (it may be a person), and default branches are left. A capitalised
  word after "reply to", "asked by", "from" or "to" becomes `<name>` unless it is a product or common word. "Darwin 25.6.0" becomes
  "Darwin" (also Linux, Windows_NT, macOS). The final check refuses to write the file when a known branch, a branch after the word
  "branch", an unmasked worktree folder, a name after "reply to" / "asked by" or an OS build survives.
- **Push and registry hardening (from the strict review of the above).** A worktree is the project's by its git common dir, not by the
  folder it sits in, so one made with `git worktree add ../x` keeps working on the second push after it was adopted or registered (the
  main checkout itself is refused); an adopted worktree gets the project's own `guards.push-deny` list; adoption happens only when the
  thread has no live registered worktree and the registry is written only once the review and the approval hold (a refused push changes
  nothing); another thread's worktree is never taken over under a new key, and a shared one keeps its owner while the newcomer gets its
  own key; `prune` only drops what it saw stale. On Azure DevOps a PR title or body that starts with `@` is padded so `az` never reads it
  as a file, `@` is no part of a project or repository name, and a URL such as `https://host#@dev.azure.com/..` is not Azure DevOps. The
  export keeps tool names (Read, Bash ...) after "from" / "to", keeps the file inside a worktree folder, and masks `branch (x/y)` and
  comma lists of branches. `compare` also reads the memory file's path from the source column when that is where `/context` puts it.
- **Doctor:** a stale registry entry (folder gone, or git says it is no worktree) is a FIX row and `fix` prunes it; a git that does not
  answer never makes an entry stale. The desk's spend on the model the app started it on is an info note ("the app started the desk on
  <model>; lean-agent switched it to opus"), not FIX, once the pin switched the session (`desk/model-set.json`, verified switches only,
  today only, not when a later session could not be set).

- **The review skill's `allow-cmd` grants work from the thread folder.** The thread's session folder is not a repository, so the grants
  `git diff <base>...<sha>`, `git log ...`, `git show <sha>` and `git merge-base ...` failed with "not a git repository" there. The skill
  now grants them as `git -C <worktree> diff|log|show|merge-base ...`. Grant matching in the guard compares word by word: spacing, quotes,
  `--no-pager` and the spelling of the `-C` path (`/w/`, `/w/../w`) no longer decide, a grant for one checkout is never one for another,
  and a command with a pipe, redirect or substitution still never rides on a grant. `git merge-base` (read-only) is now built in for the
  readers and the reviewer, like `diff`, `log`, `show`, `status` and `rev-parse`.
- **An auditor's verdict is recorded even when the thread asked for the background.** An `lean-agent:auditor` Agent call with
  `run_in_background: true` returned "Async agent launched" at once and its `LEAN-AUDIT` line arrived later in a hand-back that no hook
  records, so the script stayed unaudited. The thread's `tool.call` hook now hands such a call on with `run_in_background: false` (other
  agent types keep their request) and tells the thread; if an engine ignores the switch and the reply is still "Async agent launched",
  the thread is told no verdict was recorded and to run the audit again in the foreground.
- **A thread's direct report finds the desk again after a desk restart.** A report refused with "no live session on this machine has
  id <uuid>" (the desk had restarted, the thread still held the old id in `desk.json`) fell back to the inbox and kept sending to the dead
  id. The send now looks up the desk's live session (`claude agents --json`, the session in the desk folder, the newest when several)
  when it is refused or when no id is recorded, writes it to `desk.json` for every thread, and sends once more; the result line says
  "the desk had a new session". No live desk session = the refusal stands and the inbox has the row, as before.
- **With `attribution` off a thread no longer follows Claude Code's own "end commits with Co-Authored-By / Claude-Session" reminder.**
  The reminder comes from the engine's attribution setting, which a thread's CLAUDE.md ("no trailers") could not outvote. The thread's
  `.claude/settings.json` now carries `attribution: {commit: "", pr: "", sessionUrl: false}` (empty text hides the trailer and the
  PR line, `sessionUrl: false` drops the `Claude-Session` link) and the deprecated `includeCoAuthoredBy: false` for an older engine,
  written at every start and restart; nothing is set when config.json `attribution` is on. The CLAUDE.md line also names the reminder it
  overrides ("Attribution for git commits and pull requests") for an engine that ignores the settings.
- **A restart brief says where the full text of a cut report is.** Earlier reports in the handover are cut to 700 characters (the newest
  is whole up to 20,000) and used to end in "..." with nothing to follow. A cut line now ends in `(cut: full text in
  <home>/.lean-agent/desk/reports/<ts>-<thread>-<kind>.md)`; the handover writes that file when the desk never did (a short report, or
  one pruned after 30 days), never overwrites one that exists, and names the inbox row instead when a file cannot be written.
- **The read-only agents no longer open with a refused `cd <dir> && cat ...`.** `reader-sonnet`, `reader-haiku` and `explorer` now say up
  front "absolute paths only, never `cd`" (use `/abs/path/file` or `git -C /abs/repo ...`); the skills contract check fails when one of
  them loses the sentence.
- **Type warnings.** `claude plugin validate` no longer reports the implicit-`any` warnings of the pane specs, and the four
  `mcp__lean-agent__*` tool matchers are `as const` template literals (validate passes with only the existing icon warning).

### Removed
- **The 1.0.10 opus pin of the desk** (the desk default is sonnet / high again; `lean_doctor fix` replaces the pin 1.0.10 and 1.0.11 wrote).
- **The automatic opus choice of the reviewer by risk** (`chooseModel` returned opus for security, concurrency, schema, UI strings,
  public API, config formats, removed symbols and large diffs): the same risk now means two sonnet runs.
- **`worker-opus` as a default choice**: it stays available, but only when the user asks and approves it in the pane.
- **The pane's stub buttons** (`hooks/panelinks.ts` said "comes in this release"): Open and New thread open the real panes.

## 1.0.11

### Fixed
- **The learned review checklist was orphaned by the 0.45 -> 1.0 migration, so reviews ran without it.** 0.45 kept the lessons human
  reviewers taught it (a `review-checklist` and a `shared-helpers` card per project, hundreds of lines in a big project) in
  `library/<project>/cards.json` plus a registry (`_lessons`, with ids, batches, dates) in `<project>/review-learned.json` and an undo log
  in `<project>/review-learn-batches.json`. `migrate` only moved `<project>/cards/`, so none of it was copied, indexed or read, and a PR
  that added a second implementation of an existing helper got no warning. Now `migrate` and the versioned tidy step (`TIDY_VERSION` 5,
  so installs that already migrated get it at their next start) copy those four files of every registered project to
  `legacy-0.45/lessons-<project>/` (the originals are never deleted) and import the live lines into a per-project lesson store,
  `~/.lean-agent/<project>/review-lessons.jsonl` (id, family, topic, text, paths, keywords, source, added, dropped). Lines 0.45 had already
  removed are kept as `dropped`; a re-run adds nothing; a line you removed here is not brought back by a later import. The note cards of
  `cards.json` are listed in `legacy-0.45/index.md` as candidate facts for `learn`; the two review families are not (they are lessons).
- **The reviewer got no project knowledge when it read through git.** The path-scoped rule loader fired on a Read or on a shell command
  naming an absolute path, never on `git -C <repo> show <rev>:<path>`, `git grep`, `git diff -- <path>`, `git log -p -- <path>`, `git blame`,
  or a plain `git show <rev>:<path>` in the project's worktree. Those read-only git commands now count as touching the files they name
  (relative to the repo, `cd <abs> &&` and `-C` followed), and for the reviewer the checkout itself counts: a path-less `git diff` gets
  `_project.md` and the rules written for the whole repo, once per context. Writing git commands (`status`, `commit`, `push`, `add`) never
  trigger it; a `..` path is refused as before.

### Added
- **The review lesson store** (`hooks/reviewlessons.ts`): the learned checklist and the list of existing shared helpers live outside
  `rules/*.md` (25 lines / 2000 characters per rule cannot hold hundreds of lines). It has its own cap (1500 live lines,
  `config.json` `review.lessonMax`).
- **Selection by script, not by a model.** `lean_review` `lessons` (`project`, `base`/`head` or `paths`, optional `goal`, `repo`,
  `budget`) returns the text block for a reviewer prompt: the lines whose paths or globs match the changed files, whose helper symbol
  occurs in the diff, whose symbols or words occur in the diff or the goal, plus the helpers in the same or the next folder, grouped by
  topic, capped at about 4 x 800 tokens (`config.json` `review.lessonTokens`, default 3200), always starting with the general reuse rule
  ("before accepting new code that detects, parses or normalises something, search for an existing helper and name it"). Deterministic;
  every call logs which lines and why to `~/.lean-agent/logs/review-lessons.jsonl`. For other code: `reviewLessons(host, project,
  changedPaths, diffText, { budget?, goal? })` and `lessonsFor(host, { project, repo?, base?, head?, paths?, goal? })`.
- **Learning into the store.** `review-learn` adds lines with `lean_review` `learn` (`checklist`, `helpers` `{name, where, what}`,
  `replace` `[{old, new}]`): near-duplicates are skipped, a helper with a known name updates its line. `lessons-list`, `lessons-rm`
  (soft: the line is marked dropped), `lessons-undo` (the last batch, 30 are kept) and `lessons-verify` (helper lines whose code path or
  symbol cannot be found; `apply: true` drops them) work like 0.45's `review learn --list / --rm / --undo / --verify`.
- `lean_rules check` and the doctor warn when a project has 0.45 lessons that are not imported, and report the store's size by family,
  the last import and how many lines are dropped.
- The lesson actions are part of the same `lean_review` tool as `prepare`, `record` and `decline` (one action enum, one schema); the
  `review` skill asks for `lessons` after `prepare` and puts the block into the reviewer's prompt.

### Changed
- **The strict review of 0.45 is back** (the 1.0 port had cut it to "find bugs, list by severity"). `agents/reviewer.md` carries the
  ordered passes 0-7 (completeness; correctness traced end to end; behaviour before -> after with intended/unintended, risks with one
  concrete check each, removed side effects; reuse and duplication with a search per new symbol; scope and platform with siblings;
  tests with a coverage table; defaults and state; style last), the severity rules, and a structured JSON block before the
  `LEAN-FEEDBACK` line. `skills/review` runs it in up to 3 passes with a second pass that only sees the open findings, the declines and
  the delta since the last reviewed sha.
- **`lean_review` has three review actions** (`prepare`, `record`, `decline`; the lesson actions are listed under Added). `prepare` computes the review's inputs from the diff without a model (new symbols and files,
  edited tests whose assertions change, new defaulted parameters, new module-level state, changed/moved/removed exports; TS/JS, Python,
  Go, Rust, C#, Java, Kotlin, Swift), picks the reviewer model by risk (opus for security, concurrency, migrations/schema/storage, UI
  strings, public API, config formats, removed public symbols, ~800+ lines; sonnet otherwise and on re-reviews; `config.json`
  `review.model` wins) and says whether a search-only second opinion comes first. `record` (the default) now REFUSES green, with the
  reason and recorded not green, when a new symbol has no `reuse` entry, an edited test no `coverage` entry, a second-opinion candidate
  no answer, an earlier blocker/major is neither listed again nor `fixed`, git could not produce the diff, the range is empty, `base` is not a
  branch or tag name, or a blocker/major finding is open; green without the reviewer's JSON (`review`) is refused. `decline`
  records a finding the user decided not to fix (project, branch or all branches, kind + symbol, why); later reviews are told and
  leave it out. The HMAC signing is unchanged.
- Earlier rounds' reuse and coverage entries are kept in the mod's own store (not in a file a session can write), so a re-review
  converges: a new major about code unchanged since the last review is a minor.
- The reviewer's built-in command line now names the 1.0 read-only set (`git ls-files` too; no `git grep`).

## 1.0.10

### Fixed
- **Readers and the reviewer could not read enough.** The built-in read-only Bash set of `lean-agent:reader-*` and `reviewer` (already
  `git`, `rg`, `grep`, `find`, `ls`, `wc`, `head`, `tail`, `cat`) now also has `sed -n`, `stat`, `file`, `diff`, `jq` and `tree`, on
  paths inside the same roots as `git -C` (the thread's worktree, registered projects, `~/.lean-agent`), joined only by `|`. Listed
  flags only, so these stay refused: `find -exec/-execdir/-ok/-delete/-fprint*/-fls`, `sed` without `-n`, with `-i`, `-f`, or a script that
  has `w W e r R a i c b t` or an `s` flag `w` / `e` (a bracket expression holding the delimiter is refused too: GNU sed and the macOS
  sed split it differently), `stat -L/-f`, `file -L/-f`, `diff -r/-X/--from-file` (and `diff` on anything but two existing plain files: on directories it follows a symlink out of the roots), `jq -f`, `--rawfile`, `--slurpfile`, `-L`, `env`,
  `$ENV`, `import`, `include`, `tree -o/-l/--fromfile`, redirects, `;`, `&&`, `||`, `$(...)`, backticks, `&`, here-docs and any stage that
  is not itself in the set. The explorer, the auditor and the desk keep their smaller sets.
- **The guard's refusal names the refused program** (first word only, never an argument; a plain name or `?`): `lean-agent: refused: npm
  (not a built-in read-only command); reviewer may run only its built-in read-only commands (...)`. The reason says whether the program is
  not built in, is built in but with a flag or path that is not allowed, or the command uses shell syntax. The feedback export's
  guard-refusals section therefore shows WHAT was asked for (rows group by this text).
- **Feedback export anonymiser gaps.** Ids after `work item`, `work-item`, `PR`, `pull request`, `pullrequest`, `thread`, `issue`,
  `ticket`, `story` and `--id` are masked (`--id 123`, `--id=123`, `PR!123`), so are result fields (`"id": 123`, `pullRequestId=123`,
  `thread_id: 123`, `number: 123`) and every bare number of 4+ digits inside a quoted or backticked command; counts followed by a unit
  (`chars`, `tokens`, `k`, `ms`, `s`, `%`, `lines`, `rows`, `files`, `tests`) stay, and so do thread ids `tN`. The final check also
  refuses to write the file when a word-plus-id survived.

- **The desk now runs Opus / high** (the user's decision; the alias `opus` is the latest Opus). `DESK_DEFAULT` in `hooks/models.ts`
  is `opus` / `high`; `config.json` `desk.model` / `desk.effort` still override and win. Threads stay sonnet / high. Setup (`doctor fix`)
  pins the desk folder's `settings.json` to it and replaces a sonnet pin an older setup wrote, the doctor row then reads `desk pinned to
  opus / effort high (was sonnet / high: updated, an older setup pinned sonnet; the desk default is now opus)` (a user's `desk.model` in
  config.json is kept and named: `... config.json desk.model`; a hand-edited model gets no cause: `... the desk default is opus`); the
  check row for such a file says `... doctor fix updates it`. The README, the doctor skill and the texts below follow the pin (the
  desk template never named the desk's model) (`pick Opus in the app's model menu (lean-agent pins opus / high)`).
- **The desk ran another model than its pin.** The pin is in the desk folder's `settings.json`, but a session the Claude app
  starts (by hand or through the new-session deep link) can take the app's own model menu instead. The engine has no model setter
  (`$.session.model()` only reads), but it has the `/config` rows (`$.config.list()` / `$.config.set()`, "as if the person did in the
  menu") and a `turn.step` hook that rewrites one request's model (not used: it would override the user's own choice at every step).
  So, once per desk session (at `session.start` when the model is known then, else at the first request), when the session's model or
  the effort row differs from the pin (`config.json` `desk`, default opus / high), the Model and Effort rows are set through
  `$.config.set` and a dim pane line says so (`the desk was on <model> (the app chose it); lean-agent set opus / high through
  /config (the app may keep that as your default for new sessions)`, naming only what was really written; the desk's next prompt says
  it too). `$.config.set` is the /config menu's own writer, so whether the app keeps the change as the user's default for other
  sessions could not be checked from the types: the line says so. The session's own model is what is judged (`$.session.model()`;
  a title or summary request on a small model is nobody's pin), the plain option (`opus`) wins over `opusplan`-like names. Nothing is forced when that is not possible (no such row, no option of that family, locked, denied,
  throws, or the model did not move): `~/.lean-agent/desk/model.json` holds the state, the pane shows one top row `the desk runs
  <model>; pick Opus in the app's model menu (lean-agent pins opus / high)` and a notice, and a later request on the pin clears both.
  After the one attempt a changed model is only noted, never written again (no fight with the user's menu). A model of no known family
  (a gateway's) claims nothing. Threads are not touched: they are started with `--model` / `--effort`. Whether this build's
  `/config` has a Model row could not be checked from the types alone; the fallback row covers a build that has none.
- **Doctor text for a desk that spent on another model.** It no longer claims "started before setup pinned the model" unless that is
  known: setup now records when the pin changed (`desk/pinned.json`), and the claim is made only when the live desk session started
  before that. Otherwise it says `the app chose another model for this session: pick Opus in its model menu` (and, when the live desk
  session runs the pin now, `the live desk session runs opus now`).

### Added
- **A thread blocked on a permission denial can be answered where Claude Code judges it.** Claude Code's permission check judges a command
  in the session that runs it, and the user's yes was given to the desk. `lean_report` has an optional `approval` (state `blocked` only:
  the exact command or action the user must approve, at most 300 characters); the thread rules say: when the permission check denies an
  action the user asked for, report blocked with `approval` and stop, never retry another way. The pane shows `tN needs your yes in its
  own session: <action>` with an `Open tN` button (no button while the thread is working). The press stops the thread's idle process
  (the stop-before-replace helper: only a session in the thread folder, never a working one; it waits until the process is gone),
  then opens `claude://resume?session=<sessionId>` with the system opener (argv, no shell: `open` on macOS, `xdg-open`, `rundll32`). Nothing is
  stopped when the Claude app is not running (macOS). A failing opener answers `Could not open the Claude app: <first line>; open tN
  from the session list in the Claude app by hand`. The desk guide says: tell the user to press Open tN and answer there; the desk never
  performs the action itself and never routes around the check (the push flow of 1.0.8 stays for pushes). The desk's direct line for
  such a report carries the same instruction.
- Thread rules: state `blocked` is for being stuck; finished work is `done`.

### Checked, nothing to fix
- **"Threads blocked" with a report that starts "Done:".** `lean_report` stores the `state` the thread passed, unchanged (it is neither
  derived from the text nor coerced), and the export's filter is exactly `kind: report` and `state: blocked`; no other code writes
  an inbox row with that state. So that thread really sent `blocked` with a text that said done. The export is right to list it; the
  thread rule above now says what each state is for.
- **claude.ai connectors in a project profile.** `profile.ts` already accepts `claude.ai X` and matches the connector's tools
  (`mcp__claude_ai_X__...`) apart from a plugin server of the same product (`mcp__plugin_x_x__...`): the profile entry `claude.ai X`
  loads the connector and defers the plugin's server (still found through ToolSearch), while the bare product name `x` matches both
  spellings. Specs added. Threads get what the profile names and nothing is removed.

### Not done
- **Doctor row "plugin server <x> is not signed in; the claude.ai <X> connector is".** The data cannot be reached from the mod. The mod's
  `Host` is files, processes, env, clock and store; there is no MCP status or tool-list API (the tool list is seen only per call or per
  `tool.describe`), and a server's "needs sign-in" / "connected" state is in no config file. `claude mcp list` prints it, but it health-checks
  every configured server (it starts stdio servers and calls remote ones), which a doctor check must not do. The existing `MCP` doctor rows
  keep reporting unset `${VAR}` references only. A profile that names `claude.ai X` (above) is the way to make threads use the connector.

## 1.0.9

### Fixed
- **The desk retried a compaction after every turn and showed a red failure in Claude Desktop.** The desk there is an SDK
  (headless) session, and the engine answers `$.session.compact: not available in a headless (-p / SDK) session yet: compaction
  here runs inside a turn (a /compact prompt)`; the "hopeless" check did not match that text. It now matches both message shapes
  and any "not available" for `session.compact`. The headless answer is asked once per session start and recorded as
  `unavailable` (not `failed`): no retry at the turn end or after the retry gap, no notice, no automatic handover. One calm
  state instead: "desk context Nk: the app cannot compact the desk automatically. Press Restart desk (fresh desk with the handover)
  or type /compact".
- **Pane:** while the desk is over `deskTokens` and cannot be compacted by the mod, that line is shown at the top with a
  `Restart desk` button next to it (same two-step press as the one at the bottom); it replaces the footer line.
- **Doctor:** the `last desk compaction` row for that case is a `note` row with the advice, not `FIX`. A `failed` record that
  holds the headless text (written by 1.0.8) reads as the same note.
- **Restart desk and Open desk opened nothing.** Both ran `claude --desktop`, which refuses when its output is captured ("can't run
  non-interactively"), as it always is from the mod. They now open the app's own deep link
  `claude://code/new?folder=<percent-encoded real path of ~/lean-agent-desk>` with the system opener, as argv without a shell:
  `open` on macOS, `xdg-open` on Linux, `rundll32 url.dll,FileProtocolHandler` on Windows (`explorer.exe` exits 1 on success). A
  failing opener answers "Could not open the Claude app: <first line>; start a new session in ~/lean-agent-desk by hand" (Restart
  desk keeps the handover either way and says where it is). `claude --desktop` is only tried when the opener cannot be started
  at all. The "app is not running" check is macOS only.
- **The login opener had the same bug.** `opener/open-desk.sh` ran `claude --desktop >>"$log" 2>&1`, which the CLI refuses
  (redirected output). It now opens the same deep link with `/usr/bin/open` (the real desk path, percent-encoded byte by byte
  in `sh`), and runs `claude --desktop` in the desk folder only when `open` fails. The last log line, which the doctor shows as
  "last opener run", is always the outcome: "desk opened in the Claude app (deep link, exit 0)", "desk opened in the desk folder
  (claude --desktop, ...; the deep link failed: ...)" or "desk not opened: open exit N (first line); claude --desktop exit M; start a
  new session in ~/lean-agent-desk by hand". An installed copy is refreshed by `doctor --fix` (the doctor's "opener script
  current" row).
- Not done: the mod does not start `/compact` itself in a headless session. The engine types document `$.command.run`,
  `$.prompt.submit` and `$.skill.prompt`, but none of them says it works headless (reasons in the header of `deskcompact.ts`).

## 1.0.8

### Fixed
- **A thread could not push even after the user approved it.** A push has two gates: lean-agent's (a green review or the desk's
  `approve-push` for the exact sha) and Claude Code's own permission check, which judges each command in the session that runs it.
  The user's "push and open the PR" is said to the desk, so a thread's session never saw it and refused `git push` as unwanted.
  The push now runs where the user approved it, in the desk: the new `lean_thread` action `push` (`tN`, full `sha`, optional
  `pr: { title, body?, base?, draft? }`) follows `approve-push`. Before anything leaves the machine it checks, in order, and refuses
  with the reason: the desk role, the thread and a non-private project, the full sha, the thread's registered worktree (a linked
  worktree of the project's own repository) with that sha as HEAD on a branch that is not protected, guarded or the remote's
  default (read from the remote when unknown here; still unknown = refused), a green review for the sha, a valid approval
  (consumed by the push: a second `push` is refused). Then it pushes that exact commit to `<remote>/<branch>` (never `--force`,
  never a tag, no prompt, bounded in time; the upstream is set afterwards) and, with `pr`, runs `gh pr create` from the worktree
  (the body on stdin) (`gh` found on PATH, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`; missing: the
  reply gives the compare URL from the push output; no PR after a failed push). The reply, the thread's `history.jsonl` and a
  queued message to the thread record what happened, failures with the step and the first error line.
- Threads never run `git push` or `gh pr create`: the push gate's refusal for a thread, the `review` and `pr` skills, the thread
  rules and the desk guide now say "report `ready to push <sha> (branch, PR title)` and stop"; the desk asks the user, naming the
  exact sha and branch, and pushes. The push gate itself is unchanged (the thread's pre-push hook too).
- **Desk push follow-ups.** A branch pushed to a fork (the push remote's repository is not that of `upstream`, else `origin`) is
  opened with `gh pr create --head <owner>:<branch> --repo <base>` (owner and repository read from the remote URLs; a URL that is
  not plain host/owner/repo is never guessed at, and without `pr.base` the base repository's own default branch is used). A closed
  or closing thread cannot be pushed ("reopen tN first"; nothing is consumed); a parked one only paused, so it can.
- **Rule path patterns are compiled once and bounded.** The loader compiled every `paths:` glob on every tool call; it now keeps the
  compiled globs per rule file sha (at most 200 files, the oldest goes first). A pattern past 200 characters, 4 `**`, 4 brace
  groups or 16 commas never matches (brace groups multiply), and doctor shows a `FIX` row naming the rule (`lean_rules check` warns).
- **The desk handover is served once.** A new desk session's start renames `desk/handover.md` to `handover-read-<date>.md` (the last
  3 are kept) and its first prompt names that path and when it was written, so a later desk never finds a stale handover as a fresh one. Only a NEW desk session consumes it: the file's last line names the
  session that wrote it, and that session's own start (a resume, a compaction, a reload) leaves it where it is.
- **A parent guide that comes back while the desk runs is caught within 30 s**, not at the next `lean_thread` call: the desk's tick
  stats the guide files (size, and mtime when the host gives one) and runs the guard when one changed, and again at the next tick
  when a stale guide is still there (a failed move).
- **The ledger split keeps equal rows.** Byte-identical rows (two equal turns in one second) were dropped when 1.0 rows moved out of
  a legacy file; they are kept now (a retry after a crash still adds only what is missing). The notice names the rows kept in
  `ledger.jsonl` and the rows of a past month moved to `ledger-YYYY-MM.jsonl` files separately.
- **`desk/reports/` is pruned**: files older than 30 days, then all but the newest 500, at most once an hour when a full-text report
  file is written. The file of a send the desk refused is removed (the unread row hands the text over in full).
- Not done: learned rules for a plain (non-thread) session in a registered project. The checkouts already load synced rules natively,
  and injecting them into every non-lean session would double them and cost a `git worktree list` per project each minute (the
  reasons are in `ruleload.ts`).

## 1.0.7

### Removed
- **Thread checkpoints (1.0.6) are gone.** A thread is no longer asked mid-work to report its context size and restart: no
  instruction at tool boundaries, no `lean_report` state `checkpoint` (the schema is `working | blocked | done`), no
  `threads/tN/checkpoint.json`, no 10 s checkpoint sweep, no "checkpoint N" in the pane, no `checkpoints` line in `lean_doctor stats`,
  no config `checkpoint.threadTokens` / `checkpoint.enabled`. A `checkpoint.json` left on disk by 1.0.6 is ignored; `checkpoints` /
  `lastCheckpoint` in an old `thread.json` stay readable and nothing writes them; an old inbox row with state `checkpoint` shows as before.

### Fixed
- **`lean_report` failed with "posix_spawn 'mkdir' ENOENT" and the report never reached the desk.** `$.process.run` defaults its working
  folder to the SESSION's, and a thread that had cd'ed into a worktree that was then removed made every spawn fail before the command
  started (Node names the command, not the folder). Now every process the mod runs has an existing folder: with no `cwd` given the
  user's home is used (`hostOf`, the one place every call goes through), and when a spawn with a `cwd` that was given (a repo, a thread
  folder) is refused with ENOENT the folder is looked at: gone = the call rejects with "folder <x> is gone" instead of a spawn error.
  `lean_report` also never loses a report: a write refused by a spawn error is tried once more with the home folder; when that fails
  too, the tool answers FAILED with the report text and the exact error, so the thread can paste it, and `lean_doctor check` shows the
  failure (`report-failure.json`: one record per thread, cleared by that thread's next report, dropped after 24 h). The thread rules
  say: never remove the worktree you are in.
- **A plugin MCP server that needs a variable works again in the desk and in threads.** A config such as
  `https://${DD_MCP_DOMAIN:-not-setup}/v1/mcp` got its placeholder default (`getaddrinfo ENOTFOUND not-setup`), because the desk runs
  in the Claude app and threads are started from it: the user's shell variables never reach them, and editing the default in the
  plugin folder is lost (background sessions copy synced plugins, updates reset them). 0.45 solved this; 1.0 had dropped it. Restored
  as mod code (no model reads configs or values):
  - **Detect.** `lean_doctor check` (also `/lean-agent-setup` and the pane) scans the MCP configs of enabled plugins (installed ones
    and plugins synced from claude.ai, `plugin.json` `mcpServers` / `.mcp.json`), the user's MCP servers (`~/.claude.json`) and
    registered projects' `.mcp.json` for `${VAR}` / `${VAR:-default}` whose variable is not in the env a desk or thread session gets
    (the user settings `env` block; not the shell). One `MCP ` row per server, names only: `plugin:<p>:<server> needs NAME (unset: it
    falls back to 'not-setup', a placeholder, so the server cannot connect)`. A placeholder default (a word like `not-setup`, or a bare
    host in a URL) is flagged; empty and usable defaults are not reported. These rows are not setup problems.
  - **Fix (non-secret values).** `lean_doctor` action `mcp-env` (desk): with `name` + `value` it merges the variable into the `env`
    block of `~/.claude/settings.json` (other keys kept, atomic, written through a symlinked file), so every new session gets it
    (app, terminal, desk, threads); without arguments it lists what needs one. Names that look secret (`KEY`, `TOKEN`, `SECRET`,
    `PASSWORD`, `CREDENTIAL`, `AUTH`, `PAT`) and names that change how sessions run (`PATH`, `NODE_*`, `GIT_*`, proxies, `CLAUDE_*`...)
    are refused, as are values that look like a credential (URL with a password or `?key=`, token prefixes, long random strings; a
    UUID, a path, `JIRA_URL`, `AUTH0_DOMAIN` are fine); only a variable an enabled plugin's or the user's own MCP config references is
    written (an allowlist; a project's `.mcp.json` is listed, never opens it); an existing different value is not overwritten unless
    the call says `replace: true` (the reply says "replaced"); the reply never repeats the value. The pane has no text field, so the
    desk asks (AskUserQuestion) and makes the call.
  - **Secrets never go into `settings.json`.** `~/.lean-agent/mcp-env.json` (0.45's form, user-only) holds `{"NAME": {"command":
    "..."}}` (a string runs as `/bin/sh -c`, a list as an argv) or `{"value": "..."}`. At THREAD start the mod runs the command (15 s)
    (the commands run side by side, at every thread session start: new, start, reopen, checkpoint, a resume of an older-version
    thread) and writes the value into that thread's own `.claude/settings.json` (created empty and `chmod 600` before it is filled and
    the mode checked after; if that fails the thread starts without the values and says so), only for names an MCP config references
    and only when the user `env` block does not already set them; a file that is not the user's own or that others can write
    (checked before it is read, symlinks followed) is ignored, and one others can only read is tightened to 600. Nothing writes a command (no tool, no model); the start reply names names
    only. For the desk and the app the way is OAuth sign-in through the server.
  - **Which value wins** (checked live with Claude Code 2.1.328): a user `env` value resolves `${VAR:-default}` in a user MCP server's
    URL; a project's (thread folder's) `env` value resolves it too when the user block lacks the name; with both set the user's value
    is used. So a thread's env fills gaps and never shadows; `threadSettings` merges it with the git-hooks env.
  - **0.45 import.** The versioned tidy (now version 4) moves the plain non-secret values of `~/.lean-agent/mcp-env.json` (and
    `legacy-0.45/mcp-env.json`) into the settings `env` block once, keeps command entries and secrets in `mcp-env.json`, and the
    doctor names what moved and what stayed. A `settings.json` that does not parse keeps the import pending.
  - README section "MCP servers that need a variable (e.g. a site/domain)"; doctor skill and desk guide text.

### Added
- **Done = session over.** When a thread's last report is `done` and its turn has ended, the desk's 10 s tick stops its process
  (the stop-before-replace helper; only a session in the thread's folder) and marks `thread.json` `finished`: "t3 finished: next
  message starts a new session". A thread that reported done but is still on a final step is stopped only once it is idle. Any
  later `send`, `wake`, `resume` or `start` starts a NEW session with the handover (brief, goal, notes, reports including the done
  report, queued messages, branch/worktree) through the same path as a reopen, never a resume of the old conversation. Blocked, question
  and progress reports never finish a session.
- **Restart buttons in the pane.** Every open thread row has `Restart` (confirm on the second press; for a working thread the label
  reads "Confirm restart t3 (it is working: the current step is lost)"): the session is stopped (only one in the thread's folder, waits
  until it is gone) and a new session starts with the handover, same model and effort, reason "Restarted from the pane.". The same as
  `lean_thread restart tN` (the desk, only when the user asks). `Restart desk` writes `desk/handover.md` now and opens a new desk
  session (`openDesk`): "New desk opened with the handover: close this one"; also the command `/lean-agent-restart-desk`.
- **Oversized tool results are cut before a thread sees them.** A Bash or MCP text over 20000 characters (config `toolResultChars`,
  `0` = off, below 2000 ignored) keeps head and tail; the full text is saved under `~/.lean-agent/output/` (one folder, shared with the Bash line squeeze; pruned: files older than 7 days and all but the newest 2000 go, at most once an hour) and one line says where. Edit and
  Write results, errors, a subagent's results, lean-agent's own tools and the desk are never touched. `lean_doctor stats` counts it
  ("saved 140.0k chars in 12 results"). The thread rules say: big reads and searches go to reader subagents, which return conclusions.

### Changed
- **Desk compaction** (not a checkpoint, stays): the default limit is 200k (config `deskTokens`; the 1.0.6 `checkpoint.deskTokens` is still
  read). The reason of every vetoed or failed compaction is recorded (`desk/compact.json`, a notice, a `lean_doctor check` row) and the
  compaction is tried again when the desk's turn ends (before: ten minutes later). The status text reads "desk context Nk: type
  /compact (or start a new desk session; it reads the handover)". Three vetoes in a row give the handover file and that status line too;
  the compaction notes are written once per episode; the notice and the doctor row clear when the context is small again. The code
  moved from `checkpoint.ts` to `deskcompact.ts`.
- The goals chaser skips a finished thread (or one whose last report is done): its message would start a whole new session. A finish
  that fails (stop refused, session outside the thread folder) is retried after 5 minutes and given up after 5 tries with a notice.

## 1.0.6

One combined release: checkpoints (threads and the desk), the 1.0.6b reply, delivery and feedback-export fixes, lazy loading per
project (profiles, needs, usage counter), and the urgent rule-loading, sync, 0.45 guide and ledger fixes.

### Added
- **Checkpoints are back (threads and the desk).** A session has a 1M-token window, so the engine's own auto-compact comes very late and
  every request pays for the whole context in cache reads. The mod now keeps each session's context size (input + cache read + cache
  write of the main loop's latest request) and acts at `checkpoint.threadTokens` / `checkpoint.deskTokens` (config.json, both default
  100000; `checkpoint.enabled` default true).
  - **Threads.** Over the threshold, at the next tool boundary of the main loop (never while a subagent or a `git push` runs, never
    for a parked or closed thread, at most one checkpoint per 20 minutes), the mod adds ONE instruction to a tool result (or the next
    wake prompt): finish the current step, then `lean_report` with the new state `checkpoint` (branch, worktree, last commit, pushed?,
    done, open items, next step) and stop. At that turn's end the mod marks the thread ready (`threads/tN/checkpoint.json`); the desk's
    10 s tick then starts a NEW background session for the same tN through the reopen-as-fresh path (handover from the brief, goal,
    notes, report history including the checkpoint, remembered items and queued messages; the thread's own model and effort; the new
    session id is appended to `sids`; `thread.json` counts `checkpoints`) and stops the old session. A thread that does not report gets
    one reminder turn, then is checkpointed anyway from the reports it already wrote. A start that fails is retried after a minute and
    given up after five tries with a notice.
  - **Desk.** When the desk is idle and over its threshold the mod calls `$.session.compact` with fixed instructions (keep goals, the
    open threads table, unanswered thread questions, the user's preferences and decisions, pending approvals; drop tool outputs and old
    report texts); a hook veto is retried after ten minutes. When compaction is not possible it writes `~/.lean-agent/desk/handover.md`
    and shows "desk context Nk: start a new desk session (it reads the handover)" in the status line and the pane; the desk's CLAUDE.md
    tells a new desk session to read that file. The handoff notes of the `session.compact` hook keep working (the engine skips a
    plugin's own hook for its own compaction, so the mod writes the notes itself before calling it).
  - **Pane and stats.** Thread rows show "checkpoint N" after a checkpoint, the pane footer shows the desk's context size, and
    `lean_doctor stats` counts checkpoints per thread.
  - `lean_report` `state` accepts `checkpoint` (it never wakes the desk: it is recorded like a progress report).

### Fixed (threads: replies and delivery)
- **`new` / `start` / `reopen` say what the session got.** The reply is now `t12 started (<sid>) · sonnet/high`, and the generated thread
  `CLAUDE.md` has the line `model: sonnet, effort: high (from thread.json)` (a reopen rewrites it with the choice the new session
  starts with), so neither the desk nor the thread has to look it up.
- **`close` says what happened to the session** (`t3 closed; session stopped`, `... no running session (already stopped)`,
  `... no session in the list (already removed)`, `... no session was ever started`). After the stop it runs `claude rm <id>` so the
  stopped session leaves the app's list (its conversation is kept: `claude --resume` lists it), only for a session whose folder is the
  thread's own (`rm` also deletes a worktree the session was started in) and never with `--discard-unpushed` or
  `--force-remove-worktree`; when `rm` refuses, the reply says so ("the app keeps stopped sessions in its list (claude rm: ...)") and
  the thread is closed anyway. The CLI has no command to rename a background session, so closed sessions are not labelled
  "[closed] tN".
- **A long report arrives once.** A report longer than `DIRECT_MAX` (1500 characters) used to arrive twice: cut as a direct line, then
  in full at the next prompt. The full text is now written to `~/.lean-agent/desk/reports/<ts>-<tN>-<report|ask>.md` (plain lines the desk can
  Read), the cut line names that file and carries its row key too, so the row counts as delivered and nothing hands it over again
  (the pane's Answers list still has it). When the file cannot be written, or the send is refused, the row stays unread for the next
  prompt as before. The pointer is an absolute path, and the file is only written for a real thread id. A question is cut only past
  8,000 characters (its options are clamped to 1,000 in the line); the file has all of it. The generated thread guide leaves the `model:` line out when it is built without a
  choice (compare's throw-away folder), and `close` also removes the session when the listing prints the real path of a linked home.

### Fixed (desk, feedback export)
- **The desk can open lean-agent files in the app.** The app refused `~/.lean-agent/feedback-export/<file>.md` ("This file is outside
  this session's folders"). Setup (`/lean-agent-setup`, the pane button, `lean_doctor fix`) now merges `~/.lean-agent` into the desk
  folder's `.claude/settings.json` `permissions.additionalDirectories` (every other key and folder of the user stays; a file that does
  not parse is left alone and said so), and the doctor check flags it as a FIX row when it is missing.
- **`/lean-agent-feedback` talks to the user.** The reply was wording meant for a model ("show the path; the user pastes ..."). It is
  now "Feedback export written: <path> (36 KB, anonymised). Nothing was posted. Paste it to the maintainers, or ask the desk to post
  it."; the refused and failed replies are plain words too (they say nothing was posted).
- **Draft headings in the export.** A draft was titled `### <secret>.md` because its long date-slug file name looked like a secret. The
  title is now the draft's first heading (its first line when there is no heading; the file name as words when the draft is empty).
  File names only go through the home, user-name, project and path rules, never the secret or hash rules.
- **The export always has its aggregate sections.** A first real export had none although `feedback.jsonl` held 133 rows: the 0.45
  rows lived in `~/.lean-agent/feedback/feedback.jsonl`, which was not read, and a row's time in seconds or as a date string was not
  understood. Both files are read (a row in both counts once), old shapes (`missing` and `refused` as strings, a status-less row, a
  numeric-string or ISO time) are understood, and every section is printed with `none` when empty (notes, doctor problems, drafts,
  reports by status, reports naming missing context, `missing`, `refused`, `unverified`, `unreached`, guard refusals, script
  candidates, blocked threads), plus a `Read:` line with the row count of each file, so a missing section can no longer hide a bug.
  A feedback, gap, refusal or inbox row with no readable time is counted by the first export only. Drafts keep every line but the one
  used as the title, and a long title is cut after anonymising.
- **The public repo path survives the anonymiser.** `github.com/mcmadsen/lean-agent` and `mcmadsen/lean-agent` became
  `<user>/lean-agent` when the OS user name equals the repo owner. The exact public repo path now passes before the user-name rule
  (another repo of the owner, a longer name such as `mcmadsen/lean-agent-extras`, and the plain name are still masked).

### Added (lazy loading: MCP servers and plugin skills per project)
- **Project profile = allow-list.** `~/.lean-agent/<project>/profile.json` holds `mcp: [...]` and `plugins: [...]`. A project without
  one behaves exactly as before (nothing is held back; a list left out of a profile is not restricted either). A thread started in a
  project with a profile loads that set: plugins outside `plugins` are switched off in the thread folder's `.claude/settings.json`
  (`enabledPlugins`, like `model` and `effortLevel`; only plugins that are skills and nothing else: never lean-agent itself, and never a
  plugin with an MCP server, hooks, agents, commands or tools of its own, which would be removed instead of deferred, or one whose folder
  cannot be read), and MCP servers outside `mcp` are DEFERRED, not removed: the thread's mod answers `tool.describe`
  with `isDeferred: true` for their tools, so their names stay findable through ToolSearch and a thread that unexpectedly needs one
  still calls it. lean-agent's own tools are never touched. (`--strict-mcp-config` was not used: it needs the config of every server
  regenerated, which cannot be done for connectors and plugin servers; the mod's deferral works for every source.)
- **`needs`** on `lean_thread new` / `start` / `reopen` (closed thread): `needs: ["azure-devops"]` adds to the profile for that thread
  only (kept in `thread.json`, so a later start keeps it). The thread's CLAUDE.md says what is loaded and how to ask for more (ToolSearch
  the server name; else `lean_ask` the desk, which starts it with `needs`).
- **`lean_thread profile`** (desk): show a project's profile with the usage counted in its threads, set `mcp` / `plugins`, `fill: true`
  to add what the threads really called, `on: false` to remove. **`lean_profile`** (thread tool, used by the learn skill) shows or fills
  the same from usage. Threads count the MCP servers and skills they call in `threads/tN/usage.json` (names and counts, never arguments);
  `fill` never removes a name, learns nothing from threads that have no counter yet, creates an `mcp` list only where a server was really
  called (a project whose threads called none gets no empty allow-list), and never creates a `plugins` list (a skill run by slash command
  is not counted: the used plugins are reported, a list the profile already has grows). A profile with a damaged list counts as no
  profile (and `profile` says so). `lean_profile` is a deferred tool in threads.
- **What a thread loaded is visible.** `new` / `start` / `reopen` answer `tN started (<sid>) · sonnet/high · mcp: a,b · plugins: x` (one line:
  model/effort always, the loaded set only for a project with a profile) and `list` shows it per thread
  (only for projects with a profile). `compare` starts its thread column like a thread of the project (profile applied) and adds a
  "Loaded in thread" line.
- **Ledger rows carry effort and the thread's model** (from `thread.json`). `stats` adds "by thread model/effort" and one line
  "threads at the default (sonnet/high): N, $X, median $Y", plus the share of thread spend from before the rows carried it.

### Changed
- **`compare` suggestions no longer mislead.** Per-server and per-plugin figures are labelled "definition size, mostly deferred, not
  first-turn cost" (the measured effect is the "One source off at a time" line). A server or plugin with recorded use reads "used 41
  times in 12 threads: keep"; lean-agent's own server is never suggested; advice is given for the thread column only (not the clean
  column, not the desk); the lever printed is the project profile, not the global `tools.thread.drop`.

### Fixed (rules, sync, 0.45 guide, ledger)
Urgent rule-loading, sync, guide and ledger fixes found on a real machine (field report: rules never reached threads, 16 of 17 synced
copies deleted, a stale 0.45 guide still loaded, today's rows moved out of `ledger.jsonl`).

- **Learned rules never reached threads.** Measured with the engine (2.1.327): `.claude/rules` loads only beneath the session's ROOT.
  A thread's root is its own folder and it reads the project by absolute path, so with the engine alone no rule loaded and no
  `InstructionsLoaded` was ever fired (a session rooted elsewhere reading `<repo>/src/a.ts` loaded nothing, with or without
  `--add-dir <repo>` or `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD`; only a session rooted in the repo did). The mod is now the
  loader (`hooks/ruleload.ts`): on a thread's or its subagent's Read, Edit, Write, Grep, Glob of a path inside a registered project or
  one of its worktrees, and on a read-only `cat`/`head`/`tail`/`rg`/`grep`/`ls` ... naming one, every rule of the store whose `paths:`
  match is appended ONCE per context (the session, and each subagent separately) to that tool result; a repo-wide search does not
  dump every rule. `_project.md` is a prompt section of the thread from its start, and a subagent's first tool result carries it.
  Each injection is a row in `logs/rules-loaded.jsonl` (rule, project, session, thread, agent, trigger, sha) which `stats` counts;
  a load the engine did itself (a session rooted in the checkout) marks the rule as given: nothing is injected twice (key: rule +
  sha). A live run: control rooted elsewhere NONE and 0 events; with the mod, both the `_project` token and the path rule's token
  reached the model and 2 rows were logged.
- **Notices for a thread's first prompt never arrived.** `session.start` has no `context` field (the engine ignores it), so the
  "rules for X are stale" line given there never reached a thread. Role-setup lines now go with the first `prompt.submit`.
- **1.0.5 sync deleted 16 of 17 rule copies, and nobody was told.** The new size caps made sync skip the failing rules and
  `mirror` then removed their old copies. Now a rule over a cap (written by an older version) is grandfathered: copied anyway and
  reported, up to three times the cap; beyond that it is skipped, and a skipped rule never deletes the copy a checkout already has.
  Only a rule whose store file is gone is removed. The thread start now uses the sync result: its first prompt says "rules: N
  skipped (over cap: ...), M over the cap but loaded anyway (...); run learn --trim or lean_rules check"; `lean_rules stats`
  returns `overCap`; and the desk's first session after an update runs `lean_rules check` for every project once and says so (pane
  notice + the desk's next prompt). A thread start now syncs the checkout AND every worktree of the project (`git worktree list`,
  so a plain `git worktree add` one too), not only the checkout.
- **`"rules": "off"` in projects.json** (a 0.45 key): nothing in 1.0 read it. It is dropped (not honoured: a project with learned
  rules wants them loaded) the first time the desk starts after the update, and the desk is told which project had it.
- **`stats` and `compare` said "17 never loaded" when no load had ever been recorded.** They now say "no rule load has ever been
  recorded (log absent): loading unverified", and `--trim` is suggested only for rules a recorded load came after (the log has an
  event from after the rule was written); `lean_rules stats` returns `verified`, `events`, `neverConfirmed`.
- **A stale 0.45 orchestrator guide kept loading into every thread** (`~/.lean-agent/threads/CLAUDE.md`). The tidy that moves it
  ran once per version and never looked again (and a session reads its parent folders' CLAUDE.md before any mod hook runs). A cheap
  `guardParents` check, outside the version gate, now runs at the `session.start` of every role, before the desk starts, wakes or
  messages a thread, and in `doctor fix`: a parent CLAUDE.md that is the 0.45 guide (its "orchestrator guide" title, or
  commands of the removed CLI such as `lean-agent run`) and that 1.0 did not write moves to `legacy-0.45/` (under a lock; an older
  backup keeps its name, the new one gets a timestamp); a user's own file, even one that mentions lean-agent, is never touched. The tidy
  version is 3, so the full tidy also runs once more for everyone on 1.0.x. 1.0 writes a one-line guard file
  `~/.lean-agent/threads/CLAUDE.md` (about 40 tokens per thread, marked as generated) in its place, so a stale one coming back is
  noticed and moved at the next start.
- **The ledger rotation moved today's 1.0 rows out of `ledger.jsonl`, silently.** A ledger that starts with a 0.45 row is now split
  by row format: 0.45 rows go to `ledger-legacy.jsonl`, 1.0 rows stay in `ledger.jsonl` (lossless: the 1.0 rows are only appended,
  never swapped in by a rewrite, under a lock, verified before the legacy file is replaced, resumable without a duplicate). A
  `ledger-legacy.jsonl` that 1.0.5 left holding 1.0 rows is repaired at the next start (and again at every start until it worked).
  Every rotation or repair is announced once: a pane notice, and the desk's first prompt of its next start whichever session rotated. A rule given to a
  thread is given again after a compaction. `stats` states its period and the ledger files
  it read, and warns when `ledger.jsonl` starts inside the window. A rebuilt rollup no longer reads an empty file for a ledger over
  4 MiB (`fs.read` rejects it: the text now comes from `tail`). A thread asks the desk for spend with `lean_ask` (the stats skill says
  so; no new thread tool, so no new tool definition in every thread) and never reads `ledger.jsonl` itself.

### Fixed (release review of the combined 1.0.6)
- **A checkpoint instruction never rides on the result of `lean_report` or `lean_ask`**, and a `lean_report` with state `checkpoint` from a
  thread that was never asked is only a progress report: a thread that had just reported `done` could be told to checkpoint in the same
  result and be restarted as a fresh session; the instruction comes with the next call instead.
- **The desk sees a checkpoint report cut to its first 300 characters** (the fresh thread session reads the whole report from its
  handover; the pane's Answers list has it), so checkpoints no longer put a long handover into the desk's own context.
- **The ledger split sends 1.0 rows of a past month to their own `ledger-YYYY-MM.jsonl`** instead of appending them to `ledger.jsonl`
  (which would then start in a past month and be rotated away whole at the next start, today's rows with it).
- **Rule stats read a load log over 4 MiB from its tail** (the newest 3 MB) instead of calling it "log absent: loading unverified";
  a rule written before the oldest row read is never reported as "never loaded" (`--trim` is not told about it).
- `session.compact` forgets the context size and re-arms the rule loader on the same condition (the compaction went ahead).

## 1.0.5

One combined release: the desk, thread and pane work, the learn flow, stats and compare work, and scripts over models with the
feedback export. The sections are grouped by area.

### Fixed (learn flow, stats, mod)
- **Version skew is visible.** A session keeps the hooks module it loaded at start, while skills, agents and templates are read from
  the plugin folder again after `claude plugin update`: the skill text could say 1.0.4 while the guard refused like 1.0.3 (an explorer
  was refused `rg`, `ls` and `cat`). The mod now compares its own version with the installed one (the plugin root's
  `.claude-plugin/plugin.json` and Claude Code's `installed_plugins.json`, the higher wins; cached for a minute) at `session.start`
  and every `turn.start`: a status line and one `prompt.compose` line say "lean-agent code X is running but Y is installed: start a
  new session (threads: close and Start)". `lean_doctor check` reports it as a FIX row. Every refusal of the guard (`decide`) ends with
  "(lean-agent <running version>)", and `feedback.jsonl` rows and `refusals.jsonl` carry the running version.

### Added (learn flow, stats, compare)
- **An explorer that can explore.** The learn skill runs ONE preflight explorer (`git -C <repo> ls-files <folder> | head -3`,
  `rg -n <word> <file>`) before launching the rest; on a refusal the lead lists the files itself and hands each explorer a capped
  `git ls-files` list, or uses `lean-agent:reader-sonnet`. The lead always passes the capped list. `agents/explorer.md` says Grep/Glob
  may not exist, to use the read-only Bash commands and to stop and report a refused command. Small areas are explored inline by the
  lead; explorers are for big ones. Judgment-heavy areas use `reader-sonnet`, listing work stays on the haiku explorer.
- **LEAN-FEEDBACK `refused`, `unverified`, `unreached`** (explorer and readers): commands the guard refused with its text, claims not
  checked, folders not covered. Counts and the first entries go to `feedback.jsonl`, refusals to `refusals.jsonl`.
- **Deltas, not restatements.** The brief carries the area's folders, the capped file list and the repo's own docs
  (`CLAUDE.md`, `.claude/rules`): "read these first, return only what they do not say, contradictions as `CONFLICT` with both sides".
  A rule bullet may point at a doc (`see <path>`) but never restates it.
- **Modes and budgets.** `--gaps` (default when the repo has its own docs) and `--full`. Size budget next to the line cap: 2,000
  characters per rule (about 500 tokens), 600 for `_project` (about 150), no line wider than 240; lines count non-empty body lines.
  `lean_rules check` is a dry run (lines, chars, cap violations, rules without `paths:`, covered and missing areas); `sync` skips a
  rule over any cap and says why. `record` counts `lines` from the file itself (a differing caller value is reported) and warns when a
  rule is over a cap. A rule's `paths:` takes several globs (and `{a,b}` braces): the way to wire areas together.
- **Areas covered by repo docs** are recorded with `covered_by: <doc>` (no rule file): never stale, skipped by the next run.
- **Verification.** Hard rule: a rule line is written or kept only if checked against the code in the run; the rest goes to an
  `UNVERIFIED` list in the report. `lean_rules verify` extracts every backticked path, symbol and number of each rule (and its
  `relies-on` list) and searches the repo with `git grep -F` / `git ls-files` (read-only, at most 150 names per call, 40 per rule); the
  skill's `--verify` mode then re-checks semantically only what it cannot judge (KEEP / FIX / DROP).
- **`relies-on:`** in the rule footer (written by `record` from `relies`): an area is stale when a relied-on file changed or vanished
  since the recorded sha, not only by changed-file count; the count limit is `max(15, 10% of the area's files)`.
- **Legacy 0.45 cards.** learn step 0 reads `legacy-0.45/index.md` and the project's cards as candidate facts (drop hashes, PR status,
  sizes, counts, dates, diaries, `file:line` cites; keep mechanisms, invariants, commands, traps; narrative to `lean_remember`). The
  migration, and the versioned tidy (now v2, so people migrated earlier get it too), write that index: per card file, title, size and
  area guess.
- **Subagent caps.** `learn.maxExplorers` in `config.json` (default 4) or a cap from the user's `CLAUDE.md`: areas are grouped into at
  most that many assignments, 25 lines per area each; the explorer reports `unreached`.
- **Sync of every worktree.** `lean_rules sync` with `all: true` syncs every worktree of the project (`git worktree list --porcelain`
  plus `worktrees.json`) and answers one line per checkout ("<path>: copied N, removed M, skipped K, exclude ok") and the skipped
  rules once; `verbose: true` lists every path. The skill says recipe skills are synced together with rules.
- **Stats are computed by the mod.** The desk could not answer "stats" itself: the skill had a model read and sum a ledger that was
  about 27 MB after a day. `lean_doctor` has a new action `stats` (`days` default 7, max 90; `project`): spend today and for the
  window with request counts, today against `dailyCapUsd`, tables by model, role x model, role, agent and thread (top 10 + rest),
  rule loads per project (never-loaded rules listed, `_project.md` included), worker feedback and gaps, and the count of 0.45 and
  unparsable ledger lines. The `stats` skill says "call it; never read `ledger.jsonl` yourself". The pane footer reads
  "budget today: $x · 7d $y" (view.ts, no pane change).
- **One ledger reader, with rollups.** `hooks/ledger.ts` folds the ledger into per-day aggregates (by model, agent, role, thread and
  role x model: dollars, tokens, requests) kept in `~/.lean-agent/rollup.json` with a byte offset per ledger file; a sync reads only
  the bytes past the offset (`tail -c +N`), never the file from the top. It is rebuilt from the files only when missing, damaged or a
  file is shorter than its offset. The daily-cap cache of `budget.ts` is rebuilt from the same rollup on a new day, so the day change
  no longer reads the whole ledger either.
- **Both ledger schemas.** The 0.45 rows (ISO `ts`, `cost_usd`, `usage{...}`, no `role`/`usd`; about 2 KB each, most of an old
  ledger) were skipped, so "7 days" showed only today. They are read now: `cost_usd` is the dollars, role is `unknown`, the 0.45
  worker role is the agent, the thread is `thread` or `-`. They are never counted against a daily cap.
- **Ledger rotation, no row lost.** At session start a `ledger.jsonl` that begins with a 0.45 row is renamed once to
  `ledger-legacy.jsonl`, and one that begins in a past month to `ledger-YYYY-MM.jsonl`; a fresh `ledger.jsonl` follows. It is a
  rename (a concurrent writer lands in the old or the new file), the rollup offset moves with the file, and every reader (stats,
  caps) reads all `ledger*.jsonl`. The rollup also remembers each file's first line: a renamed file (a crash between the rename and
  the rollup write, another session in between) is recognised by it and not folded twice, and a fresh `ledger.jsonl` that outgrew an
  old offset rebuilds instead of being read mid-line; the cap cache is dropped by a rotation. (0.45 wrote naive timestamps: read as
  UTC, which only moves an old row across midnight.) New rows leave out zero token counts (about 100 bytes shorter; a missing number reads as 0).
- **Rule loads are counted again.** `lean_rules stats` showed no load for rules that had loaded. The `InstructionsLoaded` shell hook
  was the only path, so the mod now also logs `classic.InstructionsLoaded` itself into the same log; a load seen by both counts once,
  and `_project.md` is listed (it was left out of "never loaded"). Not checked on a live Claude Code session in this work (a nested
  session was not allowed): confirm with a learned rule and a Read of a matching file.
- **Unexpected models are visible.** The stats table shows role x model, and `lean_doctor check` lists spend today of the desk on a
  model other than the one lean-agent pins, of threads on a model no thread was started on, and live sessions
  (`claude agents --json`, when it reports a model) that differ from what lean-agent started. Those rows need a new session, not a
  setup press.
- **Learn collects script knowledge.** Explorers also report the repo's own scripts for an area (`SCRIPTS`: package.json scripts,
  Makefile/justfile targets, tools/ and scripts/ folders, CI steps that run locally, each with the question it answers) and
  mechanical work a thread would otherwise spend model time on (`MECHANICAL`); rules then say "for X run `<script>`" instead of
  describing how to find X. A `<!-- lean-agent:scripts -->` ... `<!-- /lean-agent:scripts -->` block in a rule (the mod writes
  adopted scripts there at every sync) is kept byte for byte by rewrites and never deleted by `--trim`; the footer matcher no longer takes it for
  the footer. `--trim` lists mechanical-looking gaps as `SCRIPT CANDIDATES` in the report.
- **Compare is back (rebuilt the 1.0 way).** `lean_doctor` `compare` (desk; `project`, `mode` overhead or history) and a thread's
  `lean_compare` (task mode) run `claude -p "Reply with OK." --output-format json` and `claude -p "/context"` (local, free) in the
  project folder with lean-agent switched off (`--settings` `enabledPlugins` false for the installed `lean-agent@...`, checked live: a
  disabled plugin's tokens drop out of the first turn), in a throw-away thread-shaped folder and in the desk folder: clean / thread /
  desk side by side (first-turn input tokens measured, cost, and `/context`'s categories), skills and MCP switched off one at a time on
  the clean column, suggestions with the concrete step (plugins to switch off, `tools.thread.drop`, memory files into path rules,
  rules that never loaded, script candidates), capped at $0.25. Task mode (the `compare` skill, run in a thread after the user agrees to
  the cost) runs one read-only task clean and as a thread on the same model and effort and a haiku judge compares correctness and
  completeness. Reports: `~/.lean-agent/compare/<date>-<project>.md` and `history.jsonl`, names and numbers only; a private project is
  never compared. README section "Compare".

### Fixed (squeeze)
- **A long failing Bash command failed the whole tool call.** `squeezeResult` rewrote the Bash result as a string. The engine validates
  a hook's answer against the tool's output schema, and Bash's result is the record `{ stdout, stderr, interrupted, ... }` (a failed
  call's is its error text): the string answer was refused ("expected object, received string"), so any long output of a command that
  exited non-zero failed outright, and the successful ones, being records, were never squeezed at all. It now squeezes `stdout` and
  `stderr` of the record, keeps its shape and every other field, saves the full text first, and leaves every other shape (error text,
  content blocks) untouched.

### Changed (desk, threads, pane)
- **Effort defaults go up where mistakes are expensive.** Threads default to sonnet / effort **high** (was medium); `config.json`
  `threads.effort` and `lean_thread new|start` `effort` still override. `worker-sonnet` and `reviewer` run at effort high,
  `reader-sonnet` at medium (was low), `worker-opus` stays high, `worker-haiku`, `reader-haiku` and `explorer` stay low.
- **Reopen is a fresh session, never a resume.** `lean_thread reopen` (and the pane's Reopen) on a CLOSED thread starts a new
  background session in the same folder (same tN, project, worktree, branch; `--model` / `--effort` from `thread.json`) with a
  handover the mod builds: brief, project / worktree / branch, goal (a close keeps the cleared goal's text), notes.md, the thread's
  report history (oldest first, about 4k tokens, the newest report whole), its `lean_remember` items and queued desk messages. The
  old session id stays in `sids`; its conversation is never resumed. It also regenerates the thread's own CLAUDE.md from the current
  template (only when lean-agent wrote it), so a fresh session runs today's code and rules. Result: "tN reopened as a new session
  (old conversation kept read-only)". A parked thread's `reopen` still only flips the state.
- `resume` of a thread that is not closed stays a resume, except when `thread.json` `version` (the lean-agent version installed when
  its session started or was resumed) is older than the installed one: then it starts fresh the same way and says why. An unrecorded
  version is unknown and resumes. `close` clears the thread's goal itself; it never deletes anything.
- A `done` report is a handover: the thread template asks for branch, worktree path, last commit, pushed or not, open items and next
  step, and `lean_report` answers a done report that lacks most of them with a one-line reminder.
- **Thread -> desk direct.** `lean_report` (done, blocked, or `important: true`) and `lean_ask` still write the inbox (source of truth,
  pane, dedupe) and also `$.session.send` one compact line (`[lean-agent] t3 done: ... (close t3 when nothing is left)`) to the
  desk's session; the desk records its session id in `~/.lean-agent/desk.json` when it resolves as desk. The desk's `session.receive`
  hook (origin plugin lean-agent) marks that inbox row delivered, so the next prompt does not repeat it. A missing desk id or a refused
  or failed send falls back to the inbox alone (and the desk's own 10 s `prompt.submit` relay, `desk.autoRelay`), and the tool result
  says so. Verified live: a message sent from one background session to another session id on the same machine arrives as a peer
  message and starts a turn in an idle session. Desk -> thread keeps the inbox queue (read at the thread's next tool step, a wake for
  an idle one): for a running thread `$.session.send` would add nothing and could deliver twice.
- **Pane.** Every section header (Goals, Answers, Projects, Threads, Closed) is a toggle button with a count (`▾ Answers (14, 2
  unread)`); the fold state lives in `$.state` (declared in `types/index.d.ts`), so it survives redraws and mod reloads. Defaults:
  Goals open when there is a goal, Answers open, Projects folded, Threads open, Closed folded. Answers show the newest 5 and "show all
  (N)"; with more than 8 rows "show all" groups them by thread (foldable, the folded group shows its newest line). A row is a button
  that expands to the full report text; unread rows come first with a dot, read ones are dimmed.
- **Pane: Close.** Each thread row has Close (first press arms "Confirm close tN" for 10 s, the second closes through
  `lean_thread close`: stops a finished-but-alive session, clears the goal, no model turn); a working thread shows "busy" instead. A
  "Close all done" button appears when 2+ threads reported done and closes only those whose last report is done and whose session is
  not working (blocked, asking and working threads stay; the check is repeated at the second press). Closed threads move to a
  collapsed "Closed (N)" with a Reopen button each. A session waiting on a prompt nobody answers (`claude agents` `waitingFor`) is
  marked "needs you: open it in the app".

### Added (desk, threads)
- **Usage-limit auto-resume** (spec: `docs/usage-limit-resume.md`). A thread session blocked by the account's usage limit (`claude
  agents --json` state `blocked` without `waitingFor`) used to sit there until someone noticed. The desk's mod (every 60 s) finds
  the reset time (the thread's own mod records the exhausted rate-limit windows at the failed turn; else the last "You've hit your
  ... limit · resets 4pm (UTC)" line of `claude logs <id>`, parsed: `4pm`, `16:00`, `(UTC)` / `(GMT+2)` / IANA zones, `Nov 20, 4pm`,
  `in 2h`; anything else is no answer), and two minutes after it stops a lingering process (`claude stop`, wait until no pid) and
  runs `claude --bg --resume <sid> -- "The usage limit reset; check your worktree state and continue."` (queued desk messages ride
  along). Once per reset (`threads/tN/limit.json` holds the mark, set before the resume; a failed start gives it back, three tries),
  never for a parked or closed thread (marked cancelled, a later reopen does not revive it), never over a working or
  permission-blocked session. The pane row says "paused until 16:00" (instead of "needs you") and keeps Close.
  `desk.autoResume: false` in `config.json` turns it off. Not yet seen on a live limit: see the spec's last section.

### Fixed (desk, threads)
- Background threads blocked silently on permission prompts nobody answers. The `worktree` skill and the thread template say to create
  worktrees with `git -C <repo> worktree add <abs path>` under `~/.lean-agent/worktrees` and never with Claude Code's EnterWorktree
  tool (it asks for a path outside `.claude/worktrees/`); the thread template adds three work rules (edit files only with Edit / Write,
  one simple command per Bash call with absolute paths and `git -C`, never `cd`, no EnterWorktree). The skills contract fails when a
  skill, template or command names EnterWorktree without forbidding it.
- A worktree or branch folder no longer lands in `projects.json`: `project-add` refuses a path that is a linked git worktree, lives
  under `~/.lean-agent/worktrees` or is in `worktrees.json` (it names the main checkout to register instead), and `lean_doctor check`
  flags an existing entry whose path is a worktree (offering `project-remove`, which never deletes files).

### Fixed (desk skills, relay)
- The `pr` skill no longer promises the desk what strict mode refuses. Every step names its role: the desk only reads status
  (`gh pr view|list|status`, `gh search prs`, `az repos pr list|show`); create, comments, update and every push are "route to the
  thread that owns the branch". The host comes from the project's origin URL: github.com uses `gh`; dev.azure.com and
  `*.visualstudio.com` use `az repos pr list|show|create|update` (REST with a PAT as the fallback); a missing or logged-out CLI is
  reported plainly instead of "command not found".
- Desk strict mode allows those read-only forms (`deskBashOk` reuses the private-project guard's own gh/az read-only classifier,
  so the two cannot drift; no `--web`, `--output-file`, `--template`, pipe, redirect or expansion) and `git -C <dir> remote get-url
  <remote>` (to find the host). `gh search` is now read-only in private projects too.
- Skills offered to the desk no longer name thread-only tools or the desk's missing Write/Edit: each step says who runs it
  (`thread: lean_report; desk: tell the user`). The `goals` skill sets and clears through new `lean_thread` actions `goal-set` /
  `goal-clear` (tN, text): two enum words in a tool the desk already has, no new tool, the mod writes the file, and it works for a
  parked or closed thread that a `send` would not wake.
- `lean_thread new` refuses a project that is not registered and answers with the known names (nothing is created); `list` shows
  each thread's project; `commands/new.md` and the `thread` skill say projects come from `lean_thread projects`.
- Reports reach an idle desk. The engine's `$.prompt.submit` starts a turn once the session is idle, so a question or a `done` /
  `blocked` report now starts ONE desk turn with the unread reports (at most once a minute, never while a turn runs, never for
  `working` progress; `desk.autoRelay: false` in `config.json` turns it off and reports wait for the user's next message). A
  refused submit marks the reports unread again.
- Finished threads are closed by the desk: the desk template and `thread` skill say "close it yourself (and clear its goal); never
  ask a thread to close itself", the thread template says a thread cannot close itself and reports done, and a delivered `done`
  report ends with "(close tN when nothing is left)".

### Added (skills roles)
- Skills declare `roles: desk, thread` in their front matter. `hooks/skills-contract.mjs` (run by `skills-contract.test.sh`) checks
  that every `lean_*` tool a skill names exists for a role the skill is offered to (and is marked where only one role has it) and
  extracts the Bash commands a skill gives the desk; `hooks/skills-roles.test.ts` runs them through `deskBashOk`.
  `hooks/skills-desk-commands.ts` is generated (`node plugins/lean-agent/hooks/skills-contract.mjs --write`).

### Added (scripts, feedback export)
- **Scripts over models.** If a simple script can do a job (counting, summing, aggregating, listing, transforming, diffing,
  validating), run it instead of a model reading the data; and any script a session fabricates is audited and judged before it
  is reused. The thread template, the worker and reader prompts, the `learn` skill and the desk template say so (2-3 lines each).
- New tool `lean_script` (thread and desk) and skill `scripts`:
  - `propose` (thread): the mod copies the script into `~/.lean-agent/scripts/candidates/<name>/` with `meta.json` (purpose, run
    with `{script}`, inputs, outputs, author, project or `global`, created, sha256) and **never executes it**. A secret in the text
    refuses the proposal. A script about lean-agent's own data (`~/.lean-agent` files) is also filed in `feedback.jsonl` as
    a "candidate for lean-agent core".
  - Nudge: when a thread's Bash runs a script file it wrote this session from a scratch place (`/tmp`, a scratchpad, its own
    folder) and nothing proposed it, the next prompt carries one line, once per file: "you ran <file>; if it is reusable,
    lean_script propose it".
  - `audit`: a thread gets the brief for the new read-only `lean-agent:auditor` agent (sonnet/high, a fixed checklist: reads,
    writes, network, deletes, secrets, hardcoded values, determinism, error handling, other data); the desk starts a thread that
    does it. The auditor ends with a `LEAN-AUDIT` line and **the mod records the verdict** when the Agent call returns, applying
    its own rules: network, deletes or overwrites, writes outside the declared outputs, hardcoded values, a home path or email in
    the text, or a script right only for its original data are never `adopt` (they become `adapt` with the concrete changes); a
    secret is `reject`. Verdicts are `adopt`, `adapt` (changes), `reject` (reason); a tampered copy (sha256) is refused. There is
    no way to hand the mod a verdict: it is taken only from an auditor's Agent reply, only for the candidate folder that call's
    prompt names, once per script content.
  - The `run` line is a bare interpreter (python3, node, bash, sh, ruby, perl ...) then `{script}`, no inline-code flags, quotes or
    shell operators; `outputs` may not be a catch-all; inputs/outputs/purpose are one line and scanned like the script; a thread
    proposes only for its own project or `global`. The store is changed under a lock folder (threads and the desk are separate
    processes; a stale lock is moved aside by one taker, a holder releases only its own) and `lean_rules sync` generates a
    script's skill from the verified meta, only while it is still adopted, still the audited text, with an audit for exactly it.
    The mod also scans the text for network and delete patterns (never `adopt`); the auditor's other claims are its judgement,
    and `decide` is the human gate. The sha-256 moved to `sha.ts` (reviews and the script store share it).
  - `adopt` moves the script to `~/.lean-agent/scripts/<name>/` or `~/.lean-agent/<project>/scripts/<name>/` and writes a recipe
    skill `lean-agent-script-<name>` with `run: <command>`; `lean_rules sync` copies it into checkouts (git-excluded).
    `list`, `show`, `retire` (kept under `scripts/retired/`); a Bash run of an adopted script is counted in `scripts/uses.jsonl`.
  - Desk: the pane shows "Scripts: N candidates, M adopted"; `lean_script decide <name> adopt|reject` (desk only, with a reason, logged in
    `scripts/decisions.jsonl`) lets the user override a verdict. Adopting over an audit that said otherwise needs `confirm: true`;
    a script with a secret or a hardcoded home path or email is never adopted, not even by the user, and a script that was never
    audited cannot be adopted.
- **Feedback export, done by the mod.** `/lean-agent-feedback [notes]` (a mod command, any session, no model turn) and the desk's
  `lean_doctor` action `export` write ONE markdown file `~/.lean-agent/feedback-export/<YYYY-MM-DD-HHMM>.md` and print its path:
  the notes, the environment (running vs installed lean-agent version with a SKEW flag, `claude --version`, OS family), the doctor's
  problem lines, every draft in `feedback-drafts/` not exported before, the LEAN-FEEDBACK since the last export (counts by status;
  the `missing` / `refused` / `unverified` / `unreached` texts grouped and de-duplicated with counts; gap lines count as `missing`),
  the guard refusals (text, agent type, counts; the mod logs each refusal it makes, `src: "guard"`, to `refusals.jsonl`: the ONE file
  and the one writer, `appendRefusal`, that also takes the refusals workers report in LEAN-FEEDBACK as `src: "worker"` rows; the
  export counts the guard rows as refusals and takes the worker rows for the `refused` texts, and reads the `unverified` /
  `unreached` texts from the feedback rows' `unverifiedClaims` / `unreachedFolders`; `core-candidate` rows are skipped), the script candidates
  flagged for lean-agent core and the threads that reported `blocked`. It is anonymised by code, deterministically: home dir and
  any user's home folder (macOS or Linux style) to `~`, the OS user name, registered project names to project-A, B ... (a stable local map in
  `feedback-export/projects.map.json`, never exported; thread ids stay), emails, URLs other than the lean-agent repo, azure
  organisations, hex of 7+ characters, numbers after PR / issue / ticket words and `#`, tokens and keys. A final check REFUSES to write
  the file when a known private string survived and names the rule that missed. Over 40 KB the oldest and least repeated items are
  summarised. The stable project-name map lives in `~/.lean-agent/.private/`, not in the export folder; scp-style remotes, IPs,
  host names, env-style credentials (`DB_PASSWORD=...`) and a registered project's folder name are masked too. It never posts and uses no network; `skills/feedback` says: a single report is a draft as before (post with `gh` only
  if installed and only on an explicit yes), "export" is this.
- **Scripts are easy to update.** An adopted script keeps versions (`scripts/<name>/v1/`, `v2/` ..., sha256, author, date and audit
  verdict per version, `current` in `meta.json`) and a stable `scripts/<name>/run` that the rule line and the recipe skill always
  name, so an update never edits a rule or a skill. `lean_script update <name>` (thread or desk; a new file or exact `edits`) stores a
  pending version with a diff and the auditor audits only the change plus the checklist; a changed purpose or run line is shown in
  the verdict and needs the desk's `decide`. On adopt `current` switches and `run` is overwritten. `rollback <name> [version]` (desk;
  a thread gives a reason) switches back at once and is logged; `diff` and `show` print versions, verdicts, uses and failures.
  A failed Bash run of an adopted script is counted, two failures (or `report-bad <name> <why>`) mark it `needs-update` (rule line,
  `list`, desk pane; the next thread that uses it is nudged once to send a fix). A script edited by hand (sha mismatch) is
  `edited, unaudited`: no skill is shipped for it, the rule line says so, a thread run is warned about, a subagent may not run it.
  Hardening: the auditor echoes the sha256 of the text it read (`"sha"` in its `LEAN-AUDIT` line, taken from the brief) and the mod
  refuses a reply that does not match the stored text, so an audit started on an older text is never recorded against a newer one;
  version numbers are never reused (not after a replaced, rejected or rolled-back update); a rollback drops the update that waits; a
  thread changes only its own project's scripts and global ones (update, rollback, report-bad, retire, as propose); the desk's
  audit thread is started after the store lock is released.
- **"Can this be a script" lives in the rules.** On adopt, and at every `lean_rules sync`, the mod writes ONE line per adopted
  script between `<!-- lean-agent:scripts -->` markers into the rule of its area (else `_project`), regenerated from the store so
  learn/trim rewrites keep it, within the rule caps (overflow goes to `_project`, then one "N more scripts" pointer); retire removes
  it. `_project` gets once the line "Prefer scripts over model work ...". A thread's `lean_report` with state `done` is asked once per
  session whether a step could have been a script. `lean_rules stats` lists `scriptCandidates`: reported gaps that read like
  mechanical work (count, list, sum, find all, which files).
- **An audit adopts on its own only when the mod proves the script clean.** An `adopt` verdict used to adopt at once, on an auditor
  prompt the thread wrote. Now (1) the auditor's prompt must be exactly the brief the mod generated and returned to the thread
  (`briefBlock`): the guard refuses any other prompt for `lean-agent:auditor` (extra instructions, a stale brief), and the mod ignores
  a verdict whose prompt differs; (2) the script adopts by itself only when the run line is on the allowlist, there is no secret or
  privacy finding, no network or delete (the auditor's answer and the mod's text scan), no write outside its declared outputs (a
  stdout-only declaration with a file write in the text is caught) and nothing hardcoded; (3) otherwise, when the auditor said adopt,
  the status becomes `audited` and it WAITS for the desk (an update waits the same way): the pane's Scripts line lists it with
  Adopt / Reject (two presses, like Close), `lean_script decide` does the same, both logged as the user's decision (adopting over
  the mod's rules needs confirm; a secret, a privacy finding or a bad run line is never adoptable). `lean_script` `list`, `show`,
  `diff` and `audit` show a thread only its own project's scripts and the global ones.
  The proof is a heuristic, not a guarantee: the text scan sends to the desk whatever it cannot see (a program the script starts,
  code built at run time, a write through a variable mode, a shell redirect, a copy, text addressed to the auditor), and for a script
  that declares files the auditor's list of writes is the only check. The pane's Adopt / Reject are bound to the sha256 of the text
  that was shown (a script proposed again under the same name between the two presses is refused), `decide` refuses a run line off
  the allowlist, and a thread cannot replace another project's script by proposing under its name.
- Review fixes elsewhere: the handover prompt of a reopen is cut by bytes as well as characters (3-byte characters could pass the
  argv limit); a submodule or `--separate-git-dir` checkout (a `.git` file that is not `.git/worktrees/...`) is no longer taken for a
  linked worktree by `project-add` and the doctor; the daily-cap cache no longer counts a row appended during its own rebuild twice;
  `lean_doctor stats` ignores a `project` that is not a plain name; the folder lock re-reads the stale token right before taking a
  dead lock over.
- Rules: `lean_rules stats` counts only the loads from the project's own checkouts (a same-named rule of another project no longer
  hides this project's never-loaded one; a project with no registered folder counts every load, as before). The script-rule rebuild
  and a learn `record` take one lock folder per project (`.rules-lock`, shared lock code in `folderlock.ts`, also used by the script
  store), so a rule is never rewritten by both at once.
- The `auditor` agent type gets the explorer's built-in read-only commands; an Agent call for it with `allow-*` lines from a
  session that cannot own grants is refused like the other agent types.

## 1.0.4

### Added
- **Push approval.** The review-gate refusal named an override that did not exist. Now the desk's `lean_thread` has
  `approve-push` (tN, full sha, reason?): a signed (same HMAC store as `lean_review`), single-use record, valid 2 hours, logged in
  the thread's `history.jsonl`; the push gate accepts it like a green review. Only the desk has the tool; the record is bound to
  project, sha and thread, consumption is kept in the mod's store (a thread that rewrites the record cannot revive it), it is
  taken atomically and only when every pushed sha is covered. It is not bound to a remote or branch, and it is consumed when the
  guard accepts the command (a push that then fails needs a new approval). The desk template says to use it only when the user explicitly approved in the chat. The refusal says
  "ask the desk: approve-push tN <sha>" and prints the manual `git -C <worktree> push <remote> <branch>`. Private projects are
  still never pushed.
- **Read-only search without Grep/Glob.** This Claude Code build has neither tool. `lean-agent:reader-*`, `reviewer` and
  `explorer` now always run `rg`, `grep`, `find` (not `-exec`, `-execdir`, `-ok`, `-okdir`, `-delete`, `-fprint*`, `-fls`),
  `ls`, `wc`, `head`, `tail`, `cat` on paths inside `~/.lean-agent` (thread folders, worktrees) or a registered project (the session
  folder alone is no root), and pipes
  between such commands (and the built-in git reads). A strict scanner proves each pipeline plain: no redirect, substitution,
  `;`/`&`/`||`, and no unquoted glob, `{a,b}` brace expansion, word-initial tilde or `$`; quote patterns. Each command has an allow-list of flags (and `find` of predicates): any other flag, abbreviation or
  cluster letter refuses the command, so there is no `-exec`, `-delete`, `-fprint*`, `-L`/`-H`/`--follow`, `-f`/`--file`,
  `--pre`, `-z`, `tail -f`, `--files0-from`; any `..` word is refused. The desk may run the same under `~/.lean-agent`.
  The agent prompts, the learn / review / find / lean-mode skills and the templates say so.
- An Agent call for one of our agent types (`lean-agent:` or the bare name a grant also binds to) with `allow-cmd` / `allow-edit` lines from a session that cannot own grants (not a
  thread's own loop) is refused up front, with the reason.
- The worktree skill installs dependencies in a fresh worktree from the lockfile (`yarn install --frozen-lockfile` / `--immutable`
  by yarn version, `npm ci`, `pnpm install --frozen-lockfile`) through a worker and reports it; it never symlinks
  `node_modules` (borrowing only from a donor with byte-identical lockfile and `link:` / `file:` targets, and it says which),
  and it can **adopt** a worktree made with plain `git worktree add`.
- A thread can report `superseded: true` with `lean_report` (its brief was replaced by a later user message); the desk text and the
  pane row show it.
- New threads get the attribution setting in their CLAUDE.md (`attribution: off - ...`), from config.json `attribution` (default
  false); existing threads keep the file they have.

### Changed
- A session first resolved as thread tN records its id in `threads/tN/thread.json` `sids` (`sid` stays; the desk's saves keep ids
  written meanwhile), so a later start from any folder resolves by id; a closed thread or an id held by two records matches nothing. Every refusal of a role-bound tool says the tool, the role, where the session started and what
  its id matched.
- A tidy, once per version and also on `migrate`, runs for everyone, also on 1.0.x: `CLAUDE.md` guides that mention lean-agent and 1.0
  did not write, above a thread or worktree folder or under a project folder (the 0.45 ones tell threads to use the removed CLI),
  and `current-thread.json` (written by the 0.45 CLI; 1.0 never reads it) move to `legacy-0.45/` (an earlier backup is never
  overwritten). A user's own notes that do not mention lean-agent stay. `lean_doctor check` flags such files, also a per-thread
  one (that one is moved by hand).

## 1.0.3

### Fixed
- A subagent whose type cannot be read is `unresolved` (was `unknown`): a reader with no grants, refused with "agent type
  unresolved" so it can be reported; the debug log line `agent fields` shows what the engine gave. Verified live: the engine's
  AgentInfo carries `type: "lean-agent:explorer"`, which resolves, and the explorer ran `git ls-files` and `git log` with no grant.
  `git -C <dir>` for the built-in git commands may point into the session folder, `~/.lean-agent` and registered projects.
- A thread or desk keeps its role. A Bash `cd` into the repo no longer demotes it to plain (so `lean_rules` works after a
  `cd`, and the desk stays in strict mode wherever it moves); only plain -> desk/thread is promoted on a folder change. A
  session whose id is a thread's `sid` is that thread from any folder, and a thread/desk tool that would refuse looks the role
  up once more first. The learn skill and thread template say to use `git -C <repo>` instead of `cd`.
- Readers no longer depend on the brief for read-only git. `lean-agent:explorer` can always run `git ls-files` and `git log`;
  `lean-agent:reader-*` and `lean-agent:reviewer` can always run `git log`, `ls-files`, `show`, `diff`, `status` and `rev-parse`
  (a learn thread reported Bash refused for `git ls-files` / `git log`). Read-only by construction: one plain command, no redirect,
  pipe, quote-wrapped `; | < >`, expansion, brace, tilde or glob (`{ } ~ $ * ? [`; use Glob for patterns), no `-c` / `--config-env` / `--exec-path`, no `--output` / `-o` on log, diff and show, no `--ext-diff`,
  one absolute `-C <dir>` only inside the session folder, `~/.lean-agent` or a registered project (no `..`). `allow-cmd` grants still add on top; `other:explorer` and a bare `explorer` get nothing built in. Residual risk, accepted: the repo's own config can run programs for `status` / `diff` / `show` (fsmonitor, textconv), and `status` refreshes `.git/index`.
- The learn skill's explorer brief lists the area folders and points at Glob/Grep; the explorer prompt and the thread
  template say what is built in.

## 1.0.2

### Added
- Model and effort are pinned. The desk folder's `.claude/settings.json` gets `model: sonnet`, `effortLevel: high` (setup /
  `lean_doctor fix`, merged into an existing file; `lean_doctor check` reports a missing or different value; config.json
  `desk.model` / `desk.effort` override). Threads start with `--model sonnet --effort medium` instead of the user's default
  model (config.json `threads.model` / `threads.effort`, or `model` / `effort` on `lean_thread` `new` / `start`); the choice is
  recorded in `thread.json`, written to the thread folder's settings, and shown in `list` and the pane row. A resume passes
  no flags. The plugin's agents set `effort` (workers haiku low / sonnet medium / opus high, readers and explorer low, reviewer medium).
- The desk can answer "what projects do we have?": `lean_thread` gets `projects` (path, private, guards, learned rules with
  areas / last learned / stale, open threads; private projects hidden by the 0.45 private switch only with `all: true`),
  `project-add` (existing folder, real path), `project-remove` (unregisters only, refused while a thread uses it) and
  `project-private`. The desk pane has a compact Projects section, and the desk's CLAUDE.md says the desk may Read files
  under `~/.lean-agent`. A damaged `projects.json` is never overwritten; writes are serialised; a private project cannot be
  removed, and turning private off needs `confirm: true` (the desk asks the user first).
- The desk records what happened to its skill listing ("trimmed 5 -> 2", "format not recognised", "no skill_listing
  attachment seen"; names and counts only, never text) and shows it in the pane footer and in `lean_doctor check`, with the
  attachment and section names seen this session, so a report needs no debug log.

### Fixed
- The plugin's subagents are named with the plugin prefix in the Agent tool (`lean-agent:worker-sonnet`, `lean-agent:reviewer`,
  ...). The guard matched `/^worker-/`, so a real worker counted as a reader and could not edit even with an `allow-edit`
  grant. Only a type with exactly a leading `lean-agent:` is ours now (`lean-agent:worker-*` = worker; a bare `worker-x`
  from a user/project agent and another plugin's `x:worker-y` are readers). Grants bind with either spelling, `workerCaps`
  keys may be `worker-opus` or `lean-agent:worker-opus`, stats and feedback merge both spellings, and the templates, skills
  and README name the agents with the prefix. The spawned type is read from `AgentInfo.type` (what `$.agent.list()` names it);
  the code read `subagentType`, which that row does not carry, so every subagent counted as an unknown reader.
- **Open desk** no longer says "The Claude app is not running" inside the Claude app: a pane drawn on the desktop surface
  skips the check. Elsewhere the check calls `/usr/bin/pgrep` (`-x Claude`, then `-f` on the app binary path), and if the
  check itself errors `claude --desktop` is tried anyway and its real error is shown. The login opener uses the same two checks.
- Thread resume ran `claude --bg --resume <sid> -n <label> -- <prompt>`; any extra flag makes the CLI start a copy of the
  session. It now passes only `--resume <sid> -- <prompt>`. That continues the session itself only once its process has exited:
  a finished session whose process is still alive (listed with a pid, state done) is stopped first (`claude stop`, then
  waited for), a working one is never stopped or resumed (the listing is read again right before the stop). Closing a thread also stops a finished session that still has its process. If the CLI still prints "started a copy as <id>" the thread
  follows the copy (when the id names exactly one listed session) and the result says so.
- The desk's skill-listing trim did not take effect on a real Mac: the engine caches `prompt.attachment`, and a listing built
  while the session was still in its spare folder (role not yet the desk) stayed. The role change now asks for the
  attachments, sections and tool descriptions again. The filter also accepts renamed listing types (any name holding
  "skill"), backticked and `*` bullets, and a listing in the Skill tool's description; an unknown format is still left untouched.
- On the desk, the agent listing (`agent.offer`) and MCP-instructions sections/attachments are left out; the desk never spawns subagents.
- Closing a thread ran the nonexistent `claude agents stop <sid>`; it now runs `claude stop <id>` (first 8 chars of the sid).

## 1.0.1

### Added
- Setup without a model turn: `/lean-agent-setup` (check + fix, any session) and a **Set up lean-agent** button in the
  `/lean-agent` pane, which now works in every session (it opens by itself only in the desk): setup first, **Open desk** in a session that is not the desk,
  **Setup / repair** in the desk. One code path with `lean_doctor fix`.

### Changed
- The desk's tool pool is cut to the tools strict mode can allow (plus lean-agent's own), its skill listing to lean-agent's
  skills: far less context before the first message. `tools.desk.drop` still applies on top; threads and plain sessions are unchanged.

### Fixed
- A desk (or thread) session the Claude app pre-starts in a spare folder and then moves into the chosen folder now gets
  its tools, timers and git hooks: the role is decided again when the directory changes (`CwdChanged`, checked lazily at
  each turn and prompt too).
- Session start is fail-soft: one failing setup step no longer stops tool registration.
- `tool.list` now answers the engine's `{ value }` shape, so `tools.<role>.drop` takes effect.

## 1.0.0

One major release: lean-agent is now pure Claude Code.

### Changed
- The desk is a local Claude desktop session in `~/lean-agent-desk`; threads are `claude --bg` sessions, one folder each.
- Learned project knowledge is path-scoped rules (copied into `.claude/rules/lean-agent/`, git-excluded) instead of cards.
- Recipes are project skills. Budgets are cost-only. Threads run with an allow-list (Edit/Write inside the lean-agent folder, which holds their worktrees; Bash); `git push` needs a signed green review in registered projects only, shared branches are never force-pushed, and private projects are never pushed or published (an allow-list: only read-only gh/az calls pass, found anywhere in the command, unparsable commands are denied).
- A login opener (`com.lean-agent.desk`) waits for the Claude app and opens the desk; it never launches the app.
- New `doctor` skill and `lean_doctor` tool: check, fix, migrate.

### Removed
- The `lean-agent` CLI, all Python scripts, the hosted desk and Remote Control hosting without the app, desk switching,
  the `com.lean-agent.up` service, plan-window percentages and the hosted Live Map.
- Linux support: 1.0 is macOS-only (it needs the Claude desktop app). Linux users stay on 0.45.

### Migration from 0.45
- Automatic: the first session the 1.0 mod starts (any local session) unloads a leftover 0.45 service at once
  (`launchctl bootout`; `systemctl --user disable --now` for a Linux unit) so it cannot crash-loop after
  `claude plugin update` removed its files, then runs the idempotent migrate. If that fails the status line and the
  pane say "lean-agent 1.0: run migrate in the desk". Details are logged in `~/.lean-agent/logs/migrate.jsonl`.
- All open 0.45 threads are closed (a list is kept in `~/.lean-agent/legacy-0.45/`);
  goals, questions, recipes and the other state are converted or kept; cards are archived and re-learned with `learn`.
- The old service is unloaded and the old `lean-agent` command shim is removed.
- Kept from 0.45: plain pushes to `main`, `master`, `develop` and `release/*` (or a project's own `guards.push-deny` in
  `projects.json`) are refused at the shell level and in the pre-push hook; overrides: `LEAN_AGENT_PUSH_GUARD_OVERRIDE=1`, and
  pushes to a local path / `file://` URL are not checked. Residual risk (documented): a push hidden in `python -c`
  is not parsed by the shell guard; the pre-push hook is the backstop.

See `docs/design-1.0.md`.
