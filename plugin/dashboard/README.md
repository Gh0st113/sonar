# conso-tokens

**English** · [Français](https://github.com/Gh0st113/sonar/blob/main/docs/dashboard/README.fr.md)

A **100 % local** dashboard for your **Claude Code** and **Google Antigravity** usage: where your week stands, what this
usage would cost at API prices, and what consumes it.

It reads token counters, timestamps, models and folders, **never your conversation content** (only exception: Claude
Code's "limit reached" message, read for its date). No npm dependencies, no account.

| Claude Code | Google Antigravity |
|---|---|
| <img src="https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-cockpit-en.png" alt="Overview of the Claude Code view: gauge of the plan week and key figures" width="400"> | <img src="https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-antigravity-en.png" alt="Overview of the Antigravity view: gauge of the Gemini week and key figures" width="400"> |

A selector switches from one tool to the other: same page, figures never added together. The Settings menu says which
tools to show, in what order, and which one opens first. In English or French, dark or light.

<sub>All screenshots show **simulated data** (`demo/generate-demo.mjs`), not real usage.</sub>

## Quick start

You need [Node.js](https://nodejs.org) 22 or later.

- **From Sonar** (Claude or Antigravity): type `/sonar dashboard` (or click **Dashboard** in the Sonar pane) — Sonar
  updates your archive, builds a self-contained `~/.conso-tokens/data/dashboard.html` and opens it in your browser,
  with no `npm` command and no background server. For 7 days after that, Sonar redoes the file after your answers (at
  most every 3 minutes) and the open page reloads when you come back to it, or within a minute or two if it stays visible.
- **Standalone / with simulated data**:

```bash
npx conso-tokens serve --demo
```

To follow your own usage:

```bash
npm install -g conso-tokens
conso-tokens update     # reads your logs
conso-tokens serve      # opens the dashboard in your browser
```

Afterwards, `conso-tokens serve` is enough: the **Refresh** button reads the logs again. On Windows, if PowerShell
blocks the command, use `conso-tokens.cmd` instead of `conso-tokens`.

### Claude Code: keep your logs longer

Claude Code needs no setup, but it **deletes its logs after 30 days**. What is deleted before it has been read is lost
to the dashboard. It is best to extend that period right away, in `~/.claude/settings.json` (create the file if it does
not exist; otherwise add the key to the others):

```json
{ "cleanupPeriodDays": 365 }
```

What conso-tokens has already read stays in its own archive, even once the logs are deleted.

### Antigravity: one switch to turn on

Open **Settings** at the bottom left and set **Read Antigravity** to **Yes**, then choose **Antigravity** at the top
left. It also works without Claude Code: the Claude Code view then stays empty.

You can also decide it in a file: the `antigravity` key of `config.local.json` (see "Configuration") wins over the
switch and locks it. `/sonar dashboard` turns the reading on by itself when Antigravity is on this computer, unless you
have already chosen: a saved choice is never changed. If you already use that key and prefer the switch, remove the key, reload the page, then turn the
switch on.

### Recommended: sonar

[sonar](https://github.com/Gh0st113/sonar) records the official percentage of your quotas in both tools. Its quota log
is **off by default** and must be turned on (`quotaLog: true` — *Usage limit log* option — in Claude, `/sonar log on` in
Antigravity), otherwise the dashboard has no readings from sonar: there is no gauge of the week for Antigravity, and the
caps of Claude Code are less accurate.

## What you see

### Will your week last?

The bar shows how much is used, the vertical mark how much of the week is gone. After 24 hours, a label says where you
will end up at this pace.

![Claude Code: gauge of the plan week, with its pace and its reset date][semaine-claude]

![Antigravity: gauge of the Gemini week, with its pace; Claude and GPT folded below][semaine-antigravity]

### What is your plan worth?

**Claude Code only.** The estimated weekly cap, at API prices, against what you used.

![Claude Code: estimated weekly cap over eight weeks; the one cut by a reset has two bars and a ↺ mark][plafond]

### Which models cost the most?

**Antigravity view.** One card per model. A click filters the key figures, the days, the hours, the tokens and the
sessions.

![Antigravity: one card per model, with its symbol, cost, replies and tokens][modeles]

### How is your usage trending?

**Claude Code view.** Per day, week or month, in dollars or in tokens.

![Claude Code: cost per plan week, stacked by model, with ↺ under the week of the reset][tendances]

### At what times of day?

**Antigravity view.** The brighter the cell, the more that two-hour slot cost.

![Antigravity: cost per two-hour slot, day by day and over a typical week][heures]

### Which folders and which sessions?

**Claude Code view**, then **Antigravity view.** A click on a folder filters the sessions.

![Claude Code: cost per work folder][dossiers]

![Antigravity: the costliest sessions, with their model, replies and tokens][sessions]

**And also**: context size, CSV export, hidden folder names to share a screenshot, and automatic checks after each
update (`CHECKS: OK`). For Claude Code, the Fable cap, the 5-hour window cap, usage detected outside this PC and cache
rebuilds.

---

## Detailed documentation

<details>
<summary><strong>Commands</strong></summary>

| Command | Purpose |
|---|---|
| `conso-tokens update` | Aggregates logs then exports the 19 tables (27 with `antigravity` on), `_tables.json`, self-contained `dashboard.html` and consistency checks (`--full` to re-read all logs, `--antigravity` to turn that source on if no choice is saved) |
| `conso-tokens serve` | Starts the local server on `127.0.0.1:8421` (`--port <n>`, `--no-open`, `--update-timeout <seconds>`, `--demo`) |
| `conso-tokens aggregate` | Reads logs → `donnees.json` (`--logs <dir>`, `--output <file>` — a path other than `donnees.json` works in memory without modifying archives or `donnees-antigravity.json`, `--quota-log <file>`, `--antigravity`, `--full`) |
| `conso-tokens export` | Generates `export/*.json` and self-contained `dashboard.html` from `donnees.json` + checks |
| `conso-tokens prices` | Updates `tarifs.json` from Anthropic's official Pricing page (`--page <file>`) |
| `conso-tokens page` | Prints the paths of `page/` and `export/`, to host the page elsewhere |
| `conso-tokens --version` | Prints the installed version (`conso-tokens help` for full usage) |

<sub>Legacy French command/option names (`maj`, `servir`, `agreger`, `exporter`, `tarifs`, `aide`, `--journaux`, `--sortie`, `--journal-quota`, `--sans-ouvrir`) remain accepted.</sub>

</details>

<details>
<summary><strong>Updating, installing from a GitHub clone</strong></summary>

**Updating**

- **npm**: stop `conso-tokens serve` if running, run `npm install -g conso-tokens@latest`, then start
  `conso-tokens serve` again and click **Refresh** (or run `conso-tokens update`).
- **GitHub clone**: in `plugin/dashboard/`, stop `node cli.mjs serve` if running, run `git pull` and
  `node cli.mjs update`, then start `node cli.mjs serve` again.

**Installing from a GitHub clone**

```bash
git clone https://github.com/Gh0st113/sonar
cd sonar/plugin/dashboard
node cli.mjs update
node cli.mjs serve
```

Run every `node cli.mjs …` command from `plugin/dashboard/`. *(Optional: `npm link`, run in that same folder, adds
`conso-tokens` to your PATH while keeping data in the clone.)*

In a clone, `config.local.json` and `data/` are in `plugin/dashboard/`, not at the root of the repository. Any other
data folder inside the repository is refused: git could publish it.

`/sonar dashboard` uses `~/.conso-tokens/` (or `CONSO_TOKENS_DIR`, if set), even if Sonar itself runs from a clone: its
archive and the clone's stay separate. To use only one, set `CONSO_TOKENS_DIR` to `~/.conso-tokens` before the clone's commands.

</details>

<details>
<summary><strong>Run in the background on Windows</strong> (no open window)</summary>

Running `conso-tokens serve` in a normal terminal keeps that window open (closing it stops `http://127.0.0.1:8421/`).
On Windows 10/11, `conhost.exe --headless` runs the local server silently with no window or taskbar icon:

1. Press `Win + R`, type `shell:startup` and press **Enter** (opens your personal Windows *Startup* folder).
2. Right-click inside the folder → **New** → **Shortcut**.
3. Paste this command as the location (for the global npm install):
   ```text
   C:\Windows\System32\conhost.exe --headless cmd.exe /c conso-tokens.cmd serve --no-open
   ```
   *(For a GitHub clone, replace `conso-tokens.cmd serve --no-open` with
   `node "C:\path\to\sonar\plugin\dashboard\cli.mjs" serve --no-open`.)*
4. Name it `conso-tokens serve`, click **Finish**, and double-click it once to start it right away — then open
   `http://127.0.0.1:8421/`.

To stop the background server before an update (stops only the `node` process listening on port `8421`), run in
PowerShell:

```powershell
Get-NetTCPConnection -LocalPort 8421 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } |
  Where-Object ProcessName -eq 'node' | Stop-Process
```

After updating, double-click the shortcut in `shell:startup` again.

</details>

<details>
<summary><strong>Configuration</strong> — <code>config.local.json</code></summary>

Everything is optional. Create `config.local.json` in `~/.conso-tokens/` (npm package and `/sonar dashboard`) or in
`plugin/dashboard/` (clone), with only the keys you need: [`config.example.json`](config.example.json) shows an example of nearly all of them.

| Key *(legacy French alias)* | Purpose |
|---|---|
| `dataDir` *(dossierDonnees)* | Data folder (default `data/`, or existing `donnees/`; `~/…` supported; a relative path starts from the folder of `config.local.json`) |
| `projectPattern` *(motifProjet)* | Regex whose group 1 extracts a short folder name from log paths |
| `renameProjects` *(renommerProjets)* | `[[regex, name], …]` applied first (e.g. mask sensitive folder names) |
| `weeklyReset` *(remiseAZero)* | Weekly reset day & UTC time: `{ "day": "monday", "hourUTC": "08:00" }` (default: Sunday 10:00 UTC) |
| `timeZone` | Calendar time zone (IANA name, e.g. `"America/New_York"`, `"Asia/Tokyo"`; default `"Europe/Paris"`) |
| `resets` | Used resets: `{ "YYYY-MM-DD": "note" }` or `[{ "when": "…Z", "type": "weekly" \| "fable" \| "all" }]` |
| `promotions` | Temporary usage promotions: `[{ "start": "…Z", "end": "…Z", "multiplier": 2, "fable": false, "note": "…" }]` (see the "Resets, promotions…" block) |
| `fableCredits` | Periods when Fable runs on usage credits: `[{ "start": "…Z", "end": "…Z" }]` (`end` optional, see the "Resets, promotions…" block) |
| `gaps` *(trous)* | Known periods with missing Claude Code logs: `[["YYYY-MM-DD", "YYYY-MM-DD", "reason"]]` |
| `plans` *(forfaits)* | Manual plan changes: `{ "2026-01-04": "Pro", "2026-01-13": "Max 5x" }` (label shown on the page; transition week marked indicative) |
| `cache` | Cache rebuild rules for `main` and `subagents`: `{ "main": { "ttl": "auto", "minWrite": 20000 }, "subagents": { "ttl": "auto", "minWrite": 10000 } }` (`ttl`: `auto`, `5m` or `1h`) |
| `contextGoal` | Target max share of calls > 150k: `{ "maxShare": 0.4 }` (default `0.5`, between `0.01` and `1`) |
| `updateTimeoutSeconds` | Max duration per step (`aggregate`, then `export`) for the Refresh button (`POST /api/update`): integer `5`–`3600` s (default `120`; overridden by `--update-timeout`) |
| `antigravity` | Google Antigravity as a second source: `{ "enabled": true }` (default: the **Read Antigravity** switch of the page, off at first: `~/.gemini` is not opened). Wins over the switch and locks it, see the "Antigravity" block |

Use either the English key **or** its legacy French alias, never both.

**Folder names**: Claude Desktop scratch folders (`…-Claude-…-scratch-workspaces-…` under `AppData`,
`Application Support` or `.config` / `.local/share`, and `…-Temp-claude-…-scratchpad`) are grouped under
`Claude Desktop (scratch)` by default. `renameProjects` and then `projectPattern` are applied first, so a
rule of yours can rename them or keep them apart. These rules are applied again at each update to the whole history,
archived answers included, without rewriting the archive. For sharing screenshots, **Folder names: Hidden** in the
Settings menu replaces every folder name with a deterministic label (`Folder 1`, `Folder 2`…) across charts, session
table, filters and CSV exports.

**Choices made on the page** (period, language, unit, theme, tools shown…) are kept by the browser, separately for each
address. The page opened by `/sonar dashboard` and the one of `conso-tokens serve` therefore each have their own: if their
figures differ, compare the selected period first.

</details>

<details>
<summary><strong>Antigravity: what is read, quotas and limits</strong></summary>

**Shown or read**: unticking Antigravity in the Settings menu only hides its view, in that browser: its
history stays complete. **Read Antigravity** decides, for this computer, whether its logs are read. Its choice is kept in
`page-settings.json`, in the data folder; `config.local.json` is never written. Turning it off never erases the
history already read, which comes back when you turn it on again; only a conversation that Antigravity deleted in the
meantime would be missing. The switch cannot be turned off when Claude Code has no data: the dashboard would be empty.

**What is read**: once that reading is on, `update` also reads the token counters, model and time of each answer in the
local Antigravity transcripts (`~/.gemini`, never written to), **never the conversation content**, and keeps them in
`archive-antigravity.json`, apart from Claude Code's. The folder and parent of each conversation (sub-agents) come from
Antigravity's own database, of which only the conversation id, parent and folder columns are read, never the titles or
previews. This needs Node.js 22.15 or later; otherwise, or if the database cannot be read, the folders come from the
previous runs and from the index kept by the sonar plugin, and a warning says so. All this is saved from now on, even if
Antigravity deletes a transcript later.

**Cost**: these answers are priced at public API rates (an equivalent, not a bill) in `donnees-antigravity.json` and in
eight tables of their own in `export/`: `jours_antigravity`, `projets_antigravity`, `modeles_antigravity`,
`heures_antigravity` (per hour of the day), `sessions_antigravity`, `compactages_antigravity`, `quotas_antigravity`
(weekly quotas) and `reglages_antigravity` (when the transcripts were read). They are never added to Claude Code's
figures, which do not change. In these tables, `null` means "not provided" or "unknown", not 0. Turning it off
removes them at the next `update`; the archive stays.

**The view**: the page opens on Claude Code the first time, then remembers your choice. Antigravity weeks are calendar
weeks, since each of its quotas has its own reset. Clicking a model keeps only that one everywhere except in the
folders, whose table does not know the model. "Data quality" says how much of the cost is at an assumed price, how many
replies have no price or are incomplete (missing counter or unpriced cache write), and what Antigravity does not
provide.

**Weekly quotas**: at the top of this view, a gauge shows the official percentage of the Gemini quota, and a folded line
the one of the Claude and GPT models. They come from the log of the [sonar](https://github.com/Gh0st113/sonar) plugin
for Antigravity (`~/.gemini/sonar/quota-log.jsonl`, or the `quotaLogPath` of the `config.json` next to it), never from an estimate, and the card says how old the reading is.
Without that plugin, the card only says that there is no reading. The seven days of each quota start on its first use,
not at a fixed time: until then, the card says that the week has not started. If Google resets a quota early, the pace
starts from that moment, as soon as the percentage drops by 5 points or more. An early reset under 5% goes unnoticed: the pace is
then too optimistic for a while. Under 2%, sonar keeps the old figure until the use goes past it. There is no cap in
dollars: the price of one point depends too much on the Gemini model.

What these costs cannot tell:

- **Thinking tokens**: Google bills them as output, but nothing proves that the `output_tokens` of the transcripts
  include them. If they do not, the cost is underestimated.
- **Cache writes** are not in the transcripts, so the cost is probably a little low for Claude models, and also for
  Gemini 4 models from January 12, 2027, when Google starts billing them. If cache writes are provided from that date,
  a non-zero cache write on `gemini-helium` (not covered by Google's announcement) is counted as an incomplete reply
  rather than `$0`.
- **Assumed price**: `gemini-4-hydrogen-tiered` is not on Google's
  [pricing page](https://aistudio.google.com/docs/pricing); it takes the price of Hydrogen. `aggregate` says so, and the
  `coutSuppose` column holds that part of the cost.
- **Gemini prices** are entered by hand (page read on December 30, 2026): `conso-tokens prices` does not update them.
  A model without a known price keeps its tokens, has no cost, and is reported.
- **Compactions** carry tokens but no model, so no price: they are kept apart, outside every total.
- **A quota shared between several people**: use by the others is in the percentage of the quota, but not in the costs.

</details>

<details>
<summary><strong>Resets, promotions, Fable on credits and manual readings</strong></summary>

**Reset types (`resets`)**: in list form (`[{ "when": "YYYY-MM-DDTHH:MMZ", "type": "…", "note": "…" }]`), `"weekly"`
(or `"hebdo"`) splits the all-models weekly window into segments, whereas `"fable"` splits the **5-hour session window**
and the **Fable weekly window** without cutting the all-models weekly cap. `"all"` splits all three at once: use it for
the reset button of *Settings > Usage* when it clears every meter. On the daily chart, each
declared reset is a rule in front of the bars: thin for `"weekly"`, dashed for `"fable"`, thick for `"all"`. On the
weekly chart and the weekly cap charts, a `↺` under the date marks each week (or Fable window) with a declared reset,
and `×2`, `×3`… says how many when there are several (on a cap chart, only the resets that clear that cap); weekly and
monthly tooltips of the trend chart give its date and note. The gauge of the current plan week starts again from the last
`"weekly"` or `"all"` reset: it takes the last official % read since then and adds what was spent after that reading.

**Usage promotions (`promotions`)**: while a promotion runs, the plan meters fill `multiplier` times slower (`2` =
twice the usage, from `0.1` to `10`) without a reset. Declare its `start` and `end` in UTC, otherwise a promotion
looks like off-PC usage or a changed cap. The gauge of the current plan week does not depend on it: it starts from the
last official percentage. `"fable": false` leaves Fable answers and the Fable weekly cap at the normal
rate (default `true`); `note` is limited to 40 characters. Periods must not overlap. Costs stay in real dollars; the
estimated caps are what you can really spend in each window. A window that is only partly in a promotion is marked
indicative, and its cap assumes the rest is spent at the rate in force when the window ends. Charts show promotions
as a gray band. After changing this key, run `conso-tokens update`.

**Fable on usage credits (`fableCredits`)**: on Pro and standard Team seats, Fable normally runs on usage credits, not
on the plan limits, so it should not count in the caps. Declare each period in UTC (`end` excluded, no overlap); without
`end`, it is still running, so it must come last. During these periods, Fable answers leave the weekly, 5-hour and Fable
caps, the slopes and off-PC detection. They stay in all cost totals and charts, and the weekly cap tooltip shows their
share. The plan week card gives them apart, next to the rest of the week, to match its gauge; only the Fable cap card leaves them out, since it shows what the plan counted. Nothing is deduced from `plans`:
Anthropic [included Fable in Pro limits](https://support.claude.com/en/articles/17506494-claude-fable-5-2-launch-offers)
from November 9 to 16, 2026 (11:59 pm PT), so for Pro the current period is `[{ "start": "2026-11-17T08:00Z" }]`.
Without this key, every Fable answer counts, as on Max. After changing it, run `conso-tokens update`.

**Manual readings (`readings.json` / `releves.json`)** in the data folder (optional, without sonar; under 10 %, a value
feeds the gauge but not the caps; `fable` and `fableReset` optional):

```json
[
  {
    "ts": "2026-01-07T18:30:00Z",
    "hebdo": 42, "hebdoReset": "2026-01-11T10:00:00Z",
    "cinqH": 15, "cinqHReset": "2026-01-07T21:00:00Z",
    "fable": 25, "fableReset": "2026-01-11T10:00:00Z"
  }
]
```

</details>

<details>
<summary><strong>Data, several PCs and tests</strong></summary>

- **Data location**: `data/` (or existing `donnees/`) in `plugin/dashboard/` for a clone, in `~/.conso-tokens/` for the
  npm package and `/sonar dashboard`. `CONSO_TOKENS_DIR` (absolute path or `~/…`) overrides both.
- **Keeping the history of an older clone**: *before* the first update, copy `config.local.json` and `data/` (or
  `donnees/`), which holds `archive-appels.json` with the answers purged by Claude Code after 30 days, from the old
  folder:
  - into `~/.conso-tokens/` if you use `/sonar dashboard` or the npm package (also `tarifs.json`, if you had updated it);
  - into `plugin/dashboard/` if you run the commands of a sonar clone. Leave the old `tarifs.json` behind: git tracks
    this file, and the old one would bring back old prices. Run `node cli.mjs prices` if you need newer ones.

  These are two separate archives. If `dataDir` is a relative path, adapt it to the new folder. Check that the page shows
  your whole history before you delete the old folder.
- **Sonar log or Claude folder moved elsewhere (Claude)**: when `quotaLogPath` (still read by `/sonar dashboard` even
  with `quotaLog` off) or `CLAUDE_CONFIG_DIR` is set in Claude, `/sonar dashboard` remembers whichever is set in
  `sonar-refresh.json` so Antigravity openings and background refreshes (`--auto`) reuse it too. Outside Sonar (npm,
  clone), pass `--quota-log <file>` or `CLAUDE_CONFIG_DIR`: the settings of Claude Code are never read.
- **Logs from another PC**: `conso-tokens aggregate --logs <path/.claude/projects>` (repeatable). Adding
  `--output <file>` outside the default `donnees.json` works in memory without modifying the archives or
  `donnees-antigravity.json`.
- **Incremental reading**: unchanged `.jsonl` files (same size and modification time) are skipped on subsequent runs and
  `archive-appels.json` is only rewritten when needed. Pass `--full` (to `update` or `aggregate`) to force re-reading
  all logs and rewriting the archive.
- **Tests & cross-check** (clone only): `npm test` runs unit, server, i18n and data consistency tests. `node
  compare-ccusage.mjs` compares daily totals against [ccusage](https://github.com/ryoppippi/ccusage) via `npx`
  (requires network, read-only).

</details>

<details>
<summary><strong>Hosting the page elsewhere</strong> (nginx, Caddy, TrueNAS)</summary>

`page/` is a standalone HTML5 site (ES modules + bundled D3.js v7, relative paths `./export/*.json`). Serve `page/`
(excluding `page/package.json` in a clone) alongside `export/` from any static HTTP server. Without the local Node
server, the **Refresh** card stays hidden automatically.

- Opening `page/index.html` directly over `file://` does not work (browsers block `fetch` on local files): either open
  the generated self-contained `data/dashboard.html` file over `file://`, or serve `page/` + `export/` over HTTP
  (`conso-tokens serve`, nginx, Caddy, TrueNAS…).
- **Sub-path** (e.g. `/conso/`): redirect `/conso` → `/conso/` (trailing slash required so `./export/_tables.json`
  resolves inside the sub-path).
- **Minimal exposure**: expose **only** `export/`, **never** the parent folder (`data/` or `~/.conso-tokens/`)
  containing `donnees.json`, `archive-appels.json`, `donnees-antigravity.json`, `archive-antigravity.json`,
  `readings.json`, `page-settings.json`, `sonar-refresh.json` and `config.local.json`.
- **Recommended hardening**: disable directory listing (`autoindex off` in nginx, no `browse` in Caddy), keep access
  private (LAN or authentication), and send:
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline';
    img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors
    'none'`
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
    `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`
  - `Cache-Control: no-store` on `export/*.json`

</details>

<details>
<summary><strong>Try with simulated data</strong> (manual generation and inspection)</summary>

`serve --demo` (above, or `node cli.mjs serve --demo` in a clone) generates 8 fixed-seed weeks with a simulated sonar
log (~$180 weekly cap, ~$120 for Fable), Fable and Mythos answers, a full reset used at about 90% of a busy week, and
simulated Antigravity conversations. It keeps the **Refresh** button functional, and cleans up on exit.

To generate and inspect the simulated files manually, run `demo/generate-demo.mjs` with a folder of your choice, then
point `CONSO_TOKENS_DIR` at the `.conso-tokens` folder inside it (outside the repository, which refuses it). `update` and `serve` then use the demo's config, which
turns `antigravity` on and declares the simulated reset (without it, the checks report a probable reset):

```powershell
# PowerShell, from plugin/dashboard/
$before = $env:USERPROFILE, $env:CONSO_TOKENS_DIR
$demo = Join-Path $env:TEMP "conso-demo-$(Get-Random)"
node demo/generate-demo.mjs $demo
$env:USERPROFILE = $demo
$env:CONSO_TOKENS_DIR = Join-Path $demo .conso-tokens
node cli.mjs update
node cli.mjs serve
```

Once the server is stopped (`Ctrl + C`), go back to your own data in that window:

```powershell
$env:USERPROFILE, $env:CONSO_TOKENS_DIR = $before
```

```bash
# macOS / Linux, from plugin/dashboard/
demo="$(mktemp -d)"
node demo/generate-demo.mjs "$demo"
CONSO_TOKENS_DIR="$demo/.conso-tokens" HOME="$demo" node cli.mjs update
CONSO_TOKENS_DIR="$demo/.conso-tokens" HOME="$demo" node cli.mjs serve
```

</details>

<details>
<summary><strong>Adding a language</strong></summary>

1. `page/glossary.js`: add an entry to `LANGUAGES` (example below) and the matching key in every `GLOSSARY` entry.

   ```js
   zh: {
     name: '中文', locale: 'zh-CN', decimal: '.', sep: ': ', currency: n => '$' + n, timeInfo: s => s,
     utcTime: (h, m) => `${h}:${m} UTC`, rangePhrase: (start, end) => (end ? `${start}–${end}` : start),
     ordinal: d => d,
   }
   ```
2. `page/labels.js`: add the same key in `PHRASES` (`types`, `buckets`, `causes`, `threads` and every sentence builder).
3. `page/index.html`: add `<span lang="zh">…</span>` next to each `<span lang="en">…</span>`.
4. `page/theme.css`: add `.cc:not(.cc-lang-zh) [lang="zh"]` to the language-hiding rule.
5. `../../test/dashboard/labels.test.mjs`: add the code to the expected language list and run `npm test` (any missing string fails the
   test).

</details>

<details>
<summary><strong>Limits of the method</strong></summary>

- "API-equivalent" is a comparative order of magnitude, not your actual subscription billing or `/usage` `%`.
- The weekly cycle (`weeklyReset`, default Sunday 10:00 UTC) applies to the full history; calendar days use `timeZone`
  (default `Europe/Paris`).
- Without sonar, the caps of Claude Code come from the "limit reached" messages and from manual readings. The Fable cap
  card only appears once a Fable weekly limit has been recorded.
- Off-PC usage is inferred from integer percentages (range shown when spotted; no cap if local share < 10 % or range
  > 25 %).
- An undeclared limit reset can skew that window's cap (`CHECKS` flags confirmed drops ≥ 3 pts on weekly and Fable
  weekly windows as probable resets; a reading under 10 % is not used to measure a cap).
- Claude Code deletes its logs after 30 days by default
  ([`cleanupPeriodDays`](https://code.claude.com/docs/en/settings-reference#cleanupperioddays)), except those of
  sessions run in Claude Desktop or Cowork. The local archive keeps the replies already read. Advisor tokens are counted
  from 0.3.1 onward; older archived answers cannot be recomputed.
- Plan changes (`plans`) apply to the whole transition week (marked indicative and excluded from comparisons).

</details>

## License

MIT

[semaine-claude]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-semaine-claude-en.png
[semaine-antigravity]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-semaine-antigravity-en.png
[plafond]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-plafond-en.png
[modeles]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-modeles-en.png
[tendances]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-tendances-en.png
[heures]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-heures-en.png
[dossiers]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-dossiers-en.png
[sessions]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-sessions-en.png
