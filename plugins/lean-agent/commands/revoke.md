---
description: Take back the written approval for a thread's remote writes (a tN), or with "all" every approval that lets something happen without a question
argument-hint: <tN | all>
---

With the argument `all`: call `lean_thread` (`mcp__lean-agent__lean_thread`) action `revoke-all` (it revokes written approvals, standing 24 h approvals, own-PR defaults, self-edit grants, workers' allow-* grants and the user's standing delivery rules; it works because the user just typed `/lean-agent:revoke all`). Say its counts and what was left, in a few lines.
Otherwise (the default, unchanged): call `lean_thread` action `revoke-writes` with `tN` = the first word of `$ARGUMENTS` (without it: every written approval).
Say in one line what was revoked: from now on that thread's writes are asked with AskUserQuestion again.

Arguments: $ARGUMENTS
