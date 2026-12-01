# Thread permissions: a thread never sits on a prompt nobody answers (1.0.43)

A thread is a background session (`claude --bg`, auto permission mode). A tool call the engine asks about and nobody answers stalls it for good: it looks idle or
blocked. Field report: a thread ran `rg -n -A14 -M 300 '<alternation regex>' <note in its own scratch folder>` (a read of its own notes, which the thread guard allows)
and the app showed "Allow Claude to run this command?" in the thread's own session.

## What was wrong (read from the engine, 2.1.333)

- The engine auto-allows a read-only command only for the flags its own list knows. Its `rg` list has `-e -f -i -n -o -A -B -C -m -d -g -t ...` and **no `-M` /
  `--max-columns`**, so that command is an ask. Read from the binary's strings; not reproduced live.
- The thread's `settings.json` always carried the bare rule `Bash` in `permissions.allow`. In auto mode the engine **ignores** such a rule: it logs
  `Ignoring dangerous permission Bash(*) ... (bypasses classifier)` and strips it (a bare Bash, an interpreter prefix, `curl` / `wget` ... are the "classifier bypass" rules).
  So the file never protected a background thread in auto mode.
- A mod's `tool.call` hook can only **deny** (`ToolCallResult`); allow and ask belong to the permission rules. The only plugin-side way to remove a prompt is a narrow
  `permissions.allow` rule in the session's settings.
- The thread guard itself read `-M 300` as an operand and **refused** `rg -n -A14 -M 300 ...`, `head -n 20 <file>` and `find <dir> -name '*.md'`. Fixed (below).

## What the engine reference says about rules

| Question | Answer | Verified |
|---|---|---|
| Allow rule forms | `Bash(cmd:*)` (older spelling) = `Bash(cmd *)`; `*` stands for any text, also in the middle; a rule ending in ` *` also covers the bare command | `:*` -> ` *` and the glob read from the binary; the **middle `*`** (the `git -C * log` rules) not run live |
| Compound commands (`\|`, `&&`, `\|\|`, `;`, `&`) | split, every part must be covered; an output redirection or a substitution is judged separately | engine's documented behaviour and its strings ("Compound command contains ..."); the spec's matcher mimics it, the engine's own is the truth |
| Deny beats allow | deny, then ask, then allow; the first match decides | read in the binary's Read-tool path; the Bash path was not read separately; documented for every tool |
| A hook's deny vs an allow rule | the hook comes first: plugin reference, `tool.call`: "`next(e)` runs the hooks beneath, then core (the permission prompt, the tool itself)"; `{ deny }` refuses before any rule is looked at | verified from the reference |
| Does an allow rule skip the auto-mode classifier? | yes for a narrow rule that matches: `tool.judge` "fires when auto mode is about to ask its classifier, after every rule, hook and check that only a person may answer". A broad rule is stripped first (above) | reference + binary; not run live |
| Plugin-side `allow` | `tool.check` hooks may answer `allow` (reference), but that would decide from the plugin; this fix keeps the engine's own rules in the thread folder and the guard as the gate | read, not used |

So the order for a thread's Bash call is: guard (deny) -> deny rules -> allow rules -> classifier / prompt. An allow rule never runs a call the guard refused.

## The table (hooks/threadallow.ts, ALLOWS)

One table in code; the rules, the guard examples the spec runs through the **real** guard, and the deny rules that go with them are all generated from it. `role` names the
guard that permits the class: `thread` = the thread's own call, `worker` = a worker / reader subagent (the thread guard sends those commands to a worker; the same
settings file covers the subagents of the thread).

| Class | Example | Allowed by the guard how | Rules | Prompt before | After |
|---|---|---|---|---|---|
| `search` | `rg -n -A14 -M 300 '<regex>' <scratch note>`, `grep -rn x <dir>` | thread: `bashSegOk` SEARCH, absolute paths in lean-agent state, value flags are no operands (1.0.43), `rg --pre` refused | `Bash(rg:*)`, `Bash(grep:*)` | yes for flags outside the engine's list (`-M`) | none |
| `list` | `ls -la <dir>`, `cat`, `head -n 20`, `tail`, `wc -l`, `find <dir> -name '*.md'` | thread: LIST, absolute lean paths; `find` without `-exec -execdir -ok -okdir -delete -fprint* -fls` (1.0.43) | `Bash(ls:*)` `cat` `head` `tail` `wc` `find` | only for unusual flags | none |
| `filter` | `rg ... \| sort \| uniq -c`, `cat f \| jq .a` | thread: only after another command, flags only (`filterOk`) | `sort` `uniq` `cut` `tr` `nl` `jq` | per part: unlisted flags | none |
| `git-read` | `git status`, `git -C <wt> log --oneline -5`, `diff --stat`, `show`, `rev-parse`, `ls-files`, `merge-base` | thread: GIT_OK / read-only git; `git -c`, `--output`, `--exec-path` refused (1.0.43) | `Bash(git <sub>:*)` and `Bash(git -C * <sub>:*)` | the `-C <dir>` form and unlisted flags | none |
| `git-branch` | `git branch --list`, `--show-current`, `-a -r -v -vv`, `worktree list`, `remote -v` | thread: GIT_OK | exact rules (never `branch -D`, `worktree remove`, `remote add`) | rarely | none |
| `git-more` | `git cat-file -p`, `describe`, `show-ref`, `for-each-ref`, `ls-remote`, `config --get` | worker / reader (the thread guard refuses them) | `Bash(git <sub>:*)`, `git -C * <sub>:*` | for flags outside the engine's list | none |
| `stat` | `stat f`, `du -sk dir`, `test -f f` | worker / reader | `stat` `du -sk` `test` | rarely | none |

Deny rules written with them (DENIES): `rg --pre*`, `rg --hostname-bin*`, `find -exec* -ok* -delete* -fprint* -fls*`, `sort -o* --output* --compress-program*`,
`git -c *`, `git * -c *`, `git * --output*`, `git * --exec-path*` (flag in front and in the middle). They keep an allowed prefix from reaching a form that runs a program or
writes a file even where the guard is not there.

**Not in the table, on purpose:** `rm` `mv` `cp` `mkdir` (writes), git writes (`add` `commit` `push` `switch` `branch -D` `remote add` ...), `curl` `wget` `az` `gh` (forge
reads go through the thread tools / the guard's forge allow-list, writes through the desk), package managers, `sed` (its script language writes and executes: `w`, `e`),
`awk`, `node` and `sh` (an interpreter prefix is a classifier bypass the engine strips anyway; the brief asked for the plugin's own scripts path, but a path rule is open to
`..` and runs code; scripts go through `lean_run` / `lean_script`). `uniq <in> <out>` writes `<out>`: a prefix rule cannot say "no file operand"; the guard refuses a file
operand for it, and `sort -o` has its deny rule.

### Everything else a thread may call (inventory of the rest)

| Class | Guard | Engine in auto mode | Rule |
|---|---|---|---|
| Edit / Write inside `~/.lean-agent` (worktrees, scratch) | `inLean` / worker grants | allowed by `Edit(//<lean>/**)` / `Write(...)` (written since 1.0.0) | existing |
| Read / Grep / Glob in the session folder and `~/.lean-agent` | guard limits | read-only file tools in the working directories (`additionalDirectories` holds `~/.lean-agent`) need no rule | none needed (engine docs; not run live) |
| `ToolSearch`, `Skill`, `TodoWrite`, `SendMessage`, `TaskStop`, `Monitor`, the `mcp__lean-agent__*` tools (`lean_run` ...) | pass | the engine's own checks / the mod's tools: no prompt | none |
| Bash in the thread's worktree: git add / commit, tests | git own-work rules; tests go through `lean_run` | **still decided by the classifier**; a prompt is possible | none: not read-only. The card below names it |
| `WebFetch` / `WebSearch` | pass | WebFetch asks per domain | none: sends text out. The card names it |
| MCP tools of a requested server | per-job grants (`allow-mcp`) | ask / classifier | none: grants are lean-agent's own, not a settings rule |
| Subagent writes (worker edits outside the lean folder) | worker guard | classifier | none |

Known gaps (reviewed, accepted, the guard is the gate): a `*` in the MIDDLE of a rule spans words, so `git -C <dir> branch -D log` matches the `git -C * log` allow rule
(the guard still decides whether that write may run; the allow only removes the engine's prompt for what the guard permits, and the classifier / prompt still applies to
a git write the table does not name: it is not in the table, so nothing covers `branch -D`); the deny rules `git * -c *` / `git * --output*` match anywhere in the line,
so `git commit -m "fix -c handling"` is denied in a thread (write the message with another word); `uniq <in> <out>` and a clustered `sort -uoFILE` are stopped by the guard
(`filterOk`) only, not by a rule; a completed tool call of the thread (a parallel one) ends the `permission-wait.json` record while the ask may still be open (the card then
says the old text). The `-C` rule form and the deny / allow order are the engine's; not run live.

Counts: 7 classes, 59 allow rules, 34 deny rules (the `-C` forms double the git rules); 7 rows of other calls, 3 of which can still prompt (git writes and tests in the worktree, WebFetch, MCP tools).

## When one still happens

- **The card names it.** The thread's own mod listens to the engine's `classic.PermissionRequest` event (listen only: the event goes on unchanged, nothing is allowed
  or denied) and writes the tool and the first 200 characters of the command to `<thread folder>/permission-wait.json`; a completed tool call clears it. The desk
  already shows a card for a thread that waits on a prompt (`claude agents --json`, `waitingFor`); it now says
  `t85 waits for your permission: rg -n ... (open the thread to allow or deny)`. One desk notice per wait (the card key did not change). Only a thread that waits is read.
- **One typed step.** For a read-only class of the table the card adds `lean_thread allow-rule t85 search`: it merges that class (and the deny rules with it) into that
  thread's `settings.json`. Only a class **of the table** is accepted, never a rule of the caller's own.
- A wait with no record (the classifier, a tool the event did not name) keeps the old text `tN waits on a prompt in its own session`.

## Existing threads

A thread keeps the settings it started with. A new session from a handover (restart) rewrites the file with the table. `lean_doctor fix` merges the table into the
`settings.json` of every **live** thread folder without restarting anything (a user's own entries stay; entries lean-agent wrote are listed in
`<thread folder>/allow-ours.json`, and are removed again when the table shrinks). Whether a **running** session rereads its folder settings: the engine has a settings
change detector (a file watcher in the binary) so it probably does; **not verified live**. A restart reads it for sure.

## The desk is not in this table (1.0.45)

The table is for threads, which are background sessions nobody answers. The desk is a session the user watches and its shell asks on purpose ([threads.md](threads.md), "The desk
looks at its own state without a prompt"): nothing of this table is added to the desk's settings. What the desk needs from lean-agent's own state it gets from the Read tool
(`~/.lean-agent` is an additional directory of the desk folder) and from `lean_thread inbox` / `report` / `find`; no text it reads tells it to run `tail`, `cat` or `rg`.

## The selftest

`thread-permission` (docs/selftest.md): the probe thread runs `rg -n -A1 PROBE <its folder>/brief.md` through the Bash tool. PASS = it ran; FAIL = the probe thread sat on a
permission prompt for it: `a thread prompts for a read-only command: permission rules missing (<command>)`. Spec: hooks/selftestguard.test.ts lists the step as a
guard-allowed one (the old refused `echo $VAR` step is still caught).
