// Types of resume-failed-core.mjs (the logic of scripts/resume-failed.mjs).
import type { PlanRow } from './bootresume-core.mjs'
export type Io = {
  home: string
  now: number
  uptime(): string
  agents(): { sid: string; id: string; state: string; pid: number; waitingFor: string }[] | null
  json(path: string, fallback: unknown): any
  jsonl(path: string): any[]
  list(path: string): string[]
  exec(args: string[], cwd?: string): string
  write(path: string, text: string): void
  append(path: string, text: string): void
}
export function run(io: Io, dry: boolean): { text: string; code: number; plan?: PlanRow[] }
