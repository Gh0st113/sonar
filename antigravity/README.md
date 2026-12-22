# Sonar for Antigravity

*[Version française](README.fr.md)*

Usage limits pace (5h and weekly), prompt cache state, git branch and session cost for **Antigravity Desktop** and the
**Antigravity CLI (`agy`)**.

- **Panel**: open **Sonar** from the Side Pane `+` menu, the left sidebar, or type `/sonar`. Pace bars for the Gemini and
  Claude/GPT pools, cache countdown and last cache miss, git branch, session tokens and cost, settings. **Auto** follows
  the conversation open in Desktop; you can also pick another one.
- **CLI status line**: cache state, session cost and git branch below the `agy` prompt. `/sonar banner` adds the gauges: the
  5h and weekly limits of the current model's pool, and the cache.
- **Quota log** (off by default): `/sonar log on` writes every pool's changes to `~/.gemini/sonar/quota-log.jsonl`. Beside it,
  `sessions-index.jsonl` gets each conversation's identifier, folder and transcript path, never its content. Both serve
  [conso-tokens](https://github.com/Gh0st113/conso-tokens), and the panel then draws the quota history.

**Install, update, uninstall, CLI status line**: see
[Install in Antigravity](https://github.com/Gh0st113/sonar#install-in-antigravity) in the main README.

**How it works, data sources, token use**: see
[docs/details.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.md#antigravity-plugin-antigravity).

## Commands

| Type | To |
|---|---|
| `/sonar` | open or refresh the panel, with a summary in the conversation |
| `/sonar banner` / `banner off` | add or remove the gauges in the CLI status line |
| `/sonar ttl` | say how long the cache lasts, and whether that is forced |
| `/sonar ttl 5m` / `1h` / `auto` | set the cache lifetime (`auto` infers it, except for Gemini) |
| `/sonar hide` / `show` | hide the CLI status line and the short summary at the top of the panel / show them again |
| `/sonar lang auto` / `en` / `fr` | choose the language |
| `/sonar clock auto` / `24h` / `12h` | choose the time format |
| `/sonar log on` / `off` | turn the quota log on or off |
| `/sonar refresh` | measure the quotas again now |

The French words work too: `bandeau`, `masquer`, `afficher`, `langue`, `horloge`, `journal`, `actualiser`.
