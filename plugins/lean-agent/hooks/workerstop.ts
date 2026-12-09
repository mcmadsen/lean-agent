// A worker that ends on its turn limit (1.0.50). Field (1.0.49): "worker ran out of steps with partial uncommitted edits and a broken build"; threads
// re-briefed it 2-3 times for one commit, blind to what was already edited. At the subagent's end the MOD (a script, no model turn) reads the worker's tree
// (`git status --short`) and the thread's Agent result gets one note: the changed files, that build / test state is unknown, the worker's last command,
// and one line of advice. Display only: nothing is reset, checked out or committed; a failing git status degrades to a plain note.
// Also here: the oversize-brief warning for an edit worker (a warning line, never a refusal).
import type { Host } from './state'

export type Trail = { cmd?: string; dir?: string }
const MAX_FILES = 12
const notes = new Map<string, string>() // agent id -> the note, until the thread's Agent result takes it
const MAX = 50

// a limit stop: the guard refused a call past the step budget, or the stop event / the worker's last words name the engine's turn limit
const LIMIT = /max[_ -]?turns|turn limit|maximum (?:number of )?turns|reached (?:its|the) (?:max|maximum)/i
export function limitStop(e: any, budgetHit: boolean): boolean {
  if (budgetHit) return true
  const why = [e?.stop_reason, e?.stopReason, e?.reason, e?.subtype].filter(x => typeof x === 'string').join(' ')
  if (LIMIT.test(why)) return true
  if (why) return false // the event says why it stopped: the words of the last message do not count
  const last = String(e?.last_assistant_message ?? e?.result ?? '')
  return last.length < 600 && LIMIT.test(last)
}

// the paths of `git status --short` lines ("XY path", "R  old -> new")
export function changedFiles(out: string): string[] {
  const files: string[] = []
  for (const l of out.split('\n')) {
    const m = /^[ MADRCU?!]{2}\s+(.+)$/.exec(l)
    if (m) files.push(m[1]!.replace(/^.* -> /, '').replace(/^"(.*)"$/, '$1'))
  }
  return files
}

const ADVICE = 'continue the same worker (SendMessage its id) with a narrower brief for the rest, or revert the files yourself; the mod changes nothing'
// files: null = git status could not be read
export function limitNote(type: string, files: string[] | null, last: string | undefined): string {
  const head = `[lean-agent] worker ${type.replace(/^lean-agent:/, '')} stopped on its turn limit`
  const tree = files === null ? 'git status could not be read, so the changed files are unknown' : !files.length ? 'its tree is clean (no changed file)' : `${files.length} changed file${files.length === 1 ? '' : 's'}: ${files.slice(0, MAX_FILES).join(', ')}${files.length > MAX_FILES ? ` (+${files.length - MAX_FILES} more)` : ''}`
  const state = files?.length === 0 ? '' : '; build and test state unknown (not run by the mod)'
  return `${head}; ${tree}${state}; last command: ${last ? `\`${last}\`` : 'none seen'}; ${ADVICE}`
}

// the note of one ended worker, or null (a worker that is not an editing one, or a normal stop)
export async function limitStopNote(h: Host, e: any, a: { type: string; hit: boolean; trail: Trail }): Promise<string | null> {
  if (!/(^|:)worker-/.test(a.type) || !limitStop(e, a.hit)) return null
  const dir = a.trail.dir || (typeof e?.cwd === 'string' ? e.cwd : '')
  let files: string[] | null = null
  try {
    if (dir && (await h.fs.exists(dir))) {
      const r = await h.process.run(['git', '-C', dir, 'status', '--short'])
      if (r.exitCode === 0) files = changedFiles(r.stdout)
    }
  } catch {
    files = null
  }
  return limitNote(a.type, files, a.trail.cmd)
}

export function noteLimitStop(id: string, text: string): void {
  if (!notes.has(id) && notes.size >= MAX) notes.delete(notes.keys().next().value as string)
  notes.set(id, text)
}
export function takeLimitNote(id: string | undefined): string | null {
  const t = (id && notes.get(id)) || null
  if (id) notes.delete(id)
  return t
}
export const limitNoteReset = (): void => notes.clear()

// ---- an oversize brief for an edit worker -------------------------------------------------------------------------------------
export const BRIEF_FILES = 4
export const BRIEF_STEPS = 3
// a brief naming more than BRIEF_FILES files, or a list of BRIEF_STEPS or more steps; '' otherwise, and for a job that is not `edit` (a brief without a `job:` line is checked)
export function oversizeBrief(prompt: string, job: string | null): string {
  if (job && job !== 'edit') return ''
  const files = new Set(prompt.match(/[\w./-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|sh|py|go|rs|java|cs|css|html|ya?ml)\b/g) ?? [])
  const steps = (prompt.match(/^\s*(?:\d+[.)]|[-*]\s+\[ ?\]|step \d+)/gim) ?? []).length
  if (files.size <= BRIEF_FILES && steps < BRIEF_STEPS) return ''
  const what = files.size > BRIEF_FILES ? `names ${files.size} files` : `lists ${steps} steps`
  return `[lean-agent] brief ${what} for an edit worker (one step, a few files per worker): a worker that runs out of turns leaves partial edits; split it and have each worker commit its part`
}
