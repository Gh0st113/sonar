# AGENTS.md — sonar

Short map for coding agents (Claude Code, Codex, Gemini, others). User docs: `README.md` / `README.fr.md`;
full behaviour, data sources and edge cases: `docs/details.md` / `docs/details.fr.md`.

- **What it is**: a Claude Desktop mod (Code tab) that shows usage limits, cache state, session cost and git branch.
  It uses no tokens: it only reads figures Claude Code already has.
- **Layout**: `claude/` is the Claude Desktop plugin (`hooks/`, `test/`, `claude/.claude-plugin/plugin.json`; `claude/types/index.d.ts` is
  tracked by git, while `claude/.claude-plugin/types/` is written by the app at load time and ignored by git);
  `antigravity/` is the Antigravity plugin (MCP App in `bin/mcp-server.mjs` + `ui/app.js` and `ui/styles.css`, no build, hooks in `hooks.json` + `bin/hook.mjs`,
  CLI `statusLine` in `bin/statusline.mjs`, `/sonar` skill in `skills/sonar/SKILL.md`, self-contained `lib/logique.mjs` kept in parity with `claude/hooks/logique.mjs`);
  `.claude-plugin/` is the Claude marketplace entry; `docs/` holds the details and screenshots.
- **Tests**: `node --test claude/test/logique.test.mjs antigravity/test/antigravity.test.mjs` (same suites as CI, `.github/workflows/tests.yml`); `agy plugin validate antigravity --strict`.
- **Bilingual docs**: README and docs exist in English and French: change both together.
- **Workflow**: one branch and one pull request per change; one GitHub release per merged version.
- **Public repository**: never commit personal data, local paths, tokens or logs.
