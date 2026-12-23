// @ts-nocheck
// Specs only (not imported by the mod): the pane no longer runs the doctor check in its render
// A pane spec that needs the Health rows of its fake home
// The mod of an engine-driven spec is another module instance: the file is the only way in.
import { check } from './doctor'
import { DOCTOR_ROWS } from './doctorsnap'

export async function seedDoctor(h: any, root: string, home = '/h'): Promise<string[]> {
  const rows = await check(h.host, root)
  h.files.set(DOCTOR_ROWS(home), JSON.stringify({ at: h.clock.t, rows }))
  return rows
}
