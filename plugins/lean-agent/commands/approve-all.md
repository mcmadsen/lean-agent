---
description: Approve the threads' routine remote writes for N minutes (at most 480), or off; without an argument the status
argument-hint: <minutes | off>
disable-model-invocation: true
---

The mod has already read the text the user typed; you turn nothing on, off or longer. The context of this turn holds its line, starting with `[lean-agent] approve-all:`.
- The line carries a question: ask it now with ONE AskUserQuestion call, its text, header and options pasted exactly as they are. The user's Approve in that dialog turns approve-all on; never answer for them. Then tell the user in a few words what the mod says about their answer.
- Else tell the user that line in a few words: off with the list of what was sent, the status, or why nothing was changed.
No such line: say that approve-all is NOT on (the mod did not answer: /lean-agent:status), and that every write is asked as always.

Arguments: $ARGUMENTS
