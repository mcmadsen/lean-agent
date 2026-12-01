# Where the space goes under ~/.lean-agent

A desk that runs for weeks leaves worktrees behind. One user's `~/.lean-agent` held 78 GB: 72 GB of worktrees (44 folders under one project, `git worktree list` showed 33),
4.8 GB of `work`, a 27 MB `ledger-legacy.jsonl` untouched for weeks. The worktree prune (`lean_doctor worktrees` / `prune-worktrees`, `lean_worktree prune` / `prune-confirm`)
only looked at worktrees git lists or `worktrees.json` names; the leftovers were invisible. Everything below is read-only until the user types the order.

**1.0.41:** the analysis (git per worktree, the orphan walk, the sizes) is a **background job**, never run inside the desk: "show the worktrees" answers at once ("started j1 ... ask: show job j1") or with a fresh result, and a 448	. that does not answer within 5 s is reported as "too big to measure (cut at 5 s)" (sizes are informational: a verdict never needs them). See [jobs.md](jobs.md); without the mod, [desk-tools-missing.md](desk-tools-missing.md) has read-only terminal commands.

## Orphan folders

A folder `~/.lean-agent/worktrees/<project>/<name>` is an **orphan** when it is no linked worktree of any repository: it is not in `worktrees.json`, no repository's
`git worktree list` names it, and its `.git` is missing, names a worktree admin folder that is gone, or names the admin folder of ANOTHER worktree (a copy). A `.git` whose admin
folder exists and names this very folder is a worktree (of a repository the mod may not know) and is never an orphan; neither is a folder whose `.git` is a FOLDER (a clone
somebody keeps there: its history is held nowhere else, it is never listed and never removed).

The analysis lists them apart from the worktrees, one line each, then one summary line ("11 orphan folders, 9.2 GB; 9 safe to remove"):

```
SAFE-ORPHAN  ~/.lean-agent/worktrees/acme/feat-x: no .git file; untouched 12 d, 9.0 GB, 143 entries
KEEP-RECENT  ~/.lean-agent/worktrees/acme/feat-y: its gitdir is gone (...); touched 0.4 d ago (rule: 3 d), 1.2 GB, 400+ entries
```

- the size is one `du -sk` with a 5 s timeout ("size unknown" when it does not answer);
- the newest modification time and the entry count come from a bounded directory walk (at most 400 entries in 60 folders; `+` marks a capped count; links are not followed);
- **SAFE-ORPHAN**: untouched for `worktrees.pruneMinDays` (default 3) and not the cwd of a running session; **KEEP-RECENT** otherwise, and when the running sessions cannot be listed;
- at most 40 orphans are analysed per call ("not analysed: N more orphan folders"), the answer is cached for 5 minutes, and the pane never runs it.

**Removal** only by `lean_worktree prune-confirm` / `lean_doctor prune-worktrees`, and only on the user's own typed order (the gate of the worktree prune: a message typed by the user
in the last 2 hours that orders the cleanup; one order, one cleanup). It removes the SAFE worktrees as before and the SAFE-ORPHAN folders: one `rm -rf -- <real path>` per folder after
these checks: the name is a plain folder name (no `..`, no `/`), the folder is no symlink, its real path is exactly `<real worktrees folder>/<project>/<name>`, git and the registry do not
know it now, its `.git` does not point at a live admin folder and is no folder, and, right before the `rm` (the git removals before it can take a while), it is still untouched
for `worktrees.pruneMinDays` and no running session is in it. An `rm` that times out says the folder may be partly removed (run it again). The answer names each removed folder and its size. Nothing else is ever deleted.

## The size warning and where the space goes

`lean_doctor check` and the pane's Health card show ONE grey info line when `~/.lean-agent/worktrees` holds more than `worktrees.warnGB` (default 20; 0 = off):

```
worktrees hold 72.0 GB (33 worktrees, 11 orphan folders): type 'show the worktrees'
```

The size comes from `~/.lean-agent/space.json`, written only by an explicit doctor step (`check`, `worktrees`, `fix`, `/lean-agent-setup`, the feedback export), at most hourly
(`du` with a 15 s timeout; a timeout keeps the old number). Never at a session's start, never from a timer, a hook or the pane: a `du` over dozens of GB at the moment the app
warms a session is what must not happen (`hooks/startup.test.ts` runs a desk with 44 registry entries whose git answers after 2 s and proves that). The other top-level folders of `~/.lean-agent` (`work`, `threads`, `logs`, ...) and the ledger files
are measured once a day into the same file, so the doctor can say where the space goes. A `ledger-legacy.jsonl` over 10 MB that nothing has written for 14 days gets one info line;
lean-agent never deletes it by itself (remove it yourself when you do not need the old numbers). The pane's refresh and the hooks only READ `space.json`; until an
explicit step has run once there is no line (nothing is measured behind your back).
