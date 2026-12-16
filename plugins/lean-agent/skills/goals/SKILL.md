---
name: goals
description: Show and manage thread goals (one line each) that the desk's chaser watches, and whether each was reached. Use for "what is everyone working on", "set goal for tN", "was the goal reached" or when a goal shows red in the pane.
argument-hint: list | set <tN> <text> | clear <tN>
roles: desk, thread
---

# Goals

`~/.lean-agent/goals.json` is an object `{ "tN": {text, ts, chased?, derived?, doneWhen?, verdict?, evidence?, reminded?} }`. The mod writes it; nobody
edits it by hand (the desk has no Write/Edit). Older entries (`text`, `ts`, `chased`) stay valid.

Every thread has a goal, by script:
- **at creation** (desk: `lean_thread new`): no goal set -> derived from the brief: a `goal: ...` line, else the title, else the first sentence, cut to one line, marked `derived`. A `done when: ...` line or a `## Done when` section is kept as `doneWhen`.
- **own goal**: thread: `lean_goal`, desk: `goal-set`; either replaces the derived one (the `doneWhen` stays).
- **at the end**: a done report carries a last line `goal: reached|partly|not reached - one line of evidence`. Without it the reply to the thread reminds it once; a second done report without it, or the end of the session, records `unverified`. A working report after a done one is new work and clears the verdict. An orchestrating thread owns the verdict for its workers: it checks goal and `done when` against what they delivered, and says partly or not reached plainly.
- **state** per thread: open, reached, partly, not reached, unverified (`list` row, pane chip, handover). A done thread with partly / not reached / unverified stays open and is listed as waiting for you with its goal text; closing it names the goal state. A reached goal is not chased.

- **list** (desk or thread): Read the file; one row per goal: thread, text, state, age, and tone: working (thread running), waiting
  (unread question), stuck (no update for an hour and idle), quiet.
- **set** (desk): `lean_thread` action `goal-set` with `tN` and `text`; it writes the entry with `ts` now. thread: `lean_goal` for its own goal.
- **clear** (desk): `lean_thread` action `goal-clear` with `tN`, when the thread is closed or its goal is done. A thread does not clear its own goal.

desk: set and clear go through `lean_thread` rather than asking the thread with `send`: it is two words in a tool the desk already
has (no new tool, no Write), the mod writes the file in one step, and it works for a parked or closed thread that no `send` would wake.

The chaser runs in the desk mod: every minute, a goal untouched for an hour whose thread is open and has no unread
question gets one "status?" message (the thread is woken if idle), then it is left alone for another hour. If a
thread stays red after the chase, Read `threads/tN/notes.md` (the Read tool) or ask `report tN`, and decide: send guidance, park or close.
