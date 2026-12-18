// Types of ado-core.mjs (the built-in Azure DevOps helpers' pure core; used by scripts/ado.mjs, hooks/forgeget.ts and the specs).
export type Target = { org: string; project: string; repo: string }
export type Io = { get: (url: string) => Promise<unknown>; now: () => number | Promise<number>; sleep: (ms: number) => Promise<unknown> }
export type Out = { code: number; text: string }
export const WAIT_DEFAULT_MIN: number
export const WAIT_HARD_MAX_MIN: number
export const POLL_FIRST_MS: number
export const POLL_MAX_MS: number
export const AFTER_MERGE_MS: number
export const OUT_MAX: number
export const ADO_RESOURCE: string
export const USAGE: string
export function oneLine(s: unknown, n?: number): string
export function scrub(s: unknown): string
export function parseOrigin(url: string): Target | null
export function parsePrUrl(s: unknown): (Target & { pr: number }) | null
export function checkTarget(allowed: Target | null, want?: Partial<Record<keyof Target, unknown>>, needRepo?: boolean): { ok: true; target: Target } | { ok: false; why: string }
export function parseThreads(json: unknown): { id: unknown; status: string; file: string; line: number | null; side: string; system: boolean; deleted: boolean; comments: { id: unknown; parent: number; author: string; date: string; text: string; system: boolean; deleted: boolean }[] }[]
export function threadsText(json: unknown, o?: { all?: boolean; status?: string[]; thread?: string }, label?: string): string
export function threadLines(json: unknown): string
export function selectFields(json: unknown, paths: string[]): unknown
export function waitMs(asked: unknown, cfg?: { waitMinutes?: unknown; waitMaxMinutes?: unknown }): number
export function waitBuilds(io: Io, t: Target, ids: number[], maxMs: number): Promise<Out>
export function waitPr(io: Io, t: Target, pr: number, maxMs: number): Promise<Out>
export function run(io: Io, argv: string[], ctx: { allowed: Target | null; cfg?: { waitMinutes?: unknown; waitMaxMinutes?: unknown } }): Promise<Out>
