// Types of diagnose-core.mjs (the logic of scripts/diagnose.mjs, plain functions): the facts and the verdict the doctor skill reports when the desk tools are missing.
export type Verdict = 'OLD-DESK' | 'PLUGIN-DISABLED' | 'LOGIN' | 'PLUGIN-OLD' | 'MOD-CRASHED' | 'MOD-SLOW' | 'MOD-BUSY' | 'MOD-UNLOADED' | 'MOD-NEVER-LOADED' | 'NOT-DESK-FOLDER' | 'SETUP-MISSING' | 'NO-CAUSE-FOUND'
export const VERDICTS: Verdict[]
export const NOT_LOADED_LINE: string
export const RELOAD: string
export const STALE_MS: number
export const SLOW_VERDICT_MS: number
export const BUSY_MS: number
export const WINDOW_MS: number
export type RunResult = { code: number; stdout: string; stderr: string } | null
export type Io = {
  read(path: string): string | null
  exists(path: string): boolean
  real(path: string): string
  newestSession(dir: string): string | null
  mtime?(path: string): number
  run(argv: string[], ms?: number): RunResult
}
export type Ctx = { io: Io; home: string; cwd: string; env: Record<string, string | undefined>; root: string; sid?: string; platform?: string; now?: number }
export type Facts = {
  cwd: string
  cwdReal: string
  desk: string
  deskReal: string
  deskExists: boolean
  inDesk: boolean
  sid: { id: string; source: string; guess?: boolean }
  oldDesk: { sid: string; title?: string; restartedAt?: number; closedAt?: number; how?: string } | null
  currentDesk: { sid: string; startedAt?: number } | null
  isOldDesk: boolean
  deskJsonOther: boolean
  rootInCache: boolean
  replacedAtMs: number
  login: { state: 'logged-in' | 'expired' | 'not-logged-in' | 'unknown'; text: string; expiredAt?: number }
  plugin: { source: string; installed: boolean | null; version: string; enabled: boolean | null; expected: string; disabledBy: string[] }
  setup: { trusted: boolean | null; opener: 'current' | 'missing' | 'differs'; mac: boolean; launchAgent: boolean | null }
  heartbeat: { ts: number; role: string; version: string; lastEvent: string; errors: number; lastError: string; slow: { n: number; maxMs: number; last: string } } | null
  // errors / slow / slowestMs / culprits: this session's records of the last WINDOW_MS only; history: this session's older records (never a verdict, 1.0.43)
  modLog: {
    errors: number
    last: { ts: number; event: string; message: string } | null
    slow: number
    slowestMs: number
    slowLast: string
    culprits: { what: string; n: number; totalMs: number; maxMs: number; maxAt: number }[]
    window: { ms: number; since: number }
    history: { slow: number; errors: number; lastSlow: string; lastError: string; culprits: { what: string; n: number; totalMs: number; maxMs: number; maxAt: number }[]; undated: number }
  }
  startup: { at: number; phase: { name: string; ms: number } | null; loopGapMs: number; loopGapAt: number; worktrees: number; phaseRecent?: boolean; gapRecent?: boolean } | null
  inUse: boolean
  inThreadFolder: boolean
  handover: boolean
  now: number
}
export type Decision = { verdict: Verdict; text: string }
export function hhmm(ms: number): string
export function stamp(ms: number): string
export function historyText(m: Facts['modLog']): string
export function compareVersions(a: string, b: string): number
export function collect(ctx: Ctx): Facts
export function decide(f: Facts): Decision
export function render(f: Facts, d: Decision): string[]
export function diagnose(ctx: Ctx): { facts: Facts; decision: Decision; lines: string[] }
