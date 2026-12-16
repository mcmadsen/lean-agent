---
name: worktree
description: Create, adopt, list, remove and bulk-clean (prune) git worktrees under ~/.lean-agent/worktrees so threads never share a checkout. Use when a thread needs its own branch checkout, a plain `git worktree add` branch must be registered, or worktrees cleaned up.
argument-hint: new <project> <branch> | adopt <path> | list | rm <project> <branch> | prune
roles: thread
---

# Worktrees

`lean_worktree` is deferred in a thread session: load it first with ToolSearch (`select:mcp__lean-agent__lean_worktree`).

Layout: `~/.lean-agent/worktrees/<project>/<branch-dir>` (slashes in the branch become `-`). Registry:
`~/.lean-agent/worktrees.json`, an object keyed `<project>/<branch>` with `{path, repo, branch, thread?, shared?}`.

- **already in one** (config `threads.cwd: worktree`: your first prompt and guide say your working folder IS your worktree): never `new` for the task's own branch; the mod made, registered and trusted it. Use `dependencies` below if it lacks `node_modules`.
- **new**: path of the project's main checkout from `projects.json`; branch name per the `branch` skill.
  `git -C <repo> worktree add <path> -b <branch> <base>` (existing branch: omit `-b`), `<path>` absolute under `~/.lean-agent/worktrees`.
  **Never the EnterWorktree tool**: for a path outside `.claude/worktrees/` it asks a permission prompt that a background thread
  cannot answer, so the thread blocks silently. After creating the worktree work with absolute paths and `git -C <path>`, no `cd`. Then copy learned rules
  into it: call `lean_rules` `sync` with `project` and `repo` = the new worktree path (rules are copied files, git-excluded, and a
  worktree is its own checkout). Register it with `lean_worktree` `register` (`path` = the new worktree): the tool writes the registry
  entry; never edit `worktrees.json` by hand. If the key `<project>/<branch>` is held by a worktree that is gone (or no longer a
  worktree) the entry is replaced; if a live worktree holds it the entry is registered under `<project>/<branch>~2` (`~3`, ...) and the
  answer says so; a refusal always says why (read it, do not retry blindly).
- **setup hook** (config `hooks.worktreeCreated`): when the project has an adopted script set, `lean_worktree` `register` runs it (a script, not a model, `--worktree <dir>`) and its answer ends with `worktree setup: OK`, `pending` or `FAILED`; do not run specs, lint or build as proof, nor report them passed, unless it says OK.
- **dependencies** (after `new`, and after `adopt` when `node_modules` is missing): when the worktree has a lockfile, a
  `lean-agent:worker-haiku` runs the install in the worktree and the result is reported (command, exit code, last lines):
  `yarn.lock` -> `yarn install --frozen-lockfile` for yarn 1 (`yarn --version` starts with 1) or `yarn install --immutable` for
  yarn 2+; `package-lock.json` -> `npm ci`; `pnpm-lock.yaml` -> `pnpm install --frozen-lockfile`. Tell that worker to run
  exactly that command (nothing else) (a worker may edit in the worktree without a grant). **Never symlink `node_modules` from another
  worktree by default**: `link:` / `file:` dependencies can point at per-branch generated code. Only when the install is
  impossible (offline, registry down) may it BORROW from a donor worktree of the same project, and only if the donor's lockfile
  AND every `link:` / `file:` target named in `package.json` / the lockfile are byte-identical to this worktree's (`cmp`,
  `git diff --no-index` on each target); copy, do not link, and say which donor was used. Otherwise report "dependencies not installed" and why.
- **adopt** `<path>`: register a worktree or branch that was made with plain `git worktree add` (for example a PR branch).
  Check `git -C <path> rev-parse --show-toplevel` equals `<path>` and `git -C <path> worktree list` shows it, find the project
  whose `repo` is the main checkout (`git -C <path> rev-parse --git-common-dir`; ask if none matches), take the branch from
  `git -C <path> branch --show-current`, add the registry entry `{path, repo, branch, thread: <this thread>, adopted: true}`
  (refuse when the entry exists for another thread), run `lean_rules` `sync` for it, then **dependencies**. `lean_worktree`
  `register` with `path` does all of the registry part: it checks the path is the top folder of a LINKED worktree of the project's own
  repository on a branch, refuses another thread's entry, and handles a taken key as above. **A path registered to a CLOSED thread (or
  one whose thread no longer exists) is replaced**: the entry moves to the registering thread (`adopted: true`, the former owner in
  `from`) and the answer says so; a path owned by an open, parked or closing thread is refused with the owner and its state named
  (ask it to close it, then register again). The desk's `push` does the same by script when the worktree at the approved sha is a live
  linked worktree of the project owned by a closed thread, so a successor thread never has to edit `worktrees.json`. `rm` of an adopted
  worktree needs the user's yes; it was not created here. The desk's `push` also adopts a worktree nobody registered when it is a linked
  worktree of the project's repository and its HEAD is the approved sha (and no entry has it), so a forgotten registration no longer
  blocks it; register anyway so the branch is listed.
- **reuse**: when the registry already has `<project>/<branch>` and its path exists, use that worktree (say its path)
  instead of creating another; a registry entry without a usable `path` is an error to report, not a path to guess.
- **shared**: two threads may use one worktree only if the registry entry says `shared: true`; otherwise refuse
  and make a new one.
- **list**: `lean_worktree` `list` (entries, each marked ok or STALE: folder gone or no longer a worktree), and show
  `git -C <path> status -sb` for the live ones. Stale entries are dropped by the doctor's `fix`.
- **rm**: refuse when `git status --porcelain` is not empty or unpushed commits exist (`git log @{u}..`) unless the
  user says to discard; then `git -C <repo> worktree remove <path>`. The registry entry is then stale (`lean_worktree` `list` shows it) and the doctor's `fix`
  drops it; a new worktree of the same branch replaces it by itself. Never edit `worktrees.json` by hand.
- **prune** (bulk cleanup, by script, no model): `lean_worktree` `prune` is a DRY RUN of this project's worktrees: one line each, SAFE / KEEP (with the reason) / REVIEW, then
  the totals and the disk the SAFE ones hold (KB). Show it to the user first. SAFE = nothing uncommitted (untracked files that are not ignored count), no unpushed commit,
  the branch merged into the default branch (or its remote branch gone or merged, or its PR closed / merged when the forge answers), the owner thread closed, gone or none,
  not `shared`, not the cwd of a running session, idle for `worktrees.pruneMinDays` (3; 0 = no age rule). KEEP names why (dirty: N files, unpushed: N commits, branch not
  merged: sha, owner t5 open, shared, too recent, running session). REVIEW = git or the forge did not answer: nothing is guessed. Only when the user asked for the cleanup
  and saw the dry run: `lean_worktree` `prune-confirm` removes exactly the SAFE ones with `git worktree remove` (never `--force`; ignored files such as `.env` or `node_modules` go with the worktree and the line says so) and drops their registry entries. The mod checks the user's own typed order ("prune the worktrees", one order = one cleanup): without it nothing is removed and the answer says so. It never
  deletes a branch, never touches a KEEP or REVIEW worktree, never the main checkout. Unregistered linked worktrees count only with `worktrees.pruneUnregistered`. The desk
  does the same for every project, and removes only on the user's own typed words.

Never delete a worktree you did not create or that another thread's entry points at (prune excepted: it removes only what the analysis proves safe).
