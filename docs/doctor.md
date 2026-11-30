# Doctor: MCP servers that need a variable

Moved out of the [README](../README.md) (the text is unchanged). Setting an MCP server's variable with `lean_doctor mcp-env`. Index of all docs: [README.md](README.md).

## MCP servers that need a variable (e.g. a site/domain)

A plugin's MCP config may reference variables, for example `https://${DD_MCP_DOMAIN:-not-setup}/v1/mcp` with headers
`${DD_API_KEY:-}`. Claude Code fills `${VAR}` from the **session's environment**. The desk runs inside the Claude app and threads
are started from it, so a variable you export in `~/.zshrc` never reaches them; the server then connects to its placeholder
default (`getaddrinfo ENOTFOUND not-setup`). Editing the default inside the plugin folder does not help either: background
sessions get their own copy of synced plugins, and a plugin update resets it.

What every session does get is the `env` block of `~/.claude/settings.json`. lean-agent writes there for you:

- **Detect.** `lean_doctor check` (and the pane, and `/lean-agent-setup`) lists, per server, the variables its config references
  that the desk and threads do not have, names only: `MCP  plugin:datadog:mcp needs DD_MCP_DOMAIN (unset: it falls back to
  'not-setup', a placeholder, so the server cannot connect)`. It reads the config of enabled plugins (installed and synced), your
  user MCP servers (`~/.claude.json`) and the `.mcp.json` of registered projects. A variable with an empty or a usable default is
  not reported.
- **Fix a non-secret value** (a site, a domain, a region): tell the desk "set DD_MCP_DOMAIN to mcp.<site>". It calls
  `lean_doctor mcp-env` with the name and value, which merges the variable into the `env` block of `~/.claude/settings.json`
  (every other key kept, atomic write). Every session started from then on has it: app, terminal, desk, threads. A session that is
  already running keeps its old environment, so start a new desk session before its MCP server picks the value up. Only a
  variable that an enabled plugin's or your own MCP config references is written (an allowlist: no other name can be planted; a
  project's `.mcp.json` is listed but never opens it, add such a variable to the `env` block by hand). Names that look secret
  (`KEY`, `TOKEN`, `SECRET`, `PASS*`, `CRED*`, `AUTH`, `COOKIE`, `DSN`, `WEBHOOK`, `DATABASE_URL`-style, `PAT`, ...; a plain site
  variable such as `JIRA_URL` or `AUTH0_DOMAIN` is fine), values that look like a credential (a URL with a password or a
  `?key=` parameter, `ghp_`/`sk-`-style tokens, long random strings; a UUID or a path is fine) and names that change how sessions
  run (`PATH`, `NODE_*`, `GIT_*`, proxies, `CLAUDE_*`, ...) are refused. A value that is already set is not overwritten: the desk
  passes `replace: true` only when you asked to change it, and the reply says "replaced". The pane has no text field, so the desk
  asks you and makes the call.
- **Secrets never go into `settings.json`** (a plain file, often synced or committed). For the **desk** and the app, sign in
  through the server itself (OAuth): the Datadog plugin's server asks for a login, and the stored login needs no key. For
  **threads**, put a command that prints the value in `~/.lean-agent/mcp-env.json` (`chmod 600`, your own file; edit it by hand,
  no tool writes commands):

  ```json
  { "DD_API_KEY": { "command": "security find-generic-password -s dd-api-key -w" },
    "GH_TOKEN": { "command": ["gh", "auth", "token"] } }
  ```

  A string runs as `/bin/sh -c <string>`, a list runs as an argv with no shell. An app-launched process may have a minimal
  `PATH`, so use absolute paths (`/opt/homebrew/bin/gh`, `/usr/bin/security`). Whenever a thread gets a new session (new, start,
  reopen, a checkpoint, a resume of a thread whose session runs older code; not a plain wake) the mod runs the commands side by
  side (15 s limit, one line of output expected; a keychain prompt that needs you will time out when you are away) and writes the
  values into **that thread's** `.claude/settings.json` (created empty and `chmod 600` first, the mode checked after; if that
  fails the thread starts without the values and the start reply says so), never anywhere else, never into a log, a report or the
  feedback export; the start reply names the variables only. Only names an MCP config references are used, and a file that is not
  yours, or that others can write (checked before it is read, symlinks followed), is ignored; one others can only read is
  tightened to `chmod 600`. A `{ "value": "..." }` entry also works for threads. The desk and the app do not
  read `mcp-env.json`. Limits to know: the values stay in the thread folder's settings file after the thread closes (until its next
  start rewrites it; the file is user-only), and the thread's Bash tool inherits them like any settings `env` value.
- **Which value wins.** Checked with Claude Code 2.1.328: a variable in the user `env` block and the same one in a project's
  `.claude/settings.json` (a thread folder is one): the user's value is used. A thread's value only fills gaps, and lean-agent
  never adds a name your user `env` block already sets, so nothing is shadowed.
- **From 0.45.** `lean-agent mcp env NAME VALUE` kept values in `~/.lean-agent/mcp-env.json`. At the first session start after the
  update the plain non-secret values are moved into the `env` block (the doctor names them), commands and secrets stay in the file.
