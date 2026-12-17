// The user's answer to the desk's question about a request for an expensive model (modelask.ts). Read from the AskUserQuestion RESULT by register.tsx (the same
// hook that binds the remote-write answers): nothing a model writes can stand in for it. An answer counts only for a question that is word for word the
// canonical one of ONE open request (its id, check code, text and the three option labels, one choice). Approve records the approval by script
// (expensive.ts grantModelApproval, the same signed record as the pane's press) and goes on; Deny ends it and tells the thread; "Use sonnet instead" drops the
// request and restarts the work on sonnet (a review: its marker's ask becomes sonnet, so no opus / fable pass is run).
import { denyRequest, grantModelApproval, listRequests, removeRequest } from './expensive'
import type { ModelRequest } from './expensive'
import { MODEL_APPROVE, MODEL_DENY, MODEL_HEADER, MODEL_SONNET, modelQuestion } from './modelask'
import type { Host } from './state'

export type ModelAnswerDeps = {
  tell: (thread: string, text: string) => Promise<unknown> // a message to the thread (by script)
  retry: (r: ModelRequest, model?: string) => Promise<{ ok: boolean; text: string }> // a tool call's own action again (start / reopen / restart / resume), on `model` when given
  sonnetReview: (thread: string) => Promise<boolean> // the review thread's marker now asks for sonnet (reviewkind.ts reviewOnSonnet)
}
type Q = { question?: unknown; options?: unknown; multiSelect?: unknown }

// Why the answer to this question cannot be recorded (null = it can). Names the first thing that is wrong.
export function modelUnrecorded(r: ModelRequest, text: string, opts: { label?: unknown }[], multi: boolean, label: string): string | null {
  const canon = modelQuestion(r)
  if (text !== canon.question) return `the question differs from request ${r.id} (its heading, check code or text): paste the question from the reply or from lean_thread action-list exactly as it is. Nothing was approved`
  const same = opts.length === canon.options.length && canon.options.every((c, k) => opts[k]?.label === c.label)
  if (!same) return `the option labels differ: expected exactly ${canon.options.map(o => `"${o.label}"`).join(' | ')}. Nothing was approved`
  if (multi) return 'the question allowed several answers (multiSelect): one choice is needed. Nothing was approved'
  if (!canon.options.some(o => o.label === label)) return `the answer ${JSON.stringify(label.slice(0, 80))} is not exactly one of the options offered. Nothing was approved`
  return null
}

export async function bindModelAnswers(h: Host, questions: unknown, answers: unknown, deps: ModelAnswerDeps): Promise<string[]> {
  const notes: string[] = []
  const given = answers && typeof answers === 'object' && !Array.isArray(answers) ? (answers as Record<string, unknown>) : null
  for (const q of (Array.isArray(questions) ? questions : []) as Q[]) {
    const text = typeof q?.question === 'string' ? q.question : ''
    const hm = MODEL_HEADER.exec(text)
    if (!hm) continue
    const label = given && typeof given[text] === 'string' ? (given[text] as string).trim() : ''
    if (!label) continue // not answered
    const r = (await listRequests(h)).find(x => x.id === hm[1])
    if (!r) {
      notes.push(`the answer to the question about ${hm[1]} was NOT recorded: no such request (already answered, or the thread closed). Nothing was approved`)
      continue
    }
    if (r.state !== 'pending') {
      notes.push(`the answer to the question about ${r.id} was NOT recorded: it was already denied. Nothing was approved`)
      continue
    }
    const opts = Array.isArray(q.options) ? (q.options as { label?: unknown }[]) : []
    const why = modelUnrecorded(r, text, opts, q.multiSelect === true, label)
    if (why) {
      notes.push(`the answer to the question about ${r.id} was NOT recorded: ${why}`)
      continue
    }
    const who = r.thread === 'desk' ? 'the desk' : r.thread
    if (label === MODEL_APPROVE) {
      try {
        await grantModelApproval(h, { scope: r.thread, model: r.model, reason: r.reason, by: 'desk' })
      } catch (err) {
        notes.push(`approve failed: ${String((err as Error)?.message ?? err).slice(0, 160)}`)
        continue
      }
      await removeRequest(h, r.id)
      let said = `the user approved ${r.family} for ${who} (until it closes, at most 24 h); the mod recorded it`
      if (r.origin === 'tool') {
        const out = await deps.retry(r).catch(e => ({ ok: false, text: `${r.action} ${r.thread} failed: ${String((e as Error)?.message ?? e).slice(0, 120)}` }))
        said += `; ${out.text}`
      } else if (r.thread !== 'desk') {
        await deps.tell(r.thread, r.origin === 'review' ? `The user approved ${r.family} for this review at the desk: run lean_review prepare again (same ref) and run the reviewer passes as it says.` : `The user approved ${r.family} for this thread at the desk (until it closes, at most 24 h): you may retry what was refused.`).catch(() => undefined)
        said += `; ${r.thread} was told`
      }
      notes.push(said)
    } else if (label === MODEL_DENY) {
      await denyRequest(h, r.id, 'desk')
      if (r.origin !== 'tool' && r.thread !== 'desk') await deps.tell(r.thread, `The user DENIED ${r.family} for this thread at the desk: ${r.origin === 'review' ? 'the review is not run on it and not on another model in its place; report to the desk that it was denied and stop' : 'do not retry it; go on without it or report'}.`).catch(() => undefined)
      notes.push(`the user denied ${r.family} for ${who}: nothing runs on ${r.family}${r.origin === 'tool' ? `; ${r.thread} stays not started (start it on sonnet only if the user asks)` : `; ${r.thread} was told`}`)
    } else if (label === MODEL_SONNET) {
      await removeRequest(h, r.id)
      if (r.origin === 'review') {
        const ok = await deps.sonnetReview(r.thread).catch(() => false)
        await deps.tell(r.thread, 'The user chose sonnet instead of the expensive pass at the desk: run lean_review prepare again (same ref); it now plans the sonnet passes only. No opus / fable pass is run.').catch(() => undefined)
        notes.push(ok ? `the user chose sonnet instead for the review ${r.thread}: its request now asks for sonnet and ${r.thread} was told to run prepare again` : `the user chose sonnet instead, but the review marker of ${r.thread} could not be changed: start a new review without the expensive model`)
      } else if (r.origin === 'tool') {
        const out = await deps.retry({ ...r, action: r.action === 'resume' ? 'restart' : r.action }, 'sonnet').catch(e => ({ ok: false, text: `${r.action} ${r.thread} on sonnet failed: ${String((e as Error)?.message ?? e).slice(0, 120)}` }))
        notes.push(`the user chose sonnet instead: ${out.text}`)
      } else {
        if (r.thread !== 'desk') await deps.tell(r.thread, 'The user chose sonnet instead of the expensive model at the desk: go on with sonnet (or a cheaper worker); do not retry the expensive one.').catch(() => undefined)
        notes.push(`the user chose sonnet instead for ${who}`)
      }
    }
  }
  return notes
}

// the lean_thread call that goes on after an approval or on sonnet: what a tool call asked for (a new thread is started now); the pane's retryOf is the same
export const retryInput = (r: ModelRequest, model?: string) => ({ action: r.action === 'new' ? 'start' : r.action, tN: r.thread, ...(model ? { model } : r.asked ? { model: r.model, ...(r.effort ? { effort: r.effort } : {}) } : {}) })
