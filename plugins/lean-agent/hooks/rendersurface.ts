// Which surface a ui.render hook of this mod may draw for. The engine refuses a tree for a component the surface does not raise
// ("ui_render failed (BesidePrompt): surface must be desktop, mobile or vscode", seen in the app log of a warm-up session, which has no
// real surface yet). This mod draws ONE component, `Pane` (raised on every attached surface, the terminal too), and no BesidePrompt, AbovePrompt or
// any other: every hook of it returns next(e) untouched unless the event names a surface the engine knows.
// If a component is ever added that is not raised on the terminal, give it APP_SURFACES (desktop, mobile, vscode) and add it to
// rendersurface.test.ts, which also fails when a hook names a component that is not listed there.
export const KNOWN_SURFACES: readonly string[] = ['terminal', 'desktop', 'mobile', 'vscode']
export const APP_SURFACES: readonly string[] = ['desktop', 'mobile', 'vscode']
/** the components this mod draws, and the surfaces each is drawn for */
export const RENDER_COMPONENTS: Readonly<Record<string, readonly string[]>> = { Pane: KNOWN_SURFACES }

/** may a hook draw `component` for this ui.render event? (false = return next(e), draw nothing) */
export function mayRender(e: unknown, component = 'Pane'): boolean {
  const s = (e as { surface?: unknown } | null | undefined)?.surface
  return typeof s === 'string' && (RENDER_COMPONENTS[component] ?? []).includes(s)
}
