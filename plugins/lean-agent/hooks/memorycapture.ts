// Automatic capture from what the USER typed (origin composer / bridge only, humanprompts.ts isHumanPrompt): by script, no model call.
//   explicit words ("remember", "from now on", "going forward", "always", "never", "don't ... again") -> stored at once (source user-typed) and one notice line
//   softer corrections ("no, I said", "that's wrong", "I told you") -> stored as a CANDIDATE and shown ONCE, in the next reply, as one line to confirm or drop
//   a text that would LOOSEN a safety rule (permissions, approvals, pushes, sends) is never stored active on this path: a candidate, with a clear line
//   the typed command /lean-agent:remember <text> is the user's explicit word: stored, whatever it says (unless it is a secret, too long ...)
import { isHumanPrompt } from './humanprompts'
import { harnessProblem, modStrip, modText, typedText } from './harnesstext'
import { threadsDir } from './state'
import { addItem, flat, memConfig, mutate, readItems, TEXT_MAX, visible } from './memory'
import type { Ctx, Item } from './memory'
import { parseDeliverRule, remindsDeliver } from './deliverrule'
import type { Host } from './state'

const EXPLICIT = /\b(remember\b|from now on|going forward|(?:don'?t|do not|never)\b[^.!?\n]{0,80}\bagain\b|always\b|never\b)/i
const NARRATION = /\b(i|we|you|he|she|they|it|there|that|this)\s+(?:is |are |was |were |has |have |had |do |does |did )?(?:always|never)\b/i // "you always do that" is a complaint, not a rule
const SOFT = /\b(no,? i said|that'?s (?:wrong|not what i)|that is wrong|i told you|i already (?:told|said)|as i said|i said (?:to|that|use|we))\b/i
const COMMAND = /^\/(?:lean-agent:)?remember\b[ \t]*([\s\S]*)$/i
const LEAD = /^(?:please\s+)?remember(?:\s+(?:that|this))?\s*[:,-]?\s*/i

export const sentences = (text: string): string[] => flat(text.replace(/\n+/g, '. ')).split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 3)

// what a typed prompt holds: the explicit sentences, the soft corrections, or the command's text
export function classify(text: string): { command?: string; explicit: string[]; soft: string[] } {
  const t = text.trim()
  const c = COMMAND.exec(t)
  if (c) return { command: flat(c[1] ?? ''), explicit: [], soft: [] }
  if (t.startsWith('/')) return { explicit: [], soft: [] } // another slash command: its words are not a habit
  const ss = sentences(t)
  const explicit = ss.filter(s => EXPLICIT.test(s) && !NARRATION.test(s) && !/\?$/.test(s)).slice(0, 2)
  const soft = ss.filter(s => SOFT.test(s) && !explicit.includes(s)).slice(0, 1)
  return { explicit, soft }
}

const undo = (id: string, ctx: Ctx) => (ctx.role === 'desk' ? `undo: lean_memory retire ${id}` : `undo: ask the desk to lean_memory retire ${id}`)

// a thread prompt the mod wrote: mod text (cheap, first), or its own start brief (brief.md: the prompt of a start, a review or Fix brief)
async function threadText(h: Host, home: string, id: string, raw: string): Promise<boolean> {
  if (modText(raw)) return true
  const b = /^t\d+$/.test(id) ? flat(String(await h.fs.read(`${threadsDir(home)}/${id}/brief.md`).catch(() => ''))) : ''
  return !!b && (flat(raw) === b || (b.length >= 20 && flat(raw).includes(b.slice(0, 120))))
}
// the notice lines for one typed prompt (empty = nothing to say); never throws
export async function captureTyped(h: Host, home: string, e: unknown, ctx: Ctx, inApp = false): Promise<string[]> {
  try {
    if (!isHumanPrompt(e, inApp)) return []
    if (!(await memConfig(h, home)).autoCapture) return []
    // 1.0.36: the harness's text (a Run button's <bash-stdout>, a slash command's blocks, a paste, "It was typed into the terminal ...") is never the user's words: capture only from what is left
    const raw = (e as { text: string }).text
    const typed = typedText(raw)
    if (!typed.text) return COMMAND.test(raw.trim()) ? ['[lean-agent] not remembered: the text is terminal or app text (a tag, [lean-agent]). Tell the user in one line to say the rule in their own words'] : []
    // 1.0.64: in a thread a prompt with mod text or its brief (a start, restart, wake) is not captured, in the desk only the mod sentence; the command is the user's own
    const c0 = classify(typed.text)
    const own = c0.command !== undefined ? '' : ctx.role === 'thread' ? ((await threadText(h, home, ctx.id ?? '', raw)) ? '' : raw) : modStrip(raw)
    const { command, explicit, soft } = c0.command !== undefined ? c0 : classify(typedText(own).text)
    const out: string[] = []
    const one = async (raw: string, mode: 'command' | 'explicit' | 'soft') => {
      const text = flat(raw.replace(LEAD, ''))
      const app = text ? harnessProblem(text, mode !== 'command') : null
      if (!text || app) {
        if (app && mode === 'command') out.push(`[lean-agent] not remembered: "${text.slice(0, 80)}" ${app}. Tell the user in one line`)
        return
      }
      if (text.length > TEXT_MAX) {
        if (mode !== 'soft') out.push(`[lean-agent] not remembered: ${text.length} characters, the limit is ${TEXT_MAX}. Tell the user in one line to say it shorter with /lean-agent:remember <text>`)
        return
      }
      const o = await addItem(h, home, { text, source: 'user-typed', status: mode === 'soft' ? 'candidate' : 'active', viaCommand: mode === 'command', auto: mode !== 'command', ...((mode === 'soft' || (mode === 'command' && parseDeliverRule(text))) && ctx.role === 'desk' ? { scope: 'desk' } : {}), ...(mode === 'soft' ? { kind: 'correction' } : {}) }, ctx)
      if (!o.ok) {
        if (o.ask) out.push(`[lean-agent] memory: "${text}" was not stored yet: ${o.text}. Ask the user, then lean_memory add with that scope${mode === 'command' && remindsDeliver(text) ? `. For deliver: ${remindsDeliver(text)}` : ''}`)
        else if (mode !== 'soft') out.push(`[lean-agent] ${o.text}`)
        return
      }
      if (mode === 'soft') return // shown once, later (candidateLines)
      if (o.item?.status === 'candidate') {
        await mutate(h, home, s => void (s.items.find(i => i.id === o.id)!.shown = true))
        out.push(`[lean-agent] not remembered automatically: "${text}" would loosen a safety rule (permissions, approvals, pushes, sends); ${o.id} is only a candidate. Tell the user in one line: it is kept only with /lean-agent:remember <text> typed by them`)
        return
      }
      // 1.0.37: the command says what a delivery rule will do, or that the text has no effect on deliver (deliverrule.ts)
      const del = mode === 'command' ? remindsDeliver(text) : ''
      out.push(o.text.startsWith('already remembered') ? `[lean-agent] ${o.text}${del ? `. For deliver: ${del}` : ''}` : `[lean-agent] remembered: ${text} (${undo(o.id!, ctx)})${del ? `. For deliver: ${del}` : ''}. Tell the user in one line`)
    }
    if (command !== undefined) {
      if (command) await one(command, 'command')
      return out
    }
    for (const s of explicit) await one(s, 'explicit')
    for (const s of soft) await one(s, 'soft')
    return out
  } catch {
    return []
  }
}

// ONE line per reply for a candidate nobody has seen yet: confirm or drop; marked shown at once (it comes up once)
export async function candidateLines(h: Host, home: string, ctx: Ctx): Promise<string[]> {
  try {
    const c: Item | undefined = (await readItems(h, home)).find(i => i.status === 'candidate' && !i.shown && (ctx.role === 'desk' || visible(i.scope, ctx)))
    if (!c) return []
    await mutate(h, home, s => void (s.items.find(i => i.id === c.id)!.shown = true))
    return [`[lean-agent] memory candidate ${c.id} (${c.scope}): "${c.text}". Ask the user once, in one line: keep it (${ctx.role === 'desk' ? `lean_memory confirm ${c.id}` : `the desk confirms: lean_memory confirm ${c.id}`}) or drop it (lean_memory retire ${c.id})`]
  } catch {
    return []
  }
}
