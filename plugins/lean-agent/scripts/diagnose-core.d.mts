// Types of diagnose-core.mjs (the logic of scripts/diagnose.mjs, plain functions): the facts and the verdict the doctor skill reports when the desk tools are missing.
export type Verdict = 'OLD-DESK' | 'NOT-DESK-FOLDER' | 'LOGIN' | 'PLUGIN-DISABLED' | 'PLUGIN-OLD' | 'SETUP-MISSING' | 'NO-CAUSE-FOUND'
export const VERDICTS: Verdict[]
export const NOT_LOADED_LINE: string
export type RunResult = { code: number; stdout: string; stderr: string } | null
export type Io = {
  read(path: string): string | null
  exists(path: string): boolean
  real(path: string): string
  newestSession(dir: string): string | null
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
  now: number
}
export type Decision = { verdict: Verdict; text: string }
export function hhmm(ms: number): string
export function compareVersions(a: string, b: string): number
export function collect(ctx: Ctx): Facts
export function decide(f: Facts): Decision
export function render(f: Facts, d: Decision): string[]
export function diagnose(ctx: Ctx): { facts: Facts; decision: Decision; lines: string[] }
