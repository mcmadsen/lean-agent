// Lets a job script import the mod's own TypeScript modules (hooks/*.ts) as they are: the mod writes its imports without an extension
// ('./state'), which node's built-in type stripping (node 22.18+, or 22.6+ with --experimental-strip-types) does not resolve by itself. This hook adds
// the extension. Registered by scripts/job.mjs before it imports a module. Nothing here is the mod's: it changes how a file is found, never what it says.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.\w+$/.test(spec) && ctx.parentURL) {
    const base = new URL(spec, ctx.parentURL)
    for (const ext of ['.ts', '.mjs']) if (existsSync(fileURLToPath(base) + ext)) return next(base.href + ext, ctx)
  }
  return next(spec, ctx)
}
