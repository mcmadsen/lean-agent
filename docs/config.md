# Settings reference

Moved out of the [README](../README.md) (the text is unchanged). Every `config.json` setting and how `lean_config` reads and changes it. The table is generated from the registry in `hooks/configkeys.ts`. Index of all docs: [README.md](README.md).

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
| `desk.effort` | desk | low / medium / high | medium | desk restart | How much effort the desk session puts in (medium since 1.0.47; it was high). |
| `desk.blockAppModel` | desk | boolean | false | now | Refuse the app switching the desk to another model (default: it asks you first). |
| `desk.autoRelay` | desk | boolean | true | now | Hand a thread's report (and a pressed PR check's) to the desk at once, without waiting for your next message. |
| `desk.autoResume` | desk | boolean | true | now | Resume a thread blocked by the usage limit two minutes after the limit resets. |
| `desk.autoRestart` | desk | boolean | false | now | Opt in to the old automatic desk restart (past the limit, after an update). Off (default): nothing restarts the desk by itself, however far over its limit; press Restart desk. |
| `desk.baselineAsk` | desk | boolean | true | now | The desk folder's settings ask before any shell command, even without the plugin. Off: only Edit / Write / NotebookEdit stay denied; an ask the baseline added is removed, yours stays. |
| `desk.dotContinue` | desk | boolean | true | now | After a desk restart, a first message of just "." makes the new desk continue from the handover (read it, resume the open work, say in 3 lines what is open). |
| `desk.reportChars` | desk | number >= 0 | 400 | now | Characters of a thread report the desk gets (0 = the whole report). |
| `desk.contextLimit` | desk | number >= 10000 | 200000 | now | Warning level of the desk: past this many context tokens the pane says so; the desk goes on until Restart desk. At most 90% of the model window (the older deskTokens counts when unset). |
| `desk.autoRestartPerDay` | desk | number >= 1 <= 100 | 12 | now | Only used with desk.autoRestart true: automatic desk restarts allowed per 24 hours (and at most one every 30 minutes); past it only the Restart desk button. |
| `desk.connectors` | desk | boolean | false | desk restart | false: the desk keeps the claude.ai connectors switched off (their tool lists cost tokens on every request; threads use them). true: the desk settings do not switch them off. |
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
| `threads.remoteControl` | threads | auto / on | auto | next session | auto: threads start with remoteControlAtStartup false, whatever your own setting (no leftover rows in the app). on: new threads start with --remote-control (unconfirmed for background sessions). |
| `threads.effort` | threads | low / medium / high | medium | next session | How much effort new threads put in (medium; high when lean.orchestrate is off). |
| `threads.bootResume` | threads | boolean | true | now | Resume a thread a machine restart killed (failed, no process, last seen before the boot) by itself. Never one that reported, asked, errored on its own or was stopped. |
| `threads.bootResumePerHour` | threads | number >= 0 | 6 | now | Most automatic restart-resumes of one thread per hour (a crash loop cannot spin). |
| `threads.bootResumePerDay` | threads | number >= 0 | 24 | now | Most automatic restart-resumes of one thread per 24 hours. |
| `threads.bootResumeMax` | threads | number >= 1 | 6 | now | Running-thread cap for restart-resumes: a resume counts as running; over the cap the rest is queued. |
| `threads.autoRestart` | threads | boolean | true | now | Restart a thread by itself when its context is full (off: it stops and asks). |
| `threads.stopGraceMinutes` | threads | number >= 0 | 3 | now | Minutes after the stop record before a still-working thread is restarted anyway. |
| `threads.autoContinue` | threads | boolean | true | now | Continue a thread that ends its turn with "next: ..." (off: no automatic continue). |
| `threads.continueSeconds` | threads | number >= 1 | 20 | now | Seconds a "next: ..." turn waits before the continue message is sent. |
| `threads.keepGoing` | threads | boolean | true | now | Keep going is the standing order of every work thread (review threads excluded); a thread's own keep-going on / off wins. |
| `threads.endNudge` | threads | boolean | true | now | A turn that ends without lean_report (done, blocked, question) is nudged by script (once per ended turn, at most twice an hour) and, still unreported after idleAlertMinutes, raised to the desk. |
| `threads.requireReport` | threads | boolean | true | now | A thread whose brief asks for ONE action that ends its turn without lean_report is nudged at once with the whole report rule (a mod cannot refuse a Stop). |
| `threads.idleAlertMinutes` | threads | number >= 0 | 10 | now | Minutes a thread may be idle without a report before the desk gets one notice (0 = off). |
| `threads.softCheckpointTokens` | threads | number >= 20000 <= 400000 | none | next session | A work thread this big is told once to checkpoint at its next boundary (an idle one is checkpointed by script). Default: 80% of the effective thread limit (160000 of 200000). |
| `tasks.splitHintTokens` | threads | number >= 0 <= 10000000 | 60000 | now | The "split this task" hint appears only when the files a brief names add up to at least this many tokens (bytes / 4; logs, lock and build files not counted, 64 KB per file at most); 0 = no floor. |
| `workitems.afterPr` | threads | ask / off | ask | now | After a PR is opened the mod asks for one Approve to link it to the thread's work item and set it to Reviewing (off: never). |
| `workitems.reviewState` | threads | string | Reviewing | now | The state set on the thread's own Task or Bug after a PR opens, only when its type has it (else the closest review state of the type, or no state move). |
| `workitems.defaults` (sensitive) | threads | json | none | now | Per ADO project, fields added to a create: {"proj-a": {"area": "proj-a\\Team-A", "assignedTo": "me", "rules": [{"type": "Bug/Task", "iteration": "proj-a\\Current"}]}}. See docs/actions.md. |
| `workitems.mergedState` | threads | json | none | now | State asked for after the thread's PR merged: "Closed" or {"Bug": "Resolved", "*": "Done"}; else the first of Merged, Done, Closed, Resolved its type has. |
| `workitems.afterMerge` | threads | ask / off | ask | now | After the thread's PR merged (its PR check reads it completed) the mod asks once to move its own Task or Bug to the merged state (off: never). |
| `workitems.lookup` | threads | boolean | true | now | A request to create a work item reads your active assigned work items (read-only) to show the closest ones. |
| `threads.escalate` | threads | boolean | true | now | Restart a thread that ignored a message from the desk (off: ask you first). |
| `threads.recentTable` | threads | number >= 0 <= 8 | 5 | now | Rows of the desk's table of recently closed threads and their deliveries (at most 8 rows in all; 0 = open threads only). |
| `threads.recentTableMinutes` | threads | number >= 0 <= 10080 | 60 | now | Minutes a closed thread stays in the desk's table of recent threads and deliveries. |
| `threads.answerWaitSeconds` | threads | number >= 1 | 45 | now | Seconds a thread has to react to a message before it counts as ignored. |
| `threads.waitReminderMinutes` | threads | number >= 1 | 15 | now | Minutes an unanswered thread question waits before it comes back once. |
| `threads.approvalNoticeMinutes` | threads | number >= 1 | 2 | now | Minutes an approval (a model ask, a remote write) may stay open before the desk gets a notice that names it. |
| `threads.stuckMinutes` | threads | number >= 1 | 10 | now | Minutes an unread message may wait before the thread counts as stuck. |
| `threads.removeOld` | threads | boolean | true | now | Remove the superseded sessions of a thread (folder or worktree) from the app list after a restart (claude rm, no flag). |
| `threads.stallMinutes` | threads | number >= 1 | 10 | now | Minutes without a tool call or report before a working thread counts as stalled. |
| `threads.stallRestart` | threads | boolean | false | now | Restart a stalled thread automatically (default: only flag it). |
| `threads.restartOlder` | threads | ask / auto / off | ask | now | Threads on an older plugin than installed: ask = one "Restart N older threads" step (Health card, lean_doctor); auto = idle ones restart by themselves, once per version; off = only the row. |
| `worktrees.pruneMinDays` | threads | number >= 0 | 3 | now | Days a worktree must have been idle before the prune cleanup counts it as safe to remove (0 = no age rule). |
| `worktrees.pruneUnregistered` | threads | boolean | false | now | The prune cleanup also looks at linked worktrees of the repository that worktrees.json does not know (default: only registered ones). |
| `worktrees.warnGB` | threads | number >= 0 | 20 | now | Size in GB of ~/.lean-agent/worktrees above which the doctor and the Health card show one info line (0 = never). |
| `threads.firstTurnSeconds` | threads | number >= 10 | 90 | now | Seconds a restarted thread has to make its first model request or tool call before the mod kicks it once and then tells the desk. |
| `threads.cwd` | threads | folder / worktree | folder | next session | Where a new thread starts: folder (its thread folder) or worktree (inside its own git worktree, so Claude Desktop shows its files; the repo's CLAUDE.md, skills, hooks, MCP and settings stay unloaded). |
| `threads.worktreeBase` | threads | home / repo | home | next session | Where a threads.cwd worktree is made: home (~/.lean-agent/worktrees/<project>/<branch>) or repo (<project folder>/.claude/worktrees/<branch>, where Claude Desktop's own worktrees live). |
| `hooks.worktreeCreated` (sensitive) | threads | json | none | now | Per project, an ADOPTED lean_script run after a worktree is made: {"proj-a": "wt-setup"}. Gets --worktree <dir>; last line SUMMARY: OK/FAILED. Asked at the desk once per version. |
| `hooks.worktreeCreatedTimeoutMin` | threads | number >= 1 <= 120 | 10 | now | Minutes the worktree setup script (hooks.worktreeCreated) may run before it is killed and counted as FAILED (1 to 120). |
| `hooks.worktreeCreatedEnv` (sensitive) | threads | json | none | now | Variables the setup script gets besides HOME, LANG, TZ: {"NAME": "value"}; PATH replaces the default one ("$PATH" in it keeps that). The session environment is never passed. |
| `threads.skills` | threads | lean / all | lean | next session | Skills a thread lists: lean (lean-agent's only) or all. |
| `threads.liteSetup` | threads | boolean | true | next session | A thread started as haiku / low with a one-step brief gets a lite first request: no review, PR, work item or memory guide lines, rarely used tools behind ToolSearch. |
| `threads.connectors` | threads | auto / on / off | auto | next session | claude.ai connectors in threads. auto: only a thread that asks for one (profile mcp, needs, allow-mcp) has them; on: every thread; off: none. Their tool lists cost tokens on every request. |
| `threads.mirrorMcp` | threads | boolean | true | next session | Show a thread the MCP server a project configured only for its own folder (local scope, .mcp.json) when its profile, needs or allow-mcp ask for it. Literal secrets are never copied. |
| `threadTokens` | threads | number >= 10000 | 200000 | now | A thread restarts itself when its context passes this many tokens (at most 90% of the model window once known: 180000 on 200k). Higher = a bigger cached context re-read each turn. |
| `threadWarnTokens` | threads | number >= 10000 | none | now | A thread is told to wrap up when its context passes this many tokens (default: the soft checkpoint size, 80% of the effective limit, at most 83%). |
| `threadToolResultChars` | threads | number >= 2000 (0 = off) | 8000 | now | Largest tool result a thread keeps whole, in characters (0 = no cut). |
| `attribution` | threads | boolean | false | next session | Let threads add Claude attribution lines to commits and pull requests. |
| `ado.waitMinutes` | threads | number >= 1 <= 9 | 8 | now | Minutes one wait of the Azure DevOps helpers (skill ado) lasts before it answers still pending with what is done and not. |
| `ado.waitMaxMinutes` | threads | number >= 1 <= 9 | 9 | now | Hard cap in minutes of one wait of the Azure DevOps helpers, --minutes included (at most 9: lean_run stops a command at 10). |
| `workers.model` | workers | haiku / sonnet | none | now | Strongest model workers may run on: a call above it is refused (a brief line "why-sonnet: <reason>" lets one through, recorded). Never opus. Unset: the desk and thread choose. |
| `workers.effort` | workers | low / medium / high | none | now | Highest effort workers may run at: a call above it is refused (a brief line "why-effort: <reason>" lets one through, recorded). Unset: the agent's own effort. |
| `workers.modelByJob.lookup` | workers | haiku / sonnet | none | now | Like workers.model, for briefs whose first line is "job: lookup" (wins over workers.model). |
| `workers.effortByJob.lookup` | workers | low / medium / high | none | now | Like workers.effort, for briefs whose first line is "job: lookup" (wins over workers.effort). |
| `workers.modelByJob.run` | workers | haiku / sonnet | none | now | Like workers.model, for briefs whose first line is "job: run" (wins over workers.model). |
| `workers.effortByJob.run` | workers | low / medium / high | none | now | Like workers.effort, for briefs whose first line is "job: run" (wins over workers.effort). |
| `workers.modelByJob.edit` | workers | haiku / sonnet | none | now | Like workers.model, for briefs whose first line is "job: edit" (wins over workers.model). |
| `workers.effortByJob.edit` | workers | low / medium / high | none | now | Like workers.effort, for briefs whose first line is "job: edit" (wins over workers.effort). |
| `workers.modelByJob.check` | workers | haiku / sonnet | none | now | Like workers.model, for briefs whose first line is "job: check" (wins over workers.model). |
| `workers.effortByJob.check` | workers | low / medium / high | none | now | Like workers.effort, for briefs whose first line is "job: check" (wins over workers.effort). |
| `readers.model` | workers | haiku / sonnet | none | now | Strongest model readers may run on: a call above it is refused (a brief line "why-sonnet: <reason>" lets one through, recorded). Never opus. Unset: the desk and thread choose. |
| `readers.effort` | workers | low / medium / high | none | now | Highest effort readers may run at: a call above it is refused (a brief line "why-effort: <reason>" lets one through, recorded). Unset: the agent's own effort. |
| `readers.modelByJob.lookup` | workers | haiku / sonnet | none | now | Like readers.model, for briefs whose first line is "job: lookup" (wins over readers.model). |
| `readers.effortByJob.lookup` | workers | low / medium / high | none | now | Like readers.effort, for briefs whose first line is "job: lookup" (wins over readers.effort). |
| `readers.modelByJob.run` | workers | haiku / sonnet | none | now | Like readers.model, for briefs whose first line is "job: run" (wins over readers.model). |
| `readers.effortByJob.run` | workers | low / medium / high | none | now | Like readers.effort, for briefs whose first line is "job: run" (wins over readers.effort). |
| `readers.modelByJob.edit` | workers | haiku / sonnet | none | now | Like readers.model, for briefs whose first line is "job: edit" (wins over readers.model). |
| `readers.effortByJob.edit` | workers | low / medium / high | none | now | Like readers.effort, for briefs whose first line is "job: edit" (wins over readers.effort). |
| `readers.modelByJob.check` | workers | haiku / sonnet | none | now | Like readers.model, for briefs whose first line is "job: check" (wins over readers.model). |
| `readers.effortByJob.check` | workers | low / medium / high | none | now | Like readers.effort, for briefs whose first line is "job: check" (wins over readers.effort). |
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
| `review.model` | review | string | auto | now | Model of the reviewer (auto picks by the risk of the change; opus or fable need your approval at the desk). A review you ask for ("on fable at xhigh") beats it for that one review. |
| `review.effort` | review | low / medium / high / xhigh / max / auto | auto | now | Effort of the reviewer (auto: medium for a small light-risk change, else high; a push-bound review is high at least; xhigh/max count as high). An asked review beats it once. |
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
| `review.security` (sensitive) | review | auto / on / off | auto | now | Security pass of a review (a checklist for the reviewer): auto = when the change touches auth, routes, permissions, crypto or gateway config; on = every review; off = never. |
| `review.lessonsFallback` | review | number >= 0 <= 6 | 2 | now | General review lessons offered per topic when nothing else matches it (at most 6 in all; 0 = off). |
| `review.typeCheck` (sensitive) | review | json | none | now | A green review needs the type check / build prepare names passing on the reviewed sha; {"proj-a": false} turns that off for proj-a ("*": every project). |
| `review.degraded` (sensitive) | review | ask / rereview | ask | now | A green review that ran weaker than planned (model, effort, fewer passes): ask = the push question says so and needs your extra choice; rereview = never pushed, review again. |
| `review.prChecks` | review | json | none | now | Review-side PR checks: false turns all off, or {"severity": false, "size": false} single ones. |
| `rulesPr.minSessions` | review | number >= 1 | 3 | now | Sessions a learned rule must have loaded in before it is proposed upstream. |
| `rulesPr.minDays` | review | number >= 1 | 7 | now | Days a learned rule must have been in use before it is proposed upstream. |
| `rulesPr.minGaps` | review | number >= 1 | 2 | now | Reports of a missing piece of context before it is proposed as a rule. |
| `rulesPr.windowDays` | review | number >= 1 | 90 | now | Days back that rule loads and reports are counted. |
| `threads.softTokens` | budget | number >= 0 <= 1000000000000 | none | now | Optional per-thread budget in usage tokens (its own sessions only): a nudge at 80%, a desk notice at 100%, the thread goes on (none by default; 0 = none; lean_thread budget tN overrides). |
| `threads.hardTokens` | budget | number >= 0 <= 1000000000000 | none | now | Optional per-thread hard cap in usage tokens (its own sessions only): the thread is told to report and stop, its new Agent calls are refused (none by default; 0 = none). |
| `schedule.threadTokens` | budget | number >= 20000 <= 20000000 | 300000 | now | Usage tokens one run of a scheduled thread may spend before it is stopped (parked); the desk notice says the cap was hit. |
| `budget.windowTokens` | budget | number >= 1 <= 1000000000000 | none | now | Optional cap in usage tokens per current 5 h window: at it all new work is held until the window resets (none by default; the window.* percentages are the main control). |
| `budget.allTimeTokens` | budget | number >= 1 <= 1000000000000 | none | now | Optional cap in usage tokens since budget.since: at it all new work is held until you raise it or start again (none by default). |
| `budget.since` | budget | string | none | now | Where the all-time usage starts: a day (2026-11-25) or a moment; "today" starts again now (default: the first usage lean-agent has). |
| `budget.threadShareWarnPct` | budget | number >= 0 <= 100 | 25 | now | One desk notice a day per thread when it used this percent of the last 7 days' usage tokens (with its average context); no automatic action (0 = off). |
| `budget.weights` | budget | json | none | now | The factors of a usage token: {"input": 1, "cacheWrite": 1.25, "cacheRead": 0.1, "output": 5} (a missing factor keeps its default). |
| `window.throttleAbove` | budget | number >= 1 <= 100 | 70 | now | Percent of the 5 h window above which new agents run on haiku and low-priority threads wait (100 = off). |
| `window.blockAbove` | budget | number >= 1 <= 100 | 92 | now | Percent of the 5 h window above which no new thread or reviewer starts (priority urgent excepted). |
| `window.capFiveHourPct` | budget | number >= 1 <= 100 | none | now | Your own cap in percent of the 5 h window: at it all new work is held until the window resets (none by default). |
| `window.capWeeklyPct` | budget | number >= 1 <= 100 | none | now | Your own cap in percent of the 7 day window: at it no new thread, agent or reviewer starts (priority urgent excepted) and running threads checkpoint once (none by default). |
| `window.holdAbove` | budget | number >= 1 <= 100 | 85 | now | Percent of the usage window above which starting a thread warns and holds. |
| `pane.theme` | pane | on / off | off | desk restart | Give the app lean-agent's own look (on) or leave it alone (off). |
| `pane.sort` | pane | thread / active / needs / usage / name | thread | now | How the desk pane orders its sessions: thread (number, t90 before t89), active (last activity), needs (waiting first), usage (most tokens; "cost" is the old name) or name. The sort chips set it. |
| `pane.sortDir` | pane | auto / asc / desc | auto | now | The direction of that order: auto (thread, active, needs and usage newest / highest first, name A to Z), asc or desc. The direction chip sets it. |
| `pane.maxSessions` | pane | number >= 5 <= 500 | 30 | now | Sessions the desk pane lists before one "show more" row (a session with an unread message or something waiting for you is always listed). |
| `pane.foldAll` | pane | boolean | true | now | Every card of the desk pane starts folded, a session that is waiting too (true); false unfolds a session card with a decision to take (Approve / Deny, a held send) by itself. |
| `pane.healthOpen` | pane | boolean | false | now | Start the pane's Health card (findings, fixes, standing approvals) unfolded (true); by default it starts folded and is highlighted when something needs a fix. |
| `pane.myPrs` | pane | boolean | true | now | My open PRs lists your own open PRs from the forge, read only when you press Check PRs (true); false lists only the PRs of your threads. |
| `pane.myPrsMax` | pane | number >= 1 <= 50 | 20 | now | At most this many of your open PRs are read by one Check PRs (the rest are counted as more). |
| `feedback.destination` | feedback | local / folder / github / folder+github | local | now | Where the feedback export goes: local, folder, github or folder+github. |
| `feedback.folder` | feedback | path | none | now | Folder the feedback export is copied to (for folder and folder+github), e.g. ~/Downloads. |
| `memory.maxPerScope` | memory | number >= 1 | 40 | now | Items a desk, always or project memory scope may hold (40). Set here, it applies to every scope; a full scope asks you: retire one, raise this, or do not save. |
| `memory.maxPerThread` | memory | number >= 1 | 12 | now | Items a thread or task memory scope may hold (12); overrides memory.maxPerScope for those. A full scope asks you: retire one, raise this, or do not save. |
| `memory.indexTokens` | memory | number >= 50 | 800 | now | Token budget of the standing-orders list every session starts with (the lowest-ranked lines are dropped); 800 holds about 40 typical orders. |
| `memory.relevantTokens` | memory | number >= 50 | 300 | now | Token budget of the one memory reminder line (at most 3 items) a session gets when it matters. |
| `memory.autoCapture` | memory | boolean | true | now | Store typed "remember / always / never / from now on" and repeated corrections by script (off: only /lean-agent:remember and the tools). |
| `branches.check` | safety | off / warn / ask | off | now | Branch-name rule (default off): off; warn (a ready-to-push report and the push say so); ask (the push also waits for one question: rename first / push as is / stop). An open PR only warns. |
| `branches.pattern` | safety | string | <type>/<id>-<slug> | now | Branch name shape with <type> (branches.types), <id> (work item id) and <slug>: create the work item first, then name the branch from it. |
| `branches.types` | safety | list | ["feature","bugfix","hotfix"] | now | The type prefixes a branch name may start with. |
| `branches.requireId` | safety | boolean | true | now | The branch name must carry a work item id (off: the id part is optional). |
| `workitems.onlyOwn` (sensitive) | safety | boolean | true | now | Link and move only a work item assigned to you for a PR you created (off: any work item the thread has). |
| `schedule.env` (sensitive) | safety | json | none | now | Variables of a scheduled script, per schedule: {"<name>": {"VAR": "value"}}; PATH replaces the default ("$PATH" keeps it), HOME, LANG, TZ stay; nothing of the session is passed. |
| `jobs.node` (sensitive) | safety | path | none | now | Absolute path of the node binary the background jobs and the schedule runner start (22.6 or newer). Unset: the first new-enough node of the PATH, nvm, Homebrew (docs/jobs.md). |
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
| `actions.approvalFullText` (sensitive) | safety | boolean | false | now | Show the whole text of a PR update in the approval question. Off: a header and the changed sections only; the full text is in a file the question names. The whole text is signed and sent either way. |
| `actions.maxPending` (sensitive) | safety | number >= 1 <= 30 | 10 | now | Requests one thread may have waiting for your decision at a time (1 to 30; was 5 before 1.0.38). The refusal says how many wait and suggests one batch. |
| `actions.batchWorkItems` (sensitive) | safety | number >= 1 <= 60 | 30 | now | Work item writes (update, comment, create) one batch may hold, for several work items of ONE organisation and project: one approval for the list (1 to 60). A batch of PR comments keeps 60. |
| `prs.checkText` | safety | off / warn / ask | warn | now | PR text check before a push or a description update: work item mention syntax, no parent story, required lines. off / warn (default) / ask (also holds the push for one desk question). |
| `prs.requiredText` | safety | list | [] | now | Lines every PR description must hold, with {workItem} and {source} placeholders (e.g. "Report: {source}"). Drafted into the PR text and checked before push; a missing one is a warning. |
| `pr.checks` (sensitive) | safety | json | none | now | PR checks when a thread opens or pushes a PR: false turns all off, or {"guide": false, "size": false, "draft": false, "secrets": false, "force": false} single ones. |
| `actions.holdSeconds` (sensitive) | safety | number >= 5 <= 600 | 30 | now | Seconds a covered reply or comment is held before it is sent (5 to 600): the desk can cancel it with a reason or extend it once. A hand-written 0 still means no window. |
| `ado.extraFields` (sensitive) | safety | list | [] | now | Custom field reference names (Custom.ProductArea) a work item create/update may set; Custom.* prefix = your explicit choice. Empty: refused. System and read-only fields never. |
| `ado.textRules` (sensitive) | safety | warn / convert / off | warn | now | Azure DevOps text check: warn lists #id, !id, @name findings and links bare hashes in PR comments and descriptions; convert also fixes a known PR #id and links other hashes; off. Not GitHub. |
| `actions.ownPrDefault` (sensitive) | safety | boolean | true | now | A thread owns the pull request it opens: its replies go out without a question. |
| `actions.ownPrMaxPerDay` (sensitive) | safety | number >= 1 <= 1000 | 20 | now | Pull requests a thread may take as its own per day. |
| `actions.ownWorkItemStates` (sensitive) | safety | list | ["Reviewing","Active","In Progress","Resolved"] | now | Work item states a thread may move its own work item to. |
| `actions.maxWritesPerGrant` (sensitive) | safety | number >= 1 <= 1000 | 40 | now | Writes one approval in advance (allow) covers. |
| `actions.approveAllMax` (sensitive) | safety | number >= 1 <= 1000 | 100 | now | Writes one approve-all window (/lean-agent:approve-all <minutes>) sends without a question; after that the desk asks again. Read when the window starts. |
| `actions.standing` (sensitive) | safety | json | [] | now | Standing approvals: a list of {project, kinds, statuses} that need no question. |
| `private` (sensitive) | safety | on / off | on | now | Private projects: on keeps them hidden from lists, off shows them. |
| `tools.plain.drop` | other | list | [] | next session | Tool names (globs allowed) taken away from plain sessions that are not the desk or a thread. |
| `selftest.auto` | other | boolean | true | now | Run the runtime selftest once by itself after an update (2 minutes after the first desk start of a new version, desk idle). A failure is one notice. Off: type "run the selftest". |
| `schedule.timeoutMinutes` | other | number >= 1 <= 600 | 10 | now | Minutes a scheduled script may run before it is killed (docs/schedule.md); a run that was killed counts as failed. |
| `schedule.threadMinutes` | other | number >= 1 <= 1440 | 60 | now | Minutes a scheduled thread may take before it is stopped (parked) and the run counts as failed. |
| `jobs.maxMinutes` | other | number >= 1 | 15 | now | Minutes a background job (worktree analysis, prune, cleanup, selftest, export) may run before it stops itself; what it found stays in its partial results (docs/jobs.md). |
| `heavy.deadlineSeconds` | other | number >= 1 | 20 | now | Seconds a step that still runs in a desk tool call (the stale-entry look of fix, lean_worktree list) may ask git before it reports "partial: N of M". |
| `selftest.threadProbe` | other | boolean | true | now | The selftest starts ONE throw-away thread (haiku, low) once per version to prove threads see their MCP servers and connectors. Off: skipped (the only part that costs tokens). |
| `selftest.probeMaxTokens` | other | number >= 1000 | 40000 | now | Usage tokens the selftest probe thread may use before it is stopped (FAIL-COST); at least 1000. Not set: 40000, or 80000 when the probe probes a connector (docs/selftest.md). |
| `selftest.mcp` | other | list | [] | now | MCP server / connector names the selftest probe checks in a thread besides the ones in the projects' profiles. |
| `cleanup.auto` (sensitive) | other | true / ask / false | true | now | The automatic cleanup of ~/.lean-agent, one pass a day: true = removes what the cleanup.* rules say (the first pass only lists); ask = lists and waits for "cleanup now"; false = off. |
| `cleanup.ask` | other | boolean | true | now | Ask once a day, when the desk is quiet and something is found, whether to clean up memory, worktrees, branches, finished threads (false = never asks). |
| `cleanup.askDays` | other | number >= 1 <= 30 | 1 | now | Days between two cleanup questions (1 = daily; "Not today" is respected until tomorrow either way). |
| `cleanup.worktreeDays` (sensitive) | other | number >= 0 | 7 | now | Days a worktree (or an orphan folder) that the prune analysis finds safe must have been idle before the cleanup removes it (branches are never deleted; 0 = never). |
| `cleanup.depsDays` (sensitive) | other | number >= 0 | 14 | now | Days a kept worktree (open thread, unmerged branch) must have been idle before the cleanup removes only its node_modules, build output and virtual environments (0 = never). |
| `cleanup.logDays` (sensitive) | other | number >= 0 | 30 | now | Days after which a file in ~/.lean-agent/logs is removed (0 = never). |
| `cleanup.logMaxMB` (sensitive) | other | number >= 0 | 20 | now | A log file over this many MB that was not written for a day is cut to its newest half (0 = never). |
| `cleanup.scratchDays` (sensitive) | other | number >= 0 | 30 | now | Days after its thread closed that a thread's scratch folder goes, and the age of the review scratch repositories in ~/.lean-agent/scratch (0 = never; open threads' scratch is never touched). |
| `cleanup.workDays` (sensitive) | other | number >= 0 | 30 | now | Days after which an entry of the old ~/.lean-agent/work folder (0.45 per-run folders, nothing writes it now) is removed (0 = never). |
| `cleanup.benchDays` (sensitive) | other | number >= 0 | 30 | now | Days after which an entry of ~/.lean-agent/bench (nothing writes it now) is removed (0 = never). |
| `cleanup.runsDays` (sensitive) | other | number >= 0 | 14 | now | Days after which a saved test / build log in ~/.lean-agent/runs (lean_run) is removed (0 = never). |
| `cleanup.toolsDays` (sensitive) | other | number >= 0 | 60 | now | Days after which an entry of ~/.lean-agent/tools (nothing writes it now) that nobody touched is removed (0 = never). |
| `cleanup.outputDays` (sensitive) | other | number >= 0 | 7 | now | Days after which a saved full tool output in ~/.lean-agent/output is removed (the writer prunes at 7 days only when it saves; 0 = never). |
| `cleanup.backupDays` (sensitive) | other | number >= 0 | 14 | now | Days after which a ~/.lean-agent/cleanup-backup-* folder (left by an earlier manual cleanup) is removed (0 = never). |
| `cleanup.ledgerArchiveDays` (sensitive) | other | number >= 0 | 30 | now | Days after which an old ledger file (ledger-legacy.jsonl, a past month) that the rollup has fully counted is compressed to .gz; the cost history is never deleted (0 = never). |
| `cleanup.mapsDays` (sensitive) | other | number >= 0 | 30 | now | Days after which an entry of the regenerable ~/.lean-agent/maps cache is removed (0 = never). |
| `cleanup.threadsClosedDays` (sensitive) | other | number >= 0 | 60 | now | Days after a thread closed that its temporary files (.tmp-*, .lock, tmp/) are removed; thread.json, the inbox with the reports, notes and the handover are always kept (0 = never). |
| `scripts.ruleChars` | other | number >= 0 <= 1200 | 500 | now | Characters adopted scripts' rule lines may add to the project rule (_project) above its 600; past it the least used lines are dropped (lean_rules check names them). 0 to 1200. |
| `scripts.pinned` | other | list | [] | now | Adopted script names (a project's or global) whose rule line is kept first, before the most used ones; the size cap (scripts.ruleChars) still holds. |
| `stats.showUsd` | other | boolean | false | now | Add one line to lean_doctor stats with the estimated cost at API list prices (off: tokens only). |
| `deliver.keepBackup` | other | boolean | true | now | When deliver overwrites a file at your word, keep the old one next to it as <name>.bak (false: no copy). |
| `toolResultChars` | other | number >= 2000 (0 = off) | 20000 | now | Largest tool result kept whole, in characters (0 = no cut). |
| `refusals.repeat` | other | number >= 2 | 3 | now | How often one refusal pattern repeats before the doctor names it. |
<!-- config-table:end -->

The table is generated from the registry by `node scripts/config-table.mjs` (`--write` puts it between the markers above); `node scripts/config-table.mjs --check`, run by `hooks/skills-contract.test.sh`, fails when the hooks read a key the registry lacks, an entry has no one-line description, or this table differs from the registry, so the table cannot drift. Add a key to `hooks/configkeys.ts` when you add a reader.
