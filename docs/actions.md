# Approvals and typed actions

Moved out of the [README](../README.md) (the text is unchanged). How a denied action or a remote write of a thread is approved: typed actions through the desk, PR replies, forge reads, Azure DevOps PR writes, what counts as your yes. Index of all docs: [README.md](README.md).

### Approvals of a thread's denied action

A PR reply or comment, a work item comment or update and a GitHub PR comment no longer wait for this: the thread asks with `action` and
the desk sends it after your yes (next section). For any other action Claude Code's permission check denies in a thread, the thread
reports `blocked` with the exact action. **1.0.52: you are never sent to a Terminal tab or into the thread's session for it**: the desk asks
you at the desk (see "Local git through the desk" below). The desk never passes a yes on with `send`: Claude Code's permission check is not bypassed by a model or a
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

### Remote writes go through the desk (typed actions)

A thread may not make a remote write itself (Claude Code's permission check or classifier denies it, and the user would have to answer
in the thread's own session). So it asks, and the desk's mod performs the write after the human said yes, the way `push` already works:
no model ever bypasses a permission check, and no hook carries a decision.

1. The thread calls `lean_report` (state blocked) with `action: {kind, params, why}`. The kinds are a fixed table
   (`hooks/deskactions.ts`), nothing else: `ado-pr-reply` {org, project, repo, pr, thread, body, status?}, `ado-pr-thread-status` {org,
   project, repo, pr, thread, status}, `ado-pr-comment` {org, project, repo, pr, body}, `ado-workitem-comment` {org, project, id, body},
   `ado-workitem-update` {org, project, id, fields: state, assignedTo, tags, title, description, acceptanceCriteria, iteration, area,
   priority, severity, or an allow-listed reference name or one of config `ado.extraFields` (custom fields); see "Work item writes"}, `ado-workitem-relation` {org, project, id, type related|parent|child, target, replace?}, `gh-pr-comment` {repo (owner/name), pr,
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
   exact rendering (method, URL, body) and the sha256 of it. The pane's "Waiting" shows "t5 wants to reply to PR thread 7 on PR 42
   (org/project/repo): <the exact text>" with **Approve** / **Deny** (two presses each), and the desk's inbox line says what to do.
3. The desk runs `lean_thread action-list`, which prints the question to ask; the desk asks the user with AskUserQuestion, pasting it:
   it names the request id, a check code and the exact text, with the options Approve, Deny, Edit first. The mod reads the user's answer
   from that tool's own result (`answers`, question text to the label chosen) in the desk's `tool.call` hook and records it for that one
   request, only when the question the user saw carried the id, the check code and the exact text. A model cannot stand in for it: an
   `answers` field in the call's input is refused, free text is no choice, and a spec reads the sources to keep the answer's writers to
   the question hook and the pane's press.
   Since 1.0.52 the question of a PR update leads with a header made by script (what changes against the PR as read when the request was made, work items, draft, target, size against the 4000 limit) and prints only the changed description sections ("N sections unchanged" for the rest, a changed section is never cut). The full exact text, the one that is signed and sent, is in `~/.lean-agent/approvals/<request>.txt`, whose path the question names; `actions.approvalFullText` true prints it all. A long comment, work item or review text gets a size line and the same file, shown whole.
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

#### Approve-all for x minutes (1.0.67)

For a time you choose, the routine writes of every thread go out without a question: [approve-all.md](approve-all.md).

#### Revoke all approvals (1.0.41)

`lean_thread action-list` ends with ONE list of everything that currently lets something happen without a question, grouped by kind, newest first, one line
each (id, thread, what it covers, when it was given, its source, when it expires; at most 40 lines, then "N more"): written approvals, standing 24 h approvals
(the pane's or the dialog's fourth choice), thread status approvals, own-PR defaults, self-edit grants, the allow-mcp / allow-edit / allow-cmd grants a thread holds
for its workers, the user-typed standing delivery rules (memory items) and the rules written in config.json `actions.standing` (listed, never revoked by the mod:
it is the user's own file).

`lean_thread revoke-all` revokes every revocable entry of that list in one call, **only on the user's own typed order**: "revoke all approvals", "revoke all
standing approvals", "stop all writes", `/lean-agent:revoke all` (an imperative, recorded by the desk, at most 2 h old, no negation, no question; a thread's or a
tool's text never counts; one order is one revoke-all, the gate of `cleanup-run`). The same words narrow it: "revoke all approvals of t5", "... for work items",
"... for PRs", "... for deliver", "... for edits", "... for MCP". The pane does the same with two presses: Health's **Revoke all approvals (N)** (a grey line "N standing
approvals active" says N) and, on a thread's unfolded card, **Revoke this thread's approvals (N)**; the press is the user's own click. Its outcome line says how many
were revoked, of which kinds, how many requests went back to waiting and how many threads were told.

1.0.47: every own-PR / own-work-item / review LINE the pane lists under *Standing approvals* ("t5 owns PR 4321 ...", "t5 owns work item 9001 ...", "t5 reviews PR 4321
(created by Alex Doe) ...") is an entry of that list, kind `own-PR default`, id `row:<notice>`. Until 1.0.46 only a live thread with an active own-PR default was
counted: the lines of a closed thread, of a default taken back ("stop writes", a Revoke), of an older PR of a thread and every work item line were rows with no entry,
so a desk with 33 such lines counted 0 and drew no button. The press, the typed order and "stop writes" take them back the same way: the thread is marked revoked from
now on (a PR it takes later is a new default) and its lines go. A count that cannot be read is written once to the mod's log (`logs/mod-errors.jsonl`, name and message)
and the pane counts the rows it shows, so the button never goes silently.

What it does not do: it never cancels a request that was already sent. A pending request is never dropped: one that a revoked approval had approved but not yet
sent, or was holding in its hold window, goes back to "waiting for your Approve", and its thread is told once ("your standing approval X was revoked; your request aN
is waiting for the user"). The reply says exactly what was revoked, with counts per kind, which requests went back to waiting, and what was left and why. A delivery
rule is retired like `lean_memory retire` (the item stays in the store as retired).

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

### Work item defaults and the state after the merge (1.0.60)

Work items a thread created came out with the project's root area and iteration, no assignee and state New, and stayed Reviewing after the PR merged. Three script steps (`hooks/widefaults.ts`), no new thread params:

- **Defaults per project** (config `workitems.defaults`, keyed by the Azure DevOps project name, any case). The mod adds them to every `ado-workitem-create` a thread asks for (also inside a batch): `area`, `iteration`, `assignedTo` (`me` = the signed-in Azure DevOps identity, resolved like a thread's own `me`), `priority`, `severity`, `tags` and `parent` (a work item id, or `source` = the work item the thread started from: `thread.json` `source`, else its stored work item only when Azure DevOps says it is a User Story, Feature or Epic; its type is read when it is not stored). A field the request names itself always wins (`tags` too: no merge). Every added field is marked in the exact text of the card and the question, BEFORE its value (a question that cuts a long line never cuts the mark), e.g. `area (from config workitems.defaults): proj-a\Team-A`, so you see what the mod added beyond the thread's own fields. A batch takes its items from ONE place (`params.items`, or `items` alone): both together are refused. The key is sensitive (changed only on your own words or your Approve). A default the field check refuses (an area that does not start with the project name) refuses the request and says the field may come from the config.
- **Rules.** `rules` is an ordered list; a rule matches on `type` (`"Bug|Task"`, any case), `tag` (one of the request's tags) and `title` (a part of the title, any case), each optional. The project's own fields apply first, then EVERY matching rule in order, and a later rule wins per field. Paths are plain paths that start with the project name: `@CurrentIteration` is a query macro (WIQL), not a field value Azure DevOps accepts on a write, so it is refused like any path that does not start with the project.

```json
{ "workitems": { "defaults": { "proj-a": {
  "area": "proj-a\\Team-A", "assignedTo": "me", "priority": 2,
  "rules": [ { "type": "Bug|Task", "iteration": "proj-a\\Current" },
             { "type": "Bug", "tag": "ui", "area": "proj-a\\Team-B", "parent": "source" } ] } },
  "mergedState": { "Bug": "Resolved", "*": "Done" } } }
```

- **After the merge** (config `workitems.afterMerge` ask | off, default ask). When the desk's PR check step (the card's "Check PR", a row's "Check" in My open PRs, or `lean_thread pr-check tN`; no timer polls a forge) shows a snapshot of the thread's CURRENT Azure DevOps PR that reads it as completed, the mod asks ONE `ado-workitem-update` of the thread's own work item, only when: the check read the PR as created by the signed-in user, the thread is not closed, the item is a Task or Bug (never a User Story, Feature, Epic, Issue ...) and you may move it (`workitems.onlyOwn`). The item is read first: the state from `workitems.mergedState` (a state name, or `{"<type>": "<state>", "*": "<state>"}`) when the type has it (else the request's reason says it is not a state of the type), else the first of Merged, Done, Closed, Resolved the type has (a Bug: Resolved first), and only when the item is not in it already; `area` and `iteration` of the matching defaults only where the item still has the project root; `assignedTo` only when it has nobody. Nothing to change: nothing is asked. It is the normal request, asked at the desk with the question and your Approve (no new approval path; the mod never sends it by itself). Once per PR (`thread.json` `afterMerge`): only a final answer keeps the mark (another type, no such state, not your PR, nothing to do, a move you may not make); an unreadable item, type or state, a full request queue or an error take it back, so the next PR check asks again. Two checks at once ask once. The check itself is a job in its own process, which never makes a request: the press that STARTS the check shows the previous snapshot, so the request comes with the next press after the job found the PR completed (a press within 30 s shows the new snapshot without reading the forge again). A review thread's PR never gets it.
- **Generic fields are named.** After a create or update went out, the mod looks at the work item as Azure DevOps answered the write (a create or update answers with the work item's fields; no extra read); when the answer has no fields, a create's own fields count (no area or iteration = the project root). The root area or iteration, or no assignee, is one line in the result, in the thread's message and in its next done report: `work item 4210 has the generic area "proj-a" / no assignee` (`thread.json` `wiWarn`, cleared once a done report carried it, or when a later write comes back fine). A create is always checked; an update only in a project that has `workitems.defaults` (a project may use its root area on purpose).

Not tested live: the read-back field shapes (`System.AssignedTo` as an identity object) and the states of real process templates (canned JSON in the specs).

### Replying to and resolving PR threads without a block

A thread **owns** a pull request only by an explicit signal: the desk started it FOR the PR (`new` with `pr`, a number or URL; a review thread's PR counts), it opened the PR with its own push, or your words named the PR for `/lean-agent:allow`. A PR number merely mentioned in a brief owns nothing (the `new` reply says "brief mentions PR <n>: it is not owned; pass pr to let <tN> reply without a question"). A work item is owned only when the thread created it, when the brief says `AB#N` / "work item N" and the branch name contains N as a whole token, or when your allow-writes named it; a number in a branch name alone is nothing. For its owned PR the thread replies, comments, links the PR to a work item and moves its own work item to Reviewing without asking you; the desk says so once and how ("<tN> owns PR <n> (you passed pr): ..."). What still asks you: resolving a thread (fixed / closed), votes, merges, pushes, deletes, creating a work item, anything on a PR or work item the thread does not own. Every send shows in the pane as a line with its exact text and a **Revoke** button; typing `stop writes` takes the default back, `actions.ownPrDefault: false` in `config.json` switches it off. Config: `actions.ownPrMaxPerDay` (default 20 writes per PR per day), `actions.ownWorkItemStates` (default Reviewing, Active, In Progress, Resolved).

**A review thread reviews, it does not own.** A thread started with `review {pr}` reviews a PR that is usually someone else's. Its start reply says "t5 reviews PR 4321 (created by <name>): its replies and comments on it go out without a question (...); resolving, votes and merges ask you" (the name is one bounded forge read, kept for the session; when it cannot be read the name is left out), and `thread.json` `pr.how` stays "you started a review for it". The grants are the ones above and nothing more: replies and comments on that PR only; the work item move needs your own PR and task (`workitems.onlyOwn`).

**Approve votes: the forge decides who wrote the PR.** `ado-pr-vote` approve / approve-with-suggestions and `gh-pr-review` approve read the PR's creator and the login's identity from the forge when the request is made (Azure DevOps `createdBy` against `connectionData`; GitHub `pulls/<n>` user against `gh api user`), never from what the thread recorded about the PR (`pr.how`). A PR created by someone else is a pending request you confirm, in a review thread or any other. A PR you created is refused: "this PR was created by you (<name>): the mod never approves your own PR; report the review result to the user instead". A creator or login that cannot be read is refused, not guessed: "could not read who created the PR: <why>; ... (az login | gh auth login, then ask again)". Wait-for-author, reject, reset and request-changes are not read and not affected.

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
80 characters. A thread and its workers may call it; builds are `lean_run {ci}`. Every thread in full, waiting for builds or for a PR to merge: the built-in
[Azure DevOps helpers](ado-helpers.md) (1.0.59).

### Why a thread gets blocked (measured)

Measured on the feedback exports of three days (7 distinct files, lean-agent 1.0.5 to 1.0.12; the full table is in the changelog under
"Unreleased"): of 78 guard refusals, 68 were a reader, reviewer or explorer refused a shell command (63 of them under the git-only
wording that 1.0.9 and 1.0.14 widened; what is left, `cd`, redirects, `;`, `&&`, `$(...)`, `xargs`, paths outside the roots, refuses on
purpose) and 10 were the desk refused in strict mode (it routes instead). No worker `allow-edit` refusal was recorded. The blocks a
user had to answer in a thread's own session were 2 remote writes (an Azure DevOps work-item update, a PR thread reply) denied by Claude
Code's own permission check or classifier, plus 1 push the thread tried itself (the push gate is the desk's). The other `blocked`
reports were no permission block (an MCP server not signed in, a registry slot, a policy rule of the user's own project). So the
avoidable ones are the remote writes and the grants a brief forgot.

### Allowing a thread's remote writes: what counts as your yes

The mod records only what you type in the chat box (or send from the phone). A slash command run by a Run button, or typed in a shell box, runs in the shell and never reaches lean-agent. Ways to give the go: write the PR or the go as plain words ("post the comments on PR 123"), type `/lean-agent:allow tN <PR>` in the chat box, or answer the desk's question (Allow / Not now): your Allow is recorded as the written yes, with the same 24 h scope and Revoke as typed words. If nothing was recorded, the refusal says so ("recorded prompts: 3, none names PR 123") and the desk asks with the question.

### Review writes on an Azure DevOps PR (1.0.29)

Six more kinds in the same table as `ado-pr-reply` and the others (`hooks/deskactions.ts`). Each is typed, shown to you with the exact text and URL, needs your Approve bound to the request id, and is sent by the same executor (the bearer token goes to curl on stdin, never in an argument list, a log or an output). Every one takes `org`, `project`, `repo`, `pr`.

| Kind | Further params | What the desk sends | Without a question? |
|---|---|---|---|
| `ado-pr-vote` | `vote`: `approve` (10), `approve-with-suggestions` (5), `reject` (-10), `reset` (0), `wait-for-author` (-5) | `PUT .../pullRequests/<pr>/reviewers/<you>` `{vote}`. "You" is the identity the login belongs to, read by one `GET .../_apis/connectionData` right before the send; if it cannot be read, nothing is written | Only `reset` on a PR the thread owns. Approve, reject, wait-for-author and approve-with-suggestions are always yours to answer; an approve is refused only for a PR you created (read from the forge, above) |
| `ado-pr-update` | `title?`, `description?`, `draft?` (true / false), `status?` (`active` or `abandoned`), `target?` (a plain branch name) | `PATCH .../pullRequests/<pr>` with only the fields named (`target` as `targetRefName`) | No |
| `ado-pr-reviewer` | `op` (`add` / `remove`), `reviewer` (the id, or the unique email or display name as the API takes it), `required?` (add only) | `PUT` / `DELETE .../pullRequests/<pr>/reviewers/<reviewer>` | No |
| `ado-pr-policy-queue` | `evaluationId` (GUID) | `PATCH <project>/_apis/policy/evaluations/<evaluationId>` (queue the evaluation again) | No |
| `ado-pr-workitem-unlink` | `workitem` (`workItem` is accepted as the same field) | reads the work item's relations, finds the PR's link and removes it by position with a `test` guard on its url (`PATCH .../wit/workitems/<id>`); no link found: nothing is written | Yes, for a PR and a work item the thread owns (like the link) |
| `ado-pr-label` | `op` (`add` / `remove`), `label` (at most 40 characters) | `POST .../pullRequests/<pr>/labels` `{name}` / `DELETE .../labels/<label>` | Yes, on a PR the thread owns |

What a thread never does with `ado-pr-update`, and is refused with the reason "the user does this by hand": completing the PR (status `completed`), auto-complete, squash / merge options, bypassing policy, deleting the source branch. Votes and reviewer changes are never covered by the own-PR default, by a standing approval or by `allow-writes`: the answer is always yours. They can be part of a `batch` for one PR; one item that is not covered makes the whole batch a question.

**The target branch (1.0.51).** `target` changes the branch an open PR merges into. The mod reads the PR first and shows `target branch: old -> new` in the card and the question; a PR that is not open, a name that is not a plain branch name (no leading dash, no `..`, no `refs/` prefix, no spaces; nothing is stripped), a branch that does not exist on the remote and a target equal to the current one are refused before anything is shown (the last as a plain "already targets"). If the branch list cannot be read, Azure DevOps answers on the write. A target change is always a question, even on a PR the thread owns and with a grant of kind `update`, and it is its own request (not part of a `batch`). GitHub has no PR update action, so there is nothing to extend there.

**A new parent for a work item (1.0.52).** `ado-workitem-update` takes `parent` (a work item id) beside the other fields, so a move under another parent, with an area path and a state, is ONE request and ONE question. The mod reads the work item (its links and revision) and the new parent first and shows `parent: old -> new` (`none` when it had no parent) in the card and the question; a work item or a new parent that cannot be read, a parent that is the item itself or has the item above it (a loop), and a type that cannot be a parent (checked for Epic > Feature > User Story / Product Backlog Item / Requirement > Task; any other type is allowed and the question says `type not checked`) are refused before anything is shown; the same parent is a plain "already under" message. One patch is sent: it fails if the item changed since it was read, removes the old parent link(s), adds the new one, then sets the other fields. A parent change is always a question (a grant, a standing approval and the own-PR default never cover it) and is its own request, not part of a `batch`. A thread that is unsure which params a kind takes sends `action: {kind: "help"}` and gets every kind with its params, read from the action table.

**Work item relations (1.0.56).** `ado-workitem-relation` {org, project, id, type, target, replace?} adds a link between two work items of one project: `type` is what the TARGET is to the item (`related`, `parent`, `child`); `replace: true` (parent only) moves the item under a new parent, removing the old parent link in the same write. Nothing else is taken (the link URL is built from the resolved organisation, never given). The mod reads both items first (read only) and refuses, before anything is shown: an unreadable item, an item of another project, the item itself, a loop (the target's parent chain, up to 10 steps, reaches the item; a chain it cannot read says `loop not checked`), a type that cannot be a parent (Epic > Feature > User Story > Task; other types say `type not checked`), and a second parent without `replace` (the message names the current parent and says to ask again with `replace: true`). A link that exists is a plain "already linked" message and nothing is asked. The question and the card name BOTH items with title and type and say what changes (`Add Related link: #12 'a' (Task) <-> #34 'b' (Bug)`; `Remove old parent link: #40 'x'` / `Move #12 'a' (Task) under #56 'y' (User Story) (currently under #40 'x')`) and that the iteration and area path are not changed (use `ado-workitem-update` for those). One PATCH of json-patch ops on `/relations` is sent: `add /relations/-` with `System.LinkTypes.Related`, `Hierarchy-Reverse` (the target is the parent) or `Hierarchy-Forward` (the target is a child); a parent also sends `test /rev` and, with `replace`, `remove /relations/<index>` first, so it is atomic and fails if the item changed since it was read. Always a question (a grant, a standing approval and the own-PR default never cover it) and its own request, not part of a `batch`. A server refusal names what was attempted; a TF rule error gets the field help of `ado.extraFields`. Not covered: removing a link on its own (only as part of `replace`), a comment on the link, a link to a work item of another project. `ado-workitem-update` with `parent` (1.0.52) stays as it was.

**`allow-writes` and the PR description (1.0.50).** The kind `update` (`ado-pr-update` with only `title` and / or `description`) can be granted on
a PR the thread owns (started for it, or opened it), only when asked for in `kinds` (a grant's default kinds stay reply, status, comment, link);
on any other PR the grant is refused and each update is a question, and a draft flag, `status` or another PR in the request is a question too.
**The PR from the session.** When the thread owns the PR, the newest typed request of the last 30 minutes ("post the finding as a comment
here", "update the PR description with ...") grants it without the PR number in the words, unless the words name another PR, work item or
URL or carry a negation. A PR that is not the thread's own still needs its number or URL in your words.

Not tested against a live organisation: the specs run on canned curl output, nothing is ever sent from them.

### Queue a CI run (1.0.41)

A thread that needs a pipeline run (a test suite on a pinned commit, a workflow dispatch) used to have to ask you to type `az pipelines run` yourself: a thread may not make forge writes with `az` or `gh` (1.0.34), and the table had no kind for it. Two more kinds, in the same table, typed, shown with the exact text, approved by you bound to the request id, sent by the same executor (token on curl's stdin / `gh api`). Neither is ever part of a `batch`, covered by a standing approval, an `allow-writes` grant or the own-PR default: you are asked every time.

| Kind | Params | What the desk sends | Result |
|---|---|---|---|
| `ado-pipeline-run` | `org`, `project`, `pipeline` (the definition id, or its exact name), `branch?` (`main` or `refs/heads/main`, a tag or `refs/pull/N/merge`), `commit?` (the full sha: a pinned run), `templateParameters?` (flat map: string, number or boolean values), `variables?` (flat map of strings, each sent with `isSecret: false`), `stagesToSkip?` (stage names) | `POST https://dev.azure.com/<org>/<project>/_apis/pipelines/<id>/runs?api-version=7.1` with `{resources: {repositories: {self: {refName, version}}}, templateParameters, variables: {name: {value, isSecret: false}}, stagesToSkip}` (only what was asked: `branch` is `refName`, `commit` is `version`) | `run 8123 https://dev.azure.com/<org>/<project>/_build/results?buildId=8123` |
| `gh-workflow-run` | `repo` (`owner/name`), `workflow` (the file name like `ci.yml`, or the id), `ref` (a branch or tag), `inputs?` (flat map of strings) | `POST /repos/<owner>/<repo>/actions/workflows/<workflow>/dispatches` `{ref, inputs}` by `gh api` with the body on stdin | GitHub answers 204 and no run id: "dispatched; find the run with lean_run ci" |

The card shows every value exactly: org / project, the pipeline name and its id, the ref, the commit, every template parameter and every variable, the stages to skip.

- **A name is looked up, never guessed.** When `pipeline` is a name the desk reads the project's pipelines once (`GET .../_apis/pipelines`, the first 500) before anything is shown to you: one exact match (a different letter case counts when it is the only one) becomes the id; an unknown name is refused with the closest names and ids, an ambiguous one with every candidate and its folder. A numeric id is read once for its name, which is what the card shows (a name the thread supplies itself is not believed).
- **No secrets through these.** A variable, parameter or input named like a secret (`TOKEN`, `KEY`, `PASSWORD`, `SECRET`, `CRED`, `PAT` ...), or whose value looks like one (a token prefix, a URL with a password, a long random string), is refused with a reason that never repeats the value. A secret belongs in the pipeline's own variable group or key vault. A commit sha as a value is fine.
- **One run per request.** The same request again (same pipeline, ref and parameters, from the same thread) within five minutes is refused with the first run's id: "run 8123 already queued (request a1700000000000-1, 2 min ago): ci it (...), or say 'run it again' in the chat". Your own typed words "run it again" after the first run lift it; after five minutes it is a new request.
- **Watching it.** The thread then calls `lean_run {ci: {host: "ado", org, project, id: 8123}}` (`build` is the same field as `id`): the call waits for the run inside the tool, up to `waitMinutes` (default 10) but at most 9 minutes per call, and then answers "build 8123 still inProgress after 9 min: call again". The wait is a `sleep` process, never the hook's own clock, because the engine charges a hook's own time against its budget and a `$.clock.sleep` counts (the 1.0.40 failure "the hook outran its budget" of `waitMinutes` 10 and 30). A GitHub dispatch has no run id: `lean_run {ci: {host: "github", repo, branch}}` lists the latest runs of the branch.

Not tested against a live organisation or repository: the specs run on canned curl / gh output.

### Local git through the desk (1.0.52)

"Always ask through the desk": a thread whose own permission check blocked `git switch -c <branch> <sha>` used to leave you to run it in a
Terminal tab or approve it inside the thread, where a yes given at the desk never counted. Now there is a typed action for that case.

| kind | params | what the desk runs (after your Approve) |
|---|---|---|
| `git-branch-at` | `dir` (a worktree registered to the asking thread), `branch` (a NEW name: letters, digits `. _ / -`), `at` (a commit sha, 7 to 64 hex), `checkout?` (default true) | `git -C <dir> switch --no-track -c <branch> <full sha>` (`checkout: false`: `git branch --no-track <branch> <full sha>`) |

- The thread asks with `lean_report` `action`; the desk shows its one approval question (Approve / Deny / Edit first; no standing grant for this kind). The question says a yes at the desk is enough.
- Refused before anything is shown, and again right before it runs: a `dir` that is not a live worktree registered to that thread, a branch name git rejects, a branch that already exists (never overwritten or moved), a sha that is not in that repository (the desk fetches nothing), a batch.
- Hardening (review): the request is rewritten to the full sha before you see it; git runs with `core.hooksPath=/dev/null` and `core.fsmonitor=false`; a repository that configures a clean/smudge filter refuses the checkout (use `checkout: false`); the folder must still belong to the repository it was registered for.
- Never a push, a fetch, `-f`, `-B`, `-C`, `-D`. The thread is told the result as a message.
- A thread already stopped at a prompt (a blocked report with an `approval`): a covered command is offered through this action (the desk asks, then restarts the thread so it requests it); any other command is "not supported as a desk action: why", and the same question offers *Add this action to lean-agent*, *Skip it* and, last, *I run it myself*. A command that reaches a remote or destroys work is never covered.
- Not covered yet (use the not-supported question): `git fetch` of a PR head, `git switch` of an existing branch, `git worktree add` (a thread's own worktree comes from `lean_worktree`).

Not tested live: the specs run on canned git output; the restart-then-request path of a thread already stopped at a prompt is not verified end to end.

## Asking for opus or fable (1.0.56)
A request for an expensive model (a `lean_thread new/start/restart` with `model: opus`, a review asked on opus or fable, a guard refusal) is asked at the desk like a remote write. The reply to the call carries the canonical question (`[model request mN-k, check code]`: model, effort, expected usage, thread, why) with the options **Approve**, **Deny**, **Use sonnet instead**; `lean_thread action-list` lists open ones too. Your answer in the dialog is read from the tool result (modelanswer.ts): Approve records the signed approval by script and goes on (the call is made again, or the review thread is told to run `prepare` again); Deny ends it and tells the thread; **Use sonnet instead** starts the work on sonnet, and for a review turns the marker's ask into sonnet (no opus or fable pass). The pane card has the same buttons and records the same thing. For "1 opus and 5 sonnet runs" the reply says how many runs will really happen: one review runs at most 4 reviewer passes (limit per review; 6 per session), so 6 asked becomes 4: 1 opus + 3 sonnet. An approval still open after `threads.approvalNoticeMinutes` (default 2) is named to the desk in a notice.
