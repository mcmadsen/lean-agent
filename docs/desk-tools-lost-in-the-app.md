# The desk loses all lean-agent tools while it runs (the app removes the plugin's server)

Seen with lean-agent 1.0.38 in the Claude desktop app (Code tab, macOS), Claude Code 2.1.330 to 2.1.332. A desk session starts with every `lean_*` tool, works,
and then the engine answers each lean-agent tool call with

```
MCP server "lean-agent" was not called: it was removed from this session. Continue without it.
```

The plugin stays installed and enabled; the tools do not come back. The desk cannot list threads, deliver files or push; the desk guard goes with the tools.
This page is what was seen, what lean-agent does about it, and a bug text for Claude Code. For a desk that never HAD its tools, see
[desk-tools-missing.md](desk-tools-missing.md) (login, an old session, a dev copy, the diagnose command).

## What was seen (anonymised)

### The second affected desk: the main evidence (one session, 30 Nov)

| Time | Where | What |
| --- | --- | --- |
| 13:29:50 | desk transcript | the desk starts with every lean-agent tool |
| 13:31:14 | app log | `Warming up session`; `replaceRemoteMcpServers`; `[reconcileRemoteMcpServers] Reconciling to 21 total servers`. lean-agent is not in that list. `ui_render failed (BesidePrompt): surface must be desktop, mobile or vscode` (it also appears while the tools work) |
| 13:31:24 to 13:31:31 | thread record | a running thread checkpoints and ends its turn: it waits for the desk's timer to restart it |
| 13:31:49 | desk transcript | a lean-agent call still succeeds |
| 13:31:56 | app log | `[LocalPluginsReader] Found 1 local plugins`; at the same second lean-agent's LAST state write |
| 13:32:05 | desk transcript | the next call fails: `MCP server "lean-agent" was not called: it was removed from this session` |
| 13:32 to about 13:41 | `~/.lean-agent` | no file changed. Nothing restarted the checkpointed thread (the timer that does it is the desk mod's) |

Checked from inside the desk afterwards: `claude --version` 2.1.332 (the desk transcripts record 2.1.330); `claude auth status` logged in, the login valid for weeks;
`claude plugin list` shows lean-agent 1.0.38, user scope, enabled; no entry in the slow-hook log newer than 12 days; no debug log of that day; no
"hooks module not loaded" line in either desk transcript; the login opener log is fine.

Reading: the login is fine, the plugin is enabled, no hook was slow, no module failed to load. The mod stopped working at the moment the app re-read its
plugins (13:31:56): **the app tore the plugin's server and hooks module out of the running session.** It is not a login problem and, so far, not a crash of the mod.

### The first affected desk (30 Nov)

| Time | What |
| --- | --- |
| 12:45:10 | the desk starts with the tools; its last turn before the gap ends 12:47:30 |
| 13:15:38 | app log: plugins re-read; `PluginScan Skipping legacy command "lean-agent:config" - name collides with skills/ entry`; `Warming up session`; `replaceRemoteMcpServers ... serverCount=3`; `ui_render failed (BesidePrompt): surface must be desktop, mobile or vscode` |
| 13:18:25 | first turn after the gap: the transcript records the lean-agent MCP server as removed |
| 13:25:35 and 13:26:13 | plugin reload (`/reload-plugins --force`): `Reloaded: 2 plugins - 45 skills - 18 agents - 1 hook - 0 plugin LSP servers`. The tools did not return; the plugin list showed it enabled |

Also seen: another plugin's tool server was not reported removed; messaging a thread with the app's own SendMessage still worked; and after the loss the desk
guard no longer applied (a plan call and a `cd ...; ...` shell command that the guard had refused earlier were accepted).

### Not the cause

- `ui_render failed (BesidePrompt)`: lean-agent draws one component, `Pane`, and no `BesidePrompt`; the warning also appeared while the tools worked.
- `Skipping legacy command "lean-agent:config"`: a real defect (a command file with the name of a skill), fixed in 1.0.39, but it appeared at every scan and the tools mostly stayed.

## The guess (not confirmed)

The app's warm-up of a session, or the `reconcileRemoteMcpServers` that follows, replaces the session's MCP server set with its own list; a server that a user-scope
plugin registers is not in that list and is dropped, together with the plugin's hooks module. `/reload-plugins --force` re-reads the plugins but did not bring the
server back into the running session in the first affected desk. A new session works again (the next desk start has the tools).

## What lean-agent does about it

lean-agent cannot bring the server back. It can make the loss harmless and visible:

- **A static read-only baseline that the app enforces without any plugin.** Setup and `lean_doctor fix` merge into `~/lean-agent-desk/.claude/settings.json`
  (never replacing; every other key stays; only the desk folder): deny `Edit`, `Write`, `NotebookEdit`; ask for `Bash`. A desk without its guard then still cannot
  edit a file, and a shell command needs your yes. `lean_doctor check` shows "desk static baseline: ok / missing"; the pane's Health line counts it when missing.
  If the Bash prompts are too noisy: `desk.baselineAsk` false (`/lean-agent:config desk.baselineAsk false`). Only the deny stays, and an ask entry the baseline itself
  wrote is removed at the next desk start or `lean_doctor fix`; one you wrote yourself is never touched (the baseline keeps a small record of its own entries in
  `~/.lean-agent/desk/baseline.json`).
- **A line in the desk's own guide:** if the `lean_*` tools are missing the guard is off: do not run code, edit files or shell commands; run `/lean-agent:status`
  and report.
- **The desk guard allows the app's own tools** (`mcp__ccd_turn__*` such as `update_plan`, `mcp__ccd_window__*` such as `open_session_in`, the read tools of
  `mcp__ccd_session__*` and `mcp__ccd_session_mgmt__*`, the plan and todo tools). They were refused as "the desk routes: start or ask a thread" although the app's
  instructions require them every turn.
- **A notice at the next desk start**, by script, once: "the previous desk lost its lean-agent tools at 13:32 UTC: type . to continue; if it keeps happening: this is an
  app warm-up / server reconcile that removes the plugin's server". It also says what the lost desk left undone, from the thread records: a thread that checkpointed
  and waits for a restart nobody did ("t5 is waiting for a restart nobody did: say "restart t5""), requests still waiting for your answer, replies held in their send
  window and never released. Source of the loss: a failed lean-agent call seen by a hook (recorded in `~/.lean-agent/logs/tools-lost.json`: time, session, how it was
  seen). In the field the mod's hooks stopped at the same moment as the server, so nothing was recorded; then the notice comes from the previous desk's heartbeat
  that stopped without an end, and only when a thread was left waiting (a closed app looks the same, so it is hedged: "the app may have removed lean-agent's tools").
- **`/lean-agent:status`** (and `/lean-agent:doctor`) tell what the session has and lacks.

What it cannot do: restart the desk by itself once the mod is gone (the timers were the mod's), or restore the server. Type `.` in the new desk, or press Restart desk
in the pane once the desk has its tools again.

## Bug text for Claude Code (paste into the app's feedback)

**Title:** A user-scope plugin's MCP server and hooks module are removed from a running desktop-app session after "Warming up session" / reconcileRemoteMcpServers; `/reload-plugins --force` does not restore them

**Environment:** Claude Code 2.1.332 (sessions recorded under 2.1.330), desktop app, Code tab, macOS. Plugin `lean-agent` 1.0.38, user scope, enabled, one MCP server (`lean-agent`) and a hooks module. Another plugin's tool server in the same session was not removed.

**Steps**
1. Start a session in the Code tab with the plugin enabled; its MCP tools work.
2. Keep working for 1 to 30 minutes (another background session of the same plugin is running).
3. The app logs `Warming up session`, `replaceRemoteMcpServers`, `[reconcileRemoteMcpServers] Reconciling to 21 total servers` (the plugin's server is not in the list) and, seconds later, `[LocalPluginsReader] Found 1 local plugins`.
4. Call one of the plugin's MCP tools.

**Expected:** the plugin's server and hooks stay in the session while the plugin is enabled; a re-read of the plugins does not remove them.

**Actual:** the next call fails with `MCP server "lean-agent" was not called: it was removed from this session. Continue without it.` The transcript records the server as removed. The plugin's hooks stop too (no file of the plugin changed from that second on). `claude plugin list` still shows the plugin enabled. `/reload-plugins --force` (twice) prints `Reloaded: 2 plugins - 45 skills - 18 agents - 1 hook - 0 plugin LSP servers`, but the tools do not return in that session. A new session has them.

**Logs (30 Nov, local time)**
```
13:29:50  session starts with the plugin's tools
13:31:14  Warming up session
          replaceRemoteMcpServers ...
          [reconcileRemoteMcpServers] Reconciling to 21 total servers      (the plugin's server is not listed)
          ui_render failed (BesidePrompt): surface must be desktop, mobile or vscode
13:31:49  plugin tool call succeeds
13:31:56  [LocalPluginsReader] Found 1 local plugins                        (plugin's last state write at this second)
13:32:05  plugin tool call fails: MCP server "lean-agent" was not called: it was removed from this session. Continue without it.
```
An earlier session the same day: `13:15:38 PluginScan Skipping legacy command "..." - name collides with skills/ entry`, `Warming up session`, `replaceRemoteMcpServers ... serverCount=3`; first turn after: the server recorded as removed; two plugin reloads at 13:25 and 13:26 did not restore it.

**Not the cause (checked):** login valid for weeks; plugin enabled; no slow-hook entry; no "hooks module not loaded" line in either transcript; no debug log of the day.

**Question:** why does LocalPluginsReader / reconcileRemoteMcpServers remove a user-scope plugin's MCP server and hooks module while the session is running, and why does `/reload-plugins --force` not restore it?

**Also:** `ui_render failed (BesidePrompt): surface must be desktop, mobile or vscode` appears in the warm-up while the plugin (which draws no BesidePrompt) works: the warm-up session seems to render with a surface that is none of those three.
