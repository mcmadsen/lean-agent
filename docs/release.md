# Release process

Features the user relies on kept failing in new releases (the MCP servers in a thread among them), because the mod's specs run against a fake host and a release was a dozen changes at once. A release is now checked by a script and reviewed against a list of what must keep working.

## In short

1. Work on a branch per fix. Keep a release small: the script warns above 15 commits or 5 new config keys since the previous tag ("big release: split it or list the capability checks you ran by hand").
2. Write the CHANGELOG section for the version (`## 1.0.N`, with `### Added`, `### Changed` and `### Fixed ...` parts, none empty) and bump the version in the four places: `plugins/lean-agent/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `VERSION` in `hooks/pane.tsx`, the version regex in `hooks/pane.test.tsx`.
3. Run the checks: `claude plugin test plugins/lean-agent`, the four shell specs (`hooks/skills-contract.test.sh`, `opener/open-desk.test.sh`, `hooks/rules-loaded.test.sh`, `hooks/githooks.test.sh`) and `node scripts/release-check.mjs`.
4. Do the capability review below, and put its result in the release notes.
5. Tag, push, release (the workflow `tests` creates the GitHub release).

## `node scripts/release-check.mjs`

Plain Node, no model call, changes nothing; exit 1 when any item fails. The CI plugin job runs it as one step (`--base` and `--skip <id,id>` exist for a local run: `--skip plugin-validate` when `claude` is not installed).

| Item | Fails when |
|---|---|
| `versions` | the version differs between `plugin.json`, `marketplace.json`, `VERSION` in `hooks/pane.tsx` and the version regex of `hooks/pane.test.tsx` |
| `changelog` | no `## <version>` section, no `###` part, an empty part, or no part named Added / Changed / Fixed / Removed |
| `readme-size` | `README.md` is over the cap `hooks/skills-contract.test.sh` enforces (the front page stays small; long text goes to `docs/`) |
| `doc-links` | a relative link of `README.md` or `docs/` does not resolve (`scripts/check-doc-links.mjs`) |
| `config-table` | a config key is read but not in the registry, or `docs/config.md` drifts (`scripts/config-table.mjs --check`) |
| `plugin-validate` | `claude plugin validate plugins/lean-agent` prints any warning but the known icon one (type warnings fail; do not delete `plugins/lean-agent/types`) |
| `privacy` | a line the release adds (the diff against the previous tag, new files and commit messages) matches `scripts/privacy-patterns.txt` or your own `~/.lean-agent/privacy-local.txt` |
| `identity` | a commit since the previous tag has another author or committer than the allowed one, or a trailer (`Co-Authored-By`, `Claude-Session`, `Generated with`) |
| `capabilities` | `node scripts/capabilities.mjs` fails (see [capabilities.md](capabilities.md)) |
| `removed-caps` | a capability that was in the registry at the previous tag is gone and the CHANGELOG does not say `Removed capability: <id>` (or `Renamed capability: <id>`) |

The previous tag is the newest `v*` tag that is an ancestor of `HEAD` and not this version's own (as the release workflow finds it). Without one (a shallow clone) the diff-based items print `WARN ... NOT compared` (not a failure); the CI step fetches the tags first. Merge commits are not checked for identity, and a committer `GitHub <noreply@github.com>` (a merge done on github.com) is accepted; the author must always be the allowed one.

### The privacy rules

`scripts/privacy-patterns.txt` is committed and generic: absolute `/Users/<name>` and `/home/<name>` paths (made-up names such as `jdoe` and `alice` are allowed), emails other than a `noreply` address, an Azure DevOps organisation or a GitHub repository that is not the project's or an example, tokens, private keys. Real names (a company, a person, a project) and real ids (a thread, a PR, a work item number) never go into the repository, so they cannot be in that file: put them one per line in `~/.lean-agent/privacy-local.txt` (a plain word or phrase, or `re:<regex>`; never committed). A hit of such a local rule is reported by file and line only, never by its text.

## The capability review (once per release)

The registry ([capabilities.md](capabilities.md)) lists what the user relies on. The script prints, after its table, the capabilities that have an owner file in this release's diff, each with its checks. For each changed area, write down in the release notes:

- the capabilities touched (the ids the script printed, and any it could not see: a changed env switch, deny rule or deferral is a **removal**, declared in `hooks/removals.ts`, and the capability it costs is touched),
- for each: the checks that ran (the spec names and selftest ids are in the registry; `claude plugin test` runs the specs, `node plugins/lean-agent/scripts/selftest.mjs` runs the selftest against the real engine) and the result,
- for each `manual` check of a touched capability: that it was done, and what was seen (a thread reaching a connector is the example: no spec can prove it).

A release that lists none for an area it changed is not reviewed. A capability that has to go is removed on purpose: lower `capabilities.floor.json` and write `Removed capability: <id>` and the reason in the CHANGELOG.

## When the release is big

More than 15 commits or 5 new config keys since the previous tag prints `WARN big release`. It does not fail. Either split the release, or list the capability checks you ran by hand next to the capability review: with a dozen changes in one release, the specs that run against a fake host are not enough.
