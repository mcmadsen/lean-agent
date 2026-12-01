# Context size

Moved out of the [README](../README.md) (the text is unchanged). Context limits of the desk and of threads, keep mode, what a restarted thread receives. Index of all docs: [README.md](README.md).

## Context size

Every request pays for the whole context in cache reads, so lean-agent keeps contexts small without interrupting work:

- **A thread that reports `done` is finished as a session.** When its last report is `done` and its turn has ended, the desk's
  10 s tick stops its process ("t3 finished: next message starts a new session"; the pane row says so). A thread that reported
  done but is still on a final step is stopped only once it is idle. Any later `send`, `wake`, `resume` or `start` for it starts a
  NEW session with a handover (brief, goal, notes, reports including the done report, queued messages, branch and worktree), never a
  resume of the old conversation (unless the thread is in keep mode, below). Nothing checkpoints a thread mid-work.
- **Restart buttons** (the pane, instead of any automatic restart): every open thread card has `Restart` (press twice: the second
  press confirms; a working thread's label warns that the current step is lost). It stops the session (only one in the thread's own
  folder) and starts a new one with the handover, same model and effort ("Restarted from the pane."). The desk can do the same with
  `lean_thread restart tN` when you ask. `Restart desk` (or `/lean-agent-restart-desk`) writes `~/.lean-agent/desk/handover.md` and
  opens a new desk session, which reads it. The mod cannot close the old desk (no engine call closes a session; it is a Desktop session,
  which `claude rm` and `claude stop` are not assumed to reach): it records the old session's id and title before the new desk opens, and
  the new desk's first notice, then once per desk turn, and the doctor name it and say "archive it in the Claude app (right-click,
  Archive)" until `claude agents --json --all` no longer lists it as an active row (a row is taken as archived only when the listing says
  so: that field is an assumption, so the reminder also ends 7 days after the restart). A desk the listing never shows cannot be checked:
  the reminder ends 24 h after the restart, or with `lean_doctor dismiss-old-desk`. `claude rm <id>` (no flags) runs only when that exact id
  is listed as a background-kind session that is not working and lives in the desk folder; the result is logged in
  `~/.lean-agent/desk/old-desk.json`. The mod never stops the Claude app or a service.
- **Oversized tool results are cut before a thread sees them.** A Bash or MCP text over 20000 characters keeps its head and tail;
  the full text is saved under `~/.lean-agent/output/` (the same folder as the Bash line squeeze; files older than 7 days, and all but
  the newest 2000, are pruned) and one line says where. Edit and Write results, errors, subagents and the desk are
  never touched. `lean_doctor stats` counts it ("saved 140.0k chars in 12 results"). Set `{ "toolResultChars": 30000 }` in
  `config.json` to change the limit (a value below 2000 is ignored; `0` turns the cut off).
- The **desk**, when idle and over `deskTokens` (config.json, default 200000), compacts itself with fixed instructions (goals, open
  threads, questions, your decisions and approvals kept; tool output dropped). A compaction that was vetoed or failed is recorded with
  its reason (a notice, and `lean_doctor check`) and tried again when the desk's turn ends. If it cannot compact, `desk/handover.md`
  is written and the status line reads "desk context Nk: type /compact (or start a new desk session; it reads the handover)".
  **In Claude Desktop the desk is an SDK (headless) session, and the engine does not offer `session.compact` there** ("compaction
  here runs inside a turn"). That is not a failure: it is asked once per session start (no retry, no red row, no notice), and while
  the desk is over `deskTokens` the pane shows, under "Needs you", "desk context Nk: the app cannot compact the desk automatically.
  Press Restart desk (fresh desk with the handover) or type /compact" with the `Restart desk` button on the same card (press twice;
  the header's bar has the same button from 80 % of the limit).
  `lean_doctor check` shows it as a `note` row, not `FIX`. The mod does not send `/compact` itself: no engine call is documented to
  run a slash command in a headless session.
  The 1.0.6 key `checkpoint.deskTokens` is still read; `checkpoint.threadTokens` and `checkpoint.enabled` do nothing (the thread limit
  below is the top-level `threadTokens`, a different rule: it acts at the next message, never mid-work).

### Thread context limit and keep mode

Two Opus threads averaged about 180k tokens of context per request, and cache reads of a long conversation dominated a whole day's
cost. So a thread's context is capped, at turn end, and a thread can opt in to keeping its session after it reports done.

- **What is recorded.** The thread's own mod writes its context size at the end of every main-thread turn into the thread's folder
  (`~/.lean-agent/threads/tN/context.json`: `tokens`, `at`, `sid`; a temp file moved over the old one, so a reader never sees half a
  file). The engine raises `session.measure` after each turn in which a figure moved; its `context` is what `$.session.usage()`
  answers, and `context.tokens` is the input tokens the last request was answered over (uncached, cache-written and cache-read
  together). `Stop` is not used: in the engine's types it is the person pressing Esc or Ctrl+C, not the end of a turn, and the classic
  `Stop` hook carries no size. Subagent turns do not raise it, so only the thread's own conversation is measured.
- **What happens at the limit** (`threadTokens`, default **200000** since 1.0.35, was 120000; the warn level is the soft checkpoint, 80% of the effective limit): since 1.0.19 the thread STOPS working (next bullet: the hard stop). When the NEXT message for the thread arrives
  (`send`, `wake`, `resume`, the chaser) and the session is idle or done, its recorded size is compared with the limit. Over it (one
  token over, equal is fine): a NEW session starts with the handover (brief, goal, notes, reports, queued messages, task first)
  instead of a resume, and the reply says so: "context was 242k (limit 200k): started a new session with the handover (old
  conversation kept read-only, not resumed) ... handover about 9.0k usage tokens (first turn, estimate)". A working session is never
  touched: the message queues as before and the check runs when it is idle or done. A usage-limit resume skips the check (that session
  was stopped inside a turn, so its last turn-end size is not current).
- **When the size is not known** (a thread from before this feature, a write that failed, a record made by an older session id of the
  thread, a damaged file) the session counts as under the limit and is never restarted on a guess; `lean_thread list` says `ctx unknown`.
- **The limit is 200000 since 1.0.35** (it was 120000; the desk's limit is 200000 too). **A higher limit means each turn re-reads a bigger cached context: the cost in usage tokens
  grows with it. You chose 200k; `threadTokens` lowers it again** (e.g. 120000 in `config.json`; the soft line and the warn level follow). What it costs: every request of the
  thread re-reads the whole context from the cache (about a tenth of the input price), so a thread that lives to 200k instead of 120k pays about two thirds more cache reads per
  request near the end of its life, and a longer session summarises worse; the base of every session (next bullets) is paid either way. Lower is cheaper per request but restarts
  more often (each restart pays the handover once). **The effective limit is never more than 90% of the model's real context window** once the thread's session reported it
  (`context.json` `window`, the same rule as the desk's): a 200k window gives 180000, and the pane says `ctx 51k/180k`. One value drives the rest: the soft checkpoint
  (`threads.softCheckpointTokens`) defaults to 80% of the effective limit (160000 of 200000, 144000 of 180000) and the warn level (`threadWarnTokens`) to the soft size, never above 83%;
  `lean_thread limit tN <tokens>` (40k to 200k) still gives one thread its own limit and moves its soft line with it.
- **The warning.** The card, the thread pane and `lean_thread list` show `ctx 96k/200k, +4k/turn` (the growth per turn is the mean of the last
  20 turn-end samples in `context.json`; no figure before two steps up). The colour: dim up to the warn level, yellow above
  it, red over the limit (the line then says the next message starts a new session).
- **Keep mode** (off by default): `keep: true` on `new` / `start` (the new-thread form has a "Keep session" choice, off), or
  `lean_thread keep tN on|off`; stored as `keep` in `thread.json`. Without keep a thread that reported done is finished as a session and
  its next message starts a new one ("new session (not in keep mode)"). With keep it is NOT finished: follow-ups resume the same session
  ("resumed (keep mode): context 85k, cached re-read ~9k usage tokens (estimate)") until its context passes the limit, and then the restart above
  applies (the limit wins over keep). A resume re-reads the whole context from the cache each turn; a new session pays one small
  uncached handover: keep mode pays off only for many small follow-ups to the same thread.
- **What it costs.** The numbers are estimates from lean-agent's own price table (`hooks/budget.ts`): a fresh session's handover is
  priced as uncached input of the model it starts on (about four characters a token), a resume as the recorded context read once from
  the cache. No model computes anything.
- **Config** (`~/.lean-agent/config.json`, tokens, whole numbers of at least 10000; anything else, a string included, is ignored and the
  default applies): `threadTokens` (default 200000), `threadWarnTokens` (default: the soft checkpoint size, 80% of the effective limit).

### Where a thread's context goes, and keeping it small

`lean_doctor overhead tN` prints what a thread session's context is made of, by part, largest first, each with the one config line or action that shrinks it (the thread's own mod records the engine's context breakdown in its folder, `context-parts.json`: counted at the first turn end, estimated at every later one). The start reply says "fixed base F k (tools, MCP tools, skills, memory ...) + first prompt P k = first request N k" and "free context M k (limit L k, base B k)"; the pane and list show "ctx 96k/120k (fixed 28k)". The fixed base is what every request carries (system prompt, built-in tools, MCP tool schemas, the skills listing, memory files, custom agents); the first prompt is the brief or handover, and the messages are the work. What the first request is made of, part by part and attachment by attachment (`node scripts/first-request.mjs --attachments tN`), the 1.0.44 trims and the ceilings: [A thread's first request](first-request.md).

**The "split this task" hint (`hooks/briefsize.ts`).** `lean_thread new` / `start` / `send` add one line when the files a brief names add up to more than half the thread's free context (and at least `tasks.splitHintTokens`, 60000). 1.0.44 stopped the false alarms (two worktree-removal briefs were told 1123k and 2688k tokens): logs, lock and dependency integrity files, binaries and everything below `node_modules`, `.yarn*`, `dist`, `build`, `coverage`, `.git` are not counted; one file counts at most as much as a 64 KB read; a brief whose verbs only list, delete, remove, move or archive (worktree removal, cleanup) reads no sources and gets no hint; the line names the three biggest contributors with their size ("largest: m1.ts 66 KB (of 400 KB), ...") and ends with one sentence on how to ignore it.

Four things keep the messages small. Readers and workers write findings longer than a few lines to `<thread folder>/scratch/<job>-<short id>.md` and answer with the path and at most 5 lines (`workers.answerChars`, default 1200: a longer final answer is sent back once, a second one is counted as `answer-too-long`). At the warn level the thread is told once to write what it has learned to `scratch/notes.md`; a restart's handover carries those notes and the scratch file list and says not to re-read the sources they cover. A reader the permission check denied is retried once with one file and one question, then read in counted slices of 200 lines. And `lean_thread new` / `start` / `send` warn the desk, by script, when a brief names sources over half of the thread's free context: split it into a READING thread that writes a summary file and a WRITING thread that reads only that file.

The fixed base shrinks too: a thread's skills listing holds only the lean-agent skills a thread uses (listing budget thread <= 1.5k tokens, desk <= 2.5k, `threads.skills: all` turns the trim off), and lean-agent's own tool schemas are short (thread <= 4.5k tokens, desk <= 6k; `lean_rules`, `lean_compare`, `lean_worktree` and `lean_profile` load through ToolSearch when a skill needs them). Both budgets are pinned by specs.

### Keeping the desk's conversation small

The desk only routes work, so its conversation should stay small, and the mod makes it so by script. A thread's report reaches the desk as a digest: the thread id and state, the first 400 characters cut at a sentence end, one line each for the sha, branch and review verdict, and the path of the full report file (`lean_thread report tN` returns more: `section: "<heading>"` or `full: true`). A question, an approval request and a blocked report keep their full text. `lean_thread list` is one short line per thread (`verbose: true` for the long form), a start / restart / send reply is at most 3 lines, and `lean_doctor check` prints the FIX rows and a count (`verbose: true` for every row). To see what a desk's Messages are made of, ask `lean_doctor context`: tokens by source, the ten largest items (kind and time, never the text) and the growth per turn.

The desk cannot compact itself in the app, so it has a limit instead: `desk.contextLimit` (default 200000, the older `deskTokens` still counts; at most 90 % of the model's real window). From 80% the handover is written and the pane says "desk context N k of L k: restart the desk soon (the handover is ready)" (the Restart desk button is always in the header card); at the limit the desk's next reply starts with one line saying so. With `desk.autoRestart: true` (default false) the mod opens the new desk itself at the end of the turn when no question to you is open. The handover carries the open questions, pending requests, grants and what each open thread is doing, and is at most 3k tokens. Config: `desk.reportChars` (default 400; 0 = the full text), `deskTokens`, `desk.autoRestart`.

### What a restarted thread receives

A thread that starts again (reopen, restart, a resume that must start fresh) gets a handover built by script from the store, never from the old conversation. `lean_doctor handover tN` previews it and starts with one header line: "handover for tN: about X tokens: brief B, corrections C, notes N, snapshot S, preflight P".

- **The brief is the oldest word.** Directly after it comes "Corrections since the brief" ("These came after the brief and win where they differ:"): every desk message to the thread after its start, queued or delivered, including the text given to a restart / wake / resume, newest last, each with its time. A path in the brief that points into another thread's folder is flagged, because the thread cannot count on reading it.
- **Notes are found where the thread kept them**: `notes.md`, `notes/*.md` and `scratch/*.md` (newest first, at most 6 files). The text of `notes.md` and `notes/progress.md` (else the newest notes file) is carried within the handover budget, the rest by name, size and first line with "read these before re-reading sources". With no goal set, the goal is the first line of the brief. The doctor preview lists the files it used and those it found but left out (reason: budget).
- **One account of the checkout.** The state snapshot and the preflight section read one computation of `git status` and `git diff --stat HEAD`: a snapshot younger than 60 s is reused ("as of <time>"), an older one is recomputed once and written back. The handover states the commit and whether the worktree was dirty, and prints one diff number per file.
- **Open tasks are the thread's own.** The preflight lists only open to-do items that carry the thread's id, branch or worktree, or PR / work item, or share at least two significant words with its goal or title (stop words: `hooks/stopwords.ts`): at most 5, then a count of the others ("N more tasks not about this thread"), never the rest. With none linked it says "open tasks: none linked to this thread".

### What fills a thread's context, and how little a restart needs

A thread's context is its cost, so lean-agent keeps it small by script. At the warn level (`threadWarnTokens`) and again at 90% of the limit the thread's next tool result carries one line: what its context consists of (tool results by tool, its own tool inputs and Agent briefs, worker answers, the first prompt, the two biggest single results by kind and size, never their text) and one fix for the largest source. `lean_doctor context tN` prints the same, and the thread can ask for it itself with `lean_run {context: true}`.

Noise is cut before it enters the conversation: `lean_run` answers a recognised runner (jest, vitest, mocha, node:test, pytest, go test, cargo test, tsc, eslint, and the yarn / npm / pnpm wrappers) with the exit code, the runner's totals and the failed tests only (a clean run is one line); an unknown runner keeps its last 15 lines; the whole output is the file named in the reply. A thread's own Bash and MCP results are capped at `threadToolResultChars` (default 8000; a worker's keep `toolResultChars`, 20000); the cut says which command produced the text, and a `git diff` / `git show` result adds "use --stat first, then one path at a time". A worker brief over 1500 characters gets a hint to point at a notes file instead of restating it.

A restart prompt is built by script and bounded. `handover.mode` in `config.json` is `"core"` (the default) or `"full"`. Core: at most ~1500 tokens, only what changes behaviour (the task line, the first 600 characters of the brief, at most 5 corrections since the brief, the open question or blocked request verbatim, branch / HEAD / dirty / one diffstat line, the next step) plus a pull list of one-line commands with sizes. Reports, the state snapshot, the preflight and the notes are not in the prompt; the thread pulls a section when the next step needs it: `lean_run {pull: "reports"}` lists the reports and `{pull: "reports", section: "3"}` reads one; `{pull: "notes"}` lists headings, `{pull: "notes", section: "<heading>"}` reads one; `{pull: "snapshot", section: "status,tasks"}`; `{pull: "preflight", section: "<word>"}`; `{pull: "brief"}`. Full: the bounded prompt (`handoverTokens`, default 6000, for the whole prompt: the last 3 reports as digests, the snapshot at 1500 characters, the preflight at 800). `lean_doctor handover tN` shows both sizes against their budgets and says "over budget by N tokens" when a fixed part does not fit.
