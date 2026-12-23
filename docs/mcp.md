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
- **A thread sees** user-scope and plugin servers, plus a mirrored project server (below), and **the claude.ai connectors only when it asked for
  one** (since 1.0.43, see "Connectors are per thread" below). A server outside the project's profile `mcp` list is *deferred*, not removed:
  ToolSearch finds it. The reader that calls it is `reader-mcp`, granted ONE server per job by a brief line `allow-mcp: <server>` (write tools
  need your approval: see "A worker's MCP write needs your Allow" below).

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
- a requested server that only another folder defines is named in the start reply (`NOT mirrored`), never silently missing. With `threads.cwd: worktree` (`--setting-sources user`) the repo's `.mcp.json` and local-scope servers load only through this mirror; see [threads](threads.md).

Why `--mcp-config` and not `.mcp.json` plus `enabledMcpjsonServers`: tested with Claude Code 2.1.332, a folder's own `.claude/settings.json` (shared or
local) does **not** approve that folder's `.mcp.json` (`claude mcp list` stays "Pending approval", and a background session has nobody to approve);
only the `--settings` flag layer or `--mcp-config` does.

## claude.ai connectors (a monitoring tool, mail, calendar)

A connector is the account's; the mod cannot read whether it is installed, connected, or enabled (`ListConnectors` inside a session, or Settings >
Connectors in the Claude app). Two things decide whether a thread gets its tools:

1. **`ENABLE_CLAUDEAI_MCP_SERVERS`.** The desk's settings set it to `false` (token saving). A thread is started by the desk's process; the engine reads
   this variable from the process environment first, and a folder's `settings.json` `env` does **not** override it (tested with Claude Code 2.1.332 in
   a folder without a trust record: a process value `false` beat the folder's `true`; the `--settings` flag beat the process value, also in a
   `--bg` session whose shell printed `true`). Before 1.0.39 nothing set it back, so a thread could start with the connectors off. Since 1.0.39
   every `claude --bg` start carries `--settings '{"env":{"ENABLE_CLAUDEAI_MCP_SERVERS":"..."}}'` and the thread's own settings carry the same value; the value
   is per thread since 1.0.43 (next section). (A resume carries no flag, see the mirror; a thread that started before this version needs one
   `lean_thread restart`.) If **your own** `~/.claude/settings.json` switches connectors off (`disableClaudeAiConnectors`, or the variable
   `false`), lean-agent does not force them on, passes no connectors value (since 1.0.68 the flag then carries `remoteControlAtStartup` only, [threads.md](threads.md#remote-control-rows-in-the-apps-sidebar-1068)), and refuses to start a thread that is asked for a connector (`claude_ai_*` / `claude.ai ...`) with the reason.
2. **The account.** The connector must be connected for the account (and enabled where the app asks). If `ToolSearch "<name>"` in a thread finds nothing and
   `lean_doctor mcp` shows the thread value `true`, check this in the Claude app, then `lean_thread restart tN needs ["claude_ai_<Name>"]`.

`needs` and the start reply say **requested**, not loaded: the mod cannot see what the engine loaded. A tool call of the server (usage counter) proves it;
ToolSearch in the thread shows it at once. `lean_thread restart` takes `needs` since 1.0.39 (a server or connector can be added without a new thread).

## Connectors are per thread (1.0.43): what they cost, and the rule

**What a connector adds to every request.** With the connectors on, the engine lists every tool of every connected connector by **name** in the context
(one `mcp__claude_ai_<Server>__<tool>` per line; the schemas load through ToolSearch only when asked for). That list is in **every request** of the
session: written to the cache once (x 1.25), read back on every later request (x 0.1). A monitoring server with `toolsets=all` has hundreds of tools; other
connectors add theirs. Sizes (**estimated**: chars / 4 of made-up names of the length a real connector's have, `node scripts/first-request.mjs --connectors
"acme-mail:40,acme-docs:25,acme-metrics:600"`; no connector is connected on the machine this was written on, so there is no engine count of a connector's row, see below):

| connector (made up) | tool names listed | tokens in the list, every request | usage tokens over a 3-request thread (x 1.45) | usage tokens over a 13-request probe (x 2.45) |
|---|---:|---:|---:|---:|
| `acme-docs` | 25 | 260 | 377 | 637 |
| `acme-mail` | 40 | 413 | 599 | 1,012 |
| `acme-metrics` | 600 | 6,673 | 9,676 | 16,349 |
| `acme-metrics`, `toolsets=all` | 1,200 | 13,646 | 19,787 | 33,433 |
| the first three together | 665 | 7,346 | 10,652 | 17,998 |

The lite one-step thread's own first request is about 11,970 tokens (`node scripts/first-request.mjs`, column 1), so 600 tool names add about **55 %** to
every request of it, 1,200 names about **114 %**. The usage tokens are `list x (1.25 + 0.1 x (requests - 1))`; the selftest's weight is input + 1.25 x
cache write + 0.1 x cache read + 5 x output. Real tokenizers count a snake_case name at more than chars / 4 (about 3 to 3.5 characters a token), so
read the table as a lower bound.

**What was measured on the machine this was written on.** The engine's own count (`threads/tN/context-parts.json`, the "mcp tools" row by server) of nine
thread sessions: the only server is lean-agent's own, **4,019 to 4,236 tokens** (its tool schemas); no claude.ai connector is connected there, so the connector
rows above are not an engine count. On a machine with connectors, `lean_doctor overhead` and the same file show them by server: read the row of the thread you
care about and compare it with this table.

**Why it matters for the selftest.** The probe is a lite one-step thread of about 3 to 13 requests. On a machine with a monitoring connector and a few more,
every one of them carried 7,000 to 18,000 usage tokens of tool names (the table): the 1.0.42 probe cost 44,875 against a cap of 40,000. The desk had the
connectors off on purpose since 1.0.15 for the same reason; 1.0.39 to 1.0.42 switched them on for **every** thread so that a thread that asks for one can reach it.

**The rule since 1.0.43 (config `threads.connectors`, default `auto`).**

| value | what a thread's start carries |
|---|---|
| `auto` | `ENABLE_CLAUDEAI_MCP_SERVERS=true` only for a thread that **asks for a connector**: a name in its project's `profile.mcp`, in its `needs`, or in an `allow-mcp:` / `allow-mcp-write:` line of its start brief that is a claude.ai connector (`claude_ai_*` / `claude.ai ...`, or the display name of a connector the account has connected: `~/.claude.json` `claudeAiMcpEverConnected`, so `acme-metrics` names `claude.ai Acme Metrics`; a user-scope server, a plugin or a typo is none). Every other thread: `false`, like the desk. If the account's list is missing from that file, spell the request `claude_ai_<Name>` |
| `on` | `true` for every thread (what 1.0.39 to 1.0.42 did) |
| `off` | `false` for every thread; a request for a connector is said to be not given |

- The start reply and `lean_thread list` say **`connectors: on (requested: acme-metrics)`** or **`connectors: off (none requested)`**; `lean_doctor mcp` shows
  the value each of the newest sessions got (`threads got: t7 true (requested: acme-metrics); t8 false (none requested)`). The record is `threads/tN/connectors.json`.
- `lean_thread restart tN needs ["acme-metrics"]` asks again: the new session carries `true`. A restart without `needs` still asks for what the thread's
  `needs` already hold. A **resume carries no flag** (it keeps what its start gave it, see the mirror): a thread started before 1.0.43 keeps `true` until it is restarted.
- A connector asked for **later** ("use acme-metrics" in a message) cannot be switched on in a running session. A worker brief with `allow-mcp: <connector>`
  in a thread whose start did not ask for one is refused with: *connectors are off for this thread: ask the desk to restart it with needs: <name>*; the thread
  reports blocked and the desk restarts it. Nothing is lost silently.
- The selftest's probe asks for connectors only when `selftest.mcp` or a project profile names one, so by default it is a cheap lite thread (cap 40,000);
  a probe of a connector is a deliberate, heavier one (cap 80,000): docs/selftest.md.

## `allow-mcp` names

`allow-mcp: acme`, `Acme`, `ACME`, `acmehq`, `acmehq.eu` and `mcp__Acme__` all name the server whose tools are `mcp__Acme__*`: case, `-`,
`_`, `.` and spaces are ignored; the tool prefix and the server's host also work (the same rule for the profile list and `needs`). `lean_doctor mcp` prints the name
to use.

## A worker's MCP write needs your Allow

A tool whose name writes (opening a browser tab, creating an issue, sending a message) is refused to a worker even when its brief says
`allow-mcp-write: <server>`: that line is a **request**, never an approval, and `lean_thread action-list` shows it as "requested by tN, not
active". The refusal names the step: the worker reports blocked, the thread reports `lean_report` blocked with `need: allow-mcp-write <server>`,
and the desk calls `lean_thread allow-mcp-write` (tN, `target: {mcp: "<server>", hours?: 1-24}`, `kinds?` = the write tool names). That call
grants nothing: it returns the **Allow / Not now** question (same as `allow-ask`) naming the server, what the tools can do (`tabs_create_mcp`:
opens a tab in your browser), the thread, the hours (default 2, at most 24) and that you can revoke it. Only your **Allow** answer in that
dialog signs the grant; a relayed "the user said yes", free text or a changed question grants nothing.

The grant is exactly: that server, write tools only (all of them, or the ones named), that thread and its workers, until it expires or the thread
closes. Another server, another thread and the desk stay refused. The brief still has to name the server (`allow-mcp: <server>`). The thread gets one
line ("the user allowed MCP writes of `<server>` for tN until `<time>`"), `action-list` and "revoke all approvals" list it as a **user MCP grant**,
and `/lean-agent:revoke tN`, "stop writes", `lean_thread revoke-writes` and `revoke-all` take it back. A blocked report caused by this refusal
quotes the guard's own words and this one step (it is not a classifier denial: "let tN edit its worktree itself" does not unlock an MCP tool).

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
