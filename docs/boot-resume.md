# Auto-resume after a machine restart

In cloud / VM sessions the whole machine restarts now and then. Every background thread's process dies: `claude agents` lists it
`failed` with no pid, while its worktree edits and session survive. The desk resumes such threads by script (no model).

## What counts as "a restart did this" (`scripts/bootresume-core.mjs`, one decision for the desk and the script)
All must hold: the thread is open, not finished, has a session; `claude agents` lists it `failed` (never `working`), nothing it waits
for; the machine booted (now - `/proc/uptime`) within the last 12 h and AFTER the thread's last sign of life (activity record or last
wake, 5 s skew); its last desk record since the last wake is not a `done` / `blocked` / `failed` / `waiting` report or a question;
the user did not stop it; it was resumed fewer than `bootResumePerHour` / `bootResumePerDay` times; and fewer than `bootResumeMax`
threads run (a resume counts as running; the rest is queued, said once, and tried at the next check).

## The resume
`lean_thread` action `boot-resume tN` (not in the tool's schema: only the tick calls it; it refuses without the tick's mark): inside the
thread's lock, a fresh listing must still say `failed`; a lingering process is stopped first (never a working one); then
`claude --bg --resume <full sessionId> -- "<message>"` from the thread's folder, no other flag (a flag starts a copy). The CLI's
"backgrounded" line confirms it. Message: "The machine restarted and stopped you. Check your worktree with git status/log, then
continue where you left off and finish per your brief." Queued desk messages stay queued; the thread reads them at its next tool call.

## Marks
Tries, "the user stopped it" (the tick saw the session `stopped`; any later sign of life lifts it) and the pending call are kept in the mod's
key-value store, not in a file a session can edit. The try is counted BEFORE the resume, so a crash loop cannot spin. A copy goes to
`threads/tN/bootresume.json` for the script (information only). Parked and closed threads are never resumed.

## Reporting
One desk line per tick ("resumed t3 (fix-x), t5 (feat-y) after a machine restart"), a line when a thread is queued or a resume did not
start, and the thread's `lean_thread list` line says "resumed after a machine restart 12:03Z" for a day (or "auto-resume queued").

## Config (`threads.*`)
`bootResume` (true), `bootResumePerHour` (6), `bootResumePerDay` (24), `bootResumeMax` (6, the running-thread cap).

## Standalone
`node <plugin root>/scripts/resume-failed.mjs [--dry-run]`: prints per thread WOULD RESUME / QUEUED / SKIP with the reason. Without
`--dry-run` it does the same resume and appends a line to `~/.lean-agent/bootresume-manual.jsonl` (the desk counts it as a try).

## Not verified live
The tick runs inside the existing 60 s usage-limit timer (no new timer); a notification arriving does not trigger it separately. The exact
`failed` row after a real reboot, the "backgrounded" wording and the `stopped` state of a user stop come from the brief, not a live reboot.
