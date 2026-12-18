# Development

Notes for contributors. The test commands are also in the [README](../README.md#development); the design notes are in [design-1.0.md](design-1.0.md). Index of all docs: [README.md](README.md).

## Tests

```sh
claude plugin validate plugins/lean-agent
sh plugins/lean-agent/opener/open-desk.test.sh   # opener, with a fake pgrep and claude
sh plugins/lean-agent/hooks/rules-loaded.test.sh
sh plugins/lean-agent/hooks/githooks.test.sh   # hook wrappers (private check + chaining), real git in temp repos
sh plugins/lean-agent/hooks/skills-contract.test.sh   # what the skills promise, the settings registry, the README size, the doc links
claude plugin test plugins/lean-agent            # mod specs (*.test.ts, *.test.tsx); no sign-in needed
```

## The README stays small, long text goes to docs/

The plugin validator renders at most 262144 bytes of `README.md` for the plugin's directory listing, and a README is read by people who want to know what lean-agent is and how to install it. So the README is the front page (what it is, concepts, install and update, use, skills, workers, privacy rules, where is what, development) and stays well below 120 KB (it is about 45 KB). **When you document a feature, write it into the docs/ page of its topic (or a new page, listed in [README.md](README.md) and in the README's "Where is what" table), and put at most one or two sentences and a link into the README.** `hooks/skills-contract.test.sh` fails with "move it to docs/" when `README.md` grows past 122880 bytes (120 KB).

`node scripts/readme-sizes.mjs [file] [--sort] [--level N]` prints the bytes of every section of a Markdown file (default README.md), to see what is big.

**The type-check size limit.** `claude plugin validate` stops type-checking the mod (a warning "its TypeScript files come to more than 8388608 bytes", and no TS errors are reported any more) when the files of its TypeScript program pass 8 MiB. Measured at 1.0.59, what counts is every `.ts` / `.tsx` under `plugins/lean-agent`, every `.d.mts`, and every `.mjs` a TypeScript file (a spec too) imports, even one with a `.d.mts` beside it. A script under `plugins/lean-agent/scripts` that no `.ts` file imports (a CLI such as `scripts/ado.mjs`) does not count; its pure core does as soon as a spec imports it. Dynamic `import()` and `.json` imports are not allowed in a hooks module or a spec, so there is no way around it: keep imported cores compact, and check the margin with `claude plugin validate plugins/lean-agent` (no size warning) before a release. `hooks/capabilitydata.ts` is generated as compact rows for the same reason.

## Links between the docs

Links between README.md and docs/ are relative, so they work on GitHub, in a clone and in the plugin listing. `node scripts/check-doc-links.mjs` checks that every relative link of `README.md` and `docs/**/*.md` points to an existing file and, with an `#anchor`, to an existing heading; `hooks/skills-contract.test.sh` runs it, so a broken link is a failing spec. Link a page by its file name; when you rename a page or a heading, run the check and fix what it lists (the table "Where the old README sections went" in [README.md](README.md) holds old section names too).

## The settings table

The settings table in [config.md](config.md) is generated from the registry `plugins/lean-agent/hooks/configkeys.ts` between the `config-table` markers: `node scripts/config-table.mjs --write` regenerates it, `node scripts/config-table.mjs --check` (run by `hooks/skills-contract.test.sh`) fails when the hooks read a config key the registry lacks, an entry has no one-line description, or the table in `docs/config.md` differs from the registry. Add the key to the registry when you add a reader.
