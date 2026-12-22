# lean-agent docs

The [README](../README.md) is the front page: what lean-agent is, install, upgrade, use, skills, workers and the privacy rules. Everything long lives here, one file per topic. The text of the topic pages was moved out of the README as it was (nothing rewritten), so older notes and messages that say "see README, section X" are found in the table at the end of this page.

| Page | What is in it |
|---|---|
| [Settings reference](config.md) | Every `config.json` setting (generated table) and how `lean_config` changes it |
| [The desk pane](pane.md) | Header, Health, Sessions, the session's own pane, notifications, dismiss, the optional look |
| [Schedules](schedule.md) | Run an adopted script, or a recurring thread, on a schedule: `--daily HH:MM`, missed runs, the desk's Approve, minimal environment, run logs, notices |
| [Worktree setup step](worktree-setup.md) | `hooks.worktreeCreated`: an adopted script run after a worktree is made, its contract and a pnpm example; rules PRs are drafts without a work item |
| [Azure DevOps helpers](ado-helpers.md) | Built-in reads for threads (skill `ado`): a PR's review threads in full, wait for builds, wait for a PR to merge; bounded waits, the thread's own project only |
| [Approvals and typed actions](actions.md) | A denied action, remote writes through the desk, PR replies, forge reads, Azure DevOps PR writes |
| [Approve-all for x minutes](approve-all.md) | `/lean-agent:approve-all`: what is sent without a question for that time, what is still asked, the risk, stopping it |
| [Reviews, pull requests and the push gate](review.md) | The review record and push gate, changed-code-only reviews, PR guidelines and votes, inline review comments |
| [Threads: restarts, waiting and messages](threads.md) | The desk restart, the checkpoint restart, waiting threads, large PRs by area, message delivery, stopping threads |
| [Context size](context.md) | Context limits, keep mode, what a restarted thread receives |
| [Memory](memory.md) | Remembering without bloating context; the store that carries a session over |
| [Budget, window and cost](budget.md) | Usage-token budgets, the 5 h / 7 d window, fewer turns, cheaper roles |
| [A thread's first request](first-request.md) | What the first request of a thread is made of (the table by part and attachment), the trims, the ceilings, how to read your own thread |
| [Worktrees](worktrees.md) | Cleaning up worktrees: prune |
| [Thread permissions](thread-permissions.md) | Why a thread must never sit on a permission prompt: the allow table (hooks/threadallow.ts), what the engine does with allow / deny rules in auto mode, the card for a wait that still happens, existing threads |
| [Background jobs](jobs.md) | The desk starts heavy steps as detached jobs (worktree analysis, prune, cleanup, selftest, export): files, commands, limits |
| [Timers and what the desk may spend](timers.md) | Every timer with its cost class and measured cost, the pane view, the tool actions; the spec that guards them |
| [Where the space goes under ~/.lean-agent](worktree-space.md) | Orphan worktree folders, what `lean_doctor worktrees` measures and what it never touches, `worktrees.warnGB` |
| [Automatic cleanup of ~/.lean-agent](cleanup.md) | The daily cleanup: what is removed after how many days, what is protected, the first pass that only lists, the log, undo |
| [MCP servers and claude.ai connectors](mcp.md) | Why a plain session sees a server and the desk or a thread does not; connectors in threads, the project-local mirror, `lean_doctor mcp` |
| [Deliver and feedback export](deliver-feedback.md) | Files for your folders; where the feedback export goes |
| [Doctor: MCP servers that need a variable](doctor.md) | `lean_doctor mcp-env` |
| [Troubleshooting](troubleshooting.md) | Refusals, stuck threads, and other trouble with the fix |
| [State files](state-files.md) | What is under `~/.lean-agent` |
| [Per-version notes](versions.md) | 1.0.35 and 1.0.36 notes that belong to no topic page |
| [If the desk tools are missing](desk-tools-missing.md) | The verdict table of `scripts/diagnose.mjs`, `/lean-agent:status` and `/lean-agent:pane`, the `MOD-*` verdicts |
| [The desk loses all lean-agent tools in the app](desk-tools-lost-in-the-app.md) | The app removes the plugin's server in a running desk session: what was seen, what the desk guide now does, what to type |
| [Usage-limit resume](usage-limit-resume.md) | The spec of resuming a thread stopped by the usage limit |
| [Restart resume](boot-resume.md) | Resuming threads a machine restart killed |
| [Design notes 1.0](design-1.0.md) | Why 1.0 is pure Claude Code: skills, subagents, a mod and plain state files |
| [Pane design brief](live-map-design-brief.md) | The designer brief for the pane |
| [Development](development.md) | Tests, the generated config table, the link check, the README size rule |
| [Capabilities that must keep working](capabilities.md) | The registry of what the user relies on with its checks, the table of what the mod removes from a session, how a capability is added or removed |
| [Release process](release.md) | `node scripts/release-check.mjs`, what each item checks, the capability review, the change size warning |

## Where the old README sections went

Every heading that left the README, with its page. The headings keep their level inside the page.

| README section (until 1.0.38) | Page |
|---|---|
| [Settings (lean_config)](config.md#settings-lean_config) | config.md |
| [The pane](pane.md#the-pane) | pane.md |
| [The pane (1.0.30)](pane.md#the-pane-1030) | pane.md |
| [The pane overview (1.0.32, cards only since 1.0.33)](pane.md#the-pane-overview-1032-cards-only-since-1033) | pane.md |
| ↳ [The PR on a card, and Check PR (1.0.48)](pane.md#the-pr-on-a-card-and-check-pr-1048) | pane.md |
| ↳ [Approvals of a thread's denied action](actions.md#approvals-of-a-threads-denied-action) | actions.md |
| ↳ [When Claude Code's permission check denies a worker (no prompt exists)](actions.md#when-claude-codes-permission-check-denies-a-worker-no-prompt-exists) | actions.md |
| ↳ [Remote writes go through the desk (typed actions)](actions.md#remote-writes-go-through-the-desk-typed-actions) | actions.md |
| ↳ [Replying to and resolving PR threads without a block](actions.md#replying-to-and-resolving-pr-threads-without-a-block) | actions.md |
| ↳ [Reading a forge](actions.md#reading-a-forge) | actions.md |
| ↳ [Why a thread gets blocked (measured)](actions.md#why-a-thread-gets-blocked-measured) | actions.md |
| ↳ [Allowing a thread's remote writes: what counts as your yes](actions.md#allowing-a-threads-remote-writes-what-counts-as-your-yes) | actions.md |
| ↳ [Review writes on an Azure DevOps PR (1.0.29)](actions.md#review-writes-on-an-azure-devops-pr-1029) | actions.md |
| ↳ [Inline review comments](review.md#inline-review-comments) | review.md |
| [Reviews and the push gate](review.md#reviews-and-the-push-gate) | review.md |
| [Reviews cover only changed code (1.0.31)](review.md#reviews-cover-only-changed-code-1031) | review.md |
| [Pull request guidelines and review votes (1.0.31)](review.md#pull-request-guidelines-and-review-votes-1031) | review.md |
| ↳ [Work items and PRs belong to the task (1.0.31)](review.md#work-items-and-prs-belong-to-the-task-1031) | review.md |
| ↳ [The desk restart: your click (automatic only if you opt in)](threads.md#the-desk-restart-your-click-automatic-only-if-you-opt-in) | threads.md |
| ↳ [A thread restarts itself near its context cap (checkpoint)](threads.md#a-thread-restarts-itself-near-its-context-cap-checkpoint) | threads.md |
| [A thread that waits is never lost; a large PR is reviewed by area (1.0.29)](threads.md#a-thread-that-waits-is-never-lost-a-large-pr-is-reviewed-by-area-1029) | threads.md |
| ↳ [Messages to a thread: direct delivery, verified, restarted by script](threads.md#messages-to-a-thread-direct-delivery-verified-restarted-by-script) | threads.md |
| ↳ [Threads that stop, keep going, and hold before they send](threads.md#threads-that-stop-keep-going-and-hold-before-they-send) | threads.md |
| [Context size](context.md#context-size) | context.md |
| ↳ [Thread context limit and keep mode](context.md#thread-context-limit-and-keep-mode) | context.md |
| ↳ [Where a thread's context goes, and keeping it small](context.md#where-a-threads-context-goes-and-keeping-it-small) | context.md |
| ↳ [Keeping the desk's conversation small](context.md#keeping-the-desks-conversation-small) | context.md |
| ↳ [What a restarted thread receives](context.md#what-a-restarted-thread-receives) | context.md |
| ↳ [What fills a thread's context, and how little a restart needs](context.md#what-fills-a-threads-context-and-how-little-a-restart-needs) | context.md |
| [Memory: remember this without bloating context (1.0.31)](memory.md#memory-remember-this-without-bloating-context-1031) | memory.md |
| [The store is the memory](memory.md#the-store-is-the-memory) | memory.md |
| [Budget and window awareness (1.0.31)](budget.md#budget-and-window-awareness-1031) | budget.md |
| [Fewer turns, cheaper roles, visible cost (1.0.27)](budget.md#fewer-turns-cheaper-roles-visible-cost-1027) | budget.md |
| ↳ [Mechanical work moved from models to scripts (1.0.35)](budget.md#mechanical-work-moved-from-models-to-scripts-1035) | budget.md |
| ↳ [Savings](budget.md#savings) | budget.md |
| [Budgets: usage tokens (1.0.33)](budget.md#budgets-usage-tokens-1033) | budget.md |
| ↳ [Cleaning up worktrees: prune (1.0.37)](worktrees.md#cleaning-up-worktrees-prune-1037) | worktrees.md |
| ↳ [Files for your folders: `lean_thread deliver`](deliver-feedback.md#files-for-your-folders-lean_thread-deliver) | deliver-feedback.md |
| ↳ [Where the feedback export goes](deliver-feedback.md#where-the-feedback-export-goes) | deliver-feedback.md |
| [MCP servers that need a variable (e.g. a site/domain)](doctor.md#mcp-servers-that-need-a-variable-eg-a-sitedomain) | doctor.md |
| [Troubleshooting](troubleshooting.md#troubleshooting) | troubleshooting.md |
| [State files](state-files.md#state-files) | state-files.md |
| [1.0.36 fixes](versions.md#1036-fixes) | versions.md |
| [1.0.35 follow-ups](versions.md#1035-follow-ups) | versions.md |

## Fourth-level headings that moved

| Heading | Page |
|---|---|
| [Standing approval for status changes (never for text)](actions.md#standing-approval-for-status-changes-never-for-text) | actions.md |
| [Approvals: in advance or by question](actions.md#approvals-in-advance-or-by-question) | actions.md |
| [Approvals: exact labels, reason codes and how a request ends (1.0.31)](actions.md#approvals-exact-labels-reason-codes-and-how-a-request-ends-1031) | actions.md |
| [Where to type it](actions.md#where-to-type-it) | actions.md |
| [More fields of an Azure DevOps inline comment, and the `pr-changes` read](review.md#more-fields-of-an-azure-devops-inline-comment-and-the-pr-changes-read) | review.md |
| [A later prepare replaces the earlier one (review threads)](review.md#a-later-prepare-replaces-the-earlier-one-review-threads) | review.md |
| [Message states, unread escalation, idle alert (1.0.31)](threads.md#message-states-unread-escalation-idle-alert-1031) | threads.md |
