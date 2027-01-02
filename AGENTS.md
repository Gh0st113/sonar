# AGENTS.md — sonar

Short map for coding agents (Claude Code, Codex, Gemini, others). User docs: `README.md` / `README.fr.md`;
full behaviour, data sources and edge cases: `docs/details.md` / `docs/details.fr.md`;
maintainer and release guide: `docs/maintaining.md` / `docs/maintaining.fr.md`.

- **What it is**: two plugins, a Claude plugin (Claude Desktop Code tab and Claude Code CLI) and an Antigravity plugin (Desktop and `agy` CLI), that show usage limits,
  cache state, session cost and git branch. During normal sessions they only read figures the host already has: no model call. The Antigravity
  plugin adds a short fixed text (tool sheet, skill header) to each request: keep it short, a test checks its length.
  `plugin/dashboard/` bundles the `conso-tokens` dashboard (own `package.json` for standalone npm releases and `AGENTS.md`; tests live in `test/dashboard/` and screenshots/architecture docs in `docs/dashboard/`, outside `plugin/`): `export.mjs` emits both `export/*.json` (for `conso-tokens serve`) and a single self-contained `dashboard.html` opened directly by `/sonar dashboard`
  or the **Dashboard** button in both apps (requires Node.js 22+). Both apps refresh its data in the background after an answer (`cli.mjs update --sonar --auto`), even before the first opening; the browser only opens on demand. Settings `dashboardAuto` (on/off) and `dashboardEveryMin` (interval) tune it.
- **Layout**: `plugin/` is what users install, for both apps. `plugin/core/` is the logic they share, one file per topic, with no I/O; the gauge colours are in `gauge.mjs`, nowhere else.
  Claude Desktop reads `plugin/.claude-plugin/plugin.json` and `plugin/claude/` (`hooks.json`, `register.tsx` (events),
  `state.ts` (settings, texts, account), `session-cache.ts` (session log restored at start), `dashboard.ts` (bundled dashboard runner),
  `draw.tsx` (display), `session-log.mjs`, `quota-log.mjs`, `types.d.ts`, `mjs.d.ts`);
  `plugin/.claude-plugin/types/` is written by the app at load time and ignored by git.
  Antigravity reads `plugin/.antigravity-plugin/plugin.json`, `plugin/hooks.json` and `plugin/mcp_config.json` (at the plugin root, nowhere else), and `plugin/antigravity/`
  (MCP App in `bin/mcp-server.mjs` + `ui/app.js` and `ui/styles.css`, no build, hooks in `bin/hook.mjs`, CLI `statusLine` in `bin/statusline.mjs`, `lib/dashboard.mjs` (bundled dashboard runner), `/sonar` skill in `skills/sonar/SKILL.md`).
  `plugin/dashboard/` holds the bundled `conso-tokens` pipeline (`cli.mjs`, `aggregate.mjs`, `export.mjs`, `lib/bundle.mjs`, `page/`).
  `.claude-plugin/` is the Claude marketplace entry; `docs/` holds the details and screenshots.
- **Never add** `skills/`, `hooks/hooks.json` or `bin/` directly in `plugin/`: Claude loads the first two by itself, and Antigravity's skill would cost tokens in every Claude session; claude.ai refuses a plugin with a `bin/` there.
- **Tests** (`test/sonar/`, `test/claude/`, `test/dashboard/`, and `test/browser/` — none inside `plugin/`): `npm test` and `npm run test:claude` (CI runs both, `.github/workflows/tests.yml`; raw `claude plugin test plugin` finds no tests because `test/claude/sonar.test.tsx` is kept outside `plugin/` and mounted in a temp copy by `test/run-claude.mjs`); `claude plugin validate plugin` (still targets `plugin/` directly); `agy plugin validate plugin --strict`; dashboard suite via `npm --prefix plugin/dashboard test` (`.github/workflows/dashboard.yml`); dashboard in a real browser via `npm --prefix test/browser test` (`.github/workflows/browser.yml`, setup in `docs/maintaining.md`).
- **Version**: Sonar's version lives in `plugin/.claude-plugin/plugin.json` and `plugin/.antigravity-plugin/plugin.json` (a test checks that they match); `plugin/dashboard/package.json` carries the standalone `conso-tokens` npm package version (`conso-tokens-v*` tags).
- **Bilingual docs**: README, `plugin/README` and docs exist in English and French: change both together.
- **Documentation comments**: follow the file type — JSDoc in `.mjs` (brace types: `@param {number} x`), TSDoc in `.ts`/`.tsx`
  (no brace types, the signature carries them; short summary, longer explanations under `@remarks`). A technical doc comment on a
  module-level declaration is a `/** */` block, exported or not; section banners, group comments and comments inside function
  bodies stay `//`. Void functions get no `@returns`. Never write the sequence `*/` inside a `/** */` block: it closes the
  comment early and breaks the loader parse.
- **Workflow**: one branch and one pull request per change; one GitHub release per merged version.
- **Releases are immutable**: once published, a release's tag and files can never change, and its tag name cannot be reused. Fix a bad release with a new version number.
- **GitHub Actions**: pin every `uses:` to a full 40-character commit SHA, with the version in a comment (`# vX.Y.Z`). A plain tag makes the workflow fail.
- **Public repository**: never commit personal data, local paths, tokens or logs.
