# Approve-all for x minutes

`/lean-agent:approve-all 30`, typed in the desk, lets the threads' **routine remote writes** go out for 30 minutes without a question. Afterwards every write is asked again. Index of all docs: [README.md](README.md).

| Type in the desk | Effect |
|---|---|
| `/lean-agent:approve-all 30` | on for 30 minutes from now (1 to 480; a longer time is cut to 480 and the answer says so). Typed again while it is on: a new window from now |
| `/lean-agent:approve-all off` | off at once, with the list of what was sent |
| `/lean-agent:approve-all` | the status |

## What is covered

The list is an allow-list in `hooks/approveall.ts` (`KIND_CLASS`): a kind that is not marked covered is asked, and a spec fails when a new kind has no class.

| Sent without a question | Always asked |
|---|---|
| PR comments and replies, PR thread status, GitHub review comments, resolving a GitHub review thread | PR merge, complete, auto-complete (no action kind exists: you do it by hand) |
| Work item create, update, comment, relation; the link of a PR to a work item | PR votes, GitHub review verdicts (also a review with the event `comment`), reviewers, labels |
| PR title and description | PR draft, status (abandon, reactivate) and target branch |
| Pipeline and workflow runs | Queueing a policy again |
| A push of a sha with a full green review, with its PR | A push with a degraded, light or missing green review, an "as is" exception, another remote branch than the thread's own, a shared worktree. A force push does not exist |
| A batch when every item is covered | A batch with one item that is not |
| | Unlinking a work item, a new parent or `replace` (they remove the old link), moving a work item to Removed |
| | Public issues, settings, rules and memory, schedules, the worktree setup script, a local branch (`git-branch-at`), MCP write grants, opus / fable and every other expensive model |

More conditions, each checked when the write is sent:

- **Only requests made during the window.** What already waited when you started it stays asked. For a push the request is the thread's first report that names the sha.
- **The existing guards stay**: target checks, only your own work items are moved, rules PRs, PR text checks, size and rate limits, the check code. A text with an email address, an absolute path or something that looks like a token is asked.
- **The hold stays**: a reply or comment waits `actions.holdSeconds` (30 s) first; the pane has Send now / Cancel. When the window ends during the hold, the request is asked.
- **A newer instruction of yours** that may not have reached the thread stops the send, as for every other approval. What you typed before you started the window does not count as newer.
- **A limit of writes** per window: config `actions.approveAllMax` (default 100, read when the window starts). After it the desk asks again.

An approved write that could not be sent (no network) is not sent after the window: it waits for your Approve.

## What it does not change

**Claude Code's own permission prompts and its auto-mode checks are not affected.** A command the classifier denies in a thread stays denied. The window only answers lean-agent's own question "may the desk send this write?".

## The risk

A thread reads text other people wrote: PR comments, work items, build logs. Such text can try to steer it. Normally you see the exact text of each write before it goes out; **during the window you do not**, so a steered thread can post a comment, change a work item, start a pipeline or push a reviewed commit in your name. A pipeline run can deploy, when your pipeline does. Keep the window short, do not use it while a thread works on a PR from someone you do not trust, and read the summary.

## Who can turn it on

Only your own typed command, in the desk session. The mod reads it from the engine's `prompt.submit` event:

- the whole message must be the command. A sentence that contains it does nothing, so a report, a handover or a comment that quotes it does nothing;
- the engine must have marked it as yours (the chat box, or Remote Control; in an app session the app's own channel). A plugin's prompt, a scheduled prompt, another session's message, a `claude -p` run and a model calling the command are refused;
- it must not be the **first message of the session's process**: `claude --bg "<text>"` starts a session with a first message that the engine marks like a typed one. If you type it first after a restart, the answer asks you to type it once more;
- a thread session refuses it.

The window is signed with the mod's key and ends at a fixed time: an edited record is no window, and a restart does not extend it.

Known limits: a program on your machine that drives a terminal (or your screen) can type like you do; nothing in a plugin can see that. And in an app session the engine gives the same mark (`sdk`) to everything the app sends as a user message. If an app feature lets another session put a message into the desk's chat as yours, with exactly this command as its whole text, lean-agent cannot tell it apart. The desk announces every start and the pane shows it.

## Seeing and stopping it

- The pane shows `Approve-all ON: NN min left, K auto-approved` at the top, with **Stop** (one press).
- `/lean-agent:approve-all off`, "revoke all approvals", "stop writes" and the pane's Revoke all approvals end it too.
- The desk says once that it started, and gives one summary when it ended: each request with its time, thread, target and result.
- Each write is in the thread's `history.jsonl` (`approve-all-sent`, `by: approve-all window`) and on the request's own record. `lean_thread action-list` shows the window while it is on.

A write that was sent cannot be taken back.
