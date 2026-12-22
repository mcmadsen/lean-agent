---
description: Approve the threads' routine remote writes for N minutes (at most 480), or off; without an argument the status
argument-hint: <minutes | off>
disable-model-invocation: true
---

The mod has already decided this from the text the user typed; you turn nothing on, off or longer, and you call no tool. The context of this turn holds its line, starting with `[lean-agent] approve-all:`. Tell the user that line in a few words: on until when and the limit of writes, off with the list of what was sent, or why nothing was changed.
No such line: say that approve-all is NOT on (the mod did not answer: /lean-agent:status), and that every write is asked as always.

Arguments: $ARGUMENTS
