---
name: sonar
description: >-
  Open the Sonar telemetry dashboard (5h and weekly usage pace, prompt cache state,
  git branch, session cost) or run /sonar commands (banner, banner off, ttl 5m|1h|auto,
  hide, show, lang en|fr|auto, clock 12h|24h|auto, log on|off, refresh) in English or French.
---

# Sonar

Show live usage limits pace, prompt cache warmth, git branch, and session cost using **zero** extra model reasoning.

## Procedure

1. Call the MCP tool `sonar_open` on the `sonar_telemetry` server:
   - Pass any arguments the user typed after `/sonar` in `args` (empty string if none).
   - If you know the active workspace path, pass it in `cwd` so git status reflects the current repository (any folder not opened as a workspace is ignored).
   - Calling `sonar_open` automatically opens or refreshes the **Sonar** interactive Side Pane (gauges, live auto-refresh, settings).
2. Reply concisely with the plain-text summary or confirmation returned by `sonar_open` (do not restate every gauge if the Side Pane opened; keep it short and clear).

## Supported `/sonar` arguments (English or French)

- `/sonar` — open/refresh the Sonar Side Pane and show the current summary
- `/sonar banner` / `/sonar bandeau` — enable the pace-gauge banner in CLI `statusLine`
- `/sonar banner off` / `/sonar bandeau off` — footer only in CLI `statusLine`
- `/sonar ttl 5m` | `1h` | `auto` — force the prompt cache lifetime, or let sonar infer it (`auto`, never for Gemini)
- `/sonar hide` / `/sonar show` (`masquer` / `afficher`) — hide or show CLI `statusLine`
- `/sonar lang en|fr|auto` — set display language
- `/sonar clock 12h|24h|auto` — set clock format
- `/sonar log on|off` (`journal on|off`) — enable or disable `quota-log.jsonl` (compatible with `conso-tokens`)
- `/sonar refresh` (`actualiser`) — force a fresh `agy usage --json` reading
