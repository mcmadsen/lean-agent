// spec helper: the two acts of the user that open an approve-all window (the typed command, Approve in its question)
import type { Host } from './state'
import { originPins } from './approvealltargets'
import { bindApproveAllAnswers, typedApproveAll } from './approveall'

export const asked = (line: string | null): any => JSON.parse(line!.slice(line!.indexOf('[{"question"')))[0]
export async function openWindow(h: Host, minutes: number | string = 30, answer = 'Approve'): Promise<string> {
  const q = asked(await typedApproveAll(h, { text: `/lean-agent:approve-all ${minutes}`, origin: { kind: 'composer' } }, { role: 'desk', inApp: false, first: false }))
  return (await bindApproveAllAnswers(h, [q], { [q.question]: answer }, () => originPins(h))).join('\n')
}
