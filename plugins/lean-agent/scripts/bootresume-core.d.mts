// Types of bootresume-core.mjs (the decision of the auto-resume after a machine restart; used by hooks/bootresume.ts and scripts/resume-failed.mjs).
export const BOOT_PROMPT: string
export const DEFAULTS: { perHour: number; perDay: number; cap: number }
export const HOUR_MS: number
export const DAY_MS: number
export const MAX_BOOT_AGE_MS: number
export const SKEW_MS: number
export function bootAtFromUptime(uptimeSec: unknown, now: number): number | null
export function parseUptime(text: unknown): number | null
export function triesIn(tries: unknown, now: number, windowMs: number): number
export function lastEventOf(activityAt: unknown, lastWake: unknown): number | null
export function endedOnItsOwn(rec: { kind?: string; state?: string; ts?: number } | null | undefined, lastWake: unknown): string | null
export type Facts = {
  enabled?: boolean
  state: string
  finished?: boolean
  sid: string
  row?: { state: string; pid: number; waitingFor: string }
  bootAt: number | null
  lastEventAt: number | null
  now: number
  own?: string | null
  waiting?: boolean
  stopped?: boolean
  noStop?: boolean
  tries: number[]
  perHour: number
  perDay: number
}
export type Decision = { act: 'resume' | 'skip'; why: string }
export function decideThread(f: Facts): Decision
export type PlanRow = { id: string; act: 'resume' | 'skip' | 'queue'; why: string }
export function planAll(threads: { id: string; facts: Facts }[], running: number, cap: number): PlanRow[]
export function resumedLine(items: { id: string; title?: string }[]): string
export function renderPlan(rows: PlanRow[], dry: boolean): string
export function backgrounded(out: unknown): boolean
export function stoppedByRestart(f: { rowState?: string; markedStopped?: boolean; bootAt: number | null | undefined; lastEventAt: number | null | undefined; now: number }): boolean
