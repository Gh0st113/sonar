# Sonar

*[Version française](README.fr.md)*

Usage limits, prompt cache state, session cost and git branch, in **Claude Desktop** (Code tab), **Claude Code** in the
terminal, and **Antigravity** (Desktop and CLI). This folder is the plugin for both apps.

## Claude

- **Footer**: cache state and session cost below the prompt, with the git branch in the terminal.
- **Banner** (off by default): `/sonar banner` adds one bar per limit and one for the cache, above the prompt.
- **Details**: `/sonar` opens a pane with reset times, daily budget, cache, branch, cost, the quota history when the log is on, and a **Dashboard** button.
- **Usage dashboard**: `/sonar dashboard` (or the **Dashboard** button) updates and opens the bundled self-contained
  `conso-tokens` HTML dashboard in your browser (requires Node.js 22+, no npm and no background server). While Sonar is
  active, its data keeps itself up to date in the background (settings `dashboardAuto`, `dashboardEveryMin`); the
  browser only opens on demand.

It works with figures Claude Code already has on your computer: nothing is sent to the model. What it reads, runs and
writes is described in [Data and privacy](#data-and-privacy).

**Examples**

- `/sonar`: "When does my weekly limit reset, and how much can I use per day until then?" The pane shows both.
- `/sonar banner`: keep an eye on the 5h and weekly limits and on the cache while you work, above the prompt.
- `/sonar ttl 1h`: tell Sonar your prompt cache lasts one hour, instead of letting it find the lifetime.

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
  its cache is still warm. It opens no other transcript, except for the dashboard (see below). The file is read in memory, and only the time, token
  counts, model and cache lifetime of the last response are kept, never the text of the conversation.
- **When that transcript is over 4 MiB, missing or unreadable**: Sonar reads the end of a big one with `tail`, where that
  exists. Otherwise, in Claude Desktop on Windows, it reads the app's own record of the session, a small file under
  `%LOCALAPPDATA%\Claude-Data`, and keeps only its last activity time.
- **From environment variables**: the system language, the home, Claude and local application data folders, and the
  account, organization and session identifiers Claude Desktop sets, which locate that record.
- **Programs it runs**: `git status` in the session's folder, which may start the filters set in that repository, and `tail`
  in the case above. After an answer, it also looks for Node.js (`node --version`) and starts the dashboard script (see below).
- **What it keeps**, in the plugin's local storage: your banner and cache lifetime choices, and the last limits seen. When
  Claude Desktop gives the account identifier, it is kept with them, to tell apart the limits of two accounts.
- **What it writes**: nothing outside that storage by default, except for the dashboard (see below). With the `quotaLog` option on, it reads its own log,
  `~/.claude/sonar/quota-log.jsonl`, and adds a line when a limit has changed: time, percentages and reset times only. Past
  3 MiB, the full file is kept beside the new one. `quotaLogPath` changes the location. Delete these files whenever you
  like.
- **When you run `/sonar dashboard` (or click Dashboard)**: Sonar checks `node --version`, then starts `node` on its
  bundled `dashboard/cli.mjs update --sonar` script (reading `CLAUDE_PLUGIN_ROOT`, `CONSO_TOKENS_DIR`, `CLAUDE_CONFIG_DIR`, `USERPROFILE`, `HOME`, and OS/Node discovery variables `SystemRoot`, `ProgramFiles`, `NVM_SYMLINK`, `APPDATA`, `LOCALAPPDATA`, `OSTYPE` and `WSL_DISTRO_NAME` when set). That
  on-demand run scans local transcripts in `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`) — and Antigravity
  transcripts plus its local `conversation_summaries.db` SQLite index when Antigravity logs are present or enabled, with
  the quota log of Sonar's Antigravity plugin and, in that plugin's `config.json`, the location of this log — keeping only timestamps, models, folder names and token counters (never conversation text), writes aggregated tables, call
  archives and the self-contained `dashboard.html` under `~/.conso-tokens` (or `$CONSO_TOKENS_DIR`), and opens
  `dashboard.html` in your default browser (`rundll32`, `open` or `xdg-open`). It makes no network request.
- **While Sonar is active**, from either app: when an answer ends, Sonar runs the same script again in the background
  (`update --sonar --auto`), at most every `dashboardEveryMin` minutes (3 by default; the `dashboardAuto` setting turns
  it off), without opening the browser — even before the dashboard was ever opened, the first run creating
  `~/.conso-tokens`: same reads, same files, no network request. The run waits a few seconds so the answer's logs are
  written first, and a run that finds nothing new rewrites nothing. The page reads the date in `dashboard-date.js`,
  beside it, when you come back to it, and every 30 seconds while it is visible without being in use, then reloads if
  the figures are newer. `sonar-refresh.json`, in the same folder, keeps the time of the last opening and of the last
  run, and the folders and log locations given by each app.

Without `cache` in the `segments` option, neither the session transcript nor the record is read at session startup (only the dashboard runs described above read transcripts).

## Antigravity

Usage limits pace (5h and weekly), prompt cache state, git branch and session cost for **Antigravity Desktop** and the
**Antigravity CLI (`agy`)**.

- **Panel**: open **Plugins** > **Sonar** in the panel beside the conversation, or use its `+` menu, the left sidebar, or
  type `/sonar`. Pace bars for the Gemini and
  Claude/GPT pools, cache countdown and last cache miss, git branch, session tokens and cost, settings. **Auto** follows
  the conversation open in Desktop; you can also pick another one.
- **CLI status line**: cache state, session cost and git branch below the `agy` prompt. `/sonar banner` adds the gauges: the
  5h and weekly limits of the current model's pool, and the cache.
- **Quota log** (off by default): `/sonar log on` writes every pool's changes to `~/.gemini/sonar/quota-log.jsonl`. Beside it,
  `sessions-index.jsonl` gets each conversation's identifier, folder and transcript path, never its content. Both serve
  the bundled [conso-tokens](https://github.com/Gh0st113/sonar/blob/main/plugin/dashboard/README.md) dashboard (`/sonar dashboard` or the **Dashboard** button), and the panel then draws the quota history.

**Install, update, uninstall, CLI status line**: see
[Install in Antigravity](https://github.com/Gh0st113/sonar#install-in-antigravity) in the main README.

**How it works, data sources, token use**: see
[docs/details.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.md#antigravity-plugin).

### Data and privacy

In Antigravity too, Sonar has no telemetry and opens no network connection itself. It runs `agy usage`, Antigravity's own
command, which may go online.

- **What the model receives**: the short description of the tool and of the `/sonar` skill, then, each time the tool is
  called (when you type `/sonar`), its answer: limits, cache state, git branch, token counts, estimated cost, Sonar's
  settings, the last lines and the location of the quota log if it is on, and for the current conversation and up to 11 recent ones,
  the identifier, folder name, model and time. Never the text or the title of a conversation. The panel refreshes without
  the model. The model can also change a setting through this tool, as `/sonar` commands do.
- **What it reads**: the local transcripts of your Antigravity conversations, and the small files where Antigravity Desktop
  notes when you last looked at each one. These files are read in memory: times, token counts, models, compactions and the
  archived flag are used, the text and the title are not kept. Also what Antigravity gives its hooks and status line (folder,
  model, limits, cost, identifiers), and Sonar's own files.
- **Programs it runs**: `git` (`status`, the root and the remote address, to show the repository's name; the address is not
  kept; `status` may start the filters set in the repository) and `agy usage --json`. Antigravity starts Sonar's own scripts with Node.js; with the quota log on, they start one
  more in the background to measure the limits. At the end of a turn, they also start the dashboard script (see below). These programs inherit your environment variables; for
  `agy usage`, Sonar turns the automatic update of `agy` off.
- **From environment variables**: the system language, colour preference, home and local application data folders, and
  `SONAR_DATA_DIR` and `SONAR_AGY_BIN` if you set them.
- **What it writes**, in `~/.gemini/sonar`: its settings, the last limits and session cost, the state of recent git folders,
  and up to 50 recent conversations (identifier, folders, transcript path, model, time). With the quota log on, also the two
  files described above; `quotaLogPath` can place the log elsewhere, and past 3 MiB the full file is kept beside the new one.
- **Older versions**: the first time, it copies the settings and conversation list that versions up to 0.10.0 kept in
  `~/.gemini/<app>/plugin_data/sonar`, and leaves those folders as they are.
- **When you run `/sonar dashboard` (or click Dashboard)**: Sonar runs `node` on its bundled `dashboard/cli.mjs update --sonar`
  script, reads your local Claude Code (`~/.claude/projects` or `$CLAUDE_CONFIG_DIR/projects`) and Antigravity transcripts
  plus Antigravity's local `conversation_summaries.db` SQLite index and Sonar's quota logs: Antigravity's where `config.json` puts it, and Claude's at its default place — or at whichever `quotaLogPath` (still read by `/sonar dashboard` even with `quotaLog` off) or `CLAUDE_CONFIG_DIR` was remembered in `sonar-refresh.json` after a first opening from Claude (timestamps, models, folder names
  and token counts only, never conversation text), writes aggregated tables, archives and `dashboard.html` under
  `~/.conso-tokens` (or `$CONSO_TOKENS_DIR`), and opens `dashboard.html` in your default browser (`rundll32`, `open` or
  `xdg-open`), with no network request.
- **While Sonar is active**, from either app: at the end of each turn, Sonar runs the same script again in the
  background (`update --sonar --auto`), at most every `dashboardEveryMin` minutes (3 by default), as described for
  Claude above. The last answer of a conversation can be missing until the next one: click **Dashboard** for exact
  figures.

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

In the `agy` CLI, plugin slash commands use the `/sonar:sonar` prefix (for example `/sonar:sonar lang en`).
