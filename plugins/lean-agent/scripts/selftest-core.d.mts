// Types of selftest-core.mjs (the checks that need no mod, the runner and the text of a result).
export type Status = 'PASS' | 'FAIL' | 'SKIP'
export type Out = { status: Status; reason: string; next?: string; label?: string; timedOut?: boolean }
export type Item = Out & { id: string; ms: number }
export type RunResult = { code: number; stdout: string; stderr: string } | null
export type Io = {
  read(path: string): string | null | Promise<string | null>
  exists(path: string): boolean | Promise<boolean>
  run(argv: string[], ms?: number, cwd?: string): RunResult | Promise<RunResult>
}
export type Ctx = { io: Io; home: string; root: string; version: string; sid?: string; deskDir?: string; now?: number; node?: string; nodeFail?: string }
export const CHECK_MS: number
export const TOTAL_MS: number
export const PROBE_WAIT_MS: number
export const IDS: string[]
export const MOD_ONLY: string[]
export const pass: (reason: string, extra?: Partial<Out>) => Out
export const fail: (reason: string, next?: string, extra?: Partial<Out>) => Out
export const skip: (reason: string, next?: string, extra?: Partial<Out>) => Out
export function bounded(fn: () => Out | Promise<Out>, ms?: number): Promise<Out & { ms: number }>
export function runChecks(checks: { id: string; fn: () => Out | Promise<Out>; ms?: number }[], o?: { perMs?: number; totalMs?: number }): Promise<Item[]>
export const counts: (items: Item[]) => { ok: number; fail: number; skip: number }
export const summaryLine: (items: Item[]) => string
export const renderItems: (items: Item[], all?: boolean) => string[]
export function parseProbeReport(text: unknown): { env: string; servers: Record<string, string[]>; detail: Record<string, { n: number; first: string; q: 1 | 2 }>; refused: string; bash: string } | null
export function loginCheck(ctx: Ctx): Promise<Out>
export function pluginCheck(ctx: Ctx): Promise<Out>
export function forgeCheck(ctx: Ctx): Promise<Out>
export function diskCheck(ctx: Ctx): Promise<Out>
export function diagnoseCheck(ctx: Ctx): Promise<Out>
export const NODE_NEXT: string
export function nodeVersionOf(text: unknown): { major: number; minor: number; patch: number; text: string } | null
export function nodeVersionCheck(ctx: Ctx): Promise<Out>
export const plainChecks: (ctx: Ctx) => { id: string; fn: () => Promise<Out> }[]
