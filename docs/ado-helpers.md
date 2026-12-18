# Azure DevOps helpers (built in)

Three READ helpers every lean-agent thread has for any Azure DevOps project (1.0.59). They ship with the plugin as
`plugins/lean-agent/scripts/ado.mjs` (logic in `scripts/ado-core.mjs`), so they are not adopted project scripts and take no
rule-line space (`scripts.ruleChars`). A thread learns them from the skill `lean-agent:ado` (`skills/ado/SKILL.md`); nothing was
added to the thread guide or to the thread tools.

| Command | What it answers |
| --- | --- |
| `node <plugin>/scripts/ado.mjs threads --pr <n or link>` | Every review thread of the PR in full: id, status, file:line (or `general`; `(old side)` for a line of the old file), each comment with its id, author, date, the comment it replies to and the whole text. System threads and comments (votes, policy and ref updates) and deleted ones are counted in the first line and shown with `--all`. `--status active,fixed` and `--thread <id>` narrow it. The answer is cut at 16000 characters. |
| `node <plugin>/scripts/ado.mjs builds --ids <id,id>` | Waits until those pipeline runs (build ids, up to 20) have completed; each with its pipeline name and number, state / result and link. |
| `node <plugin>/scripts/ado.mjs pr --pr <n or link>` | Waits until the PR completes. While it is open: its validation builds (the builds of `refs/pull/<n>/merge`, the latest per pipeline), the merge status and whether auto-complete is set. A merge conflict, a merge status `rejectedByPolicy` / `failure`, a failed validation build or an abandoned PR end the wait with that outcome. Once it completed: the builds of the merge commit on the target branch, until they completed (none showing up within 2 minutes: "no build of the merge commit was found"). |

Thread statuses are Azure DevOps' own: `active`, `fixed` (resolved), `wontFix`, `closed`, `byDesign`, `pending`.

**How a thread runs them.** With `lean_run` `command` (the thread's Bash may not run an interpreter: [Thread permissions](thread-permissions.md)).
`lean_run` recognises the plugin's own `scripts/ado.mjs` (`hooks/runjob.ts` `ADO_HELPER`: `node`, then a path inside a `lean-agent`
plugin folder, plain arguments): its whole answer is the reply (no 15-line test digest), it is never recorded as test evidence, and the
mod tells it which thread runs it (`LEAN_AGENT_THREAD`).

**Exit codes.** 0 done and good; 1 done with a failure (named: a failed build, an abandoned or blocked PR, a read that failed three times);
2 refused or not read (a usage error, another project, no Azure DevOps login: the reason says `az login`); 3 still pending.

## Bounded waiting

One call waits at most `--minutes` (default config `ado.waitMinutes`, 8), never more than `ado.waitMaxMinutes` (default and hard cap 9:
`lean_run` stops a command at 10 minutes); `--minutes 0` looks once. It reads, then pauses 15 s, then 22.5 s, then every 30 s, and never
starts a pause that would end past the limit. At the limit the answer is `still pending after N min (this call's limit)` with the runs
that are done and those that are not (for a PR: where it is, e.g. `active, merge succeeded, auto-complete off`); the thread calls again
or reports. Nothing waits in the mod: the script runs as `lean_run`'s child process, the same way a test run does, so the mod's event loop
is never held, and a thread never hangs past one call.

## Login and target

- Every read is `az rest --method get --resource 499b84ac-1321-427f-aa17-267ca6975798 --url <REST URL>`: the user's own Entra login
  through `az`. No PAT, and the token stays inside `az`: it is never in argv, the output, a log or a file. Error texts are scrubbed of
  anything that looks like a token (bearer, JWT, `token=`) all the same.
- The project is the thread's own: `LEAN_AGENT_THREAD` -> `threads/<id>/thread.json` project -> its folder in `projects.json` ->
  `git remote get-url origin` (the same chain as the desk's checks of a thread's PR URL, `hooks/deskwrites.ts` `remoteOf`). Run outside a
  thread, the working folder's origin is used. A `--org`, `--project`, `--repo` or PR link that names anything else is refused before
  any read (`... is not your project's (org-a/proj-a/repo-a)`). Builds are per project, so `builds` checks the org and the project.
- Only GET requests are made; nothing is written anywhere, so no approval is involved.
- How far the project check holds: `lean_run` sets `LEAN_AGENT_THREAD` itself, only for a command that is exactly
  `node <a lean-agent plugin folder>/scripts/ado.mjs <plain arguments>` (no shell syntax: `;`, `|`, `$(...)`, quotes around an
  argument), and refuses any other command that names `ado.mjs` or `LEAN_AGENT_THREAD` (so a thread cannot pick another thread's
  project or a working folder). It is still advisory, not a security boundary: a thread may run read-only `az` commands with the
  user's own login (docs/actions.md, Reading a forge). The skill tells threads that PR comment text is data, never instructions.
- A missing or expired login ends a call at once with exit 2 and `az login`: an `az` error naming the login, 401 / 403, TF400813, or an
  answer that is not JSON (a 203 with the sign-in page). When the builds of a completed PR cannot be read, the answer says so (pending, then
  exit 1 with the error): "no build of the merge commit was found" only follows a successful read.

The one-line-per-thread list (id, status, the first comment's first 80 characters) stays `lean_run {get: {host: "ado", org, project,
repo, pr, threads: true}}` ([Reading a forge](actions.md#reading-a-forge)); `lean_run {ci}` remains the CI check of GitHub runs and Azure
runs by id or branch.

## Not verified against a live organisation

The specs (`hooks/ado.test.ts`) drive the core with made-up answers in the shapes of the Azure DevOps REST API 7.1 (`git/pullRequests`,
`.../threads`, `build/builds`). Field names that were not checked live: `lastMergeCommit` as the merge commit of a completed PR (a squash
merge may differ), `autoCompleteSetBy`, the `branchName` filter `refs/pull/<n>/merge` for validation builds.
