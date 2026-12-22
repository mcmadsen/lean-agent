import type { Host } from './state'
import { countFs, tracked } from './slowphase'

type Run = (argv: readonly string[], init?: any) => Promise<any>

// Every process the mod runs has a folder that exists. `$.process.run` defaults its cwd to the SESSION's folder, and a thread that cd'ed
// into a worktree that was removed (or whose folder vanished) makes EVERY spawn fail before the command starts ("posix_spawn 'mkdir'
// ENOENT": Node names the command, not the folder). So: no cwd given = the user's home; a cwd that was given (a repo, a thread folder)
// runs as it did, and when that spawn is refused with ENOENT the folder is looked at: gone = the call REJECTS with "folder <x> is gone"
// (a rejection, as the spawn error was, so every caller's catch and `.catch(() => null)` still reads it as "could not run", never as a
// command's own exit code), anything else is rethrown as it was.
export function safeRun(run: Run, home: () => Promise<string | undefined>, exists: (p: string) => Promise<boolean>): Run {
  return async (argv, init) => {
    const cwd = init?.cwd
    if (typeof cwd === 'string' && cwd) {
      try {
        return await run(argv, init)
      } catch (e) {
        const gone = /ENOENT/.test(String((e as Error)?.message ?? e)) && !(await Promise.resolve().then(() => exists(cwd)).catch(() => true))
        if (gone) throw new Error(`folder ${cwd} is gone`)
        throw e
      }
    }
    const h = await home().catch(() => undefined)
    return run(argv, h ? { ...init, cwd: h } : init)
  }
}

// $ is only ever spelled $.noun.event(...): the helpers get this thin host instead of $ itself
// (1.0.43) the label of a process in the slow log's "phase": the first two words only, and only when they are plain words (an argument may be a prompt)
const word = (s: unknown): string => (typeof s === 'string' && /^[\w.-]{1,24}$/.test(s) ? s : '')
const labelOf = (argv: readonly string[]): string => `process ${[word(argv[0]), word(argv[1])].filter(Boolean).join(' ')}`.trim()

export function hostOf($: any): Host {
  return {
    fs: {
      read: (p: string) => (countFs(), $.fs.read(p)),
      write: (p: string, t: string) => (countFs(), $.fs.write(p, t)),
      exists: (p: string) => (countFs(), $.fs.exists(p)),
      list: (p?: string) => (countFs(), $.fs.list(p)),
      stat: (p: string, o?: { resolve?: boolean }) => (countFs(), $.fs.stat(p, o?.resolve ? { resolve: true } : undefined)),
    },
    process: {
      run: safeRun(
        (argv, init) => tracked(labelOf(argv), Promise.resolve($.process.run(argv, init))),
        () => $.env.get('HOME'),
        (p: string) => $.fs.exists(p),
      ),
    },
    // each name the mod reads, as a literal (the engine wants literals); 1.0.59: every name used to answer HOME
    env: { get: (n: string) => (n === 'PATH' ? $.env.get('PATH') : n === 'LANG' ? $.env.get('LANG') : n === 'TZ' ? $.env.get('TZ') : n === 'OS' ? $.env.get('OS') : n === 'HOME' ? $.env.get('HOME') : Promise.resolve(undefined)) },
    clock: { now: () => $.clock.now() }, // no sleep here on purpose: a wait on a tool / hook path is a process (pause.ts); skills-contract.test.sh guards it
    store: { get: (k: string) => $.store.get(k), set: (k: string, v: unknown) => $.store.set(k, v), add: async (k: string, v: unknown) => (await $.store.set(k, v, { ifVersion: 0 }))?.isSet === true, del: async (k: string) => void (await $.store.delete(k)) },
    ui: { open: (pane: { id: string; title?: string }) => $.ui.open(pane) }, // only openThreadPane / openNewThread use it
  }
}
