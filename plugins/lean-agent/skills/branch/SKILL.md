---
name: branch
description: Name a git branch the way this project wants it (no lean/ prefix, optional type and task id). Use whenever a thread creates a branch.
argument-hint: [--type feature|bugfix|release] [--task ID] "<title>"
roles: thread
---

# Branch names

0. Work item first: when the task has none, ask for one (lean_report action ado-workitem-create, the user approves) BEFORE creating the branch; never name a branch from the thread id (`t<N>-...`). With config `branches.check` warn / ask the mod checks the name (`<type>/<id>-<slug>`, types `branches.types`) at "ready to push" and at the push.
1. Look for a project rule first: `~/.lean-agent/<project>/rules/` or `CONTRIBUTING.md` / `.github` naming text;
   follow it when it exists.
2. Otherwise: `[<type>/]<task-id>-<slug>`: type only when given (`feature`, `bugfix`, `release`), the task id
   (ticket number) when there is one, the slug from the title: lowercase, words joined by `-`, at most 40
   characters, only `a-z0-9-`.
3. Never use a `lean/` prefix and never a name already taken: check `git branch -a --list "*<slug>*"`; on a clash
   add `-2`.

Examples: `bugfix/10345-upgrade-vite`, `feature/PROJ-12-add-login-form`, `fix-flaky-sync-test`, `release/1.4.0`.
