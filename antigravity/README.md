# Sonar for Antigravity

Usage limits pace (5h & weekly), prompt cache state, git branch, and session cost for **Antigravity Desktop** and **Antigravity CLI (`agy`)** — using **zero model tokens**.

## Features

- **Side Pane & Global Sidebar (MCP App)**: Open **Sonar** from the Side Pane `+` menu, the left sidebar, or by running `/sonar`. Displays sonar's two-tone pace bars for both **Gemini** and **Claude/GPT** pools, prompt cache countdown, git branch (highlighting protected branches), session tokens/cost, optional quota history sparkline, and live settings. Refreshes locally with zero tokens.
- **Lifecycle Hooks (`hooks.json`)**: Automatically tracks active sessions (`transcript.jsonl`, workspace `cwd`, model) across `SessionStart`, `PostInvocation`, and `Stop`, and logs quota changes to `~/.gemini/sonar/quota-log.jsonl` when enabled.
- **CLI Status Line (`agy`)**: Add `bin/statusline.mjs` to `~/.gemini/antigravity-cli/settings.json` for a live ANSI footer (and optional pace-gauge banner) below the `agy` prompt.

## CLI `statusLine` setup

In `~/.gemini/antigravity-cli/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/sonar/bin/statusline.mjs",
    "stack_with_default": true
  }
}
```

## `/sonar` commands (English or French)

- `/sonar` — open/refresh the Sonar Side Pane and show a plain-text summary
- `/sonar banner` / `/sonar banner off` (`bandeau` / `bandeau off`) — toggle the pace-gauge banner in CLI `statusLine`
- `/sonar ttl 5m` / `1h` / `auto` — force or infer prompt cache lifetime
- `/sonar hide` / `show` (`masquer` / `afficher`) — hide or show CLI `statusLine`
- `/sonar lang auto|en|fr` — set display language
- `/sonar clock auto|24h|12h` — set clock format
- `/sonar log on|off` (`journal on|off`) — enable/disable JSONL quota logging (`conso-tokens` compatible)
- `/sonar refresh` (`actualiser`) — force a fresh zero-token `agy usage --json` reading
