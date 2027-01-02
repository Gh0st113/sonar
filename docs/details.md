# sonar: the details

*[Version française](details.fr.md) · [back to the README](../README.md)*

Everything the [README](../README.md) keeps simple: each item shown, where each figure comes from, the special cases,
the options and how it works inside.

## Footer, banner and pane

![Footer: warm cache and session cost](pied.en.png)

**The footer** of the prompt (always shown), between the permission mode and the model name. Short (the app cuts a footer
that is too long with "…"):

```
🔥 $2.40               in Claude Desktop
🔥 $2.40 · ⎇ master    in the terminal
```

In this order, separated by "·", each only when known:

1. the cache state stuck to the session cost: 🔥 warm, ❄️ cold (orange, the next response will rewrite the whole cache),
   ❔ uncertain (orange), then the amount; with the banner on, the cache moves there and the footer keeps the amount only;
2. the branch (`⎇`), except in Claude Desktop, which already shows it on the left of the same bar; shortened: last segment after "/", without a hash suffix, 20 characters at most
   (`claude/mod-pied-cache-79d924` → `mod-pied-cache`); `detached` for a detached HEAD.

The limits (5h, week) are never there, even in alert: they are in the banner, the pane and `/sonar`.
A single warning colour in the footer, orange, on the value, in Claude Desktop only: the terminal draws it in one colour (red is kept for the banner and the pane).

**The banner** (`/sonar banner`, optional, on top of the footer) above the prompt: one bar per window and for the cache, all the same height,
each in its own column across the width of the banner (they wrap in a narrow window). For a limit, the bar is
blue up to where usage and time agree, then coloured up to whichever is further. Each gauge has a single colour, the same
for its value and the end of its bar: green when time is ahead (room to spare), orange when usage is ahead (you are using
it faster than an even pace); thresholds win: orange on warning, red on alert (from 70% and 90% by default, or too far
ahead of pace), even when the end of the bar is spare time. A reading kept from another session is drawn faded, usage
alone, in blue below the thresholds. The cache bar shows the time it has left, in blood orange like "warm", turning blue
over the last 20% of its lifetime (soon cold). The bar follows the time actually elapsed; the level allows some slack at
the start of a window (1 h of 5 h, 1 day of 7). In the terminal, the closest theme colours.
The cost stays in the footer, and so does the branch in the terminal.

**The pane** (`/sonar`): the full detail, gauges included, with reset times, daily budget, cache hit ratio, branch and
changed files, cost, a summary line (display mode and cache lifetime) and, when `quotaLog: true`, the usage log file
path. As in the Antigravity panel, distinct blocks with uppercased titles: "Usage limits & cache" (the gauges in a
two-per-row grid, the bar-colour legend under them), "Workspace & session" (the branch and the cost as label-left /
value-right rows) and, when `quotaLog` is on and the log holds two readings or more, "Quota history" (the sparkline
of the logged windows, the warn threshold dashed; desktop only). A block stays hidden when its segments are off. In
Claude Desktop each block is delineated by a round border and collapses from the chevron at the right of its title
(▾ open, ▸ closed); the choice lasts for the session, all open at start. The terminal, which draws no gauge, keeps
one plain line per item under the same titles, without borders or history. Close it with its cross. When the pane
cannot open, `/sonar` writes that detail in the chat, one line per item, followed by the summary line and command
help:

```
5h limit 23% (resets 15:00)
Week 41% (20%/d, resets Fri 13:00)
Cache warm (92% reused, until 13:42)
branch feat/x (my-repo, 2 modified)
cost $12.84
```

In the terminal, the banner and the pane are written as text (the terminal draws no gauge). The `hint` and `status`
placements of versions before 0.8.0 are gone: the footer and the banner replace them.

Nothing is tied to one plan or one person: a figure the engine does not have (usage limits off a subscription,
cost where no ledger is kept) is simply not shown, and thresholds, language, segments and protected branches are plugin options.

## Install from a local clone

From a local clone (for hacking on it):

```sh
claude plugin marketplace add <path-to-this-repo>
claude plugin install sonar@sonar-mods
```

The mod is then read **from that folder**: after an edit, `/reload-plugins` in the session is enough.

Systems: Windows, macOS, and Linux in the terminal (Claude Code tried on Ubuntu, Antigravity's CLI on Debian 13). The
Antigravity desktop app has not been tried on Linux yet ([feedback welcome](https://github.com/Gh0st113/sonar/issues)).

## Install in Antigravity: requirements and update

The install itself is in the [README](../README.md#install-in-antigravity). Before it, each of these three lines must print a
version number: [Node.js](https://nodejs.org) 22 or later, git, and Antigravity's `agy` command.

```sh
node --version
```
```sh
git --version
```
```sh
agy --version
```

- **Install address**: up to 0.11.0 it ended in `/antigravity`; that one no longer works.
- **Update**: close Antigravity and your `agy` sessions, then run the install command again, which replaces the installed
  copy. A window or session left open may still look for the old files.

### Antigravity CLI status line

Optional: it shows sonar in colour below the `agy` prompt, with a one-line banner of gauges if you type
`/sonar:sonar banner`. Open `.gemini/antigravity-cli/settings.json`, in your user folder, with a text editor.

- If the file does not exist, create it (and its folder if needed), then paste the whole block for your system.
- If it already holds settings, keep them: copy only the `"statusLine": { … }` part inside the existing outer braces, with
  a comma between it and its neighbours.
- If it already has a `statusLine`, replace that one. On Windows, the command given up to 0.10.1 did not work.
- **0.13.0 migration**: the compatibility path used up to 0.11.0 (`sonar/bin/statusline.mjs`) is removed. In
  `.gemini/antigravity-cli/settings.json`, change only `statusLine.command` and keep every other setting unchanged:
  - Windows: replace `cd /d %USERPROFILE% && node .gemini/config/plugins/sonar/bin/statusline.mjs` with
    `cd /d %USERPROFILE% && node .gemini/config/plugins/sonar/antigravity/bin/statusline.mjs`.
  - Linux and macOS: replace `node ~/.gemini/config/plugins/sonar/bin/statusline.mjs` with
    `node ~/.gemini/config/plugins/sonar/antigravity/bin/statusline.mjs`.

On Windows:

```json
{
  "statusLine": {
    "type": "command",
    "command": "cd /d %USERPROFILE% && node .gemini/config/plugins/sonar/antigravity/bin/statusline.mjs",
    "stack_with_default": true
  }
}
```

On Linux and macOS:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/sonar/antigravity/bin/statusline.mjs",
    "stack_with_default": true
  }
}
```

Sonar never rewrites this file by itself: if your command still names `sonar/bin/`, follow the migration above.

## What is shown

| Item | Source | Footer | Colour |
|---|---|---|---|
| `week` (7-day limit), reset time, daily budget | `session.measure` | never, even in alert | by **pace**: usage compared with the share of the window already elapsed — orange more than `paceWarn` (5) points ahead, red more than `paceAlert` (15) ahead; and orange from `quotaWarn` (70%), red from `quotaAlert` (90%) whatever the pace; on pace, green (time ahead) or orange (usage ahead); the same colour for the value and its bar |
| `5h limit`, reset time | `session.measure` | never, even in alert | as `week` |
| other limits (e.g. a gateway's `budget`) | `session.measure` | never | absolute thresholds only (no known window length) |
| `cache` warm (hit ratio, when it goes cold), uncertain, cold | last request of the main thread (`turn.step`, subagents excluded); when a session already under way is opened, its last response read from the session's local transcript (see below) | 1st: the icon, stuck to the cost (🔥 warm, ❄️ cold, ❔ uncertain); in the banner when it is on | warm in blood orange (blue over the last 20% of its lifetime) in the banner and pane; cold in orange |
| `branch`, repo, changed files | `$.session.repo()` + `git status` (at most every 5 s, 3 s timeout), at the start, after each answer and every minute; in Claude Desktop, only when `/sonar` is typed and while its pane is open | 2nd: `⎇` and the shortened name; not in Claude Desktop | orange on a protected branch, in the pane |
| session `cost` estimate (list price) | `session.measure` | 1st, after the cache icon (`🔥 $2.40`); nothing when 0 (new session, or an old one whose cost the engine did not keep) | — |

The mod shows context nowhere: Claude Code already does.

Cache lifetime: read from each response of the main thread that writes to the cache (5 min or 1 h), so it is usually known from
the first one, and a change is followed at once (Claude Code can drop to 5 min once a plan's limit is passed). A response that
writes nothing keeps the last known lifetime. It is also told by the engine on a model switch, and `/sonar ttl 5m` or `1h`
forces it for every session, until `auto` in any of them; one already open takes it up at its next response. When the engine does
not give it, it is inferred (a cache read after more than 6 minutes proves 1 h; a full rewrite points to 5 min). Until it is
known, the cache is shown warm for 5 minutes ("at least until"), uncertain up to an hour, then cold.

A session already under way (resumed, app restarted): the mod has not seen any response yet. So on load it reads the
main thread's last response from the local transcript Claude Code keeps for each session
(`~/.claude/projects/<project>/<session id>.jsonl`, or under `CLAUDE_CONFIG_DIR`): its time, its cache usage and the
lifetime it wrote (5 min or 1 h). Read only, no tokens. The time used is when the request was sent if the transcript
records it, else the response time minus one minute (to be safe: the cache counts from the request).

Log over 4 MiB (a very long session: on the author's machine, about one session in five): the engine does not read
such a file. The mod then reads its end with `tail -c` (3 MiB, enough to hold the last response), with the same
result as a small log, where `tail` exists (Linux, macOS; Windows only when it is on the PATH). Otherwise, in Claude
Desktop, it takes the last activity time the app keeps in its own record of the session
(`%LOCALAPPDATA%\Claude-Data\claude_*\claude-code-sessions\…\<id>.json`, found through the variables the app hands the
engine), minus the same minute. The time only, no read ratio or lifetime: warm for 5 min "at least", uncertain up to an
hour, then cold. It follows the last response within seconds for most sessions, but activity without a response can
shift it. With neither `tail` nor that record (Windows terminal): the cache stays unknown until the next message.

New session (no response yet): the engine only gives the usage limits with the first response. So the mod keeps the
last reading seen in any session (the % and reset time of `5h` and `week`, in the plugin's local storage, even without
`quotaLog`) and shows it meanwhile, dimmed and as a minimum, since the % only goes up until the reset:
`5h limit ≥ 87% (resets 03:30)`, with its age past one hour (`3h ago, resets 03:30`). A window that has already reset is not
shown; nor is a reading taken under another account (Claude Desktop gives the account to the engine; it is never
shown). The first response brings back the live value.

Open but silent session: its limits date from its last response. If another session of the same account has received
a more recent reading since, it replaces the session's own, window by window, without `≥` or dimming since it was exact
at its time; unless it is lower within the same window (the % only goes up: it is not fresher). Any value read more
than an hour ago carries its age (`5h limit 75% (2h ago, resets 15:00)`), except a window that has already reset. The
session's next response takes over again. Only readings received with a response are kept: the limits the engine
hands back when a session already under way is opened date from its last response, at an unknown time; they show
without an age and give way to any kept reading.

Early window reset: when a 5h or 7d limit drops from at least 20% to 5% or less without its reset time changing, pace
is recomputed from that drop with the same start-of-window grace and kept locally until the reset time moves (a reset
whose first post-reset reading is already above 5% is not detected).

## `/sonar` command (English or French words)

| Command | Effect |
|---|---|
| `/sonar` | opens the detail pane; answers with what is shown (footer, or footer + banner), cache lifetime and help |
| `/sonar dashboard` (`tableau`) | updates and opens the bundled self-contained `conso-tokens` HTML dashboard (`~/.conso-tokens/data/dashboard.html`, requires Node.js 22+) |
| `/sonar banner` (`bandeau`) | adds the banner (limits and cache as gauges) above the prompt; the footer keeps the rest |
| `/sonar banner off` (`bandeau off`) | removes the banner: footer only (default) |
| `/sonar ttl` | says the current cache lifetime: forced, detected or not known yet |
| `/sonar ttl 5m` / `1h` / `auto` | prompt cache lifetime; `auto` reads or infers it |
| `/sonar hide` / `show` (`masquer` / `afficher`) | hide footer and banner / bring them back; `/sonar banner` brings them back too |

The banner choice and a forced `ttl` are kept across sessions. Since 0.9.0, a placement chosen before 0.8.0 is no
longer carried over: without a saved choice, the `banner` option decides (`/sonar banner` to bring the banner back).

## Options

These are the options of the Claude mod; for Antigravity, see [its own section](#antigravity-plugin). Three ways to set
them. New sessions use the new values; those already open keep theirs.

- **In Claude Desktop**: **+** button under the prompt, **Plugins**, **Manage plugins**, **Sonar**, then its **Settings** tab.
  The values serve the sessions that run on this computer, not SSH, WSL or cloud ones.
- **In Claude Code**: in a session, type `/plugin configure sonar@sonar-mods`. In a terminal, `claude plugin configure sonar@sonar-mods`
  lists the options and those not set.
- **By hand**: in `~/.claude/settings.json`, under `pluginConfigs["sonar@sonar-mods"].options` (the key is
  `<plugin>@<marketplace>` once installed).

| Option | On screen | Values | Default |
|---|---|---|---|
| `language` | Language | `auto`, `en`, `fr` | `auto` |
| `clock` | Clock | `auto`, `24h`, `12h` | `auto` |
| `banner` | Banner | `true`: banner on by default | `false` |
| `segments` | Segments | `quotas`, `cache`, `repo`, `cost`, separated by commas | all four |
| `paceWarn` / `paceAlert` | Pace warning / alert | points ahead of an even pace: orange / red | `5` / `15` |
| `quotaWarn` / `quotaAlert` | Limit warning / alert | % of a limit used: orange / red | `70` / `90` |
| `protectedBranches` | Protected branches | names separated by commas; `""` disables the list | `main,master` |
| `quotaLog` | Usage limit log | `true` turns on the [usage limit log](#usage-limit-log-off-by-default) | `false` |
| `quotaLogPath` | Usage limit log file | path of that log | empty: `~/.claude/sonar/quota-log.jsonl` |
| `dashboardAuto` | Dashboard background refresh | `false` turns off the background refresh after answers | `true` |
| `dashboardEveryMin` | Dashboard refresh interval | minimum minutes between two background runs, 1 to 1440 | `3` |

Good to know on the Claude Desktop screen:

- **A field you never set is empty, not missing**: the screen leaves such texts and numbers blank, and sonar uses the
  default, written under each field. Saving the screen does not change them.
- **To put a number back to its default, type the default**: clearing one you had set keeps the old number.
- **Clearing "Protected branches" after setting it disables the list**, instead of bringing back `main,master`: type them again.
- **Check both numbers of a pair**: the orange one must not be above the red one, nor either outside 0 to 100, otherwise both go
  back to their defaults. "Limit warning" at 95 alone, with the alert still at 90, gives 70 and 90.
- **What you did in a session wins over the "Banner" box**: `/sonar banner`, `/sonar banner off` and the banner's cross are
  kept across sessions. After that, use the commands.

An invalid value falls back to its default (for `segments`, unknown tokens are ignored as long as at least one valid
segment remains); `contextWarn`, `contextAlert` and the `context` segment of earlier versions are ignored, and so is the old
`placement` option since 0.9.0.
`language` and `clock` set to `auto` follow the system language: French for `fr`, English elsewhere, 12-hour clock for
`en-US`. When the engine does not know it (on Linux it always answers `en-US`), it is taken from `LC_ALL`, `LC_MESSAGES`
or `LANG` (`C` and `POSIX` do not count).

## Usage limit log (off by default)

To follow your usage limits over time, `quotaLog: true` appends a JSON line to a local file whenever the `5h` or `7d`
percentage — or its reset time — changes. No line when nothing moved, no model call (zero tokens); writing never delays the
display and a disk error is ignored.

```json
{"ts":"2026-10-27T22:42:00.000Z","five_hour":{"pct":66,"resets_at":"2026-10-27T23:00:00Z"},"seven_day":{"pct":67,"resets_at":"2026-11-01T10:00:00Z"}}
```

`pct` is the used percentage as the engine reports it, `resets_at` the reset time in UTC; an unknown window is left out.
The file is `quotaLogPath` (`~/…` accepted), by default `~/.claude/sonar/quota-log.jsonl`; `/sonar` shows the path in use.
Past 3 MiB its content moves to an archive next to it (`quota-log.<date>.jsonl`) and the file starts over.
The dashboard reads those archives too, oldest first, so past weeks of cap projections survive a rotation.

```json
"pluginConfigs": { "sonar@sonar-mods": { "options": { "quotaLog": true } } }
```

The **[conso-tokens](https://github.com/Gh0st113/sonar/tree/main/plugin/dashboard)** dashboard (100% local, offline,
zero npm dependencies, no background HTTP server) is bundled directly under `plugin/dashboard/`. Running
`/sonar dashboard` or clicking **Dashboard** in either app runs `node <plugin>/dashboard/cli.mjs update --sonar`
(requiring Node.js 22+; `--sonar` keeps settings and archive in `~/.conso-tokens`, or `CONSO_TOKENS_DIR` if set, even when the plugin runs from a clone), emits one self-contained `~/.conso-tokens/data/dashboard.html` with all tables, CSS, JS and D3 inlined,
and opens it in the default browser.

**The dashboard data keeps itself up to date, without a server.** After an answer, sonar starts
`cli.mjs update --sonar --auto` in the background, whether the dashboard was ever opened or not: while sonar is
active, the data stays fresh. That script decides, the same way for both apps: it runs only if the last run is at
least 3 minutes old (the `dashboardEveryMin` setting, 1 to 1440 minutes; `dashboardAuto: false` turns the background
refresh off), it waits a few seconds so the answer's logs are flushed first, and a run that finds nothing new
rewrites nothing. It never opens the browser — only `/sonar dashboard` or the **Dashboard** button does. The
export then writes
`dashboard-date.js` beside the page: the date of the figures, nothing else. When you come back to the tab or its window,
the page reads that file and reloads if it is newer. It also checks every 30 seconds while it is visible but you are working
elsewhere, on another screen for example; it waits while you scroll it or move the mouse over it. A reload keeps your
settings, the section and the position. The page does not reload by itself when you would lose something: a folder, model
or search filter, a sort, a date range being entered, selected text, or a tool other than the one it opens on. Use the
**Reload** link next to the age of the data. A `dashboard.html` copied to a web site has neither
the link nor the reload. The first background run creates `~/.conso-tokens` and the dashboard file, without opening
anything. In Claude, an
answer given during the wait is caught up by the one-minute timer. Antigravity has no such timer: its last answer
can be missing until the next one. For exact figures, click **Dashboard**.

## How it works

A Claude Code plugin in **TypeScript/JSX** (`plugin/claude/`: `register.tsx` for the engine events, `state.ts` for
settings, texts and the session account, `session-cache.ts` for the session log read at start, `draw.tsx` for the
display), loaded as is by the engine: no npm, no build.

- **Data**: the mod subscribes to engine events — `session.measure` (limits, cost) and `turn.step` (cache usage of each
  request) — and keeps the latest figures in `atom()`s.
- **Display**: `ui.render` hooks on the app's slots — `SessionMode` (footer), `AbovePrompt` (banner), `Pane` (pane) —
  return JSX built from components the app provides (`Box`, `Text`, `Svg` for the gauges). In the terminal there is no
  `Svg`: the same content comes out as text.
- **Pure logic** (pace, thresholds, texts) in `plugin/core/`, one file per topic, shared with the Antigravity plugin and tested on its own.

## Tests

```sh
npm test
claude plugin validate ./plugin
npm run test:claude
agy plugin validate plugin --strict
npm --prefix plugin/dashboard test
```

`npm test` runs the tests of the shared logic and of the Antigravity plugin, every `test/sonar/*.test.mjs`. `npm run test:claude`
runs `claude plugin test` on `test/claude/sonar.test.tsx` against a temporary copy of `plugin/` (via `test/run-claude.mjs`), and
`npm --prefix plugin/dashboard test` runs `test/dashboard/`. No test files live inside `plugin/`, so marketplace installs stay
lean; the tradeoff is that running `claude plugin test ./plugin` directly finds no tests — use `npm run test:claude` instead
(while `claude plugin validate ./plugin` still targets `plugin/` directly). GitHub Actions runs the first two on every pull
request and every push to `main`, and the dashboard suite when the dashboard or a file it depends on changes. For repository boundaries, CI and releases, see [docs/maintaining.md](maintaining.md).

## Antigravity plugin

Antigravity does not expose prompt footer / above-prompt JSX slots in the desktop app, so the Antigravity port adapts sonar to Antigravity's native primitives while sharing `plugin/core/` with the Claude mod. The files named below are in `plugin/antigravity/`, except `hooks.json`, which Antigravity reads in `plugin/` only:

- **MCP App (`bin/mcp-server.mjs` + `ui/app.js`, `ui/styles.css`)**: zero-dependency Node.js stdio MCP server exposing one model-visible tool (`sonar_open`, mounted on both `aux_pane` and `global` entrypoints) plus three app-only tools (`sonar_snapshot`, `sonar_set_config`, `sonar_dashboard`) so the panel auto-refreshes, persists settings, and opens the bundled dashboard with zero model tokens. The UI is plain source with no npm and no build: the server inlines the script and the stylesheet into a single CSP-clean HTML page each time the panel opens, and the script speaks the MCP Apps protocol itself. The version comes from `plugin/.antigravity-plugin/plugin.json` alone.
- **What the model reads**: the sheet of `sonar_open` and the header of the `/sonar` skill, about 700 characters in all (180 tokens by estimate; what Antigravity really sends was not measured). The list of commands is in the body of the skill, read only when it is used, and an unknown command is answered with it.
- **Conversation shown**: Antigravity does not tell a panel which conversation is open, so the list starts with **Auto**, which names the one it follows. Auto takes the conversation you looked at last in Antigravity Desktop, archived ones aside, and catches up in about 10 seconds while the panel is visible. The date comes from Antigravity's own `annotations` files, an undocumented format: sonar reads the date and the archived flag, never keeps or shows the title stored beside them, and without a date falls back on the Desktop conversation written last, sub-agents left out, then on the terminal. A conversation picked by hand stays until you pick Auto again, type `/sonar` in Desktop or reopen the panel. Below Auto come the last 8 Desktop conversations sonar has seen running, then the last 3 from the terminal, where `agy -p` runs cannot be told from interactive sessions. Typed as a command, `/sonar` answers for the conversation in the current folder, or for the latest one when Desktop and the terminal both work there.
- **Settings and messages**: each setting is saved as soon as you leave its field. The figures above go on updating without touching the field you are typing in, and a refused value gives way to the saved one, with the reason at the top. That message, like the answer to a `/sonar` command, stays for a minute, or until you refresh, change a setting or the conversation, or open or close Settings. Turning the banner on also brings back a status line hidden by `/sonar hide`. **Visible cards** has two boxes, both checked by default: **Other quota pools** (the cards of the pools the active model does not use, which stay while the model is unknown or its own pool has no measurement) and **Quota history** (the chart, drawn from two logged readings on, so only with `quotaLog` on). They only change what the panel shows: every pool is still measured, and still logged when `quotaLog` is on.
- **Data sources (zero tokens)**:
  - **Quotas**: fetched via `agy usage --json` (cached 60 s; `agy` is looked for in its usual install folders, then in `PATH`, and the environment variable `SONAR_AGY_BIN` names another one: on Windows an `.exe`, not a `.cmd` or `.bat`), and live from the `agy` CLI `statusLine` `stdin`: the panel completes its own measurement with newer CLI figures, window by window, so a status line that covers some pools only hides nothing; when `agy usage` fails, the panel shows the last CLI figures. Unused windows whose `reset_time` is Unix epoch 0 are shown as `0%` without a false "reset" label. A window whose `remaining_fraction` is missing but whose `reset_time` is still ahead (Proto3 omits `0.0`) is exhausted and shown at `100%`. Both Gemini and Claude/GPT pools are parsed; the active model's pool drives pace gauges. While a quota is in use, `agy usage` answers in turn from two counters less than one point apart (92.86, 92.2, 92.86…): in the same window, a drop of less than 2 points between two measurements keeps the previous figure, a larger one is shown at once. With `quotaLog` on, every pool is logged to `quota-log.jsonl` (default `~/.gemini/sonar/quota-log.jsonl`, compatible with `conso-tokens`): each line carries `source: "antigravity"` and its `pool` (`gemini`, `3p`, …) so two pools never mix into one weekly series. `quotaLogPath` must be absolute or start with `~/`, and end in `.jsonl`; any other path (relative, network, other extension) is refused, and the default is used if `config.json` already holds one. An existing file that is not a quota log is never written to.
  - **What a log line says**: `ts` is the time of a real measurement (`agy usage --json`), started by the open panel, a new conversation, the end of a turn, or the CLI `statusLine` (this one at most once a minute). The status line's own figures are not logged, because `agy` does not say when they were measured. A pool gets a line when its figures change. When they do not, it gets the same line with `"presence": true` every 15 minutes at most while sonar is measuring: it only proves that someone was looking, and is not a new reading. Because of the two counters above, a rise can be up to one point too large, once: the figure then stays level until usage catches up with it. For the same reason, a reset below 2 points of usage that keeps the same reset time does not show. Past 3 MiB the log is archived next to it and the new one starts with the last figures of every pool; the dashboard reads those rotated archives too, oldest first, and deduplicates the carried-over pool baselines.
  - **Cache & tokens**: read from Antigravity's local `transcript.jsonl` (`PLANNER_RESPONSE` entries record uncached `input_tokens`, `cache_read_tokens`, `output_tokens`, `model`, and `created_at`). Compaction boundaries (`CHECKPOINT` steps) reset cache state. The lifetime can be forced with `/sonar ttl 5m` or `1h`. In `auto`, it is inferred for Claude (`5m` / `1h`) from the pauses of the whole session on the same model. It is never inferred for Gemini, whose cache has no fixed lifetime: it shows as **warm** for 5 minutes, then **uncertain**, with the longest pause after which this session still read it back (`already reused after 25 min`), and **cold** after 3 hours. Past 16 MiB, only the end of a transcript is read: tokens, turns and estimated cost then carry a `≥`.
  - **Last cache miss**: when a prompt of at least 10,000 tokens is followed by a turn that reads back less than half of it from the cache, the panel keeps one line for the session's latest miss: its time, its cause and the tokens that were not served from the cache (for example `last cache miss 14:32 · unexplained · 272.0k uncached`). The cause is the first that the transcript proves: **compaction** (a `CHECKPOINT` step in between), **model switch**, **cache expired** (the gap exceeds the forced or inferred lifetime of the model that missed; while the lifetime is unknown, only a gap over one hour counts; with Gemini, one over 5 minutes and longer than any pause its cache survived in this session), otherwise **unexplained**. The transcript cannot tell a changed system prefix from a server-side eviction, so both show as unexplained. The line is hidden with the `cache` segment.
  - **Git**: `git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --branch` (3 s timeout, 5 s cache). The panel runs it only in a folder Antigravity opened as a workspace: any other `cwd` passed to `sonar_open` is never read, because a repository's own configuration can start programs. The CLI `statusLine` uses the folder `agy` reports.
  - **Cost**: uses `cost.total_usd` when provided by `agy` CLI `statusLine`, else a local estimate at the public list price, which is not what a subscription charges. Only exact, published versions have a price: Claude Opus and Sonnet 4 to 5.6, Haiku 4.5 and 5.5, Gemini 4 Carbon, Neon and Hydrogen, Gemini Helium, and Gemini 2.5. Any other version or variant (such as `gemini-4-hydrogen-tiered-high`) has none rather than a guess: alone, it shows no cost; beside priced models, the cost carries a `≥`. `modelPricing` in `config.json` sets your own prices, by exact model name. From January 12, 2027, Google bills Gemini 4 cache writes at 1.25 times the input price; the transcript does not record them, so the estimate will then be a little low (at most 10% on a typical session measured, 24% on the worst).
- **Lifecycle hooks (`hooks.json` + `bin/hook.mjs`)**: `SessionStart` and `Stop` record active session metadata (`conversationId`, `transcriptPath`, `cwd`, `modelName`) so the panel knows each conversation's folder and lists the recent ones. There is no per-tool hook, so agent steps pay no extra Node start-up. `Stop` also starts the background refresh of the dashboard. With `quotaLog` on, they also start a quota measurement in the background and append `{ ts, source, app, conversationId, cwd, transcriptPath }` to `~/.gemini/sonar/sessions-index.jsonl` (once per conversation folder, never conversation content) so `conso-tokens` can attribute Antigravity sessions to projects.
- **CLI `statusLine` (`bin/statusline.mjs`)**: reads `agy`'s live `stdin` JSON and prints ANSI-colored sonar output. Display names sent by `agy` (with their separate `effort` field) are normalized before checking whether the prompt cache belongs to the same model as the transcript's last slug. In the `agy` CLI, plugin slash commands use the `/sonar:sonar` prefix (for example `/sonar:sonar lang en`). `agy` starts the status line with `cmd /c` on Windows, where the `~` after `node` is not replaced by your user folder: [its setup section](#antigravity-cli-status-line) gives a command for it. It shares settings and quota readings with the Desktop App.
- **Data folder**: Desktop and the CLI share `~/.gemini/sonar` (settings, sessions, caches, `quota-log.jsonl`, `sessions-index.jsonl`). Version 0.10.0 kept settings and sessions in one `plugin_data/sonar` folder per app: they are taken over once, the first time the new version runs, and the old folders are left as they are. The processes take turns through a `.lock` file; one that cannot get it writes nothing. Readings are written again at the next refresh; a setting that could not be saved is reported.

## Former Windows and macOS extension

**The sonar extension for Windows and macOS is gone** (removed with mod 0.7.0): since Claude Desktop 6.28899
(November 2026), the app no longer loads an extension through `REACT_PROFILE`. To remove it from a machine where it was
installed, download the repository at its last state ([commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb)) and run
`windows\desinstaller.cmd` (Windows) or `sh mac/installer.sh desinstaller` (macOS).

## README pictures

The images in `docs/` (except `docs/dashboard/`) are reconstructed renders, not screenshots: `docs/captures/captures.html` redraws the banner,
the footer, the states of a bar and the pane with the mod's own colours and proportions (`gaugeSvg` in
`plugin/claude/draw.tsx`). One view per anchor (`#bandeau-fr`, `#pied-en`, `#barres-fr`, `#panneau-en`…),
captured by headless Edge, for example:

```powershell
& 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=763,142 --screenshot="$PWD\docs\bandeau.en.png" "file:///$(($PWD -replace '\\','/'))/docs/captures/captures.html#bandeau-en"
```

Sizes: banner 763×142, footer 763×78, bars 763×112, pane 520×441. After a drawing change in the mod, carry the
colours or proportions over to `captures.html`, then redo the eight images (`.png` in French, `.en.png` in English).

The Antigravity panel (`panneau-antigravity.png`, `panneau-antigravity.en.png`) comes from its real code
(`plugin/antigravity/ui/`), fed with sample figures. The script writes a page, which Edge captures (640×567, scale 1.5).
Redo both languages after a change to the panel. In English (for French, `fr` and `panneau-antigravity.png`):

```powershell
node docs/captures/antigravity.mjs en "$env:TEMP\panel.html"
& 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' --headless --disable-gpu --hide-scrollbars --virtual-time-budget=3000 --force-device-scale-factor=1.5 --window-size=640,567 --screenshot="$PWD\docs\panneau-antigravity.en.png" "file:///$(($env:TEMP -replace '\\','/'))/panel.html"
```
