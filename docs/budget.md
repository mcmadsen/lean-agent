# Budget, window and cost

Moved out of the [README](../README.md) (the text is unchanged). Usage-token budgets, the 5 h and 7 d window, fewer turns, cheaper roles, visible cost. Index of all docs: [README.md](README.md).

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

**A worker that runs out of turns (1.0.50).** When a worker ends on its limit (the step budget refused a call, or the stop event names max turns), the thread's Agent result (a background worker: the next prompt) gets one note made by script: the files `git status --short` shows in the worker's folder, build and test state unknown, the worker's last command, and the advice to continue the same worker with a narrower brief or revert. The mod never resets or commits. An edit brief naming more than 4 files or listing 3 or more steps gets a warning line (no refusal).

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
- **Azure DevOps text rules** (`adotext.ts`, config `ado.textRules` warn (default) | convert | off). On an Azure DevOps origin `#4271` is a WORK ITEM and `!4271` a pull request (Microsoft's review-pull-requests and markdown pages). In PR titles and descriptions (before a push and in `lean_run {pr-guide}`), in the typed requests for PR replies, PR comments, PR descriptions and work item comments (the findings show on the pane card, in action-list and in the question, before you approve) and after a `git commit -m` (one hint line, never a refusal) the mod lists: `#id` (a known PR of the task is written `!id` in convert mode; an unknown number only warns), `@name` mentions not in your own words (convert puts them in backticks), bare commit hashes (Azure DevOps shows them as plain text, so a hash git resolves in the thread's checkout is written `[hash](<repo web url>/commit/<full sha>)`: in PR comments and descriptions also in warn mode, in work item comments in convert mode; one git does not know stays text with a warning; backticks, URLs and links are never touched), `:emoji:`, HTML tags, a `#` heading line in a comment, single newlines inside a paragraph (two spaces or a blank line), non-http links, and a PR description over 90% of the documented 4000 characters. Code spans, code blocks, URLs, `AB#id` and e-mail addresses are never touched. GitHub origins are not checked.

### Savings

What each part can save, in words (the section "by worker tier and job" and the saving line in `lean_doctor stats` measure it on your own ledger):

- **Worker commits** remove the turns a thread spent reading a diff, committing and reporting per step; each removed turn is one whole re-read of the thread's context, so the saving grows with the thread's context size and the number of steps.
- **Effort medium for orchestrating threads** lowers the thinking the thread's own session does on every turn, where its job is only to brief, wait and check.
- **The cheaper reviewer** cuts the reviewer's exploration (the budget and the per-file counts), and its re-reads of what did not change.
- **Per-tier cost and the haiku record** save nothing by themselves: they show which edit jobs sonnet ran that haiku had already done well in the project, so the next brief can start on haiku.
- **The soft thread budget** (an optional token budget since 1.0.33) warns before a thread's usage gets big.

## The short view: `/lean-agent:budget show` (1.0.44)

`/lean-agent:budget` (or `show`) answers with `lean_doctor budget`: **12 lines at most**, by script, in **one time zone** (the machine's local zone, named once in the first line: "all times Europe/Berlin, CET"; the full dump below used UTC next to local times):

```
usage tokens (weighted); all times Europe/Berlin, CET
5 h  1.5M of ~5.7M (26%), resets 19:10 (in 3h 20m)
7 d  18M of ~30M (60%), resets Sat 11:00 (in 4d 0h)
pace 7 d: now 60%, at this pace 88% at the reset on Sat 11:00
top threads (7 d, 5 of 9):
  t7  4.1M  23%
  ...
desk  3.2M  18%
full dump: /lean-agent:budget stats
```

Used is the weighted usage tokens in the window; the engine reports only a percent, so the limit is **derived** (used / percent, marked `~`) and moves a little with every reading. The 7 d pace is linear from the window's start to now ("at this pace" = percent / elapsed share of the week); with too little data (a window younger than 6 h, or under 2 %) the line says so instead of guessing, and with no 7 d reading it says that. The desk row is the desk's own sessions (never "-"; plain Claude sessions with the mod, when there are any, follow on the same line). The top 5 are the threads' own tokens over the 7 d window, their workers and reviewers included. `/lean-agent:budget stats` (or "full") is the old full dump (`lean_doctor stats`: by model, role, agent, thread, daily, rules, ledger); its window line now shows local times too, with the zone, and its "by thread" table names the desk "desk (and plain sessions)".

## What is using my budget: `lean_doctor summary` (1.0.47)

"What is using our budget, is it reviews or something else?" used to take the full `stats` dump (about 15 sections) and a hand count. `lean_doctor summary` (also `stats` with `name: summary`; the `/lean-agent:budget` skill tells the desk to use it) is **one ranked view of at most 14 lines**, computed by script from the ledger's rollup; the desk copies the first line (the ANSWER) and stops. Made-up numbers:

```
ANSWER (7 d): one thread uses 70%: t5 "Fix login flow" (184.5M of 263.5M tokens); desk 10%, reviewers 10% (inside the threads)
  t5 Fix login flow: 184.5M (70%) = main 120M, workers 40M, readers 5M, reviewers 19M; avg context 142k; 3,100 requests; 59k tokens/request; context grew 2.3x (60k to 140k)
  t9 Review round: 9M (3%) = ...                      (top 5 threads)
  desk (and plain sessions): 26M (10%) = main 26M, workers 0, readers 0, reviewers 0; avg context 40k; 900 requests; 29k tokens/request
  other (58 threads): 27M (10%); 1,100 requests       (the rest: the shares of the rows add up to exactly 100%)
reviewers in total: 26.7M (10%), triggered by: t5 18M, t9 6M, other 2.7M, unattributed 0.3M
PR 4321: 5 threads over 3 days, 32M (12%): t20, t21, t22, t23, t24
5 h window since 14:20, resets 19:20 (Europe/Copenhagen, CET): 8.4M tokens, 16% of the plan window: t5 ... 60% = main ... · desk ... · other (4 threads) ...
7 d = the last 7 UTC days to 2026-12-02: 263.5M tokens, 12,400 requests, 76% of the plan's 7 d window
```

Where each number comes from (usage tokens, weighted by `usageTokens`, the one weighting of `budget.weights`; never dollars):

- **Per thread and per kind** (main = the thread's own session, workers, readers, reviewers): the rollup's thread x kind dimension `tk` (`ledger.ts`, `tN|kind` per day), folded from the ledger rows, which carry the thread id of the session that made the request **and of its subagents**. So a reviewer's tokens are tied to the thread whose session spawned it; a reviewer row of the desk has no thread and is "unattributed". A day folded before 1.0.47 has no split: its threads show a total only, "(+X not split)", and the notes line says how many days (line 1 and the reviewers line then say "at least"; they age out of a 7 d view in a week; deleting `rollup.json` refolds everything).
- **Average context** = (input + cache read + cache write) per request of the thread's own session, the size of the prompt of an average request. **Tokens/request** = the thread's tokens / its requests (all kinds). **Context grew** is shown when the context at the end of the span is more than 1.5x the start: the ledger records no per-request context, so start and end are the average of the first and the last day that has at least 3 requests of the session (the 5 h window: the first and the last third of the window).
- **The desk row** is the desk and plain sessions (ledger `-`). **Other** is total minus the rows above it, so the shares add up to 100%. The reviewers line is a share OF the total, inside the thread rows (not an extra row).
- **PR / work item roll-up**: threads that share a PR (and project) or a work item are one task (a thread that continues another inherits both, so the chain is found by the references in `thread.json`); one line per task, top 3, **only when the total changes the ranking** (it passes a thread that was ahead of the task's biggest thread). `thread.json` is read for the 30 biggest threads only (the notes line says when more exist).
- **The 5 h window**: the ledger rows of the window (`usage.ts windowUsage`, a tail read), top 3 threads with their split, the desk and the rest; the percent is the engine's.

**The desk stays O(ms)**: the call reads the rollup (only the bytes the ledger grew by since the last read) and at most 30 `thread.json`; no folder listing, no process. A rollup that was never folded (a fresh install, a deleted `rollup.json`), is more than 1 MB of ledger behind, or whose ledger file moved (a monthly rotation) is **not** folded on the desk's path (the share tick skips it too): the call starts a background job (`usage summary`, `lean_doctor job jN`) that folds it and writes `~/.lean-agent/budget-summary.json`, and answers with the last snapshot and its age (or "no summary yet, ask again in a minute").

**The share warning** (`budget.threadShareWarnPct`, default 25, 0 = off): the budget tick (`budgettick.ts`, every minute, the check itself at most every 10 minutes) puts ONE desk notice per thread per day when an open or parked thread used that share of the last 7 days: "t5 used 70% of this week (184.5M), average context 142k, 59k tokens per request: restart it or split the task?". No automatic action. A week under 2M tokens never warns. The days a thread was told are in `~/.lean-agent/budget-share-warned.json`.

`lean_doctor stats` "by thread" has the same figures as an extra column (tokens per request, average context, "context grew"), its tail line carries the sum and share, and "window by thread" lists its tail too.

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

**Runner preference (1.0.50).** `workers.model`, `workers.effort`, `readers.model`, `readers.effort` (unset = the desk and thread choose, as before), and per job type (the brief's first line `job: lookup|run|edit|check`) `workers.modelByJob.<job>`, `workers.effortByJob.<job>`, `readers.modelByJob.<job>`, `readers.effortByJob.<job>`. A value is a ceiling the guard enforces on the Agent call (it refuses a call above it and names the call that is allowed; the call's input is never rewritten): `workers.model haiku` + `workers.effort low` is "haiku, sonnet only when needed". Escalation: a brief line `why-sonnet: <reason>` (stronger model) or `why-effort: <reason>` (more effort) lets the call through and is recorded in `runner-escalations.jsonl` and counted in `stats`. A preference never raises a call, never chooses opus (still the user's approval), and the 5h throttle is judged first. `lean_doctor stats` shows runners by model x effort (per agent type and in total, share of the window's weighted tokens) and the share a setting could move. `budget.weights` has no per-model factor: its factors are per token kind, so the stats give the real tokens per model.

**Old dollar keys** (`budget.daily`, `budget.threadDaily`, `dailyCapUsd.*`, `workerCapUsd`, `workerCaps`, `threads.softUsd`, `threads.hardUsd`, `review.askAboveUsd`, `review.maxUsd`) are no longer used and enforce nothing; `lean_config validate` says "no longer used: replaced by budget.windowTokens ..." and `lean_config unset <key>` removes them. Nothing is converted. The only dollar figure left is one optional line of `lean_doctor stats`, "estimated cost (API list prices)", behind `stats.showUsd` (off).

Desk reports: while the desk is idle, a thread's question or `done` / `blocked` report starts one desk turn (at most once a minute);
`{ "desk": { "autoRelay": false } }` in the same file turns that off, and reports then wait for your next message.

Doctor counts "the desk used N tokens on opus today" only from the moment lean-agent pinned the model (earlier use is a note), and shows
"opus is N% of usage tokens" as a FIX only while a thread is on opus now (then naming only those threads), otherwise as a note.
