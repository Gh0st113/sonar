# sonar

*[Version française](README.fr.md)*

**Your Claude and Antigravity limits at a glance, without leaving your conversation.**

Like a ship's sonar, it keeps scanning what lies around you, so you never hit bottom by surprise.

![Banner: 5h limit in red, week in green, warm cache in blood orange; in the footer, the cost](docs/bandeau.en.png)

- ⏱️ **Your limits**: where you stand on your 5-hour and weekly limits, and whether you are going too fast to make them last.
- 🔥 **Your cache**: still warm, or already cold (the next message will cost more).
- 💰 **The cost** of the session, at list price, and your **git branch**.
- 🔒 **Discreet**: no telemetry, no account to create. In Claude, it uses no tokens
  ([and in Antigravity?](#faq)).

**[Install in Claude](#install-in-claude)** · **[Install in Antigravity](#install-in-antigravity)** ·
**[Commands](#commands)** · **[FAQ](#faq)**

## What you see

### Reading a bar

Each bar is a race between **your usage** and **the time going by**. **Blue** is the distance covered together; after
that, the colour tells who is ahead.

![States of a bar: green, orange, red, then cache cooling soon in blue](docs/barres.en.png)

| Colour | What it means |
|---|---|
| 🟢 green | you have room to spare |
| 🟠 orange | you are going a bit too fast, or 70% of the limit is reached |
| 🔴 red | you are going far too fast: the limit comes well before the reset, or 90% of it is reached |

The **cache** bar empties with the time it has left. It turns blue just before it goes cold: sending a message at that
point avoids paying more.

### In Claude

| Where | What |
|---|---|
| **The footer**, below the prompt | the cache state (🔥 warm, ❔ uncertain, ❄️ cold) and the cost; in the terminal, the branch too |
| **The banner**, with `/sonar banner` | above the prompt, one bar per limit and one for the cache (which then leaves the footer) |
| **The pane**, with `/sonar` | every detail: reset times, daily budget, changed files, dashboard |

<img src="docs/panneau.en.png" alt="/sonar pane: limits, cache, branch, cost and quota history" width="480">

### In Antigravity

A panel beside the conversation, which follows your two limit groups: Gemini on one side, Claude and GPT on the other. The
**Antigravity CLI** (`agy`) can also show sonar below the prompt, with
[one setting to copy](docs/details.md#antigravity-cli-status-line).

<img src="docs/panneau-antigravity.en.png" alt="Sonar panel in Antigravity: limits, cache, repository and session, quota history" width="600">

<sub>Simulated previews, sample figures.</sub>

<a name="install"></a>

## Install in Claude

In a terminal, one line after the other:

```sh
claude plugin marketplace add Gh0st113/sonar
```
```sh
claude plugin install sonar@sonar-mods
```

Then start a new session in Claude Desktop (**Code** tab), or run `claude` in the terminal. In a session already open,
type `/reload-plugins`. The figures appear after the first reply.

<details>
<summary>Never opened a terminal, or "claude" or "git" not found? Step by step</summary>

**1. Open a terminal.** Windows: press the Windows key, type `PowerShell`, then Enter. macOS: Cmd + Space, type
`Terminal`, then Enter. Linux: your usual terminal.

**2. Install the `claude` command**, if `claude --version` does not print a number. Claude Desktop does not add it to the
terminal.

- Windows:
  ```powershell
  irm https://claude.ai/install.ps1 | iex
  ```
- macOS and Linux:
  ```sh
  curl -fsSL https://claude.ai/install.sh | bash
  ```

Nothing shows while it downloads: wait until the prompt comes back. Then close the terminal, open a new one and check with
`claude --version`. If anything goes wrong: [official guide](https://code.claude.com/docs/en/setup).

**3. Install git**, if `git --version` does not print a number: [download it](https://git-scm.com/downloads), then reopen
the terminal. Claude uses it to download sonar.

**4. Install sonar**: copy and paste the two install lines above, one at a time, pressing Enter after each. The first adds
sonar's catalogue, the second installs the mod.
</details>

<details>
<summary>Update or uninstall</summary>

New versions do not install themselves. In a terminal, type these two lines, then `/reload-plugins` in Claude:

```sh
claude plugin marketplace update sonar-mods
```
```sh
claude plugin update sonar@sonar-mods
```

To uninstall, in a terminal: `claude plugin uninstall sonar@sonar-mods`, then `/reload-plugins` in Claude.
</details>

## Install in Antigravity

You need [Node.js](https://nodejs.org) 22 or later, [git](https://git-scm.com/downloads) and Antigravity's
[`agy`](https://antigravity.google/docs/cli) command. In a terminal:

```sh
agy plugin install https://github.com/Gh0st113/sonar/tree/main/plugin
```

Restart Antigravity, then open **Plugins** > **Sonar** in the panel beside the conversation. You can also use its `+` menu,
the left sidebar, or type `/sonar` in the conversation (`/sonar:sonar` in the CLI).

<details>
<summary>Update, uninstall, CLI status line, troubleshooting</summary>

- **Update**: close Antigravity and your `agy` sessions, run the command above again, then reopen them.
- **Uninstall**: `agy plugin uninstall sonar`.
- **CLI status line**: one setting to copy, or to correct if you set it with 0.11.0 or earlier, see
  [docs/details.md](docs/details.md#antigravity-cli-status-line).
- **The install fails**: `node --version` must print 22 or more, and `git --version` and `agy --version` a number.
</details>

## Commands

| Type | To |
|---|---|
| `/sonar` | open the details |
| `/sonar dashboard` | open the [dashboard](#dashboard) in your browser |
| `/sonar banner` / `/sonar banner off` | add or remove the banner |
| `/sonar ttl` | show how long the cache lasts |
| `/sonar ttl 5m` / `1h` / `auto` | set that lifetime (`auto` finds it from the responses) |
| `/sonar hide` / `/sonar show` | hide everything / show it again |

In Antigravity, the banner shows only in the CLI, where you type `/sonar:sonar` instead of `/sonar`. The details and its
extra commands: [commands in Antigravity](plugin/README.md#commands).

## Settings

Language, clock, colour thresholds, items shown, protected branches, usage limit log:

- **Claude Desktop**: **+** button under the prompt, **Plugins**, **Manage plugins**, **Sonar**, then the **Settings** tab. A
  text or number you never set is empty: the default, written under it, applies. New sessions on this computer use your
  settings.
- **Claude Code in a terminal**: in a session, type `/plugin configure sonar@sonar-mods`.
- **Antigravity**: **Settings** button in the Sonar panel.

More on the options [in Claude](docs/details.md#options) and [in Antigravity](docs/details.md#antigravity-plugin).

## Dashboard

Want the big picture? `/sonar dashboard` opens **conso-tokens**, bundled with sonar: your plan week, the cost by day,
by folder, by model and by session, and the quota history. It needs [Node.js](https://nodejs.org) 22 or later.

| Claude Code | Google Antigravity |
|---|---|
| <img src="docs/dashboard/apercu-cockpit-en.png" alt="Claude Code dashboard overview" width="400"> | <img src="docs/dashboard/apercu-antigravity-en.png" alt="Antigravity dashboard overview" width="400"> |

<sub>Simulated data, not real usage.</sub>

It is 100% local: it counts your tokens and never keeps the text of your conversations. Its data keeps itself up to date in the background while sonar is active (settings `dashboardAuto`, `dashboardEveryMin`); the browser only opens on demand. The
[dashboard guide](plugin/dashboard/README.md) describes all the charts, the options and use without sonar.

## FAQ

<details>
<summary>Nothing shows up?</summary>

In Claude, that is normal before the first reply: Claude Code has not measured anything yet. If nothing appears after a
reply, type `/reload-plugins`. The mod works in sessions on your computer, not in cloud sessions.

In Antigravity, open **Plugins** > **Sonar** in the panel beside the conversation. Right after an install or an update,
restart Antigravity.
</details>

<details>
<summary>Why a faded figure with "≥"?</summary>

In a new session, Claude Code only gives your limits with the first reply. Meanwhile, sonar shows the last reading it
knows, faded: the real figure is at least that. A note such as "3h ago" gives its age.
</details>

<details>
<summary>Does it cost tokens?</summary>

In Claude: no. Sonar sends nothing to the model: it reads the figures Claude Code already receives and runs `git status`
on your computer.

In Antigravity: showing and refreshing the figures costs nothing, but like any plugin with a tool and a skill, sonar adds
their short description to what the model reads: about 700 characters, an estimated 180 tokens. Typing `/sonar` in a
conversation is a normal message to the model; the panel then refreshes on its own, without calling the model.
</details>

<details>
<summary>Which systems?</summary>

Sonar is tested on Windows and macOS, and on Linux in the terminal, with Claude Code and Antigravity's CLI. The Antigravity
desktop app has not been tested on Linux yet: [feedback welcome](https://github.com/Gh0st113/sonar/issues).

With Claude Code in the terminal, the bars are replaced by text.
</details>

<details>
<summary>I don't see the 5-hour or weekly limit.</summary>

In Claude, these limits only exist with a subscription. Sonar only shows the figures Claude Code has: the rest does not
appear.

In Antigravity, they come from the `agy` command: check that `agy --version` works in a terminal.
</details>

## Going further

- [How it all works, options and usage limit log](docs/details.md)
- What sonar reads and writes [in Claude](plugin/README.md#data-and-privacy) and
  [in Antigravity](plugin/README.md#data-and-privacy-1)
- [Repository layout, tests and releases](docs/maintaining.md)

## Credits and licence

Licence: [MIT](LICENSE).

- **[UI+ for Claude](https://github.com/LukasvanUden/ui-plus-for-claude)**, by Lukas van Uden (Windows support by
  DarkstarDEV), MIT licence: the gauges' time line takes its idea and colours. Up to 0.7.0, the sonar extension for Windows reused
  its code; files taken, licence and audit: `windows/PROVENANCE.md` (in French) at
  [commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb).
