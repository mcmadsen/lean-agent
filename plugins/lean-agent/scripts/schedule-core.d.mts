// Types of schedule-core.mjs (the scheduler's pure core; used by hooks/schedule.ts, scripts/schedule-run.mjs and the specs).
export type When = { kind: 'daily'; h: number; m: number } | { kind: 'every'; minutes: number }
export type Parsed = { ok: true; when: When; args: string } | { ok: false; why: string }
export const MIN_EVERY_MIN: number
export const MAX_EVERY_MIN: number
export const MAX_ARGS: number
export const TAIL_BYTES: number
export const KEEP_BYTES: number
export const DEFAULT_TIMEOUT_MIN: number
export const FAILS_TO_PAUSE: number
export function parseSpec(text: unknown, o?: { every?: boolean; args?: boolean }): Parsed
export function whenText(w: When): string
export function offsetAt(tz: string, t: number): number
export function ymdAt(tz: string, t: number): { y: number; m: number; d: number }
export function zonedTime(tz: string, y: number, mo: number, d: number, h: number, mi: number): number
export function latestSlot(w: When, now: number, tz?: string, since?: number): number | null
export function nextRun(w: When, now: number, tz?: string, since?: number): number
export function dueSlot(w: When, now: number, last: number, since: number, tz?: string): number | null
export const DEFAULT_PATH: string
export function cleanPath(s: unknown): string
export function basePath(inherited: string | undefined): string
export function pathFrom(configured: unknown, base: string): string
export function missingCommand(o: { error?: string; stderr?: string; exit?: number | null; timedOut?: boolean; cmd?: string }): string | null
export function notFoundText(o: { error?: string; stderr?: string; exit?: number | null; timedOut?: boolean; cmd?: string; cwd?: string }, path: string | undefined, name?: string): string | null
export function minimalEnv(parent: Record<string, string | undefined> | undefined, extra?: Record<string, unknown>, tz?: string): Record<string, string>
export function tail(s: string, n?: number): string
export function reportPath(out: string): string | null
export type Child = { pid?: number; stdout?: { on: (e: string, f: (d: unknown) => void) => void; destroy?: () => void }; stderr?: { on: (e: string, f: (d: unknown) => void) => void; destroy?: () => void }; on: (e: string, f: (...a: any[]) => void) => void; kill: (sig: string) => void }
export type RunIo = { spawn: (cmd: string, o: { env: Record<string, string>; cwd?: string }) => Child; setTimer: (f: () => void, ms: number) => unknown; clearTimer: (t: unknown) => void; now: () => number }
export type RunSpec = { cmd: string; cwd?: string; env: Record<string, string>; timeoutMs: number; args?: string }
export type RunRecord = { started: number; ended: number; durationMs: number; exit: number | null; signal: string | null; timedOut: boolean; ok: boolean; error?: string; args: string; report: string | null; stdout: string; stderr: string }
export function runCommand(io: RunIo, spec: RunSpec): Promise<RunRecord>
