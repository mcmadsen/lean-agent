---
name: rules-pr
description: Turn learned project rules into a DRAFT pull request on the project's own CLAUDE.md files and .claude/rules. Run in a thread. Use for "propose a rules PR for <project>", "upstream the learned rules", or after such a PR merged.
argument-hint: <project> [--min-sessions N] [--min-days N]
roles: desk, thread
---

# Rules PR

(thread only) `lean_rules` is deferred in a thread session: load it first with ToolSearch (`select:mcp__lean-agent__lean_rules`).

## Desk

`/lean-agent:rules-pr <project> [flags]` runs in a thread, never on the desk: `lean_thread` action `new` with `project` and `text` "Run lean-agent:rules-pr for <project> <flags>; report the draft PR link". No project: ask which (`lean_thread` `projects`).

## Thread

Run in a thread. The project's learned rules (`~/.lean-agent/<project>/rules/`), its load log, the review lessons and the workers'
missing-context reports become a draft PR on the project's repo. **Scripts over models**: `lean_rules` `pr-plan` computes every
count, match and estimate without a model (files and their tokens, which load every session, duplicates, stale lines, sections
to move, rules worth adding with their evidence, tokens before and after). You write the edits and the PR text from the plan.
Copy numbers from the plan; never recount, round or estimate them yourself. **The PR extends the repo's existing rule setup, never
adds a parallel one**: every line goes to the file that already owns that code, and a small PR (10 good lines) beats a big one.

**Hard rules**
- Never touch `CLAUDE.local.md` (the plan lists it as local: it counts for tokens, is never changed) or any user memory
  (`~/.claude`, `MEMORY.md`), and never write into `~/.lean-agent` or `<repo>/.claude/rules/lean-agent/` (lean-agent's own copies).
- Team files and the PR never contain lean-agent tool names (`lean_*`), thread ids (`tN`), costs, the user's paths (`/Users/...`,
  `~/...`), emails, or PR and ticket numbers from elsewhere. The plan already leaves out lines that do (`unsafe` lists them);
  rewrite, do not paste.
- Keep every team instruction's meaning: a line is removed only because the same instruction stands elsewhere in the repo's files
  (`repoVsRepo`) or because the thing it names is gone (`stale`, checked by you in the code first). Moving a section moves its
  text unchanged apart from its heading level.
- A line is added only after you checked it against the code in this run (`git -C <worktree> grep`, read the file). A claim you
  could not check is not written; it goes to your report to the user, not into the PR.
- A line is added only if it is a rule or a trap that reading the file it is about (and its manifest) would NOT show: cross-file
  coupling, a silent failure, a team decision, a correction, a repeated review comment. Never restated commands, versions, file
  lists, descriptions of the code, or session notes (advice about the author's clone, worktrees, shell habits, tool use; a note
  about a current bug is a bug: report it to the user, not in a rule file). The plan's `lines` apply this by script; you judge only
  what it flags (`near`). A rule the plan marks stale is never upstreamed.
- A thread never pushes or opens the PR (step 7). Never the EnterWorktree tool.

1. **Preview.** `lean_rules` `pr-plan` with `project` (the registered checkout is read; optional `min_sessions`, `min_days`,
   `window_days` from the argument). It writes `~/.lean-agent/<project>/rules-pr/plan-<date>.json`, `.md` and `.lines.jsonl` (a
   second run never overwrites the first: the answer names the files of THIS run, use those) and answers with the summary. "NOTHING to propose" (or a project that is not a git checkout): `lean_report` done with that sentence and stop.
2. **Worktree.** The `worktree` skill, `new <project> rules/<yyyy-mm-dd>` (today's date; no work item id in the name) from the project's default
   branch (`git -C <repo> symbolic-ref --short refs/remotes/origin/HEAD`, else `main` or `master`), registered. An existing
   registry entry for that branch is reused. Work only there with absolute paths and `git -C <worktree>`, no `cd`.
3. **Plan against what you edit.** `lean_rules` `pr-plan` again with `repo` = the worktree path (the plan of step 1 may be for a
   different commit; run in the worktree on its `rules/<date>` branch it also writes the mod's signed rules-PR marker into the plan). Read the JSON it names.
   **A rules PR is ALWAYS a draft and has NO work item**: the push forces `draft: true`, the branch needs no id, and creating, linking or moving a work item for it is refused: do not ask for one. Everything below uses this plan. Line numbers in it are for the files as they are
   now: after the first edit of a file find a section or line by its heading and text, not by number.
   - **Map first.** Put the plan's `map` (every CLAUDE.md, AGENTS.md, `.claude/{rules,skills,agents,commands}` file with its
     `paths:` scope, the docs they link) in your own plan: the owner of a line and the duplicates come from it.
   - **Show the table, then ask (nothing is committed before the answer).** Present the per-line table (`lines`: rule, line,
     owner file, keep or drop, evidence, why, `near`) and the new files with `owner.newReason`, and ask the user with `lean_ask`
     whether to go on (they may flip a line). Keep to the answer; with no kept line there is nothing to propose: report that.
   - **Check the near lines.** For every kept line with `near`, and before adding any line to an owner file, read the owner file
     IN FULL (and the doc it links); drop the line if the file already says it in any words.
4. **Remove stale and duplicate lines** (commit 1). The plan matches by words, numbers and negations, not by meaning: read both
   lines before deleting. `duplicates.repoVsRepo`: delete the line in `file` only when it says the same as the one in `sameAs`
   and holds nothing that one lacks (a condition, an exception, a number); otherwise leave it. Delete whole lines of a wrapped
   paragraph, never half. `stale` with `action: remove`: confirm with `git grep` that the names are gone, then delete the line;
   `review` (a path alone may be generated or ignored: `dist/`, `.env`): find the new name and fix the line, or delete it when the
   thing is gone, or leave it and list it in your report to the user (never in the PR). A heading left without text goes too. Commit message:
   `Remove stale and duplicate lines from the Claude files`.
5. **Move path-specific sections** (commit 2). For each `moves` group by `target`: create (or extend, `merge: true`) the rule
   file with frontmatter `paths:` (a YAML list of the plan's globs, quoted) and the section text, then delete the section from its
   file. Check each glob matches a tracked file (`git -C <worktree> ls-files -- '<glob>'`). Commit: `Move area-specific
   instructions into path-scoped rules`.
6. **Add what the team keeps needing** (commit 3). For each `upstream` entry: write the plan's `text` into `target`, the entry's
   `owner`: an existing rule file (keep its own `paths:`; the learned rule's are not copied), a nested `CLAUDE.md`, or a doc, edited in
   that file's own style (its headings, list marks, tone) and placed in its fitting section; update the `owner.index` file when
   there is one. A new file only when `owner.kind` is `new`, exactly at `target` (the folder the repo already uses for that area;
   never a new location of your own), with the entry's `paths:`. No `paths:` means a section of the root `CLAUDE.md`. Team voice:
   short imperatives about the code, no "we learned", no mention of any assistant. Check every line against the code (hard rule).
   Recurring `missing.clusters` that have no rule: add a line only when the answer is verifiable in the code and passes the gate
   above; a `mechanical` cluster is a script's job, not a rule. Commit: `Add area rules the team keeps needing`.
7. **Check, review, report.**
   - `lean_rules` `pr-plan` once more with `repo` = the worktree (it writes its own files; this is the plan the report numbers
     come from): `tokens.alwaysBefore` of the new plan is the "after" of step 3 within a few tokens (estimates are rounded
     per line); when it is clearly higher, find which edit added always-loaded text. Its `stale` has no `remove` left and
     `repoVsRepo` is empty (or only lines you decided to keep).
   - The `review` skill (strict) on the branch against the default branch; fix findings in a new commit and review again.
   - `lean_report` with state `done`, the text starting `ready to push <full sha> (rules/<date>, <PR title>)`, then
     the PR title, `draft: true`, and the PR body between `--- PR body ---` and `--- end ---`. The desk asks the user and pushes;
     you stop there. Never run `git push`, `gh` or `az`.

   PR body: **only what changes for the team**: which files, one line each on why. No lean-agent names, thread ids, costs or local
   paths, and none of the tool's own numbers or findings: no tokens-per-session table, no "conventions that keep being needed", no
   counts of unresolved paths, no near-duplicates it kept, no evidence counts. Those go in your report to the user (the `lean_report`
   text before the PR body), not in the PR.
   ```
   ## What
   <one sentence: what the PR does to the repo's rules; every instruction keeps its meaning. Draft: please check the added lines.>

   ## Files
   - `<file>`: <one line: what was added, moved or removed and why>
   - `<new file>`: new because <the reason no existing file owned it>
   ```
   Report to the user (not the PR): the per-line table as it was written, the token table, the stale counts (`unresolved`), near
   lines kept, which lines came from which learned rule (the plan's `.lines.jsonl`).
8. **After the PR merged** (a later run, when the user says so). The merged text must be in the registered checkout's view of
   the default branch (ask the user to fetch when `git -C <repo> log <ref> -1 -- <a file of the PR>` does not show it).
   `lean_rules` `retire-upstreamed` with `ref` = that branch (`origin/main`): a dry run lists the lean rules and review lessons
   whose text now lives in the committed repo files, and for each rule the lines that are NOT there and would go with it (read
   them: if one matters, add it to the repo first); show it to the user, then again with `apply: true` (needs `ref`): they are
   retired from `~/.lean-agent` into `rules-pr/retired/<date>-<time>/` (backup; a lesson is only marked dropped, reason
   upstreamed, and not learned again) and learn will not write the area again. Then `lean_rules` `sync` with `all: true` to remove their copies from the checkouts, and `lean_rules` `check`
   (it reports duplicates between the repo files and what is left). Report what was retired.
