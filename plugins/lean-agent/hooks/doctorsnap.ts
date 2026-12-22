// The pane's doctor rows (1.0.43, desk-handlers-fast): the pane's render used to run the whole doctor check itself every 30 s (four processes, `claude --version` among them, and 900
// file operations: 2.0 to 4.1 s per render in the field, and it piled up behind `lean_doctor check`). Now a background JOB (jobwork.ts checkWork / fixWork) makes the rows and writes
// ~/.lean-agent/doctor-rows.json { at, rows }; the render reads what this module holds in memory (O(1); one small file read when it holds none yet, e.g. after a desk restart), and a
// 15 s timer (doctorTick: one stat of that file, one read when it changed, one job start when the rows are old or were dropped) keeps it current. A press that changes the setup drops
// the rows: the old ones stay on screen until the new ones are there.
import { askJob } from './bgjob'
import { atomicWrite, homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { pointerFile, readPointer } from '../scripts/bgjob-core.mjs'
import { problemsOf, notesOf, infoOf, mcpOf } from './setup'

export const REFRESH_MS = 10 * 60_000 // a check job at most this often (every job is a file of the newest 30: ten minutes keeps the others' history)
export const DOCTOR_ROWS = (home: string) => `${leanDir(home)}/doctor-rows.json`
export type DoctorRows = { at: number; checked: string[]; problems: string[]; notes: string[]; info: string[]; mcp: string[] }

let mem: DoctorRows | null = null
let dirty = false
let fileKey = ''
let lastTry = 0
export const dropDoctorRows = (): void => {
  dirty = true // (the rows on screen stay until a new check has finished)
}
export const resetDoctorRows = (): void => {
  mem = null
  dirty = false
  fileKey = ''
  lastTry = 0
}
const rowsOf = (checked: string[], at: number): DoctorRows => ({ at, checked, problems: problemsOf(checked), notes: notesOf(checked), info: infoOf(checked), mcp: mcpOf(checked) })
export const setDoctorRows = (checked: string[], at: number): void => {
  mem = rowsOf(checked, at)
  dirty = false
}
// the job's side: the rows of a finished check or fix, for the pane
export async function writeDoctorRows(h: Host, rows: string[]): Promise<void> {
  const home = await homeDir(h)
  await atomicWrite(h, DOCTOR_ROWS(home), JSON.stringify({ at: Number(await h.clock.now()), rows }) + '\n').catch(() => undefined)
}

// one stat of the file, a read when it changed: the rows of a job that finished since
export async function adoptRows(h: Host): Promise<void> {
  const home = await homeDir(h)
  const st: any = await h.fs.stat(DOCTOR_ROWS(home)).catch(() => null)
  if (!st) return
  const key = `${st.mtimeMs}:${st.size}`
  if (key === fileKey) return
  fileKey = key
  const doc = await readJson<{ at?: number; rows?: unknown } | null>(h, DOCTOR_ROWS(home), null)
  if (Array.isArray(doc?.rows) && Number(doc?.at) > (mem?.at ?? -1)) {
    mem = rowsOf(doc!.rows!.map(String), Number(doc!.at))
    dirty = false
  }
}

// what the render shows: the rows in memory, and one stat of the job's file at most every 5 s (a read when a check or fix job has written new rows); never a check
export async function doctorRowsNow(h: Host): Promise<DoctorRows | null> {
  const now = Number(await h.clock.now())
  if (now >= lastTry && now - lastTry < 5_000) return mem
  lastTry = now
  await adoptRows(h).catch(() => undefined)
  return mem
}

// the 15 s timer: adopt the rows of a finished check or fix job; start a check job when there are none, they were dropped or they are old
export async function doctorTick(h: Host, ask: () => Promise<unknown>): Promise<void> {
  await adoptRows(h).catch(() => undefined)
  const home = await homeDir(h)
  const now = Number(await h.clock.now())
  const p: any = await h.fs.stat(pointerFile(home)).then(() => readPointer(h as any, home), () => null)
  if (p && (p.kind === 'check' || p.kind === 'fix') && (p.state === 'running' || p.state === 'starting')) return // (1.0.66: a check runs beside other kinds)
  if (!mem || dirty || now < mem.at || now - mem.at > REFRESH_MS) await ask()
}
