# Changelog

All notable changes to `conso-tokens` are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/)
(0.x: a minor version may change behaviour).

## [Unreleased]

### Changed

- The sonar background refresh (`update --sonar --auto`) now runs whenever sonar is active, even before the dashboard
  was ever opened: the first run creates `~/.conso-tokens` and `dashboard.html`. It never opens the browser — only
  `/sonar dashboard` or the **Dashboard** button does. The 7-day window after an opening is gone; `openedAt` is still
  recorded in `sonar-refresh.json`, which older bundled cli.mjs read.
- A background run that finds nothing new rewrites nothing: aggregate keeps the previous `donnees.json` (and its
  date), export writes only files whose content changed, and `update --sonar --auto` skips the export entirely when
  neither aggregated file changed.
- The background refresh waits `--auto-delay` (10 s, passed by both sonar launchers) after the throttle check and
  before the lock, so the last answer's transcript lines are flushed to disk and included in that run.
- New sonar settings `dashboardAuto` (on/off, default on) and `dashboardEveryMin` (minimum minutes between runs, 1 to
  1440, default 3), forwarded to the cli as `--auto-gap`; the open page also checks for fresh data every 30 s instead
  of every 60 s while visible but idle.

### Removed

- `serve --demo` and the simulated data generator are no longer part of the package: the option is now rejected as
  unknown. With `CLAUDE_CONFIG_DIR`, `SONAR_DATA_DIR` or `SONAR_AGY_QUOTA_LOG` set, the demo could show real local data
  instead of simulated data only (nothing left the computer). The generator remains in the repository, for tests and
  screenshots.

### Fixed

- Trends card, both views: moved the model legend below the subtitle, right above the chart (matching the other chart
  cards), so switching between `Days`, `Weeks`, and `Months` when many models are active no longer wraps and shifts the
  controls across the card, and hid empty legend rows (Gh0st113/sonar#139).
- Atomic writes retry a transient Windows rename error (`EPERM`/`EACCES`/`EBUSY`, 4 attempts 25 ms apart) instead of
  aborting the update when a browser or Defender briefly holds `dashboard.html` or an export file open.
- A folder, model or session named like an `Object.prototype` key (`constructor`, `toString`…) no longer corrupts the
  totals or crashes the aggregation: accumulators use null-prototype maps and price lookups check own keys.
- The sonar quota log keeps its history past rotation: the rotated `quota-log.<timestamp>.jsonl` archives beside the
  active file are read too (oldest first), so weekly cap projections and slopes no longer disappear when the log
  reaches 3 MiB.
- A background refresh (`update --sonar --auto`) that carries `--quota-log` records it in `sonar-refresh.json`, so a
  later run without the option (the other app, an older plugin) replays the current path instead of a stale one.
- An `--auto` carrying `--quota-log` is checked against the saved Claude profile even without `--claude-dir`, so the
  default profile cannot overwrite another profile's tracker; a bare `--auto` remains available to Antigravity.
- English texts write percentages the English way (`100% weekly`, not `100 % weekly`), like the figures formatted by the
  browser. The column titles of the English cap CSV files change with them: `100% weekly` and `100% Fable`.

## [0.16.0] - 2026-12-30

### Added

- `--antigravity` (`update`, `aggregate`) turns the Antigravity reading on if no choice is saved. `/sonar dashboard` uses
  it when Antigravity is on the computer.
- The first run also points out another archive found in `~/.conso-tokens` or in the clone.
- The `dashboard.html` opened by sonar keeps itself up to date, without a server: for 7 days after an opening, sonar redoes
  the file after an answer, at most every 3 minutes, and the page reloads when you come back to it, or within a
  minute or two if it stays visible while you work elsewhere. It waits while you use it, and when a reload would lose a
  filter or a sort. A Reload link next to the age of the data does it by hand.

### Changed

- The code now lives in the sonar repository (`plugin/dashboard/`). To keep the history of an older clone, see "Data,
  several PCs and tests" in the README before the first update.
- In a clone, a data folder or `CONSO_TOKENS_DIR` placed inside the repository is refused, except `data/` and `donnees/`
  of the dashboard, for `update` and `prices` alike.
- The `DÉPÔT` line only lists changes in the dashboard folder.

### Fixed

- In a clone of sonar, the archive in `plugin/dashboard/data` is used again, instead of a new one in `~/.conso-tokens`.
- Antigravity quotas: a log moved with sonar's `quotaLogPath` is found whichever app starts the update.
- The dashboard opened from one app no longer drops the limit readings that the other app keeps elsewhere.
- Opening the dashboard, `conso-tokens update` and the Refresh button wait for an update already running (Refresh: 4 s)
  instead of failing at once.
- With no Claude Code log and Antigravity turned off, `--antigravity` says that there is nothing to read instead of
  writing an empty page.
- Windows: Refresh no longer flashes console windows when `conso-tokens serve` runs without a console.
- `CLAUDE_CONFIG_DIR` passed by Sonar (`--claude-dir`) is preserved in `sonar-refresh.json` across Claude and
  Antigravity clicks and `--auto` runs (and cleared on return to the default Claude profile) instead of falling back to
  `~/.claude/projects`.
- Standalone `dashboard.html` holds back an automatic reload if the new export (`consoSourcesDonnees` in
  `dashboard-date.js`) or another tab's tool settings (`cc-outils`, `cc-ouverture`) would switch the displayed tool.
- `conso-tokens update` and `conso-tokens serve` no longer let an inherited `CONSO_TOKENS_ATTENTE_MS` override their
  lock wait.
- Antigravity: from `2027-01-12`, non-zero `gemini-helium` cache writes (absent from Google's Gemini 4 cache-write
  pricing) keep an unknown write cost (`null`, with total cost `null` if no other counter is provided), count as
  incomplete replies, and emit a console warning during `aggregate` (zero-token writes still cost `$0`).
- Local server: switching "Read Antigravity" restores the previous `page-settings.json` state (deleting it if it was
  absent or damaged) if the update fails before `export` (`aggregate` failure, `409` busy, or unexpected error), and
  keeps the new choice if `export` fails after `aggregate` succeeded; `exporter.mjs` ignores already-removed
  Antigravity table files when cleaning up.
- `conso-tokens aggregate --output <file>` pointing outside the default `donnees.json` now runs Claude Code in memory
  without taking the data-directory lock or modifying `archive-appels.json`, `page-settings.json`,
  `archive-antigravity.json`, or `donnees-antigravity.json` (refuses when no Claude Code logs are found, and rejects
  any other path inside the data folder with exit code 2).
- `conso-tokens prices` now keeps a retired model's valid long-context tier alongside its base price (reading both from
  the same prior `tarifs.json`, falling back to the bundled file only when the target is absent or not a JSON object,
  and discarding malformed prior entries or tiers removed from a model still on the Pricing page)
  (Gh0st113/conso-tokens#208).
- Claude Code logs: `assistant` lines lacking a non-empty string reply identifier (`message.id`, `requestId`, or `uuid`,
  excluding literal `'undefined'`) are now skipped and counted as unreadable (`illisibles`) instead of colliding under
  key `'undefined'` (`'undefined:advisor:<n>'`), and any legacy `'undefined'` keys in an existing archive are purged
  automatically (Gh0st113/conso-tokens#210).
- Documentation: both READMEs now note that Sonar's quota log is off by default (`quotaLog: true` in Claude,
  `/sonar log on` in Antigravity) and include `ordinal` in the `LANGUES` example (Gh0st113/conso-tokens#212).
- Antigravity: `conso-tokens aggregate` now prints an unknown cost in its console summary (and on the assumed-price and
  unpriced-cache-write lines) instead of `0.00 $` or "underestimated" when the corresponding cost is `null`
  (Gh0st113/sonar#124).
- Windows: an update that starts just as another process releases the data-folder lock (`.agreger.lock`) now waits
  instead of failing with `EPERM`, while still failing immediately on an unwritable directory (Gh0st113/sonar#130).

## [0.15.0] - 2026-12-26

### Upgrading from an earlier version

- Restart `conso-tokens serve` if it is running, then click Refresh once: the new gauges per counter, the token detail of
  the sessions and the marks on folders come from the updated export.
- Nothing to change in `config.local.json`.

### Added

- Antigravity view: a quota whose week has not started yet says so. Antigravity opens the week of each quota on its first
  use, not at a fixed time: until then the card used to show a temporary reset date as if the week was running.
- Demo (`serve --demo`): Mythos answers, the Fable weekly cap card, and a full reset used in a busy week, so that the
  cards that depend on them can be seen without real data.

### Changed

- Weekly card, both views: the time marker and the share of the week gone now show from the start of the week, and right
  after an early reset. They used to wait for 24 hours. The forecast still does.
- Weekly card, both views: after an early reset, the title gives the reset, since the gauge, the marker and the pace all
  start from it. It used to give the start of the week, which now stands next to the total of the whole week. For
  Antigravity, the title gives the time of the reading that saw the reset, or says that the time is unknown.
- Claude Code view, in tokens: the note about tokens left the top bar, which it made almost twice as tall. What it said
  is now in the help of the "Data quality" card (#191).
- Tokens view: the summary at the top and the cache rebuilds now write the word "tokens" next to their amounts.
- Weekly cap CSV: a last column gives the output tokens used, which only the table showed.
- Tokens view: the "Per active day" figure is now titled "Tokens per active day".
- Antigravity view, trends by week: with "all" or a calendar year, the empty weeks up to the last reading now show, as
  in the Claude Code view.
- Antigravity view: the help of the "Data quality" card also says what is out of scope and how to update the data.
- Tokens view, sessions, both views: the table keeps the 30 sessions with the most tokens. It used to keep the 30
  costliest, as it still does in dollars.
- Tokens view, weekly cap table: the range now shows below the cap, converted to output tokens like the cap itself. In
  both units, it is left out when both ends read the same; the details of the week still give it in dollars.
- "Where the tokens go", in dollars, both views: the cost and its bar come first, and the token count says "tokens".
- Hours grid by week, both views: the title says that a week runs from Monday to Sunday.
- Weekly cap, week cut by a declared reset: the table now shows one gauge per counter, before and after the reset, each
  with its own use, cap and state, and the chart one bar and one cap per counter. The page used to compare the use of the
  whole week with the cap of one part, so the cap looked exceeded. Click Refresh once to get it. The CSV keeps one row
  per week.
- Fable weekly cap, window cut by a declared `fable` or `all` reset: same change. The table gives the total, then one row
  per counter; the chart shows one bar per counter, and its cap if known. Click Refresh once to get it.
- Trend chart by week, weekly cap and Fable weekly cap: the `↺` of a declared reset now sits under the date of the week.
  It used to stand above the bars and the caps, sometimes far from the week it marks. With several resets in one week,
  it also gives their number (`↺×4`).
- README, in both languages: new screenshots, made with the new demo.

### Fixed

- Weekly cap and Fable weekly cap: a reset declared for a later date no longer cuts the week before that date. The trend
  chart no longer shows it before then either.
- Fable weekly cap: when all the Fable use came from outside this PC, the cap said $0. It is now unknown, or "at least"
  the use of the costliest counter in the tooltip. A lower bound of $0 is no longer written, on both cap cards.
- Fable weekly cap: "cut by Fable reset" now says "cut by a reset", since a full reset cuts the window too.
- Tokens view, weekly cap help and 5-hour windows: the text spoke of a cost while the chart shows output tokens.
- Tokens view, Fable weekly cap: the text said that the table keeps both units; what was used is in dollars only.
- Claude Code view: without a recent official percentage, the gauge of the plan week card, and its forecast, depended on
  the dollars / tokens button. The same week could show 60% in dollars and 90% in tokens, or fit in the plan in one unit
  and not in the other. Both now come from the dollars, which are closer to what the plan counts. In tokens, the cap
  written on the card matches the gauge (Fable credits aside). The forecast of a week that is only partly in a promotion
  is fixed the same way.
- Claude Code view, sessions: the card promised the token detail in the CSV, but the file only had the total. It now has
  the tokens per type, and so does a new tooltip on each session, as in the Antigravity view. Click Refresh once to
  update the sessions already exported; until then, a note at the top of the page says so.
- Claude Code view, sessions: a session where some replies come from a model without a price is now marked "partial
  cost", even when that model is not the main one. If the known part rounds to $0, the cost is "unknown".
- Work folders, in dollars: a folder where every reply comes from a model without a price showed $0 in the Claude Code
  view. Its cost is now "unknown", with a "no price" mark. In both views, a folder where only some replies have no
  price, or lack a counter (Antigravity), is marked "partial cost". Click Refresh once to update the folders already
  exported; until then, a folder at $0 reads "unknown".
- Plan week card, with `fableCredits`: the amount included Fable on credits, while the gauge left it out. The card now
  gives the credits apart, so the amount, the cap and the gauge match.
- Weekly cap, with `fableCredits`: "incl. Fable on credits" was in tokens below an amount in dollars, or the reverse.
- Plan week card, in tokens: "1 output tokens" (and "0 jetons" in French) now agree with the number.
- Sessions: a small known cost that rounds to zero now reads "< $0.01", not "$0".
- Tokens view, hours scale: missing token counts now read "not provided", as in the rest of the page, not "unknown".
- Antigravity view: the help said that the quotas of Antigravity were not shown yet.
- Claude Code view: the help of the plan week card said that it covers this PC only. That is true of the dollars and the
  tokens, but the gauge also counts usage detected elsewhere by the readings.

## [0.14.0] - 2026-12-25

### Upgrading from an earlier version

- Restart `conso-tokens serve` if it is running: a server left open from before cannot serve the new page.
- Antigravity never turned on: nothing to do, it stays off.
- `antigravity` already set in `config.local.json`: nothing to do either. That key still wins, and the new "Read
  Antigravity" switch is shown but locked.
- To use the switch instead of the key:
  1. Remove the `antigravity` key from `config.local.json`, without leaving a comma before the closing brace.
  2. Reload the page.
  3. Turn the switch on.

  Between steps 1 and 3, do not click Refresh or run `conso-tokens update`: the Antigravity view would go away until
  the switch is on. The history already read is kept in any case.

### Added

- Settings menu: "Tools shown". Tick the tools you want in the selector, and move them up or down. With a single tool
  ticked, its view opens directly and the selector goes away. "When the page opens" says which tool comes first: the
  last one viewed, as before, or always the one at the top of the list. These choices stay in the browser and only hide
  a view.
- Settings menu: "Read Antigravity". Turns the reading of the Antigravity logs on or off for this computer, without
  editing a file. The choice is kept in `page-settings.json`, in the data folder; `config.local.json` is never
  written. Turning it off asks first, and never erases the history already read: it comes back when you turn it on
  again.

### Changed

- Without any choice yet, the page opens on the first tool that has data. It used to open on an empty Claude Code view
  for someone who only uses Antigravity.

## [0.13.0] - 2026-12-25

### Added

- Antigravity view: a card for the plan week, like the one of Claude Code. The gauge shows the official percentage of
  the Gemini quota as last read, how old that reading is, the time left before the reset, and the pace of the week. The
  quota shared by the Claude and GPT models of Antigravity is in a folded line under it, with its percentage. The
  readings come from the log of the sonar plugin for Antigravity (`~/.gemini/sonar/quota-log.jsonl`), so use by other
  people or devices on the same quota counts too. A reset that Google makes early, without changing the planned date, is
  recognised from a drop of 5 points or more: the pace then starts from it. When the planned reset has passed without a
  new reading, the gauge says so instead of showing the old figure.
- Exports: new table `quotas_antigravity`, so 27 tables with that source on, still 19 without it. Run `conso-tokens
  update` once after the upgrade.
- Claude Code view: Mythos has a colour of its own, orchid. It used to be grey.
- Antigravity view: the two most recent GPT models have a colour, lavender then indigo. They used to be grey.

### Changed

- Antigravity view: new colours for the Gemini models, taken from the light of each element: black for Carbon (white in
  the dark theme), yellow for Helium, pink and blue for Hydrogen, green for Neon. They no longer look like the colour of
  another model in the Claude Code view, except Carbon: black on purpose, close to the oldest Opus in the light theme.
- README, in both languages: shorter, about Claude Code and Antigravity alike, with one screenshot and a short text per
  question instead of long lists. The quick start says how to keep the logs of Claude Code for more than 30 days and how
  to turn Antigravity on. The details, static hosting included, are in the folded blocks at the end.

### Fixed

- Claude Code view: the gauge of the plan week card starts from the last official percentage every week, as it already
  did after a declared reset, then adds what was spent since. It used to divide the spending by an estimated cap. The
  gauge now shows from the first readings of the week, even under 10%, and during a usage promotion ("2x usage"),
  including one that is not declared in `promotions`. Run `conso-tokens update` once after the upgrade.
- "Settings" menu with the keyboard: Shift+Tab out of it closes the panel, as Tab already did. On a wide screen, Tab
  reaches "Settings" and the GitHub icon after the links of the sidebar, in the order shown.

## [0.12.0] - 2026-12-25

### Added

- A "Settings" menu at the bottom of the sidebar (at the top on a phone): language, theme, folder names, and the version
  of conso-tokens when the page comes from the local server. It replaces the three separate buttons.
- A GitHub icon next to "Settings" opens the source code in a new tab. Nothing is loaded from GitHub before the click.
- Theme "Auto" follows the system again. Until now, one click on "Dark" or "Light" was final.
- Age of the data, under the sentence at the top of both views: "Data updated 12 min ago", then the date in the warning
  colour once it is more than 24 hours old. Each source has its own. The page used to give a time only just after a
  click on Refresh, and lost it on reload.
- Exports: `genereLe` (when the logs were read) in the `reglages` table, and a new `reglages_antigravity` table with the
  same field for Antigravity: 26 tables with that source on, still 19 without it. After the upgrade, run
  `conso-tokens update` once: until then, the age is not shown and the plan week card (below) only gives the time left.
- A page left open follows the clock: at midnight and at the weekly reset, it redraws what depends on the date.
- Both views: in the trends by day, the current day has a dashed outline and says "in progress", as the current week
  and month already do, because its total is not final.
- Both views: the main figure also shows the total of the current day, or of the last active day when the data is older,
  in the chosen unit. The sentence at the top adds the change in % from the previous period, except when a figure is
  incomplete, when both amounts read the same, or above +999%.
- Claude Code view: the plan week card shows the pace of the week. A mark on the gauge gives the share of the week
  already gone, and a line under it gives the time left before the reset. A label says where the plan will be at the
  reset, or when the cap will be reached if that comes first. In the first 24 hours, on data over 24 hours old, or
  without a known cap, only the time left is shown.

### Changed

- The "Weekly reset" card of the sidebar is gone. The next reset and the details of the cycle are in the plan week card,
  under "Cycle details". The "default cycle" warning is there too, and now also shows when the setting is unreadable or
  invalid (a reset at "25:00").
- The five foldable notes read from top to bottom: names on the left, explanations on the right, or below when the
  panel is narrow. Most of them used to run in two columns, and two were not in a logical order. On a touch screen,
  their titles are easier to tap.

### Fixed

- Claude Code view: after a declared weekly reset, the gauge of the plan week card, and the pace that depends on it, start
  from the last official percentage read since the reset, then add what was spent after it. They used to divide the
  spending by the cap measured before the reset, and could be more than 10 points off, either way. Usage off this PC
  since the reset now shows on the gauge too. Two new columns of `plafondsHebdo` feed it (`pctDepuis` and
  `horsDepuis`): run `conso-tokens update` once after the upgrade.
- Antigravity view: when no selected reply has a known context size, the "Context size" card says so. It used to say "not
  counted here", although no count was shown.

## [0.11.0] - 2026-12-25

### Added

- Antigravity view: context size of the replies, and cost share per token type, for the whole archived history (#152).
  `modeles_antigravity` gets ten columns for it; the number of tables and the Claude Code exports do not change. After
  the upgrade, run `conso-tokens update` once: until then the page says that the export comes from an earlier version.
- Both views: the token types card says how many replies have no known price, since their cost is missing from the bars.

### Fixed

- Antigravity sessions: "Max context" ignores the replies whose input or cache read is missing. Their partial sum passed
  for the whole context; the value is now "not provided" when no reply of the session has both counters.

## [0.10.3] - 2026-12-23

### Added

- Claude Code view: after a declared reset, the gauge of the current plan week starts again from that reset, against the
  cap already measured. It used to disappear. Five new columns of `plafondsHebdo` feed it (`depuisReset` and others).
- Weekly cap chart: a `↺` on each week with a declared reset, whose bar can exceed its dot, with a legend and a note.
- Weekly cap table: sort by column, and open a week for its resets, cap range, output tokens and off-PC share. Hovering a
  row highlights the same week on the chart.
- Slope and 5-hour charts: they scroll sideways, with an overview strip like the hours grid.
- 5-hour windows chart: the legend explains the minimum, median and maximum bars.

### Changed

- Both views: the week or month in progress has a dashed outline and full colours. Faded, the latest Opus looked like an
  older version in the dark theme.
- Weekly cap table: redrawn, most recent week first, with a short state, a bar with the cap mark and short dates. The cap
  in output tokens moves to the tokens view and to the details; the CSV is unchanged except for the reset wording.
- Slope and 5-hour charts: full width, one below the other.
- Cache rebuilds: causes without any case are no longer listed.

### Fixed

- Both views: switching source then period quickly could leave the dates of the previous chart above the hours grid.
- Weekly caps: a full reset was called a weekly reset, and its time was shown in UTC instead of the page time zone.
- Slope and 5-hour charts: dates are no longer cut at the edges or stuck together.
- Antigravity view: "Where the tokens go" no longer talks about costs it does not show.

## [0.10.2] - 2026-12-23

### Changed

- Claude Code view: the four other collapsible notes (weekly cap and "Off PC", dot types, cache rebuild causes, cycle
  details) are now short items with bold lead-ins, in two columns where the card is wide enough, like "How these figures
  are made".

### Fixed

- Collapsible notes, checked against the code: when a week has no dot, sonar as a source of the readings, the 8-point
  minimum gap of a slope, pauses among the causes of a rebuild, and the current name of the `weeklyReset` key. In "How
  these figures are made": what is read from the logs, remote Cowork as out of scope, and assumed prices.
- Claude Code view: declared resets had disappeared from the default view since the single trend chart of 0.10.0, which
  drew them per day only. Weeks with a declared reset now carry a `↺` with its own legend, and the weekly and monthly
  tooltips give the type, date and note of each reset. Per day, the lines are drawn in front of the bars and in the text
  colour: they were the colour of the Opus bars, which could hide them.
- Tooltips wider than their card wrap instead of overflowing.

## [0.10.1] - 2026-12-23

### Changed

- Model colours: Claude Opus and Sonnet now dynamically grade their three latest versions across the full history from
  vivid to patinated (falling back to neutral grey for older ones, with no hardcoded version list), and the Antigravity
  view reuses the flagship Opus and Sonnet hues; all hues remain checked for colour-blind readers.
- Both views: redesigned "At what hours" with a top strip of the four 6-hour time blocks (micro-gauges and `PEAK`
  badge), an explicit `Days | Weeks | Months` switch (default `Days`, persisted, keeping compact daily tiles even on
  short periods and past 120 or 600 days), an overview minimap bar in `Days` mode (interactive when the grid scrolls),
  a peak-slot marker on the typical week, and a quantified 6-step heat scale.
- Both views: "How these figures are made" is now a collapsible note inside "Data quality" in the Claude Code view as
  well, laid out in two columns on wide screens with shorter items and bold lead-ins.

## [0.10.0] - 2026-12-22

### Added

- Claude Code view: hours of the day and days of the week, one card per model, and a gauge of the current plan week in
  two tones, this PC and spotted off-PC usage. Clicking a model filters the key figures, trends, hours, token types,
  context sizes and sessions (#152).
- Antigravity view: weeks and months, next to days. They are calendar weeks, since the plan is not known (#152).
- Two more tables in the export, `details` (per day, plan week and model) and `heures` (per hour and model): 19 tables,
  or 25 with `antigravity` on. The 17 earlier ones do not change. Until the next `update`, the page works with the
  former export and says what is missing (#152).

### Changed

- Claude Code and Antigravity now share one page layout: plan gauge, key figures, models, trends, hours, token types and
  context, folders, sessions, data quality, then what only Claude Code has (caps, cache rebuilds). Their figures are
  still never added together (#152).
- Days, weeks and months are one chart, stacked by exact model. Claude models have new colours, checked for colour-blind
  readers; versions of Sonnet, Haiku or Fable share the colour of their family (#152).
- Claude Code view: the cost of a model without a price reads "unknown" instead of $0, amounts under $10 show their
  cents, and sessions show their start in local time. Sorting sessions by identifier is gone (#152).

## [0.9.1] - 2026-12-22

### Changed

- Antigravity view: the dollars / tokens switch now also applies to the averages per reply and per session, and to the
  sessions table (default sort, gauge, and the column kept on small screens). The table still lists the 30 costliest
  sessions, and says so. In tokens, "assumed price" and "no price" sit next to the cost they are about (#130).
- Tooltips of days, weeks, months and hours show both units, the selected one first (#130).
- Antigravity view: new model colours, further apart for colour-blind readers. Gemini Hydrogen Tiered has its own colour
  and symbol, `Ht`, instead of sharing those of Hydrogen (#130).
- The headers of the cap tables say that "Used" is in dollars. In French, the first of a month reads "1er" (#130).

### Fixed

- Both views: with custom dates or a calendar year, a session that ended after the last day was missing from the sessions
  table and its CSV. Any session active in the period is now listed, with its full cost. The Antigravity average per
  session, which divided by too few sessions, is fixed too (#130).
- A known share that rounds to zero reads "< 0.1 %" (Antigravity) or "< 1 %" (Claude Code) instead of "0 %" (#130).
- Antigravity view: a day whose cost is unknown has a dashed outline, so it no longer looks like a day without replies; a
  period or model without replies shows "—" rather than "unknown"; the last date of the daily chart is no longer cut
  when the data covers two years; cost axes below one dollar use the same number of decimals; the session search
  matches the date shown on screen; on a phone, a long history no longer makes the hours card wider than the page
  (#130).
- Light theme: the active menu entry, active buttons, links and warning labels are darker, so that their text reaches a
  contrast of 4.5 (it was as low as 3.2). The chart series keep their colours (#130).
- **Hide folders** also clears the session search when the sessions table cannot be read (#130).

## [0.9.0] - 2026-12-22

### Added

- Dashboard: with `antigravity` on, a **Claude Code | Antigravity** selector shows an Antigravity view with its own look:
  key figures, one card per model with a periodic-table symbol, stacked days, a heat map of the hours, token types,
  folders, sessions with their subagents, and data quality. Clicking a model filters the page; days, hours and sessions
  export to CSV. The two sources are never added up. A missing counter reads "not provided" and an unknown cost
  "unknown", never 0; assumed prices, replies without a price and incomplete replies are pointed out (#130).
- `heures_antigravity` table: Antigravity replies, tokens and cost per day, hour of the day and model, for the whole
  archived history. After upgrading, run `update` (or `aggregate`) before `export` (#130).
- Demo (`serve --demo` and `demo/generer-demo.mjs`): simulated Antigravity conversations, and a config that turns the
  source on, both inside the demo folder (#130).

### Changed

- The dashboard title is now `conso-tokens` in both views; the rest of the Claude Code view is unchanged, except for the
  search fix below (#130).

### Fixed

- **Hide folders** now clears the text typed in the session search, which could be a real folder name (#130).

## [0.8.0] - 2026-12-22

### Added

- `antigravity` config key (`{ "enabled": true }`, off by default): `aggregate` also reads the token counters of the local
  Google Antigravity transcripts (desktop app, IDE and `agy` CLI) and keeps them in `archive-antigravity.json`, apart from
  the Claude Code archive. Never any conversation content, nothing is written under `~/.gemini`. The dashboard does not
  show them yet; without the key, and for every Claude Code figure, results are unchanged. With the key on, `aggregate`
  no longer needs Claude Code logs (#130).
- Antigravity folders and sub-agents: the archive also keeps the folders and the parent of each conversation, read from
  Antigravity's `conversation_summaries.db` (three columns, never titles or previews; no file created or changed next to
  it), with the folders already known and the sonar plugin's `sessions-index.jsonl` as fallbacks. `renameProjects` and
  `projectPattern` apply (#130).
- Antigravity costs at public API prices, in `donnees-antigravity.json` and five separate tables (`jours_antigravity`,
  `projets_antigravity`, `modeles_antigravity`, `sessions_antigravity`, `compactages_antigravity`), never added to
  Claude Code's. Gemini prices are entered by hand; the price of `gemini-4-hydrogen-tiered` is assumed and reported, a
  model without a price keeps its tokens and is reported. The known limits (thinking tokens, cache writes, shared quota)
  are in the README (#130).

### Fixed

- Quota readings of another tool in the sonar log (lines whose `source` is not `claude-code`, e.g. when two sonar plugins
  share one `quotaLogPath`) no longer enter the Claude Code caps: they are left out and counted in the `aggregate`
  output. Lines without `source` are still Claude Code readings, so results are unchanged for existing logs (#130).

## [0.7.3] - 2026-12-22

### Added

- `fableCredits` config key: UTC periods during which Fable runs on usage credits instead of the plan limits (Pro,
  standard Team seats). Fable answers then leave the weekly, 5-hour and Fable caps, the slopes and off-PC detection;
  cost totals and charts are unchanged and the weekly cap tooltip shows their share (the Fable cap card, which shows
  what the plan counted, leaves them out). Without this key, results are unchanged (#135).

### Fixed

- Weekly and Fable cap tooltips: in a week cut by a declared reset, "at least X" added up all the segments, although
  each one restarts at 0%. It is now the costliest segment (new `borneBasse` / `borneBasseSortie` columns, in dollars
  and output tokens). A week whose reset is declared without its time no longer shows "at least X". Weeks that are not
  cut are unchanged.

## [0.7.2] - 2026-12-21

### Added

- `"type": "all"` in `resets`: one entry cuts the all-models weekly, 5-hour and Fable weekly windows at once, with its
  own rule and legend on the daily chart; combining it with `"weekly"` or `"fable"` at the same instant is refused (#134).
- `promotions` config key: temporary usage promotions during which the plan meters fill `multiplier` times slower
  (`"fable": false` when Fable is not covered). Caps, slopes, off-PC detection and checks are normalized, charts show a
  gray band, and a window that straddles a promotion boundary is marked indicative; costs stay in real dollars. New
  `promotions` table (17 tables). Without this key, results are unchanged (#134).

## [0.7.1] - 2026-12-21

### Added

- Claude Opus 5.6 (`$4 / $20 / $0.20` per MTok) and Claude Sonnet 5.6 (`$2 / $10 / $0.10` per MTok) API pricing in
  `tarifs.json` and the built-in `INTEGRES` fallback, with a dedicated `Opus 5.6` stacked-bar series that keeps the
  four named series colors (`Opus 5.5`, `Opus 4.8`, `Sonnet`, `Haiku`) unchanged (#131).

## [0.7.0] - 2026-12-16

### Added

- `conso-tokens serve --demo`: runs on a simulated 8-week dataset and sonar log in an isolated temporary folder
  deleted on exit; Refresh stays functional and real data is untouched (#105).
- Incremental `.jsonl` reading (`archive.fichiers` keyed by size and mtime, hot-file guard, `--full` on `update` and
  `aggregate`) and `BigInt` prefix-sum window sums (`cumulEntre`), bringing subsequent updates down to ~1 s (#99).
- Configurable IANA calendar `timeZone` in `config.local.json` (default `Europe/Paris`), exported in `reglages`,
  shown dynamically on the page, and guarded on export (`fuseauIncompatible`) (#98).
- Configurable Refresh timeout: `updateTimeoutSeconds` (`5`–`3600` s, default `120`) and
  `serve --update-timeout <seconds>`, reporting the step, duration and setting on timeout (#92).
- Collapsible custom date range filter (`Dates…`) in the global period bar (#104).
- Interactive session filters and columns: click a folder bar in "By work folder" to filter sessions, search and
  filter by folder or model before the top-30 cut, sort by the new **Subagents** token column (`sousAgents`), and see
  an explicit `no price` / `sans tarif` badge across the legend, model chart and sessions (#103).
- **Hide folders** / **Masquer dossiers** anonymous mode (`Folder 1`, `Folder 2`… across charts, filters, sessions
  and exports) and offline formula-safe **⬇ CSV** export (RFC 4180, UTF-8 BOM) on weekly cap, Fable cap and filtered
  sessions (#65).
- Universal `--help` / `-h` on all CLI commands, exclusive `.agreger.lock` file lock (with dead-PID recovery and
  HTTP `409` on concurrent `/api/update`) and atomic writes (`lib/fichiers.mjs`) (#94).
- Load-error banner with one-click **Retry**, distinguishing load failures from empty data (#101).

### Changed

- Streamlined header and responsive layout: preferences (`FR | EN`, theme, `Hide folders`) moved to the sidebar; one
  global `dollars | tokens` switch (removing per-card duplicates); compact two-row sticky filter bar under `960 px`;
  all four overview KPI tiles synced to the active period; deterministic reading-line scrollspy and
  `prefers-reduced-motion` support (#121).
- Scatter plots ("Is the weekly cap going down?" and 5-hour cap) auto-zoom the Y-axis with a permanent `//`
  axis-break mark, draw reached limits above projections, summarize dense narrow-screen 5-hour points as daily
  min–max/median whiskers, and snap scrollable cap charts to whole bars (#9).
- `page/` split into focused ES modules and `forfait` exported directly on `plafondsHebdo` rows (#102); nested
  ternaries unfolded in `lib/` and `temps.mjs` constants shared (#100).
- Agent guidance moved from `CLAUDE.md` to `AGENTS.md` (with `docs/ARCHITECTURE.md` and `docs/RELEASING.md`), and
  bilingual READMEs and screenshots refreshed (#91, #128).

### Fixed

- Input validation and log resilience: per-file `.jsonl` error tolerance (symlinks skipped), strict CLI option
  validation before disk access (#94), `gaps` validator (`lireTrous`), `[0, 100]` `%` check on `readings.json`,
  `tarifs.json` shape guard, explicit `sonar` warnings, and a format-drift warning when recent replies lack `shape`
  or compaction records (#96).
- Time, DST and cycle accuracy: sort answers, limits and readings by UTC instant, use the real weekly reset
  (`ctx.resetDu`) on the weekly chart, guard `export` against `weeklyReset` mismatches (`cycleIncompatible`), and
  test 23 h / 25 h DST transitions (#97, #98).
- Exact signed rounding reconciliation for table cost totals in `lib/controles.mjs`, with `√n` fallback tolerance,
  NaN/undatable reading guards, and an `O(N)` undeclared-reset scan (#93, #112).
- Local server and price updater hardening: accept `localhost:<port>`, add a global HTTP `500` request safety net,
  add a 15 s fetch timeout to `conso-tokens prices` without overwriting `tarifs.json` (#95), guard `Refresh` races
  (`seqChargement`), cache `Intl` formatters, and fix narrow CSS on `#plafondFable` (#101).

## [0.6.1] - 2026-12-10

### Fixed

- The dashboard Refresh button failed with "Délai dépassé (aggregate)" once enough history had built up: summing the
  answers of each sonar reading's window scanned every answer and re-parsed its date, so `aggregate` grew as
  readings × answers (about 100 s for 2,800 readings and 35,000 answers, against the server's 120 s limit). Dates are
  now parsed once and window bounds found by binary search; on real data `aggregate` went from 109 s to 13 s with
  byte-identical output.

## [0.6.0] - 2026-12-09

### Added

- Continuous integration on GitHub Actions: tests on Ubuntu and Windows with Node 22, 24 and 26, on demo data.
- Tests that guard the npm file list and the 120-character line rule.
- Releases are published to npm from GitHub Actions (trusted publishing, with provenance), no token on a PC.
- This changelog.

### Changed

- **Breaking:** Node.js 22 or later is required (`engines` `>=22`); Node 20 is end-of-life and no longer tested.
- The real-data check fails only on anomalies; "to check" items are shown, not counted as failures.

### Fixed

- Claude Desktop scratch folders are grouped only under the app's data folders (`AppData`, `Application Support`,
  `.config`, `.local/share`), so user folders under `~/Documents/claude/…` or `~/.claude/…` with `scratch-workspaces`
  in their path stay separate (#86).
- Chart loading skeletons clear once data has loaded, even when the selected period has no rows (#86).
- The undeclared Fable reset check formats the window start date in the `Europe/Paris` timezone (#86).

## [0.5.0] - 2026-12-09

### Added

- Fable weekly cap and Fable resets (#6): `"type": "fable"` in `resets` cuts the 5-hour window and the Fable weekly
  window, never the all-models weekly window. Fable readings come from `rate_limit_event`, the sonar log,
  `readings.json` and limit banners. New table `plafondsFable`, a Fable reset marker on the daily chart, and a Fable cap
  card that stays hidden while there is no Fable data.
- Monthly view and one global period filter (#68): new table `mois` (Europe/Paris calendar months), a
  `Weeks | Months` toggle, one period filter in the top bar (7 d, 30 d, 90 d, 1 yr, all, plus a calendar year when the
  data covers two years or more), and the year on time axes when the range spans two years.
- Claude Desktop scratch folders grouped under `Claude Desktop (scratch)` (#69), retroactively on the archive (raw
  folder key kept, display name re-evaluated at aggregation).

### Changed

- Long folder names are shortened in the middle (start…end) instead of at the end (#69).
- The export has 16 tables.

## [0.4.1] - 2026-12-08

### Fixed

- Long folder names in "By working folder" are cut cleanly (#67): the label column is capped at 42 % of the width
  (96 px minimum), only overflowing labels get "…", and the full name shows on hover.

## [0.4.0] - 2026-12-07

### Added

- Local offline server (`conso-tokens serve`, `127.0.0.1:8421` by default, `--port`, `--no-open`): no claude.ai artifact
  or cloud account needed. D3.js v7 is bundled; one-click update from the page (`POST /api/update`) with a
  read/write lock and strict `Host`, `Origin`, `Content-Type` and `Sec-Fetch-Site` checks.
- Cockpit layout with a fixed sidebar, dark and light themes, and foldable method notes.
- Static hosting support (sub-path, no 404, Refresh card hidden without the local server).

### Changed

- The page is split into ES modules (`page/*.js`) with no inline script or style, under a strict CSP.
- Shorter READMEs (EN/FR) with new screenshots.

### Removed

- The old claude.ai artifact flow (`page/shim-dash.js`).

## Earlier versions

0.1.0 to 0.3.2 (2026-11-17 to 2026-11-24): first npm releases (installable `conso-tokens` command, English names,
advisor tokens counted from 0.3.1). See the git history for details.

[Unreleased]: https://github.com/Gh0st113/sonar/compare/conso-tokens-v0.16.0...HEAD
[0.16.0]: https://github.com/Gh0st113/sonar/releases/tag/conso-tokens-v0.16.0
[0.15.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.10.3...v0.11.0
[0.10.3]: https://github.com/Gh0st113/conso-tokens/compare/v0.10.2...v0.10.3
[0.10.2]: https://github.com/Gh0st113/conso-tokens/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/Gh0st113/conso-tokens/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/Gh0st113/conso-tokens/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.7.3...v0.8.0
[0.7.3]: https://github.com/Gh0st113/conso-tokens/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/Gh0st113/conso-tokens/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/Gh0st113/conso-tokens/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/Gh0st113/conso-tokens/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Gh0st113/conso-tokens/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/Gh0st113/conso-tokens/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Gh0st113/conso-tokens/releases/tag/v0.4.0
