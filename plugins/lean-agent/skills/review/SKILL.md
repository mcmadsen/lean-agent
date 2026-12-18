---
name: review
description: Every review runs through here: the desk `/lean-agent:review <pr|branch|sha|url> [base]` starts a review thread; a thread reviews the diff and records a verdict (green HEAD unlocks `git push`). Use for any review request, before any push.
argument-hint: <pr | branch | sha | url> [base]
roles: desk, thread
---

# Review and push gate

**Every review of code runs through this skill**, with a recorded result: never review a PR, branch or commit by hand (no skill, no reviewer
pass and no record is exactly what this exists to prevent). Direct call: `/lean-agent:review <pr|branch|sha|url> [base]`.

## Desk

The desk never reviews itself (it has no reviewer agents and no review tool): it starts the thread that does.
1. Read the argument: a number or a pull request URL is `review: {pr}`; a hex sha (7 to 40 characters) is `{sha}`; anything else is a
   branch, `{branch}`; a second word is `base` (the branch it goes into; default the project's default branch). No argument: ask
   which PR, branch or sha.
2. The project is the registered one the repo belongs to (`lean_thread` `projects`; a URL's repo name matches the project's origin).
   When two fit or none does, ask the user; never guess.
3. `lean_thread` action `new` with `project` and `review` (`{pr | branch | sha, base?}`). Pass no `text` and no `model`: the mod builds the
   brief from its own template (load this skill, prepare at level full, run the passes, record, report) and the thread runs on sonnet / medium
   (it only coordinates: the reviewers keep their own effort; a haiku is raised to sonnet, and the reply says so). Add `text` only for an extra instruction from the user.
   **A reviewer model or effort the user asked for** ("on fable at xhigh", "opus high", `model=opus effort=high`, "at max effort"): put their words, verbatim, in `text`. The mod reads them
   by script (never a model), keeps them with the thread, files the approval request for opus / fable at once (the reply has the desk's question, the run count and the limit) and refuses (no thread) a request that is unclear or above the
   runner ceiling (`readers.model` / `readers.effort`). Relay its reply: which model and effort will run, that it is above the default (sonnet, high) and costs more, and that opus / fable wait for
   the user's Approve in the desk's question (the review waits; it is never run on another model). Never put the model in `lean_thread`'s own `model` / `effort`: those are the coordinating thread's.
4. Say the thread id and that its done report carries the evidence (record sha, level, passes, verdicts, findings by severity) from the
   mod's store; a review thread cannot report done without a record. A user who asks to review a thread's OWN work: that thread runs this
   skill (`send` it the request); the desk does not.
5. Its done report with a verdict and nothing posted comes with a question the mod made (post the comments / vote only / leave it; plus any finding
   that could not be posted, by file): ask it right away with AskUserQuestion, exactly, before closing; `send` the answer to the thread (a post or
   a vote is then its own request: action-list and the user's Approve, as for any remote write). "Leave it": close the thread.

## Thread

Review only what this change adds or changes: existing code is context only; report nothing about a file or line outside the changed hunks; if an unchanged file shows a problem the change makes worse (a caller broken by the change), report it as a finding ON THE CHANGED LINE that causes it (the tool drops findings outside the changed lines and counts them). Every finding is `file:line` of a changed range prepare lists plus a one-line reason: a finding with no changed line, or about something absent (no rate limiting, missing validation), is dropped, never kept as cross-file. Read-only: never pull, merge or rebase the target into the PR; the diff is against the merge base (the guard refuses it in a review thread).

Run in a thread, in the repo or worktree to push. With no argument, or only a base, review this worktree as below. With a PR, branch, sha or
URL of someone else's work (a review thread the desk started has one in its brief), follow "External review" below, then the steps 2 to 9
with `ref`. A push needs `lean_review` to have recorded a green verdict for the
full HEAD sha (registered projects only); any new commit changes the sha, so the review must be redone after every change.
**A thread never runs `git push` or `gh pr create` itself**: its own permission check judges the command in a session that
never heard the user's yes (it was said to the desk), so it refuses. After a green review, `lean_report` "ready to push
<full sha> (branch, PR title)" and stop. Before that, make sure this worktree is registered: `lean_worktree` `register` with its
absolute path (a no-op refresh when it is, and it adopts one made with plain `git worktree add`); the desk's push needs it, and the
answer says why when it refuses (a taken key is replaced when stale, else registered under a `~2` suffix). The desk asks the user, records the yes with `approve-push <tN> <sha>` (one sha, single
use, 2 hours) and pushes with `push` (and opens the PR) from the desk. Or the user pushes by hand with the printed `git -C ... push` command.

**Two levels, so the review does not eat the day.** A **light** review (the default of `prepare`) is ONE sonnet pass on correctness,
behaviour and reuse: use it at an intermediate checkpoint ("is this on the right track?"); it never records green. The **full** strict
review (`level: "full"`: every pass, two runs for a high-risk diff, the record that unlocks `git push`) runs only when the work is done,
right before you `lean_report` "ready to push". `prepare` prints the expected usage (`expected review usage ~1.2M tokens (2 passes, sonnet)`,
the median of this project's earlier reviewer passes in the ledger, else a stated default; usage tokens are weighted, areas x passes x that median): say it to the user before you start the
reviewer agents, and never run a full review at every checkpoint. When `prepare` stops on a limit (cost above `review.askAboveTokens`, default 2M, or `review.maxTokens`; "range looks wrong"; "the forge lists M: wrong range"; a held review) it answers with ONE plan: range, areas, reviewer passes, usage tokens, restarts and every limit. Ask the user ONE `lean_ask` with that plan, and run `prepare` again with `confirm: true` only after the yes: it covers all the limits, so ask nothing more and restart nothing for them (a plan that changed prints a new one). Change the base only if the range is not what the user means.
The push gate still needs a green record for the pushed sha: a whole-range review, or a delta review that chains to one. A delta review (`since` = the last green sha, same merge base) is checked over the delta only and the gate takes "whole-range green at A + gap-free green deltas A..B"; a rebase, a merge of the target, a gap or a delta without its whole-range green is refused: then run a full whole-range review. To see whether a sha is green (and what the gate says for a head) run `lean_review` action `status` with `sha` (optional `head`): no model, no plan. A `since` that is the head, not an ancestor or unknown is refused with the reason, never a full range.

The review is strict on purpose: the reviewer works in ordered passes (completeness, correctness traced end to end, behaviour
before -> after, reuse and duplication, scope and platform, tests, defaults and state, style last), a script (not a model) computes
what it must look at, and the `lean_review` tool refuses green when the reviewer's own result does not hold. Never argue with the
tool's refusal: do what it says.

1. `git rev-parse HEAD` (full sha), the branch (`git branch --show-current`), `git diff <base>...HEAD --stat`; base defaults to
   the default branch. The goal is the thread's goal, the branch name, the commit messages and the PR or work-item text, in one line.
2. **Prepare (a script, no model):** `lean_review` (`mcp__lean-agent__lean_review`) with `action: "prepare"`, `project` (the name in
   `projects.json`), `base`, `branch`, and `level`: omit it (= `light`) at a checkpoint, pass `"full"` only for the review before "ready
   to push". It reads your registered worktree (`worktree` names another registered one). It computes from the diff, leaving out
   generated files (`.gitattributes` linguist-generated, `*.snap`, golden / fixtures / `__snapshots__` paths, lockfiles, minified
   bundles and the globs of config `review.exclude`: the text says how many files and lines, and the `':(exclude,literal)path'` pathspecs that keep them
   out of the reviewer's own `git diff`): new symbols and files, edited tests whose assertions change
   (renamed, flipped, deleted, skipped), new parameters with defaults, new module-level state, changed or removed exported symbols,
   the user's declines for this branch, and on a later pass the open findings and the delta since the last reviewed sha. The first
   line is `LEAN-REVIEW-PREP {...}` (the model, the number of runs and why, whether a second opinion comes first, whether this is a
   re-review; `summary`: level, passes and expected usage). A line before it saying `this thread runs lean-agent <v>: the changed-code filter needs 1.0.29 or newer: restart it`, or a prepare text without `CHANGED CODE ONLY`, means this thread would review unfiltered: stop and tell the user to restart it. If the first line says `"skip":true` ("already reviewed at this milestone"), start NO reviewer: carry on with the work (a full prepare for a head that has a record answers with that record). A long brief ends with a `REVIEWER BRIEF FILE <path> (...)` line and its `allow-cmd:` line: give the reviewer those two lines unchanged and do not paste the file. Everything after the first lines goes into the reviewer's prompt as it is, including the `allow-cmd:` line with your
   worktree path (git -C <worktree> ...). Print the reviewer line (`reviewer: sonnet x2
   (risk: ...)`, or `reviewer: sonnet (...)`) and the expected usage line so the user sees who reviews, why and how much it uses. The reviewer is sonnet at high unless the user asked otherwise: a review thread's ask is
   kept by the mod (prepare uses it); in your own thread pass `model` to prepare ONLY for what the user said, in one string (`"fable"`, `"fable:xhigh"`, `"opus@high"`, `"xhigh"` for an effort alone): there is no
   effort field, the effort rides in `model`. An ask beats `review.model` / `review.effort` for that one review, nothing else changes them. Prepare refuses (say its reason, do not work around it) an ask above the
   runner ceiling, and for opus / fable without the user's approval stops with the request (the desk asks the user): never swap in sonnet, never lower the effort.
3. **Lessons:** the prepare text already carries the project's lessons (`LESSONS (n of N, ids ...)` or `lessons: none offered (why)`): paste nothing yourself (`action: "lessons"` is for a manual look only). A `SECURITY PASS` block (auth, routes, permissions, crypto or gateway config in the change; config `review.security`) and a `MERGE-ONLY SYNC` line (only the hand-resolved hunks are reviewed; findings on merged code are recorded as follow-ups that do not block; with nothing resolved by hand it says to start no reviewer) are part of the prompt as printed. A `WARNING ... lesson path pattern(s)` line names lessons whose paths match no file: tell the user.
4. **Second opinion (only when prepare says so: a new abstraction or a big diff, never on a re-review):** spawn
   `lean-agent:reader-haiku`, search-only, with the new symbols and files from prepare and this brief: "For each new symbol or file,
   read its definition in the diff, then search the repository (`rg`; by name, key identifiers and behaviour words such as counter,
   register, subscribe, store, cache, overlay, defer, retry, debounce, poll, map) for existing code that already does the same job.
   A thin wrapper or hook that calls existing code is `wraps-existing`, not a duplicate. Also name siblings that share the problem.
   Do not review style, tests or correctness. Answer as `symbol -> file:line candidate (duplicate | extends-existing |
   wraps-existing | justified-new, why)`, brief." Give it the same `allow-cmd` line as the reviewer and one more line of its own, `review: second-opinion` (that line is how
   the guard knows this reader belongs to the review: see "Subagent cap" in step 5). Pass its candidates (only those
   with a candidate that is not `justified-new`) to the reviewer as "second opinion: you must confirm or reject EACH one in `reuse`";
   keep them as `second` (`[{symbol, candidate}]`) for the record.
5. **Pass 1:** spawn the `lean-agent:reviewer` agent on the model prepare printed (the Agent call's `model`: `sonnet`, or the alias prepare printed: `opus`, `fable`). A
   high-risk diff (security, concurrency, migrations/schema/storage, UI strings/locales, public API, config formats, removed public
   symbols, ~800+ changed lines) gets, on the FULL level, TWO independent sonnet passes: prepare prints `reviewer: sonnet x2 (risk: ...)`,
   you spawn two separate reviewer Agent calls with the same prompt (neither sees the other's answer) and keep both JSON blocks. A light
   review, a re-review and a docs/tests-only diff get one. Opus or fable review only when `config.json` `review.model` names one or the user asked for it AND the
   user approved it at the desk for this thread: without that approval prepare files a request the desk asks about (a config choice: sonnet runs meanwhile; an ask: the review waits, no other model runs); never
   spawn a reviewer on opus (or `worker-opus`) on your own, the guard refuses it ("opus needs the user's approval: report it and stop"). Its prompt: the project path, base and full HEAD sha, the goal, the whole
   prepare text (lessons included), the second opinion, the project's test command, and these lines, with the real base and full HEAD sha
   filled in (the prepare text already carries this `allow-cmd:` line with your worktree path: keep it as printed; a grant matches the command or a prefix of it followed by more words; nothing else, no pipes or redirects). Your session's
   folder is the thread folder, which is NOT a repository, so every git command names the checkout: `<worktree>` is the absolute path of the
   worktree (or repo) you review, the same path `git -C` takes everywhere else here:
   `allow-cmd: git -C <worktree> diff <base>...<sha>, git -C <worktree> log <base>..<sha>, git -C <worktree> show <sha>, git -C <worktree> merge-base <base> <sha>`
   On a re-review add `git -C <worktree> diff <since>...<sha>` to that line. The prepare text names its commands as `git -C <checkout> diff|show`
   too: use that checkout as written. Tell the reviewer to use these as written; `git -C <worktree> diff|log|show|status|rev-parse|merge-base`
   and read-only `rg`/`grep`/`find`/`ls`/`cat` are built in, and Read covers the rest; it has no other shell access (no `git grep`).
   **Subagent cap.** Reviewer passes and the second-opinion reader are exempt from any subagent cap, including a cap in the user's own instructions: lean-agent's rule takes precedence in a lean-agent project because the push gate requires them. Never ask the user or the desk for permission to run them.
   A cap on subagents (`config.json` `agents.cap`, or one in the user's CLAUDE.md) is for the thread's work, not for the
   review: the reviewer passes (up to 4 per review: two runs on the first pass of a high-risk diff, one on each re-review; 6 per session) and the second-opinion reader (the `review: second-opinion` line) do not
   count against it, and the guard lets them through when the cap is used up. Never skip or merge a reviewer pass to save a slot, and do not
   put the `review: second-opinion` line on any other agent.
   It answers with ONE fenced `json` block (no prose; at most 12 findings, each with path:line) (findings, gaps, user_facing, risks, checks, reuse, coverage, siblings, searches,
   unverified) before its LEAN-FEEDBACK line. Keep that block: it is the `review` of the record (for two runs, the `reviews` of it).
   The full answer is written to `scratch/review-<short id>.md` of the thread's folder; the reply is the path, a `verdict:` line and a few
   lines (a long reply is sent back once): read the json block from that file (Read), not from the reply.
6. Fix every blocker and major finding (edit, test, commit). A finding the user decides not to fix is declined, never ignored: ask
   the user (`lean_ask`), then `lean_review` with `action: "decline"`, `project`, `branch` (or `all: true`), `kind` (the finding's
   category), `symbol`, `why`; later passes are told and do not raise it again. A decline never turns a verdict green by itself.
   Run the reviewer's `checks` that a worker can (a command, a test on base and head) and fix what they show.
7. **Pass 2 and 3 (re-review):** prepare again on the new HEAD. The reviewer now gets ONLY the open findings, the declines and the diff
   since the last reviewed sha (plus the reuse, scope and platform passes on the files changed since), in ONE `sonnet` pass, so the review
   converges: a new major about code that did not change since is minor. Stop after at most 3 passes; if blockers remain, record
   `green: false` and report with `lean_report`.
8. **Record** with `lean_review` (`action: "record"`, the default): `project`, `sha` (full HEAD), `base`, `branch`, `green`,
   `level` (`"light"` after a light pass: the record keeps its open findings for the next light pass and is never green; the
   tool also remembers which level the last `prepare` of this sha asked for, so a light pass cannot be recorded green by leaving this
   out), `passes`, `model`, `second` (if any) and `review` (the reviewer's last JSON block, as it wrote it); for a high-risk diff pass
   `reviews: [<run 1 block>, <run 2 block>]` instead (the tool merges them like `review --runs 2`: findings both runs raised are marked
   `[2/2]`, the others `[1/2]`, the union counts, so a major only one run found still blocks; `action: "merge"` with the same `reviews`
   returns the merged block to read, and that block, unchanged, is accepted as `review`). A high-risk diff with one block is refused
   green, and so are two identical blocks. `base` must be the NAME of
   the branch or tag the work goes into (a sha or `HEAD~1` is refused: it would shrink what is checked). Never write the file yourself:
   only the tool signs a record, and an unsigned one is ignored. Green means: tests pass and the tool accepts it. The tool REFUSES green,
   with the reason, when a new symbol has no `reuse` entry, an edited test no `coverage` entry, a second-opinion candidate no answer,
   an earlier blocker/major is neither listed again nor in `fixed`, git could not produce the diff, or a blocker or major finding is open (duplication, scope and platform findings count as major; unintended user-facing changes,
   removed side effects and a goal-blocking gap are majors too). A refusal is recorded as not green: send the reviewer back for the
   missing entries (same prompt, the refusal text added), or fix the open findings, then record again for the same or the new sha.
   Never record green for a sha you did not review, and never without the reviewer's JSON.
   **Before a green record (1.0.57):** run the type check / build prepare names (its `lean_run {command, cwd}` exactly as printed) on the reviewed sha with nothing uncommitted: tests do not type check, and the record refuses green until that run passed. The mod checks every reviewer Agent call against the prepare text: a brief with the diff hunks, lessons or instructions left out is refused green (run that pass again with the text unchanged); a pass on a weaker model or effort than prepare planned, or fewer passes, records green marked DEGRADED: say so in your "ready to push" report (the desk's push asks the user about it).
9. Say the verdict in one line (green or not, the model, open findings by severity). When prepare printed a `reviewer effort:` line (`review.effort` auto chose below high for a small light-risk checkpoint), pass its `effort` on each reviewer Agent call and end this line with the words it gives ("reviewed at medium effort (review.effort auto, small change, light risk); this review does not open the push gate"), so a thin review is never taken for a full one. When prepare printed `pass effort: "<x>"` (an asked effort, or `review.effort` xhigh / max), the Agent call MUST carry it in its `effort` field: that field alone sets the reviewer's effort (the agent file says high). If the call has no `effort` field or refuses it, do NOT run the review at an effort you cannot state: report blocked ("effort <x> not applied") and never write a line that names an effort the call did not carry; the reply names the model and effort that really ran. The push gate needs a review at HIGH effort or more (xhigh and max count; fable and opus count as sonnet or better, haiku does not): prepare with `level: "full"` (your own branch, before "ready to push") always runs at high, no question asked; a medium record, or one that does not say its effort, is refused at the gate ("run lean_review again with effort high"). Private projects are never pushed whatever the record says.

### External review

A ref that is not this worktree's work (another person's branch or PR) is read-only: `lean_review` `prepare` with `ref` (a PR number or URL,
a branch, tag or sha of the project's origin; `base` optional, default main / master / develop) and `level` `"full"`. The mod fetches it from
the origin into its own scratch repository and resolves both ends to shas; the user's tree, branches and refs are never touched, and neither
are yours. The prepare text names the scratch path as the checkout (`git -C <scratch> ...`, same `allow-cmd:` line for the reviewer) and prints
the head sha. Run the reviewer passes exactly as in step 5 (and 3, 4); fix nothing (it is not your code), edit nothing, push nothing. Then
`lean_review` `record` with `mode: "external"`, `sha` = the head sha prepare printed, `base` = the base you gave (or omit it), `passes`,
`review` / `reviews`. An external record is NEVER green and never counts for the push gate; the answer says so. The mod remembers the head sha
you prepared: a review thread's `lean_report` done is refused until a full-level record exists for it, and the mod appends the evidence
(record sha, level, passes, per-pass verdicts, findings by severity) to your report from its store. A second prepare replaces the first; `reset-prepare` clears stale areas: never review files outside the PR to satisfy the record check. Report: the verdict, the findings by severity
with `file:line`, in the user's words, never an approval of a merge. Posting comments on the PR only when the user asked (the `pr` skill); the desk's answer to the mod's question after your done report counts: "Post the comments" = ONE batch of every finding plus the vote item, "Vote only" = the vote item alone, "Post them as one general comment" = one PR comment (no line) naming each `file:line`. A comment refused for its anchor ("the forge gave no diff") is never dropped: post it as a general comment or say so; the mod lists it for the desk.
Review vote: give each comment its `severity` and end the SAME batch with ONE vote item as the record's `PR vote:` line says (`ado-pr-vote` wait-for-author, `gh-pr-review` request-changes with body "N comments: M blocking"); never approve yourself; after the author pushed and every thread is fixed or closed, ONE request: reset the vote or approve (asked).
