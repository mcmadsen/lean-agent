# What a thread's first request is made of

A thread starts at about 53k tokens before it has done anything: a fixed base of about 24k plus a "first prompt" of about 29k, even with a short brief (field figures from two threads started the normal way). This page is the table of the parts, what lean-agent controls of it, the three trims of 1.0.44 with before / after, and the ceiling that keeps lean-agent's part from growing unnoticed. Every figure is an **estimate: characters / 4**, the estimator of `lean_doctor overhead`; the engine's own count is the one in `lean_doctor overhead tN` ("fixed base F + first prompt P = first request N").

**The short answer.** The files lean-agent ships put about **8.8k tokens** into a normal thread's first request (tool schemas 3.1k, guide 3.4k, skills listing 1.0k, agent listing 0.8k, memory index up to 0.4k). That is one sixth of 53k. The rest is the engine's system prompt and built-in tools and, in the first prompt, what the engine adds to the first message from the user's own setup: the skills inventory, the list of every agent, the CLAUDE.md files, other MCP servers. lean-agent trims some of that (below); most of it is yours.

## 1. The parts, with the scripts that print them

| Part | Tokens (est.) | Who controls it | Printed by |
|---|---:|---|---|
| a. engine system prompt + built-in tool schemas | 2.9k (recorded demo thread) | the engine | `lean_doctor overhead tN` |
| b. lean-agent tool schemas, by tool | 3120: `lean_review` 996, `lean_run` 721, `lean_script` 693, `lean_report` 482, `lean_remember` 118, `lean_ask` 65, `lean_goal` 45 | lean-agent | `node scripts/first-request.mjs --items --tools-from <toolbudget output>` |
| c. thread guide (`templates/thread.md`, in CLAUDE.md), by line: forge writes 588, tests / MCP / worker rules 394, orchestration 279, the store / restart 205, permission denial 145 | 3380 | lean-agent | `--items` |
| d1. skills listing a thread gets (19 lean-agent skills, 39 to 71 each) | 1086 | lean-agent (`threads.skills`) | `--items` |
| d2. agent listing, the 9 plugin agents (66 to 103 each) | 752 | lean-agent | `--items` |
| e1. memory index | at most 400 | `memory.indexTokens` | |
| e2. the project's own rules and CLAUDE.md files | the project's | the user | `lean_doctor overhead tN` |
| f. the brief | 25 to 90 for a short one | the desk | |
| g. other MCP servers and their instructions | the user's | the user | `lean_doctor mcp` |
| **ours (b to f, normal thread)** | **8826** (before the trims 9040) | | `node scripts/first-request.mjs --tools-from <file>` |

(`node scripts/first-request.mjs` prints parts a to g for three profiles: a small haiku / low thread with the lite setup, the same with it off, and a sonnet / high thread. The e2 row is the engine's memory row minus the guide, so it moves the other way when the guide shrinks; compare the "ours" row.)

### The first prompt, as the engine recorded it

The first request carries, besides the fixed parts, **attachments the engine adds to the first message**. `node scripts/first-request.mjs --attachments tN` (or `--transcript <session.jsonl>`) reads them from a thread's transcript, largest first. One recorded demo thread, before the first assistant turn:

| Attachment | Tokens (est.) | Share |
|---|---:|---:|
| skill listing (the engine's whole inventory: 54 skills) | 5825 | 52% |
| CLAUDE.md files: the thread guide | 2563 | 23% |
| agent listing (the engine's agents and the 9 plugin agents) | 2214 | 20% |
| deferred tool names, session context, model, environment, MCP instructions, brief, date, org | 600 | 5% |
| **messages part** | **11119** | |
| the engine's count of the whole first request | 23579 | |

On a machine with many synced or personal skills, many agents or connectors this is where 29k comes from, not from lean-agent's files. Two things to know when you read your own thread:

- The transcript holds the attachments **before** the mod's hooks run. The mod trims the skills listing of a thread to lean-agent's own thread skills (`prompt.attachment`, `skilltrim.ts`); the figure the model really reads is the `skills` row of `lean_doctor overhead tN` (about 1.0k when the trim applied). A skill listing of thousands of tokens in `--attachments` next to a `skills` row of about 1.0k is the trim working; a `skills` row of thousands means it did not apply (`threads.skills` set to `all`, or an attachment type the mod does not recognise).
- The agent listing is the engine's list of every agent type. lean-agent adds nine; a thread may legitimately call the others (`Explore`, `Plan` and the user's own), so the mod does not remove them.

## 2. Three safe trims (1.0.44)

No feature was removed: every text kept its meaning, the duplicate was cut.

| # | Trim | Before | After | Saved |
|---|---|---:|---:|---:|
| 1 | The nine agent descriptions each repeated the sentence "Set the Agent parameter run_in_background to the boolean false; if it still starts in the background, wait for its result notification (no polling, no duplicate job)", which the thread guide and the worker brief rule already carry. Each now says "Set run_in_background to the boolean false (if it starts in the background anyway, wait for its notification)." | 878 | 752 | **126** (every session: the desk too) |
| 2 | The thread guide said again what the tool schemas already say: the list of the eleven action kinds (the guide lists them a screen above and `lean_report`'s `action.kind` enumerates them), "Never report a checkpoint or your context size: the mod does it" (word for word in `lean_report`'s description) and what a `done` handover holds (also in that description) | 3441 | 3380 | **61** |
| 3 | The descriptions of the `stats` and `compare` skills, which a thread's skills listing carries, said the same in fewer words (the trigger phrases stay) | 1113 | 1086 | **27** |
| | **ours, normal thread** | 9040 | 8826 | **214** (2.4%) |

What was looked at and **not** cut, with the reason: the report rule appears in the first section of the system prompt and at the top of the guide on purpose (a thread that does not report is the costliest failure); the sentence "A request that needs the user's answer or approval goes out as `lean_ask` or `lean_report` with `action`" is in the tool description too, but `skills-contract.test.sh` pins it in the guide word for word; the `stats` skill looked desk-only, but it carries the thread's own rules statistics (`lean_rules stats`) and its usage question to the desk, so a thread keeps it; the forge-write catalogue in the guide (588 tokens) is the only place the action parameters are written; `lean_review` (996) carries every review and learn action, and deferring it behind ToolSearch would add a round trip to every review (lite threads already defer it); the engine's agents and skills are not lean-agent's to remove. The honest size of the lever: about 210 tokens of 53k. The big parts are the user's inventory (section 1), and the connectors cost was removed by a separate fix.

## 3. The ceiling

Measured at 1.0.44 with a margin of 2 to 6%; a change that grows a part fails a spec and must raise the ceiling on purpose, in the same commit, saying why in the CHANGELOG.

| Part | Measured | Ceiling | Pinned by |
|---|---:|---:|---|
| lean-agent tool schemas, thread | 3120 | 3250 | `hooks/firstprompt.test.ts` (registers a thread session through the engine) |
| thread guide, sonnet / high | 3380 | 3450 | `node scripts/first-request.mjs --check` (run by `hooks/skills-contract.test.sh`, so by CI) |
| skills listing, thread | 1086 | 1130 | the same |
| agent listing | 752 | 800 | the same |

The wider caps of `hooks/toolbudget.test.ts` (thread 4.5k, desk 6k) stay as the outer limit.

## 4. Reading your own thread

```
node scripts/first-request.mjs --attachments tN      the attachments of the first request, largest first
lean_doctor overhead tN                              fixed base by part, first prompt, what shrinks each
node scripts/first-request.mjs --items --tools-from <claude plugin test output>   our parts one by one
node scripts/first-request.mjs --check               the ceilings
```

See also [Context size](context.md#where-a-threads-context-goes-and-keeping-it-small).
