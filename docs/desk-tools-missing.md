# If the desk tools are missing

A session without `lean_doctor` / `lean_thread` is not always "outside the desk folder". `/lean-agent:doctor` then runs
`scripts/diagnose.mjs` (plain node: no mod, no `lean_*` tool, no model call, changes nothing). You can also run it yourself in a terminal:
`node <plugin folder>/scripts/diagnose.mjs [--session <id>]`. Its first line is ONE verdict with the exact next step; the lines after it are the
facts it rests on: the folder (by real path) against `~/lean-agent-desk`, the session id (the skill's argument, `CLAUDE_CODE_SESSION_ID`, or a labelled
guess from the newest session file), the old-desk record (`~/.lean-agent/desk/old-desk.json`) and the current desk (`~/.lean-agent/desk.json`), the
login (`claude auth status`), the plugin's installed version and state (`claude plugin list --json`, else the registry and `enabledPlugins` settings)
against this copy, and what `/lean-agent-setup` checks (desk folder, trust, opener script, launch agent).

| Verdict | What it means | The step |
|---|---|---|
| `OLD-DESK` | this session is the desk that Restart desk replaced (the session id is the one `desk/old-desk.json` records) | continue in the newest session of `~/lean-agent-desk`; what you type here is not seen by the new desk |
| `PLUGIN-DISABLED` | lean-agent is installed but switched off (`claude plugin list`, or `enabledPlugins` false in a settings file) | `claude plugin enable lean-agent`, then `/reload-plugins` |
| `LOGIN` | the Claude login expired or is gone: the mod's flag check cannot answer, so its hooks module is not loaded | `claude auth login`, then send one more message (the module loads at a turn start) |
| `PLUGIN-OLD` | the session loaded another lean-agent version than the installed one, or the installed one is older than this copy | `claude plugin update lean-agent`, then open the desk again |
| `NOT-DESK-FOLDER` | the session runs outside `~/lean-agent-desk` (by real path) | start a NEW session in `~/lean-agent-desk` (or **Open desk** in `/lean-agent`) |
| `SETUP-MISSING` | desk folder, its trust or the opener script is missing | `/lean-agent-setup` |
| `NO-CAUSE-FOUND` | nothing wrong from outside | send one more message in this session; `claude auth status`; `/lean-agent-setup` |

`desk.json` naming another session is shown as a fact only: just the mod writes it, so a new desk whose hooks module is not loaded leaves it stale,
and calling that session "old" would hide the real cause. `PLUGIN-OLD` compares versions only when the script lives in the plugin cache (a dev copy
gets a note). A login that `claude auth status` still calls logged in is never `LOGIN`, whatever its expiry time says.

The table is in the order the script decides in; the facts below the verdict still show every finding. Only `NOT-DESK-FOLDER` says "start a new
session". The old desk itself keeps `lean_doctor` and `lean_thread` (the role comes from the folder), and every prompt typed there gets one line:
"this desk was replaced by a newer one at 09:41 UTC (the newest session in ~/lean-agent-desk): continue there. Anything you type here is not seen by
the new desk".

## What the script cannot see

Whether the engine loaded the hooks module in the live process. The engine says so at the top of the session:

```
lean-agent: hooks module not loaded: hooks modules are turned off for installed plugins in this process: this wake's flag fetch has not answered the rollout switch; they load at a turn start once it reads on
```

That line means the engine's own flag check has not answered (an expired login, or no network): fix that (`LOGIN`), then send one more message. Nothing
else in this session loads the mod until it does.
