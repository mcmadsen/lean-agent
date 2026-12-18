# Reviews, pull requests and the push gate

Moved out of the [README](../README.md) (the text is unchanged). The review gate, what a review covers, PR guidelines and votes, inline review comments. Index of all docs: [README.md](README.md).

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

## Reviews and the push gate

`review` runs the read-only `lean-agent:reviewer` on the diff, one full pass and then deltas, and writes
`~/.lean-agent/<project>/reviews/<sha>.json`. A green record unlocks `git push` and PR publishing for that commit
only; a new commit needs a new review. `review-learn` turns repeated reviewer comments into lessons (below) and, for one area's
commands and layout, into rules: it learns from every author except the lean-agent owner's own comments. Its PR list is the owner's own
completed (Azure DevOps) or merged (GitHub) PRs, newest first: `lean_review` `prs` filters by creator before it limits (`az repos pr list
--creator`, `gh pr list --author`, more pages when a forge returns other authors), takes the creator in `text` (an id or login, or `any`; the thread tool schema has no room for a new field), says the filter it
applied, refuses with one line when the signed-in user is unknown, and `learn` counts the PRs the last `prs` calls gave it.

**Every review goes through the skill.** `/lean-agent:review <pr|branch|sha|url> [base]` on the desk (or `lean_thread new` with
`review: {pr | branch | sha, base?}` and `project`) starts a review thread on sonnet / medium (since 1.0.48; it was high): the thread only coordinates (prepare, the reviewer passes, merge), the
reviewer subagents do the reading and keep their own effort (`review.effort`, `reviewer.md`: unchanged), and the push gate reads the effort the
reviewer ran at (signed in the record), never the thread's. `lean_thread new effort:` and `threads.effort` still win. Its brief comes from
`templates/review-brief.md`. It reads the ref read-only into a scratch repository (never your tree), runs the passes and records with
`mode: "external"`: such a record is never green and never counts for the push gate. The thread cannot report done without a full-level
record for the reviewed sha; the mod appends the evidence (sha, level, passes, verdicts, findings by severity) to the report itself.
**After the review (1.0.58).** When that done report has a verdict and nothing was posted on the PR, the mod adds ONE desk question by
script, the same records as a thread's `lean_ask` (never cut or digested): post the comments (and the vote the script picks) / vote only /
leave it. The desk asks it with AskUserQuestion and sends the answer to the thread; a post or a vote is then the usual request with your
Approve. A finding whose inline comment could not be posted (an anchor the forge cannot check: "the forge gave no diff for `<file>`", or a
line the PR does not change) is never dropped in silence: the refusal and the send result name its `file:line` and text, a pane notice
lists it, and the desk question names it (or, after a post, asks: post them as one general comment / leave them).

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
how to fix it, unless the learner says `{text, broad: true}` (stored with `paths: []`). The SAME text again (lower case, spaces and trailing punctuation ignored; a merely similar line is left alone: "similar to #N: scope not changed") WITH `broad: true` widens the live line to every change, and WITH `paths` adds the valid ones to its own (de-duplicated, at most 6); a bare string or a `file` alone stays "already there" (a `file` only gives paths to a new line). Only `broad: true` brings back a line removed by `lessons-rm` ("re-added"); a bare string, a `file` or `paths` is blocked ("removed earlier", with how to bring it back), and a line dropped as upstreamed is never brought back. **`lessons-check`** (read-only) lists the lines of an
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
  `reviewer: sonnet (...)` otherwise and on every re-review. Opus or fable review only when `config.json` `review.model` names one or you asked for
  it AND you approved it for that thread at the desk; without that approval a config choice runs on sonnet meanwhile, an ask waits (see "Asking for a
  reviewer model and effort" below) and a request sits in "Waiting".
- **Asking for a reviewer model and effort (1.0.52)**: say it in the request: "review PR 12 on fable at xhigh", "/lean review ... model=opus
  effort=high", "at max effort", "opus high". A script (`hooks/reviewask.ts`, never a model) reads the words: a model by a cue (`on`, `with`,
  `using`, `model:`), a key (`model=`), a pair ("opus high") or a full id (`claude-fable-5-2`); an effort (low, medium, high, xhigh, max; "x-high",
  "extra high", "maximum" too) by a key, the word "effort" after a cue or before the value, or "at <effort>" that ends the clause ("at max effort", ", x-high effort"). A bare "opus", "a high level overview"
  or "fable.ts at high risk" is a topic, not a request; two different models or efforts are an error that names both. There is no new tool field:
  a review thread keeps the words it was started with in its marker (the mod's store; the reply says what will run), and in your own thread
  `lean_review prepare` takes them in the existing `model` input as one string: `"fable"`, `"fable:xhigh"`, `"opus@high"`, `"xhigh"` (an effort alone).
  The rules:
  1. **The ask wins, once.** It beats `review.model` / `review.effort` for that one review (not for the next), at the light level too, and a review
     that was asked for is never skipped as "already reviewed". Without an effort in the ask the usual rules choose it; without a model, the config
     or the risk rules do.
  2. **Fable counts as sonnet or better for the push gate**, opus too; only haiku and an effort below high are refused. `review.effort` and an ask can be
     `xhigh` or `max`, which count as high and are never lowered by the push-bound rule. The signed record carries the model alias (`fable`, `opus`) and the
     effort the mod chose at prepare.
  3. **Cost is said up front.** When the ask is above the default (sonnet at high) the `reviewer:` line, the plan question and the reply that starts a
     review thread say which model and effort run and that it costs more than the usage estimate (the estimate counts earlier sonnet passes; it is not
     scaled for the model).
  4. **The runner ceiling still applies.** The reviewer is a read-only runner: `readers.model` / `readers.effort` (per job `check`) cap an asked review.
     Above it prepare, and the start of a review thread, refuse with the reason and the `lean_config set` that lifts it. Nothing is lowered to fit and no
     thread is created. opus and fable still need your Approve in the desk's question (the reply carries it, with the run count and the limit); until then the review waits and is **not** run on sonnet in its place
     (a config `review.model` keeps its sonnet-meanwhile rule).
  5. **Effort comes only from the reviewer Agent call's `effort` field** (`agents/reviewer.md` says high). Prepare prints `pass effort: "xhigh"`; if the
     Agent call has no such field or refuses it, the thread reports blocked ("effort xhigh not applied") and never names an effort that was not applied.
     The gate trusts the effort the mod chose at prepare: it cannot see what the Agent call really ran at. The signed record therefore says xhigh or max as soon as prepare chose it, before anyone knows the call carried it: that rests on the prompt rule above, the same trust `high` always had.
- **Reviewer effort (1.0.47)**: `review.effort` is `auto` by default (also low / medium / high). `auto` follows the size and the risk of the
  change (a script, no model; sizes are the numbers prepare already has):

  | change | effort |
  |---|---|
  | area review (a diff above 300 files / 20000 lines) | high |
  | risk unknown (no changed file listed, lists cut) | high |
  | any risk reason above (security, concurrency, migration, public API, ...) | high, small or large |
  | light risk, large (over 8 files, 200 lines or 30 KB of diff) | high |
  | light risk, small (docs / tests only counts as light) | medium |

  **The push gate is not auto.** A review before a push (`level: "full"` of your own branch, or `effort: "high"` in the call: how
  prepare knows, by script) always runs at high, without a question, and its record carries the effort and model the mod chose at prepare
  (signed with the green flag). The gate (`git push` guard, `lean_thread push`) opens only for a green record at high effort on sonnet or
  better; a medium record, a lowered one or an old record that does not say its effort is refused with "the push gate needs a review at
  high effort (sonnet or better); this one ran at <effort>: run lean_review again with effort high" (the user's own approve-push still
  works). A review below high says so ("reviewed at medium effort (review.effort auto, small change, light risk); this review does not open
  the push gate"). The gate trusts the effort and model the mod chose at prepare: it cannot see what the thread's Agent call really ran
  at. A later light prepare of the same sha replaces the note (the gate then refuses: prepare full again). A green record below high
  effort reads "light, not green for push" in the desk's report digest, the pane, the overview and the evidence, and is never "ready to
  push" (1.0.58); `lean_thread ask` still shows "green" for it. What it saves is not measured. The auditor keeps its own effort (high): it is started from the scripts skill's brief, not from a prepare.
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

**One question, the right branch (1.0.50).** The desk asks ONCE, naming the sha, the REMOTE branch (the PR's source branch when the
thread owns a PR, else the branch) and, when the review is not green, that it pushes without one. `approve-push` signs what the user
saw into the approval: `name` (the remote branch) and `on: true` (a push without a green review). `push` then pushes
`<sha>:refs/heads/<that branch>` and opens or finds the PR for it. A `name` that differs from the approval's is refused. With no
branch in the approval the thread's branch is pushed, unless the thread owns an open PR (read-only `az repos pr show` / `gh pr view`,
same repository as the push remote, not a review thread's) from another branch: the push then refuses, keeps the approval and names
the PR's branch, so a stray remote branch is never created. A protected, default or guarded remote branch is refused like a local
one. A worktree registered as SHARED is never taken over, but the push runs from it when its HEAD is the approved sha (the push needs
only the sha; the registry stays as it is). A missing or low review without `on: true` still refuses. The review the push gate judges is the whole-range green or the chain of delta greens
described below; `on: true` waives that gate exactly as before (a chain with a gap is refused unless the approval carries `on: true`).

## One review plan, and the push gate's chain (1.0.50)

**One question, not three.** A big review used to meet its stops one by one: the cost above `review.askAboveTokens`, "range looks wrong" (and the forge's file count, which no `confirm` covered), and, never said, that a thread's reviewer passes run outside the subagent cap only 6 per session, so 46 passes need restarts. Each was a new question and a new `prepare`. Now `lean_review prepare` collects every limit a yes can lift (cost, range, forge count, a held review) and, when there is one, answers once with the PLAN: range (merge base..head, files, lines, commits), areas, reviewer passes, expected usage tokens, restarts of the thread, and each limit. The thread asks the user ONE `lean_ask` and runs `prepare` again with `confirm: true`: that one yes covers all of them, an area pass of the confirmed review is not asked again, and nothing restarts. The plan is remembered in the mod's store; a later `prepare` whose plan differs (another merge base or head, area count, or a cost in another million) prints a NEW plan once ("the plan changed since the user said yes"). Limits no yes lifts (the weekly or 5h cap, the window block) still stop at once and are not part of the plan. Not tested live: only canned git, ledger and forge answers.

**A delta can be green: the chain.** A review that continues a gate-OK green record (`since`, or the last carried sha) of the SAME merge base is checked over the delta only and records `from` (the sha it starts at) next to `mb` (its merge base); both are signed with the green flag, so a session cannot re-point a link. The push gate (`git push` guard and `lean_thread push`) then takes the pushed sha B when it is covered by a gap-free chain: a green whole-range record at A (same merge base) and green delta records A..B, each at high effort on sonnet or better. It checks with git, in the pushed worktree: every link's start is an ancestor of the link, the merge base is an ancestor of every start, and the merge base of the base branch and B is still the recorded one; so a rebase or force-push that changes A's ancestry, a merge of the target, a delta that starts anywhere but at a green sha, a delta alone (no whole-range green behind it), a start reviewed against another merge base, and a whole-range record from before 1.0.50 (no `mb`) all refuse with the reason and "run lean_review prepare with level full". An unreviewed commit still has no record and is refused as before. The record answer prints `push gate covers: whole range <mb>..<A>, delta <A>..<B>`; the pushed sha is the last link, up to 12 links. Not tested against a real Azure DevOps PR.

## What a green review must prove (1.0.57)

Three gaps a field report showed (1.0.55), closed by script, with no new tool field:

**The type check / build ran.** Tests transpile without type checking, so a green review let a compile error through. `lean_review prepare` (level full, your own branch) finds the check of each changed package: the nearest folder above a changed code file with a `package.json` script `typecheck`, `type-check`, `check-types`, `tsc`, `check` or `build` (run with the package manager its lockfile names), else a `tsconfig.json` (`npx tsc --noEmit`), `Cargo.toml` (`cargo check`), `go.mod` (`go vet ./...`), a `.sln` / `.csproj` (`dotnet build`) or a Makefile target `typecheck`, `check` or `build`. The prepare text names each one as `lean_run {command, cwd}` (docs and images ask for none). `lean_run` notes the command, the folder, the exit code, the commit and whether tracked files were uncommitted; `record` refuses green until the same command passed in the same folder on the reviewed sha with a clean tree (`lean_run gates` counts when the gates it ran held the command; the tree state is taken before the run, and the newest passing run of each command and commit is kept past the run ring). Turn it off per project with `review.typeCheck` (`{"proj-a": false}`, or `"*"` for all).

**Every reviewer got the whole brief.** `prepare` keeps the parts of the reviewer brief (the diff hunks, the lists, the lessons, the security pass, the instructions) in `~/.lean-agent/review-briefs/<tN>.<head>.<level>[.<area>].json`, its sha256 in the mod's store (one note per head, level and area: another prepare does not replace it). Every `lean-agent:reviewer` Agent call of the thread is checked against the note its prompt names (the head in its `Range:` line) and noted with its model and effort. `record` judges the passes of the latest prepare of the sha (as many as it planned), whole-brief passes first: a pass whose brief left a part out is refused green with what is missing; running only that pass again with the text unchanged is enough. The refusal says, per missing part, the expected and the seen length and short hash and the first differing character with an excerpt of both, and names the brief hash it compared (kept with each pass in the mod's store, `review.calls.<tN>`). Area and external records are never green, so these proofs, the type check and the degraded mark apply to the whole-range green only.

**A weaker review is said, not hidden.** A pass on a smaller model or a lower effort than prepare planned, fewer passes than planned, no pass seen at all, or a usage ledger that shows a reviewer request served by a smaller model (near the usage limit) still records green but marks it DEGRADED in the mod's store, and the record says why. The desk's `push` of a degraded green is refused until the user chose it: the desk asks ONE question (review again / push with the weaker review / stop) and a yes is `approve-push` with reason `DEGRADED-OK: ...` (a signed flag of the approval). `review.degraded` `rereview` makes it a hard rule: such a review is never green and never pushed. A degraded green is not "already reviewed": prepare runs again. A delta review is degraded when any link of its chain is. Not tested live: only canned git, ledger and Agent calls.

**Long briefs and gate refusals (1.0.61).** A thread's own tool results are cut to `threadToolResultChars` (default 8000, `cap.ts`), the middle dropped. A prepare text over that cap reached the thread without its middle (the diff hunks, the lists or the lessons), so a faithful paste of what the thread saw was refused as a cut brief, and a copy pasted from the saved output (Read adds line numbers) failed too. Now such a brief goes to `scratch/review-brief-<head>.<level>[.<area>].md` and the prepare text ends with a `REVIEWER BRIEF FILE <path> (head <sha>)` line (it says `CHANGED CODE ONLY`, the filter marker) and the `allow-cmd:` line: the thread gives the reviewer those two lines, unchanged. The mod checks that the prompt names exactly that path, that the file's hash is the one prepare wrote, and reads the reviewer's reply for the `brief read <token>` line the file's last line asks for. A token of another brief is refused; no token at all only marks the review DEGRADED ("the reviewer did not confirm reading the brief file to its end"), so the push question says so and you choose (`review.degraded` `rereview` makes it a hard rule). A changed or missing file asks for a new prepare and every pass; a file that cannot be written refuses the prepare. A short brief is still pasted as before. A full record that is not green only because of the brief gate (a cut brief, a changed brief file, a degraded review under `rereview`) does not lock the sha: `prepare` on it gives the brief again (a new brief note), so one clean re-run is possible; blocking findings still answer "fix the findings and commit", and a type check refusal says to run it and record again (no new prepare). Known limits: the file is hashed when the pass ends, not when it starts; a background reviewer's reply is not seen, so its token is not checked; the refusal quotes only the seen text (the expected part by length and hash). Not tested live: a real reviewer reading the file to its end.

## Reviews cover only changed code (1.0.31)

A review reports on the lines the change adds or edits, and nothing else. The reviewers are handed the diff, not the repository: the brief of each pass carries the changed hunks with their new-side line numbers (cut to a size budget; over it, the file list and the line ranges), and says: report only on lines in these ranges, every finding is `file:line` of a listed range plus a one-line reason. An area review gets its whole diff in one file, `scratch/diff-<area>.patch`.

The tool checks it again, at `lean_review merge` and `lean_review record`, and drops (and counts) every finding that is not anchored on a changed line: no file, or a file the PR does not change; no line, or a line outside every changed range (a removal is reported at the line where it was cut); a finding about something absent ("no rate limiting", "missing validation") that names no changed line; a `tests`, `docs`, `scope` or `completeness` finding that names no changed file. A dropped finding names the ranges that would be accepted. `review.contextLines` (default 0; 1.0.29 to 1.0.30 used 3) keeps findings within that many lines of a changed range.

**The range.** For a PR ref (`lean_review prepare` with `ref`) the range is what the forge shows as the PR change: when the head is the PR's merge commit, the base is its FIRST PARENT, so only the PR's own commits are reviewed; otherwise the merge base of the target and the source head. On GitHub the forge's own file list is the ground truth: when the git range holds more files, it is cut to the forge's and the reply says "range corrected to the PR's own files". `base` accepts a branch, `parent1`, `merge-base`, or any commit sha of the PR's history (its refs are fetched first). If the range holds more files than 20 times the files the PR's own commits touch, or more than `review.maxFiles` (default 150), `prepare` refuses with "range looks wrong: N files / L lines for a PR of K commits"; the thread asks you and goes on with `confirm: true` only when you say so. A review thread, its workers and its reviewers never pull, merge, rebase, reset, commit or switch branches in the PR's checkout (the guard refuses it).

If the PR diff cannot be read, `merge` and `record` refuse with "could not read the PR diff: review not recorded" and write nothing: a review is never recorded unfiltered. A PR too large for one review is split into areas built only from its changed files ("N changed files, M changed lines"), never from folders. The reviewer's JSON block is saved to `scratch/review-<area>-<pass>.json` when it answers, so a restart does not lose it; the reviewer has one budget, 16 tool calls. The review summary says what the filter did (`reviewed 12 changed files (340 lines); 3 findings dropped: outside the change (files: ...)`) and names the lean-agent version the thread ran; a review thread older than 1.0.29 is told to restart first.

#### A later prepare replaces the earlier one (review threads)

The mod keeps ONE prepared state per thread and PR ref: the last `lean_review prepare` (an id like `p2`, its time, head, range, file and area counts, the forge's own file count). Prepare the same PR again (a new base or a newer head) and the new prepare **replaces** the old one; the reply says so ("replaces the earlier prepare of 14:05: 6 areas / 1200 files; now 1 area / 7 files"). The area records of the replaced prepare move into the record's `superseded` history and are never required. `lean_report` done checks the areas of the last prepare only and names it in a refusal; it is also refused, with "the range of the last prepare looks wrong; prepare again", when that prepare holds more files than the forge lists for the PR. `lean_review reset-prepare` (optional `ref`) drops the prepared state of a ref, keeps its records as history and says what it dropped, so a thread is never stuck on stale areas. Not tested against a real Azure DevOps PR whose head is a forge merge commit.

## Security pass, shared lessons and merge-only syncs (1.0.57)

**The security pass.** A review whose change touches auth, routes, permissions, crypto or gateway config gets a short security checklist in the reviewer's prompt (`SECURITY PASS (...)`, and `"security"` in the `LEAN-REVIEW-PREP` meta with the reason). A script decides, no model: the words of the changed code files' paths (auth, login, session, token, route, controller, policy, rbac, crypto, secret, gateway, ingress, cors, ...; docs and tests do not count) and the added lines (route declarations of the common frameworks, `[Authorize]` / `[AllowAnonymous]` and their kin, crypto calls, a secret literal, a rate limiter). The checklist is `templates/security-checklist.md`: authn/authz on every route, one-time-code and token reuse and expiry, ownership of client-supplied ids, rate-limit rules against the real routes, token revocation, secrets, audit logging, input validation and injection, crypto misuse. A gap is a finding on the changed line that opens it (the route, the handler, the limiter rule): the changed-code filter still applies. `review.security`: `auto` (default), `on` (every review), `off` (never; it loosens a safety rule, so it changes only on your own words).

**Lessons shared through the repo.** Lessons in the local store (`~/.lean-agent/<project>/review-lessons.jsonl`) reach only your own reviews. A repo can carry them for the whole team: `.lean-agent/lessons/*.md`, each file with `paths:` frontmatter (the globs, as in a rule file; optional `topic:`, `family: shared-helpers`, `broad: true`) and one lesson per bullet. `prepare` reads them from git at the merge base (a change cannot add lessons to its own review), merges them with the local store (a line the store already holds, same or near-same text, is offered once, as the local one) and offers them by the same rules; their ids read `#r1`, `#r2`. `lean_review` `lessons-list` with `apply: true` and `repo` (or `worktree`: a registered worktree of the project, never the main checkout) writes the store's live lines in that format, grouped by topic and paths (`security-src-auth.md`), skipping lines the repo already has; a second export adds nothing. It commits and pushes nothing: the thread reviews the files, commits them, and the push goes through the review gate and your yes at the desk as any other change.

**Dead lesson paths.** A lesson whose path pattern matches no file of the repo is never offered by that path. `prepare` (a `WARNING ... lesson path pattern(s) ... match no file in the repo` line for the thread, at the head) `lean_rules` check (against the project's HEAD) and the doctor (a row per project: the last line either found, since the doctor runs no git) name them, local (`#12`) and repo (`#r3`) ones; fix local ones with `lessons-check` / `lessons-repair`, repo ones in their file.

**Merge-only syncs.** A sync (main merged into develop) used to be reviewed as new code: the range held everything main brought, and findings about code already on main kept the push gate shut. Now git decides, no model: when every commit on the range's first-parent line is a two-parent merge whose other parent is already on the remote copy of an integration branch (the base, the remote's default branch, `main`, `master` or `develop`; never another pushed branch and never the branch's own; the work's `branch` must be given), and every merge but the head equals git's own auto-merge (`git merge-tree --write-tree`, git 2.38 or newer), the review covers only the head's difference from its auto-merge: the hunks resolved by hand. `prepare` says `MERGE-ONLY SYNC` (and `"sync"` in the meta) and lists only those hunks; with nothing resolved by hand it says to start no reviewer and record `{"verdict": "approve", "findings": []}`. Such a green needs no reviewer pass, type check or brief proof and is not degraded; with hand-resolved hunks those gates apply to them as usual. `merge` and `record` keep a finding on a hand-resolved line as usual and list one on other changed lines of the range as a **follow-up** (`follow-ups (merged code, not blocking)`, kept in the record's `followups`): it never blocks the push gate. A range with a commit of its own, an octopus merge, a merged parent on no remote integration branch, an earlier merge resolved by hand or an old git is reviewed whole, as before, and `prepare` says why. Not tested live: the specs use canned git answers (`syncOf` was tried once on a real repository with a clean and an amended merge).

## Pull request guidelines and review votes (1.0.31)

A review used to post its comments and leave the PR without a state. Now the comments and the state go in one request, and a PR is checked against the repo's own guidelines before it is created. Every write keeps the usual pattern: a typed action, the exact text on the card, your Approve, the token only on stdin.

**Waiting for author, with the comments.** When a review thread asks to post its comments on a PR and the review is not an approval (a posted comment is blocking, major or minor, or the verdict is not green; a script decides), the same request ends with ONE vote item for that PR: Azure DevOps `ado-pr-vote wait-for-author`, GitHub `gh-pr-review` with `request-changes` and the body "N comments: M blocking". The card lists it last ("then: set the PR to Waiting for author"); one Approve covers all, in order: comments first, the vote after them, and when every comment fails the vote is not sent. A batch of PR comments for one PR may hold up to 60 comments plus this one vote; any other mix stays at 10. The vote is never covered by the own-PR default or a standing approval. A review with no comments and a green verdict proposes `approve` (asked), or nothing when the PR is yours; the mod never approves a PR the thread opened or a PR you wrote, and never completes a PR. After the author pushed and every thread is fixed or closed, the review thread proposes ONE request: reset the vote or approve (asked).

**GitHub reviews.** `gh-pr-review {repo, pr, event: comment | request-changes | approve, body?}` posts `pulls/<n>/reviews` through `gh api` (argv, no shell, the text on stdin), with `commit_id` = the head commit read right before it is sent. `comment` and `request-changes` need a body.

**What the mod checks by script.**

| Check | What it does | Switch |
|---|---|---|
| Guidelines (`guide`) | Reads the PR template, CONTRIBUTING, CODEOWNERS and the title style of the last 20 merged PRs; a short record per project, read again only when those files change. `lean_run {pr-guide: true}` shows it, `{pr-guide: {title, body}}` checks a text. Before the PR is created the push refuses a text whose title does not match, with an empty template section, without a work item when the history links them, or without a test line when a `lean_run` is on record, naming each part; the approval is kept. A `lean_report` that says "ready to push" gets the same check on the intended title and description (`PR title:` / `PR description:` lines, a fenced block, or the last text given to `pr-guide`); when it fails the answer carries a skeleton (the template's sections, the thread's own work item as `Related work items: #<id>` on Azure DevOps, the GitHub form on a GitHub repo, plus the `prs.requiredText` lines), and the push refusal carries it too. | `pr.checks.guide` |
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
- **Custom fields (1.0.56).** A required custom picklist field (a Bug that needs `Custom.ProductArea` to become Active) is sent only when YOU list its reference name in config `ado.extraFields` (default empty; `Custom.*` is a prefix entry, your explicit choice; the guard never extends the list). It goes in the existing `fields` map of `ado-workitem-create` / `-update` (no new tool input), shows in the desk's approval text as `Custom.ProductArea (custom field): Web`, and is sent as `{"op":"add","path":"/fields/Custom.ProductArea","value":"Web"}`. The check (`wifields.ts`): reference name shape `Namespace.Field` only; `System.*`, read-only fields (state change, activated / resolved / closed by or date, stack rank), identities, and link / URL / relation fields are refused even when listed; values are text (at most 1000 characters, passed as given, trimmed), a number or true / false. A field that is not listed is refused naming `ado.extraFields`; the list is read again before the send. When the server answers a send with a rule error (HTTP 400 `TF401320 ... Rule Error for field Product Area. Error code: Required`), the reply names the field (its reference name and the allowed values, read-only from `_apis/wit/workitemtypes/<type>/fields?$expand=allowedValues`), says it is required for that transition and how to allow-list it; if the lookup does not answer it keeps the server's words and the config hint (`hooks/adofieldhelp.ts`).
- **One approval for many work items.** A `batch` of only `ado-workitem-update`, `-comment` and `-create` items may span several work items of ONE organisation and project (never a PR in it, never two projects): up to 30 items (`actions.batchWorkItems`, 1 to 60; a batch of PR comments keeps 60). The question and the card show one numbered line per item, grouped by work item ("WI 4210 (2)" / "1. update: assignedTo joe@example.test"); the items run in order and an item sees the effect of the ones before it (assign first, then the state). Up to `actions.maxPending` (default 10, was 5) requests may wait for you per thread; the refusal says how many wait and suggests one batch.
- **Items a thread created itself are its own.** When a create succeeds the mod records id, organisation, project, thread and time. Such a work item may be assigned and moved without the "unassigned: not moving it" refusal (the create ran with your identity and approval); one assigned to someone else stays refused, and so does any other unassigned item ("WI 4210 is unassigned: not moving it; items this thread created are allowed"). Within one write or one batch, an item that is assigned to you first counts as yours for the state change after it.
- **"Assign to me".** `assignedTo` `me` / `@me` is the identity the Azure DevOps login belongs to (`connectionData`, read once per session); your own account name needs no lookup. Any other value is looked up in the organisation's identities BEFORE the request is shown; one that is no identity ends as a plain message ("no Azure DevOps identity matches 'x@y': use 'me' or the uniqueName ...") instead of an HTTP 400 after your Approve, and the account name the lookup returns is what is sent.
- **Defaults, the state after the merge, generic fields (1.0.60).** Config `workitems.defaults` adds area, iteration, assignee and more to a create, marked in the question; after the thread's PR merged the mod asks once to move its own Task or Bug (`workitems.mergedState`); a work item left at the project root or unassigned is named. See [Work item defaults and the state after the merge](actions.md#work-item-defaults-and-the-state-after-the-merge-1060).
- **What counts against which limit.** Every Azure DevOps write reply and `action-list` say it: "create budget: 12 of 40 writes used (only create kinds count); updates, comments and votes do not count against it; pending: 3 of 10". The 40 writes belong to a standing "create" approval and are counted per create write only.

Not tested live: a real Azure DevOps WIQL query and `connectionData` / `createdBy` / `System.AssignedTo` answers (canned JSON in the specs); the 1.0.38 work item writes (the patch bodies, the HTML fields, the path check, the identity lookup `vssps.dev.azure.com/{org}/_apis/identities`) were not sent to a real Azure DevOps either.
