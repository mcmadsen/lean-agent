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
- [Skills](#skills)
- [Workers](#workers)
- [Learned rules](#learned-rules)
- [Reviews and the push gate](#reviews-and-the-push-gate)
- [Budgets](#budgets)
- [Guards](#guards)
- [State files](#state-files)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## How it fits together

| Piece | What it is |
|---|---|
| **Desk** | A local Claude desktop session in `~/lean-agent-desk`. Its generated `CLAUDE.md` makes it a router: it never reads code or edits files, it starts and talks to threads |
| **Threads** | Background sessions (`claude --bg`), one folder each under `~/.lean-agent/threads/tN`, visible in the Claude app. A thread works in its own git worktree and reports back with `lean_report` / `lean_ask` / `lean_goal` |
| **Workers** | Subagents a thread starts: haiku for routine edits, sonnet by default, opus only when the user asks for it and approves it in the pane; read-only readers and a reviewer (always sonnet) |
| **Pane** | The desk's side pane: what needs you, one card per thread, the inbox by thread, usage tokens and the desk's context at a glance ([The pane](#the-pane)) |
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
  **Close** (press twice; Close never touches a working thread) and **Refresh**. (Since 1.0.33 the pane is cards, folded: see "The session's own pane" in "The pane overview" below; the content listed here is in those cards.) A closed or missing thread shows one short card. Data is
  read through short caches (session listing 8 s, git 15 s, cost 30 s), so many open panes do not multiply the work.
- **New thread** (`lean-agent-new-thread`): a title field, a project (the registered ones or none), model (default, haiku, sonnet, opus;
  opus is labelled "needs your Approve press"),
  effort (default, high, medium, low; "default" leaves the field out, so sonnet / high or `config.json` `threads.model` /
  `threads.effort` apply exactly as for the tool), a multi-line brief (the engine's `Input` takes `rows`) and **Start**. Start runs the tool's own `new`
  code, no model turn, then opens the new thread's pane. Picking opus shows a note and a Reason field (why sonnet is not enough);
  Start then creates the thread but starts no session: the request waits in "Needs you" (see "Expensive models"). An empty title or brief, a title or brief that is too long and a project that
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
- **Names.** Every fresh start and restart passes `-n "tN · title"`, then `"tN · title (2)"`, `"(3)"` for each session that replaces an
  older one. After a start or wake the name is read back from `claude agents`; when the app lists another one, the reply says so.
  Claude Code 2.1 names a background session only when it starts (`claude --bg -n`; `claude --bg --resume <id>` takes no flags) and
  has no command or flag to rename one, so lean-agent leaves the name as it is (it does not edit the app's files); the doctor
  row says which sessions show another name, and a restart gives the right one.
- **Superseded sessions.** After a fresh session replaces an old one, the old one is removed from the app's list with `claude rm <id>`
  (its conversation is kept; never `--discard-unpushed`, never `--force-remove-worktree`; never a session whose process is alive or
  working, never the one just started, never one outside the thread's folder). A refusal ("not safe") is logged in the thread's
  `history.jsonl`, said in the reply and left. `{ "threads": { "removeOld": false } }` keeps them all. The doctor row **stale thread
  sessions** lists stopped sessions of threads that have a newer session; `doctor fix` removes them the same way.
- **A restart or fresh start says what it costs**: "new session: handover about 3.2k usage tokens (first turn, estimate); the old
  session's conversation is not resumed" (the handover at about four characters a token, counted as uncached input;
  the guide and tool listing are not counted).
- The thread's `CLAUDE.md` is regenerated from `thread.json` at every fresh start (no stale `model:` line after a model change), and
  says that tools which start the shell in the worktree are fine while the thread itself never `cd`s (absolute paths, `git -C`).

`/lean-agent` opens the pane. Threads run with an allow-list: Edit, Write and Bash inside their own worktrees and the
lean-agent folder without asking. Pushes stay behind the review gate and the private-project rule.

## The pane

(1.0.32 redrew the desk pane as one list of sessions with a Health card: see "The pane overview" below. The description here is the 1.0.31 layout; the "Needs you" and "Inbox" sections of it are gone.)

Top to bottom (the desk's pane; any other session sees only the way to the desk or to setup):

1. **Header.** The desk's model and effort as a chip (`[sonnet/high]`; `≠ pin` and a yellow line when the desk really runs another
   model), the window's usage tokens with the 5 h and 7 d percentages (`window 1.2M tokens (1%) · 7d 65%`), the desk's context as a bar against `deskTokens` (green, yellow from 80 %, red from
   100 %) with **Restart desk** beside it from 80 %, and the version and refresh time, small and dim. The one-time line "lean-agent set
   sonnet / high" is drawn for 30 seconds after it first appears; after that the chip says "(set by lean-agent)".
2. **Needs you (N)**, only when something waits: a thread blocked on an approval (**Open tN** opens its own session, where you
   answer; the card goes away as soon as the thread works again), an unanswered thread question, a report that is ready to push (its sha and branch, review green, not yet pushed: "ask the
   desk to push"; there is no push button, the desk pushes), a blocked thread or one waiting on a prompt, a script waiting for your
   Adopt / Reject, and the desk over its context limit. Each is a card with its button.
3. **Threads.** One bordered card per open thread, coloured by state (green working, yellow asking / approval / waiting / paused,
   red blocked, dim done / idle / parked). Line 1: id and the whole title (it wraps). Line 2: model/effort, the state as ONE word,
   the branch, the review verdict (`review green`, `review not green`, `no review`) and today's cost. Line 3: the last report on one
   line. Buttons: **Open** (the thread's detail pane), **Resume** / **Start**, **Restart** and **Close** (both press twice). The
   branch, commit and verdict are read from the thread's latest reports and the signed review record of the commit they name; a
   record whose signature does not verify counts as "not green".
4. **The inbox is on each card, folded.** Every thread card carries its own inbox: a small chip with the unread count ("3 new", amber
   when the thread has something in Needs you; nothing when nothing is unread) and one toggle, **Show messages** / **Hide messages**.
   The messages are folded by default, even when something is unread; the chip is the only sign, so nothing is hidden silently. Unfolded:
   unread rows first, then the last 5 read ones ("show all" for the rest), at most 20 rows, each with **ack** / expand. Folding
   acks nothing, and the folded state is the pane's own (not saved as read). A done thread stays one row: its chip is the toggle, and with
   nothing unread the toggle is behind "more". The **Inbox (N unread)** section at the bottom is only for senders that have no card (the
   desk itself, closed threads, system notices), its groups folded the same way; when every row belongs to a card it is hidden. The
   header row of Threads shows the total ("N unread") and **ack all**. A read row older than 7 days is archived: hidden here, still in
   `~/.lean-agent/desk/inbox.jsonl`. Pressing **ack** on a row acks only that row and never moves the desk's own read marker. Not judged
   visually here (no desktop app in the container): the specs check the tree, not the look.
5. **Goals, Closed and More:** since 1.0.35 there is no More card and no Goals section; see "The pane overview" below (goals: `/lean-agent:goals`, projects: `lean_thread projects`, scripts: `/lean-agent:scripts`).
6. **Actions.** **New thread**, **Feedback export** (the anonymised export file of `/lean-agent-feedback`, sent where `config.json` `feedback.destination` says: the button names it, e.g. "exports to ~/Downloads"; a GitHub post only after your Approve),
   **Setup / repair** (in the unfolded header card since 1.0.35, no longer after the sessions) and **Restart desk** (on the header line, always).

In the minimized widget form (Claude desktop), the pane draws a glance and no button, because clicks may not reach it: threads
running and blocked, how many need you, the desk's context in percent and the window's usage tokens. On a narrow body (under 50 columns) the
rows get shorter and the buttons wrap; the tree is the same on the terminal, the desktop app, VS Code and mobile.

**Notifications.** The desk shows a toast, once per event, when a thread enters "Needs you" (an approval, a question, a report ready
to push, a blocked thread) or reports done. A script decides, no model is involved. The first pass after an install only records what
is there. `config.json`: `{ "notify": { "toast": true, "sound": false } }`; `toast: false` silences it. `sound` does nothing yet: the
engine plays only an audio file the plugin bundles, and lean-agent ships none (speech would read thread titles aloud, so it is not
used either).

**Header, Dismiss, tips.** "lean-agent is not set up" and the Set up button show only while the setup itself is missing; other doctor
findings read "Doctor: N findings (F fix, I info)". Every Needs-you card (a question, a prompt wait, an approval, a blocked or stalled
thread, a ready report, a model or write request, a script) has a two-press **Dismiss**, and every line at the top (budget alert, notice, doctor finding, plan window,
the message of a pane action) a one-press one: it is logged in the history (who, when, what), hides that item until a newer one of its kind arrives (a
newer question, prompt wait, blocked report; the next threshold or day; changed text), never answers a question, and the record stays. "Needs you (N)" and
`lean_thread list` leave dismissed items out; "N dismissed" has a **show** toggle. `lean_thread dismiss tN`, `dismiss tN kind:<kind>` or `dismiss notice <id|all>` does the same on your word. `/lean-agent:list` lists threads
(`/lean-agent:threads` is the old name). When you ask the desk for something a direct command does, it adds one line "Tip: do this directly
with /lean-agent:review <pr>" (once per command per day, quiet for a week after you used the command; `config.json` `"tips": false` turns it off).

### Approvals of a thread's denied action

A PR reply or comment, a work item comment or update and a GitHub PR comment no longer wait for this: the thread asks with `action` and
the desk sends it after your yes (next section). For any other action Claude Code's permission check denies in a thread, the thread
reports `blocked` with the exact action and the pane shows "tN needs your yes in its own session". You answer **in that session**
(**Open tN**). The desk never
asks you for it with a question and never passes a yes on with `send`: Claude Code's permission check is not bypassed by a model or a
message, and the classifier reads a relayed yes as the model undermining oversight. A plugin hook cannot carry the decision either:
`PermissionRequest` answers asks that go to a person, a classifier's denial is not one, and `PermissionDenied` can only say `retry`,
which runs the same check again (read from the engine's typings, not measured live; details in the changelog). The card exists only
while the thread is really blocked: not working, and no tool call since its report. A thread reports `blocked` with an `approval`
only for what the permission check denied, never for something it decides itself (a subagent cap, a model choice). An expensive model
is the pane's Approve, a push the desk's `approve-push`.

### When Claude Code's permission check denies a worker (no prompt exists)

Claude Code's auto-mode classifier can deny a thread's worker call ("Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions]"). In a background session that is a denial, not a question: **there is no permission prompt and nothing to press**. lean-agent says so (the pane card and the desk text read "no permission prompt exists for tN: the auto-mode classifier denied a worker call (reason ...)") and never shows an `Open tN` button unless the session list (`claude agents --json`) shows a real prompt. What helps:

1. **The thread does the step itself.** After a denied worker call the thread's own Edit / Write / NotebookEdit / Read / Grep / Glob are allowed in its registered worktrees (plus the worktree folders and absolute paths the denied brief named) for the rest of that session, never in lean-agent's own state. The engine's own permission check still judges each edit. Logged as `delegation-denied` with the reason category.
2. **Retry with a narrower brief.** A broad brief ("remove all legacy code across several packages and docs") looks destructive to the classifier; a small additive step does not. ONE file plus its spec, the exact change, one test command, an additive step first, your own words quoted as the authority (the mod gives the thread the ones it recorded), never one worker for a repo-wide removal or rewrite. A script checks the denied brief and says "this brief is broad: split it" with the counts.
3. **Let the thread edit its worktree itself (your word).** Say it in the chat ("let tN edit its worktree itself", "go ahead, do it yourself"), press the pane's **Let tN edit its worktree itself** button, or answer the desk's question: the mod makes a signed grant (the thread's registered worktrees only, 24 h or until the thread closes) and shows your words in the pane ("tN may edit its worktree itself (your words: '...')") with a **Revoke** button. The mod only accepts words you typed that name the thread and carry an instruction; no tool action or thread text creates a grant. `/lean-agent:allow-edit <tN>`, `/lean-agent:revoke-edit <tN>`, or type "stop editing" / "revoke". Counted as `self-edit-grant`.

### Files for your folders: `lean_thread deliver`

A thread never writes to Downloads, Desktop or Documents itself (a worker gets EPERM on macOS, and a hook refuses it). It writes the file you asked for to its `scratch/` folder and the desk calls `deliver` (tN, file, to, name?): the mod copies it when your recorded words of the last 24 h name the folder or say "save" / "put it in"; otherwise the desk asks you with a question that names the file and the folder. Since 1.0.36 the mod keeps a ledger of what it delivered (see "1.0.36 fixes"): the same file is never copied twice, and a different file at the target is replaced only when you say "overwrite". If macOS blocks the Claude app from the folder, the reply says exactly where to allow it: System Settings > Privacy & Security > Files and Folders (or Full Disk Access).

**Overwrite questions and standing delivery rules (1.0.37).** When the target holds a different file the question is a list, one option per line ("Overwrite: ...", "Save as a new copy: ...", "Do not save: ..."), and the typed-word hint is a separate last line (`You may also type "overwrite" (first word of your message).`). The answer is matched by the option's LABEL, whatever description text the desk pasted. A message counts as the typed answer only when it STARTS with the word "overwrite" ("overwrite", "Overwrite it", "overwrite - and also ..."); "I would not overwrite this" does not, and the `/lean-agent:remember` message that merely holds the word never does (that was why a saved rule seemed to work once and then asked again). With several questions open the reply says which one the word applied to ("the question for notes.md is still open"). To stop the question for one file, type `/lean-agent:remember "Overwrite plan.md in Downloads without asking me."`: the reply says what it will do ("applies to deliver of plan.md in Downloads when the target is your last delivery, unedited") or, for a text deliver does not recognise, "this has no effect on deliver". Such a rule (scope desk, global or the thread's own) lets `deliver` replace the file without the question only while the target's hash equals the thread's ledger entry, that is the mod's own unedited delivery (the old file stays as `<name>.bak` unless `deliver.keepBackup` is false). An edited target, or one the ledger does not know, is asked about anyway and the question says why the rule did not apply. A desk `lean_memory add` of such a text stays refused: only your own typed command stores it. `lean_memory list` shows each item's source, and the Health card lists "overwrite plan.md in Downloads without asking (typed by you)" under Standing approvals with a **Revoke** button (the memory retire path).

### Cleaning up worktrees: prune (1.0.37)

`lean_worktree prune` (a thread, for its project) and `lean_doctor worktrees` (the desk, every project) analyse the linked worktrees by script, with no model call, and print one line each plus totals and the disk the safe ones hold (`du`, KB): **SAFE** when nothing is uncommitted (untracked files that are not ignored count) and nothing unpushed, the branch is merged into the default branch (or its remote branch is gone or merged, or its PR is closed or merged when the forge answers), the owner thread is closed, gone or none, it is not `shared`, no running session has it as its cwd and it has been idle for `worktrees.pruneMinDays` (default 3; 0 = no age rule). **KEEP** says why (`dirty: 3 files`, `unpushed: 2 commits`, `branch not merged: 1a2b3c4d`, `owner t5 open`, `shared`, `too recent`, running session). **REVIEW** means git or the forge did not answer: nothing is guessed. By default only worktrees in `worktrees.json` count; `worktrees.pruneUnregistered` adds the other linked worktrees git lists for the repository. The main checkout, a project's own folder and the current session's folder are never candidates. The analysis is a dry run; `lean_worktree prune-confirm` (or `lean_doctor prune-worktrees`; both run only on your own typed order, for example "prune the worktrees": a question like "which worktrees could I prune?" is no order, and one order is one cleanup) removes exactly the SAFE ones with `git worktree remove` (never `--force`), drops their registry entries and says what it removed and kept (git deletes the ignored files of a removed worktree, `.env` and `node_modules` included: the dry-run line names them). It never deletes a branch and never touches a KEEP or REVIEW worktree. The doctor shows "N worktrees are safe to prune (X GB): lean_doctor prune-worktrees" as a grey info line (local git only, no network); the rest keeps the old "registered to a closed thread" text.

### Where the feedback export goes

`/lean-agent-feedback`, the pane's **Feedback export** and the desk's `lean_doctor export` always write ONE anonymised, size-capped file to `~/.lean-agent/feedback-export/<YYYY-MM-DD-HHMM>.md`. What happens next is your choice (`lean_config set feedback.destination folder`, or `config.json`):

| Key | Values | Meaning |
|---|---|---|
| `feedback.destination` | `"local"` (default), `"folder"`, `"github"`, `"folder+github"` | `local`: the file stays in the export folder. `folder`: the mod also copies it into `feedback.folder`. `github`: the mod also offers it as a public GitHub issue. `folder+github`: both |
| `feedback.folder` | a path, `~` expanded, e.g. `"~/Downloads"` | used by `folder` and `folder+github`; a real folder under your home (not hidden, not lean-agent's own state) |

A wrong value falls back to `local` and shows as a `FIX feedback export` row in `lean_doctor check`. The pane's footer button names the destination.

**Folder.** After the private-string check passed, the mod copies the file by script (no model, no desk turn) as `lean-agent-feedback-<stamp>.md`, never over an existing file (`-2`, `-3` ...). A folder that does not exist or is not writable falls back to the local copy and says so.

**GitHub.** Posting is a remote write to a PUBLIC repository, so it is never automatic. The export ends with ONE request card, "post a public issue on the lean-agent repo", with the exact title and the full anonymised body. Only your Approve, bound to that request, makes the mod run `gh issue create` (by argv, no shell, no labels; the result is the issue URL). The repo is fixed: any other is refused. No standing approval, `allow` grant or own-PR default ever covers it, and a thread cannot ask for it. If `gh` is missing or not logged in, the export says so and keeps the local copy. Not tested against a real GitHub: check the card, then Approve.

### Remote writes go through the desk (typed actions)

A thread may not make a remote write itself (Claude Code's permission check or classifier denies it, and the user would have to answer
in the thread's own session). So it asks, and the desk's mod performs the write after the human said yes, the way `push` already works:
no model ever bypasses a permission check, and no hook carries a decision.

1. The thread calls `lean_report` (state blocked) with `action: {kind, params, why}`. The kinds are a fixed table
   (`hooks/deskactions.ts`), nothing else: `ado-pr-reply` {org, project, repo, pr, thread, body, status?}, `ado-pr-thread-status` {org,
   project, repo, pr, thread, status}, `ado-pr-comment` {org, project, repo, pr, body}, `ado-workitem-comment` {org, project, id, body},
   `ado-workitem-update` {org, project, id, fields: state, assignedTo, tags, title, description, acceptanceCriteria, iteration, area,
   priority, severity, or an allow-listed reference name; see "Work item writes"}, `gh-pr-comment` {repo (owner/name), pr,
   body}, `gh-pr-thread-resolve` {repo, pr, thread (the review thread's node id)} and `batch` {items} (below). An unknown kind or param
   is refused with the list; pushes, merges, deletes and settings changes are not in it.
   - **Thread status.** `status` is one of active, fixed, wontFix, closed, byDesign, pending (case-insensitive; sent as the REST value in
     `PATCH .../pullRequests/<pr>/threads/<thread>?api-version=7.1`). `ado-pr-thread-status` sets it alone and is rendered "set thread 7
     of PR 42 to fixed". An optional `status` on `ado-pr-reply` is the same ONE request and ONE approval: the card shows the text AND
     "then set the thread to fixed"; the mod posts the reply, then sets the status, and only if the reply worked. The result says what
     happened to each ("reply: done; status: failed (...)"); a reply that fails sends nothing and the request stays retryable, a status
     that fails after the reply leaves the request used (the reply is never posted twice) and the thread asks again for the status.
     `gh-pr-thread-resolve` is the GitHub twin (`gh api graphql`, the `resolveReviewThread` mutation, argv only).
   - **One approval for several writes.** `action: {kind: "batch", items: [{kind, params}, ...]}` holds up to 10 items of the kinds above
     for ONE target (the same org, project, repo and pr, or the same GitHub repo and pr; a second target, a nested batch or an eleventh
     item is refused); work item writes (update, comment, create) of ONE org and project may span several work items, up to 30 (see "Work
     item writes"). The question and the card list every item, numbered `1/3 ...` in order, with its exact
     text; the check code hashes all renderings, so one Approve covers exactly that list. The mod runs them in order, stops at the first
     failure and reports each ("1: done; 2: failed (HTTP 409); 3: not run"). Deny, Edit first, expiry and the hash check work as for one
     write; once any write went out the request is never repeated whole.
2. The mod stores the request in its own store, signed (HMAC with the review key, like the push approval): id, thread, kind, params, the
   exact rendering (method, URL, body) and the sha256 of it. The pane's "Needs you" shows "t5 wants to reply to PR thread 7 on PR 42
   (org/project/repo): <the exact text>" with **Approve** / **Deny** (two presses each), and the desk's inbox line says what to do.
3. The desk runs `lean_thread action-list`, which prints the question to ask; the desk asks the user with AskUserQuestion, pasting it:
   it names the request id, a check code and the exact text, with the options Approve, Deny, Edit first. The mod reads the user's answer
   from that tool's own result (`answers`, question text to the label chosen) in the desk's `tool.call` hook and records it for that one
   request, only when the question the user saw carried the id, the check code and the exact text. A model cannot stand in for it: an
   `answers` field in the call's input is refused, free text is no choice, and a spec reads the sources to keep the answer's writers to
   the question hook and the pane's press.
4. `lean_thread approve-action <id>` (desk only) is refused unless a signed human Approve for that request id and text is on record, the
   request is under 2 h old and unused, and the text derived again from the params still has the signed check code. Single use. A model-made
   call, another request's answer, a changed text, an expired or already used request are all refused with the reason.
5. The mod sends it, never a model and never the thread's shell (argv, no shell): Azure DevOps through `az account get-access-token
   --resource 499b84ac-...` and `curl` with the token and the body on STDIN as a curl config (never in an argument list, a log or an output),
   GitHub through `gh api` with the body on stdin. It records the result (id / URL, or the error) in the thread's `history.jsonl` and sends
   the thread a message so it carries on. A failing send leaves the request approved and unused and says why; a connection that broke
   after the request may have arrived is marked used (never sent twice) and the thread is told the outcome is unknown. Deny tells the
   thread "denied: report blocked or continue without it"; Edit first sends nothing and the thread makes a NEW request (new id, new check
   code) with the changed text.

Not run live: the answer is read from the engine's typed `AskUserQuestion` result (`{questions, answers, response?, annotations?}`, as
`next(e)` of a `tool.call` hook resolves it; the 1.0.14 note that `classic.PostToolUse` carries `tool_response.answers` is the same
data); the specs drive a stand-in for that tool beneath the plugin. If a real session's result turns out not to carry the answers, the
desk says so ("could not be read by the mod") and the pane's Approve / Deny on the card is the human's decision instead.

#### Standing approval for status changes (never for text)

"Ask nothing of me" for the low-risk writes: only `ado-pr-thread-status` (status fixed, closed or active) and `gh-pr-thread-resolve`, never a
reply, a comment, a work item update or any kind that carries text. Two ways, and both are the user's own act:

- **From the card.** A Needs-you card of such a request (and the desk's question) has a third choice, "Approve, and allow status changes on
  this PR for 24 h" (two presses in the pane). The mod sends this request and stores a signed grant {thread, org / project / repo / pr (or
  the GitHub repo and pr), kinds, statuses, expiry}: valid 24 h or until the thread closes, for that thread and that PR only, logged in the
  thread's `history.jsonl` (`standing-grant`). A tool cannot create one: no action kind, report or message writes the grant store, and a
  spec (in `skills-contract.test.sh`) keeps the writer to the human's answer (the pane press, or the answer to the desk's question as the
  tool result carries it).
- **A rule you write yourself** in `~/.lean-agent/config.json` (sessions cannot write that file; the guard refuses it; type `/lean-agent:config actions.standing <the JSON list>` in the chat box and the mod writes it, see Settings):
  `"actions": { "standing": [{ "project": "Shop App", "kinds": ["ado-pr-thread-status"], "statuses": ["fixed"] }] }`. `project` is the
  Azure DevOps project (for `gh-pr-thread-resolve`: the repo, `owner/name` or the name, or the lean-agent project of the thread). The rule
  is not bound to a thread or a PR. Only fixed, closed and active can be named.

With a grant or a rule, a request of those kinds is executed by the mod at once, by the same executor as an approved request (signature,
hash re-check, token on stdin), reported to the thread in the `lean_report` reply, and shown in the pane as "sent under your standing
approval: set thread 7 of PR 42 to fixed" with a **Revoke** button for a grant (a rule is removed with `/lean-agent:config reset actions.standing`). A `batch` is
covered only when EVERY item is covered; one reply or comment in it, another PR, another thread (for a grant) or another status and the
user is asked as usual. `lean_thread action-list` shows the active grants and the number of rules; the desk does not ask again.

#### Approvals: in advance or by question

A thread's remote write goes out in one of two ways, both the human's: **in advance** (a written accept of the user's own, below) or **by
question** (the desk asks with AskUserQuestion, naming the exact text, as above). A request whose every write is inside a live written
grant is sent at once; anything else is asked.

- **The user's words, captured by the mod** (`hooks/humanprompts.ts`). In the desk session the `prompt.submit` hook keeps the user's own
  prompts of the last 24 h (text, time) in the mod store. The engine says where a prompt came from (`origin.kind`, a closed set it sets itself,
  which no hook can change; and `isMeta` for a prompt the person does not see as typed): only `composer` (the person's Enter, typed or queued,
  or a click on a transcript link) and `bridge` (the person's message through Remote Control, phone or web) are recorded. A thread report
  relayed into the desk (a plugin's own `$.prompt.submit`, origin `plugin`), a scheduled wake, a task notification, another session's
  message, a channel, the SDK host, an `unclassified` turn and any `isMeta` prompt are never recorded, and a hook's added context is not part of the
  text. In a session an app shows (the Claude desktop app, an IDE, a phone) the person's typed turn arrives through the SDK host (`sdk`): it is recorded there, and only there; a `claude -p` run from a shell is `sdk` too but has no app surface, so it records nothing (and a subagent may not start a Claude session at all). An event with no `origin` records nothing: the desk then always asks. The engine marks no paste (it is expanded into
  the text), so a prompt longer than 1500 characters is not recorded: an instruction is short, a long one is a pasted document. Nothing a tool
  call or a thread writes lands there.
- **The advance accept.** `lean_thread allow-writes` {tN, target: {pr: number or URL | workitem: id}, kinds?} (or the user's command
  `/lean-agent:allow <tN> <PR or wi <id>>`, whose text is the user's prompt and counts as the instruction itself). The desk model may PROPOSE the
  scope; the mod creates the grant only if ONE recorded human prompt of the last 24 h (a) names that target (the PR number or its URL, the work
  item id: digits match as a whole token, never inside 1042, 142, 42.5 or 1,042; a number after "work item" is not a PR) and (b) carries an
  instruction for that work from the script table in `hooks/writeinstr.ts` (fix | resolve | address | answer | reply to | handle | respond to |
  close | update ... comments | threads | review | feedback | PR | work item, or approve | allow | go ahead | yes ... writes | replies | comments; a
  verb right after "don't" / "never" does not count). No model judges it. Otherwise: "no written instruction from the user covers <target>:
  ask with AskUserQuestion", nothing is created.
- **The grant** is signed (the mod's key) and holds the thread, the exact target (org / project / repo / pr or work item, read from the thread's
  project remote when only a number was written; a URL proposed without the URL in the user's words must be the project's own repo), the kinds
  (a PR: reply with its status, thread status, comment; a work item: comment, update), an expiry (24 h, or the thread closing), a cap of
  writes (`actions.maxWritesPerGrant` in `config.json`, default 40; a reply with a status is two) and the quote of the words it rests on.
  It replaces a grant of the same thread and target. The grant row is re-signed with each count, so a hand-edited row is no grant.
- **Execution.** A request whose EVERY item is inside a live grant (same thread, same target, allowed kind; a batch only when all are) is sent by
  the mod at once through the same executor as an approved one (signature, hash re-check, token on stdin), counted against the cap, logged in
  `history.jsonl` (`writes-sent`, with the grant id), reported to the thread in the `lean_report` reply, and shown in the pane as "sent under your
  instruction '<quote>': reply to PR thread 7 on PR 42 (...): <text> (write 3 of 40)" with a **Revoke** button. GitHub: `gh-pr-comment` is
  covered like the Azure kinds (its repo and PR are in the request); `gh-pr-thread-resolve` only after the mod verified by a read (`gh api graphql`,
  the thread node's pull request and repository) that the thread belongs to the granted PR, else it is asked. Never covered by any grant: pushes,
  merges, deletes, permission or settings changes, kinds outside the table, a target the user did not name, another thread's request.
- **Revoking** only takes power away: the pane's Revoke, `lean_thread revoke-writes` (tN or id), `/lean-agent:revoke <tN>`, or the user typing
  "stop writes" / "revoke" (with a tN or a PR number it takes only those; alone it takes all, and the 1.0.24 status-only grants with them).
  A closed thread keeps no grant. No `lean_report` action, thread text or tool call creates or extends a grant; only `allow-writes` with the
  user's recorded words does.

Not run live: the engine's `origin` stamps (specs drive the recorder with the documented values), the pane line and Revoke button on a real
surface, and `gh api graphql` against GitHub (specs use canned output).

Avoidable blocks: `lean_doctor refusals` groups the guard's recorded refusals by pattern with a count and a one-line fix, and the
doctor shows a `note top refusals` row when one pattern repeats (config `refusals.repeat`, default 3). Every refusal of the execution model
(desk routing, thread orchestrate, worker budgets, briefs, grants, `lean_run`, desk actions, trimmed results, the auto-restart guard, the review
and external-review gates) is one record (role, rule id, short text, version) in the same file, and a tool a session or worker needed and
did not have (or a worker's `split:` / `missing:` / `refused:` line) is a `missing-tool` record: the feedback export lists both, under "Guard
refusals" and "Missing tools". `lean_thread new` takes
`allowEdit` (absolute paths, at least two levels deep) and `allowCmd` (plain read-only commands): they are written into the brief as the
exact lines the thread copies into its workers' prompts, for work that needs a path outside the worktree (a repo's `.claude/skills/...`
file). No allow rule is added to any settings file to get past a classifier, and the guard is not widened for anything that writes or runs
a program.

#### Approvals: exact labels, reason codes and how a request ends (1.0.31)

**Exact label.** The desk's question offers Approve, Deny, Edit first and, for some requests, "Approve, and allow this kind on this PR (or work item) for 24 h". An answer is one of them only when it is exactly that label (spaces at the ends are ignored); a prefix, a different case, a part of a label or a position never counts. The plain Approve sends that request once and never makes a standing approval. Your typed words keep the 1.0.28 rule (a clear "yes" is one Approve; "always approve" is the 24 h choice where the request offers it).

**Where a 24 h approval came from.** Its record says whether you pressed the pane's button, chose the dialog's option or typed words. At the desk's start and in `action-list` the mod checks each one against your signed answer. One without a matching press is revoked and marked "recorded without your choice" (reason and time kept as evidence, a FIX row in the pane). Approvals made before 1.0.31 that name no request cannot be judged and stay. The pane's 24 h button records your choice and sends the request it is on once; if the request was already approved with the plain Approve, it is sent once and the pane says no 24 h approval was made.

**Why an answer was not recorded.** The reply names the first thing that is wrong: no such request; already resolved; not pending; id or check code mismatch; text differs (the heading, the exact text or the target line, with the first characters that differ); the options or multi-select differ; the answer is not exactly one of the options. The request stays pending, nothing is sent.

**How a request ends.** It leaves the pending list only by executed, denied, expired or withdrawn, and the exit (kind, reason, time) is written to its record, which is kept. A request that was not sent tells its thread and the desk one line ("request r12 expired unsent: nobody decided in 24 h", "withdrawn unsent: you rejected it in chat", "denied"). Expiry is `actions.pendingHours` (default 24). Withdraw: `lean_thread withdraw-action` with the request id and your reason, or type "withdraw <request id> ..." to the desk. `action-list` shows the requests that left in the last 24 h.

Not tested live: the real desktop dialog (what the engine returns in `answers`) and the pane's buttons.

### Replying to and resolving PR threads without a block

A thread **owns** a pull request only by an explicit signal: the desk started it FOR the PR (`new` with `pr`, a number or URL; a review thread's PR counts), it opened the PR with its own push, or your words named the PR for `/lean-agent:allow`. A PR number merely mentioned in a brief owns nothing (the `new` reply says "brief mentions PR <n>: it is not owned; pass pr to let <tN> reply without a question"). A work item is owned only when the thread created it, when the brief says `AB#N` / "work item N" and the branch name contains N as a whole token, or when your allow-writes named it; a number in a branch name alone is nothing. For its owned PR the thread replies, comments, links the PR to a work item and moves its own work item to Reviewing without asking you; the desk says so once and how ("<tN> owns PR <n> (you passed pr): ..."). What still asks you: resolving a thread (fixed / closed), votes, merges, pushes, deletes, creating a work item, anything on a PR or work item the thread does not own. Every send shows in the pane as a line with its exact text and a **Revoke** button; typing `stop writes` takes the default back, `actions.ownPrDefault: false` in `config.json` switches it off. Config: `actions.ownPrMaxPerDay` (default 20 writes per PR per day), `actions.ownWorkItemStates` (default Reviewing, Active, In Progress, Resolved).

A request waiting for your Approve does not stop the thread: it stays `working`, wears "waiting for your Approve: ...", and goes on with the steps that do not need it. In the desk's dialog the fourth choice, "Approve, and allow this kind on this PR for 24 h", covers a reply, a GitHub comment, a PR link, a thread status of fixed / closed / active and a work item state; a clear typed answer ("yes", "always approve") counts as the press, anything else is told to the desk, never dropped.

Threads can also create work items (`ado-workitem-create`) and link a PR to one (`ado-pr-workitem-link`); resolving a PR thread is `ado-pr-thread-status` with status `fixed`.

#### Where to type it

`/lean-agent:allow <tN> <n>` (or `lean-agent:allow <tN> <n>`, or `allow <tN> <n>`) goes to the **desk's prompt**, the chat box of the desk session, not a terminal. A shell-mode line (one that starts with `!`) runs in your shell and is **not seen by lean-agent**, so it is never recorded: that is why `! /lean-agent:allow <tN> <n>` ends in "no such file" and the same without the slash records nothing. You can also paste the PR URL (Azure DevOps with GUIDs, a work item URL or a GitHub PR) with "please handle this", or say "fix the comments on PR <n>". If it is refused, the answer lists these forms and quotes your last message when it was a near miss.

If a refusal says "no message typed by you since HH:MM UTC names PR <n>", the mod saw no prompt of yours that names it. Give `/lean-agent:allow <tN> <n>` as **plain text** at the desk prompt, never in a code block with a **Run** button: Run executes it in a shell (`zsh: no such file or directory`), where lean-agent does not see it. Or answer the question the refusal carries (or the desk asks with `allow-ask`): "Allow <tN> to post replies and comments ... on PR <n> ... for 24 h? [Allow / Not now]". Your **Allow** answer in the dialog is the written yes: the same grant as your words (24 h, at most 40 writes, Revoke), history "by the user in a dialog". Nothing a model sends makes that grant.

### Reading a forge

A status check after an approved write ("did the thread statuses land?") is a read and needs no workaround. A reader, a worker, the
reviewer and the thread may run a fixed allow-list of read-only forms (`hooks/forgeread.ts`); everything else stays as before, and a
forge write still gets the "forge writes go through the desk" text:

- `az`: `repos pr show|list`, `repos pr policy list`, `repos pr reviewer list`, `repos pr work-item list`, `repos show|list`, `repos ref list`,
  `boards work-item show`, `boards query`, `pipelines runs show|list`, `pipelines build show|list`, `pipelines show|list`, `devops invoke`
  with `--http-method GET` or no method, `rest` with `--method get` or no method and no `--body`, `account show`, `account get-access-token`.
- `gh`: `pr view|list|checks|diff|status`, `run view|list`, `issue view|list`, `repo view`, `release view|list`, `api` only as a GET (no
  `-X` other than GET, no `-f` / `-F` / `--field` / `--raw-field` / `--input`: those make it a POST), `api graphql` only when the query
  text starts with `query` or `{` (a `mutation` is a write).
- `curl` / `wget` to `dev.azure.com`, `*.visualstudio.com`, `api.github.com`, `github.com`: a plain GET (no `-X` other than GET, no
  `-d` / `--data*` / `-F` / `--form` / `-T` / `--upload-file` / `--json`, no output file outside a temp or scratch folder).

A read form outside the list is refused with "read it with lean_run get (forge reads by the mod), or one of: az repos pr show, az devops
invoke (GET), gh pr view, gh api (GET)"; the refusal record's rule id is `forge-read`.

`lean_run` `get` reads by the mod, so no token is ever needed in a shell: `{host: "ado", org, project, path, query?}` (a REST path under
the project, e.g. `git/repositories/<repo>/pullRequests/<n>/threads`) or `{host: "github", path}` (e.g. `repos/<owner>/<repo>/pulls/<n>/comments`).
GET only, forge hosts only, no `..` in the path. The Azure bearer token from `az account get-access-token` goes to `curl` on stdin (never
argv, a log or the output); GitHub goes through `gh api`. The answer is the JSON, cut to 8000 characters, and `select` (a list of dotted
field paths, e.g. `["value.id", "value.status"]`) keeps only those fields. The common check is a shortcut:
`lean_run {get: {host: "ado", org, project, repo, pr, threads: true}}` returns one line per thread: id, status, the first comment's first
80 characters. A thread and its workers may call it; builds are `lean_run {ci}`.

### Why a thread gets blocked (measured)

Measured on the feedback exports of three days (7 distinct files, lean-agent 1.0.5 to 1.0.12; the full table is in the changelog under
"Unreleased"): of 78 guard refusals, 68 were a reader, reviewer or explorer refused a shell command (63 of them under the git-only
wording that 1.0.9 and 1.0.14 widened; what is left, `cd`, redirects, `;`, `&&`, `$(...)`, `xargs`, paths outside the roots, refuses on
purpose) and 10 were the desk refused in strict mode (it routes instead). No worker `allow-edit` refusal was recorded. The blocks a
user had to answer in a thread's own session were 2 remote writes (an Azure DevOps work-item update, a PR thread reply) denied by Claude
Code's own permission check or classifier, plus 1 push the thread tried itself (the push gate is the desk's). The other `blocked`
reports were no permission block (an MCP server not signed in, a registry slot, a policy rule of the user's own project). So the
avoidable ones are the remote writes and the grants a brief forgot.

### The desk restart: your click (automatic only if you opt in)

**Since 1.0.33 nothing restarts the desk by itself** (config `desk.autoRestart`, default **false**). However far the desk is above its limit it simply goes on: no hard stop, no refused tool call, no "end your turn" line, no compaction attempt. `desk.contextLimit` (default 200000, at most 90 % of the model window) is a **warning level**: the header line says `desk 230k of 200k - Restart desk`, Health shows ONE amber finding ("above its limit (230k of 200k): press Restart desk when it suits you"), and ONE toast says so when the context first crosses the limit (not every turn). The handover is kept ready in the background (script only, from 80 % and again at the limit), so the click on **Restart desk** is instant: it saves the handover, opens the new desk and closes the old one per `desk.closeOld`, exactly as before. Thread limits (120000, the thread checkpoint and restart) are unchanged. The keys `desk.autoRestartPerDay` and the rest of the automatic machinery below are kept and are **only used with `desk.autoRestart` true**.

With `desk.autoRestart: true` the 1.0.28-1.0.32 behaviour is back: a desk session lives for days and the mod restarts it by script at the **end of a desk turn**, for one of four reasons:

| Reason | When |
|---|---|
| context | the desk's context is at 95 % of its limit (`desk.contextLimit`, default 200000, at most 90 % of the model window) or over |
| update | lean-agent was updated (`claude plugin update`) and this desk still runs the older version (the same comparison as the doctor's version-skew row) |
| model | the desk model pin could not be applied after two tries in this session |
| tools | the desk lost its tools: the mod's own send to a thread was refused with "this session has no SendMessage tool" |

It restarts only when all of this holds: this session is the current desk; no turn is running (an AskUserQuestion open is a running turn); the desk is shown in the Claude desktop app; no thread's question to you is open (over 120 % of the limit it goes on anyway: the handover carries the question); and the loop guard allows it: the last automatic restart was more than 30 minutes ago and fewer than 4 happened in the last 24 hours. Otherwise nothing happens, or, for the loop guard, ONE notice and the amber line say the desk needs a restart and the button is yours. A model or tools reason is not repeated for the same cause within 24 h (the new desk would have the same trouble).

What it does: writes the desk handover (script-built: unanswered thread questions, pending requests, pending approvals, grants in force, open threads with what each is doing, goals), records the old desk (`desk/old-desk.json`), and opens the new desk with the app's deep link. On macOS it uses `open -g`, so **the app does not come to the front**; Linux and Windows use their usual opener. A toast says what happened and why: "desk restarted automatically: context 104k". The state is in `desk/auto-restarts.json` (the guard) and `desk/auto-started.json` (what the new desk reads).

**The new desk knows.** Its first notice reads "this desk was started automatically at 09:41 UTC because context 104k; the handover was read" and then what the handover lists (open questions, pending requests, approvals, grants, threads). A desk started by the Restart desk button starts the same way, without the "started automatically" line.

**The old desk retires itself.** Two desks never both run timers. Once `~/.lean-agent/desk.json` names another session as the desk, the old session's timers (relays, the chaser, thread restarts, stall, continue-by-script, delivery to threads, budget alerts and toasts) do nothing, its prompt hook takes no reports and applies no pin, and it answers any prompt with one line: "this desk was replaced by a newer one at 09:41 UTC (the newest session in ~/lean-agent-desk): continue there. Anything you type here is not seen by the new desk". Resuming the old session by hand makes it the current desk again and retires the other.

**Archiving the old row.** The mod cannot close or archive a Claude app session: the engine has no close call, the app's deep links (`claude://code/new`, `claude://resume`) have no archive verb (the CLI binary lists only the scheme), and `claude rm` is for background sessions. So **each automatic restart leaves one old desk row for you to archive** (right-click it, Archive). The reminder is one quiet line: said once in the new desk's first notice, then a single line in the pane and a doctor row until the row is gone, 24 h have passed (7 days if it was listed as active), or you run `lean_doctor dismiss-old-desk`. It is no longer repeated in every desk turn.

**Closing the old desk (`desk.closeOld`).** A desk started with `claude --bg` is in `claude agents`, so the new desk's start can close it by script (no model call): `stop` (default) runs `claude stop <id>` for the recorded old desk id only, `remove` also runs `claude rm <id>` once it shows no pid, `off` leaves it. It waits until the handover is saved and the new desk is running, never stops a row that is mid-turn (it tries again on the next desk turn, 3 tries, then the reminder stays), and a failure is logged and keeps the reminder. A stopped or removed old desk is not mentioned again (one quiet line, "stopped; archive it in the app when you like", if the app still lists it; a doctor info row says what happened). A desktop desk is not in the listing and is not touched: its reminder is unchanged.

**After an update.** The update instructions become: `claude plugin update lean-agent`; **with `desk.autoRestart` true the desk restarts itself after an update when it is idle** (at the end of its next turn, under the conditions above; by default press Restart desk). Threads keep running the older code until their next restart, and a Claude background service that started before the update keeps handing out the old plugin: for that, keep "quit and reopen the app" (when no thread is working).

Not verified: the live Claude app. The specs run on a fake host (every reason, each blocking condition, the loop guard, the `open -g` argv, the toast, the new desk's first notice, the old desk's checks); `claude --desktop` and the app were not started in the build container, so whether the app really keeps the focus with `open -g`, and whether a freshly opened desk session finds the handover at its start, were not seen live.

### A thread restarts itself near its context cap (checkpoint)

A thread cannot restart itself, and the mod used to restart only at the limit (`threadTokens`, default 200k since 1.0.35, 120k before). A thread that saw the warning and had written its notes could then only ask a person. Now it has a call of its own:

`lean_run {checkpoint: {next: "<the next step, 1-3 sentences>"}}`

- The mod writes the state snapshot and checks that the thread wrote `scratch/notes.md` (or `notes.md`) since the warning; if not, it writes the `next` text to `scratch/next.md` itself. It records `checkpoint.json` in the thread folder (reason `checkpoint`, the `next` text) and answers: "checkpoint saved. End your turn now: you are restarted automatically and continue with: <next>".
- The desk's timer starts a fresh session 10 seconds after the turn ended (a session that still works is stopped after `threads.stopGraceMinutes`): the core handover, and `next` as the LAST instruction. No desk message, no user step, no wait for the limit. One desk line: "t7 restarted itself at 104k (checkpoint)".
- Loop guard, shared with the limit restart: one automatic restart per thread per 10 minutes; a fresh session that calls it again sooner is told to keep working (the mod still restarts at the limit). `threads.autoRestart: false` turns it off. Only a thread's own session may call it.
- The 100k and 90% warning lines tell the thread to do exactly this and never to end its turn asking the desk or the user for a restart.
- A turn that ends with "Next: my context is near its cap, a fresh session continues ..." (phrases: fresh / new session, restart me / this thread / tN, "ask the desk to restart", near its / the cap, context limit) is treated as the same checkpoint restart by the "next:" continue code, never as "do the next step now" in the full session. A report that asks the desk for a restart is executed as a checkpoint too. An ordinary step such as "restart the dev server" is still just continued.
- The desk never restarts a thread for its context; it restarts by hand only when you ask.

## A thread that waits is never lost; a large PR is reviewed by area (1.0.29)

**A request in prose is caught.** A thread asks the user through `lean_ask` (a question) or `lean_report` with `action` (a write that needs approval): both put an item on "Needs you". A request typed into the prose of a `working` report (or any state except `done` and `blocked`, with no `action` and no open question of that thread) is caught by script: the sentences of the report are matched against one table (`hooks/requestwords.ts`: "for approval", "ok to post", "may I", "should I", "do you want", "please confirm", "waiting for your", "nothing is posted until", "tell me whether" ...; "approved earlier", "no approval needed", "you approved" are not requests). On a hit the report is delivered as usual, the mod writes the same two records a `lean_ask` writes (the desk question "tN seems to wait for your answer: <the sentence, 200 characters at most>" with the id of the report, and `waiting.json`), tells the desk at once, and the thread gets one line: *that read like a request for the user: use `lean_ask` or `lean_report` with `action`; the desk has been told*. The guide of a thread says it too.

**A restart while waiting.** A thread is WAITING when `waiting.json` exists (written at a `lean_ask`, a blocked report without an approval card, or a caught prose request) and nothing was done since, or its last report is a question or `blocked`. When such a thread is restarted (context limit, stall, escalation) the mod, by script and not through the thread:

1. puts the open item back to the desk (a mod row, same id, with the time since; the question stays on "Needs you");
2. gives the new session this lead instead of "do nothing": *You were waiting for the desk's answer to `<item id>: <first 200 characters>`. The desk has it open. If a message below answers it, act on it. If not, write ONE report with state `waiting` ('restarted at the context limit; still waiting on `<id>`') and end your turn.*;
3. when the store has no open item for the request (a prose request from before the catch), says *the desk has NO open item for it: re-send the request now with `lean_ask` or `lean_report` with `action`*;
4. writes the `waiting` report itself when the new session ends its turn without one (`holdSilentEnd`, at the turn end), so the thread never ends silently.

`waiting` is a report state next to `working | blocked | done`: the pane shows the thread amber, "waiting on the desk since 10:42 (waiting for your answer or approval; nothing done since)", never idle or done, from the original time of the question; an answer or any instruction from the desk clears it.

**A large PR.** `lean_review prepare` on a diff of more than 300 changed files (after the generated-file exclusion) or 20000 changed lines returns only counts (files, lines, by top-level folder, the 10 riskiest files by size, new symbols, export changes and risky names) and a partition into at most 6 areas by folder, balanced by changed lines: *this PR is too large for one review: review it by area*. The review thread runs `prepare` with `scope: "area-N"` (the brief and the pathspecs of that area only), the reviewer pass over it, and `record` with the same `scope`: an area record is never green and is an external-style record; the records of one sha add up (`areas`: verdict and open count per area), the report gate refuses `done` until every area has its record, and the evidence appended to the final report lists each area's verdict. The partition is a pure function of the diff, so `record` rebuilds the same areas.

**Small replies.** `lean_review merge` (the two reviewer passes of a high-risk diff) returns the counts by severity, the top 10 findings (severity, `file:line`, one line) and the path of the full merged JSON in the thread's scratch folder; pass that path as `review` to `record`, unchanged (the mod checks it is the merged block). A `record` with more than 10 open findings lists the counts and the top 10 and names the record file. The thread result cap `threadToolResultChars` (default 8000) also applies to a thread's own lean-agent tool results (`lean_review`, `lean_run`, `lean_thread` ...), except `lean_report` and `lean_ask`: the full text is saved in the output folder and the last line says where. The size warning counts the result being returned (the engine's figure does not hold it yet), so a result that jumps a thread over the warn level says so in the same reply.

**Changed code only.** `prepare` (light, full, per area, and for an external ref) lists the changed files with their changed new-side line ranges (the hunks of `git diff -U0` against the merge base; an added file is `1-N`, a deletion inside a file marks the spot, a deleted file has none and counts as a whole). The reviewer, the review brief and the review skill say: review only what this change adds or changes, existing code is context only, report nothing about a file or line outside the changed hunks, and report a problem an unchanged file shows because of the change on the changed line that causes it; the reader's brief says to read the changed files first and other files only to understand a caller or a definition used in the change. The script enforces it (`hooks/reviewchange.ts`) at `lean_review merge` and `record` (the merge only when it can read the range): a finding whose file is not changed, or whose line is more than 3 lines outside every changed hunk, is dropped and counted ("2 findings dropped: outside the change (files: a.ts, b.ts)", in the compact reply). A finding without a file stays only in the categories tests, docs, scope and completeness and is marked `[cross-file: no file or line]`; a finding about a deleted file stays. The area split of a large PR counts changed files only.

### Inline review comments

A review thread can post its findings as PR comments that sit on the changed line, in one request:

- **Kinds.** `ado-pr-comment` takes optional `file` (repo-relative), `line` (the line in the PR's new version), `endLine` and `side` (`right`, the default, or `left` for a removed line); with a file and line it creates a new Azure DevOps thread with a `threadContext` (`rightFileStart/End`, or `leftFileStart/End`). `gh-pr-review-comment` {repo, pr, file, line, body, endLine?, side?} posts through `gh api repos/<owner>/<repo>/pulls/<n>/comments` with `path`, `line`, `side` and `commit_id` = the PR head commit, read by a GET at send time (the card shows a placeholder, the mod fills it in; the request and the body go through `gh api ... --input -`, never a shell). Azure DevOps goes through the same REST call and `az` bearer token as every other write: the token is on curl's stdin, never in an argument list, a log or an output.
- **The anchor check** (`hooks/anchor.ts`, no model). For every inline comment the mod reads the PR's changed files and their added / modified line ranges (GitHub: `pulls/<n>/files` patches; Azure DevOps: the last iteration, its changes, and the file diff) when the request is made and again right before it is sent. A comment is refused when its file is not in the PR, or its line (side right) is not an added or changed line of the new file, or (side left) not a removed line; a deleted file allows only side `left`; a binary file allows none. The refusal reads "t7 asked for src/a.ts:120: the PR does not change that line (changed ranges: 40-52, 98-110)". A diff that cannot be read (the GET failed, GitHub left the patch out of a very large file, the Azure DevOps change list was cut short) is refused as "could not verify the anchor: not sent". A request is shown to you only after the check passed. If the line is gone at send time (a push in between), nothing is written for that comment, the thread is told, and for a single comment the request is closed; "could not verify" at send time leaves the request approved so you can try again.
- **Review batches.** A `batch` of only PR comments (inline or general) for one PR may hold up to 60 items; every other mix stays at 10. The card and the AskUserQuestion list them numbered, grouped by file, each with its line and text (cut at 300 characters in the question; the card has the full text, up to the pane's own 4000-character card limit: a review that long is approved in the desk's question). One Approve covers exactly the list (the hash covers every write, in order). `continueOnError` (default true for comment batches, false for every other batch) means a failing item is reported with its reason and the rest still run; the result has one line per item. The 1.0.28 own-PR default covers owned-PR comments as before; its text lint runs per item, and an item that fails it holds the whole batch for you.
- **Review-comment text lint** (`lintReviewText`, with the anchor check): a comment that is only a disclaimer ("partial coverage", "no tests run", "I could not verify", "not reviewed") or only "LGTM" is refused with the reason, in every comment kind (not in replies). One real sentence next to a disclaimer lets the text through.
- **Not tested live.** Everything above is covered by specs with canned `gh` / `curl` output and synthetic diffs; nothing was posted to a real GitHub or Azure DevOps. In particular the Azure DevOps file-diff read (`POST .../filediffs?api-version=7.1-preview.1`, its `lineDiffBlocks` fields) and the threadContext offsets are written from the REST documentation and are not confirmed against a real organization; GitHub's inline comment on a multi-line range (`start_line`) likewise. If the Azure DevOps diff read returns something else in your organization, comments refuse as "could not verify the anchor: not sent" (nothing is posted wrongly).

#### More fields of an Azure DevOps inline comment, and the `pr-changes` read

`ado-pr-comment` fields, all optional (the inline ones need `file` + `line`): `file`, `line`, `endLine` (alias `lineEnd`; giving both with different values is refused), `offset` and `offsetEnd` (column, default 1 each: the line length is not known, so the comment covers the line from its start), `side` (`right`, default, writes `rightFileStart/End`; `left` writes `leftFileStart/End`), `iteration` and `changeTrackingId` (inline only; `changeTrackingId` needs `iteration`), and, with or without a file, `status` at creation (`active` default, `fixed`, `wontFix`, `closed`, `byDesign`, `pending`, sent as 1..6), `commentType` (`text` default = 1, `codeChange` = 2) and `parentCommentId` (default 0). An inline comment also carries `pullRequestThreadContext: {iterationContext: {firstComparingIteration: N, secondComparingIteration: N}, changeTrackingId}` so it follows iteration N: the iteration you name, else the PR's latest, and the file's changeTrackingId from that iteration's change list unless given. The card shows the placeholders `<latest iteration>` / `<change id>`; the mod fills them at send time with the iteration the anchor check read (the same one), and sends nothing if it cannot (`could not verify the anchor: not sent`). A comment with a `status` other than active is not covered by the own-PR default (it asks, as every status change does). `gh-pr-review-comment` keeps `repo, pr, file, line, body, endLine, side` (the GitHub API has no iterations).

`lean_run {pr-changes: {forge: "ado"|"github", org, project, repo, pr, iteration?}}` (GitHub: `repo` as owner/name and `pr` only) reads the same diff by script and returns one line per changed file, `path [status]: added <ranges of the new side> | removed <ranges of the old side>`, with a first line naming the PR and iteration. It needs no local checkout and no git ref. The answer is cut at 6000 characters (the whole table, at most 200 files, is written to `scratch/pr-changes-<pr>[-it<n>].txt` in the thread's folder); an unreadable PR is a refusal, never a guess.

Not tested against a real server: the shape of `pullRequestThreadContext` / `iterationContext`, the numeric `status` values, the iteration list and change-entry fields (`sourceRefCommit`, `commonRefCommit`, `changeTrackingId`) and the file-diff POST are written from the Azure DevOps 7.1 REST documentation as known and exercised only with canned JSON.

### Allowing a thread's remote writes: what counts as your yes

The mod records only what you type in the chat box (or send from the phone). A slash command run by a Run button, or typed in a shell box, runs in the shell and never reaches lean-agent. Ways to give the go: write the PR or the go as plain words ("post the comments on PR 123"), type `/lean-agent:allow tN <PR>` in the chat box, or answer the desk's question (Allow / Not now): your Allow is recorded as the written yes, with the same 24 h scope and Revoke as typed words. If nothing was recorded, the refusal says so ("recorded prompts: 3, none names PR 123") and the desk asks with the question.

### Review writes on an Azure DevOps PR (1.0.29)

Six more kinds in the same table as `ado-pr-reply` and the others (`hooks/deskactions.ts`). Each is typed, shown to you with the exact text and URL, needs your Approve bound to the request id, and is sent by the same executor (the bearer token goes to curl on stdin, never in an argument list, a log or an output). Every one takes `org`, `project`, `repo`, `pr`.

| Kind | Further params | What the desk sends | Without a question? |
|---|---|---|---|
| `ado-pr-vote` | `vote`: `approve` (10), `approve-with-suggestions` (5), `reject` (-10), `reset` (0), `wait-for-author` (-5) | `PUT .../pullRequests/<pr>/reviewers/<you>` `{vote}`. "You" is the identity the login belongs to, read by one `GET .../_apis/connectionData` right before the send; if it cannot be read, nothing is written | Only `reset` on a PR the thread owns. Approve, reject, wait-for-author and approve-with-suggestions are always yours to answer |
| `ado-pr-update` | `title?`, `description?`, `draft?` (true / false), `status?` (`active` or `abandoned`) | `PATCH .../pullRequests/<pr>` with only the fields named | No |
| `ado-pr-reviewer` | `op` (`add` / `remove`), `reviewer` (the id, or the unique email or display name as the API takes it), `required?` (add only) | `PUT` / `DELETE .../pullRequests/<pr>/reviewers/<reviewer>` | No |
| `ado-pr-policy-queue` | `evaluationId` (GUID) | `PATCH <project>/_apis/policy/evaluations/<evaluationId>` (queue the evaluation again) | No |
| `ado-pr-workitem-unlink` | `workitem` (`workItem` is accepted as the same field) | reads the work item's relations, finds the PR's link and removes it by position with a `test` guard on its url (`PATCH .../wit/workitems/<id>`); no link found: nothing is written | Yes, for a PR and a work item the thread owns (like the link) |
| `ado-pr-label` | `op` (`add` / `remove`), `label` (at most 40 characters) | `POST .../pullRequests/<pr>/labels` `{name}` / `DELETE .../labels/<label>` | Yes, on a PR the thread owns |

What a thread never does with `ado-pr-update`, and is refused with the reason "the user does this by hand": completing the PR (status `completed`), auto-complete, squash / merge options, bypassing policy, deleting the source branch. Votes and reviewer changes are never covered by the own-PR default, by a standing approval or by `allow-writes`: the answer is always yours. They can be part of a `batch` for one PR; one item that is not covered makes the whole batch a question.

Not tested against a live organisation: the specs run on canned curl output, nothing is ever sent from them.

## The pane (1.0.30)

A polish of the desk pane, and one optional look. **It was not judged visually here:** the container has no desktop app, so the layout, the colors and the theme are covered by specs that read the tree (texts, buttons, keys), not by eye. Send a screenshot of the pane and the list in both modes if anything looks off.

**The "Needs you" card.** The buttons (Approve, Deny, Open, Dismiss) are the first row of the card; the card's label is an amber chip (`needs you`, `blocked`, `question`, `ready to push`, `stalled`) and the text under it is the normal text color. A review of several comments is a numbered list grouped by file, one line each (where the comment goes and its first 120 characters); "show full text" opens all of it. A request the pane cannot show whole (over 400 characters) has no Approve in the pane, as before, and the card now says so: "Approve in the desk question".

**One row per fact.**
- The desk context is one bar and one row under it, from 80 %: "restarting the desk (...): a new session opens by itself" when the 1.0.29 automatic restart will run (95 % of the limit and the guard of one per 30 minutes allows it), otherwise "restart the desk (...)" with the Restart desk button. No card, no second line, no "type /compact". The footer button stays.
- The old desk that was not archived is one amber line (not a red error and not again in the doctor lines). The rules cap ("N over the size cap, still loaded") and a held-back automatic restart are amber too. A real failure stays red with `error:`.
- The doctor is one line, "Doctor: N findings (F fix)", with show / hide for the lines (each cut to one line); the ones that need a fix are always shown, in red. A doctor line that repeats what the desk row or a notice already says is left out.

**Threads.** Every thread has a status chip (`working`, `waiting`, `needs you`, `done`, `restarting`, `blocked`), then model, cost, a context bar (`ctx 79k of 200k`), branch and review. A done thread is **one row**: title, chip, cost, context, Open | Resume, "more". One main button per state: working and waiting: Open; done and idle: Open | Resume; blocked: Restart. Behind "more": Resume, Start new session, Restart from handover, Close. "review not green" is red only on a done thread; on a working one it is dim. A thread that checkpointed itself (its checkpoint record names the session and the restart has not happened) is a `restarting` chip and has no blocked card. "Close all done" is unchanged. The 5 h plan window is a bar with the number (green, amber from 90 %, red from 100 %).

**The optional look.** Off unless the config says so:

```json
{ "pane": { "theme": "on" } }
```

in `~/.lean-agent/config.json`. When on, the look (a calm palette, cool grays and one teal accent, light and dark; danger, success and warning keep red, green and amber) is sent once at each session start with `$.theme.set`, built by `makeColors` (`hooks/make-colors.js`, copied unchanged from the plugin-authoring skill; a spec checks that nothing in its `problems` makes Desktop ignore the theme and that every color name is real). With the config off, or never set, lean-agent sets nothing and clears nothing. The theme is cleared only when the config goes from on to off (the mod keeps one record, `~/.lean-agent/look.json`, so it clears a look it set and never another plugin's at any other time). `lean_doctor` has one row: `pane theme: off`, `on, drawn`, or `on, not drawn: <the reason>` (the terminal and editors draw no look).

## The pane overview (1.0.32, cards only since 1.0.33)

The desk pane is a sessions-first overview. All of it is drawn from state the mod already holds: no model call, no polling. **It was not judged visually here** (specs read the rendered tree); send a screenshot if anything looks off.

**Three cards, everything folded.** The folded pane is exactly three cards (one border, one padding, the same fold): the **header**, **Health** and **Sessions**, and nothing after Sessions (a one-line notice card with its Dismiss appears between the header and Health only while a press has an answer to show, e.g. "closed t3"). The Sessions card is the container of every session (working, waiting, needs you, blocked, done, closed): folded it shows only its own line, so the pane is short however many threads exist. **Everything starts folded**, a session that needs you too: a folded session card still shows what matters (title, state chip, `N new`, `N to decide` when approvals or held sends wait). Only your tap unfolds a card; the fold is kept across refreshes in the mod's store, and a new desk session starts folded again. `pane.foldAll` (default true): false brings back the old behaviour that a session card with a decision to take unfolds by itself, inside the Sessions card (which is then unfolded while something needs you).

- **Header card:** folded it is ONE line, `lean-agent · 1.2M tokens · window 1% · desk 37k/60k` (the usage tokens of the current window), with the `N fixes` chip (a tap opens Health), the amber-labelled `N needs you` chip (only when a thread waits for you; a tap unfolds the Sessions card) and the **Restart desk** button at its right end. On a narrow pane the chips move to a second line instead of cutting the name. Unfolded it adds the model chip, `window 1.2M tokens (1%) · 7d 65%`, the 5 h window bar with its reset time and the snapshot age, the desk context bar, a row of three buttons (**New thread**, **Feedback export**, **Setup / repair**: they used to hang after the sessions, the presses are the same) and the version line. **Feedback export** is the anonymised export file of `/lean-agent-feedback`, sent where `config.json` `feedback.destination` says: the button names it, e.g. "exports to ~/Downloads"; a GitHub post only after your Approve. **Restart desk is always there**, not only over the limit: one tap, no second confirm; the handover is written first, then the new desk opens (then the old desk is named until you archive it). Your tap ignores the automatic guards (one per 30 minutes, `desk.autoRestartPerDay`); its only limit is a floor of one restart per 60 s: while one runs the card says `restarting…`, and for 60 s after the last one `restart in N s` takes the button's place.
- **Desk limit:** `desk.contextLimit` is **200000** tokens (it was 60000 in 1.0.31 and 1.0.32, which a desk that routes many threads passed at once; the thread limit follows it since 1.0.35: 200000, was 120000). It is never more than **90 % of the model's real context window** when the engine reports it (`$.session.usage().context.window`): a 200k setting on a 200k window restarts at 180k, and the doctor says so: `desk limit 200k (window 200k: effective 180k)`. From 80 % of the limit the handover is written and Health says "press Restart desk when it suits you"; above the limit the header line says `desk 230k of 200k - Restart desk` and the desk goes on until you click. **Nothing restarts it by itself** unless you set `desk.autoRestart` true (default false; then from 95 % the mod restarts it, and the guards above apply to that automatic restart only).
- **Health card** (folded on startup): everything that is a warning, a finding or a fix, in one place. Folded it is one line, `Health: 2 findings`, with an amber border (red only for a real failure); when nothing needs a fix it is grey and quiet, `Health: all good`. Unfolded it has three groups, one line each with its own Dismiss or action button: *Needs a fix* (the doctor's findings with Run fix, the desk restart prompt, notices such as the old desk that is not archived, a script waiting for Adopt / Reject, the desk's own model request, MCP servers that need a value, unread messages from senders without a thread), *Standing approvals* (your written and standing approvals, the threads you let edit their worktree, and the own-PR lines "t5 owns PR 4321 ..." with a Revoke button: these are information, not errors) and *Info* (the other doctor lines, the "N dismissed" list with show). `pane.healthOpen` (true) starts it unfolded; a missing setup or a failed load is never folded (the pane is never blank).
- **Sessions card (the container of all session cards):** folded it is ONE line, `Sessions (12) · sorted by thread ↓`, with the chips `N needs you` (amber), `N unread` and `N hidden`, each only when above 0: **a thread that needs you is never invisible**, the same `N needs you` chip is on the header. Unfolded (your tap, kept in the mod's store) it holds, in this order: the sort chips `thread` (the thread number, **t90 before t89**: the default), `last active`, `needs you first` (what waits for you on top, each group by last activity), `usage` (most usage tokens first; `cost` still works as the old name), `name`, a direction chip (`↓ desc` / `↑ asc`; a tap on the active sort chip flips it too; the arrow is in the title and the chip) and, with two or more finished threads, Close all done. Defaults: desc for thread, last active, needs you first and usage; asc for name; an id without a number sorts last. The choice (sort and direction) is remembered in the mod's store and in config `pane.sort` and `pane.sortDir` (`auto` = those defaults, `asc`, `desc`).
- **Hide a completed session:** a done or closed session card has a **Hide** button (small, on its folded line 2, and in the unfolded card); a card that is working, waiting or needs you, or has something unread or pending, has none. Hiding only takes the card out of the list (nothing is closed or deleted; `lean_thread list closed` still shows it); the set is kept in the mod's store. The unfolded Sessions card's `N hidden` chip shows them again, folded, with **Unhide**; **Hide all completed** is there too. A hidden session comes back by itself when it is woken, restarted or working again, has an unread message, or something waits for you.
- **Sessions, one list of cards,** ordered by **thread number**, the highest first, unless you pick another sort (the age on a card and the `last active` sort use the last activity: its last report, its recorded activity, its last wake or its newest queued message; a closed thread by its close time). **A folded session card is exactly two lines, the same for every state:** line 1 is the title (cut with an ellipsis, never wrapped) and the state chip (`[needs you]`, `[waiting for answer]`, `[working]`, `[idle]`, `[done]`, `[closed]`); line 2 starts with the model chip (`sonnet/high`, `haiku/low`; the effort abbreviated `low` / `med` / `high` / `xhigh` / `max`; nothing at all when the thread has no recorded model or effort), then `N new`, `N to decide`, the usage as ONE figure (`7.7M`, `48k!` over its soft budget: no "window" text and no reviews / restarts breakdown on the folded line, so it stays one line on a narrow pane), a small context bar (only for a working or waiting thread), the age (`closed 17 h ago`; when the line would not fit a narrow pane the age moves to the unfolded card, the line never wraps onto a third line), then **Hide** (a completed one) and **Open** together at the right end. The unfolded card names the model and the effort in full (`opus/medium`); the thread's own pane has them in its STATUS card. A tap on the title unfolds the rest: the whole title if it was cut, the usage line (`window 7.7M tokens (reviews 432k, restarts 595k)`), model, branch, review, ONE line for what is wrong (the stale-report note, or "waiting for you"), the last report, the decisions as nested cards (Approve / Deny, Send now / Open / Dismiss), Resume, Start new session, Restart, Close, Reopen (a closed one), Show messages, ack N. The list stops at `pane.maxSessions` (30) with one `show more` card; a session with an unread message or something waiting for you is always listed.
- **Where New thread, Feedback export and Setup / repair went:** into the unfolded header card (a row of three buttons; the presses are unchanged). The More card (goals, projects, scripts) is gone: goals are `/lean-agent:goals` (and the goal line in a session card's unfolded part), projects are `lean_thread projects`, scripts are `/lean-agent:scripts` (a script waiting for Adopt / Reject is a finding in Health). A result such as "closed t3" or a restart's answer is a notice card with its Dismiss, between the header and Health, while there is one.
- **Where the messages are:** on the card of the thread they came from (`N new` chip, **Show messages**, **ack N** for the card, **ack all** in the unfolded Sessions card). A closed thread is a card too, so its messages show on its card. A message from a sender with no thread (the desk, the mod, an unknown id) is a finding in the Health card. There is no global inbox.
- **The session's own pane** (the thread's pane, opened with **Open** on its card) is cards only and folded too, one line per card (title cut with an ellipsis, chips right, your tap kept in the mod's store): **STATUS** (state chip, the window's usage tokens, context bar, age; unfolded: model, branch / worktree, started, restarts, Open session, Resume, Start new session, Restart from handover, Close, Refresh), **REPORT** (the last report with a `[synthesised]` mark when the line is script-made, and why there is none: `[no report 12 min]`, `[ended at once]`), **TO DECIDE** (`N to decide`: Approve / Deny / Send now / Dismiss, the same presses as the desk pane's), **MESSAGES** (to the thread: queued / delivered / consumed / failed; from it: unread with ack), **TASK** (goal, brief, open items of its task list), **RULES** (its standing rules with Remove, and the standing approvals with Revoke), **FILES** (changed files, the review of HEAD, scratch notes) and **HEALTH** (this thread only: grey and quiet, amber with a fix).
- Nothing in the session's pane sits outside a card; a card with nothing in it is a quiet grey line. `pane.foldAll false` unfolds TO DECIDE when something waits. A closed or missing thread, or a pane opened outside the desk, is one card too.
- A fix in the session's HEALTH card is a stale or stuck session, a gone worktree, a context over the limit or a failed read; the thread's guard refusals of the last 24 h are one information line.
- The edit of a rule goes through the desk (the pane has no text field): the RULES card says so and has the Remove button.

## 1.0.36 fixes

- **A. Feedback drafts can be written by a thread and its workers.** `~/.lean-agent/feedback-drafts/` is where the export looks for "drafts not exported before", yet a worker was refused the write there ("lean-agent's own state"). A thread's worker may now CREATE a new `*.md` or `*.txt` file directly in that folder with Write (a plain name of letters, digits, `. _ -`, at most 256 KB, no subfolder); it never overwrites or edits an existing draft, and a shell redirect, `cp`, `mv` or `rm` there stays refused. Everything else under `~/.lean-agent` (config.json, grants, approvals, review records, other threads, memory) is still off limits. (A thread's own Write already worked.)
- **B. Workers may edit a project's rules files.** `~/.lean-agent/<project>/rules/*.md` is content you asked for (the review-learn flow adds rules there), not state. A worker, or the thread, may edit or add a `*.md` file in a project's `rules/` folder when the worker's brief or the thread's `brief.md` names that exact path, or the thread is a review-learn / compare thread. Nothing else changes: the per-file size caps, the lint and the doctor's "over the cap" report apply to these files as before, and no other file under `~/.lean-agent` opens.
- **C. Terminal output is never stored as a rule.** A prompt sent with the app's Run button carries `<bash-input>` / `<bash-stdout>` blocks (and a slash command, a hook or a paste carry `<command-name>`, `<system-reminder>`, `<pasted_content>` ...). Memory auto-capture now strips those blocks first and captures only from the sentences you typed outside them; a prompt that starts with "It was typed into the terminal", or a sentence that is app text (`read_terminal`, "terminal pane (tab N)"), is never a source, and an automatic capture never holds a tag fragment such as `</bash-stdout>` (a tag is refused for every source). `lean_doctor memory` lists an OLD item that holds such text under "RETIRE" with the fix (`lean_memory retire <id>`), and `lean_doctor check` has a FIX row for it.
- **D. A weekly cap and a one-line read.** `window.capWeeklyPct` (none by default, 1-100): at that percent of the 7-day window no new thread, agent or reviewer starts (priority urgent excepted), every working thread gets ONE checkpoint message, the desk is told ONCE per window. Per thread: `lean_thread budget tN weekly 97` (or `limit tN weekly 97`, `weekly off`): at that percent the thread is told once to checkpoint and report, then parked by script; you continue it after the reset (no new tool parameter). `lean_doctor window` prints `5h 94% (resets 13:20) | 7d 65% (resets Mon 09:00)` from the snapshot the sessions keep; the same line is the first line of `lean_doctor stats`.
- **E. `deliver` remembers.** Each thread has `deliveries.json` (path, sha256, size, time, source). The same file already at the target is "already delivered, identical": no question, no copy (also when an earlier "new copy" `name-2` holds it). A different file there is never replaced on its own: the reply says whether it is the mod's own earlier delivery (hash equals the ledger) or was edited since, and the question offers **Overwrite** / Save as a new copy / Do not save; typing "overwrite" works too (one overwrite per typed word). The old file is kept as `<name>.bak` unless `deliver.keepBackup` is false. The handover and restart prompts carry "## Finished steps": `already delivered, do not redo: <path> sha <8 chars> at 13:42`, saved drafts, the last pushed commit and the PRs a push created, so a restarted session does not repeat them.
- **F. An expired Azure DevOps login is seen.** A token request that fails with AADSTS70043, AADSTS50173, AADSTS700082, "az login" or "Interactive authentication is needed" (a forge read, the anchor check, an ado action) starts one episode: ONE desk alert "Azure DevOps login expired: run az login in a terminal (MFA)" listing the threads waiting on it, a standing notice (Health card) and a `lean_doctor check` FIX row. A thread is shown the refusal once; later ones say the desk knows and to wait. While it lasts the desk asks az for a token once a minute; when one works (or any forge read works) the notice goes and each thread that waited (still open: never a closed, parked or finished one) gets ONE message "az works again: continue". The anchor check's "could not verify the anchor: not sent" names the login when it is the cause.
- **G. The auditor's harmless shell forms.** The auditor (like the readers' built-in list) may now end a command with `2>&1` and start a path with `~/` (written out as your home and checked against the allowed folders); pipes between allowed read-only commands and `cat -n` already worked. Redirects to files, `;`, `&&`, `||`, substitution, `&` and a path outside the allowed folders stay refused, and the refusal says what is allowed.

## 1.0.35 follow-ups

- **Older plugin, one step** (`threads.restartOlder`: `ask` default, `auto`, `off`). The doctor row "N threads run an older plugin than the installed Y" now has the step that fixes it: a **Restart N older threads** button on the Health row and `lean_doctor restart-older`. It restarts, by script and from the handover, the threads that are idle, done-not-closed or parked with a session (a parked one is reopened, as the pane's Restart does); a working thread is skipped and listed ("t3 is working: restarted when it goes idle"), one at an open prompt is left to you, a closed one is never reopened. `auto` does the same by itself when an open, not-working thread is found: never a parked or finished one, at most once per thread per installed version, never in the first 2 minutes after an update, ONE desk notice for the batch. `off`: only the row.
- **A reader may write `/tmp/<dir>/$d/$f`.** A redirect with `$VAR` parts is allowed when its literal prefix is a temp folder or the thread's scratch folder and every variable is a whole path segment after it (`/$name`, `/${name}`); a variable first (`$d/..`), a part of a segment (`$d.txt`) and any literal `..` stay refused, and the refusal names what is allowed.
- **"link it anyway" is stricter.** The words that lift a refused link of a PR to a work item that is not yours must name it: "link WI 4210 anyway" ("move WI 4210 anyway" for a state change, as before). The plain "link it anyway" works only while exactly ONE link request waits for the desk, and then only for that one.
- **Interpreter script files.** `python3` / `python` / `node` / `bash` / `sh <file>` where the file exists inside the thread's worktree or scratch folder is scanned (at most 200 KB, text only) by the same forge-write detector as `python3 -c` / `node -e`; a forge write inside (az / gh write, curl -X POST to a forge host) refuses the run with the action-kind hint. A file elsewhere is not read, and nothing is refused on a guess.
- **Guard cleanups.** `git update-ref refs/tags/...`, `git push <remote> <ref>:refs/tags/<name>` and `git push --delete <remote> tag <name>` are tag writes (refused for subagents like `git tag`); `shell.ts` judges the gh / az forge groups by the one read list of `forgecli.ts`; the command scanner runs once per Bash call.
- **The model of the last restart.** Each session start and restart records its model and effort in `thread.json` (`restarts`, at most 20, the first start kept). The unfolded session card says `last restart: sonnet/high` only when it differs from the thread's first start or its current model.
- **Stale rule areas.** Health has a grey info line "N projects have stale rule areas" (nothing at 0).
- **The reviewer delivers its report.** Past its 16 tool calls the guard refused the reviewer's hand-back of its answer (`SubagentHandback`, 61 times): no report. The hand-back is never counted or refused now; `maxTurns` is 22 (the budget plus 6); the refusal at the budget says "now answer with the json block only, no more tool calls"; the first long answer after the budget is let through; and a reviewer that still ends with no report is said so by script: "review not delivered (synthesised): the reviewer ended with no report after N tool calls of 16, budget used".
- **A restarted thread starts working.** (1) A checkpoint restart never tells the new session to wait for what the old one started: when the old session had background workers running (or the next step says "wait for the worker"), the continue text says "worker <id> belonged to the previous session and cannot report to you: read its result file if it left one (path) or redo that step with a new worker", and so does every handover. (2) After a checkpoint, context-limit or stall restart the new session must make a model request or a tool call within `threads.firstTurnSeconds` (default 90): otherwise ONE internal kick with its instruction (it counts in the shared nudge counter, never a closed thread), and after the same time ONE desk alert with the turn's reason line; "open tN and type continue" is the last resort in that text. A message "delivered" to a session whose state is not working or idle no longer says "running". (3) Messages are consumed when the model answered a request that carried them, on every route: the restart prompt now carries the inbox position mark (before, only a wake prompt did, so a restarted thread's messages stayed "delivered" for good), and a batch handed over at a tool call is consumed after the next answered request.
- **The thread limit is 200k.** `threadTokens` defaults to 200000 (was 120000), the effective limit is at most 90% of the model's real window once known (180000 on 200k), the soft checkpoint is 80% of it and the warn level follows. A higher limit means each turn re-reads a bigger cached context (the cost in usage tokens grows); you chose 200k, `threadTokens` lowers it again.

## Settings (lean_config)

Every setting of `~/.lean-agent/config.json` can be listed, read, changed and checked from the chat: you never need to edit the file by hand. The desk has one tool for it, `lean_config`; a thread or a worker never has it (a thread that needs a setting changed reports that to the desk, and the desk asks you).

**How to change a setting.** Type it in the chat box, or say it in words and the desk calls the tool:

- `/lean-agent:config` lists the settings per group: key, current value, default, one line of what it does; `*` marks a value that differs from the default.
- `/lean-agent:config desk.model` shows one setting (value, default, what it accepts, when it applies); `/lean-agent:config desk.model opus` sets it; `/lean-agent:config reset desk.model` puts the default back (the key is removed from the file).
- `/lean-agent:config validate` checks the whole file: an unknown key is named with the nearest known key ("did you mean desk.autoRestart?"), a bad value with what it accepts, a flat spelling that nothing reads with the nested form to use.

The value is checked against one table (`hooks/configkeys.ts`): the type (true / false, a number in its range, one of the allowed words, a list, a folder that exists; `~` stays as you typed it in the file and is expanded only where the path is used). The file is written atomically, keeps every key lean-agent does not know, the nesting style it already has (`"desk": { "model": ... }` or the flat `"feedback.destination"` where the reader accepts it) and its indent. A value that looks like a secret is refused. The reply says when the change applies: **now**, **from the next session** (threads already running keep the old value) or **after the desk restarts**. A `config.json` that is not valid JSON is never overwritten: the tool says what is wrong. `lean_doctor check` has one row, `config: N settings differ from the defaults (keys), M invalid`, with `lean_config validate` as the fix.

**Sensitive settings.** A setting marked `(sensitive)` in the table loosens a safety rule: turning the execution model off, the approvals and the hold time of remote writes, what a thread or worker may load, run or spend, skipping reviews. The mod changes one only when your own typed words this session name the key (a slash command typed in the chat box counts, a line run in a shell box never reaches the mod) or when you pressed Approve on the question the mod itself asked for exactly that change (bound to the request, like an approval of a thread's remote write). Otherwise the tool refuses and says how to go on: type `/lean-agent:config <key> <value>` in the chat box, or the desk asks you with a question. Resetting a sensitive key follows the same rule.

<!-- config-table:start -->
| Setting | Group | Type | Default | Applies | What it does |
| --- | --- | --- | --- | --- | --- |
| `desk.model` | desk | haiku / sonnet / opus | sonnet | desk restart | Which model the desk session runs on. |
| `desk.effort` | desk | low / medium / high | high | desk restart | How much effort the desk session puts in. |
| `desk.blockAppModel` | desk | boolean | false | now | Refuse the app switching the desk to another model (default: it asks you first). |
| `desk.autoRelay` | desk | boolean | true | now | Hand a thread's report to the desk at once, without waiting for your next message. |
| `desk.autoResume` | desk | boolean | true | now | Resume a thread blocked by the usage limit two minutes after the limit resets. |
| `desk.autoRestart` | desk | boolean | false | now | Opt in to the old automatic desk restart (past the limit, after an update). Off (default): nothing restarts the desk by itself, however far over its limit; press Restart desk. |
| `desk.dotContinue` | desk | boolean | true | now | After a desk restart, a first message of just "." makes the new desk continue from the handover (read it, resume the open work, say in 3 lines what is open). |
| `desk.reportChars` | desk | number >= 0 | 400 | now | Characters of a thread report the desk gets (0 = the whole report). |
| `desk.contextLimit` | desk | number >= 10000 | 200000 | now | Warning level of the desk: past this many context tokens the pane says so; the desk goes on until Restart desk. At most 90% of the model window (the older deskTokens counts when unset). |
| `desk.autoRestartPerDay` | desk | number >= 1 <= 100 | 12 | now | Only used with desk.autoRestart true: automatic desk restarts allowed per 24 hours (and at most one every 30 minutes); past it only the Restart desk button. |
| `desk.closeOld` | desk | stop / remove / off | stop | now | After a desk restart, stop the old desk session (stop) or also remove it from the list (remove), when it is a claude --bg one; off leaves it. A desktop desk is archived by you. |
| `deskToolResultChars` | desk | number >= 1 | 6000 | now | Largest tool result the desk keeps whole, in characters (longer ones are cut). |
| `notify.toast` | desk | boolean | true | now | Show a toast for desk notices. |
| `notify.sound` | desk | boolean | false | now | Play a sound with a toast (accepted; no sound clip is bundled yet). |
| `tips` | desk | boolean | true | now | Show an occasional tip about a lean-agent feature. |
| `tools.desk.drop` | desk | list | [] | desk restart | Tool names (globs allowed) taken away from the desk. |
| `handover.mode` | desk | core / full | core | now | What a restarted thread gets first: core (only what changes behaviour, rest on request) or full. |
| `handoverTokens` | desk | number >= 500 | 6000 | now | In full handover mode: the handover is cut to about this many tokens. |
| `tools.thread.drop` | threads | list | [] | next session | Tool names (globs allowed) taken away from threads. |
| `threads.model` | threads | haiku / sonnet / opus | sonnet | next session | Which model new threads run on. |
| `threads.remoteControl` | threads | auto / on | auto | next session | auto: your own Claude Code setting decides. on: new threads start with --remote-control (documented for interactive sessions; unconfirmed for background ones, and nothing reports it). |
| `threads.effort` | threads | low / medium / high | medium | next session | How much effort new threads put in (medium; high when lean.orchestrate is off). |
| `threads.autoRestart` | threads | boolean | true | now | Restart a thread by itself when its context is full (off: it stops and asks). |
| `threads.stopGraceMinutes` | threads | number >= 0 | 3 | now | Minutes after the stop record before a still-working thread is restarted anyway. |
| `threads.autoContinue` | threads | boolean | true | now | Continue a thread that ends its turn with "next: ..." (off: no automatic continue). |
| `threads.continueSeconds` | threads | number >= 1 | 20 | now | Seconds a "next: ..." turn waits before the continue message is sent. |
| `threads.keepGoing` | threads | boolean | true | now | Keep going is the standing order of every work thread (review threads excluded); a thread's own keep-going on / off wins. |
| `threads.endNudge` | threads | boolean | true | now | A turn that ends without lean_report (done, blocked, question) is nudged by script (once per ended turn, at most twice an hour) and, still unreported after idleAlertMinutes, raised to the desk. |
| `threads.requireReport` | threads | boolean | true | now | A thread whose brief asks for ONE action that ends its turn without lean_report is nudged at once with the whole report rule (a mod cannot refuse a Stop). |
| `threads.idleAlertMinutes` | threads | number >= 0 | 10 | now | Minutes a thread may be idle without a report before the desk gets one notice (0 = off). |
| `threads.softCheckpointTokens` | threads | number >= 20000 <= 400000 | none | next session | A work thread this big is told once to checkpoint at its next boundary (an idle one is checkpointed by script). Default: 80% of the effective thread limit (160000 of 200000). |
| `tasks.splitHintTokens` | threads | number >= 0 <= 10000000 | 60000 | now | The "split this task" hint for a big brief appears only when the files it names add up to at least this many tokens (bytes / 4); no hint when it names no files (0 = no floor). |
| `workitems.afterPr` | threads | ask / off | ask | now | After a PR is opened the mod asks for one Approve to link it to the thread's work item and set it to Reviewing (off: never). |
| `workitems.reviewState` | threads | string | Reviewing | now | The work item state that request sets after a PR is opened. |
| `workitems.lookup` | threads | boolean | true | now | A request to create a work item reads your active assigned work items (read-only) to show the closest ones. |
| `threads.escalate` | threads | boolean | true | now | Restart a thread that ignored a message from the desk (off: ask you first). |
| `threads.answerWaitSeconds` | threads | number >= 1 | 45 | now | Seconds a thread has to react to a message before it counts as ignored. |
| `threads.waitReminderMinutes` | threads | number >= 1 | 15 | now | Minutes an unanswered thread question waits before it comes back once. |
| `threads.stuckMinutes` | threads | number >= 1 | 10 | now | Minutes an unread message may wait before the thread counts as stuck. |
| `threads.removeOld` | threads | boolean | true | now | Remove the old stopped session of a thread after a restart. |
| `threads.stallMinutes` | threads | number >= 1 | 10 | now | Minutes without a tool call or report before a working thread counts as stalled. |
| `threads.stallRestart` | threads | boolean | false | now | Restart a stalled thread automatically (default: only flag it). |
| `threads.restartOlder` | threads | ask / auto / off | ask | now | Threads on an older plugin than installed: ask = one "Restart N older threads" step (Health card, lean_doctor); auto = idle ones restart by themselves, once per version; off = only the row. |
| `worktrees.pruneMinDays` | threads | number >= 0 | 3 | now | Days a worktree must have been idle before the prune cleanup counts it as safe to remove (0 = no age rule). |
| `worktrees.pruneUnregistered` | threads | boolean | false | now | The prune cleanup also looks at linked worktrees of the repository that worktrees.json does not know (default: only registered ones). |
| `threads.firstTurnSeconds` | threads | number >= 10 | 90 | now | Seconds a restarted thread has to make its first model request or tool call before the mod kicks it once and then tells the desk. |
| `threads.skills` | threads | lean / all | lean | next session | Skills a thread lists: lean (lean-agent's only) or all. |
| `threads.liteSetup` | threads | boolean | true | next session | A thread started as haiku / low with a one-step brief gets a lite first request: no review, PR, work item or memory guide lines, rarely used tools behind ToolSearch. |
| `threadTokens` | threads | number >= 10000 | 200000 | now | A thread restarts itself when its context passes this many tokens (at most 90% of the model window once known: 180000 on 200k). Higher = a bigger cached context re-read each turn. |
| `threadWarnTokens` | threads | number >= 10000 | none | now | A thread is told to wrap up when its context passes this many tokens (default: the soft checkpoint size, 80% of the effective limit, at most 83%). |
| `threadToolResultChars` | threads | number >= 2000 (0 = off) | 8000 | now | Largest tool result a thread keeps whole, in characters (0 = no cut). |
| `attribution` | threads | boolean | false | next session | Let threads add Claude attribution lines to commits and pull requests. |
| `workers.briefChars` (sensitive) | workers | number >= 1 | 3000 | now | Longest brief a worker accepts, in characters. |
| `workers.steps` (sensitive) | workers | number >= 1 | 24 | now | Most tool calls one worker may make before it must return what it has. |
| `workers.stepsByJob.lookup` (sensitive) | workers | number >= 1 | 12 | now | Tool calls for a lookup job. |
| `workers.stepsByJob.edit` (sensitive) | workers | number >= 1 | 20 | now | Tool calls for an edit job. |
| `workers.stepsByJob.run` (sensitive) | workers | number >= 1 | 6 | now | Tool calls for a run job. |
| `workers.stepsByJob.check` (sensitive) | workers | number >= 1 | 12 | now | Tool calls for a check job. |
| `workers.requireJob` | workers | boolean | false | now | Refuse a worker brief whose first line does not name the job. |
| `workers.answerChars` | workers | number >= 100 | 1200 | now | Characters of a subagent answer that come back into the conversation. |
| `agentResultChars` | workers | number >= 1 | 6000 | now | Largest result a subagent keeps whole, in characters. |
| `learn.maxExplorers` | workers | number >= 1 | 4 | now | Explorers the learn skill may run at once. |
| `ask.model` | workers | haiku / sonnet / opus | haiku | now | Model that answers a thread question put to the desk. |
| `ask.effort` | workers | low / medium / high | low | now | Effort of the model that answers a thread question put to the desk. |
| `review.model` | review | string | auto | now | Model of the reviewer (auto picks by the risk of the change). |
| `review.perMilestone` (sensitive) | review | boolean | true | now | Review again at every milestone (off: skip the pass between milestones). |
| `review.minLines` (sensitive) | review | number >= 0 | 60 | now | Changed lines since the last pass below which a milestone review is skipped. |
| `review.exclude` (sensitive) | review | list | [] | now | Globs of files left out of a review (generated files are always left out). |
| `review.lessonTokens` | review | number >= 1 | 3200 | now | Tokens of review lessons a new review is given. |
| `review.lessonMax` | review | number >= 1 | 1500 | now | Most review lessons kept per project. |
| `review.contextLines` | review | number >= 0 <= 20 | 0 | now | Lines of context around a changed hunk that still count as part of the change (0 to 20). |
| `review.maxFiles` (sensitive) | review | number >= 1 | 150 | now | Most files a review range may hold before prepare asks you to confirm it (a wrong range is the usual cause). |
| `review.askAboveTokens` (sensitive) | review | number >= 0 <= 1000000000000 | 2000000 | now | A review expected to use more than this many usage tokens (areas x passes x the average of your earlier reviewer runs) is not started until you said yes (0 = never ask). |
| `review.maxTokens` (sensitive) | review | number >= 0 <= 1000000000000 | 10000000 | now | A review expected to use more than this many usage tokens is refused unless you say yes anyway (0 = no limit). |
| `review.preflight` (sensitive) | review | boolean | true | now | Before any reviewer starts, compare the prepared file count with the forge's own count for the PR. |
| `review.holdWhenThrottled` (sensitive) | review | boolean | true | now | While the 5 h window is above window.throttleAbove, a full review whose diff one haiku pass cannot read is held (nothing runs, no record attempt is spent) until sonnet is available or you say go. |
| `review.preflightMinFiles` | review | number >= 1 <= 100000 | 20 | now | The forge count check never stops a review of at most this many prepared files. |
| `review.preflightRatio` | review | number >= 1 <= 100 | 3 | now | Prepared files above this many times the forge's count stop the review as a wrong range. |
| `review.lessonsFallback` | review | number >= 0 <= 6 | 2 | now | General review lessons offered per topic when nothing else matches it (at most 6 in all; 0 = off). |
| `review.prChecks` | review | json | none | now | Review-side PR checks: false turns all off, or {"severity": false, "size": false} single ones. |
| `rulesPr.minSessions` | review | number >= 1 | 3 | now | Sessions a learned rule must have loaded in before it is proposed upstream. |
| `rulesPr.minDays` | review | number >= 1 | 7 | now | Days a learned rule must have been in use before it is proposed upstream. |
| `rulesPr.minGaps` | review | number >= 1 | 2 | now | Reports of a missing piece of context before it is proposed as a rule. |
| `rulesPr.windowDays` | review | number >= 1 | 90 | now | Days back that rule loads and reports are counted. |
| `threads.softTokens` | budget | number >= 0 <= 1000000000000 | none | now | Optional per-thread budget in usage tokens (its own sessions only): a nudge at 80%, a desk notice at 100%, the thread goes on (none by default; 0 = none; lean_thread budget tN overrides). |
| `threads.hardTokens` | budget | number >= 0 <= 1000000000000 | none | now | Optional per-thread hard cap in usage tokens (its own sessions only): the thread is told to report and stop, its new Agent calls are refused (none by default; 0 = none). |
| `budget.windowTokens` | budget | number >= 1 <= 1000000000000 | none | now | Optional cap in usage tokens per current 5 h window: at it all new work is held until the window resets (none by default; the window.* percentages are the main control). |
| `budget.allTimeTokens` | budget | number >= 1 <= 1000000000000 | none | now | Optional cap in usage tokens since budget.since: at it all new work is held until you raise it or start again (none by default). |
| `budget.since` | budget | string | none | now | Where the all-time usage starts: a day (2026-11-25) or a moment; "today" starts again now (default: the first usage lean-agent has). |
| `budget.weights` | budget | json | none | now | The factors of a usage token: {"input": 1, "cacheWrite": 1.25, "cacheRead": 0.1, "output": 5} (a missing factor keeps its default). |
| `window.throttleAbove` | budget | number >= 1 <= 100 | 70 | now | Percent of the 5 h window above which new agents run on haiku and low-priority threads wait (100 = off). |
| `window.blockAbove` | budget | number >= 1 <= 100 | 92 | now | Percent of the 5 h window above which no new thread or reviewer starts (priority urgent excepted). |
| `window.capFiveHourPct` | budget | number >= 1 <= 100 | none | now | Your own cap in percent of the 5 h window: at it all new work is held until the window resets (none by default). |
| `window.capWeeklyPct` | budget | number >= 1 <= 100 | none | now | Your own cap in percent of the 7 day window: at it no new thread, agent or reviewer starts (priority urgent excepted) and running threads checkpoint once (none by default). |
| `window.holdAbove` | budget | number >= 1 <= 100 | 85 | now | Percent of the usage window above which starting a thread warns and holds. |
| `pane.theme` | pane | on / off | off | desk restart | Give the app lean-agent's own look (on) or leave it alone (off). |
| `pane.sort` | pane | thread / active / needs / usage / name | thread | now | How the desk pane orders its sessions: thread (number, t90 before t89), active (last activity), needs (needs you first), usage (most tokens; "cost" is the old name) or name. The sort chips set it. |
| `pane.sortDir` | pane | auto / asc / desc | auto | now | The direction of that order: auto (thread, active, needs and usage newest / highest first, name A to Z), asc or desc. The direction chip sets it. |
| `pane.maxSessions` | pane | number >= 5 <= 500 | 30 | now | Sessions the desk pane lists before one "show more" row (a session with an unread message or something waiting for you is always listed). |
| `pane.foldAll` | pane | boolean | true | now | Every card of the desk pane starts folded, a session that needs you too (true); false unfolds a session card with a decision to take (Approve / Deny, a held send) by itself. |
| `pane.healthOpen` | pane | boolean | false | now | Start the pane's Health card (findings, fixes, standing approvals) unfolded (true); by default it starts folded and is highlighted when something needs a fix. |
| `feedback.destination` | feedback | local / folder / github / folder+github | local | now | Where the feedback export goes: local, folder, github or folder+github. |
| `feedback.folder` | feedback | path | none | now | Folder the feedback export is copied to (for folder and folder+github), e.g. ~/Downloads. |
| `memory.maxPerScope` | memory | number >= 1 | 12 | now | Items one memory scope (desk, always, a project, a thread, a task) may hold; an add over it asks you to retire one. |
| `memory.indexTokens` | memory | number >= 50 | 400 | now | Token budget of the standing-orders list every session starts with (the lowest-ranked lines are dropped). |
| `memory.relevantTokens` | memory | number >= 50 | 300 | now | Token budget of the one memory reminder line (at most 3 items) a session gets when it matters. |
| `memory.autoCapture` | memory | boolean | true | now | Store typed "remember / always / never / from now on" and repeated corrections by script (off: only /lean-agent:remember and the tools). |
| `workitems.onlyOwn` (sensitive) | safety | boolean | true | now | Link and move only a work item assigned to you for a PR you created (off: any work item the thread has). |
| `threads.plugins` (sensitive) | safety | list or all | [] | next session | Plugins a thread loads besides lean-agent (all = every plugin you have). |
| `threads.mcp` (sensitive) | safety | all / project / none | all | next session | MCP servers a thread may use: all, project (the project's only) or none. |
| `threads.tools` (sensitive) | safety | list or all | none | next session | Built-in tools of a thread session (all = the full set; default is a short list). |
| `threads.directReads` (sensitive) | safety | number >= 0 | 3 | now | Direct file reads a thread may do per turn before it must use a worker. |
| `threads.workers` (sensitive) | safety | number >= 1 | 4 | now | Workers one thread may run at once. |
| `workers.commit` (sensitive) | safety | boolean | true | now | A worker may commit its own change when the brief says commit. |
| `gates.commands` (sensitive) | safety | json | [] | now | Project gates lean_run "gates" runs: [{"name": "types", "cmd": "pnpm run typecheck"}] (at most 8). |
| `gates.auto` (sensitive) | safety | boolean | true | now | With no gates.commands, run the typecheck, lint and test scripts of package.json as gates. |
| `gates.commitOnGreen` (sensitive) | safety | boolean | false | now | lean_run "gates commit <message>" commits the worker's own files when every gate is green. |
| `agents.cap` (sensitive) | safety | number >= 1 | none | now | Most subagents a thread session may start (no cap by default; small workers do not count). |
| `grants.ttlMinutes` (sensitive) | safety | number >= 1 | 120 | now | Minutes a worker slot is held before it counts as ended. |
| `lean.orchestrate` (sensitive) | safety | boolean | true | next session | The desk only routes and threads only brief workers (off: threads edit and run things themselves). |
| `actions.pendingHours` (sensitive) | safety | number >= 0.05 <= 720 | 24 | now | Hours a request for a remote write waits for your decision before it expires (0.05 to 720). |
| `actions.maxPending` (sensitive) | safety | number >= 1 <= 30 | 10 | now | Requests one thread may have waiting for your decision at a time (1 to 30; was 5 before 1.0.38). The refusal says how many wait and suggests one batch. |
| `actions.batchWorkItems` (sensitive) | safety | number >= 1 <= 60 | 30 | now | Work item writes (update, comment, create) one batch may hold, for several work items of ONE organisation and project: one approval for the list (1 to 60). A batch of PR comments keeps 60. |
| `pr.checks` (sensitive) | safety | json | none | now | PR checks when a thread opens or pushes a PR: false turns all off, or {"guide": false, "size": false, "draft": false, "secrets": false, "force": false} single ones. |
| `actions.holdSeconds` (sensitive) | safety | number >= 5 <= 600 | 30 | now | Seconds a covered reply or comment is held before it is sent (5 to 600): the desk can cancel it with a reason or extend it once. A hand-written 0 still means no window. |
| `ado.textRules` (sensitive) | safety | warn / convert / off | warn | now | Azure DevOps text check of PR text, comments and commit messages: warn lists what it would link or notify (#id, !id, @name); convert also writes a known PR #id as !id; off. GitHub is not checked. |
| `actions.ownPrDefault` (sensitive) | safety | boolean | true | now | A thread owns the pull request it opens: its replies go out without a question. |
| `actions.ownPrMaxPerDay` (sensitive) | safety | number >= 1 <= 1000 | 20 | now | Pull requests a thread may take as its own per day. |
| `actions.ownWorkItemStates` (sensitive) | safety | list | ["Reviewing","Active","In Progress","Resolved"] | now | Work item states a thread may move its own work item to. |
| `actions.maxWritesPerGrant` (sensitive) | safety | number >= 1 <= 1000 | 40 | now | Writes one approval in advance (allow) covers. |
| `actions.standing` (sensitive) | safety | json | [] | now | Standing approvals: a list of {project, kinds, statuses} that need no question. |
| `private` (sensitive) | safety | on / off | on | now | Private projects: on keeps them hidden from lists, off shows them. |
| `tools.plain.drop` | other | list | [] | next session | Tool names (globs allowed) taken away from plain sessions that are not the desk or a thread. |
| `stats.showUsd` | other | boolean | false | now | Add one line to lean_doctor stats with the estimated cost at API list prices (off: tokens only). |
| `deliver.keepBackup` | other | boolean | true | now | When deliver overwrites a file at your word, keep the old one next to it as <name>.bak (false: no copy). |
| `toolResultChars` | other | number >= 2000 (0 = off) | 20000 | now | Largest tool result kept whole, in characters (0 = no cut). |
| `refusals.repeat` | other | number >= 2 | 3 | now | How often one refusal pattern repeats before the doctor names it. |
<!-- config-table:end -->

The table is generated from the registry by `node scripts/config-table.mjs` (`--write` puts it between the markers above); `node scripts/config-table.mjs --check`, run by `hooks/skills-contract.test.sh`, fails when the hooks read a key the registry lacks, an entry has no one-line description, or this table differs from the registry, so the table cannot drift. Add a key to `hooks/configkeys.ts` when you add a reader.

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
  subcommand or a write flag is refused before anything runs). It polls every 45 s until every run finished or `waitMinutes` (0-30,
  default 10) is over and returns ONE line per run: id, status / result, the failed stage / job / step / test names when the JSON has
  them, the URL; or "still running after N min". A failed run is an error result; a timeout is not.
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
| `lean-agent:worker-opus` | hard design or debugging, only when the user asks for it; never a default, and refused unless the user approved opus for that thread in the pane |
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
with a reason, does NOT start the thread: the request (thread, model, effort, reason) is a card in "Needs you" with **Approve** and
**Deny** (two presses each) and **Start on sonnet instead**, and the reply tells the desk to ask you to press Approve. Approve starts it
on that model; Deny, or no answer, leaves it unstarted. Inside sessions the guard refuses an Agent call to `worker-opus` or to any agent
whose model resolves to an expensive one, an Agent `model` override to one, a Bash `claude ... --model <x>` (or `-m`), a `lean_compare`
on one and a review on opus without your approval ("opus needs the user's approval: report it and stop"; the thread reports blocked, and the
refusal is a card to approve or deny). An approval is signed (HMAC, the review key in the mod's own store), for ONE thread (or the desk)
and ONE model family, ends when the thread closes and after 24 h at most, and is logged in the thread's `history.jsonl` with the time and
what was approved. A desk the app started on an expensive model is switched to sonnet / high at start; when that cannot be done a red
"Needs you" row says so. Your own `/model` or the app's menu is your choice and is never blocked. `lean_doctor stats` shows the opus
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
(every `CLAUDE.md`, `.claude/rules/*.md`): path-specific sections move out of the always-loaded files into `.claude/rules/<topic>.md`
with `paths:`, rules lean-agent saw used again and again are added in the team's voice, stale and duplicate lines go. The push
and the PR follow the usual flow (the thread reports "ready to push", the desk asks you, nothing is pushed without your yes).

No model counts anything. `lean_rules` `pr-plan` reads the repo's Claude files (tracked or not; `CLAUDE.local.md` counts for
tokens but is never changed), the rule-load log, the review lesson store and the workers' "missing context" reports, and writes
`~/.lean-agent/<project>/rules-pr/plan-<date>.json` and `.md`:

| What | How it is decided |
|---|---|
| tokens per session before -> after | characters / 4 of every file that loads in every session (root and `.claude` `CLAUDE.md`, rules without `paths:`) vs only in an area |
| sections to move | an always-loaded section whose heading or text names one folder or glob that exists in the repo (not one that holds most of the repo) |
| rules to add | a lean rule loaded in at least 3 sessions over at least 7 days (`config.json` `rulesPr.minSessions`, `minDays`) whose lines are not already in the repo; lines that are stale or name lean-agent, thread ids, costs, personal paths, emails or ticket numbers are left out |
| stale lines | backticked paths and symbols the repo no longer has (`remove` when every name is gone, `review` when only some are) |
| duplicates | lean rules and lessons whose lines are in the repo files, and repo lines said twice (the copy that loads in fewer sessions goes) |
| missing context | workers' `missing` reports clustered by words, recurring and not covered by any rule |

The PR body carries the table of tokens per session, the moved sections, the added rules with their evidence (sessions, days,
missing-context counts) and the removed lines. After the PR merged, `lean_rules` `retire-upstreamed` (dry run unless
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

## Reviews and the push gate

`review` runs the read-only `lean-agent:reviewer` on the diff, one full pass and then deltas, and writes
`~/.lean-agent/<project>/reviews/<sha>.json`. A green record unlocks `git push` and PR publishing for that commit
only; a new commit needs a new review. `review-learn` turns repeated reviewer comments into lessons (below) and, for one area's
commands and layout, into rules: it learns from every author except the lean-agent owner's own comments.

**Every review goes through the skill.** `/lean-agent:review <pr|branch|sha|url> [base]` on the desk (or `lean_thread new` with
`review: {pr | branch | sha, base?}` and `project`) starts a review thread on sonnet / high; its brief comes from
`templates/review-brief.md`. It reads the ref read-only into a scratch repository (never your tree), runs the passes and records with
`mode: "external"`: such a record is never green and never counts for the push gate. The thread cannot report done without a full-level
record for the reviewed sha; the mod appends the evidence (sha, level, passes, verdicts, findings by severity) to the report itself.

**Review lessons.** What human reviewers caught that an automated review missed ("before adding a date parser, check
`parseDate` in `src/lib/dates.ts`") and the shared helpers that already exist are kept per project in
`~/.lean-agent/<project>/review-lessons.jsonl`, not in `rules/*.md`: a rule holds 25 lines, a project that has been reviewed for a
year has hundreds. A review does not read them all, and the thread does not have to fetch them: **`lean_review` `prepare` picks them
itself** and puts a `LESSONS (n of N, ids #...)` block into the brief it returns (per area for a PR reviewed by area: the lessons of
that area's files), or the line `lessons: none offered (<reason>)` (an empty store, nothing fitting, a selector error): never silent. The
selection is a script, no model: the lines whose paths or globs match the changed files, whose helper name occurs in the diff, or whose
keywords occur in the diff or the goal, plus the helpers in the same or the next folder; grouped by topic and capped at about 3200 tokens
(`config.json` `review.lessonTokens`), always under a short rule to search for an existing helper before accepting new code that detects,
parses or normalises something. Lines with no path or keyword hit are not lost: a small general slice (`review.lessonsFallback`, default 2
per topic, at most 6 in all, newest first, `0` = off) joins the offered set inside the same budget, marked "(general)". `lean_review`
`lessons` (`project`, `base`/`head` or `paths`) stays for a manual look. What was offered is kept: `merge`, `record` and the report evidence
say `lessons offered: #590, #594 (2 of 597)`, and a head whose prepare brief was never made says `lessons: not offered` as a warning
(the thread skipped prepare's brief). Every selection logs which lines and why to `~/.lean-agent/logs/review-lessons.jsonl`. The store
holds at most 1500 live lines (`review.lessonMax`). Manage it with `lean_review` `learn`, `lessons-list`, `lessons-rm`, `lessons-undo`
and `lessons-verify` (helper lines whose code cannot be found).
**Paths are validated when a line is learned**: `paths` must be path globs (segments of letters, digits, `. _ - * **` with a `/`, a `*` or
a file extension) that the project's own files (`git ls-files`, case-insensitive) can match. An identifier or phrase such as
`vaultId/groupId` or `fail-open/fail-closed` is rejected with the reason and an example; a glob that matches nothing is kept with the
warning "matches no file in the repo". Missing or rejected paths are derived by script from the finding's file (`{text, file}`), else the
top 3 directories whose file names the line's words match, and the answer says what was derived. A line with no valid path is refused with
how to fix it, unless the learner says `{text, broad: true}` (stored with `paths: []`). **`lessons-check`** (read-only) lists the lines of an
existing store with empty or junk paths or only generic words (logger, metric, comment, mock, candidate) and the derived suggestion for
each; **`lessons-repair`** writes those globs into the project's own local `review-lessons.jsonl` (a `.bak` copy first, `lessons-undo`
reverts it; nothing remote). Both are explicit actions, never automatic. Not tested live: a real project store and a real diff (the
specs use synthetic stores, diffs and file lists). Coming from 0.45: `migrate` copies `library/<project>/cards.json`,
`review-learned.json` (with its lesson registry), `review-learn-batches.json` and `review-learned-threads.json` to
`legacy-0.45/lessons-<project>/` (never deleting the originals) and imports the live lines; installs that migrated before get it at the
next start. `lean_rules check` and the doctor say when 0.45 lessons are not imported yet.

The reviewer reads the project's path rules through git too: `git -C <repo> show <rev>:<path>`, `git grep`, `git diff -- <path>`,
`git log -p -- <path>` and a plain `git show <rev>:<path>` in the project's worktree load the rules of the files they name, and for the
reviewer a path-less `git diff` loads `_project.md` and the rules written for the whole repo.

**Two levels, so a review does not eat the day.** `lean_review` `prepare` takes `level`: **light** (the default) is ONE sonnet pass on
correctness, behaviour and reuse, for an intermediate checkpoint, and **never records green**; **full** is the strict review below
(every pass, two runs for a high-risk diff, the record the push gate needs) and is asked for only right before the thread says "ready
to push". The level a sha was prepared at is kept in the mod's own store, so a light pass cannot be recorded green by leaving the level
out of the record call; a full review never takes a light pass for "the last reviewed sha". `prepare` also prints
`expected review usage ~1.2M tokens (2 passes, sonnet; median of 5 earlier reviewer passes on this project)`: the median usage tokens of this
project's earlier reviewer passes in the usage ledger, else a stated default of 500k tokens a pass. It carries the thread's own registered
worktree (every reviewer command is `git -C <worktree> ...`) and the `allow-cmd:` line for it. **Generated files are left out** of the
file lists, the risk, the line count and the diff the reviewer reads (it gets `':(exclude,literal)path'` pathspecs for them; a change that edits `.gitattributes` cannot mark its own files, and `record` reads the same worktree `prepare` did): files marked
`linguist-generated` in `.gitattributes`, `*.snap`, paths under `golden` / `fixtures` / `__snapshots__`, lockfiles (`package-lock.json`,
`pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `go.sum`, `poetry.lock`), minified bundles and the globs of `config.json`
`review.exclude` (`{"review": {"exclude": ["docs/api/**", "*.gen.ts"]}}`); the text says how many files and lines were left out.

**The review is strict** (the 0.45 review, restored): ordered passes, inputs computed by a script and enforcement by a script.

- **Passes**, in order: 0 completeness (what the change promises against what it delivers, self-declared gaps); 1 correctness, each
  changed path traced from its entry points to its effects; 2 behaviour before -> after (intended or unintended), `risks` with one
  concrete check each, side effects the old code did that the new code no longer does; 3 reuse and duplication (at least one search
  per new symbol; verdicts `wraps-existing`, `extends-existing`, `duplicate`, `justified-new`); 4 scope and platform (siblings checked
  and listed; does a lifecycle already do it reversibly); 5 tests (a coverage table: edited test -> what it protected -> `still-covered`,
  `lost` or `intentional`; would the new test fail without the fix); 6 defaults and state (a defaulted parameter every production
  caller passes, widened values and their consumers, module state the specs never reset); 7 style, last.
- **Severity**: `blocker`, `major`, `minor`, `nit`. Duplication is major only for ~10+ copied lines or a second mechanism (smaller
  is a `style` minor); a fix too narrow for its siblings is major; "optional" is minor; a finding the reviewer did not verify
  goes to `checks`, never major. The reviewer ends with one JSON block (`findings`, `gaps`, `user_facing`, `risks`, `checks`, `reuse`,
  `coverage`, `siblings`, `searches`, `unverified`).
- **Inputs by script, not model**: `lean_review` `prepare` (project, base, head, branch) reads the diff and lists new symbols and
  files, tests whose assertions the change edits (renamed, flipped, deleted, skipped; a pure rename needs nothing), new parameters
  with defaults, new module-level state and changed, moved or removed exported symbols. The heuristics are language-agnostic
  (TS/JS, Python, Go, Rust, C#, Java, Kotlin, Swift) and err toward listing more; the reviewer extends the lists.
- **Enforcement by the record**: `lean_review` `record` recomputes those lists from the commit itself and REFUSES green (the record is
  written not green, with the reason) when a new symbol has no `reuse` entry, an edited test has no `coverage` entry, a second-opinion
  candidate was not confirmed or rejected, or a blocker or major finding is open. Duplication, scope and platform findings are at least
  major; so are an unintended user-facing change, a removed side effect and a goal-blocking gap; a `duplicate` verdict next to existing
  code outside the change becomes a major duplication finding; a short `justified-new` next to an existing candidate becomes a check.
  The HMAC signing is unchanged: only the tool signs, and a green needs the reviewer's JSON.
- **Declines**: `lean_review` `decline` (project, branch or `all`, finding kind plus symbol, why) records a decision the user made.
  Later reviews of that branch are told and a matching finding is left out, on later commits too; a decline never turns a verdict
  green by itself (the open findings are what the gate counts).
- **Second opinion and model**: for a new abstraction or a big diff (3+ new symbols, 2+ new files) a cheap `reader-haiku` search-only
  pass (or 12+ changed files with something new in them) looks for existing code first, and the main reviewer must confirm or reject each candidate. The reviewer is **always sonnet**
  and `prepare` prints who reviews and why: for a high-risk diff (security, concurrency, migrations/schema/storage, UI strings/locales,
  public API, config formats, removed public symbols or ~800+ changed lines) `reviewer: sonnet x2 (risk: ...)`, TWO independent sonnet
  passes whose JSON blocks are merged like 0.45's `review --runs 2` (`lean_review` `record` with `reviews: [a, b]`, or `merge` first:
  findings matched by category, file and wording, `[2/2]` when both found them, `[1/2]` otherwise, the union counts, so a major only one
  run found still blocks; a high-risk diff with one block, two identical blocks or a hand-written `runs: 2` is never green);
  `reviewer: sonnet (...)` otherwise and on every re-review. Opus reviews only when `config.json` `review.model` is `opus` or the brief
  explicitly asks AND you approved it for that thread in the pane; without that approval sonnet runs and a request waits in "Needs you".
- **Re-review**: pass 2+ gives the reviewer only the open findings, the declines and the diff since the last reviewed sha (plus the
  reuse, scope and platform passes on the files changed since). An earlier round's `reuse` and `coverage` entries still count (kept in
  the mod's own store, which a session cannot write), an earlier blocker or major must be listed again or named in `fixed`, and a new
  major about code that did not change since is a minor, so it converges. A record is refused green when git could not produce the diff,
  the range is empty, or `base` is not a branch or tag name (a sha or `HEAD~1` would shrink the range).
- **Project lessons**: `lean_review prepare` carries the matching review checklist and shared-helper lessons in its brief (see "Review lessons").

**The push runs in the desk, not in a thread.** Claude Code judges every command in the session that runs it, and your "push and
open a PR" is said to the desk, so a thread's own session would refuse `git push` as unwanted. A thread therefore never runs
`git push` or `gh pr create`: after a green review it reports "ready to push `<sha>` (branch, PR title)" and stops. The desk asks you
(naming the exact sha and branch), and only after your explicit yes calls `lean_thread` `approve-push` (one sha, single use, 2 hours)
and then `push` (`tN`, `sha`, optional `pr: { title, body?, base?, draft? }`). Before anything leaves the machine the mod checks, in
order, and refuses with the reason: the desk role; the thread exists and its project is not private; the sha is the full one; the
thread's registered worktree (a linked worktree of the project's own repository, so its config is the project's) has that sha as
HEAD on a branch that is not protected (`main`, `release/*` ...), guarded or the remote's default (read from the remote when this
checkout has none; unknown = refused); a green review for that sha; a valid approval. Then it consumes the approval and pushes
that exact commit to `<remote>/<branch>` (the branch's own remote or `origin`; never `--force`, never a tag, no prompt, bounded in
time), and with `pr` runs `gh pr create --head <branch>` from the worktree
(`gh` is looked up on PATH, then `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`; without it the reply gives the compare URL from
the push output). No PR is attempted after a failed push. The reply, the thread's `history.jsonl` and a queued message to the
thread ("the desk pushed `<sha>`; PR `<url>`") say what happened; a failure names the step and its first error line. A second
`push` needs a new approval.

## Reviews cover only changed code (1.0.31)

A review reports on the lines the change adds or edits, and nothing else. The reviewers are handed the diff, not the repository: the brief of each pass carries the changed hunks with their new-side line numbers (cut to a size budget; over it, the file list and the line ranges), and says: report only on lines in these ranges, every finding is `file:line` of a listed range plus a one-line reason. An area review gets its whole diff in one file, `scratch/diff-<area>.patch`.

The tool checks it again, at `lean_review merge` and `lean_review record`, and drops (and counts) every finding that is not anchored on a changed line: no file, or a file the PR does not change; no line, or a line outside every changed range (a removal is reported at the line where it was cut); a finding about something absent ("no rate limiting", "missing validation") that names no changed line; a `tests`, `docs`, `scope` or `completeness` finding that names no changed file. A dropped finding names the ranges that would be accepted. `review.contextLines` (default 0; 1.0.29 to 1.0.30 used 3) keeps findings within that many lines of a changed range.

**The range.** For a PR ref (`lean_review prepare` with `ref`) the range is what the forge shows as the PR change: when the head is the PR's merge commit, the base is its FIRST PARENT, so only the PR's own commits are reviewed; otherwise the merge base of the target and the source head. On GitHub the forge's own file list is the ground truth: when the git range holds more files, it is cut to the forge's and the reply says "range corrected to the PR's own files". `base` accepts a branch, `parent1`, `merge-base`, or any commit sha of the PR's history (its refs are fetched first). If the range holds more files than 20 times the files the PR's own commits touch, or more than `review.maxFiles` (default 150), `prepare` refuses with "range looks wrong: N files / L lines for a PR of K commits"; the thread asks you and goes on with `confirm: true` only when you say so. A review thread, its workers and its reviewers never pull, merge, rebase, reset, commit or switch branches in the PR's checkout (the guard refuses it).

If the PR diff cannot be read, `merge` and `record` refuse with "could not read the PR diff: review not recorded" and write nothing: a review is never recorded unfiltered. A PR too large for one review is split into areas built only from its changed files ("N changed files, M changed lines"), never from folders. The reviewer's JSON block is saved to `scratch/review-<area>-<pass>.json` when it answers, so a restart does not lose it; the reviewer has one budget, 16 tool calls. The review summary says what the filter did (`reviewed 12 changed files (340 lines); 3 findings dropped: outside the change (files: ...)`) and names the lean-agent version the thread ran; a review thread older than 1.0.29 is told to restart first.

#### A later prepare replaces the earlier one (review threads)

The mod keeps ONE prepared state per thread and PR ref: the last `lean_review prepare` (an id like `p2`, its time, head, range, file and area counts, the forge's own file count). Prepare the same PR again (a new base or a newer head) and the new prepare **replaces** the old one; the reply says so ("replaces the earlier prepare of 14:05: 6 areas / 1200 files; now 1 area / 7 files"). The area records of the replaced prepare move into the record's `superseded` history and are never required. `lean_report` done checks the areas of the last prepare only and names it in a refusal; it is also refused, with "the range of the last prepare looks wrong; prepare again", when that prepare holds more files than the forge lists for the PR. `lean_review reset-prepare` (optional `ref`) drops the prepared state of a ref, keeps its records as history and says what it dropped, so a thread is never stuck on stale areas. Not tested against a real Azure DevOps PR whose head is a forge merge commit.

## Pull request guidelines and review votes (1.0.31)

A review used to post its comments and leave the PR without a state. Now the comments and the state go in one request, and a PR is checked against the repo's own guidelines before it is created. Every write keeps the usual pattern: a typed action, the exact text on the card, your Approve, the token only on stdin.

**Waiting for author, with the comments.** When a review thread asks to post its comments on a PR and the review is not an approval (a posted comment is blocking, major or minor, or the verdict is not green; a script decides), the same request ends with ONE vote item for that PR: Azure DevOps `ado-pr-vote wait-for-author`, GitHub `gh-pr-review` with `request-changes` and the body "N comments: M blocking". The card lists it last ("then: set the PR to Waiting for author"); one Approve covers all, in order: comments first, the vote after them, and when every comment fails the vote is not sent. A batch of PR comments for one PR may hold up to 60 comments plus this one vote; any other mix stays at 10. The vote is never covered by the own-PR default or a standing approval. A review with no comments and a green verdict proposes `approve` (asked), or nothing when the PR is yours; the mod never approves a PR the thread opened or a PR you wrote, and never completes a PR. After the author pushed and every thread is fixed or closed, the review thread proposes ONE request: reset the vote or approve (asked).

**GitHub reviews.** `gh-pr-review {repo, pr, event: comment | request-changes | approve, body?}` posts `pulls/<n>/reviews` through `gh api` (argv, no shell, the text on stdin), with `commit_id` = the head commit read right before it is sent. `comment` and `request-changes` need a body.

**What the mod checks by script.**

| Check | What it does | Switch |
|---|---|---|
| Guidelines (`guide`) | Reads the PR template, CONTRIBUTING, CODEOWNERS and the title style of the last 20 merged PRs; a short record per project, read again only when those files change. `lean_run {pr-guide: true}` shows it, `{pr-guide: {title, body}}` checks a text. Before the PR is created the push refuses a text whose title does not match, with an empty template section, without a work item when the history links them, or without a test line when a `lean_run` is on record, naming each part; the approval is kept. A `lean_report` that says "ready to push" gets the same check on the intended title and description (`PR title:` / `PR description:` lines, a fenced block, or the last text given to `pr-guide`); when it fails the answer carries a skeleton (the template's sections, the thread's work item as `Related work items: AB#<id>`), and the push refusal carries it too. | `pr.checks.guide` |
| Size (`size`) | "large PR: consider splitting" above 400 lines or 15 files, at create and at `lean_review prepare`. A warning only. | `pr.checks.size`, `review.prChecks.size` |
| Draft first (`draft`) | A PR whose commit has no green `lean_run` on record opens as a draft, with the reason; `draft: false` opens it ready. | `pr.checks.draft` |
| Secrets (`secrets`) | Private keys, tokens, connection strings with a password, passwords in URLs in the lines the PR adds: refused with file:line; "lean-agent: allow-secret" on a line is a false alarm. | `pr.checks.secrets` |
| No force-push (`force`) | A forced push to a branch whose open PR has comments is refused: "push new commits instead". When the forge cannot be asked the push goes on. | `pr.checks.force` |
| Severity (`severity`) | A review comment with a `severity` (blocker, major, minor, nit, question) starts with that word. | `review.prChecks.severity` |
| Work item steps | After an Azure DevOps PR is created the MOD builds ONE request that links it to the thread's stored work item and sets Reviewing, only for your own task (see "Work items and PRs belong to the task"); the thread asks for nothing. | `workitems.afterPr`, `workitems.onlyOwn` |

`pr.checks: false` turns every create-side check off, `pr.checks: {size: false}` one of them; the same for `review.prChecks`. Unset means on. Not tested live: everything is covered by specs with canned `gh`, `az` and `curl` output; nothing was sent to a real Azure DevOps or GitHub.

### Work items and PRs belong to the task (1.0.31)

A task keeps its work item and PR when it changes thread. Each thread row carries `workItem` (id, org, project) and `pr` (number, repo, host), shown in `lean_thread list` as `WI 4210 · PR 4271`.

- **Set by script, from the right places.** `lean_thread new` takes `workitem` and `pr` (a number or the URL). The mod also takes them from the brief and from your last typed prompt, in unambiguous forms only: URLs, `WI 4210`, `work item 4210`, `PR 4271`, `pull request 4271`; a bare `#123` is never taken, and two different work items in one text link none. Correct it with `lean_thread set tN workitem|pr <number|url|none>`. A reference is not ownership.
- **Carried everywhere.** Every handover has the line `work item: 4210 (project-A), PR: 4271`; `lean_thread new ... continues: "tN"` makes a follow-on that inherits them.
- **One thread per work item.** `~/.lean-agent/workitems.json` maps work items and PRs to threads; `lean_thread find 4210` lists the owners first. `new` for a work item that already has a thread is refused and points to it; `force` needs your typed words ("new thread"). A follow-up `send` to a thread that reported done restarts it with its handover. A `send` you asked for to a CLOSED thread that has a work item or PR reopens it the same way; a send of the mod itself (a chaser, a timer, a tell: `internal`) never reopens a closed thread.
- **No duplicate work item.** An `ado-workitem-create` request is refused when the thread already has a work item ("link it with ado-pr-workitem-link instead"); your own words lift that. Otherwise the card shows other threads of the task and the closest titles among your active assigned work items (a read-only WIQL query; `workitems.lookup`).
- **After a PR is opened, by script, once.** When the desk opens a PR (push with `pr`), or a PR URL is set with `set`, and the thread has a stored work item, the mod builds ONE request: link the PR and move the work item to Reviewing (`workitems.afterPr`, `workitems.reviewState`). One Approve. The thread asks for nothing itself (the push result and the PR skill say so), so there is never a second request.
- **Only your own tasks are moved.** The link and the state change happen only when the work item is assigned to you and the PR was created by you, read from Azure DevOps itself (reads only). Otherwise the mod does nothing and says one line why. A failed read is never "yours". The same check guards a thread's own `ado-pr-workitem-link` and State `ado-workitem-update` requests, when made and again right before the send; a work item comment is not a move. Only you lift it: `workitems.onlyOwn: false` (default true) or typed words naming the work item ("move WI 4210 anyway").

**Work item writes (1.0.38).** `ado-workitem-create` and `ado-workitem-update` take the same fields, checked by script (`hooks/wifields.ts`, one table): `title`, `description`, `acceptanceCriteria` (field `Microsoft.VSTS.Common.AcceptanceCriteria`, its own field, never folded into the description), `iteration` (`System.IterationPath`), `area` (`System.AreaPath`), `assignedTo`, `state`, `tags`, `priority`, `severity`, and a `fields` map of allow-listed reference names (story points, estimates, dates, risk, repro steps ...); anything else is refused with the list. Description and acceptance criteria are HTML in Azure DevOps: plain text becomes `<div>` / `<br>` HTML (`& < >` escaped) unless it starts with a tag (scripts, event handlers, mentions refused); the card shows the HTML sent. Paths are backslash separated, project name first (`Shop App\Sprint 3`). `ado.textRules` run on both texts too. Assignee, state and fields go in ONE write (one JSON patch).
- **One approval for many work items.** A `batch` of only `ado-workitem-update`, `-comment` and `-create` items may span several work items of ONE organisation and project (never a PR in it, never two projects): up to 30 items (`actions.batchWorkItems`, 1 to 60; a batch of PR comments keeps 60). The question and the card show one numbered line per item, grouped by work item ("WI 4210 (2)" / "1. update: assignedTo joe@example.test"); the items run in order and an item sees the effect of the ones before it (assign first, then the state). Up to `actions.maxPending` (default 10, was 5) requests may wait for you per thread; the refusal says how many wait and suggests one batch.
- **Items a thread created itself are its own.** When a create succeeds the mod records id, organisation, project, thread and time. Such a work item may be assigned and moved without the "unassigned: not moving it" refusal (the create ran with your identity and approval); one assigned to someone else stays refused, and so does any other unassigned item ("WI 4210 is unassigned: not moving it; items this thread created are allowed"). Within one write or one batch, an item that is assigned to you first counts as yours for the state change after it.
- **"Assign to me".** `assignedTo` `me` / `@me` is the identity the Azure DevOps login belongs to (`connectionData`, read once per session); your own account name needs no lookup. Any other value is looked up in the organisation's identities BEFORE the request is shown; one that is no identity ends as a plain message ("no Azure DevOps identity matches 'x@y': use 'me' or the uniqueName ...") instead of an HTTP 400 after your Approve, and the account name the lookup returns is what is sent.
- **What counts against which limit.** Every Azure DevOps write reply and `action-list` say it: "create budget: 12 of 40 writes used (only create kinds count); updates, comments and votes do not count against it; pending: 3 of 10". The 40 writes belong to a standing "create" approval and are counted per create write only.

Not tested live: a real Azure DevOps WIQL query and `connectionData` / `createdBy` / `System.AssignedTo` answers (canned JSON in the specs); the 1.0.38 work item writes (the patch bodies, the HTML fields, the path check, the identity lookup `vssps.dev.azure.com/{org}/_apis/identities`) were not sent to a real Azure DevOps either.

## Budget and window awareness (1.0.31)

Caps used to be dollars per day only (in 1.0.33 they became usage tokens, see Budgets): the 5-hour plan window could be 47 % used while every cap said "no cap". Everything below is script-side; no thread-tool parameter was added. All keys are in the settings table (nested or flat).

- **Review: wrong range and cost, before any reviewer starts.** `lean_review prepare` compares the prepared file count with the forge's own count (GitHub `pulls/<n>/files`, Azure DevOps the iteration changes): more than max(`review.preflightMinFiles` 20, `review.preflightRatio` 3 x forge files) stops it ("prepared 380 files, the forge lists 12: wrong range; not starting reviewers"); an unreadable forge never blocks (`review.preflight`). `prepare` prints "3 areas x 1 pass ~ 1.5M usage tokens (from your last 5 review runs)" (the median of your earlier reviewer passes in the ledger, else 500k a pass; weighted usage tokens since 1.0.33, `LEAN-REVIEW-PREP` carries `expectedTokens`). Above `review.askAboveTokens` (2M) it does not start: the thread asks you with `lean_ask` and runs `prepare` again with `confirm: true` only after your yes; above `review.maxTokens` (10M) it refuses unless you say yes anyway.
- **The 5-hour window** (read from `desk/windows.json`; a window past its reset counts as unmeasured). Over `window.throttleAbove` (70): agents run on haiku only (the guard refuses another model), a new thread with `priority: low` is refused, low-priority threads are parked by script and resumed when the window drops or resets, one desk notice each way; raise the key (100 = off) to lift it. Over `window.blockAbove` (92): no new thread, agent fan-out or reviewer except priority urgent. At your own `window.capFiveHourPct` all new work is held and the desk says when the window resets. `lean_thread list` starts with the window line; `lean_doctor stats` adds it.
- **Context per thread.** `lean_thread limit tN <tokens>` (40k to 200k, `off` removes it) sets one thread's hard limit, kept over restarts, and the soft line moves with it. A thread over `threads.softCheckpointTokens` (default 80% of the effective limit since 1.0.35: 160000 of 200000; it was 80000) is told once to checkpoint at its next natural boundary; an idle one with work left is checkpointed by script. The list shows "ctx 170k/200k · soft limit 160k".
- **Budget per thread** (usage tokens since 1.0.33, none by default). `lean_thread budget tN 2m` (0 = none, `off` = `threads.softTokens`). At 80 % one nudge and one desk notice; at 100 % one desk notice (raise, park or continue) and the thread goes on. Only the hard cap `threads.hardTokens` (none by default) tells a thread to report and stop and refuses its new agent calls. The list shows "6.4k/8k tokens". The figure is the thread's own usage only.
- **The desk** restarts at `desk.contextLimit` tokens (200000 since 1.0.33; 60000 in 1.0.31 and 1.0.32, `deskTokens` 100000 before; never more than 90 % of the model window). Its handover holds the open items, a one-line-per-thread table and an index of what to pull (1789 to 804 tokens in the spec fixture; `handover.mode: full` brings the old one back). Automatic desk restarts keep the 30-minute gap and are capped at `desk.autoRestartPerDay` (default 12; the old fixed cap of 4 would be hit in a day by the lower limit); past it only the Restart desk button works.

Not tested live: real `rateLimits` from a plan, a real Azure DevOps or GitHub PR through the pre-flight, the guard's window rule inside a real Agent call, and the saving itself (synthetic fixture; run `lean_doctor overhead` after a day).

## Fewer turns, cheaper roles, visible cost (1.0.27)

A thread's own session is its biggest cost: every turn re-reads the whole context, and one orchestration step used to take about five turns (brief a worker, wait for the notification, read the diff, commit, report). 1.0.27 attacks that, and shows where the money goes.

**Workers commit their own change.** Put `commit: <message>` in an edit brief. The worker runs the brief's one test command first and commits only when it passes (`git add` of the files it changed, `git commit` in its worktree); its answer is `files`, `diffstat`, `sha`, `result`, `note`. A failing test means no commit and no `sha`. One brief may carry up to three small related edits (one job type, one test command). The thread checks by the sha and the diffstat and does not re-read the diff or run `git diff` unless the step failed. The guard allows a worker's `git add` / `commit` / `status` / `diff` and refuses `reset --hard`, `rebase`, `commit --amend`, a checkout or switch of another branch, `push` and tags. `workers.commit: false` switches it off.

**Effort by role.** With `lean.orchestrate` on, a thread that only briefs workers defaults to effort medium; `threads.effort` and `effort:` on `lean_thread new` still win, and `high` is for design and refactoring work the desk names. Fresh starts, restarts and auto restarts follow one rule (an effort a call named is kept, a recorded default is recomputed), and the start reply names the effort. Worker agents keep their own effort (medium for sonnet workers, low for haiku).

**A cheaper reviewer.** `maxTurns: 22` (REVIEWER_STEPS 16 + 6, 1.0.35; it was 12, then 20), the tool-call budget of a `check` job (`workers.stepsByJob.check`), per-file added/removed line counts handed over by script with "read each changed file once, diff hunks only", a re-review that reads only the diff since the last reviewed sha (light and full), a JSON-only answer with at most 12 findings (`path:line`). Every `lean_review` reply ends with "review usage for <sha>: 410k tokens over N passes, M requests" (dollars until 1.0.33), and the expected usage is the median of earlier passes of the same level in the project.

**Cost per tier and job.** `lean_doctor stats` has a section "by worker tier and job" (runs, requests, usage tokens, tokens per run, second tries, step budget hits per agent type and job type) and "thread main session" (requests, average context, usage tokens); 1.0.27 to 1.0.33 also priced them in dollars and estimated what the sonnet edit runs would have cost on haiku, which 1.0.33 dropped (a usage token weighs the same on every model). The thread pane shows "main 20k · workers 16k · reviews 12k"; the card turns amber when the thread is over its soft budget (`threads.softTokens`, none by default). When a project has a good haiku record for a job type (at least 5 successful runs, at least 80%), the `why-sonnet` refusal says so.

### Mechanical work moved from models to scripts (1.0.35)

All of this is by script: no model call, nothing posted by itself.

- **An approval is matched by its labels, not its wording.** The desk's pasted question counts when the request id, the check code, the exact text and the option LABELS (`Approve`, `Deny`, `Edit first`, exact, in order) match. The descriptions under the labels are wording: re-worded or re-capitalised ones are recorded. When it does not match, the reply says which part differs (label mismatch, id mismatch, check code mismatch, text differs in ..., or the request's state: expired, already resolved).
- **One path to continue a thread.** `lean_thread send` from the desk to a PARKED thread reopens and wakes it in the same call, to a CLOSED one (also one without a work item or PR) reopens it as a new session with its handover, to one that reported done starts a new session; the reply says which. The mod's own sends (chaser, timers, approval results, budget notices) are `internal` and never unpark or reopen.
- **Model and effort of a running thread.** `lean_thread set tN model haiku` (or `effort low`) is stored and applied by ONE restart from the handover when its session next goes idle for 20 s (`modelnext.ts`), or at once with `restart tN`; the list shows `model sonnet -> haiku at next restart`. `opus` is refused here (it needs the user's approval and a reason: `restart` with `model opus` and `reason`).
- **Repeated "still waiting" reports.** A `working` / `waiting` report with the same normalised text as the thread's previous one, or the same wait target ("waiting for the worker") in a short text, is recorded and not forwarded to the desk's inbox; the thread is told so. The list shows `waiting for worker since 13:42 (3 repeats)` until its next different report. Done, blocked, a question, an approval, an action and `important` reports always go through.
- **The desk saves a small draft: `lean_thread save-draft`** (`text`, `name?`). It writes a `.md` / `.txt` file into `feedback.folder` (set once with `lean_config`, with `feedback.destination` folder): one file a call, never overwritten (`-2`, `-3`), the name from `[A-Za-z0-9._-]` only, at most 256 KB, inside the folder, which stays under your home and outside lean-agent's own state. A "Plugin version: lean-agent X" line is added under the title when the text has none.
- **Hold before a covered reply** (`actions.holdSeconds`, 5 to 600, default 30). The desk can cancel a held reply with its reason (`lean_thread action-cancel <id>` with `text`): the thread is told "cancelled by the desk before sending: <reason>" (the pane's Cancel says "cancelled by the user"), and can extend the hold once (`on: true`).
- **Feedback drafts are old reports** (`draftnote.ts`). The export's "Drafts not exported before", and `deliver` of a draft, say `written against X, installed Y: this may be fixed already, check README/CHANGELOG or the current skill before relying on it` when the draft's own "Plugin version" line (or an export's environment line) is not the installed version, `OLD:` first when it is more than 3 releases behind, `possibly fixed in 1.0.N: <line>` when a newer CHANGELOG section shares 2 words of its title (the CHANGELOG is read from the plugin folder or the repository above it; an installed plugin has none, then only the version part works), and `written against an unknown version` when the text names none.
- **Azure DevOps text rules** (`adotext.ts`, config `ado.textRules` warn (default) | convert | off). On an Azure DevOps origin `#4271` is a WORK ITEM and `!4271` a pull request (Microsoft's review-pull-requests and markdown pages). In PR titles and descriptions (before a push and in `lean_run {pr-guide}`), in the typed requests for PR replies, PR comments, PR descriptions and work item comments (the findings show on the pane card, in action-list and in the question, before you approve) and after a `git commit -m` (one hint line, never a refusal) the mod lists: `#id` (a known PR of the task is written `!id` in convert mode; an unknown number only warns), `@name` mentions not in your own words (convert puts them in backticks), bare commit hashes (Microsoft documents no auto-link: warn only, never rewritten), `:emoji:`, HTML tags, a `#` heading line in a comment, single newlines inside a paragraph (two spaces or a blank line), non-http links, and a PR description over 90% of the documented 4000 characters. Code spans, code blocks, URLs, `AB#id` and e-mail addresses are never touched. GitHub origins are not checked.

### Savings

What each part can save, in words (the section "by worker tier and job" and the saving line in `lean_doctor stats` measure it on your own ledger):

- **Worker commits** remove the turns a thread spent reading a diff, committing and reporting per step; each removed turn is one whole re-read of the thread's context, so the saving grows with the thread's context size and the number of steps.
- **Effort medium for orchestrating threads** lowers the thinking the thread's own session does on every turn, where its job is only to brief, wait and check.
- **The cheaper reviewer** cuts the reviewer's exploration (the budget and the per-file counts), and its re-reads of what did not change.
- **Per-tier cost and the haiku record** save nothing by themselves: they show which edit jobs sonnet ran that haiku had already done well in the project, so the next brief can start on haiku.
- **The soft thread budget** (an optional token budget since 1.0.33) warns before a thread's usage gets big.

## Budgets: usage tokens (1.0.33)

lean-agent counts in **usage tokens**, not dollars: on a plan the limits are the 5 h and the 7 d windows. One usage token is input-equivalent and weighted,
`input + 1.25 x cache write + 0.1 x cache read + 5 x output` (`budget.weights` {input, cacheWrite, cacheRead, output} moves the factors), from the per-request usage the mod sees; every request is a row
in `ledger.jsonl` and the raw sums are kept next to the weighted ones ("raw" in `lean_doctor stats`). Numbers show as `950`, `48k`, `2.1M` and are labelled "tokens". `~/.lean-agent/config.json`:

```json
{ "budget": { "windowTokens": 5000000 }, "threads": { "softTokens": 2000000 } }
```

Two scopes:

- **The current window.** Tokens used since the window started: the reset time the engine reports (the snapshot the pane shows, `desk/windows.json`) minus 5 h, with the percentage the engine reports next to it; a rolling 5 h when no window is known (a snapshot past its reset counts as unknown). The pane header says `window 1.2M tokens (1%) · 7d 65%` (folded: `1.2M tokens` next to the window percentage), a thread card `window 48k tokens (reviews 12k, restarts 3k)`; `pane.sort usage` orders by it (`cost` still works as the old name).
- **All time.** Tokens since `budget.since` (a day or a moment; default the first usage lean-agent has). `lean_doctor budget-reset` or `lean_config set budget.since today` starts again from now. The rollup keeps 120 days per day and the older days as one total, which counts when the start is on or before it.

`lean_doctor stats` shows both per desk, per thread, per kind (main, reviewers, workers, readers) and per role, model and agent. **A thread's figure is its own**: the rows of that thread's sessions (its restarts and its subagents) from its creation on, never the desk's, never another thread's, and never an earlier thread that had the same number (numbers are handed out once).

The window percentages are the main control (`window.throttleAbove`, `window.blockAbove`, `window.capFiveHourPct`, see below). The token caps are **optional extras, all off by default**: `budget.windowTokens` (per current window) and `budget.allTimeTokens` (since `budget.since`) hold all new work at the cap (a desk notice and a toast at 80 % and 100 %); `threads.softTokens` (one nudge at 80 %, one desk notice at 100 %, the thread goes on; `lean_thread budget tN 2m` sets one thread's own); `threads.hardTokens` (a real stop: told to report and stop, new Agent calls refused); `review.askAboveTokens` (2M) and `review.maxTokens` (10M) for the size of a review. No request is refused for a budget.

**Old dollar keys** (`budget.daily`, `budget.threadDaily`, `dailyCapUsd.*`, `workerCapUsd`, `workerCaps`, `threads.softUsd`, `threads.hardUsd`, `review.askAboveUsd`, `review.maxUsd`) are no longer used and enforce nothing; `lean_config validate` says "no longer used: replaced by budget.windowTokens ..." and `lean_config unset <key>` removes them. Nothing is converted. The only dollar figure left is one optional line of `lean_doctor stats`, "estimated cost (API list prices)", behind `stats.showUsd` (off).

Desk reports: while the desk is idle, a thread's question or `done` / `blocked` report starts one desk turn (at most once a minute);
`{ "desk": { "autoRelay": false } }` in the same file turns that off, and reports then wait for your next message.

Doctor counts "the desk used N tokens on opus today" only from the moment lean-agent pinned the model (earlier use is a note), and shows
"opus is N% of usage tokens" as a FIX only while a thread is on opus now (then naming only those threads), otherwise as a note.

## Context size

Every request pays for the whole context in cache reads, so lean-agent keeps contexts small without interrupting work:

- **A thread that reports `done` is finished as a session.** When its last report is `done` and its turn has ended, the desk's
  10 s tick stops its process ("t3 finished: next message starts a new session"; the pane row says so). A thread that reported
  done but is still on a final step is stopped only once it is idle. Any later `send`, `wake`, `resume` or `start` for it starts a
  NEW session with a handover (brief, goal, notes, reports including the done report, queued messages, branch and worktree), never a
  resume of the old conversation (unless the thread is in keep mode, below). Nothing checkpoints a thread mid-work.
- **Restart buttons** (the pane, instead of any automatic restart): every open thread card has `Restart` (press twice: the second
  press confirms; a working thread's label warns that the current step is lost). It stops the session (only one in the thread's own
  folder) and starts a new one with the handover, same model and effort ("Restarted from the pane."). The desk can do the same with
  `lean_thread restart tN` when you ask. `Restart desk` (or `/lean-agent-restart-desk`) writes `~/.lean-agent/desk/handover.md` and
  opens a new desk session, which reads it. The mod cannot close the old desk (no engine call closes a session; it is a Desktop session,
  which `claude rm` and `claude stop` are not assumed to reach): it records the old session's id and title before the new desk opens, and
  the new desk's first notice, then once per desk turn, and the doctor name it and say "archive it in the Claude app (right-click,
  Archive)" until `claude agents --json --all` no longer lists it as an active row (a row is taken as archived only when the listing says
  so: that field is an assumption, so the reminder also ends 7 days after the restart). A desk the listing never shows cannot be checked:
  the reminder ends 24 h after the restart, or with `lean_doctor dismiss-old-desk`. `claude rm <id>` (no flags) runs only when that exact id
  is listed as a background-kind session that is not working and lives in the desk folder; the result is logged in
  `~/.lean-agent/desk/old-desk.json`. The mod never stops the Claude app or a service.
- **Oversized tool results are cut before a thread sees them.** A Bash or MCP text over 20000 characters keeps its head and tail;
  the full text is saved under `~/.lean-agent/output/` (the same folder as the Bash line squeeze; files older than 7 days, and all but
  the newest 2000, are pruned) and one line says where. Edit and Write results, errors, subagents and the desk are
  never touched. `lean_doctor stats` counts it ("saved 140.0k chars in 12 results"). Set `{ "toolResultChars": 30000 }` in
  `config.json` to change the limit (a value below 2000 is ignored; `0` turns the cut off).
- The **desk**, when idle and over `deskTokens` (config.json, default 200000), compacts itself with fixed instructions (goals, open
  threads, questions, your decisions and approvals kept; tool output dropped). A compaction that was vetoed or failed is recorded with
  its reason (a notice, and `lean_doctor check`) and tried again when the desk's turn ends. If it cannot compact, `desk/handover.md`
  is written and the status line reads "desk context Nk: type /compact (or start a new desk session; it reads the handover)".
  **In Claude Desktop the desk is an SDK (headless) session, and the engine does not offer `session.compact` there** ("compaction
  here runs inside a turn"). That is not a failure: it is asked once per session start (no retry, no red row, no notice), and while
  the desk is over `deskTokens` the pane shows, under "Needs you", "desk context Nk: the app cannot compact the desk automatically.
  Press Restart desk (fresh desk with the handover) or type /compact" with the `Restart desk` button on the same card (press twice;
  the header's bar has the same button from 80 % of the limit).
  `lean_doctor check` shows it as a `note` row, not `FIX`. The mod does not send `/compact` itself: no engine call is documented to
  run a slash command in a headless session.
  The 1.0.6 key `checkpoint.deskTokens` is still read; `checkpoint.threadTokens` and `checkpoint.enabled` do nothing (the thread limit
  below is the top-level `threadTokens`, a different rule: it acts at the next message, never mid-work).

### Thread context limit and keep mode

Two Opus threads averaged about 180k tokens of context per request, and cache reads of a long conversation dominated a whole day's
cost. So a thread's context is capped, at turn end, and a thread can opt in to keeping its session after it reports done.

- **What is recorded.** The thread's own mod writes its context size at the end of every main-thread turn into the thread's folder
  (`~/.lean-agent/threads/tN/context.json`: `tokens`, `at`, `sid`; a temp file moved over the old one, so a reader never sees half a
  file). The engine raises `session.measure` after each turn in which a figure moved; its `context` is what `$.session.usage()`
  answers, and `context.tokens` is the input tokens the last request was answered over (uncached, cache-written and cache-read
  together). `Stop` is not used: in the engine's types it is the person pressing Esc or Ctrl+C, not the end of a turn, and the classic
  `Stop` hook carries no size. Subagent turns do not raise it, so only the thread's own conversation is measured.
- **What happens at the limit** (`threadTokens`, default **200000** since 1.0.35, was 120000; the warn level is the soft checkpoint, 80% of the effective limit): since 1.0.19 the thread STOPS working (next bullet: the hard stop). When the NEXT message for the thread arrives
  (`send`, `wake`, `resume`, the chaser) and the session is idle or done, its recorded size is compared with the limit. Over it (one
  token over, equal is fine): a NEW session starts with the handover (brief, goal, notes, reports, queued messages, task first)
  instead of a resume, and the reply says so: "context was 242k (limit 200k): started a new session with the handover (old
  conversation kept read-only, not resumed) ... handover about 9.0k usage tokens (first turn, estimate)". A working session is never
  touched: the message queues as before and the check runs when it is idle or done. A usage-limit resume skips the check (that session
  was stopped inside a turn, so its last turn-end size is not current).
- **When the size is not known** (a thread from before this feature, a write that failed, a record made by an older session id of the
  thread, a damaged file) the session counts as under the limit and is never restarted on a guess; `lean_thread list` says `ctx unknown`.
- **The limit is 200000 since 1.0.35** (it was 120000; the desk's limit is 200000 too). **A higher limit means each turn re-reads a bigger cached context: the cost in usage tokens
  grows with it. You chose 200k; `threadTokens` lowers it again** (e.g. 120000 in `config.json`; the soft line and the warn level follow). What it costs: every request of the
  thread re-reads the whole context from the cache (about a tenth of the input price), so a thread that lives to 200k instead of 120k pays about two thirds more cache reads per
  request near the end of its life, and a longer session summarises worse; the base of every session (next bullets) is paid either way. Lower is cheaper per request but restarts
  more often (each restart pays the handover once). **The effective limit is never more than 90% of the model's real context window** once the thread's session reported it
  (`context.json` `window`, the same rule as the desk's): a 200k window gives 180000, and the pane says `ctx 51k/180k`. One value drives the rest: the soft checkpoint
  (`threads.softCheckpointTokens`) defaults to 80% of the effective limit (160000 of 200000, 144000 of 180000) and the warn level (`threadWarnTokens`) to the soft size, never above 83%;
  `lean_thread limit tN <tokens>` (40k to 200k) still gives one thread its own limit and moves its soft line with it.
- **The warning.** The card, the thread pane and `lean_thread list` show `ctx 96k/200k, +4k/turn` (the growth per turn is the mean of the last
  20 turn-end samples in `context.json`; no figure before two steps up). The colour: dim up to the warn level, yellow above
  it, red over the limit (the line then says the next message starts a new session).
- **Keep mode** (off by default): `keep: true` on `new` / `start` (the new-thread form has a "Keep session" choice, off), or
  `lean_thread keep tN on|off`; stored as `keep` in `thread.json`. Without keep a thread that reported done is finished as a session and
  its next message starts a new one ("new session (not in keep mode)"). With keep it is NOT finished: follow-ups resume the same session
  ("resumed (keep mode): context 85k, cached re-read ~9k usage tokens (estimate)") until its context passes the limit, and then the restart above
  applies (the limit wins over keep). A resume re-reads the whole context from the cache each turn; a new session pays one small
  uncached handover: keep mode pays off only for many small follow-ups to the same thread.
- **What it costs.** The numbers are estimates from lean-agent's own price table (`hooks/budget.ts`): a fresh session's handover is
  priced as uncached input of the model it starts on (about four characters a token), a resume as the recorded context read once from
  the cache. No model computes anything.
- **Config** (`~/.lean-agent/config.json`, tokens, whole numbers of at least 10000; anything else, a string included, is ignored and the
  default applies): `threadTokens` (default 200000), `threadWarnTokens` (default: the soft checkpoint size, 80% of the effective limit).

### Where a thread's context goes, and keeping it small

`lean_doctor overhead tN` prints what a thread session's context is made of, by part, largest first, each with the one config line or action that shrinks it (the thread's own mod records the engine's context breakdown in its folder, `context-parts.json`: counted at the first turn end, estimated at every later one). The start reply says "fixed base F k (tools, MCP tools, skills, memory ...) + first prompt P k = first request N k" and "free context M k (limit L k, base B k)"; the pane and list show "ctx 96k/120k (fixed 28k)". The fixed base is what every request carries (system prompt, built-in tools, MCP tool schemas, the skills listing, memory files, custom agents); the first prompt is the brief or handover, and the messages are the work.

Four things keep the messages small. Readers and workers write findings longer than a few lines to `<thread folder>/scratch/<job>-<short id>.md` and answer with the path and at most 5 lines (`workers.answerChars`, default 1200: a longer final answer is sent back once, a second one is counted as `answer-too-long`). At the warn level the thread is told once to write what it has learned to `scratch/notes.md`; a restart's handover carries those notes and the scratch file list and says not to re-read the sources they cover. A reader the permission check denied is retried once with one file and one question, then read in counted slices of 200 lines. And `lean_thread new` / `start` / `send` warn the desk, by script, when a brief names sources over half of the thread's free context: split it into a READING thread that writes a summary file and a WRITING thread that reads only that file.

The fixed base shrinks too: a thread's skills listing holds only the lean-agent skills a thread uses (listing budget thread <= 1.5k tokens, desk <= 2.5k, `threads.skills: all` turns the trim off), and lean-agent's own tool schemas are short (thread <= 4.5k tokens, desk <= 6k; `lean_rules`, `lean_compare`, `lean_worktree` and `lean_profile` load through ToolSearch when a skill needs them). Both budgets are pinned by specs.

### Keeping the desk's conversation small

The desk only routes work, so its conversation should stay small, and the mod makes it so by script. A thread's report reaches the desk as a digest: the thread id and state, the first 400 characters cut at a sentence end, one line each for the sha, branch and review verdict, and the path of the full report file (`lean_thread report tN` returns more: `section: "<heading>"` or `full: true`). A question, an approval request and a blocked report keep their full text. `lean_thread list` is one short line per thread (`verbose: true` for the long form), a start / restart / send reply is at most 3 lines, and `lean_doctor check` prints the FIX rows and a count (`verbose: true` for every row). To see what a desk's Messages are made of, ask `lean_doctor context`: tokens by source, the ten largest items (kind and time, never the text) and the growth per turn.

The desk cannot compact itself in the app, so it has a limit instead: `desk.contextLimit` (default 200000, the older `deskTokens` still counts; at most 90 % of the model's real window). From 80% the handover is written and the pane says "desk context N k of L k: restart the desk soon (the handover is ready)" (the Restart desk button is always in the header card); at the limit the desk's next reply starts with one line saying so. With `desk.autoRestart: true` (default false) the mod opens the new desk itself at the end of the turn when no question to you is open. The handover carries the open questions, pending requests, grants and what each open thread is doing, and is at most 3k tokens. Config: `desk.reportChars` (default 400; 0 = the full text), `deskTokens`, `desk.autoRestart`.

### What a restarted thread receives

A thread that starts again (reopen, restart, a resume that must start fresh) gets a handover built by script from the store, never from the old conversation. `lean_doctor handover tN` previews it and starts with one header line: "handover for tN: about X tokens: brief B, corrections C, notes N, snapshot S, preflight P".

- **The brief is the oldest word.** Directly after it comes "Corrections since the brief" ("These came after the brief and win where they differ:"): every desk message to the thread after its start, queued or delivered, including the text given to a restart / wake / resume, newest last, each with its time. A path in the brief that points into another thread's folder is flagged, because the thread cannot count on reading it.
- **Notes are found where the thread kept them**: `notes.md`, `notes/*.md` and `scratch/*.md` (newest first, at most 6 files). The text of `notes.md` and `notes/progress.md` (else the newest notes file) is carried within the handover budget, the rest by name, size and first line with "read these before re-reading sources". With no goal set, the goal is the first line of the brief. The doctor preview lists the files it used and those it found but left out (reason: budget).
- **One account of the checkout.** The state snapshot and the preflight section read one computation of `git status` and `git diff --stat HEAD`: a snapshot younger than 60 s is reused ("as of <time>"), an older one is recomputed once and written back. The handover states the commit and whether the worktree was dirty, and prints one diff number per file.
- **Open tasks are the thread's own.** The preflight lists only open to-do items that carry the thread's id, branch or worktree, or PR / work item, or share at least two significant words with its goal or title (stop words: `hooks/stopwords.ts`): at most 5, then a count of the others ("N more tasks not about this thread"), never the rest. With none linked it says "open tasks: none linked to this thread".

### What fills a thread's context, and how little a restart needs

A thread's context is its cost, so lean-agent keeps it small by script. At the warn level (`threadWarnTokens`) and again at 90% of the limit the thread's next tool result carries one line: what its context consists of (tool results by tool, its own tool inputs and Agent briefs, worker answers, the first prompt, the two biggest single results by kind and size, never their text) and one fix for the largest source. `lean_doctor context tN` prints the same, and the thread can ask for it itself with `lean_run {context: true}`.

Noise is cut before it enters the conversation: `lean_run` answers a recognised runner (jest, vitest, mocha, node:test, pytest, go test, cargo test, tsc, eslint, and the yarn / npm / pnpm wrappers) with the exit code, the runner's totals and the failed tests only (a clean run is one line); an unknown runner keeps its last 15 lines; the whole output is the file named in the reply. A thread's own Bash and MCP results are capped at `threadToolResultChars` (default 8000; a worker's keep `toolResultChars`, 20000); the cut says which command produced the text, and a `git diff` / `git show` result adds "use --stat first, then one path at a time". A worker brief over 1500 characters gets a hint to point at a notes file instead of restating it.

A restart prompt is built by script and bounded. `handover.mode` in `config.json` is `"core"` (the default) or `"full"`. Core: at most ~1500 tokens, only what changes behaviour (the task line, the first 600 characters of the brief, at most 5 corrections since the brief, the open question or blocked request verbatim, branch / HEAD / dirty / one diffstat line, the next step) plus a pull list of one-line commands with sizes. Reports, the state snapshot, the preflight and the notes are not in the prompt; the thread pulls a section when the next step needs it: `lean_run {pull: "reports"}` lists the reports and `{pull: "reports", section: "3"}` reads one; `{pull: "notes"}` lists headings, `{pull: "notes", section: "<heading>"}` reads one; `{pull: "snapshot", section: "status,tasks"}`; `{pull: "preflight", section: "<word>"}`; `{pull: "brief"}`. Full: the bounded prompt (`handoverTokens`, default 6000, for the whole prompt: the last 3 reports as digests, the snapshot at 1500 characters, the preflight at 800). `lean_doctor handover tN` shows both sizes against their budgets and says "over budget by N tokens" when a fixed part does not fit.

### Messages to a thread: direct delivery, verified, restarted by script

A thread reads its inbox file only at its next tool call, so a thread that asked a question and ended its turn never saw the answer. The mod now delivers by script (`hooks/deliver-to-thread.ts`): a message for a thread whose session is alive goes straight to it with `$.session.send` (`send`, `wake`, the answer to a question, approval results, the chaser). The engine runs `$.session.send` only in a session whose tool pool has the `SendMessage` tool, so the desk keeps that tool in its pool and its settings (`doctor fix` removes the old deny entry; a desk started before needs a restart); the desk model itself still cannot call it, only the mod's own marked send passes the guard. No setting or environment variable turns messaging on beyond that. If the send is refused for the session, the refusal is remembered for 10 minutes and the next route runs at once: a session shown as `blocked` + `idle` with no `waitingFor` (a thread that asked and ended its turn) is idle, so the wake resumes it with the message (stop the idle process, `claude --bg --resume`, conversation kept). A session on an open permission prompt cannot take a message; the reply says so and the inbox keeps it. With no live session the old inbox + wake runs. Whichever route carried it, the desk's timer checks the thread's `activity.json`: no prompt, tool call, worker call or received message within `threads.answerWaitSeconds` (default 45) for an idle or waiting thread means it did not react, and the mod stops that session and starts a fresh one whose first prompt carries the message (its notes are kept), with one notice and no question to the user. Not for FYI / status-check messages, an open permission prompt or a working session that asked nothing. `threads.escalate: false` turns the restart off (one notice asks instead). A thread that asked a question shows `waiting for your answer` (not `running`) until it does something or the answer arrives; after `threads.waitReminderMinutes` (default 15) the question comes back once as a notice.

#### Message states, unread escalation, idle alert (1.0.31)

Every message the desk sends a thread is line n of `threads/tN/inbox.jsonl` and is called `m<n>`. Its state is derived from the files:

| state | meaning |
|---|---|
| `queued` | waits in the inbox; read at the thread's next tool call, or by the wake |
| `delivered` | handed to the live session directly, not read back yet |
| `consumed` | the thread's own mod handed it to the session |
| `failed` | the automatic restart for it failed three times |

- **`send`** answers with the id and state ("m3: queued, not read yet ..."). A thread reachable only through its inbox is told so: it is read at its next tool call; if it is idle or hung the mod wakes it by script after 45 s. **`lean_thread messages tN`** lists the last 8 messages with state and age (no model).
- **Unread escalation by script.** Unread after `threads.answerWaitSeconds` (default 45) and the session is idle, waiting for its answer, blocked, or working with no tool call for `threads.stallMinutes` (default 10): the mod stops it and starts a fresh session whose first prompt carries the unread messages last, with one desk notice. A working session that still makes tool calls, a permission prompt and FYI / status-check messages are never restarted for it. `threads.escalate: false` makes the notice ask instead. After three failed restarts the message is `failed`.
- **No double send.** An identical text still unread within 10 minutes answers "already queued as m3 (age)" and queues nothing.
- **An answer clears waiting.** A message sent to a thread that waits for its answer ends the waiting state at once and shows as "answer queued, not read yet (4 min)" in `lean_thread list` and the pane row until consumed; the question drops out of "Needs you" and is not relayed again.
- **Idle without a report.** `threads.idleAlertMinutes` (default 10; 0 = off): an open thread whose turn ended, that is not a keep-going thread and has reported nothing since its session started (or whose last word was a `[working]` report), raises one notice per idle spell and `lean_thread list` shows `idle 12 min, no report`. A thread that really waits (see below: `waitingOn()`) raises none.
- **A restart keeps the corrections and distrusts old findings.** Whenever a fresh session replaces an old one, its first prompt starts with "user corrections not yet answered" (the last 5 messages newer than the thread's last report, each by id and state) and says the previous session's findings and area records are UNVERIFIED (`threads/tN/unverified.json`; signed review records are never edited). `lean_thread list` shows "unverified (session replaced at hh:mm)" until the thread's next `lean_report`.

Not tested against real sessions: the specs drive the real code with a fake host and a fake clock.

### Threads that stop, keep going, and hold before they send

**An open task at the end of a turn (1.0.31, structural: no phrase decides it).** A turn that ends while the thread's task list (TodoWrite / TaskCreate, as kept in `state.json`) still has an open item (pending or in progress) did not finish the work, whatever words it used ("I'm continuing with TODO 2 in the next step" stopped agents on 1.0.30). Unless the turn's last report is done, blocked or waiting, the last text is not a question, no request for you is pending and nothing the thread waits for is on record (below), the thread's own mod writes `continue-pending.json` and, after `threads.continueSeconds` (default 20) with no newer activity, the desk's timer sends ONE short prompt by script: "Continue: <title of the first open item>. Do it now; do not end your turn announcing the next step." It works with and without keep-going, once per turn end, never while a tool runs, never after your own message arrived meanwhile (any activity newer than the turn end cancels it). At most 6 such continues in a row without a tool call and without a changed task list; then ONE desk notice ("<tN> keeps ending its turns without doing the next item") and the stall state, never a loop. A thread whose items are all completed is not continued. `threads.autoContinue` (default true) switches the automatic continues off.

**"next:" and other announcements (the second net, for a thread with no task list).** When the last line or sentence, or any sentence of the last paragraph, announces a next action (`next:`, `next step:`, `next up`, "I will now ...", "I'm continuing with ...", "moving on to ...", "proceeding with ...", "I'll continue", "in the next step", "next I'll ...", "will do that next", "on to ...", "going to ...", "then I will ..."; the table is `hooks/nextwords.ts`), nothing came after it and the same stops apply, the mod sends "Do the next step now: <the announced text>. Do not report again before you have made progress." At most 3 in a row without a tool call; then one desk notice ("<tN> keeps stopping after 'next:'") and the stall state.

**A thread that legitimately waits is left alone (1.0.31).** `hooks/waitevent.ts` `waitingOn(h, home, tN)` answers from records, not words: a "ready to push" report or approve-push newer than the desk's push record (24 h), a desk action request pending or approved and not sent, an open question to you (`waiting.json`, `questions.jsonl`), a CI wait record (`ci-wait.json`, 40 min), a `waiting` report. While one holds, no continue of any kind is sent, and `lean_thread list` / the report summary say "waiting for push", "waiting for an action result", "waiting for your answer", "waiting for CI" instead of "idle, no report yet". A last paragraph that is conditional on an external event ("once the desk reports the push, ...", "after the push", "when CI is green", "as soon as you answer", "until ...", "waiting for ...", "I will wait") is never taken as a stall announcement (`NEXT_CONDITIONAL` in `nextwords.ts`); if such a turn ends with no record that will ever wake the thread, it gets ONE reminder instead ("Nothing is pending that wakes you: if you wait for the push, request it with lean_report ('ready to push <sha>'); if you wait for the user, ask with lean_ask; otherwise do the step now."), at most 2 per thread, then one desk notice. The desk's push result is a queued line in the thread's inbox, and the desk's 10 s sweep wakes an idle thread with it (an answer or an action result goes through `send`, which wakes it the same way).

**Keep going (on by default since 1.0.31).** `threads.keepGoing` (default true) puts every work thread under the standing order "keep going, no asks": every turn end that is not done, blocked, a question, a pending request or waiting is continued by script with "Continue with the next step of your task." A review thread is not covered by the default. `lean_thread keep-going tN off` (stored as an explicit off) or `keepGoing: false` on `new` / `start` wins over the default, `on` over `threads.keepGoing: false`; a thread told to wait stays waiting. By the default a thread that ends 6 turns in a row without a tool call (a finished thread that forgot to report) is left alone silently; an explicit `on` keeps the old limit (30 an hour, then a notice) and the 5-minute stall flag. `list` and the pane show "keep-going" only for an explicit `on`.

**Always report back (1.0.32).** One fixed rule ("Every turn of yours ends with lean_report (done, blocked or question) ... Silence is a failure, the desk cannot see it", `REPORT_RULE` in `hooks/endnudge.ts`) is the first section of every thread session's system prompt and the first line of the thread guide template and of each plugin agent file. It is never written into your CLAUDE.md, rules folders or project files: the system prompt, the agent files and the mod carry it.
A turn that ends with no final report (and no open task, wait or announced next step) is nudged once by script ("end with lean_report done / blocked / question; verify an unverified claim first"; at most 2 an hour a thread, `threads.endNudge`, default true) and, still unreported after `threads.idleAlertMinutes`, raised to the desk once: `lean_thread list` shows "ended without a report, N min".
An ending text that hands over a result it did not check ("I haven't re-checked", "the worker reports", "unverified", `UNVERIFIED_PHRASES`) makes the nudge say: verify it first (one `lean_run` ls / stat), report "done (unverified)" only if that cannot be done. `lean_doctor check` counts the turns ended without a report in 7 days.
**Why a turn ended, and no nudge loop (1.0.33).** Every turn end of a thread writes one line of facts (`<thread>/turn-reason.json`: the engine's turn reason, the API error text, model requests, tool calls, seconds): `lean_thread list` shows it ("why: no model call, error: ..., 0 tool calls, 2 s"), so do the desk alert and `lean_doctor`. Nudges of every kind (end-nudge, keep-going, "Continue", next step) share ONE counter: at most 2 with no tool call or report between; then the thread is "stuck: ended at once N times", the desk gets ONE alert with the reason and what to do, and the mod stops. `list` shows the open threads and "N closed (list closed)" (`text: closed` / `all`). A message counts as consumed when the model answered a request that carried it. An action the server refused (HTTP 400 ...) is "failed (HTTP 400): <message>", not approved-and-waiting, and is never sent again under its id. `lean_thread deliver` with no `tN` copies a feedback draft into `feedback.folder`.
**Follow-ups (1.0.33).** *Remote Control:* `claude agents --json` has no field that says a session registered, and `--remote-control` is documented for interactive sessions only, so lean-agent shows no "registered" state; `threads.remoteControl` (`auto`, `on`) passes `--remote-control <name>` to a NEW thread start when `on` (unconfirmed for background sessions; a refused start names the setting). *Review:* one reviewer pass reads about 88 KB (16 calls x 5.5 KB), so a bigger diff is split into more than 6 areas by script, says the sizes, and a full review whose diff one haiku pass cannot read is HELD while the 5 h window is throttled (`review.holdWhenThrottled`, default true; the user's go = `confirm: true`); a local range far larger than its own commits warns. *Typed answers:* free text typed to the desk's "edit its worktree itself?" question goes to the thread as the user's words (no grant). *Failed twice:* after the same action kind (`ado-workitem-create`, `ado-pr-comment`, `gh-issue-create`) fails twice for a thread, `action-list`, the request card and the failed answer carry a quoted `az` / `gh` command for your OWN shell and say why a thread cannot run it (forge writes stay the mod's).
The pane card and `lean_thread list` show an idle thread with no report as the chip "idle, no report N min" (it counts as needs-you in the "needs you first" sort); a turn that ended on a tool result with no text shows a short script-made line (tool name + 100 characters) marked "synthesised" that is never a report and never silences the alert. `threads.requireReport` (default true): a thread whose brief asks for ONE action (under 600 characters, one step) is nudged at once with the whole rule, because a mod cannot refuse a Stop (the engine's turn end returns text only).

**The desk sees what the mod did.** Every continue by the open-task rule or an announcement (and every reminder) writes one line to `continue-log.jsonl` in the thread folder ("continued by the mod: open TODO 2"); `lean_thread list` shows "continued N x"; the first one of a thread is said once in the desk, the rest are only counted.

**Stall earlier, restart before the cap.** `threads.stallMinutes` defaults to 10. A stalled thread whose context is at 80% of `threadTokens` or more is restarted at once by script, with the handover ("<tN> stalled at 112k of 120k: restarted"). Below 80% it is flagged and noticed as before (`threads.stallRestart` still decides whether those restart).

**Grants hold before they send** (`hooks/sendhold.ts`). A covered request (standing grant, written instruction, own-PR default) is not sent when a prompt of yours is newer than the last time the desk delivered anything to that thread and is less than 30 minutes old: it is held and asked as usual ("a newer instruction from you may not have reached <tN>: ..."). A covered reply or comment (anything with text) waits `actions.holdSeconds` (default 30; 0 sends at once): the desk gets the exact text in its next context, the pane shows it with the countdown and Send now / Cancel buttons, `lean_thread action-cancel <id>` cancels (the request then stays pending for your own answer). Status-only writes are not held.

**Parked means parked.** `park` clears the restart marker, the pending continue, the delivery watch and the usage-limit resume record; every automatic path checks `state === 'open'` at the moment it acts. Messages to a parked thread stay queued in its inbox until it is reopened.

## Memory: remember this without bloating context (1.0.31)

There is ONE private memory store (`~/.lean-agent/memory/items.json`, outside every repository; never `CLAUDE.md`, never a project's rule files) and a script that decides what of it a session sees, under a token budget you can read.

**What an item is.** `id`, a scope, a kind, a text of at most 200 characters, when, who (`user-typed`, `desk`, `thread`, `script`), how often it was used, and optionally a trigger and an output path. Scopes: `desk`, `global` (always), `project:<name>`, `thread:<tN>`, `task:<id>`. Kinds: rule, fact, decision, preference, correction. Status: active, candidate (waits for you), retired.

**Budgets** (all by script, tokens are characters / 4; the keys are in the settings table above):

| what | default | config key |
|---|---|---|
| one item | 200 characters; longer is refused ("shorten it") | fixed |
| items per scope | 12; over it the add is refused and names the 3 oldest least-used to retire | `memory.maxPerScope` |
| the standing-orders list every session starts with | 400 tokens; the lowest-ranked lines are dropped ("+N more") | `memory.indexTokens` |
| the "memory: ..." reminder line (at most 3 items) and a trigger line | 300 tokens | `memory.relevantTokens` |
| automatic capture of typed words | on | `memory.autoCapture` |

Measured (spec `memoryindex.test.ts`, 12 ordinary standing orders): the list is 201 tokens against the 400 budget; the old thread memory section carried the last 20 notes (about 500 tokens) on every request.

**Who sees what.** The desk: its own items and the user's habits (`global`). A thread: its own, its project's, its tasks', and the habits; never another thread's or project's. Ranked thread > task > project > global, then newest. The list is a prompt section (it stays after a compaction) and part of every restart handover. Only rules, preferences and corrections are in it; facts and decisions are found: `lean_memory find <words>` on the desk, `lean_run {pull: "memory", section: "<words>"}` in a thread, or by a one-line "memory: ..." reminder when your prompt matches an item that is not already in the list (word overlap, no model; each item once per session).

**What is captured automatically** (only from what YOU typed in the chat box or through Remote Control):
- explicit words ("remember", "from now on", "going forward", "always", "never", "don't ... again"): stored at once, with one line "remembered: <text> (undo: lean_memory retire m3)". A question and a complaint are not captured.
- softer corrections ("no, I said", "that's wrong", "I told you"): a candidate, shown once to confirm (`lean_memory confirm mN`) or drop.
- a rule that would loosen a safety rule (permissions, approvals, pushes, sends): never stored on its own; only your own typed `/lean-agent:remember <text>` keeps it. A thread cannot add one.
- the scope is guessed by script; when it cannot tell, the desk asks "for this thread, this project or always?". A text with a secret, an email address or a path in a home folder is refused (write `~/...`).

**Rules with a trigger.** `trigger`: `after-commit`, `after-step`, `before-push`, `on-pr-open` or `keyword:<word>`, and an `output` path. The mod adds ONE line at that event ("memory trigger (after-commit): m4 keep the living plan doc up to date -> update ~/Downloads/plan.md"), at most one line per turn.

**Standing rules for one thread.** `lean_thread rule tN <text>` (`on: false` turns one or all off; `trigger`, `output`) and `rules: [..]` at `new` store `thread:<tN>` rules: first in the thread's list at its first prompt and every restart; `lean_thread list` and the pane say "N rules"; `lean_memory edit` / `retire` change them. A follow-on thread inherits them only when you say so ("same rules as t3"). Your habit rules ("after a PR is opened, link the work item and set it to Reviewing") are `global`: every thread has them, without `CLAUDE.md`.

**Hygiene.** `lean_memory list [scope]`, `retire`, `edit`, `prune` (suggests, never does it: unused facts, contradicted items, unconfirmed candidates, a closed thread's rules). `lean_doctor memory` prints per scope the items and tokens, what the last sessions really got, and an OVER BUDGET line; `lean_doctor check` has a `memory:` row.

**Notes from before 1.0.31** (`memory/notes.jsonl`) are imported once as facts (a thread's note stays that thread's, a project's note that project's); a note with neither is no longer shown to every thread.

Not tested live: the real `origin` of a typed prompt in the desktop app and in Remote Control, whether the app hands `/lean-agent:remember <text>` to the prompt hook as typed, and the pane's "N rules" text; token numbers are characters / 4.

## The store is the memory

A session started from scratch must know what it needs from the old one through lean-agent, so sessions stay small and replaceable.
Everything here is done by script (the thread's or the desk's mod), never by a model turn.

- **State snapshot.** At every main-thread turn end the thread's mod writes `<thread folder>/state.json` atomically: branch, HEAD,
  `git status --short`, diff stat, files edited this turn, task list (what the thread wrote with its task tools), last report, open
  questions and the context size. The handover of a fresh session includes it (and the preflight text when `hooks/preflight.ts`
  registers one with `setPreflight`).
- **See the handover.** `lean_doctor handover tN` prints exactly what a fresh session would get: the sections, the tokens of each, and
  what is missing (no goal, no notes, no snapshot). The handover is cut to `handoverTokens` (config, default 6000): the least needed text
  goes first (remembered items, notes, queued messages, older reports), the newest stays, and every cut line names the file with the full text.
- **Hard stop at the limit** (1.0.19; field: a thread that had "checkpointed" kept working and reported the checkpoint again at every turn). At or
  over `threadTokens`, from `session.measure` at a turn end and from the tool.call hook every 10 tool calls (`$.session.usage()`, so a long turn
  cannot run past it), the thread's mod writes the snapshot and ONE record to the desk per session ("context 203k over the limit 200k: state
  saved, restart me"; never again for the same session), then refuses every further tool call of the thread itself except `lean_report` with
  one line ("context limit reached (203k of 200k): your state is saved. End your turn now; ..."; refusal rule `context-limit`). Workers already
  running finish; their results are put into the snapshot's "pending results" by script and handed to the fresh session, never acted on. A
  session whose last report is a question or `blocked` may still ask and report. A `lean_report` that is only a checkpoint / context notice is
  accepted once, then answered with the stop line. The thread guide and the `lean_report` description say: never report a checkpoint or your
  context size, the mod does it.
- **Automatic restart at the context limit** (config `threads.autoRestart`, default true). The desk's timer restarts a stopped thread with work
  left (not after done, blocked or a question: its next message starts fresh) as soon as its session is idle (20 s after the record) or
  `threads.stopGraceMinutes` (default 3) after it even if the session still shows as working (every tool call is refused by then): a fresh session
  with the task-first handover, the snapshot and the pending worker results, the old one removed, a notice and a toast with the size and the
  estimated cost. One automatic restart per thread per 10 minutes; a fresh session that starts over the limit stops and asks you; a session
  waiting for your answer is not restarted; only while the desk runs. The check when the next message arrives stays as the fallback.
- **The base of a thread session, measured** (`claude -p 'Reply with the single word ok.' --model haiku --output-format json`, input + cache read
  + cache creation tokens, before any work): plain folder, all built-in tools 42,044 · `--tools Agent,Bash,Read` 10,230 · `--tools ''` 3,730 ·
  thread folder as is 47,133 · thread folder `--tools Agent,Bash,Read` 19,779. In this build (same method, thread-shaped folder, no lean-agent MCP
  tools): default 40.7k · `Agent,Bash,Read,SendMessage,TaskStop` 12.7k · `+Skill` 21.2k (the skills listing, ~8.5k, is folder-dependent) ·
  `+Edit,Write,Grep,Glob` 23.3k (with Skill) / 14.9k (without). The built-in tool schemas are about 38k of the base. `permissions.deny` does NOT
  remove a tool from the request; `--tools` does. A subagent can only use tools its parent session has (measured: a `lean-agent:worker-haiku` of
  a parent started with `--tools Agent,Bash,Read,Skill,SendMessage,TaskStop` answered "Write is disabled"; with `Edit,Write,Grep,Glob` added it
  wrote the file), so the default list keeps what workers and readers need: `Agent, Bash, Read, Edit, Write, Grep, Glob, Skill, SendMessage,
  TaskStop, ToolSearch, WebFetch, WebSearch` (measured in a bare environment: 47.1k with the full set, 31.0k with this list, so about 16k less
  on every request; that is the floor: your base depends on your plugins, skills and connectors (a field machine measured 62k with the same list): run
  `lean_doctor overhead probe [tN]` to see where yours goes; the mod still refuses the thread's own edits). Config `threads.tools` (array of names) replaces the list; `[]` or `"all"` starts
  threads with the full set again. A tool a thread or worker then lacks is recorded as a missing tool (feedback export). The flag goes on a fresh start, an automatic restart and a `--resume` (before the `--`); it is
  ignored with `lean.orchestrate: false`. The desk is opened by the app without flags and no settings key equivalent to `--tools` was found: its
  pool is cut by the mod's `tool.list` hook (`tools.desk.drop`), unmeasured. `lean_doctor overhead [tN]` shows the REAL base (the first
  request of a session transcript) next to the text estimate, and the start reply of a thread says the measured base once a thread session
  recorded it (`base.json`).
- **`lean_doctor context tN`** names the three biggest sources of the thread's context (by tool, from its transcript) with one suggested fix each.
  The result of a BACKGROUND worker arrives as an engine notification the mod has no hook for, so it is not cut to the job schema (only a
  foreground result is); the brief asks for the foreground and the schema.
- **Answers from the store.** `lean_thread find <words|PR|branch|project>` lists matching lines with thread id and source file.
  `lean_thread ask tN "<question>"` answers from the store by script when lines match, else starts a FRESH small session (haiku, low;
  config `ask.model`, `ask.effort`) with the handover and the question; the big old session is never resumed. `lean_thread report tN`
  gives a script summary: state, sha, review verdict, open questions, counts and the path of the full text.
- **Plan window.** Each session's mod snapshots the 5 hour and 7 day rate-limit windows to `desk/windows.json`. `lean_doctor stats` leads with
  `5h window: 78% used, resets 14:20 (in 1h 13m) | 7d: 41%` and the snapshot age. The desk notices at 80 % and 90 % (once per window) and
  names the working threads. Above `window.holdAbove` (config, default 85) the replies of `new` and `start` carry a warning; nothing is refused.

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

## State files

Everything is plain JSON or JSONL under `~/.lean-agent` (one folder, resolved from `$HOME`):

| File | Content |
|---|---|
| `threads/tN/thread.json`, `brief.md`, `inbox.jsonl` | a thread, its brief and queued messages |
| `threads/tN/context.json` | the thread session's context size at its last turn end (`tokens`, `at`, `sid`), written by the thread's own mod |
| `desk/inbox.jsonl`, `goals.json`, `questions.jsonl` | what threads reported, goals, open questions |
| `<project>/rules`, `skills`, `gaps.jsonl`, `reviews/`, `learn.json` | per-project learning and reviews |
| `scripts/candidates/<name>/`, `scripts/<name>/`, `<project>/scripts/<name>/`, `scripts/uses.jsonl`, `decisions.jsonl` | proposed and adopted scripts (script, `meta.json`, recipe `SKILL.md`), their uses and the user's overrides |
| `memory/`, `todo.json`, `worktrees.json`, `handovers/` | shared notes and lists |
| `config.json`, `ledger.jsonl` | settings and usage |
| `bin/open-desk.sh`, `logs/opener.log`, `migrated-1.0.json`, `legacy-0.45/` | opener, its log, migration marker and archive |
| `mcp-env.json` (user-only, `chmod 600`), `mcp-env-import.json` | MCP variables a thread gets from a command or a value; what the 0.45 import did (names only) |

Writes are atomic (temp file then rename); appends are single `O_APPEND` writes; a damaged file reads as empty.

## MCP servers that need a variable (e.g. a site/domain)

A plugin's MCP config may reference variables, for example `https://${DD_MCP_DOMAIN:-not-setup}/v1/mcp` with headers
`${DD_API_KEY:-}`. Claude Code fills `${VAR}` from the **session's environment**. The desk runs inside the Claude app and threads
are started from it, so a variable you export in `~/.zshrc` never reaches them; the server then connects to its placeholder
default (`getaddrinfo ENOTFOUND not-setup`). Editing the default inside the plugin folder does not help either: background
sessions get their own copy of synced plugins, and a plugin update resets it.

What every session does get is the `env` block of `~/.claude/settings.json`. lean-agent writes there for you:

- **Detect.** `lean_doctor check` (and the pane, and `/lean-agent-setup`) lists, per server, the variables its config references
  that the desk and threads do not have, names only: `MCP  plugin:datadog:mcp needs DD_MCP_DOMAIN (unset: it falls back to
  'not-setup', a placeholder, so the server cannot connect)`. It reads the config of enabled plugins (installed and synced), your
  user MCP servers (`~/.claude.json`) and the `.mcp.json` of registered projects. A variable with an empty or a usable default is
  not reported.
- **Fix a non-secret value** (a site, a domain, a region): tell the desk "set DD_MCP_DOMAIN to mcp.<site>". It calls
  `lean_doctor mcp-env` with the name and value, which merges the variable into the `env` block of `~/.claude/settings.json`
  (every other key kept, atomic write). Every session started from then on has it: app, terminal, desk, threads. A session that is
  already running keeps its old environment, so start a new desk session before its MCP server picks the value up. Only a
  variable that an enabled plugin's or your own MCP config references is written (an allowlist: no other name can be planted; a
  project's `.mcp.json` is listed but never opens it, add such a variable to the `env` block by hand). Names that look secret
  (`KEY`, `TOKEN`, `SECRET`, `PASS*`, `CRED*`, `AUTH`, `COOKIE`, `DSN`, `WEBHOOK`, `DATABASE_URL`-style, `PAT`, ...; a plain site
  variable such as `JIRA_URL` or `AUTH0_DOMAIN` is fine), values that look like a credential (a URL with a password or a
  `?key=` parameter, `ghp_`/`sk-`-style tokens, long random strings; a UUID or a path is fine) and names that change how sessions
  run (`PATH`, `NODE_*`, `GIT_*`, proxies, `CLAUDE_*`, ...) are refused. A value that is already set is not overwritten: the desk
  passes `replace: true` only when you asked to change it, and the reply says "replaced". The pane has no text field, so the desk
  asks you and makes the call.
- **Secrets never go into `settings.json`** (a plain file, often synced or committed). For the **desk** and the app, sign in
  through the server itself (OAuth): the Datadog plugin's server asks for a login, and the stored login needs no key. For
  **threads**, put a command that prints the value in `~/.lean-agent/mcp-env.json` (`chmod 600`, your own file; edit it by hand,
  no tool writes commands):

  ```json
  { "DD_API_KEY": { "command": "security find-generic-password -s dd-api-key -w" },
    "GH_TOKEN": { "command": ["gh", "auth", "token"] } }
  ```

  A string runs as `/bin/sh -c <string>`, a list runs as an argv with no shell. An app-launched process may have a minimal
  `PATH`, so use absolute paths (`/opt/homebrew/bin/gh`, `/usr/bin/security`). Whenever a thread gets a new session (new, start,
  reopen, a checkpoint, a resume of a thread whose session runs older code; not a plain wake) the mod runs the commands side by
  side (15 s limit, one line of output expected; a keychain prompt that needs you will time out when you are away) and writes the
  values into **that thread's** `.claude/settings.json` (created empty and `chmod 600` first, the mode checked after; if that
  fails the thread starts without the values and the start reply says so), never anywhere else, never into a log, a report or the
  feedback export; the start reply names the variables only. Only names an MCP config references are used, and a file that is not
  yours, or that others can write (checked before it is read, symlinks followed), is ignored; one others can only read is
  tightened to `chmod 600`. A `{ "value": "..." }` entry also works for threads. The desk and the app do not
  read `mcp-env.json`. Limits to know: the values stay in the thread folder's settings file after the thread closes (until its next
  start rewrites it; the file is user-only), and the thread's Bash tool inherits them like any settings `env` value.
- **Which value wins.** Checked with Claude Code 2.1.328: a variable in the user `env` block and the same one in a project's
  `.claude/settings.json` (a thread folder is one): the user's value is used. A thread's value only fills gaps, and lean-agent
  never adds a name your user `env` block already sets, so nothing is shadowed.
- **From 0.45.** `lean-agent mcp env NAME VALUE` kept values in `~/.lean-agent/mcp-env.json`. At the first session start after the
  update the plain non-secret values are moved into the `env` block (the doctor names them), commands and secrets stay in the file.

## If the desk tools are missing

`/lean-agent:doctor` runs `scripts/diagnose.mjs` (node, no mod): its first line is a verdict and the next step; only `NOT-DESK-FOLDER` says
to start a new session. Table: [docs/desk-tools-missing.md](docs/desk-tools-missing.md).

## Troubleshooting

- **A thread's `curl` / `az` / `gh` was refused with "forge writes go through the desk"** (refusal rule `forge-write`): a thread never makes a forge write
  by script; it asks with `lean_report` and `action: {kind, params}` (`ado-pr-reply` with an optional `status`, `ado-pr-thread-status`, ... `batch`), the user
  approves, the mod sends it. A brief or a remembered note that says to curl a status change is stale: `lean_thread new` / `send` flags such a brief, a thread's
  start prompt shows such a remembered item as "(retired: forge writes go through action kinds)", and `lean_doctor` counts them (`fix` retires them in the store, with a backup).

- **Restarting the desk starts it on opus again**: the pane header and `lean_doctor check` say why ("pin applied at start", "the app chose it, the pin could not be applied: <reason>", or "you chose it by hand ... (kept for this session)"). A model the app applies before your first prompt is never taken for your choice and the pin is applied; if it cannot be, a red row says what failed, then pick Sonnet in the model menu. `lean_doctor fix` tries the pin again.

- **An MCP server says `ENOTFOUND not-setup` (or another placeholder host)**: it needs a variable the desk does not have, see
  "MCP servers that need a variable". `lean_doctor check` names it; ask the desk to set it.

- **A thread cannot edit because Claude Code's permission check (auto mode classifier) denied its worker call**: lean-agent hears the denial
  (`PermissionDenied`, or a failed Agent result that says so), tells the thread "do this one step yourself", and allows the thread's own Edit/Write on the paths
  that brief named (refusal row `delegation-denied`; the permission check still judges each of those edits). Workers need no `allow-edit` line any more.
- **The desk did not open at login**: `doctor check` shows the last opener line. The opener only acts while the Claude
  app is running (it waits ten minutes and never launches it). `/lean-agent-setup` (or `doctor fix`) reinstalls it.
- **"folder not trusted" from a thread start**: the desk trusts folders by real path (`~/.claude.json`). `/lean-agent-setup`
  repeats it; if `~/.claude.json` does not parse, lean-agent leaves it alone: accept the trust dialog once.
- **A thread runs an older lean-agent than the installed one** (`lean_thread list` and the start reply say "running 1.0.9, installed 1.0.11"; its
  `review` skill comes from `~/.claude/plugins/cache/<marketplace>/lean-agent/1.0.9/`, its `lean_review` lacks newer fields, a guard refusal
  ends with `(lean-agent 1.0.9)`). The thread's own mod writes the version it runs into `thread.json` (`running`) at its session start;
  `thread.json` `version` is only what the desk saw installed when it started the session, which is why this used to go unnoticed.
  *Cause, as far as it could be established:* lean-agent pins nothing (a thread's `settings.json` only switches OTHER plugins off, and
  `claude --bg` is started without `--plugin-dir`); the plugin cache keeps every installed version's folder, so an older path still
  resolves; and Claude Code applies a plugin update only to a session started after it (`claude plugin update` says "restart required to
  apply"). The thread above was started from the pane while the background service behind `claude --bg` still held the plugin it
  loaded at its own start, and a session it starts gets that state, not the installed one. This was concluded from the code and the CLI
  (not reproduced: it needs a service started before an update). *What you can do:* when no thread is working, quit and reopen the Claude
  app (that restarts the service; `claude respawn <id>` restarts one session onto the current binary, whether it also reloads plugins
  was not verified), then restart the thread from the pane; the start reply shows the version it now runs. The doctor shows a
  `FIX thread tN running X, installed Y` row with this advice; with several such threads it is ONE row (`FIX N threads run an older plugin
  than the installed Y: t3 (X), t5 (X)`) that names each one and the restart step (`lean_thread restart <id>`), and lists only open
  threads: a closed thread is never reopened for this, and a parked one has no session (its next start loads what is installed then).
  lean-agent never restarts a service itself and never tells the desk to.
- **A reader was refused with "a reader writes no file (redirect to ON)" (or `3.4.0`, `no-token`)** (1.0.32 exports). The guard's
  redirect scan counted a `>` inside a shell `# comment` or a heredoc body (a python or jq script given on stdin) as a redirect. Fixed
  in 1.0.33: both are text now; the `cat > f <<EOF` line itself, a redirect after a newline and an unquoted heredoc whose body runs a
  `$( )` substitution are still checked.
  Until it is fixed, do not ask that thread for anything its version lacks.
- **"Open tN" opened a new desk (or a new empty session) instead of the thread** (reported on a Mac with 1.0.12). *Not verified:* whether the
  app resolves the id of a `claude --bg` session with `claude://resume?session=<id>`; the mod only hands the link to `open` and cannot see
  what the app shows, so it never says the right session opened (the reply says "if a new desk opened instead, close it" and names the
  session). What the mod does regardless: a session started in a thread's folder (`~/.lean-agent/threads/tN`) is that thread whatever
  its session id (it never becomes a desk, and its id is recorded in `thread.json` `sids`); a session in `~/lean-agent-desk` is the desk.
  *Checks to run on the Mac, and what each result means* (please report the three outputs):
  1. `claude agents --json` — find the thread's row (its `name` is `tN · <title>`) and note its session id and `cwd`.
  2. `open "claude://resume?session=<that id>"` by hand, with the thread idle (press "Open tN" does the same after stopping its process).
     Does the app show that thread's conversation, or a new session?
  3. `claude agents --json` again — compare: the same id (the app resumed it), a NEW row or id in the thread folder (the app resumed it as a
     copy: lean-agent now treats that copy as the thread, but its history is the copy's), or a new session in another folder (the link did
     not resolve the id).
  Whatever the link does, `claude attach <id>` in a terminal reaches the thread's own session, and the app's session list shows it by name.
- **Auto mode: "a hook changed this call's input" / "auto mode classifier gave no verdict"** on an Agent call (1.0.16 only). 1.0.16 rewrote the call
  to `run_in_background: false`, which auto mode rejects, and the reissue then hit the duplicate guard. Update: lean-agent never changes a tool call's
  input now, a rejected call consumes no retry, and the threads pass `run_in_background: false` themselves.
- **A script audit never got a verdict** (`lean_script show` says "unaudited" after the auditor finished, or `decide` says "was never audited").
  The mod records the verdict from the auditor's `LEAN-AUDIT` line when the auditor's Agent call returns; with a background auditor that
  return carries no verdict (1.0.12 forces auditor calls to the foreground; whether the engine honours that is *unverified*). Now:
  `lean_script audit` says "Audit started; verdict not recorded yet" and `show` says "audited, waiting for the verdict" until it arrives;
  the audit thread passes a background hand-back on with `lean_script record-audit` (name, sha, verdict, flags, reason; the mod checks it
  like a reply and needs its own record that an auditor started with the exact brief for that text), and `decide` falls back to the audit
  thread's last report with a `LEAN-AUDIT` line for that script text ("verdict taken from the audit thread's report", logged). Only one
  audit thread runs per script text. A network flag still needs your explicit adopt. A verdict passed on with `record-audit` is only as
  reliable as the session that relays it, so it is recorded but never adopts by itself: an `adopt` waits in the pane for your Adopt /
  Reject (`decide`); `adapt` and `reject` take effect as for a reply.
- **A rule does not load**: it must be a real file in `.claude/rules/lean-agent/`; `lean_rules sync` recreates it.
- **A thread seems stuck**: `goals` shows its last goal line; a status request goes out after an hour of quiet.
- **Spend refused**: `budget` shows which cap was hit; raise it in `config.json`.
- **A push is refused because the branch's worktree is registered to a closed thread**: nothing to fix by hand. The push takes the registration over for the pushing thread by script (live linked worktree of the project, HEAD at the approved sha, all push gates green); `lean_worktree register` from the thread does the same. A worktree of an open, parked or closing thread is never taken over: ask that thread to close it. `doctor` lists worktrees owned by closed threads.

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
