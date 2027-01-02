# Maintainer guide

*[Version française](maintaining.fr.md)*

How this repository is laid out, tested, kept clean and released. For user-facing behavior and data sources, see
[docs/details.md](details.md); for `conso-tokens` internals and npm releases, see
[docs/dashboard/ARCHITECTURE.md](dashboard/ARCHITECTURE.md) and [docs/dashboard/RELEASING.md](dashboard/RELEASING.md).

## Repository layout

```text
plugin/                       # Everything installed by Claude Desktop / Code and Antigravity
  .claude-plugin/plugin.json  # Claude manifest (version must match Antigravity)
  .antigravity-plugin/        # Antigravity manifest
  hooks.json, mcp_config.json # Antigravity root wiring
  core/                       # Shared pure logic, zero I/O (gauge colors, config, texts, dashboard paths)
  claude/                     # Claude Desktop mod (.ts / .tsx)
  antigravity/                # Antigravity MCP App, hooks, CLI statusLine, /sonar skill
  dashboard/                  # Bundled conso-tokens pipeline (also published standalone to npm)
test/                         # All tests live outside plugin/ so installs stay lean
  sonar/                      # Node tests for plugin/core/ and plugin/antigravity/
  claude/                     # Claude mod tests (sonar.test.tsx)
  run-claude.mjs              # Mounts test/claude/sonar.test.tsx into a temp copy of plugin/
  dashboard/                  # conso-tokens test suite (unit, DOM, server, style ratchet, npm pack)
  browser/                    # Dashboard in a real browser (own package.json: playwright-core, exact version)
docs/                         # Bilingual docs and screenshots (outside plugin/)
  dashboard/                  # conso-tokens architecture, releasing guide and PNG screenshots
.claude-plugin/               # Claude marketplace entry pointing at ./plugin
```

### Hard boundaries for `plugin/`

- **Never add** `skills/`, `hooks/hooks.json`, or `bin/` directly at `plugin/`: Claude auto-loads the first two (which
  would leak Antigravity's skill tokens into every Claude session), and `claude.ai` refuses plugins with a top-level
  `bin/`.
- **Keep tests, plans, and screenshots out of `plugin/`**: both marketplaces install the whole `plugin/` directory.
- **Public repo**: never commit personal data, local paths, tokens, `config.local.json`, or logs.

## Running tests and validators

```sh
# 1. Shared core + Antigravity unit/integration tests (test/sonar/)
npm test

# 2. Claude mod tests (test/claude/sonar.test.tsx mounted into a temp copy of plugin/)
npm run test:claude

# 3. Plugin manifest validators (target plugin/ directly)
claude plugin validate ./plugin
agy plugin validate plugin --strict

# 4. Bundled conso-tokens dashboard suite (test/dashboard/)
npm --prefix plugin/dashboard test

# 5. Dashboard in a real browser (test/browser/), with the Chrome of this computer
npm --prefix test/browser ci --ignore-scripts   # once
npm --prefix test/browser test
```

### Dashboard in a real browser (`test/browser/`)

The page tests of `test/dashboard/` use a minimal DOM: no style sheet, no click on what is really on top, no `file://`.
`test/browser/` opens the real page both ways, as a local file (what sonar does) and through `serve`.

- **Figures are worked out by hand** from `small-data.mjs`, in comments next to them. If the page shows something else, find
  out which one is wrong; never copy what the page shows.
- **Open the page with `visit()`**: the test then also fails on a console error or warning, a failed `console.assert`, a
  script error, a WebSocket, or a request that leaves the page's own folder or server (blocked, so nothing reaches the
  Internet).
- A test that adds replies or changes a saved setting prepares its own data folder: the one of the other tests never
  changes.
- Test files run at the same time, each with its own browser and data folder (`shared.mjs`).
- CI uses the Chromium that goes with the locked `playwright-core` (`SONAR_TEST_BROWSER=bundled`), and decides. To update
  it, change the exact version in `package.json` and the lock file, in a PR of its own.
- It is never installed by `publish-dashboard.yml`, and nothing of it is shipped.

### Tradeoff: `npm run test:claude` vs `claude plugin test`

`claude plugin test <dir>` only discovers `*.test.tsx` files inside `<dir>`. Because `test/claude/sonar.test.tsx` is
kept outside `plugin/` to avoid shipping test files to users, running `claude plugin test ./plugin` directly finds zero
tests. Use `npm run test:claude` instead — [test/run-claude.mjs](../test/run-claude.mjs) copies `plugin/` (skipping
local `node_modules`, `.DS_Store`, generated types, and the dashboard's personal data) plus `sonar.test.tsx` into a temporary directory, runs
`claude plugin test`, forwards extra CLI flags and the exit code, and deletes the temporary folder in `finally`.
`claude plugin validate ./plugin` still targets `./plugin` directly.

### Running dashboard consistency checks (`checks.test.mjs`)

`test/dashboard/lib/checks.test.mjs` skips real-data checks unless exported data exist. To run the full suite the
same way CI does, on the same data, without writing anything inside the repository:

```sh
(
  set -e
  # These lead to real logs or change what is read, whatever the home folder is
  unset CLAUDE_CONFIG_DIR SONAR_DATA_DIR SONAR_AGY_QUOTA_LOG CONSO_TOKENS_ANTIGRAVITY CONSO_TOKENS_SONAR
  SIMULATED_HOME="$(mktemp -d)"
  trap 'rm -rf "$SIMULATED_HOME"' EXIT
  node test/dashboard/simulated-data/prepare.mjs "$SIMULATED_HOME"
  export HOME="$SIMULATED_HOME" USERPROFILE="$SIMULATED_HOME" CONSO_TOKENS_DIR="$SIMULATED_HOME/.conso-tokens"
  npm --prefix plugin/dashboard test
  # For screenshots, add here: node plugin/dashboard/cli.mjs serve --no-open
)
```

`prepare.mjs` freezes the clock, so the data and the results are the same every day. For screenshots, add
`--now today` after the folder: the data then ends today.

## Engineering rules and invariants

- **Shared pure code**: put shared logic with zero I/O in `plugin/core/`, one file per topic. Gauge colors live in
  `plugin/core/gauge.mjs` and nowhere else; shared dashboard path/opener rules live in `plugin/core/dashboard.mjs`.
- **Privacy and zero-token budget**: never store, log, or return conversation content. In Antigravity, the model-visible
  tool sheet (`sonar_open`) plus the `/sonar` skill header must stay within the length cap enforced in
  `test/sonar/mcp-server.test.mjs`.
- **Documentation comments**: JSDoc with brace types (`@param {number} x`) in `.mjs`, TSDoc without brace types in
  `.ts`/`.tsx`. Never put the sequence `*/` inside a `/** */` block (it breaks the loader parse).
- **Dashboard conventions (`plugin/dashboard/` & `test/dashboard/`)**:
  - Code, comments, and CLI output are in **English** (legacy French CLI/config aliases remain accepted, the page UI
    stays bilingual FR/EN, and on-disk data/archive/export filenames and JSON schemas stay unchanged).
  - Line length is enforced by the 120-character ratchet in `test/dashboard/style.test.mjs` (lower a ceiling in `CEILINGS`
    whenever you shorten lines).
  - Any new runtime module in `plugin/dashboard/lib/` or `page/` must be added to `files` in
    `plugin/dashboard/package.json` (and `STATIC_ASSETS` in `lib/server.mjs` for `page/` files).
    `test/dashboard/package.test.mjs` catches missing entries.
  - Because `plugin/dashboard/README.md` is also published to npmjs.com, screenshots in `plugin/dashboard/README.md` and
    `docs/dashboard/README.fr.md` must use absolute raw GitHub URLs pointing to `docs/dashboard/`, not relative `../../`
    paths (`README.fr.md` lives in `docs/dashboard/` outside `plugin/` since npmjs.com only renders `README.md`).
- **Bilingual docs**: `README`, `plugin/README`, `docs/details`, and `docs/maintaining` exist in English and French —
  always update both together.

## CI workflows

| Workflow | Triggers | What it checks |
|---|---|---|
| [.github/workflows/tests.yml](../.github/workflows/tests.yml) | Every PR and push to `main` | `npm test` on Ubuntu + Windows (Node 22) and `npm run test:claude` on Ubuntu + Windows with pinned `@anthropic-ai/claude-code` |
| [.github/workflows/dashboard.yml](../.github/workflows/dashboard.yml) | PR / push to `main` touching the dashboard, its tests, the sonar files they depend on, `.gitattributes`, `.gitignore` or its workflows | Generates simulated data in temp (frozen clock), runs `npm --prefix plugin/dashboard test` with the variables that lead to real logs set to a broken profile on Ubuntu + Windows (Node 22 / 24 / 26), checks git working tree stays clean |
| [.github/workflows/browser.yml](../.github/workflows/browser.yml) | PR / push to `main` touching the dashboard or `test/browser/` | Dashboard in the locked Chromium, on Ubuntu |
| [.github/workflows/publish-dashboard.yml](../.github/workflows/publish-dashboard.yml) | Push of tag `conso-tokens-v*` | Verifies tag matches `plugin/dashboard/package.json`, runs dashboard tests on simulated data, publishes `conso-tokens` to npm via trusted publishing |

The GitHub ruleset `protect-main` requires the four `tests.yml` status checks before merging; `dashboard.yml` and `browser.yml` are path-filtered so they are not listed in the ruleset, but must also be green whenever a PR triggers it.

Every `uses:` must be pinned to a full 40-character commit SHA, with the version in a comment
(`uses: actions/checkout@<sha> # vX.Y.Z`): a repository setting makes any workflow that uses a plain tag or branch fail.
Dependabot updates the SHA and the comment together.

## Branching and releasing

One branch and one pull request per change; never force-push `main` or move a published tag.

GitHub releases are **immutable**: once published, the tag and attached files are locked, and the tag name cannot be
reused even if the release is deleted. Only the title and the notes stay editable. To attach files, create the release as
a draft, add them, then publish. A bad release is fixed by a new version, never by redoing the same one. Releases
published before 2027-01-02 are not locked.

### Releasing Sonar (`vX.Y.Z`)

1. Bump `"version"` to `X.Y.Z` in **both** `plugin/.claude-plugin/plugin.json` and
   `plugin/.antigravity-plugin/plugin.json` (`test/sonar/mcp-server.test.mjs` checks that they match).
2. Update bilingual docs (`README*.md`, `plugin/README*.md`, `docs/details*.md`) if user-facing behavior changed.
3. Merge the PR once all CI checks pass (`tests.yml` and, if touched, `dashboard.yml` and `browser.yml`).
4. Create a GitHub release tagged `vX.Y.Z` on the merge commit.

### Releasing standalone `conso-tokens` (`conso-tokens-vX.Y.Z`)

`plugin/dashboard/` keeps its own semver version in `plugin/dashboard/package.json` and changelog in
`plugin/dashboard/CHANGELOG.md`. Follow the full checklist in [docs/dashboard/RELEASING.md](dashboard/RELEASING.md):
bump version + changelog in a PR, merge, then tag `conso-tokens-vX.Y.Z` and let `publish-dashboard.yml` publish to npm
with provenance (never run `npm publish` from a local PC).
