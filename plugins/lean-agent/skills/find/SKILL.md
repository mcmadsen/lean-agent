---
name: find
description: Search lean-agent's own state (threads, notes, memory, handovers, saved command output, reviews) for a word or topic. Use for "where did we...", "find the thread about...", or to read a squeezed command output.
argument-hint: <text>
roles: desk, thread
---

# Find

Search under `~/.lean-agent`, most useful first. The desk: `lean_thread find <words>` (titles, goals, branches, reports, notes, remembered items), `lean_thread inbox` (the newest report rows) and the Read tool; never a shell search (the desk's shell asks the user for every command). A thread: Grep, or a read-only search through its shell.

1. `threads/*/thread.json` and `brief.md` (titles, briefs) to name the thread, then its `notes.md`.
2. `memory/`, `handovers/`, `<project>/gaps.jsonl`, `todo.json`.
3. `output/`: full text of squeezed Bash results. The squeezed result names its file; Read it with an offset/limit or Grep
   it for the error instead of rerunning the command.

Show at most 10 hits as `path:line  text`; then offer to open the best one. Ledger and feedback files are for the
`stats` skill, not for this one.
