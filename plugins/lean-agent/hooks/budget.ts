// The ledger of usage (design 2.7). Every model request of a turn (main or subagent) is appended to ledger.jsonl with its usage (input, output, cache read and
// write tokens) and, as an ESTIMATE at public list prices, its cost in USD. Since 1.0.33 nothing is capped or shown in USD: budgets, cards and stats count usage
// tokens (usage.ts); the USD estimate stays in the ledger only for the optional `stats.showUsd` line of `lean_doctor stats`.
import { appendJsonl, homeDir, leanDir } from './state'
import { LEDGER } from './ledger'
import type { Host } from './state'

export type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
export type Price = { in: number; out: number; cacheRead: number; cacheWrite: number } // USD per million tokens
// First-party list prices (platform.claude.com pricing page, 2026-12-22; cacheWrite = 5-minute write). A family is matched by name: new ids price like it.
const pr = (i: number, out: number, cacheRead: number): Price => ({ in: i, out, cacheRead, cacheWrite: i * 1.25 })
export const PRICES: Record<string, Price> = { haiku: pr(0.1, 0.5, 0.01), sonnet: pr(2, 10, 0.1), opus: pr(4, 20, 0.2), fable: pr(8, 40, 0.2) }
// older ids with another price, matched first (`(?!-\d\b)`: not a later minor version; a date suffix still matches)
const OLDER: [RegExp, Price][] = [
  [/haiku-[34]|3-(\d-)?haiku/, pr(1, 5, 0.1)], // Claude 3 ids (either order) are not on the price page: they keep the earlier estimate
  [/sonnet-[34]|3-(\d-)?sonnet/, pr(3, 15, 0.3)],
  [/opus-3|3-(\d-)?opus/, pr(5, 25, 0.5)],
  [/sonnet-5(?!-\d\b)/, pr(2, 10, 0.2)],
  [/opus-4(-[01]\b|-\d{8}|(?![-\d]))/, pr(15, 75, 1.5)],
  [/opus-(4|5(?!-\d\b))/, pr(5, 25, 0.5)],
  [/mythos-5-2\b/, PRICES.fable as Price], // Mythos is listed at Fable's price, version for version
  [/(fable|mythos)-5-1\b/, pr(10, 50, 0.25)],
  [/(fable|mythos)-5(?!-\d\b)/, pr(10, 50, 1)],
]
export function priceOf(model: string): Price {
  const m = String(model ?? '').toLowerCase()
  return OLDER.find(([re]) => re.test(m))?.[1] ?? (PRICES[Object.keys(PRICES).find(k => m.includes(k)) ?? 'sonnet'] as Price)
}
export function costUsd(model: string, u: Usage | null | undefined): number {
  if (!u) return 0
  const p = priceOf(model)
  const i = u.input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0
  const tier = p === PRICES.haiku && i + read + write > 100_000 ? 5 : 1 // Haiku 5.5: a request with a prompt over 100K tokens pays 5x on all four
  const usd = (tier * (i * p.in + (u.output_tokens ?? 0) * p.out + read * p.cacheRead + write * p.cacheWrite)) / 1e6
  return Math.round(usd * 1e6) / 1e6
}

export type Config = { attribution?: boolean; learn?: { maxExplorers?: number }; desk?: { autoRelay?: boolean; autoResume?: boolean; reportChars?: number /* reportdigest.ts: characters of a thread report the desk gets (default 400; 0 = the full text) */; autoRestart?: boolean /* deskcompact.ts: the mod opens the new desk itself when it must be restarted (default true; false = the Restart desk button only) */ }; deskTokens?: number; notify?: { toast?: boolean; sound?: boolean } /* notify.ts: toasts for the desk (default on); sound is accepted, no clip is bundled */; toolResultChars?: number; threadToolResultChars?: number /* cap.ts: a thread's own results (default 8000) */; refusals?: { repeat?: number } /* refusals.ts: how often one refusal pattern repeats before the doctor names it (default 3) */; checkpoint?: { deskTokens?: number } /* the 1.0.6 key: deskTokens is still read from it */ }
// effort / tmodel: a thread's row carries the effort and the model the thread was started with (thread.json); `model` is what answered
// fresh: the first main-loop request of a thread session (what a restart costs before any work; stats.ts threadSpendParts)
// usd: the estimate at list prices (stats.showUsd); tN is set ONLY for a thread's own session and its subagents (register.tsx), never for the desk or a plain session
export type Row = { ts: number; role: string; tN?: string; agentId?: string; agent?: string; reffort?: string /* 1.0.50: a runner's own effort (its call's, else its agent type's) */; effort?: string; tmodel?: string; fresh?: true; model: string; in: number; out: number; cache_read: number; cache_write: number; usd: number }

export const ledgerFile = (home: string) => `${leanDir(home)}/${LEDGER}`
export { readConfig } from './budgetcfg'

export async function record(h: Host, ctx: { role: string; tN?: string; agentId?: string; agent?: string; reffort?: string; effort?: string; tmodel?: string; fresh?: true }, model: string, u: Usage | null | undefined): Promise<Row | null> {
  if (!u) return null
  const home = await homeDir(h)
  const row: Row = {
    ts: await h.clock.now(), ...ctx, model,
    in: u.input_tokens ?? 0, out: u.output_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0,
    usd: costUsd(model, u),
  }
  const line: any = { ...row } // zero token counts are left out: a row is about 100 bytes shorter, every reader takes a missing number as 0
  for (const k of ['in', 'out', 'cache_read', 'cache_write'] as const) if (!line[k]) delete line[k]
  await appendJsonl(h, ledgerFile(home), line)
  return row
}

export function summarize(rows: Row[], since = 0): { total: number; byModel: Record<string, number>; byAgent: Record<string, number>; byThread: Record<string, number> } {
  const out = { total: 0, byModel: {} as Record<string, number>, byAgent: {} as Record<string, number>, byThread: {} as Record<string, number> }
  for (const r of rows) {
    if (r.ts < since) continue
    out.total += r.usd
    out.byModel[r.model] = (out.byModel[r.model] ?? 0) + r.usd
    const a = (r.agent ?? 'main').replace(/^lean-agent:/, '') // both spellings of an agent type are one line
    out.byAgent[a] = (out.byAgent[a] ?? 0) + r.usd
    const t = r.tN ?? r.role
    out.byThread[t] = (out.byThread[t] ?? 0) + r.usd
  }
  return out
}
