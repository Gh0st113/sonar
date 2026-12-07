# AGENTS.md — sonar

Short map for coding agents (Claude Code, Codex, Gemini, others). User docs: `README.md` / `README.fr.md`;
full behaviour, data sources and edge cases: `docs/details.md` / `docs/details.fr.md`.

- **What it is**: a Claude Desktop mod (Code tab) that shows usage limits, cache state, session cost and git branch.
  It uses no tokens: it only reads figures Claude Code already has.
- **Layout**: `mod/` is the plugin (`hooks/`, `test/`, `mod/.claude-plugin/plugin.json`; `mod/types/index.d.ts` is
  tracked by git, while `mod/.claude-plugin/types/` is written by the app at load time and ignored by git);
  `.claude-plugin/` is the marketplace entry; `docs/` holds the details and screenshots.
- **Tests**: `node --test mod/test/logique.test.mjs` (same command as CI, `.github/workflows/tests.yml`).
- **Bilingual docs**: README and docs exist in English and French: change both together.
- **Workflow**: one branch and one pull request per change; one GitHub release per merged version.
- **Public repository**: never commit personal data, local paths, tokens or logs.
