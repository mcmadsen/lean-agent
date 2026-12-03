---
description: List lean-agent threads with state, running flag and queued messages
---

Call the `lean_thread` tool (`mcp__lean-agent__lean_thread`) with action `list` and show its answer as a short table:
id, title, state, running, queued. Do not start or wake anything. For everything the pane shows (usage, health, standing approvals,
sessions, closed, recent deliveries) as tables, use `/lean-agent:overview`.
