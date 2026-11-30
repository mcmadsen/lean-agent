// The "must keep working" registry (plugins/lean-agent/capabilities.json, docs/capabilities.md) as the mod's own spec run sees it (1.0.40).
// A spec cannot read a .json file or the other specs' text (it runs against fakes), so it reads capabilitydata.ts, the registry generated as code
// (node scripts/capabilities.mjs --write). What needs the real files (every spec file and test name a check names exists, the owner files exist, the selftest
// ids are known, the generated copy is current, the tables of docs/capabilities.md are current) is checked by node scripts/capabilities.mjs, which
// scripts/release-check.mjs and the CI plugin job run. Removals: removals.test.ts.
import { expect, test } from 'claude-code/testing'
import { AREAS, CAPABILITIES, FLOOR } from './capabilitydata'

// the capabilities the user named as the ones that must never go missing from the registry (a rename needs the CHANGELOG and this list)
const NEVER_MISSING = [
  'desk-tools-present', 'desk-guard-refuses-code', 'thread-report-roundtrip', 'thread-env-no-desk-inherit', 'mcp-thread-server', 'mcp-thread-connector',
  'mcp-allow-worker', 'pane-opens', 'pane-late-load', 'desk-restart-continue', 'thread-stuck-restart', 'thread-message-states', 'approvals-exact-labels',
  'approvals-standing', 'forge-writes-via-actions', 'ado-work-item-writes', 'pr-comments-batch-vote', 'review-prepare-record', 'review-push-gate', 'review-lessons',
  'deliver-new', 'deliver-identical', 'deliver-overwrite', 'deliver-standing-rule', 'feedback-export', 'feedback-drafts', 'memory-capture-harness',
  'worktree-create-adopt', 'worktree-prune', 'budget-window-caps', 'budget-weekly-cap', 'budget-usage-display', 'config-validate', 'doctor-check-fix',
  'diagnose-script', 'desk-heartbeat', 'cleanup-auto', 'plugin-update-path', 'thread-handover',
]

test('capabilities: at least 40 entries, never fewer than the committed floor, and every area has some', () => {
  expect(CAPABILITIES.length).toBeGreaterThanOrEqual(40)
  expect(CAPABILITIES.length).toBeGreaterThanOrEqual(FLOOR) // lowering capabilities.floor.json is the deliberate edit; the CHANGELOG then names "Removed capability: <id>"
  for (const a of AREAS) expect([a, CAPABILITIES.some(c => c.area === a)]).toEqual([a, true])
  const ids = CAPABILITIES.map(c => c.id)
  expect(ids.length).toBe(new Set(ids).size) // ids are unique
  for (const id of NEVER_MISSING) expect([id, ids.includes(id)]).toEqual([id, true])
})

test('capabilities: every entry is well formed and has at least one check; a "must" one has a spec or a selftest', () => {
  for (const c of CAPABILITIES) {
    expect([c.id, /^[a-z][a-z0-9-]*$/.test(c.id)]).toEqual([c.id, true])
    expect([c.id, AREAS.includes(c.area)]).toEqual([c.id, true])
    expect([c.id, ['must', 'should'].includes(c.severity)]).toEqual([c.id, true])
    expect([c.id, c.title.trim().length >= 8]).toEqual([c.id, true])
    expect([c.id, c.why.trim().length >= 20 && c.why.length <= 240 && !/\n/.test(c.why)]).toEqual([c.id, true]) // one line
    expect([c.id, c.owner.length > 0 && c.owner.every(o => typeof o === 'string' && o.length > 3)]).toEqual([c.id, true])
    expect([c.id, c.checks.length > 0]).toEqual([c.id, true])
    if (c.severity === 'must') expect([c.id, c.checks.some(k => k.kind === 'spec' || k.kind === 'selftest')]).toEqual([c.id, true]) // manual steps alone are no check
    for (const k of c.checks) {
      if (k.kind === 'spec') expect([c.id, /^(\.\.\/opener\/)?[a-z0-9-]+\.test\.(tsx?|sh)$/.test(k.file), k.name.trim().length >= 12]).toEqual([c.id, true, true])
      else if (k.kind === 'selftest') expect([c.id, /^[a-z][a-z0-9-]*(:[A-Za-z0-9._-]+)?$/.test(k.id)]).toEqual([c.id, true])
      else if (k.kind === 'manual') expect([c.id, k.steps.trim().length >= 30]).toEqual([c.id, true])
      else throw new Error(`${c.id}: unknown check kind ${(k as any).kind}`)
    }
  }
})

test('capabilities: the desk, thread and connector regressions of 1.0.15-1.0.39 each have a selftest or a spec that names them', () => {
  const checksOf = (id: string) => CAPABILITIES.find(c => c.id === id)!.checks
  // a thread that requests a connector or a server can reach it: a spec on the spawn AND the runtime selftest (specs run against fake hosts)
  for (const id of ['mcp-thread-connector', 'mcp-thread-server']) {
    expect([id, checksOf(id).some(k => k.kind === 'selftest' && k.id.startsWith('thread-mcp'))]).toEqual([id, true])
    expect([id, checksOf(id).some(k => k.kind === 'spec')]).toEqual([id, true])
  }
  // the thread env never inherits a desk-only setting: the contract spec removals.test.ts is named
  expect(checksOf('thread-env-no-desk-inherit').some(k => k.kind === 'spec' && k.file === 'removals.test.ts')).toBe(true)
  // the desk and the thread are alive: the heartbeat, the pane after a late load
  expect(checksOf('pane-late-load').some(k => k.kind === 'spec' && k.file === 'modguard.test.ts')).toBe(true)
})
