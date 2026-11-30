---
name: status
description: Why the lean_* tools, /lean-agent or the pane are missing, or the mod errors or is slow: runs the plain-node check (no mod, no model) and reports its verdict. Use for "tools gone", "pane does not open", "reconnect to lean-agent".
argument-hint: [session id]
roles: desk, thread
---

# Status of the mod

The lean_* tools, the `/lean-agent` command and the pane all come from the mod (lean-agent's hooks module). When Claude Code does not run the module in this
session (its flag check answered no, the login expired, no network, a crash) all three vanish at once and the mod cannot say so itself. The skills, the
`/lean-agent:` commands and the scripts are plain files and still work. Do not plan, do not "reconnect" tools, do not tell the user to look for a pane:
run the check first and report its verdict.

Run it through Bash (plain node: no mod, no `lean_*` tool, no model call; it changes nothing and takes up to 30 seconds):

`node ${CLAUDE_PLUGIN_ROOT}/scripts/diagnose.mjs --session ${CLAUDE_SESSION_ID}`

If the text still shows `${CLAUDE_PLUGIN_ROOT}` unreplaced, use `scripts/diagnose.mjs` of the plugin folder this SKILL.md is in (two levels up from it); leave
`--session` out when `${CLAUDE_SESSION_ID}` is unreplaced too (the script then reads the environment).

Its FIRST line is ONE verdict with the exact next step; the lines after it are the facts. Report the first line as it is, then at most two facts that matter
(never invent one). The verdicts, each with its own step, in the order the script decides:

- `OLD-DESK` (Restart desk replaced this session): continue in the newest session of `~/lean-agent-desk`.
- `PLUGIN-DISABLED`: `claude plugin enable lean-agent`, then `/reload-plugins`. `LOGIN`: `claude auth login`, then one more message here.
- `PLUGIN-OLD`: `claude plugin update lean-agent`, open the desk again.
- `MOD-CRASHED` (the mod threw errors in this session): `/reload-plugins --force`, and send `~/.lean-agent/logs/mod-errors.jsonl` with the feedback (it holds no file contents).
- `MOD-SLOW` (a hook ran 10 s or more): `/reload-plugins --force`, send the same log.
- `MOD-BUSY` (the mod's process was blocked for 5 s or more, at its start or later: a busy mod cannot answer the app's own calls and may be dropped): `/reload-plugins --force`, send `~/.lean-agent/logs/startup.json`; with many worktrees registered the user can type "show the worktrees".
- `MOD-UNLOADED` (the mod ran here and then stopped without the session ending: Claude Code turned the hooks module off in this process): `claude auth status`, then `/reload-plugins --force`; if the tools do not come back, one more message; a NEW session in `~/lean-agent-desk` is the LAST step.
- `MOD-NEVER-LOADED` (no heartbeat for this session): look for the "hooks module not loaded" line at the top; `/reload-plugins --force`; one more message; a NEW session in `~/lean-agent-desk` last.
- `NOT-DESK-FOLDER` (the session runs outside the desk folder): start a NEW session in `~/lean-agent-desk`. `SETUP-MISSING`: `/lean-agent-setup`. `NO-CAUSE-FOUND`: one more message in this session.

`/reload-plugins --force` is a Claude Code command that only the USER can type (in the chat box of this session): you cannot type slash commands, so say "type
/reload-plugins --force" and give no plan, no task list, no workaround. It is what brought the mod back for a user; it is not in Claude Code's plugin reference and may
change. Say "start a NEW session" first ONLY when the verdict is `NOT-DESK-FOLDER`; after `MOD-UNLOADED` / `MOD-NEVER-LOADED` it is the last step.
The script cannot see the live process: if the user pastes a top line `lean-agent: hooks module not loaded`, the login or the network blocks the flag check (fix that;
the module loads at a turn start once it answers, or after `/reload-plugins --force`).
