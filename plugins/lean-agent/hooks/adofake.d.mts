// Types of adofake.mjs (spec fixtures of the Azure DevOps helpers).
import type { Out, Target } from '../scripts/ado-core.mjs'
export const T: Target
export const THREADS: { value: any[] }
export function B(id: number, status: string, result?: string, o?: { def?: number; name?: string; sha?: string }): any
export function PR(o: any): any
export function BUILDS(u: string, now: number): any
export function MERGE(u: string, now: number): any
export function fake(answer: (url: string, now: number) => unknown): { io: any; clock: { t: number; urls: string[] }; go: (argv: string[], allowed?: Target | null, cfg?: any) => Promise<Out> }
