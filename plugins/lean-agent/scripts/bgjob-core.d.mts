// Types of bgjob-core.mjs (the background-job files and the job runner, plain functions over a host).
export type JobState = 'starting' | 'running' | 'done' | 'error' | 'interrupted'
export type JobProgress = { done: number; total: number; label?: string }
export type JobResult = { headline?: string; text?: string; notices?: string[]; checkRows?: string[]; ok?: boolean; [k: string]: unknown }
export type Job = {
  id: string
  kind: string
  key?: string
  args?: Record<string, unknown>
  started: number
  state: JobState | string
  pid?: number
  updated?: number
  beat?: number
  maxMinutes?: number
  progress?: JobProgress
  partial?: string[]
  result?: JobResult
  finished?: number
  error?: string
  version?: string
}
export type Pointer = { id: string; kind: string; state: string; started: number; pid: number; maxMinutes?: number; progress: JobProgress; updated: number; finished?: number; error?: string; headline?: string }
export type JobHost = {
  fs: {
    read(p: string): Promise<any>
    write(p: string, t: string): Promise<void>
    exists(p: string): Promise<boolean>
    list(p?: string): Promise<{ name: string; kind: string }[]>
    stat(p: string, o?: { resolve?: boolean }): Promise<{ kind: string; size?: number; mtimeMs?: number; realPath?: string }>
  }
  process: { run(argv: readonly string[], init?: any): Promise<{ exitCode: number; stdout: string; stderr: string }> }
  clock: { now(): Promise<number>; sleep?(ms: number): Promise<void> }
  alive?: (pid: number) => boolean
}
export const MAX_MINUTES: number
export const FRESH_MS: number
export const POINTER_MAX: number
export const START_GRACE_MS: number
export const PROGRESS_MS: number
export const KINDS: string[]
export const SILENT: string[]
export const ID_RE: RegExp
export const jobsDir: (home: string) => string
export const jobFile: (home: string, id: string) => string
export const jobLog: (home: string, id: string) => string
export const pointerFile: (home: string) => string
export const lockFile: (home: string, g?: string) => string
export const BEAT_MS: number
export const STALE_MS: number
export const cancelFile: (home: string, id: string) => string
export const endedFile: (home: string) => string
export function noteEnded(h: JobHost, home: string, job: Partial<Job>): Promise<void>
export const GROUPS: Record<string, string[]>
export const groupsOf: (kind: string) => string[]
export const conflicts: (a: string, b: string) => boolean
export const stepText: (j?: Partial<Job> | null) => string
export const cancelHint: (id: string) => string
export function cancelJob(h: JobHost, home: string, id: string, now: number): Promise<string>
export function isAlive(pid: number, h?: { alive?: (pid: number) => boolean }): boolean | null
export function readJob(h: JobHost, home: string, id: string): Promise<Job | null>
export function readPointer(h: JobHost, home: string): Promise<Pointer | null>
export function jobIds(h: JobHost, home: string): Promise<string[]>
export function effective<T extends { id?: string; state?: string; pid?: number; started?: number; error?: string; finished?: number; maxMinutes?: number }>(job: T | null, now: number, h?: { alive?: (pid: number) => boolean }): (T & { state: string }) | null
export const ageText: (ms: number) => string
export const progressText: (p?: Partial<JobProgress> | null) => string
export function jobLine(job: (Partial<Job> & { headline?: string }) | null, now: number): string
export function jobText(job: Job | null, now: number): string
export function jobListText(h: JobHost, home: string, now: number, n?: number): Promise<string>
export function freshJob(h: JobHost, home: string, kind: string, now: number, key?: string): Promise<Job | undefined>
export function lastDone(h: JobHost, home: string, kind: string): Promise<Job | undefined>
export function running(h: JobHost, home: string, now: number, kind: string): Promise<Job | null>
export const startArgv: (o: { log: string; node?: string; script: string; args: string[] }) => string[]
export function startJob(h: JobHost, o: { home: string; root: string; kind: string; key?: string; args?: Record<string, unknown>; version?: string; node?: string; refuse?: string; maxMinutes?: number }): Promise<{ id: string; started: boolean; same?: boolean; why?: string; job: Job }>
export function pointerOf(job: Partial<Job> & { result?: JobResult }): Pointer
export function runJob(
  h: JobHost,
  o: { home: string; id: string; kind: string; pid: number; key?: string; maxMinutes?: number; limitMs?: number; args?: Record<string, unknown>; work: (ctx: { home: string; args: Record<string, unknown>; now(): Promise<number>; progress(done: number, total: number, label?: string): Promise<void>; partial(line: string): Promise<void> }) => Promise<JobResult | void> },
): Promise<Job>
export function pruneJobs(h: JobHost, home: string, keep?: number): Promise<number>
export function recentFailure(h: JobHost, home: string, kind: string, now: number, withinMs: number): Promise<Job | undefined>
