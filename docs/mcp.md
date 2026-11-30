# MCP servers and claude.ai connectors in lean-agent

"My MCP server works in a plain Claude Code session, but the desk and its threads cannot use it." This page says why, what lean-agent
does about it, and what only you can do. Examples use a made-up server `acme-metrics` at `https://mcp.example.com/v1/mcp`.

## Where Claude Code keeps a server (scopes)

| Scope | Where | Which sessions see it |
|---|---|---|
| **local** (the default of `claude mcp add`) | `~/.claude.json` under `projects[<folder>].mcpServers` | only a session started in that exact folder |
| **project** | `<repo>/.mcp.json` | sessions in that repo, after the user approved it there |
| **user** | `~/.claude.json` `mcpServers` (`claude mcp add --scope user`) | every folder |
| **plugin** | an enabled plugin's own config | every folder |
| **connector** | the account's claude.ai connectors | every folder, while connectors are switched on for the session |

A plain session you start in your repo sees the local server. The **desk** runs in `~/lean-agent-desk` and a **thread** in
`~/.lean-agent/threads/<tN>`: other folders, so neither sees a local or project server of your repo. That is the most common reason.

## What the desk and a thread see

- **The desk never calls an MCP server (by design).** Its tool pool is lean-agent's own tools, its guard refuses any other `mcp__*` tool
  with "the desk does not call MCP servers: start a thread; its reader-mcp worker uses `allow-mcp: <server>`", and its settings switch
  the claude.ai connectors off (`ENABLE_CLAUDEAI_MCP_SERVERS=false`, no connector tool list in every desk request) and never approve a
  project `.mcp.json` (`enableAllProjectMcpServers: false`). `desk.connectors: true` (config) leaves the connectors switch out of the
  desk's settings; strict mode still routes the work to threads.
- **A thread sees** user-scope and plugin servers and the connectors, plus a mirrored project server (below). A server outside the project's
  profile `mcp` list is *deferred*, not removed: ToolSearch finds it. The reader that calls it is `reader-mcp`, granted ONE server per job
  by a brief line `allow-mcp: <server>` (write tools need `allow-mcp-write` and your approval).

## Add a server for every folder

```
claude mcp add --scope user acme-metrics --transport http https://mcp.example.com/v1/mcp
```

(`claude mcp get acme-metrics`, run in the folder where you first added it, shows its URL.) Remote servers that use OAuth need
`claude mcp login acme-metrics` once. A token never goes into the URL: use a `${VAR}` header reference and put the variable in the `env`
block of `~/.claude/settings.json` (`lean_doctor mcp-env`) or in a command in `~/.lean-agent/mcp-env.json`.

## `lean_doctor mcp` (read-only)

One short line per configured server: scope, redacted URL, desk, thread, the tool prefix `mcp__<name>__`, the exact name to use in
`allow-mcp:`, and whether the project's profile lists it; one `next:` line per problem, for example:

```
note acme-metrics  local scope of /r/app · https://mcp.example.com/v1/mcp?… · desk: no (by design) · thread: no (local scope of another folder) · tools mcp__acme-metrics__ · allow-mcp: acme-metrics
     next: acme-metrics is configured only for the folder /r/app: list it in the profile so threads of app get it mirrored: lean_thread profile, project app, mcp: ["acme-metrics"]; or add it for every folder: claude mcp add --scope user acme-metrics --transport http <its url>
```

`lean_thread profile` **replaces** the whole `mcp` list: send the current list plus the new name (the `next:` line already does). It never prints
a token, a header value or a query string. `lean_doctor check` repeats only the FIX rows (`FIX MCP ...`): a server a profile lists that a
thread still cannot see, drift of the desk's settings from `desk.connectors`, or a user setting that switches the connectors off.

## The mirror (threads see the project's own server)

For a server the thread is **asked for** (the project profile's `mcp`, the thread's `needs`, an `allow-mcp:` line in its start brief) that exists only
as a local definition of the project folder or in its `.mcp.json`, lean-agent copies the definition to `~/.lean-agent/threads/<tN>/mcp-mirror.json` and
starts the session with `claude --bg ... --mcp-config <that file>`. A resume carries **no** flag (checked live: a background session "keeps its own saved
options", and any flag, even an identical one, starts a copy), so the session keeps the mirror it started with; a thread that started before this
version gets it with its next `lean_thread restart`. Rules:

- only servers asked for; user-scope, plugin servers and connectors are never copied (they are visible anyway); another project's server never;
- header, env and argument values are copied **as written**: `${VAR}` references stay references. A definition that holds a **literal secret**
  (a token in a header, a key in the URL query) is **not copied**: the start reply names the server and the field (never the value). Put the
  secret behind a `${VAR}` reference, or add the server with `--scope user`;
- `threads.mirrorMcp: false` (config, default true) switches it off and removes an older file.

Why `--mcp-config` and not `.mcp.json` plus `enabledMcpjsonServers`: tested with Claude Code 2.1.332, a folder's own `.claude/settings.json` (shared or
local) does **not** approve that folder's `.mcp.json` (`claude mcp list` stays "Pending approval", and a background session has nobody to approve);
only the `--settings` flag layer or `--mcp-config` does.

## claude.ai connectors (a monitoring tool, mail, calendar)

A connector is the account's; the mod cannot read whether it is installed, connected, or enabled (`ListConnectors` inside a session, or Settings >
Connectors in the Claude app). Two things decide whether a thread gets its tools:

1. **`ENABLE_CLAUDEAI_MCP_SERVERS`.** The desk's settings set it to `false` (token saving). A thread is started by the desk's process; the engine reads
   this variable from the process environment first, and a folder's `settings.json` `env` does **not** override it (tested with Claude Code 2.1.332 in
   a folder without a trust record: a process value `false` beat the folder's `true`; the `--settings` flag beat the process value, also in a
   `--bg` session whose shell printed `true`). Before 1.0.39 nothing set it back, so a thread could start with the connectors off. Now
   every `claude --bg` start carries `--settings '{"env":{"ENABLE_CLAUDEAI_MCP_SERVERS":"true"}}'` and the same variable in its spawn env, and
   the thread's own settings carry it too. (A resume carries no flag, see the mirror; a thread that started before this version needs one
   `lean_thread restart`.) If **your own** `~/.claude/settings.json` switches connectors off (`disableClaudeAiConnectors`, or the variable
   `false`), lean-agent does not force them on and refuses to start a thread that is asked for a connector (`claude_ai_*` / `claude.ai ...`) with the reason.
2. **The account.** The connector must be connected for the account (and enabled where the app asks). If `ToolSearch "<name>"` in a thread finds nothing and
   `lean_doctor mcp` shows the thread value `true`, check this in the Claude app, then `lean_thread restart tN needs ["claude_ai_<Name>"]`.

`needs` and the start reply say **requested**, not loaded: the mod cannot see what the engine loaded. A tool call of the server (usage counter) proves it;
ToolSearch in the thread shows it at once. `lean_thread restart` takes `needs` since 1.0.39 (a server or connector can be added without a new thread).

## `allow-mcp` names

`allow-mcp: acme`, `Acme`, `ACME`, `acmehq`, `acmehq.eu` and `mcp__Acme__` all name the server whose tools are `mcp__Acme__*`: case, `-`,
`_`, `.` and spaces are ignored; the tool prefix and the server's host also work (the same rule for the profile list and `needs`). `lean_doctor mcp` prints the name
to use.

## Limits

- **OAuth:** a mirrored remote server uses the credentials Claude Code stored for it; whether they are shared with the original definition (same name and URL)
  was not verified against a real OAuth server. If the thread reports "needs authentication", run `claude mcp login <name>` in a thread folder or add the
  server with `--scope user`.
- **Size:** a server with about a thousand tools (`toolsets=all`) is large. lean-agent never cuts a server's tools from a thread's pool (only your own
  `tools.thread.drop` rules do); outside the project's profile they are deferred and found with ToolSearch, inside it they load as the engine decides.
  Prefer a smaller toolset for the thread's server (for example `toolsets=core`).
- **Background sessions** load the servers the same way a terminal session does; a server that needs an interactive login first cannot ask in the
  background: log in once in a normal session.
- `needs: azure-devops` names an MCP server **or** a plugin. A server that exists only in your repo's `.mcp.json` or in a folder's local scope is not visible to
  a thread folder: list it in the profile (mirrored) or add it with `--scope user`. A plugin's server that references an unset `${VAR}` does not start: see
  `lean_doctor check` ("MCP ... needs ...").
