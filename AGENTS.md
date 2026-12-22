# AGENTS.md — sonar

Short map for coding agents (Claude Code, Codex, Gemini, others). User docs: `README.md` / `README.fr.md`;
full behaviour, data sources and edge cases: `docs/details.md` / `docs/details.fr.md`.

- **What it is**: two plugins, a Claude Desktop mod (Code tab) and an Antigravity plugin (Desktop and `agy` CLI), that show usage limits,
  cache state, session cost and git branch. They only read figures the host already has: no model call. The Antigravity
  plugin adds a short fixed text (tool sheet, skill header) to each request: keep it short, a test checks its length.
- **Layout**: `claude/` is the Claude Desktop plugin (`hooks/`, `test/`, `claude/.claude-plugin/plugin.json`; `claude/types/index.d.ts` is
  tracked by git, while `claude/.claude-plugin/types/` is written by the app at load time and ignored by git);
  `antigravity/` is the Antigravity plugin (MCP App in `bin/mcp-server.mjs` + `ui/app.js` and `ui/styles.css`, no build, hooks in `hooks.json` + `bin/hook.mjs`,
  CLI `statusLine` in `bin/statusline.mjs`, `/sonar` skill in `skills/sonar/SKILL.md`, self-contained `lib/logique.mjs` kept in parity with `claude/hooks/logique.mjs`);
  `.claude-plugin/` is the Claude marketplace entry; `docs/` holds the details and screenshots.
- **Tests**: `npm test` and `claude plugin test claude` (CI runs both, `.github/workflows/tests.yml`); `claude plugin validate claude`; `agy plugin validate antigravity --strict`.
- **Version**: `claude/.claude-plugin/plugin.json` and `antigravity/plugin.json`, nowhere else; a test checks that they match.
- **Bilingual docs**: README, `antigravity/README` and docs exist in English and French: change both together.
- **Workflow**: one branch and one pull request per change; one GitHub release per merged version.
- **Public repository**: never commit personal data, local paths, tokens or logs.
