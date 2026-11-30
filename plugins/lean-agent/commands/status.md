---
description: Why lean-agent's tools, /lean-agent or pane are missing (or the mod is erroring or slow): runs the plain-node check (no mod, no model) and reports its verdict and the next step
---

This command is a plain file: it works when the mod is not loaded. Run lean-agent's own check through Bash (plain node: no mod, no `lean_*` tool, no model call; it
changes nothing and takes up to 30 seconds), the same run line as the doctor skill:

`node ${CLAUDE_PLUGIN_ROOT}/scripts/diagnose.mjs --session ${CLAUDE_SESSION_ID}`

If the text still shows `${CLAUDE_PLUGIN_ROOT}` unreplaced, use `scripts/diagnose.mjs` of the plugin folder this file is in (one level up from `commands/`); leave `--session`
out when `${CLAUDE_SESSION_ID}` is unreplaced too. Report its FIRST line as it is (the verdict and the next step), then at most two facts from the lines after it that
matter (never invent one). Do not plan and do not make a task list. When the step is `/reload-plugins --force`, say "type /reload-plugins --force in this chat box" (only the
user can type a slash command; it is what brought the mod back for a user, it is not in Claude Code's plugin reference and may change). Say "start a NEW session in
~/lean-agent-desk" first ONLY for the verdict `NOT-DESK-FOLDER`; after `MOD-UNLOADED` or `MOD-NEVER-LOADED` it is the last step, after `/reload-plugins --force` and one more message.
