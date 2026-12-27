# Sonar restructure plan

Goal: one plugin folder for both apps, shared logic written once, one topic per file, and conso-tokens in the same
repository but outside the plugin.

Written on 2026-12-22 against `origin/main` at `6cab98f`. Updated on 2026-12-25 against `main` at `d80b032`, then
reordered the same day: the conso-tokens import moves from step 3 to the last step (step 7), and the steps in between
are renumbered. Updated again on 2026-12-25 against `main` at `e6946f2`: steps 1, 2 and 3 are done; step 4 is in
progress on `refactor/split-antigravity`; step 5 is not started; step 6 is partially done; step 7 is not started. Updated
again on 2026-12-26 against `main` at `ed9a533`: step 4 is done, merged in `ed9a533` (PR #108) and released as `v0.14.0`;
111 Node tests pass on `main`. Updated the same day: step 5 is done on branch `refactor/split-register` (PR #109 open,
manifests at 0.15.0); step 6 is partially done; step 7 is not started. Both `v0.13.0` and `v0.14.0` git
tags now exist. Updated again the same day: step 5 is merged in `ce63934` (PR #109) and tagged `v0.15.0`; step 6 is done
on branch `refactor/english-names` (PR #110 open, manifests at 0.16.0); step 7 is not started.

## Rules for every step

- One branch from an up-to-date `main`, one PR, merged before the next step starts.
- Each step bumps sonar's minor version in both plugin manifests in the same PR; `dashboard/` keeps its own version.
  Future labels assume execution order 3 → 4 → 5 → 6 → 7, conso-tokens last; if the order changes again, renumber
  future targets when scheduling. A version label becomes a git tag only at release.
- No behaviour change. Move code first; do not fix or improve it in the same PR. Bugs found on the way become issues.
- Moved code keeps its error handling, its validation and its tests.
- English and French docs change together.
- Before each PR, all of these pass:
  - `npm test` (109 tests at `d80b032`)
  - `claude plugin test <claude folder>` (53 tests at `d80b032`)
  - `claude plugin validate <claude folder>` with no new warning
  - `agy plugin validate <antigravity folder> --strict`
  - in step 7, when `dashboard/` changes: its own tests, on its demo data

For the remaining steps, `<claude folder>` and `<antigravity folder>` are both `plugin`.

## Target layout

```
.claude-plugin/marketplace.json   Claude marketplace entry, points to ./plugin
package.json                      private, no dependencies, only `npm test` (sonar's suites)
plugin/                           everything users install, for both apps
  .claude-plugin/                 plugin.json, icon.png
  .antigravity-plugin/            plugin.json
  README.md                       both apps: each marketplace shows this file
  hooks.json                      Antigravity only; the app reads it at the plugin root, nowhere else
  mcp_config.json                 same
  core/                           shared by both apps, no I/O
  claude/                         hooks.json, register.tsx, state.ts, draw.tsx, session-cache.ts, session-log.mjs,
                                  quota-log.mjs, types.d.ts
  antigravity/                    bin/, lib/, ui/, skills/, assets/
  test/                           one file per module
dashboard/                        conso-tokens: own package.json, version, tests and AGENTS.md; published on npm
docs/                             sonar's docs
```

Four rules for this layout:

- No `skills/` and no `hooks/hooks.json` directly in `plugin/`: Claude loads both automatically. Antigravity's skill would
  then be added to every Claude session and cost tokens.
- No `bin/` directly in `plugin/`: claude.ai refuses it. The installed-copy status-line shim used through 0.12.0 is
  removed in **0.13.0**; users migrate their settings manually as documented in step 4.
- Nothing in `plugin/` uses `dashboard/`, or the reverse: each is installed without the other. They only share the
  format of the quota log and of `sessions-index.jsonl`.
- The folder is `test/`, not `tests/`: with `tests/`, Claude's validator adds 29 type warnings.

Why the dashboard stays outside the plugin: Anthropic's directory scans only the plugin folder. Inside it, conso-tokens
would add risks to the review: it reads every session log, downloads a page from a site that is not ours, and ships a
minified file over the size limit.

## Step 1: safety net — done · v0.11.0

*Landed in `dab8f97` and merged in `9cdb442`. The original instructions are kept below as history.*

Branch `chore/safety-net`. Covers the version part of issue 78.

1. Add `package.json`: `private`, `engines.node >= 22`, and a `test` script running the two current Node suites.
2. CI: replace the two test steps with `npm test`. Add an Ubuntu job that installs a pinned Claude Code and runs
   `claude plugin test claude`. The suite needs no login (checked locally on macOS, not yet on a CI runner).
3. Version: `mcp-server.mjs` reads it from Antigravity's `plugin.json` and inserts it into the page for `ui/app.js`.
   The handshake test reads the manifest too. Add one test: both manifests have the same version.
4. Docs: `claude plugin validate mod` and `claude plugin test mod` become `claude` in `docs/details.md` and
   `docs/details.fr.md`. `AGENTS.md`: use `npm test`, and say that sonar ships two plugins.

Done when: CI runs all three suites, and changing the two manifests is enough to change the version.

## Step 2: single plugin folder — done · v0.12.0

*Landed in `947d541` and `ba0804a`, merged in `b15d8c6` and released as `v0.12.0`. The original instructions are kept
below as history; the status-line compatibility and release version below record what actually shipped.*

Branch `plugin-folder`, without a slash: `agy` refuses a GitHub address whose branch name contains one. Merge the open
sonar PRs first. Moves only; use `git mv` so history follows.

| From | To |
|---|---|
| `claude/.claude-plugin/{plugin.json,icon.png}` | `plugin/.claude-plugin/` |
| `claude/hooks/logique.mjs` | `plugin/core/logique.mjs` |
| `claude/hooks/{register.tsx,hooks.json}` | `plugin/claude/` |
| `claude/types/index.d.ts` | `plugin/claude/types.d.ts` |
| `antigravity/plugin.json` | `plugin/.antigravity-plugin/plugin.json` |
| `antigravity/{hooks.json,mcp_config.json}` | `plugin/` |
| `antigravity/{bin,lib,ui,skills,assets}` | `plugin/antigravity/` |
| `antigravity/README.md` | `plugin/README.md`, extended to cover Claude |
| `claude/test/*`, `antigravity/test/*` | `plugin/test/` |
| `antigravity/lib/logique.mjs` | deleted, with its parity test |

Then update:

- `marketplace.json` (stays at the repository root): `"source": "./plugin"`.
- Claude `plugin.json`: `"hooks": "./claude/hooks.json"`, `"types": "./claude/types.d.ts"`.
- Antigravity `plugin.json`: `"skills": "./antigravity/skills"`, `"logo": "antigravity/assets/logo.svg"`.
- `plugin/hooks.json` and `plugin/mcp_config.json`: commands point to `antigravity/bin/`.
- Old status-line path (through 0.12.0): no `plugin/bin/` was committed. `antigravity/bin/hook.mjs` wrote
  `bin/statusline.mjs` only in the installed copy, forwarding to `antigravity/bin/statusline.mjs`. The compatibility
  test covered the old path and checked that the checkout had no `plugin/bin/`. The shim and that test were removed in
  0.13.0; see the migration below.
- Tests: import paths, `REPO_ROOT`, and the test that expects the server path in `mcp_config.json`.
- `package.json`: the two test paths.
- `.gitignore`: generated types are now in `plugin/.claude-plugin/types/`; also ignore `tsconfig.json` in `plugin/`.
- Docs: both READMEs, both `docs/details` files, `AGENTS.md`, `docs/captures/captures.html`, the CI workflow. New
  Antigravity address: `https://github.com/Gh0st113/sonar/tree/main/plugin`.

Before merging, check what the trial did not cover:

- `agy plugin validate https://github.com/Gh0st113/sonar/tree/plugin-folder/plugin --strict`, then a real install from
  that address.
- The panel, the hook and the status line on Windows.
- The mod in Claude Desktop after an update from 0.10.1.

Released as **0.12.0** in `b15d8c6` (tag `v0.12.0`), not 0.11.0 as first planned: Claude users only receive the change
if the version goes up. Release notes: the new Antigravity address and the new status line path.

Already checked in a trial copy of this layout: install in both apps from a local folder with no dashboard file in the
Claude copy, the installed Antigravity server answers, both validators pass, 45 Claude tests, 91 of 92 Node tests (the
last one expects the old server path). An earlier trial, with the plugin at the repository root, also covered the update
of an existing Claude install with its settings kept.

## Step 3: split `core/` — done · v0.13.0

*Branch `refactor/split-core`; landed in `d80b032` (same tree as branch tip `673ce14`). Unlike the original move-only
rule, it also anglicised many identifiers and protocol fields and included the panel fix documented in
`plans/panel-restart-message.md`. That overlapped step 6; do not redo it. The table below records what actually landed.*

Both manifests are bumped to **0.13.0** for this step; tagged `v0.13.0` on 2026-12-26.

| File (relative to `plugin/core/`) | Current content |
|---|---|
| `texts.mjs` | `TEXTS`, `textsFor` |
| `config.mjs` | `DEFAULTS`, `SEGMENTS`, `readConfig`, `parseCommand`, `systemLocale`, `hostLanguage` |
| `format.mjs` | `clockTime`, `deadline`, `pct`, `percentText`, `formatCost`, `whole`, `isNumber`, `H` |
| `quotas.mjs` | `sortedQuotas`, `pace`, `keptQuotas`, `freshQuotas` |
| `cache.mjs` | `TTL`, `cacheState`, `inferTtl` |
| `git.mjs` | `repoNameOf`, `parseGitStatus`, `shortBranch` |
| `view.mjs` | `footerItems`, `gauges`, `toText`, separators, `FOOTER_KEYS` |
| `quota-log.mjs` | `takeReading`, `readingKey`, `isoUtc`, size limit, log paths and archive name |
| `gauge.mjs` | `PALETTE`, `COOLING_SHARE`, `gaugeColor`, `bars` |
| `../claude/session-log.mjs` | `findLastResponse`, `recordResponse`, `projectFolder`: Claude only |
| `../claude/quota-log.mjs` | `updateLog`, `appendReading`, `lastReading`: Claude only; Antigravity has its own per-pool version |

`core/gauge.mjs` owns the palette and colour rule for both apps, and the SVG bar geometry for Claude and the
Antigravity panel:

- It returns the bars only. Each app keeps its own `<svg>` tag, because size and accessibility label differ.
- The server sends the drawn bars with each gauge. `ui/app.js` uses the `palette` field it already receives.
- `ui/styles.css` gets its colour variables from the palette when the page is built.
- ANSI terminal cell geometry stays app-specific in `agy-data.mjs` for now and moves to `lib/ansi.mjs` in step 4. It
  keeps using `PALETTE` and `gaugeColor`; do not duplicate those in `ansi.mjs`.

`core/logique.mjs` and `logique.test.mjs` are deleted. Imports and tests are split by module, with no re-export-only
files.

Completion checked at `d80b032`: the palette is written once in the code (the logo, README pictures and test
expectations keep theirs), no file in `core/` serves only one app, and all current tests and validators pass.

### 0.13.0 status-line migration

This is a deliberate breaking change and an exception to the move-only rule above. The hook no longer creates the
installed-copy shim, and the regression test checks that neither a checkout nor an
installed copy gains the legacy file. Users edit only `statusLine.command` in `.gemini/antigravity-cli/settings.json`;
the exact old and new commands for Windows, Linux and macOS are in `README.md` and `README.fr.md`, step 4. Keep every
other setting unchanged. Sonar does not rewrite the settings file automatically.

`plans/test-statusline-migration.sh` automates the local check with a disposable `HOME` and real `agy plugin install`
directory updates; it passed on 2026-12-25. It covers shim creation and removal, no recreation by the hook, the expected
old-command failure, and the migrated command with its other setting preserved. Before tagging, also check GitHub/Desktop
auto-update and real `SessionStart`/`Stop` delivery for the channels you release through; the script does not cover them.

## Step 4: split Antigravity — done · v0.14.0

*Landed in `81190d3` and `db4dbd4`, merged in `ed9a533` (PR #108) on 2026-12-26 and released as `v0.14.0`. The original
instructions are kept below as history.*

*At `d80b032`, `lib/` contains only `runtime.mjs` (853 lines), `agy-data.mjs` (691 lines) and `settings.mjs`;
`antigravity.test.mjs` is one 2,658-line file.*

Branch `refactor/split-antigravity`.

| New file in `plugin/antigravity/lib/` | Content |
|---|---|
| `io.mjs` | process entry and stdin, shared `execFileAsync`, lock, JSON and atomic file helpers |
| `store.mjs` | data folder, 0.10.0 takeover, settings, state |
| `conversations.mjs` | session list and index, transcript files, active conversation |
| `git.mjs` | `getGitRepoInfo` and its cache |
| `usage.mjs` | `agy usage`: run, parse, settle, background measurement |
| `quota-log.mjs` | kept readings, log writing and history, per-pool lines |
| `transcript.mjs` | `parseAgyTranscript`, `inferAgyTtl` |
| `pricing.mjs` | price table, `estimateSessionCost`, safe external-name lookup |
| `view.mjs` | `buildSonarView`, model-group selection, cache-miss texts and token formatting |
| `ansi.mjs` | terminal colours, ANSI/plain bar geometry and status line drawing; reuse `PALETTE` and `gaugeColor` |
| `commands.mjs` | `parseAgyCommand`, `applyCommand`, help texts |
| `snapshot.mjs` | `buildLiveSnapshot` and what the panel receives |
| `settings.mjs` | unchanged |

- `store.mjs` imports the session merger and index from `conversations.mjs`; `conversations.mjs` uses `io.mjs`
  directly. The acyclic graph is `store → conversations → io`, and takeover and quota persistence keep one reentrant
  lock. Session callers pass `dataDir` explicitly; `store.mjs` has no session wrappers.
- `NoDefaultCurrentDirectoryInExePath` was set when `runtime.mjs` loaded. It is now set in `store.mjs`, which every
  program loads. It is a Windows security protection, and its test must keep passing.
- `readStdin` existed twice (hook and status line): the single copy is in `io.mjs`.
- `bin/mcp-server.mjs` keeps the tool list, the page and the protocol; one function per tool. Tool promises are awaited
  inside its `try`, so rejections still become JSON-RPC error responses.
- Split `antigravity.test.mjs` (2,658 lines at `d80b032`) into 17 topic files, with shared fixtures in
  `test/antigravity-helpers.mjs`. Core suites keep their existing `test/helpers.mjs` and its different `T0`.
- `ui/app.js` stays one file: the page is inlined with no build.

Done when: `runtime.mjs` and `agy-data.mjs` are gone, and the test count has not dropped from the `e6946f2` baseline
(110 Node tests and 53 Claude tests; the original `d80b032` baseline was 109 and 53).

Implementation on 2026-12-25 removes both old lib files and the monolithic test, and adds the topic modules, 17 topic
test files and `antigravity-helpers.mjs`. Local verification after the review fixes below: 111 Node tests, 53 Claude
tests, both validators and `git diff --check` pass; the 17 production modules have no import cycles. Regression cases
fail when their old logic is restored in a disposable copy. Merged in `ed9a533` (PR #108) on 2026-12-26 and released as
`v0.14.0`; `npm test` on `main` passes 111 Node tests.

### Review risks found and fixed on 2026-12-25

- **Quota-log validation could miss a cleared path or block unrelated settings.** Clearing a good custom path could save
  an invalid default, while the first fix then refused unrelated edits whenever the saved log was unusable. `sonarSetConfig`
  now validates effective post-patch settings only when the patch touches log settings. Tests cover both failures,
  preservation of the good path, and explicit disable.
- **A backward clock step could still show a future-dated git entry.** The freshness checks rejected it, but a non-128
  git error returned the memory entry anyway. The error fallback now rejects only records dated after `now`, preserving
  older entries as fallbacks. Tests inject `runExec` (the existing `fetchAgyUsage` pattern) and cover both paths.

## Step 5: split `register.tsx` — done · v0.15.0

*Landed in `a5f059a` (split) and `bfa3e87` (docs) on branch `refactor/split-register`, merged in `ce63934` (PR #109) on
2026-12-26 and tagged `v0.15.0`. Both manifests were bumped to **0.15.0**. 111 Node tests, 53 Claude tests, both
validators and `git diff --check` passed; every moved function verified byte-identical to the original. Reviewed with
ponytail-review: no must-fix, one comment typo fixed in `bfa3e87`. The pre-merge hand check in Claude Desktop (footer,
banner and its close button, `/sonar` panel, a resumed session) is not recorded in this plan. The table below records
what actually landed; the original instructions are kept below as history.*

| New file in `plugin/claude/` | Content |
|---|---|
| `state.ts` | `cfg`, `txt`, `configure`, `account`/`setAccount`, `KEPT_KEY`, `orUndefined`, `isTtlForced`, `homeFolder` |
| `session-cache.ts` | `restoreCache`, `readTail`, `readRecord`, `TAIL_BYTES` + its own `cache`/`ttl` atom declarations |
| `draw.tsx` | `isBannerOn`, `currentData`/`currentFooter`/`currentGauges`, `phrase`, `gaugeSvg`, `svgOf`, `block`, `setBanner`, `drawBanner`, colours, `Item`/`Ui` + its own atom declarations |
| `register.tsx` | atoms, quota readings, git, timer, `notes`, named handlers `onSessionStart`/`onTurnStep`/`onCommandRun`, events (411 lines, was 663) |

**What the loader allows (found by trial on 2026-12-26, Claude 2.1.358)** — the plan's open question is settled:

- Atoms do **not** cross files: the scan refuses `read($, atom)` when the atom is imported. Each file that reads or
  writes an atom declares its own with the same `plugin`/`key`; the state is shared by plugin + key (proven by the
  suite). `state.ts` therefore holds no atoms.
- `$` crosses files only into **function declarations**, not arrow consts; and never into a rest parameter. Shared
  helpers in `state.ts` are `function` declarations.
- Cross-file imports work with the real extension (`./state.ts`, `./draw.tsx`); `export let` live bindings work
  (`cfg`, `txt`, `account` are reassigned by `configure`/`setAccount` and readers see the current value).
- Handlers passed by reference (`on('turn.step', onTurnStep)`) are accepted; their params are typed with
  `Parameters<Hook<'event'>>[n]` / `Parameters<StreamHook<'event'>>[n]` so `claude plugin validate` typechecks clean.
- `claude plugin validate` typechecks the import graph from the hooks module (transpile-only at test time); the host
  types (`Hook`, `StreamHook`, …) come from the app, not the repo.
- **Risk to remember**: the atom declarations are duplicated across `register.tsx`, `draw.tsx` and `session-cache.ts`.
  A key renamed or typo'd in one file only silently splits the state. Every duplicated key is covered by an existing
  test that fails on a typo; any future atom must be declared in every file that reads or writes it.

Original instructions, kept as history:

*At `d80b032`, `register.tsx` is still 663 lines. Step 3 already renamed several internals; use the current names below,
not the original French ones.*

Branch `refactor/split-register`.

| New file in `plugin/claude/` | Content |
|---|---|
| `state.ts` | atoms (`usage`, `cache`, `repoState`, `model`, `ttl`, `bannerChoice`, `hidden`, `tick`), `cfg`, `txt`, `configure` |
| `session-cache.ts` | `restoreCache`, `readTail`, `readRecord` |
| `draw.tsx` | `phrase`, `block`, `gaugeSvg`, `drawBanner`, colours for the terminal |
| `register.tsx` | quota readings, git, timer, events |

Give the long handlers inside `register` (`session.start`, `turn.step`, `command.run`) their own named functions.

Check first that atoms work from a separate file: move only the atoms, then run the Claude tests and
`claude plugin validate plugin`. If they do not, keep them in `register.tsx` and pass them in.

Also check by hand in Claude Desktop: footer, banner and its close button, `/sonar` panel, a resumed session.

## Step 6: finish English names — done, PR #110 open · 0.16.0

*Landed in `96f45ec` on branch `refactor/english-names`, PR #110 opened 2026-12-26 (not merged yet). Both manifests
bumped to **0.16.0**. Owner decision on 2026-12-26: the French comments are **anglicised**, not only shortened — the
original instructions below said only "shorten", and the owner chose full anglicisation so `plugin/` matches the
already-English Antigravity half. ~470 comment lines in 25 files and ~84 test names in 12 files rewritten; no French
identifier remained outside the preserved list (step 3 had finished them). Preserved byte-identical: French UI texts,
store keys `bandeau`/`ttl`/`releve` and the `compte` field, quota-log fields, `config.json` keys, plugin options,
French `/sonar` commands and historical option names (`depot`, `cout`, `placement`, `pied`, `indice`, `ligne`); quoted
French UI text inside English comments and test names stays verbatim. Dates and version history dropped from comments
(they live in git and the issues); issue references kept. Verification: 111 Node tests, 53 Claude tests, both
validators, `git diff --check`; no behaviour change proven mechanically (every changed file byte-identical to HEAD with
comments stripped and test names normalized; backslash runs unchanged). One terminology alignment: "orange sanguin"
rendered "blood orange" everywhere. Review pass the same day (ponytail-review on `96f45ec`): findings fixed in `97aaad0`
(pushed, PR #110 updated) — stale test reference repointed, "hour only" → "time only", Mio → MiB, terms aligned with the
code (warm, log, record, hidden state, rough filter, quota log test verified against commit `e5ac87d`). Owner decisions on
the nice-to-haves: "before the plugin" everywhere (not "mod"), "rusty orange", version numbers stripped from the two
old-option test names. Checks re-run green (111 + 53 tests, both validators, `git diff --check`); still comment/test-name-only.
Known leftovers left for the owner: other "the mod" mentions (state.ts, draw.tsx, register.tsx headers), version mentions in
agy-store/mcp-server/app test files, French mock error strings, `docs/captures/` comments. The done-when below is met.
Original instructions kept as history.*

*JSDoc pass, same day, commit `b7e1f88` (pushed, PR #110 updated; owner decisions: source only — core/, claude/,
antigravity/ lib+bin, test files untouched — and full @param/@returns tags, brace types in .mjs only). 33 files,
+1064/−280, comments only (proven mechanically). Every export documented (~141), internal functions with an existing doc
comment converted, undocumented internals left alone; inline why-comments kept, verbose doc comments compacted. Two fixes
during review: isGemini's description didn't match the function (pre-existing misplacement, reworded), and a `*/`
landmine — the `claude_*` path glob inside a JSDoc block closes the comment early and broke the loader parse (all 53
Claude tests failed); reworded `claude_<id>`. Lesson recorded: never write the sequence `*/` inside a JSDoc block (globs
like `claude_*/`); a scanner for it now exists in the session scratchpad. Checks green: 111 + 53 tests, both validators,
`git diff --check`. Owner rule added same day (commit `26001b2`): void functions get no @returns tag — eight removed,
one kept (processHookPayload really returns {}, the host contract is the reason); restoreCache's side-effect note moved
into its description. Style normalized same day (commit `ef5e38e`): a technical doc comment on a module-level declaration
(exported or not) is a /** */ block; section banners, group comments and comments inside function bodies stay // —
15 // const/atom docs converted, the function-local JSDoc on widthPct reverted to //, the five register.tsx
group/section comments deliberately kept as //, types.d.ts field docs stay /** */ (properties of an interface).
TSDoc structure applied same day (commit `6f3959e`): in the .ts/.tsx files, short summary + longer explanations
under @remarks, @param/@returns unchanged — 15 blocks reworked; single-sentence descriptions (even wrapped over two
lines) keep their paragraph as the summary; .mjs files stay JSDoc with brace types.
JSDoc types in .mjs are descriptive only (no checkJs), spot-checked, not machine-verified. The whole convention now lives
in checked-in `AGENTS.md` (commit `4671422`): JSDoc/TSDoc by file type, declaration docs are /** */, void functions get no
@returns, never write `*/` inside a block. Older leftovers cleared same day (commit `18536d8`, owner decisions): "the mod" →
"the plugin" in plugin/ only (AGENTS.md/README/docs keep their wording — there "mod" distinguishes the two halves); sonar's
own version numbers stripped from comments/test names, external facts kept (agy 1.4.5, rates date, 9.8.7 fixtures, the
git.test.mjs branch-name fixture keeps "mod"); mock error strings and the mock's "(moteur)" display text anglicised
("(engine)", producer and expects switched together); docs/captures/captures.html comments anglicised, its identifiers and
fr: capture texts kept. French UI texts in test expectations remain, by design.*

Branch `refactor/english-names`. Only `plugin/`: `dashboard/` keeps its own rule (French code). Step 3 already renamed
the core exports, much of `register.tsx`, and the Antigravity panel protocol fields, including `cle`, `valeur` and
`niveau`; do not redo those. Step 5 added `state.ts`, `session-cache.ts` and `draw.tsx`: their identifiers are already
English, their French comments are in scope like the rest. Audit only what remains: other French identifiers, test names
and long French comments. Shorten comments to the reason only. Dates and version history stay in git and in the issues.

**Atom keys are declared in several files** (loader constraint, see step 5): `register.tsx`, `draw.tsx` and
`session-cache.ts` each declare the atoms they touch, with the same `plugin`/`key`. If a key is ever renamed, rename it
in every file that declares it — a key changed in one file only silently splits the state (the suite catches it on the
existing flows).

Do not rename what is saved or typed by users:

- Claude store keys `bandeau`, `ttl`, `releve`, and the `compte` field inside `releve`.
- Quota log fields, `config.json` keys, plugin options.
- French `/sonar` commands and French texts.

Done when: a search for the pre-step-3 French names finds only that preserved list and historical compatibility notes
or tests, such as the old panel-answer format.

## Step 7: bring in conso-tokens — not started · target 0.17.0

*Not started at `d80b032`. No PRs were open in either repository on 2026-12-25; recheck before importing.*

Branch `chore/import-dashboard`. Deliberately last: it depends only on step 2, but running it after steps 3 to 6
keeps the import PR free of plugin moves.

Before the import:

1. In conso-tokens, merge or close any open PRs, then stop working there.
2. Look for `closes #n` and `fixes #n` in its commit messages and check each number against sonar's current issues.
   Once on sonar's `main`, they close the sonar issue with that number. The counts and issue numbers in the original
   plan are stale; re-run this audit at import time.

Import:

1. `git fetch --no-tags https://github.com/Gh0st113/conso-tokens main`, then
   `git subtree add --prefix=dashboard FETCH_HEAD`. This keeps the history. Do not import the tags: both projects have a
   `v0.9.0`.
2. Merge the PR with a merge commit. A squash would lose the history.

Then update, in the same PR:

- `dashboard/.github/` moves to `.github/workflows/dashboard.yml` and `publish-dashboard.yml`, both run from `dashboard/`.
  The first runs only when `dashboard/` changes. Pin the actions by commit, as sonar does.
- npm releases use the tag `conso-tokens-v<version>`: change the tag filter and the check against `package.json`. Sonar
  keeps `v<version>`.
- `dashboard/package.json`: `repository` (with `"directory": "dashboard"`), `homepage` and `bugs` point to sonar. The npm
  name stays `conso-tokens`, so users change nothing.
- Docs: links between the two projects in the four READMEs and both `docs/details` files, the clone instructions,
  `dashboard/docs/RELEASING.md`. Root `AGENTS.md`: say that `dashboard/` has its own `AGENTS.md` and rules.

To do by the owner, with the Gh0st113 account:

- On npmjs.com, change the trusted publisher to `Gh0st113/sonar` and `publish-dashboard.yml`, before the first release.
- Transfer the open issues (64, 66, 122 and 130 on 2026-12-22; recheck before transferring). They get new numbers.
- After a first npm release from sonar has worked: add a line to the old README, then archive the old repository. Do not
  delete it: links and changelog comparisons point to it.

Done when: `npx conso-tokens@latest serve --demo` runs a version published from sonar, and a Claude install of the plugin
contains no dashboard file.

Already checked in a trial copy: the import keeps the history, and from `dashboard/` 418 tests pass, 2 are skipped, none
fails. Not checked: the moved workflows and npm publishing.

## After the restructure

- Issues 59, 77 and 78 are already closed; no issue work from the original list remains.

## Before submitting to the marketplaces

*Not started at `d80b032`, except that `plugin/bin/` is already absent.*

Claude directory:

- Settle the name first: "sonar" may be held as too close to SonarQube, and a renamed plugin is a new plugin for
  existing users.
- Make `plugin/README.md` say everything the plugin reads, runs and stores, including the counters of the current
  session's log, and link to a short privacy policy (still to add at `d80b032`). The policy must forbid extracting data
  from chat history: this is the main risk, and only a reviewer can settle it.
- Keep `plugin/bin/` absent (chat and Cowork refuse a plugin that has one) and remove the root `.gitattributes` (its
  rules cover file types the repository no longer has, and the portal may refuse them).
- `claude plugin validate plugin --profile directory` passes, then **Validate** in the developer portal, which has extra
  rules for mods that the command does not check.

Antigravity: complete manifest, README and logo, then Google's form. The catalogue lists Google and partner plugins, so a
personal project may not be accepted.

## Left out

- The dashboard inside the plugin, or started by it: see "Target layout".
- Code shared between `plugin/` and `dashboard/`: each is installed without the other.
- Folders for other tools, build scripts, extra translations and benchmarks: sonar supports two apps.
- TypeScript in `core/`: early Node 22 versions cannot run it directly, and the README promises Node 22.
- Two folders with a script that copies the shared files: it keeps the duplication, multiplied by the split of step 3.
