# sonar

*[Version française](README.fr.md)*

**Your Claude usage limits at a glance, in Claude Desktop.** Sonar shows where you stand: 5-hour
limit, week, cache, session cost and git branch. It uses **no tokens**: it reads figures Claude Code already has.

![Banner: 5h limit in red, week in green, warm cache in blood orange; in the footer, the cost](docs/bandeau.en.png)

*Reconstructed from the mod's own drawing.*

## Install

You type a few commands, once, in a terminal. No programming knowledge needed: copy and paste the lines one at a time
and press Enter after each.

**1. Open a terminal.**
- Windows: press the Windows key, type `PowerShell`, then Enter.
- macOS: press Cmd + Space, type `Terminal`, then Enter.
- Linux: open your usual terminal.

**2. Install the `claude` command.** Claude Desktop does not add it to the terminal. First type `claude --version`:
if a version number shows up, go to step 3. Otherwise, install it:

- Windows:
  ```powershell
  irm https://claude.ai/install.ps1 | iex
  ```
- macOS and Linux:
  ```sh
  curl -fsSL https://claude.ai/install.sh | bash
  ```

The installer shows nothing while it downloads: wait until the prompt comes back. Then close the terminal and open a
new one, so it finds the new command, and check with `claude --version`. If anything goes wrong: [official setup
guide](https://code.claude.com/docs/en/setup).

**3. Install sonar.** The first line adds sonar's catalogue, the second installs the mod:

```sh
claude plugin marketplace add Gh0st113/sonar
```
```sh
claude plugin install sonar@sonar-mods
```

**4. Show it.** In Claude Desktop (**Code** tab), type `/reload-plugins` in an open session, or start a new session.
Without Claude Desktop (on Linux, for example), run `claude` in the terminal. The figures show up after Claude's first
answer.

**Update** (new versions do not install themselves): in a terminal, type these two lines, then `/reload-plugins` in
Claude.

```sh
claude plugin marketplace update sonar-mods
```
```sh
claude plugin update sonar@sonar-mods
```

**Uninstall**: `claude plugin uninstall sonar@sonar-mods`.

## Antigravity (Desktop & CLI)

Sonar also ships as a native **Antigravity** plugin in [`plugin/`](plugin/README.md#antigravity), sharing the same pace, cache, and git logic. Showing and refreshing the figures uses no tokens; having the plugin installed adds a short fixed text to what the model reads (see the [FAQ](#faq)):

- **Antigravity Desktop App**: bundles an **MCP App** (**Side Pane** `+` menu and **Global Sidebar**) with sonar's SVG gauges for both Gemini and Claude/GPT quota pools, live prompt cache countdown and last cache miss (with its cause) from `transcript.jsonl`, git branch, session tokens/cost, `/sonar` skill, and lifecycle hooks (`hooks.json`).
- **Antigravity CLI (`agy`)**: includes a `statusLine` script (`plugin/antigravity/bin/statusline.mjs`) that shows sonar in colour in the CLI status line (with, as an option, a one-line banner of pace gauges), directly below the `agy` prompt.

### Install in Antigravity

**1. Check what it needs.** In a terminal, each of these three lines must print a version number:
[Node.js](https://nodejs.org) 22 or later, git, and Antigravity's `agy` command.

```sh
node --version
```
```sh
git --version
```
```sh
agy --version
```

**2. Install sonar.**

```sh
agy plugin install https://github.com/Gh0st113/sonar/tree/main/plugin
```

Up to 0.11.0 this address ended in `/antigravity`: that one no longer works.

**3. Show it.** Open **Sonar** from the Side Pane `+` menu, the left sidebar, or type `/sonar` (`/sonar:sonar` in the `agy` CLI).

**4. Status line in the CLI (optional).** Open `.gemini/antigravity-cli/settings.json`, in your user folder, with a text
editor.
- If the file does not exist, create it and paste the whole block for your system.
- If it already holds settings, keep them: copy only the `"statusLine": { … }` part inside the existing outer braces, with
  a comma between it and its neighbours.
- If it already has a `statusLine`, replace that one. On Windows, the command given here up to 0.10.1 did not work.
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

**Update**: run the command of step 2 again, it replaces the installed copy, then restart Antigravity: until then, an open
window or `agy` session may still look for the old files. Sonar does not rewrite `.gemini/antigravity-cli/settings.json`
automatically; use the migration above if your command still names `sonar/bin/`. **Uninstall**: `agy plugin uninstall sonar`.

## What you see

### The footer, always there

![Footer: warm cache and session cost](docs/pied.en.png)

Below the prompt, on the right, before the model name:
- 🔥 the cache is **warm**, ❔ **uncertain** (between 5 min and 1 h while its lifetime is unknown), ❄️ **cold** (the
  next message will cost more); when `/sonar banner` is on, the cache moves to the banner;
- the session **cost**, at list price;
- in the terminal, the git **branch**. Claude Desktop already shows it on the left of the same bar, so sonar does not
  repeat it there: `/sonar` still gives it, in orange when it is protected (`main`, `master`…).

### The banner, optional

Type `/sonar banner` to show, above the prompt, one bar per limit and one for the cache.

Each bar is a race between **your usage** and **the time going by** in the window (5 hours or the week). **Blue** is
the distance both have already covered together. After that, the colour tells who is ahead:

![States of a bar: green, orange, red, then cache cooling soon in blue](docs/barres.en.png)

- **green**: time is ahead, you are using less than an even pace;
- **orange**: your usage is ahead, a bit too fast;
- **red**: at this pace you will hit the limit before it resets;
- whatever the pace, the bar also turns **orange** from 70 % of the limit and **red** from 90 %;
- the **cache** bar empties with the time it has left and turns **blue** just before it goes cold: sending a message
  before then avoids paying more.

### The details, with `/sonar`

![/sonar pane: limits, cache, branch and cost](docs/panneau.en.png)

`/sonar` opens a pane with every detail: reset times, daily budget, share of the cache reused, changed files, cost, and
a **Dashboard** button. Close it with its cross.

## Usage dashboard (`conso-tokens`)

Sonar bundles the full **conso-tokens** dashboard (100 % local, offline, zero npm dependencies, no background server):
where your plan week stands, API-equivalent cost by week/day/folder/model/session, cache rebuilds, and quota history for
both **Claude Code** and **Google Antigravity** (kept strictly separate).

| Claude Code | Google Antigravity |
|---|---|
| <img src="docs/dashboard/apercu-cockpit-en.png" alt="Claude Code dashboard overview" width="400"> | <img src="docs/dashboard/apercu-antigravity-en.png" alt="Antigravity dashboard overview" width="400"> |

<sub>Simulated data (`plugin/dashboard/demo/generer-demo.mjs`), not real usage.</sub>

- **From Sonar** (requires [Node.js](https://nodejs.org) 22+): run `/sonar dashboard` or click **Dashboard** in the
  Sonar pane/panel to update your local archive and open `~/.conso-tokens/data/dashboard.html` in your browser. It reads
  local transcripts (token counts, models, timestamps and folders only — never conversation text) plus Sonar's
  `quota-log.jsonl` when `quotaLog` is enabled.
- **The open page keeps itself up to date**: for 7 days after you open it, Sonar redoes the file after your answers, at
  most every 3 minutes, and the page reloads when you come back to it, or within a minute or two if it stays visible
  beside the app. A **Reload** link does the same by hand.
- **Standalone / local server**: you can also run `npx conso-tokens serve --demo` or install it globally
  (`npm install -g conso-tokens`) for the live local server with the in-page **Refresh** button.
- **Full dashboard guide** (all charts, `config.local.json` options, static hosting): see
  [plugin/dashboard/README.md](plugin/dashboard/README.md).

## Commands

| Type | To |
|---|---|
| `/sonar` | open the details |
| `/sonar dashboard` | update and open the bundled usage dashboard in your browser (needs Node.js 22+) |
| `/sonar banner` | add the banner |
| `/sonar banner off` | remove the banner (in the desktop app, its × top right does the same) |
| `/sonar ttl` | say how long the cache lasts, and whether that is forced |
| `/sonar ttl 5m` / `1h` / `auto` | set the cache lifetime (`auto` finds it from the responses) |
| `/sonar hide` / `/sonar show` | hide everything / show it again |

In the Antigravity CLI (`agy`), plugin slash commands use the `/sonar:sonar` prefix (for example `/sonar:sonar banner`).

## Settings

Language, clock, colour thresholds, items shown, protected branches, usage limit log:

- **Claude Desktop**: **+** button under the prompt, **Plugins**, **Manage plugins**, **Sonar**, then the **Settings** tab. A
  text or number you never set is empty: the default, written under it, applies. New sessions on this computer use your
  settings.
- **Claude Code in a terminal**: in a session, type `/plugin configure sonar@sonar-mods`.
- **Antigravity**: **Settings** button of the Sonar panel.

More on the options [in Claude](docs/details.md#options) and [in Antigravity](docs/details.md#antigravity-plugin).

## FAQ

<details>
<summary>Nothing shows up?</summary>

In Claude, that is normal before the first answer: Claude Code has not measured anything yet. If nothing appears after an
answer, type `/reload-plugins`. The mod works in sessions on your computer, not in cloud sessions.

In Antigravity, open **Sonar** from the Side Pane `+` menu. Right after an install or an update, restart Antigravity.
</details>

<details>
<summary>Why a faded figure with "≥"?</summary>

In a new session, Claude Code only gives your limits with the first answer. Meanwhile, sonar shows the last reading it
knows, faded: the real figure is at least that. A note such as "3h ago" gives its age.
</details>

<details>
<summary>Does it cost tokens?</summary>

In Claude: no. Sonar sends nothing to the model: it reads the figures Claude Code already receives and runs `git status`
on your computer.

In Antigravity: showing and refreshing the figures costs nothing, but like any plugin with a tool and a skill, sonar adds
their short description to what the model reads: about 700 characters, or 180 tokens by estimate. Typing `/sonar` in a
conversation is a normal message to the model; the panel then refreshes on its own, without it.
</details>

<details>
<summary>Which systems?</summary>

Windows (Claude Desktop and terminal) and Linux (terminal). macOS should work but has not been tried yet:
[testers welcome](https://github.com/Gh0st113/sonar/issues). In the terminal, the bars are replaced by text.
</details>

<details>
<summary>I don't see the 5-hour or weekly limit.</summary>

In Claude, these limits only exist with a subscription. Sonar only shows the figures Claude Code has: the rest does not
appear.

In Antigravity, they come from the `agy` command: check that `agy --version` answers in a terminal.
</details>

## Going further

How it all works, the settings (thresholds, language, protected branches…), the usage limit log and the tests are
described in [docs/details.md](docs/details.md). For repository layout, CI and releases, see
[docs/maintaining.md](docs/maintaining.md).

*(Like a ship's sonar: it keeps sounding what lies around you so you never hit bottom by surprise.)*

## Credits and licence

Licence: [MIT](LICENSE).

- **[UI+ for Claude](https://github.com/LukasvanUden/ui-plus-for-claude)**, by Lukas van Uden (Windows support by
  DarkstarDEV), MIT licence: the gauges' time line takes its idea and colours. Up to 0.7.0, the sonar extension for Windows reused
  its code; files taken, licence and audit: `windows/PROVENANCE.md` (in French) at
  [commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb).
