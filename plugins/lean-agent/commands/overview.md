---
description: Show what the lean-agent pane displays (usage, health, standing approvals, sessions, closed threads, recent deliveries) as plain tables in chat
---

Call the `lean_thread` tool (`mcp__lean-agent__lean_thread`) with action `overview` and no other field, and show its answer exactly as it is: the mod built the
text from the pane's own data, so add nothing, drop nothing, reword nothing, and do not start or wake anything. If the tool is missing, say so and point to `/lean-agent:status`.
