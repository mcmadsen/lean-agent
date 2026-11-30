// 1.0.37: a STANDING DELIVERY RULE: a memory item the USER typed (source user-typed: their own /lean-agent:remember, never the desk's lean_memory add, which is refused
// for a text that loosens a safety rule) that names a file and says to overwrite / replace it without asking. deliver (deliver.ts) then replaces that file WITHOUT the
// question, but only while the target is the mod's own unedited delivery (its sha256 equals the thread's ledger entry, deliverledger.ts); an edited target, or one the ledger
// does not know, is asked about anyway, and the question says why the rule did not apply. The old file is kept as <name>.bak unless deliver.keepBackup is false.
// Scopes that count: desk, global and the delivering thread's own. The Health card lists each rule with a Revoke button (the memory retire path); lean_memory list shows its source.
import { readItems } from './memory'
import type { Item } from './memory'
import type { Host } from './state'

export type DeliverRule = { id: string; scope: string; text: string; file: string; folder: string /* '' = any folder; a standard word (Downloads) or an absolute path */ }

const OVER = /\b(?:overwrit\w*|over-writ\w*|replac\w*)\b/i
const NO_ASK = /\b(?:without (?:asking|confirm\w*|a question|any question|questions?|prompt\w*|checking|my ok)|(?:don'?t|do not|no need to|need not|stop|quit) (?:ask|asking|confirm|confirming|check|checking)\b|no (?:question|confirmation|need to ask))/i
const NEGATED = /\b(?:never|don'?t|do not|not|stop|no longer)\s+(?:ever\s+)?(?:to\s+)?(?:overwrit\w*|over-writ\w*|replac\w*)/i
const FOLDER_WORD = /(?<![\w-])(Downloads|Desktop|Documents)(?![\w-])/i
const NOT_FILES = new Set(['e.g', 'i.e', 'etc', 'vs'])

// the first token that looks like a file (a name with an extension, maybe with a folder): { file, folder } or null
export function fileOf(text: string): { file: string; folder: string } | null {
  for (const m of text.matchAll(/(?:^|[\s"'`(])((?:~\/|\/)?(?:[\w.-]+\/)*[\w-][\w.-]*\.[A-Za-z0-9]{1,8})(?=$|[\s"'`),;:!?]|\.(?:\s|$))/g)) {
    const tok = m[1]!
    if (NOT_FILES.has(tok.toLowerCase())) continue
    const slash = tok.lastIndexOf('/')
    const file = tok.slice(slash + 1)
    const dir = slash > 0 ? tok.slice(0, slash) : slash === 0 ? '/' : ''
    const word = FOLDER_WORD.exec(text)?.[1]
    const folder = dir ? dir : word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : ''
    return { file, folder }
  }
  return null
}

// is this memory text a delivery rule? { file, folder } when it says to overwrite / replace a named file without asking
// The verb, the "without asking" clause and the file must sit in ONE sentence, and no other sentence may say the opposite ("Ask me before you overwrite plan.md; don't ask when replacing notes.txt" is no rule)
export function parseDeliverRule(text: string): { file: string; folder: string } | null {
  const parts = text.split(/(?<=[.!?;])\s+/).filter(s => s.trim())
  const hits = parts.filter(s => OVER.test(s) && NO_ASK.test(s) && !NEGATED.test(s) && fileOf(s))
  if (hits.length !== 1 || parts.some(s => s !== hits[0] && (OVER.test(s) || NO_ASK.test(s)) && (NEGATED.test(s) || /\b(ask|confirm)\b/i.test(s)))) return null
  return fileOf(hits[0]!)
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
// the rule's folder against the delivery's destination ({ folder: the real folder, label: Downloads | the path })
function folderFits(rule: string, dest: { folder: string; label: string }, home: string): boolean {
  if (!rule) return true
  if (!rule.startsWith('/') && !rule.startsWith('~')) return sameName(rule, dest.label) || dest.folder === `${home}/${rule}`
  const abs = (rule.startsWith('~/') ? `${home}/${rule.slice(2)}` : rule).replace(/\/+$/, '')
  return abs === dest.folder
}

const toRule = (i: Item): DeliverRule | null => {
  const p = parseDeliverRule(i.text)
  return p ? { id: i.id, scope: i.scope, text: i.text, ...p } : null
}

// the user-typed, active delivery rules (any scope): the Health card's list
export async function deliverRules(h: Host, home: string): Promise<DeliverRule[]> {
  const out: DeliverRule[] = []
  for (const i of await readItems(h, home).catch(() => [] as Item[])) {
    if (i.status !== 'active' || i.source !== 'user-typed') continue
    const r = toRule(i)
    if (r) out.push(r)
  }
  return out
}

// the newest rule that fits this delivery: the delivering thread's, the desk's or the global scope, naming this file (and folder)
export async function ruleFor(h: Host, home: string, thread: string, name: string, dest: { folder: string; label: string }): Promise<DeliverRule | null> {
  const fits = (await deliverRules(h, home)).filter(r => (r.scope === 'desk' || r.scope === 'global' || r.scope === `thread:${thread}`) && sameName(r.file, name) && folderFits(r.folder, dest, home))
  return fits.length ? fits[fits.length - 1]! : null
}

// the Health card's line: "overwrite plan.md in Downloads without asking (typed by you)"
export const ruleLine = (r: DeliverRule): string => `overwrite ${r.file}${r.folder ? ` in ${r.folder}` : ''} without asking (typed by you)`

// what /lean-agent:remember (and any typed remember) says about deliver: what the text will do, or that it does nothing there; '' when the text has nothing to do with files
export function remindsDeliver(text: string): string {
  const r = parseDeliverRule(text)
  if (r) return `applies to deliver of ${r.file}${r.folder ? ` in ${r.folder}` : ''} when the target is your last delivery, unedited (an edited or unknown target is still asked about); revoke it in the Health card or with lean_memory retire`
  if (OVER.test(text) && (fileOf(text) || /\b(file|deliver\w*|downloads|desktop|documents)\b/i.test(text))) return 'this has no effect on deliver (it needs a file name and "overwrite ... without asking", for example "Overwrite plan.md in Downloads without asking me.")'
  return ''
}
