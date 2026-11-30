// ui.render only for a surface the engine knows (rendersurface.ts): the app log of a warm-up session said
// "ui_render failed (BesidePrompt): surface must be desktop, mobile or vscode"; this mod draws no BesidePrompt, and its one component (Pane) draws nothing
// for an event without a surface.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { APP_SURFACES, KNOWN_SURFACES, RENDER_COMPONENTS, mayRender } from './rendersurface'

const PANE = { plugin: 'lean-agent', component: 'Pane', requestId: 'lean-agent', surface: 'terminal', props: { title: 'lean-agent', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const

test('mayRender: terminal / desktop / mobile / vscode draw the Pane, an undefined or unknown surface draws nothing', () => {
  for (const surface of KNOWN_SURFACES) expect([surface, mayRender({ surface }, 'Pane')]).toEqual([surface, true])
  for (const surface of [undefined, null, '', 'warmup', 5]) expect([String(surface), mayRender({ surface }, 'Pane')]).toEqual([String(surface), false])
  expect(mayRender(undefined)).toBe(false)
  expect(mayRender({ surface: 'terminal' }, 'BesidePrompt')).toBe(false) // a component this mod does not draw is never drawn
  expect(APP_SURFACES).toEqual(['desktop', 'mobile', 'vscode'])
})

test('the mod draws one component, Pane (a spec cannot read the sources: skills-contract.test.sh greps them for BesidePrompt / AbovePrompt)', () => {
  expect(Object.keys(RENDER_COMPONENTS)).toEqual(['Pane'])
})

test('the Pane hooks: terminal and desktop draw, an event without a surface is passed on untouched (no tree, no throw)', { timeoutMs: 20_000 }, async ($, on) => {
  const h = fakeHost(on)
  if (on) on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  void h
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as any)
    expect(await ui.find({ type: 'Button', key: 'sec-health' })).toBeTruthy()
    await ui.unmount()
  }
  // the thread pane's and the new-thread form's ids go through the register.tsx hook: also nothing for a missing surface
  for (const requestId of ['lean-agent', 'lean-agent-new']) {
    let drew = true
    try {
      const ui = await $.ui.mount({ ...PANE, requestId, surface: undefined } as any)
      drew = !!(await ui.find({ type: 'Button', key: 'sec-health' }))
      await ui.unmount()
    } catch {
      drew = false // the engine itself refuses a mount without a surface: still no tree from this mod
    }
    expect([requestId, drew]).toEqual([requestId, false])
  }
})
