// The argv of the two ways lean-agent spawns a background session. The ONE place either is built (threads.ts calls these; threadargv.test.ts greps the
// hooks source and fails when any other file spells `--resume` into an argv).
//
// RESUME carries NO flag: `claude --bg --resume <full session id> -- <message>`. Checked live on Claude Code 2.1.332: a background session keeps the
// options it started with ("the flags you passed started a copy"), and ANY other flag on a resume (--tools, --settings, --mcp-config, --permission-mode,
// --plugin-dir, --model, --effort, -n ...) starts a COPY of the thread instead of continuing it. A thread started before a version that added a flag
// (the connectors setting, the project-local MCP mirror) keeps its old flags until it is restarted.
//
// START (a new session) and RESTART (a new session from the handover) carry the full set: name, model, effort, remote control, the tool list, the
// connectors setting (`--settings`, leantools.ts threadSpawn; since 1.0.43 its value is PER THREAD: true only when the thread asks for a claude.ai connector, connectors.ts, and a
// restart asks again with the thread's current needs) and the project-local MCP mirror (`--mcp-config`, mcpmirror.ts). A resume still carries none of them.

/** the argv of a resume: exactly `claude --bg --resume <id> -- <message>` */
export const resumeArgv = (sid: string, prompt: string): string[] => ['claude', '--bg', '--resume', sid, '--', prompt]

export type StartParts = {
  name: string
  model: string
  effort: string
  remote: string[] // threads.remoteControl: [] or ['--remote-control', name]
  tools: string[] // threadToolsArgv (orchestrate.ts): [] or ['--tools', list]
  spawn: string[] // threadSpawn (leantools.ts): the merged --settings (connectors env, remoteControlAtStartup false)
  mirror: string[] // mirrorArgv (mcpmirror.ts): [] or ['--mcp-config', file]
  prompt: string
  // 1.0.50 threads.cwd worktree (threadwt.ts): the session's cwd is its worktree, so only user-level settings load (`--setting-sources user`: no project
  // CLAUDE.md, skills, hooks, MCP or settings), the thread's settings file comes with `--settings` (its env carries the connectors switch, so the
  // spawn `--settings` is left out; remoteControlAtStartup is in the file too) and its guide, which no folder CLAUDE.md delivers any more, goes in as `--append-system-prompt`
  wt?: { settings: string; guide: string }
}

/** the argv of a start or restart: a NEW session with the whole set of flags */
export const startArgv = (p: StartParts): string[] => [
  'claude', '--bg', '-n', p.name, '--model', p.model, '--effort', p.effort, ...p.remote, ...p.tools, ...(p.wt ? [] : p.spawn), ...p.mirror,
  ...(p.wt ? ['--setting-sources', 'user', '--settings', p.wt.settings, ...(p.wt.guide ? ['--append-system-prompt', p.wt.guide] : [])] : []),
  '--', p.prompt,
]
