# Memory

Moved out of the [README](../README.md) (the text is unchanged). Remembering a rule or a fact without bloating context, and how the store carries a session over to the next. Index of all docs: [README.md](README.md).

## Memory: remember this without bloating context (1.0.31)

There is ONE private memory store (`~/.lean-agent/memory/items.json`, outside every repository; never `CLAUDE.md`, never a project's rule files) and a script that decides what of it a session sees, under a token budget you can read.

**What an item is.** `id`, a scope, a kind, a text of at most 200 characters, when, who (`user-typed`, `desk`, `thread`, `script`), how often it was used, and optionally a trigger and an output path. Scopes: `desk`, `global` (always), `project:<name>`, `thread:<tN>`, `task:<id>`. Kinds: rule, fact, decision, preference, correction. Status: active, candidate (waits for you), retired.

**Budgets** (all by script, tokens are characters / 4; the keys are in the settings table above):

| what | default | config key |
|---|---|---|
| one item | 200 characters; longer is refused ("shorten it") | fixed |
| items per scope | 40 for desk, global and a project; 12 for a thread or a task. Over it the add is kept, the reply names the candidates to retire and the key to raise, and the desk asks you: retire one and save / raise the limit / do not save | `memory.maxPerScope` (set: every scope), `memory.maxPerThread` |
| the standing-orders list every session starts with | 800 tokens (about 40 typical orders; a full 200-character order is about 55); the lowest-ranked lines are dropped ("+N more") | `memory.indexTokens` |
| the "memory: ..." reminder line (at most 3 items) and a trigger line | 300 tokens | `memory.relevantTokens` |
| automatic capture of typed words | on | `memory.autoCapture` |

Measured (spec `memoryindex.test.ts`, 12 ordinary standing orders): the list is 201 tokens against the budget; the old thread memory section carried the last 20 notes (about 500 tokens) on every request.

**Who sees what.** The desk: its own items and the user's habits (`global`). A thread: its own, its project's, its tasks', and the habits; never another thread's or project's. Ranked thread > task > project > global, then newest. The list is a prompt section (it stays after a compaction) and part of every restart handover. Only rules, preferences and corrections are in it; facts and decisions are found: `lean_memory find <words>` on the desk, `lean_run {pull: "memory", section: "<words>"}` in a thread, or by a one-line "memory: ..." reminder when your prompt matches an item that is not already in the list (word overlap, no model; each item once per session).

**What is captured automatically** (only from what YOU typed in the chat box or through Remote Control):
- explicit words ("remember", "from now on", "going forward", "always", "never", "don't ... again"): stored at once, with one line "remembered: <text> (undo: lean_memory retire m3)". A question and a complaint are not captured.
- softer corrections ("no, I said", "that's wrong", "I told you"): a candidate, shown once to confirm (`lean_memory confirm mN`) or drop.
- a rule that would loosen a safety rule (permissions, approvals, pushes, sends): never stored on its own; only your own typed `/lean-agent:remember <text>` keeps it. A thread cannot add one.
- the scope is guessed by script; when it cannot tell, the desk asks "for this thread, this project or always?". A text with a secret, an email address or a path in a home folder is refused (write `~/...`).

**Rules with a trigger.** `trigger`: `after-commit`, `after-step`, `before-push`, `on-pr-open` or `keyword:<word>`, and an `output` path. The mod adds ONE line at that event ("memory trigger (after-commit): m4 keep the living plan doc up to date -> update ~/Downloads/plan.md"), at most one line per turn.

**Standing rules for one thread.** `lean_thread rule tN <text>` (`on: false` turns one or all off; `trigger`, `output`) and `rules: [..]` at `new` store `thread:<tN>` rules: first in the thread's list at its first prompt and every restart; `lean_thread list` and the pane say "N rules"; `lean_memory edit` / `retire` change them. A follow-on thread inherits them only when you say so ("same rules as t3"). Your habit rules ("after a PR is opened, link the work item and set it to Reviewing") are `global`: every thread has them, without `CLAUDE.md`.

**Hygiene.** `lean_memory list [scope]`, `retire`, `edit`, `prune` (suggests, never does it: unused facts, contradicted items, unconfirmed candidates, a closed thread's rules). `lean_doctor memory` prints per scope the items and tokens, what the last sessions really got, and an OVER BUDGET line; `lean_doctor check` has a `memory:` row.

**Notes from before 1.0.31** (`memory/notes.jsonl`) are imported once as facts (a thread's note stays that thread's, a project's note that project's); a note with neither is no longer shown to every thread.

**Text the mod writes is never captured (1.0.64).** Field 1.0.62: reopened threads saved the resume prompt's status line as a rule. In a thread, a prompt that holds text lean-agent writes (the resume lead "Resume the work now (task: ...)", the status line "Answer status requests with a short lean_report as a side effect, never as the whole turn.", the waiting leads of a handover, "New instructions from the desk are at the END of this prompt", the machine-restart and usage-limit resumes, a desk message, the wake mark `<!-- lean:n=N -->`) or its own start brief (`brief.md`: a review or Fix brief too) is skipped as a whole. In the desk a wake mark or desk message skips the prompt, a quoted mod sentence only itself. `/lean-agent:remember <text>` is the user's own word and never skipped for mod text; a command whose text is terminal or app text gets a "not remembered" line. An auto-captured rule saved from mod text by an older version is listed by `lean_doctor memory` under RETIRE (never one typed with the command).

Not tested live: the real `origin` of a typed prompt in the desktop app and in Remote Control, whether the app hands `/lean-agent:remember <text>` to the prompt hook as typed, and the pane's "N rules" text; token numbers are characters / 4.

## The store is the memory

A session started from scratch must know what it needs from the old one through lean-agent, so sessions stay small and replaceable.
Everything here is done by script (the thread's or the desk's mod), never by a model turn.

- **State snapshot.** At every main-thread turn end the thread's mod writes `<thread folder>/state.json` atomically: branch, HEAD,
  `git status --short`, diff stat, files edited this turn, task list (what the thread wrote with its task tools), last report, open
  questions and the context size. The handover of a fresh session includes it (and the preflight text when `hooks/preflight.ts`
  registers one with `setPreflight`).
- **See the handover.** `lean_doctor handover tN` prints exactly what a fresh session would get: the sections, the tokens of each, and
  what is missing (no goal, no notes, no snapshot). The handover is cut to `handoverTokens` (config, default 6000): the least needed text
  goes first (remembered items, notes, queued messages, older reports), the newest stays, and every cut line names the file with the full text.
- **Hard stop at the limit** (1.0.19; field: a thread that had "checkpointed" kept working and reported the checkpoint again at every turn). At or
  over `threadTokens`, from `session.measure` at a turn end and from the tool.call hook every 10 tool calls (`$.session.usage()`, so a long turn
  cannot run past it), the thread's mod writes the snapshot and ONE record to the desk per session ("context 203k over the limit 200k: state
  saved, restart me"; never again for the same session), then refuses every further tool call of the thread itself except `lean_report` with
  one line ("context limit reached (203k of 200k): your state is saved. End your turn now; ..."; refusal rule `context-limit`). Workers already
  running finish; their results are put into the snapshot's "pending results" by script and handed to the fresh session, never acted on. A
  session whose last report is a question or `blocked` may still ask and report. A `lean_report` that is only a checkpoint / context notice is
  accepted once, then answered with the stop line. The thread guide and the `lean_report` description say: never report a checkpoint or your
  context size, the mod does it.
- **Automatic restart at the context limit** (config `threads.autoRestart`, default true). The desk's timer restarts a stopped thread with work
  left (not after done, blocked or a question: its next message starts fresh) as soon as its session is idle (20 s after the record) or
  `threads.stopGraceMinutes` (default 3) after it even if the session still shows as working (every tool call is refused by then): a fresh session
  with the task-first handover, the snapshot and the pending worker results, the old one removed, a notice and a toast with the size and the
  estimated cost. One automatic restart per thread per 10 minutes; a fresh session that starts over the limit stops and asks you; a session
  waiting for your answer is not restarted; only while the desk runs. The check when the next message arrives stays as the fallback.
- **The base of a thread session, measured** (`claude -p 'Reply with the single word ok.' --model haiku --output-format json`, input + cache read
  + cache creation tokens, before any work): plain folder, all built-in tools 42,044 · `--tools Agent,Bash,Read` 10,230 · `--tools ''` 3,730 ·
  thread folder as is 47,133 · thread folder `--tools Agent,Bash,Read` 19,779. In this build (same method, thread-shaped folder, no lean-agent MCP
  tools): default 40.7k · `Agent,Bash,Read,SendMessage,TaskStop` 12.7k · `+Skill` 21.2k (the skills listing, ~8.5k, is folder-dependent) ·
  `+Edit,Write,Grep,Glob` 23.3k (with Skill) / 14.9k (without). The built-in tool schemas are about 38k of the base. `permissions.deny` does NOT
  remove a tool from the request; `--tools` does. A subagent can only use tools its parent session has (measured: a `lean-agent:worker-haiku` of
  a parent started with `--tools Agent,Bash,Read,Skill,SendMessage,TaskStop` answered "Write is disabled"; with `Edit,Write,Grep,Glob` added it
  wrote the file), so the default list keeps what workers and readers need: `Agent, Bash, Read, Edit, Write, Grep, Glob, Skill, SendMessage,
  TaskStop, ToolSearch, WebFetch, WebSearch` (measured in a bare environment: 47.1k with the full set, 31.0k with this list, so about 16k less
  on every request; that is the floor: your base depends on your plugins, skills and connectors (a field machine measured 62k with the same list): run
  `lean_doctor overhead probe [tN]` to see where yours goes; the mod still refuses the thread's own edits). Config `threads.tools` (array of names) replaces the list; `[]` or `"all"` starts
  threads with the full set again. A tool a thread or worker then lacks is recorded as a missing tool (feedback export). The flag goes on a fresh start, an automatic restart and a `--resume` (before the `--`); it is
  ignored with `lean.orchestrate: false`. The desk is opened by the app without flags and no settings key equivalent to `--tools` was found: its
  pool is cut by the mod's `tool.list` hook (`tools.desk.drop`), unmeasured. `lean_doctor overhead [tN]` shows the REAL base (the first
  request of a session transcript) next to the text estimate, and the start reply of a thread says the measured base once a thread session
  recorded it (`base.json`).
- **`lean_doctor context tN`** names the three biggest sources of the thread's context (by tool, from its transcript) with one suggested fix each.
  The result of a BACKGROUND worker arrives as an engine notification the mod has no hook for, so it is not cut to the job schema (only a
  foreground result is); the brief asks for the foreground and the schema.
- **Answers from the store.** `lean_thread find <words|PR|branch|project>` lists matching lines with thread id and source file.
  `lean_thread ask tN "<question>"` answers from the store by script when lines match, else starts a FRESH small session (haiku, low;
  config `ask.model`, `ask.effort`) with the handover and the question; the big old session is never resumed. `lean_thread report tN`
  gives a script summary: state, sha, review verdict, open questions, counts and the path of the full text (or the `inbox` row that holds it).
  `lean_thread inbox [tN] [n | unread | #N | notes]` is the desk's own look at its inbox rows (newest first, `*` = unread) and handoff notes
  without a shell command, which would ask the user (see [threads.md](threads.md), "The desk looks at its own state without a prompt").
- **Plan window.** Each session's mod snapshots the 5 hour and 7 day rate-limit windows to `desk/windows.json`. `lean_doctor stats` leads with
  `5h window: 78% used, resets 14:20 (in 1h 13m) | 7d: 41%` and the snapshot age. The desk notices at 80 % and 90 % (once per window) and
  names the working threads. Above `window.holdAbove` (config, default 85) the replies of `new` and `start` carry a warning; nothing is refused.
