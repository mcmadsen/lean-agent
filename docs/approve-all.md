# Approve-all for x minutes

Type `/lean-agent:approve-all 30` in the desk and answer **Approve** to the one question that follows: the threads' **routine remote writes** then go out for 30 minutes without a question. Afterwards every write is asked again. Index of all docs: [README.md](README.md).

| Type in the desk | Effect |
|---|---|
| `/lean-agent:approve-all 30` | asks you ONE question; your Approve (within 5 minutes) turns it on for 30 minutes from the answer (1 to 480; a longer time is cut to 480 and you are told). Typed again while it is on: the same question for a new window |
| `/lean-agent:approve-all off` | off at once, no question, with the list of what was sent |
| `/lean-agent:approve-all` | the status |

## What is covered

The list is an allow-list in `hooks/approveall.ts` (`KIND_CLASS`): a kind that is not marked covered is asked, and a spec fails when a new kind has no class.

| Sent without a question | Always asked |
|---|---|
| PR comments and replies, PR thread status, GitHub review comments, resolving a GitHub review thread | PR merge, complete, auto-complete (no action kind exists: you do it by hand) |
| Work item create, update, comment, relation; the link of a PR to a work item | PR votes, GitHub review verdicts (also a review with the event `comment`), reviewers, labels |
| PR title and description | PR draft, status (abandon, reactivate) and target branch |
| Pipeline and workflow runs on the thread's own branch, without parameters | Runs with template parameters, variables, inputs, skipped stages or a commit; on another branch, a tag, the default branch or a PR ref; of another repository's pipeline. Queueing a policy again |
| A push of a sha with a full green review, with its PR | A push with a degraded, light or missing green review, an "as is" exception, another remote branch than the thread's own, a shared worktree. A force push does not exist |
| A batch when every item is covered | A batch with one item that is not |
| | Unlinking a work item, a new parent or `replace` (they remove the old link), moving a work item to Removed |
| | Public issues, settings, rules and memory, schedules, the worktree setup script, a local branch (`git-branch-at`), MCP write grants, opus / fable and every other expensive model |

More conditions, each checked when the write is sent:

- **Only your own targets.** The organisation, project and repository must be those of the thread's project (its `origin` remote, as it was when the window started; a remote changed since then is asked). The PR must be the thread's own (it opened it, or you passed it; a PR it only reviews is not) or created by you; the work item the thread's own (it created it, you allowed it, or it works on it and it is assigned to you) or created by you. Both ends of a link or relation count, and the parent of a new item (the item the thread started from is fine). Anything else, or anything that cannot be read from the forge, is asked. Assigning a work item to someone else is asked.
- **Never a thread that was given other people's review comments** (1.0.70: started by [Learn from PRs](review.md#learn-from-prs-1070), told to run `review-learn`, a `lean_review` `prs` / `learn` call of its own, also the `pr` skill's **comments**, or PR threads / comments read with `lean_run` `get` or `ado.mjs threads`): every request and push of it is asked, for the rest of its life. Comments read by its own command (`gh`, `az`, `curl`) or through an MCP server's forge tools are not seen. The mark's [limits](review.md#learn-from-prs-1070): the guard cannot stop a program that builds its path itself.
- **No orders to bots.** A text is asked when a line starts with `/`, or it holds an @mention, a bot's name, or a line such as `r+`, `LGTM` or `merge`.
- **No merge by the back door.** Closing a PR thread (fixed, closed, resolved), linking a work item to a PR, a run and a push are asked when the PR (for a run or a push: an open PR of the branch) has auto-complete or auto-merge on, or when that cannot be read.
- **Only the thread's own branch** for a run or a push: checked out in a linked worktree of the project that is registered to the thread, not protected, not in the project's push-deny list, not the default branch.
- **A push** also needs: no review thread; a branch that is new on the remote, or whose open PR is the thread's own or created by you; and one push URL, that of the project's own repository.
- **Only requests made during the window.** What already waited when you started it stays asked. For a push the request is the thread's report that names the sha: all of them must be from inside the window, and the last must be a plain working or done report (not blocked, no question).
- **The existing guards stay**: target checks, only your own work items are moved, rules PRs, PR text checks, size and rate limits, the check code. A text with an email address, an absolute path or something that looks like a token is asked.
- **The hold stays**: a reply or comment waits `actions.holdSeconds` (30 s) first; the pane has Send now / Cancel. When the window ends during the hold, the request is asked.
- **A newer instruction of yours** that may not have reached the thread stops the send, a push too, as for every other approval. What you typed before you started the window does not count as newer.
- **A limit of writes** per window: config `actions.approveAllMax` (default 100, read when the window starts). After it the desk asks again. Each write takes its place in the count before it is sent, so threads that send at the same moment cannot pass the limit together.
- **Your other approvals still work.** When the window refuses a write, a standing approval, a written instruction or the own-PR default may still send it.

A write that could not be sent (no network) is not tried again by itself: it waits for your Approve, also while the window is on.

## What it does not change

**Claude Code's own permission prompts and its auto-mode checks are not affected.** A command the classifier denies in a thread stays denied. The window only answers lean-agent's own question "may the desk send this write?".

## The risk

A thread reads text other people wrote: PR comments, work items, build logs. Such text can try to steer it. Normally you see the exact text of each write before it goes out; **during the window you do not**, so a steered thread can post a comment, change a work item, start a pipeline or push a reviewed commit in your name. A pipeline run can deploy, when your pipeline does. The same holds for the [PR check report](pane.md#the-report-to-the-desk-1067): you press Check PRs, and the desk may wake a PR's thread because of it. The report itself sends and approves nothing, and the desk's own requests are never covered; but what the woken thread then asks for on its own PR is covered like any other request. PR titles and check names in the report are quoted as data, comment texts are not in it. Keep the window short, do not use it while a thread works on a PR from someone you do not trust, and read the summary.

## Who can turn it on

Only you, with two acts in the desk session: the typed command, then Approve in the mod's question. The mod reads the command from the engine's `prompt.submit` event:

- the whole message must be the command. A sentence that contains it does nothing, so a report, a handover or a comment that quotes it does nothing;
- the engine must have marked it as yours (the chat box, or Remote Control; in an app session the app's own channel). A plugin's prompt, a scheduled prompt, another session's message, a `claude -p` run and a model calling the command are refused;
- it must not be the **first message of the session's process**: `claude --bg "<text>"` starts a session with a first message that the engine marks like a typed one. If you type it first after a restart, the answer asks you to type it once more;
- a thread session refuses it;
- a model's tool call that carries the command (a scheduled or sent message, a new task or session, a `claude` shell command) is refused.

The command only makes the question. It names the minutes, the limit and what is covered, is signed, valid 5 minutes and usable once, and the mod reads your answer from the dialog's own result. Only the option Approve of exactly that question counts: no typed text, no changed question (text, header, options or an added preview), no second question beside it, no answer a model filled in.

The window is signed with the mod's key and ends at a fixed time: an edited record is no window, and a restart does not extend it.

Known limit: a program on your machine that drives a terminal or your screen can type and press like you do; nothing in a plugin can see that. The desk announces every start and the pane shows it.

## Seeing and stopping it

- The pane shows `Approve-all ON: NN min left, K auto-approved` at the top, with **Stop** (one press).
- `/lean-agent:approve-all off` and **any** revoke end it too, also one that names a single thread or PR: "revoke all approvals", "stop writes", `/lean-agent:revoke t5`, every Revoke button in the pane.
- The desk says once that it started, and gives one summary when it ended: each request with its time, thread, target and result. A write that is still on its way is listed as "in progress", and the desk tells its end when it is known.
- Each write is in the thread's `history.jsonl` (`approve-all-sent`, `by: approve-all window`) and on the request's own record. `lean_thread action-list` shows the window while it is on.

A write that was sent cannot be taken back.
