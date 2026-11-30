// An expired Azure DevOps login is one fact for the whole desk, not a problem of one thread (1.0.36; field: "lean_run refused: az could not give an access token for Azure DevOps (ERROR:
// AADSTS70043: The refresh token has expired or is invalid due to sign-in frequency checks by conditional access ...): az login" and two threads blocked waiting for the user to run az login; the
// anchor check said only "could not verify the anchor: not sent"). The same way authwatch.ts watches the Claude login, by script, no model:
//   * every Azure token request (prhost.ts azureToken: a forge read, the anchor check, an ado action) records its outcome: a token error that names the login (AADSTS70043, AADSTS50173,
//     AADSTS700082, "az login", "Interactive authentication is needed", "Please run 'az login'") starts an episode (desk/az-login.json); a token that works ends it
//   * a thread's refusal that names az login is shown ONCE to that thread (azThread): the next one is a short line that says the desk knows and to wait, so it neither retries nor asks the user again
//   * the desk's tick (azTick): ONE alert "Azure DevOps login expired: run az login in a terminal (MFA)" with the threads waiting on it, a standing notice (key az-login), a Health FIX finding and
//     a lean_doctor row (azRows); once a minute while it lasts the desk asks az for a token itself (the user ran az login, nobody else retries); when one works the notice goes and each
//     thread that waited (still OPEN: a closed, parked or finished thread is never touched or reopened) gets ONE internal message "az works again: continue"
import { homeDir, leanDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { setNotice } from './notices'

export const AZ_RE = /AADSTS(?:70043|50173|700082)|Interactive authentication is needed|Please run ['"]?az login|\baz login\b/i
export const azExpired = (text: string): boolean => AZ_RE.test(String(text ?? ''))
export const AZ_NOTICE = 'az-login'
export const AZ_LINE = 'Azure DevOps login expired: run az login in a terminal (MFA)'
export const AZ_WAKE = '[lean-agent] az works again: continue'
export const AZ_REPEAT = 'Azure DevOps login is expired: the desk knows (it told the user once) and tells you "az works again: continue" when a token works. Do not retry and do not ask the user again; park this step, report blocked once if nothing else is left'
const PROBE_MS = 60_000

type Rec = { at: number; shown?: boolean }
export type AzState = { failedAt: number; okAt?: number; text?: string; alerted?: number; probedAt?: number; threads: Record<string, Rec> }
const fileOf = (home: string) => `${leanDir(home)}/desk/az-login.json`
const oneLine = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n)

async function read(h: Host, home: string): Promise<AzState | null> {
  const s = await readJson<Partial<AzState> | null>(h, fileOf(home), null).catch(() => null)
  if (!s || !(Number(s.failedAt) > 0)) return null
  const threads: Record<string, Rec> = {}
  if (s.threads && typeof s.threads === 'object') for (const [k, v] of Object.entries(s.threads)) if (/^t\d+$/.test(k) && v && typeof v === 'object') threads[k] = { at: Number((v as Rec).at) || 0, ...((v as Rec).shown ? { shown: true } : {}) }
  return { failedAt: Number(s.failedAt), ...(Number(s.okAt) > 0 ? { okAt: Number(s.okAt) } : {}), ...(typeof s.text === 'string' ? { text: s.text } : {}), ...(Number(s.alerted) > 0 ? { alerted: Number(s.alerted) } : {}), ...(Number(s.probedAt) > 0 ? { probedAt: Number(s.probedAt) } : {}), threads }
}
// an episode is on while the last failure is newer than the last success
export const active = (s: AzState | null): boolean => !!s && s.failedAt > (s.okAt ?? 0)
const write = (h: Host, home: string, s: AzState | null): Promise<void> => writeJson(h, fileOf(home), s ?? {}).catch(() => undefined)

// a token request failed with this error text: an episode starts (or goes on) when the text names the login; any other failure (az missing, no network) is not this
export async function azFailed(h: Host, errText: string): Promise<void> {
  try {
    if (!azExpired(errText)) return
    const home = await homeDir(h)
    const s = await read(h, home)
    const now = await h.clock.now()
    const on = active(s)
    await write(h, home, { failedAt: Math.max(now, (s?.okAt ?? 0) + 1), text: oneLine(errText, 160), threads: on ? s!.threads : {}, ...(on && s!.alerted ? { alerted: s!.alerted } : {}), ...(on && s!.probedAt ? { probedAt: s!.probedAt } : {}) })
  } catch {
    /* a record that cannot be written is not worth a failed read */
  }
}
// a token request worked: the episode (if any) ends
export async function azWorked(h: Host): Promise<void> {
  try {
    const home = await homeDir(h)
    const s = await read(h, home)
    if (!s || !active(s)) return
    await write(h, home, { ...s, okAt: Math.max(await h.clock.now(), s.failedAt + 1) })
  } catch {
    /* see azFailed */
  }
}

// What a thread is shown for a refusal text: the text itself when it does not name the login, the full text the first time, then the short line (once per thread and episode)
export async function azThread(h: Host, thread: string, text: string): Promise<string> {
  try {
    if (!azExpired(text)) return text
    await azFailed(h, text) // an az failure the token request did not record (an `az` command of a ci check) starts the episode too
    const home = await homeDir(h)
    const s = await read(h, home)
    if (!s || !active(s) || !/^t\d+$/.test(thread)) return text
    if (s.threads[thread]?.shown) return AZ_REPEAT
    await write(h, home, { ...s, threads: { ...s.threads, [thread]: { at: await h.clock.now(), shown: true } } })
    return text
  } catch {
    return text
  }
}

async function waiting(h: Host, home: string, s: AzState): Promise<string[]> {
  const out: string[] = []
  for (const id of Object.keys(s.threads).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))) {
    const t = await readJson<{ state?: string; finished?: unknown } | null>(h, `${threadsDir(home)}/${id}/thread.json`, null).catch(() => null)
    if (t && t.state === 'open' && !t.finished) out.push(id)
  }
  return out
}
export const azText = (ids: string[]): string => `${AZ_LINE}${ids.length ? `. Waiting on it: ${ids.join(', ')}` : ''}`

export type AzDeps = { send: (id: string, text: string) => Promise<unknown>; probe: () => Promise<unknown> /* asks az for a token (prhost.ts azureToken records the outcome) */ }
export async function azTick(h: Host, deps: AzDeps): Promise<{ id: string; text: string }[]> {
  try {
    const home = await homeDir(h)
    let s = await read(h, home)
    if (!s) return []
    const now = await h.clock.now()
    if (active(s) && now - (s.probedAt ?? 0) >= PROBE_MS) {
      await write(h, home, { ...s, probedAt: now }) // (before the probe: a slow az is not asked twice)
      await Promise.resolve(deps.probe()).catch(() => undefined)
      s = await read(h, home)
      if (!s) return []
    }
    if (!active(s)) {
      // it works again: the notice and the record go; the threads that waited (still open) are told ONCE
      const ids = await waiting(h, home, s)
      await write(h, home, null)
      await setNotice(h, AZ_NOTICE, null).catch(() => undefined)
      if (!s.alerted) return []
      for (const id of ids) await Promise.resolve(deps.send(id, AZ_WAKE)).catch(() => undefined)
      return [{ id: 'az', text: `Azure DevOps login works again: ${ids.length ? `told ${ids.join(', ')} to continue` : 'no thread was waiting'}` }]
    }
    const ids = await waiting(h, home, s)
    if (!s.alerted) {
      await write(h, home, { ...s, alerted: now })
      const text = azText(ids)
      await setNotice(h, AZ_NOTICE, text).catch(() => undefined)
      return [{ id: 'az', text }] // the ONE alert
    }
    await setNotice(h, AZ_NOTICE, azText(ids)).catch(() => undefined) // later arrivals only change the standing notice
    return []
  } catch {
    return [] // a timer never throws
  }
}

// the finding for the Health card and lean_doctor: null when the login works (or was never seen to fail)
export async function azHealth(h: Host): Promise<{ text: string; fix: string } | null> {
  try {
    const home = await homeDir(h)
    const s = await read(h, home)
    if (!s || !active(s)) return null
    const ids = await waiting(h, home, s)
    return { text: azText(ids), fix: `run az login in a terminal (MFA); the desk notices when a token works and tells ${ids.length ? ids.join(', ') : 'the threads that wait'} to continue, once` }
  } catch {
    return null
  }
}
export async function azRows(h: Host): Promise<string[]> {
  const a = await azHealth(h)
  return a ? [`FIX  az login: ${a.text}. Fix: ${a.fix}`] : []
}
// " (cause: ...)" for a refusal that is really the login ('could not verify the anchor: not sent'), '' when the login is fine
export async function azSuffix(h: Host): Promise<string> {
  const a = await azHealth(h).catch(() => null)
  return a ? ` (cause: ${AZ_LINE})` : ''
}
