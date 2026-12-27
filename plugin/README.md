# Sonar

*[Version française](README.fr.md)*

Usage limits, prompt cache state, session cost and git branch, in **Claude Desktop** (Code tab), **Claude Code** in the
terminal, and **Antigravity** (Desktop and CLI). This folder is the plugin for both apps.

## Claude

- **Footer**: cache state and session cost below the prompt, with the git branch in the terminal.
- **Banner** (off by default): `/sonar banner` adds one bar per limit and one for the cache, above the prompt.
- **Details**: `/sonar` opens a pane with reset times, daily budget, cache, branch and cost.

It works with figures Claude Code already has on your computer: nothing is sent to the model. What it reads, runs and
writes is described in [Data and privacy](#data-and-privacy).

**Examples**

- `/sonar`: "When does my weekly limit reset, and how much can I use per day until then?" The pane shows both.
- `/sonar banner`: keep an eye on the 5h and weekly limits and on the cache while you work, above the prompt.
- `/sonar ttl 1h`: tell Sonar your prompt cache lasts one hour, instead of letting it infer the lifetime.

```sh
claude plugin marketplace add Gh0st113/sonar
claude plugin install sonar@sonar-mods
```

**Requirements, update, commands**: see the [main README](https://github.com/Gh0st113/sonar#readme). **Options, data
sources**: see [docs/details.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.md).

### Data and privacy

In Claude, Sonar makes no network request, has no telemetry and never looks for passwords or access tokens. Everything
stays on your computer.

- **From Claude Code, while it runs**: usage limits, session cost, model, the token counts and time of each request, the
  session's identifier and folder, and its git repository (root and remote address, to show its name).
- **From the session's local transcript**: when a session opens, Sonar looks for that session's transcript,
  `<session id>.jsonl`, in the project folders of `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`), to know whether
  its cache is still warm. It opens no other transcript. The file is read in memory, and only the time, token
  counts, model and cache lifetime of the last response are kept, never the text of the conversation.
- **When that transcript is over 4 MiB, missing or unreadable**: Sonar reads the end of a big one with `tail`, where that
  exists. Otherwise, in Claude Desktop on Windows, it reads the app's own record of the session, a small file under
  `%LOCALAPPDATA%\Claude-Data`, and keeps only its last activity time.
- **From environment variables**: the system language, the home, Claude and local application data folders, and the
  account, organization and session identifiers Claude Desktop sets, which locate that record.
- **Programs it runs**: `git status` in the session's folder, and `tail` in the case above.
- **What it keeps**, in the plugin's local storage: your banner and cache lifetime choices, and the last limits seen. When
  Claude Desktop gives the account identifier, it is kept with them, to tell apart the limits of two accounts.
- **What it writes**: nothing outside that storage by default. With the `quotaLog` option on, it reads its own log,
  `~/.claude/sonar/quota-log.jsonl`, and adds a line when a limit has changed: time, percentages and reset times only. Past
  3 MiB, the full file is kept beside the new one. `quotaLogPath` changes the location. Delete these files whenever you
  like.

Without `cache` in the `segments` option, neither the transcript nor the record is read.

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
  [conso-tokens](https://github.com/Gh0st113/conso-tokens), and the panel then draws the quota history.

**Install, update, uninstall, CLI status line**: see
[Install in Antigravity](https://github.com/Gh0st113/sonar#install-in-antigravity) in the main README.

**How it works, data sources, token use**: see
[docs/details.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.md#antigravity-plugin).

### Data and privacy

In Antigravity too, Sonar has no telemetry and makes no network request of its own.

- **What it reads**: the local transcripts of your Antigravity conversations (times, token counts, models, compactions), and
  the date and archived flag of each conversation, to follow the one you have open. It never keeps the text or the title.
- **Programs it runs**: `git status`, and `agy usage`, Antigravity's own command, to get your limits.
- **What it writes**: its settings, caches and the list of recent conversations (identifier, folder, transcript path, model)
  in `~/.gemini/sonar`, and there too the quota log described above, if you turn it on.

### Commands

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
