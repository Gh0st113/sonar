# Sonar

*[Version française](README.fr.md)*

Usage limits, prompt cache state, session cost and git branch, in **Claude Desktop** (Code tab), **Claude Code** in the
terminal, and **Antigravity** (Desktop and CLI). This folder is the plugin for both apps.

## Claude

- **Footer**: cache state and session cost below the prompt, with the git branch in the terminal.
- **Banner** (off by default): `/sonar banner` adds one bar per limit and one for the cache, above the prompt.
- **Details**: `/sonar` opens a pane with reset times, daily budget, cache, branch, cost, and a **Dashboard** button.
- **Usage dashboard**: `/sonar dashboard` (or the **Dashboard** button) updates and opens the bundled self-contained
  `conso-tokens` HTML dashboard in your browser (requires Node.js 22+, no npm and no background server).

It reads figures Claude Code already has and runs `git status`: nothing is sent to the model.

```sh
claude plugin marketplace add Gh0st113/sonar
claude plugin install sonar@sonar-mods
```

**Requirements, update, commands**: see the [main README](https://github.com/Gh0st113/sonar#readme). **Options, data
sources**: see [docs/details.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.md).

## Antigravity

Usage limits pace (5h and weekly), prompt cache state, git branch and session cost for **Antigravity Desktop** and the
**Antigravity CLI (`agy`)**.

- **Panel**: open **Sonar** from the Side Pane `+` menu, the left sidebar, or type `/sonar`. Pace bars for the Gemini and
  Claude/GPT pools, cache countdown and last cache miss, git branch, session tokens and cost, settings. **Auto** follows
  the conversation open in Desktop; you can also pick another one.
- **CLI status line**: cache state, session cost and git branch below the `agy` prompt. `/sonar banner` adds the gauges: the
  5h and weekly limits of the current model's pool, and the cache.
- **Quota log** (off by default): `/sonar log on` writes every pool's changes to `~/.gemini/sonar/quota-log.jsonl`. Beside it,
  `sessions-index.jsonl` gets each conversation's identifier, folder and transcript path, never its content. Both serve
  the bundled [conso-tokens](dashboard/README.md) dashboard (`/sonar dashboard` or the **Dashboard** button), and the panel then draws the quota history.

**Install, update, uninstall, CLI status line**: see
[Install in Antigravity](https://github.com/Gh0st113/sonar#install-in-antigravity) in the main README.

**How it works, data sources, token use**: see
[docs/details.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.md#antigravity-plugin).

### Commands

| Type | To |
|---|---|
| `/sonar` | open or refresh the panel, with a summary in the conversation |
| `/sonar dashboard` | update and open the bundled self-contained usage dashboard in your browser |
| `/sonar banner` / `banner off` | add or remove the gauges in the CLI status line |
| `/sonar ttl` | say how long the cache lasts, and whether that is forced |
| `/sonar ttl 5m` / `1h` / `auto` | set the cache lifetime (`auto` infers it, except for Gemini) |
| `/sonar hide` / `show` | hide the CLI status line and the short summary at the top of the panel / show them again |
| `/sonar lang auto` / `en` / `fr` | choose the language |
| `/sonar clock auto` / `24h` / `12h` | choose the time format |
| `/sonar log on` / `off` | turn the quota log on or off |
| `/sonar refresh` | measure the quotas again now |

The French words work too: `tableau`, `bandeau`, `masquer`, `afficher`, `langue`, `horloge`, `journal`, `actualiser`.
