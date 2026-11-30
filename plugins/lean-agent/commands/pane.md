---
description: Open the lean-agent pane, or say why it cannot show (the pane is the mod's own UI): runs the plain-node check and reports what to do
---

The pane is the mod's own UI, so this command is a plain file that works when the mod is not loaded. Run lean-agent's own check through Bash (plain node: no mod, no
`lean_*` tool, no model call; it changes nothing and takes up to 30 seconds), the same run line as the doctor skill:

`node ${CLAUDE_PLUGIN_ROOT}/scripts/diagnose.mjs --session ${CLAUDE_SESSION_ID}`

If the text still shows `${CLAUDE_PLUGIN_ROOT}` unreplaced, use `scripts/diagnose.mjs` of the plugin folder this file is in (one level up from `commands/`); leave `--session`
out when `${CLAUDE_SESSION_ID}` is unreplaced too. Report its FIRST line as it is, then look at the line that starts with `mod:`:

- It says `ALIVE` and the first line is no `MOD-*` verdict: the mod is running here, so the pane is its own UI: say "type /lean-agent in this chat box to open the pane (the
  desk opens it by itself). If it does not appear, type /reload-plugins --force and then /lean-agent" (only the user can type a slash command; /reload-plugins --force is what brought
  the mod back for a user, it is not in Claude Code's plugin reference and may change).
- Anything else (`NOT ALIVE`, no heartbeat, a `MOD-*` verdict, `LOGIN`, `PLUGIN-*`): say "the pane cannot show until the mod is back" and give the first line's own next step
  (for the `MOD-*` verdicts: type /reload-plugins --force in this chat box, then one more message; a NEW session in ~/lean-agent-desk is the LAST step). Do not tell the user to look for the pane,
  do not make a plan or a task list.

Say "start a NEW session in ~/lean-agent-desk" first ONLY for the verdict `NOT-DESK-FOLDER`.
