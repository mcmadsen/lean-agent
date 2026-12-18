# Worktree setup step (`hooks.worktreeCreated`, 1.0.56)

A fresh worktree has no installed or built linked packages: a thread then runs only some specs, or hits unresolved imports,
and CI finds what was missed (a lint error reached a PR). A memory rule is easy to skip, so lean-agent runs the step itself.

**What it is.** A per-project setting that names an ADOPTED script (`lean_script`). lean-agent runs it, as a script and never
a model, after it creates or adopts a worktree: a thread start, a reopen / resume, and `lean_worktree register`. All of them
pass one helper (`hooks/wtsetup.ts`, called from `registerOwn` and the thread start).

**Config** (`lean_config`, sensitive: it runs code):

| Key | Meaning |
| --- | --- |
| `hooks.worktreeCreated` | `{"proj-a": "wt-setup"}`: project to adopted script name (`"*"` = every project) |
| `hooks.worktreeCreatedTimeoutMin` | minutes before the script is killed and counted FAILED (default 10) |
| `hooks.worktreeCreatedEnv` | `{"NAME": "value"}`: variables besides PATH, HOME, LANG, TZ. PATH may be set too (1.0.58): it replaces the default one, and `$PATH` in it keeps that: `{"PATH": "/Users/me/.nvm/versions/node/v22/bin:$PATH"}`. Only absolute directories are kept (an empty or relative entry would resolve inside the worktree); none left: the default. The session environment is never passed |

**Contract of the script.** Idempotent. Run as `<its run line> --worktree <dir>` with the worktree as cwd, under `env -i`.
Its LAST output line is `SUMMARY: OK` or `SUMMARY: FAILED`; anything else, a non-zero exit or a timeout counts as FAILED.
Expect about a minute on a fresh worktree and under a second when nothing is stale. Never retried; one desk notice on FAILED;
the output is logged (`~/.lean-agent/logs/worktree-setup-<tN>.log`, tail kept).

**PATH** (1.0.59). The default is `/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin`, then the absolute
folders of the PATH lean-agent itself got that are not in it yet (that PATH can be minimal: an app started from the dock). The
same default as a scheduled script ([Schedules](schedule.md)). Tools in your home (nvm's `node` and `yarn`, `~/.local/bin`)
are not in it: add their folders with `hooks.worktreeCreatedEnv` `{"PATH": "<dirs>:$PATH"}`. A run line cannot name an
interpreter by its path (`lean_script` wants a bare `python3 {script}`); the PATH is the way to choose which one runs.

**A command not found** (`env: python3: No such file or directory`, `pnpm: command not found`): the FAILED line, the record and
the desk notice name the command and the fix: `command not found: pnpm with PATH=...: set hooks.worktreeCreatedEnv {"PATH": "<dirs>:$PATH"}`.

**Trust.** Only the adopted version runs (an edited copy is refused). The first run of each adopted version in a project is
asked at the desk (Approve there is the written yes); a new adopted version asks again. Until then the setup is `pending`.

**What the thread is told** (per-thread text, nothing added to the static guide): `worktree setup: OK`, or on FAILED the
output tail and the rule that it must NOT report lint, test or build as passed. The state (ok / failed / pending) is kept on
the worktree's registry entry and shown by `lean_doctor`.

## Example: a pnpm monorepo

`@org-a/shared` and the api clients must exist before specs resolve. Script `wt-setup.sh` (propose it with `lean_script`,
audit, adopt; run line `bash {script}`):

```sh
#!/bin/sh
# usage: wt-setup.sh --worktree <dir>
set -e
[ "$1" = "--worktree" ] && cd "$2"
pnpm install --frozen-lockfile
pnpm --filter @org-a/api-client run generate
pnpm --filter @org-a/shared run build
echo "SUMMARY: OK"
```

Set it: `lean_config set hooks.worktreeCreated '{"proj-a": "wt-setup"}'`. On failure the script should end with
`SUMMARY: FAILED` (a `set -e` exit is FAILED as well).

## Rules PRs (1.0.56)

A rules PR (the `rules-pr` skill) is always a draft and has no work item: branch `rules/<yyyy-mm-dd>` (no id), the push forces
`draft: true`, and creating, linking or updating a work item for it is refused. It is recognised by a signed marker that
`lean_rules pr-plan` writes into the plan record when run in a worktree on a `rules/` branch.
