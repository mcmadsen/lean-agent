# Troubleshooting

Moved out of the [README](../README.md) (the text is unchanged). Refusals, stuck threads and other things that go wrong, with the fix. Index of all docs: [README.md](README.md).

## Troubleshooting

- **A thread's `curl` / `az` / `gh` was refused with "forge writes go through the desk"** (refusal rule `forge-write`): a thread never makes a forge write
  by script; it asks with `lean_report` and `action: {kind, params}` (`ado-pr-reply` with an optional `status`, `ado-pr-thread-status`, ... `batch`), the user
  approves, the mod sends it. A brief or a remembered note that says to curl a status change is stale: `lean_thread new` / `send` flags such a brief, a thread's
  start prompt shows such a remembered item as "(retired: forge writes go through action kinds)", and `lean_doctor` counts them (`fix` retires them in the store, with a backup).

- **Restarting the desk starts it on opus again**: the pane header and `lean_doctor check` say why ("pin applied at start", "the app chose it, the pin could not be applied: <reason>", or "you chose it by hand ... (kept for this session)"). A model the app applies before your first prompt is never taken for your choice and the pin is applied; if it cannot be, a red row says what failed, then pick Sonnet in the model menu. `lean_doctor fix` tries the pin again.

- **An MCP server says `ENOTFOUND not-setup` (or another placeholder host)**: it needs a variable the desk does not have, see
  "MCP servers that need a variable". `lean_doctor check` names it; ask the desk to set it.

- **A thread cannot edit because Claude Code's permission check (auto mode classifier) denied its worker call**: lean-agent hears the denial
  (`PermissionDenied`, or a failed Agent result that says so), tells the thread "do this one step yourself", and allows the thread's own Edit/Write on the paths
  that brief named (refusal row `delegation-denied`; the permission check still judges each of those edits). Workers need no `allow-edit` line any more.
- **The desk did not open at login**: `doctor check` shows the last opener line. The opener only acts while the Claude
  app is running (it waits ten minutes and never launches it). `/lean-agent-setup` (or `doctor fix`) reinstalls it.
- **"folder not trusted" from a thread start**: the desk trusts folders by real path (`~/.claude.json`). `/lean-agent-setup`
  repeats it; if `~/.claude.json` does not parse, lean-agent leaves it alone: accept the trust dialog once.
- **A thread runs an older lean-agent than the installed one** (`lean_thread list` and the start reply say "running 1.0.9, installed 1.0.11"; its
  `review` skill comes from `~/.claude/plugins/cache/<marketplace>/lean-agent/1.0.9/`, its `lean_review` lacks newer fields, a guard refusal
  ends with `(lean-agent 1.0.9)`). The thread's own mod writes the version it runs into `thread.json` (`running`) at its session start;
  `thread.json` `version` is only what the desk saw installed when it started the session, which is why this used to go unnoticed.
  *Cause, as far as it could be established:* lean-agent pins nothing (a thread's `settings.json` only switches OTHER plugins off, and
  `claude --bg` is started without `--plugin-dir`); the plugin cache keeps every installed version's folder, so an older path still
  resolves; and Claude Code applies a plugin update only to a session started after it (`claude plugin update` says "restart required to
  apply"). The thread above was started from the pane while the background service behind `claude --bg` still held the plugin it
  loaded at its own start, and a session it starts gets that state, not the installed one. This was concluded from the code and the CLI
  (not reproduced: it needs a service started before an update). *What you can do:* when no thread is working, quit and reopen the Claude
  app (that restarts the service; `claude respawn <id>` restarts one session onto the current binary, whether it also reloads plugins
  was not verified), then restart the thread from the pane; the start reply shows the version it now runs. The doctor shows a
  `FIX thread tN running X, installed Y` row with this advice; with several such threads it is ONE row (`FIX N threads run an older plugin
  than the installed Y: t3 (X), t5 (X)`) that names each one and the restart step (`lean_thread restart <id>`), and lists only open
  threads: a closed thread is never reopened for this, and a parked one has no session (its next start loads what is installed then).
  lean-agent never restarts a service itself and never tells the desk to.
- **A reader was refused with "a reader writes no file (redirect to ON)" (or `3.4.0`, `no-token`)** (1.0.32 exports). The guard's
  redirect scan counted a `>` inside a shell `# comment` or a heredoc body (a python or jq script given on stdin) as a redirect. Fixed
  in 1.0.33: both are text now; the `cat > f <<EOF` line itself, a redirect after a newline and an unquoted heredoc whose body runs a
  `$( )` substitution are still checked.
  Until it is fixed, do not ask that thread for anything its version lacks.
- **"Open tN" opened a new desk (or a new empty session) instead of the thread** (reported on a Mac with 1.0.12). *Not verified:* whether the
  app resolves the id of a `claude --bg` session with `claude://resume?session=<id>`; the mod only hands the link to `open` and cannot see
  what the app shows, so it never says the right session opened (the reply says "if a new desk opened instead, close it" and names the
  session). What the mod does regardless: a session started in a thread's folder (`~/.lean-agent/threads/tN`) is that thread whatever
  its session id (it never becomes a desk, and its id is recorded in `thread.json` `sids`); a session in `~/lean-agent-desk` is the desk.
  *Checks to run on the Mac, and what each result means* (please report the three outputs):
  1. `claude agents --json` — find the thread's row (its `name` is `tN · <title>`) and note its session id and `cwd`.
  2. `open "claude://resume?session=<that id>"` by hand, with the thread idle (press "Open tN" does the same after stopping its process).
     Does the app show that thread's conversation, or a new session?
  3. `claude agents --json` again — compare: the same id (the app resumed it), a NEW row or id in the thread folder (the app resumed it as a
     copy: lean-agent now treats that copy as the thread, but its history is the copy's), or a new session in another folder (the link did
     not resolve the id).
  Whatever the link does, `claude attach <id>` in a terminal reaches the thread's own session, and the app's session list shows it by name.
- **Auto mode: "a hook changed this call's input" / "auto mode classifier gave no verdict"** on an Agent call (1.0.16 only). 1.0.16 rewrote the call
  to `run_in_background: false`, which auto mode rejects, and the reissue then hit the duplicate guard. Update: lean-agent never changes a tool call's
  input now, a rejected call consumes no retry, and the threads pass `run_in_background: false` themselves.
- **"N script rule line(s) dropped by the size cap"** (`lean_rules check`, the doctor, the sync answer, `lean_script list`). Adopted scripts
  get one rule line each; what does not fit an area rule goes to `_project`, whose size cap holds (600 characters, plus the reserve
  `scripts.ruleChars`, default 500, never past 1800). Since 1.0.59 the lines are ranked before the cut: `scripts.pinned` first, then the most
  used, the most recently used, the name; the message names the cap, the size now and the maximum. Raise it with
  `lean_config set scripts.ruleChars 1000`, pin a script with `lean_config set scripts.pinned ["script-a"]`, or retire what nobody uses: the
  message lists retire candidates (0 uses, or idle 30 days). That list is only a suggestion; nothing is retired by itself, the desk asks you
  first and then runs `lean_script retire <name>`. A dropped script still has its recipe skill.
- **A script audit never got a verdict** (`lean_script show` says "unaudited" after the auditor finished, or `decide` says "was never audited").
  The mod records the verdict from the auditor's `LEAN-AUDIT` line when the auditor's Agent call returns; with a background auditor that
  return carries no verdict (1.0.12 forces auditor calls to the foreground; whether the engine honours that is *unverified*). Now:
  `lean_script audit` says "Audit started; verdict not recorded yet" and `show` says "audited, waiting for the verdict" until it arrives;
  the audit thread passes a background hand-back on with `lean_script record-audit` (name, sha, verdict, flags, reason; the mod checks it
  like a reply and needs its own record that an auditor started with the exact brief for that text), and `decide` falls back to the audit
  thread's last report with a `LEAN-AUDIT` line for that script text ("verdict taken from the audit thread's report", logged). Only one
  audit thread runs per script text. A network flag still needs your explicit adopt. A verdict passed on with `record-audit` is only as
  reliable as the session that relays it, so it is recorded but never adopts by itself: an `adopt` waits in the pane for your Adopt /
  Reject (`decide`); `adapt` and `reject` take effect as for a reply.
- **A rule does not load**: it must be a real file in `.claude/rules/lean-agent/`; `lean_rules sync` recreates it.
- **A thread seems stuck**: `goals` shows its last goal line; a status request goes out after an hour of quiet.
- **Spend refused**: `budget` shows which cap was hit; raise it in `config.json`.
- **A push is refused because the branch's worktree is registered to a closed thread**: nothing to fix by hand. The push takes the registration over for the pushing thread by script (live linked worktree of the project, HEAD at the approved sha, all push gates green); `lean_worktree register` from the thread does the same. A worktree of an open, parked or closing thread is never taken over: ask that thread to close it. `doctor` lists worktrees owned by closed threads.
