# The desk pane

Moved out of the [README](../README.md) (the text is unchanged). The desk pane: header, Health, Sessions, the session's own pane, notifications, dismiss, the look. Index of all docs: [README.md](README.md).

## The pane

(1.0.32 redrew the desk pane as one list of sessions with a Health card: see "The pane overview" below. The description here is the 1.0.31 layout; the "Waiting" and "Inbox" sections of it are gone.)

Top to bottom (the desk's pane; any other session sees only the way to the desk or to setup):

1. **Header.** The desk's model and effort as a chip (`[sonnet/med]`, the pin the desk runs, not a newer default it will get at its next restart; `≠ pin` and a yellow line when the desk really runs another
   model), the window's usage tokens with the 5 h and 7 d percentages (`window 1.2M tokens (1%) · 7d 65%`), the desk's context as a bar against `deskTokens` (green, yellow from 80 %, red from
   100 %) with **Restart desk** beside it from 80 %, and the version and refresh time, small and dim. The one-time line "lean-agent set
   sonnet / medium" is drawn for 30 seconds after it first appears; after that the chip says "(set by lean-agent)".
2. **Waiting (N)**, only when something waits: a thread blocked on an approval (**Open tN** opens its own session, where you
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
   when the thread has something in Waiting; nothing when nothing is unread) and one toggle, **Show messages** / **Hide messages**.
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

**Notifications.** The desk shows a toast, once per event, when a thread enters "Waiting" (an approval, a question, a report ready
to push, a blocked thread) or reports done. A script decides, no model is involved. The first pass after an install only records what
is there. `config.json`: `{ "notify": { "toast": true, "sound": false } }`; `toast: false` silences it. `sound` does nothing yet: the
engine plays only an audio file the plugin bundles, and lean-agent ships none (speech would read thread titles aloud, so it is not
used either).

**Header, Dismiss, tips.** "lean-agent is not set up" and the Set up button show only while the setup itself is missing; other doctor
findings read "Doctor: N findings (F fix, I info)". Every Needs-you card (a question, a prompt wait, an approval, a blocked or stalled
thread, a ready report, a model or write request, a script) has a two-press **Dismiss**, and every line at the top (budget alert, notice, doctor finding, plan window,
the message of a pane action) a one-press one: it is logged in the history (who, when, what), hides that item until a newer one of its kind arrives (a
newer question, prompt wait, blocked report; the next threshold or day; changed text), never answers a question, and the record stays. "Waiting (N)" and
`lean_thread list` leave dismissed items out; "N dismissed" has a **show** toggle. `lean_thread dismiss tN`, `dismiss tN kind:<kind>` or `dismiss notice <id|all>` does the same on your word. `/lean-agent:list` lists threads
(`/lean-agent:threads` is the old name). `/lean-agent:overview` prints what the pane shows (usage, health, standing approvals, sessions, closed threads, recent deliveries) as one markdown table per section, built by the mod from the pane's own cached view (`lean_thread overview`, `hooks/overviewtext.ts`), never by a model turn. When you ask the desk for something a direct command does, it adds one line "Tip: do this directly
with /lean-agent:review <pr>" (once per command per day, quiet for a week after you used the command; `config.json` `"tips": false` turns it off).

## The pane (1.0.30)

A polish of the desk pane, and one optional look. **It was not judged visually here:** the container has no desktop app, so the layout, the colors and the theme are covered by specs that read the tree (texts, buttons, keys), not by eye. Send a screenshot of the pane and the list in both modes if anything looks off.

**The "Waiting" card.** The buttons (Approve, Deny, Open, Dismiss) are the first row of the card; the card's label is an amber chip (`waiting`, `blocked`, `question`, `ready to push`, `stalled`) and the text under it is the normal text color. A review of several comments is a numbered list grouped by file, one line each (where the comment goes and its first 120 characters); "show full text" opens all of it. The pane shows what waits read-only: every approval is asked at the desk with AskUserQuestion and your Approve there is the written yes (the card's Approve is the same record, never the only way). A request the pane cannot show whole (over 400 characters) has no Approve in the pane, as before, and the card now says so: "Approve in the desk question".

**One row per fact.**
- The desk context is one bar and one row under it, from 80 %: "restarting the desk (...): a new session opens by itself" when the 1.0.29 automatic restart will run (95 % of the limit and the guard of one per 30 minutes allows it), otherwise "restart the desk (...)" with the Restart desk button. No card, no second line, no "type /compact". The footer button stays.
- The old desk that was not archived is one amber line (not a red error and not again in the doctor lines). The rules cap ("N over the size cap, still loaded") and a held-back automatic restart are amber too. A real failure stays red with `error:`.
- The doctor is one line, "Doctor: N findings (F fix)", with show / hide for the lines (each cut to one line); the ones that need a fix are always shown, in red. A doctor line that repeats what the desk row or a notice already says is left out.

**Threads.** Every thread has a status chip (`working`, `waiting`, `waiting`, `done`, `restarting`, `blocked`), then model, cost, a context bar (`ctx 79k of 200k`), branch and review. A done thread is **one row**: title, chip, cost, context, Open | Resume, "more". One main button per state: working and waiting: Open; done and idle: Open | Resume; blocked: Restart. Behind "more": Resume, Start new session, Restart from handover, Close. "review not green" is red only on a done thread; on a working one it is dim. A thread that checkpointed itself (its checkpoint record names the session and the restart has not happened) is a `restarting` chip and has no blocked card. "Close all done" is unchanged. The 5 h plan window is a bar with the number (green, amber from 90 %, red from 100 %).

**The optional look.** Off unless the config says so:

```json
{ "pane": { "theme": "on" } }
```

in `~/.lean-agent/config.json`. When on, the look (a calm palette, cool grays and one teal accent, light and dark; danger, success and warning keep red, green and amber) is sent once at each session start with `$.theme.set`, built by `makeColors` (`hooks/make-colors.js`, copied unchanged from the plugin-authoring skill; a spec checks that nothing in its `problems` makes Desktop ignore the theme and that every color name is real). With the config off, or never set, lean-agent sets nothing and clears nothing. The theme is cleared only when the config goes from on to off (the mod keeps one record, `~/.lean-agent/look.json`, so it clears a look it set and never another plugin's at any other time). `lean_doctor` has one row: `pane theme: off`, `on, drawn`, or `on, not drawn: <the reason>` (the terminal and editors draw no look).

## The pane overview (1.0.32, cards only since 1.0.33)

The desk pane is a sessions-first overview. All of it is drawn from state the mod already holds: no model call, no polling. **It was not judged visually here** (specs read the rendered tree); send a screenshot if anything looks off.

**Three cards, everything folded.** The folded pane is exactly three cards (one border, one padding, the same fold): the **header**, **Health** and **Sessions**, and nothing after Sessions (a one-line notice card with its Dismiss appears between the header and Health only while a press has an answer to show, e.g. "closed t3"). The Sessions card is the container of every session (working, waiting, waiting, blocked, done, closed): folded it shows only its own line, so the pane is short however many threads exist. **Everything starts folded**, a session that waiting too: a folded session card still shows what matters (title, state chip, `N new`, `N to decide` when approvals or held sends wait). Only your tap unfolds a card; the fold is kept across refreshes in the mod's store, and a new desk session starts folded again. `pane.foldAll` (default true): false brings back the old behaviour that a session card with a decision to take unfolds by itself, inside the Sessions card (which is then unfolded while something waiting).

- **Header card:** folded it is ONE line, `lean-agent · 1.2M tokens · window 1% · desk 37k/60k` (the usage tokens of the current window), with the `N fixes` chip (a tap opens Health), the amber-labelled `N waiting` chip (only when a thread waits for you; a tap unfolds the Sessions card) and the **Restart desk** button at its right end. On a narrow pane the chips move to a second line instead of cutting the name. Unfolded it adds the model chip, `window 1.2M tokens (1%) · 7d 65%`, the 5 h window bar with its reset time and the snapshot age, the desk context bar, a row of three buttons (**New thread**, **Feedback export**, **Setup / repair**: they used to hang after the sessions, the presses are the same) and the version line. **Feedback export** is the anonymised export file of `/lean-agent-feedback`, sent where `config.json` `feedback.destination` says: the button names it, e.g. "exports to ~/Downloads"; a GitHub post only after your Approve. **Restart desk is always there**, not only over the limit: one tap, no second confirm; the handover is written first, then the new desk opens (then the old desk is named until you archive it). Your tap ignores the automatic guards (one per 30 minutes, `desk.autoRestartPerDay`); its only limit is a floor of one restart per 60 s: while one runs the card says `restarting…`, and for 60 s after the last one `restart in N s` takes the button's place.
- **Desk limit:** `desk.contextLimit` is **200000** tokens (it was 60000 in 1.0.31 and 1.0.32, which a desk that routes many threads passed at once; the thread limit follows it since 1.0.35: 200000, was 120000). It is never more than **90 % of the model's real context window** when the engine reports it (`$.session.usage().context.window`): a 200k setting on a 200k window restarts at 180k, and the doctor says so: `desk limit 200k (window 200k: effective 180k)`. From 80 % of the limit the handover is written and Health says "press Restart desk when it suits you"; above the limit the header line says `desk 230k of 200k - Restart desk` and the desk goes on until you click. **Nothing restarts it by itself** unless you set `desk.autoRestart` true (default false; then from 95 % the mod restarts it, and the guards above apply to that automatic restart only).
- **Health card** (folded on startup): everything that is a warning, a finding or a fix, in one place. Folded it is one line, `Health: 2 findings`, with an amber border (red only for a real failure); when nothing needs a fix it is grey and quiet, `Health: all good`. Unfolded it has three groups, one line each with its own Dismiss or action button: *Needs a fix* (the doctor's findings with Run fix, the desk restart prompt, notices such as the old desk that is not archived, a script waiting for Adopt / Reject, the desk's own model request, MCP servers that need a value, unread messages from senders without a thread), *Standing approvals* (your written and standing approvals, the threads you let edit their worktree, and the own-PR lines "t5 owns PR 4321 ..." with a Revoke button: these are information, not errors; since 1.0.47 the group's first line is ALWAYS "N standing approvals active" with **Revoke all approvals (N)** when it has any row, N never less than the rows shown; more than 8 rows show the first 8 and "+N more (fold)", which unfolds the rest; a "t5 linked its PR to work item ..." line is a record of something sent and sits under *Info*) and *Info* (the other doctor lines, the "N dismissed" list with show). **Dismiss all (N)** (1.0.58, beside Revoke all approvals, or at the end of Health when there is none; two presses) dismisses every waiting card and Health line that its own Dismiss would, in one go (the same record: who / when / what, a newer one shows again); it never dismisses an approval or a request that waits on you, and approves, denies, revokes or sends nothing. `pane.healthOpen` (true) starts it unfolded; a missing setup or a failed load is never folded (the pane is never blank).
- **Sessions card (the container of all session cards):** folded it is ONE line, `Sessions (12) · sorted by thread ↓`, with the chips `N waiting` (amber), `N unread` and `N hidden`, each only when above 0: **a thread that waiting is never invisible**, the same `N waiting` chip is on the header. Unfolded (your tap, kept in the mod's store) it holds, in this order: the sort chips `thread` (the thread number, **t90 before t89**: the default), `last active`, `waiting first` (what waits for you on top, each group by last activity), `usage` (most usage tokens first; `cost` still works as the old name), `name`, a direction chip (`↓ desc` / `↑ asc`; a tap on the active sort chip flips it too; the arrow is in the title and the chip) and, with two or more finished threads, Close all done. Defaults: desc for thread, last active, waiting first and usage; asc for name; an id without a number sorts last. The choice (sort and direction) is remembered in the mod's store and in config `pane.sort` and `pane.sortDir` (`auto` = those defaults, `asc`, `desc`).
- **Hide a completed session:** a done or closed session card has a **Hide** button (small, on its folded line 2, and in the unfolded card); a card that is working, waiting or waiting, or has something unread or pending, has none. Hiding only takes the card out of the list (nothing is closed or deleted; `lean_thread list closed` still shows it); the set is kept in the mod's store. The unfolded Sessions card's `N hidden` chip shows them again, folded, with **Unhide**; **Hide all completed** is there too. A hidden session comes back by itself when it is woken, restarted or working again, has an unread message, or something waits for you.
- **Sessions, one list of cards,** ordered by **thread number**, the highest first, unless you pick another sort (the age on a card and the `last active` sort use the last activity: its last report, its recorded activity, its last wake or its newest queued message; a closed thread by its close time). **A folded session card is exactly two lines, the same for every state:** line 1 is the title (cut with an ellipsis, never wrapped) and the state chip (`[waiting]`, `[waiting for answer]`, `[working]`, `[idle]`, `[done]`, `[closed]`); line 2 starts with the model chip (`sonnet/high`, `haiku/low`; the effort abbreviated `low` / `med` / `high` / `xhigh` / `max`; nothing at all when the thread has no recorded model or effort), then `N new`, `N to decide`, the usage as ONE figure (`7.7M`, `48k!` over its soft budget: no "window" text and no reviews / restarts breakdown on the folded line, so it stays one line on a narrow pane), a small context bar (only for a working or waiting thread), the age (`closed 17 h ago`; when the line would not fit a narrow pane the age moves to the unfolded card, the line never wraps onto a third line), then **Hide** (a completed one) and **Open** together at the right end. The unfolded card names the model and the effort in full (`opus/medium`); the thread's own pane has them in its STATUS card. A tap on the title unfolds the rest: the whole title if it was cut, the usage line (`window 7.7M tokens (reviews 432k, restarts 595k)`), model, branch, review, ONE line for what is wrong (the stale-report note, or "waiting for you"), the last report, the decisions as nested cards (Approve / Deny, Send now / Open / Dismiss), Resume, Start new session, Restart, Close, Reopen (a closed one), Show messages, ack N. The list stops at `pane.maxSessions` (30) with one `show more` card; a session with an unread message or something waiting for you is always listed.
- **Where New thread, Feedback export and Setup / repair went:** into the unfolded header card (a row of three buttons; the presses are unchanged). The More card (goals, projects, scripts) is gone: goals are `/lean-agent:goals` (and the goal line in a session card's unfolded part), projects are `lean_thread projects`, scripts are `/lean-agent:scripts` (a script waiting for Adopt / Reject is a finding in Health). A result such as "closed t3" or a restart's answer is a notice card with its Dismiss, between the header and Health, while there is one.
- **Where the messages are:** on the card of the thread they came from (`N new` chip, **Show messages**, **ack N** for the card, **ack all** in the unfolded Sessions card). A closed thread is a card too, so its messages show on its card. A message from a sender with no thread (the desk, the mod, an unknown id) is a finding in the Health card. There is no global inbox.
- **The session's own pane** (the thread's pane, opened with **Open** on its card) is cards only and folded too, one line per card (title cut with an ellipsis, chips right, your tap kept in the mod's store): **STATUS** (state chip, the window's usage tokens, context bar, age; unfolded: model, branch / worktree, started, restarts, Open session, Resume, Start new session, Restart from handover, Close, Refresh), **REPORT** (the last report with a `[synthesised]` mark when the line is script-made, and why there is none: `[no report 12 min]`, `[ended at once]`), **TO DECIDE** (`N to decide`: Approve / Deny / Send now / Dismiss, the same presses as the desk pane's), **MESSAGES** (to the thread: queued / delivered / consumed / failed; from it: unread with ack), **TASK** (goal, brief, open items of its task list), **RULES** (its standing rules with Remove, and the standing approvals with Revoke), **FILES** (changed files, the review of HEAD, scratch notes) and **HEALTH** (this thread only: grey and quiet, amber with a fix).
- Nothing in the session's pane sits outside a card; a card with nothing in it is a quiet grey line. `pane.foldAll false` unfolds TO DECIDE when something waits. A closed or missing thread, or a pane opened outside the desk, is one card too.
- A fix in the session's HEALTH card is a stale or stuck session, a gone worktree, a context over the limit or a failed read; the thread's guard refusals of the last 24 h are one information line.
- The edit of a rule goes through the desk (the pane has no text field): the RULES card says so and has the Remove button.

## The PR on a card, and Check PR (1.0.48)

A thread that has a PR (the thread's recorded `pr`: you passed `pr` to `new`, a review thread's PR, the PR its own push opened, or one you allowed writes on) shows it on its unfolded card, between the goal and the last report:
**the PR as a link** (`PR 4321`; GitHub `https://github.com/<owner>/<repo>/pull/<n>`, Azure DevOps `https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<n>`, built from the record the way the PR is opened),
**how old the last check is** (`checked 4 min ago`, or `not checked yet`) and a **Check PR** button. `lean_thread list` carries the same URL on the thread's row. A thread without a PR has no link and no button.

**Check PR is read-only and runs as a job.** The button (or `lean_thread` `pr-check` with `tN`) shows the last snapshot and starts a detached job (`prcheck`, [jobs.md](jobs.md)); the desk never waits for the forge and never
runs `gh`, `curl` or `az` itself. The job reads the PR with GETs only (`gh api`; Azure DevOps REST with the bearer token on curl's stdin, never printed) and writes `~/.lean-agent/threads/<tN>/pr-check.json`:
the time, the result lines and a hash. The card shows the last snapshot, one short block (at most 10 lines; the same block the typed step returns):

```
checked 4 min ago
2 new comments, pipeline failed: build / unit tests
PR 4321: open, merge conflict
comments: 5, 1 unresolved thread
pipeline: failed (2 jobs)
  build: tsc: error TS2322 in a.ts
  unit tests: 2 tests failed
```

- **What is read:** the PR's state (open / completed / abandoned) and whether it has merge conflicts; the review comments (system messages, deleted comments and an approval with no text left out) and, on Azure DevOps, the unresolved
  threads (GitHub's REST has no "resolved" flag, so the GitHub line gives the comment count only); the pipeline: on GitHub the check runs of the PR's head commit, on Azure DevOps the newest build of each pipeline for the PR's
  merge ref and its timeline. Failed jobs are named with the first error line, at most 5. A completed or abandoned PR reads no pipeline.
- **New since the last check:** the hash of the state (comments, threads, failed jobs, conflict, PR state) tells. The first line says what changed (`2 new comments, pipeline failed: build / unit tests`, `merge conflict`, `PR completed`),
  or `no change since the last check`; the first check says what is wrong now. A line that says something happened is amber on the card.
- **A forge call that fails** is one line, by kind, on the card and in the reply: `not logged in to GitHub (gh auth login)`, `not logged in to Azure DevOps (az login)`, `no network (the forge could not be reached)`,
  `GitHub rate limit reached: try again later`, `gh is not installed`, a 403 / 404 in words. It never throws into the pane, and the last good check stays the base of the next one.
- **Safety:** nothing is written to a forge; no token is printed. A PR URL of another org or project than the thread's own remote is still shown as a link, but the check refuses with one line
  (`this URL points at <org/repo>, not the project of tN (<org/repo>)`).
- **No polling.** Nothing checks a forge by itself: no timer, no render. The forge is read only when you press **Check PR** or the desk runs `pr-check`; a second press within 30 seconds shows the snapshot again.
  Drawing the pane reads one small file per thread that has a PR and starts no process (`desknever.test.ts`, rows "pane PR rows" and `lean_thread pr-check`). One job runs at a time, so a check waits for a running
  worktree analysis or selftest ("job j1 is still running"): press again.
- Not judged visually here (no desktop app in the container): the specs check the tree on the terminal and the desktop surface, not the look.

## My open PRs (1.0.60)

A card above Sessions lists **your own open PRs** made with lean-agent: the PR of each of your threads (open, and the newest closed ones the pane reads) that the last PR check read as **created by the signed-in user** (`az` / `gh` login, the same check as an approval), or that the thread's own push opened and that was not checked yet. A review thread's PR and a PR someone else created never show; at most 8 rows. Each row is one line, a link to the PR:

`PR 4321 Fix save · t1 · draft · conflicts: no · comments: 2 active / 5 · checks: failed · checked 4 min ago`

- **status** open or draft (completed and abandoned PRs stay for a day after the check that saw it, then drop off); **conflicts** yes / no / unknown (Azure DevOps `mergeStatus`; GitHub `mergeable`, unknown while the forge is still computing it); **comments** the active (unresolved) threads and all comments (GitHub has no resolved flag: `?`); **checks** the pipeline word of the check (passed / failed / running / none); the **age** of the data, and `(the last check failed)` when the newest check could not read the forge (the row keeps the last good values).
- **The last known state only.** Nothing polls a forge (docs/timers.md): the row shows what the last PR check saved in the thread's `pr-check.json`. Conflicts, comments and checks are only known after a check: a PR that was never checked says `not checked yet`.
- **Check PRs** starts ONE read-only job that checks the listed PRs one after the other (the `prcheck` job, at most 8, the forge reads of Check PR); **Check** on a row is that thread's Check PR. One job runs at a time: a press while one runs says so.
- A merged PR of a thread with its own Task or Bug also asks once to move the work item, on the next press of the row's **Check** after the check saw it completed ("Check PRs" only checks) (see [actions.md](actions.md#work-item-defaults-and-the-state-after-the-merge-1060)).
