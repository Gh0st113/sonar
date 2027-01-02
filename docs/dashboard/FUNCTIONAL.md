# Functional Reference

Guide for contributors and coding agents maintaining `plugin/dashboard/` (`conso-tokens`).
`ARCHITECTURE.md` explains how the code is built; this file states what each feature delivers and why.
`(to confirm)` marks a need or rule not stated in docs, help text, tests or issues.
`Known limit` marks an inherent constraint; `Not covered` marks a missing behaviour with no recorded reason.

## Rules that apply everywhere

- **No conversation content**: only counters, model, time, folder and ids are read. Exception: Claude Code's
  `<synthetic>` rate-limit banner, for the reset time (`plugin/dashboard/lib/sources/claude-code.mjs`,
  `plugin/dashboard/lib/sources/antigravity.mjs`, `plugin/dashboard/lib/sources/antigravity-folders.mjs`).
- **Separate tools**: Claude Code and Antigravity are never summed; the page holds only one tool's data at a time
  (`plugin/dashboard/page/app.js`, `plugin/dashboard/page/antigravity.js`).
- **Unknown is `null`, never 0**: Antigravity keeps missing values as `null`; `conso-tokens aggregate`'s console
  summary also prints an unknown cost (never `$0.00` or "underestimated") when `total.cout` or the assumed-price
  share is `null` (`plugin/dashboard/aggregate.mjs`). Exception: Claude `sessions`/`projets` store unpriced replies at
  `$0` with an unpriced count; the page turns `$0` into `null` or marks rows partial
  (`plugin/dashboard/lib/tables.mjs`, `plugin/dashboard/page/claude.js`, `plugin/dashboard/page/view-calc.js`).
- **Archive retention**: archived replies stay when old logs are deleted (`plugin/dashboard/lib/reading.mjs`).
- **API-equivalent cost**: public API rates are a yardstick, never a bill (`plugin/dashboard/lib/prices.mjs`).
- **Offline and local**: strict CSP (`default-src 'self'`), binds `127.0.0.1` (`plugin/dashboard/lib/server.mjs`).
- **`config.local.json` is read-only**: page choices use `localStorage`; Antigravity switch writes `page-settings.json`
  (`plugin/dashboard/lib/config.mjs`, `plugin/dashboard/lib/page-settings.mjs`).
- **Clone guard**: in sonar repo, data lives only in `plugin/dashboard/data/` or `donnees/`
  (`plugin/dashboard/lib/settings.mjs`).

## Features — both views

### Key figures (`synthese`)
- **Need**: See period cost, activity and today's spend at a glance.
- **Rule**: 7 tiles show total (+ today/last active day), replies, sessions, other unit, per reply, cache read share
  and per active day (wrapping cleanly on `360 px` screens). Summary shows `%` vs prior equal span if complete,
  non-zero and `<= +999%` (floor `-99%`).
  Age warns past `1440` min (`> 24 h`). Averages skip unpriced rows ($) or missing counters (tokens).
- **Left out on purpose**: Per-session average is hidden under a model filter (sessions mix models).
- **How to check**: `test/dashboard/claude-page.test.mjs` (averages, evolution `%`, today's spend);
  `test/dashboard/age-page.test.mjs` (minutes/hours/warning threshold, separate age per source).
- **Code**: `plugin/dashboard/page/view-calc.js`, `plugin/dashboard/page/charts-view.js`.

### By model and model filter (`modeles`)
- **Need**: See which models cost the most and inspect the page for one model.
- **Rule**: One card per model with symbol, colour, share, value, sparkline (`min(days, 30)` buckets), replies, other
  unit, output and per-reply avg (collapsing to 2 columns below `620 px` and 1 column below `460 px`, with wrapping
  pricing badges). Click filters overview, tiles, trends, hours, token types, context and sessions (highlighting the
  selected card with a foreground-mixed border and subtle tint so light and dark hues reach `>= 3:1` contrast without
  changing the series palette);
  second click or "Show everything" (shown only on a model filter) clears. Unknown model uses `?`; absent selected
  model keeps its card.
- **Left out on purpose**: Does not filter folders, data quality, plan gauge, caps or cache rebuilds.
- **How to check**: `test/dashboard/antigravity-page.test.mjs` (filter scope, kept absent card, shares);
  `test/dashboard/colors.test.mjs` (contrast and colour-blind distinction across views).
- **Code**: `plugin/dashboard/page/models.js`, `plugin/dashboard/page/view-calc.js`.

### Trends (`tendances`)
- **Need**: Track usage over time in days, weeks or months, stacked by exact model.
- **Rule**: Empty columns stay visible. Weeks follow plan cycle (Claude) or Mon–Sun (Antigravity); pre-0.10 Claude
  exports without `details.json` hide `Weeks` and fall back to `Days`. Current period gets
  a dashed outline and "in progress" (clearing any unknown-cost cap; contiguous narrow "incomplete" bars share one
  centered label). Claude draws cycle lines and declared resets (`weekly` thin, `fable` dashed,
  `all` thick) on days, `↺` (`×N`) under cut weeks, and tooltip notes; future resets stay hidden. Daily CSV enables
  only when daily rows exist inside the selected period.
- **How to check**: `test/dashboard/resets-page.test.mjs` (reset lines, `↺` marks, future reset hidden, current day,
  bar-note clearance and narrow incomplete merging);
  `test/dashboard/antigravity-page.test.mjs` (empty weeks/months, stable model order).
- **Code**: `plugin/dashboard/page/charts-trends.js`, `plugin/dashboard/page/view-calc.js`.

### Hours (`heures`)
- **Need**: See at what times of day and days of the week usage happens.
- **Rule**: Four 6 h blocks with `PEAK` badge (1 column below `460 px`) above a `Days | Weeks | Months` grid
  (12 × 2 h rows, default `Days`)
  and Mon–Sun typical week (aligned via CSS `subgrid` above `760 px`; below `284 px` inner width, standalone typical
  week uses compact hour ticks so all 7 days stay visible, with a theme-foreground peak dot). 6 steps use thresholds
  `0.12`, `0.28`, `0.48`, `0.72` of max. `Days` always shows an overview strip (exposing a horizontal ARIA `slider`
  when the grid scrolls). Unknown values get a dashed outline, never 0. Empty or errored `[role="img"]` charts append
  their status to `aria-label`. Older exports without `heures` point to `Refresh` on the local server, or `/sonar
  dashboard` or `conso-tokens update` otherwise.
- **How to check**: `test/dashboard/hours-page.test.mjs` (stale render cannot overwrite dates, compact typical week,
  overview slider ARIA, empty-state recovery and missing-hours Refresh gating);
  `test/dashboard/antigravity-page.test.mjs` (hour slots and unknown-cost outline).
- **Code**: `plugin/dashboard/page/charts-view.js`, `plugin/dashboard/page/overview.js`.

### Token breakdown ("Where the tokens go")
- **Need**: Compare token volume against API cost by type (cache read/write, output, input).
- **Rule**: Shows volume and cost shares with active unit first. Notes unpriced reply count when costs show.
  Antigravity lists `thinking_tokens` separately ("outside total") since output inclusion is unverified.
- **Left out on purpose**: Claude Code has no separate thinking row (included in `output_tokens`).
- **How to check**: `test/dashboard/claude-page.test.mjs` (shares, no thinking row);
  `test/dashboard/antigravity-page.test.mjs` (missing cache write, separate thinking tokens).
- **Code**: `plugin/dashboard/page/view-calc.js`, `plugin/dashboard/page/charts-view.js`.

### Context size (`contexte`)
- **Need**: See how many replies send large prompts (above 150k tokens, cache included).
- **Rule**: Buckets `0-50k`, `50-100k`, `100-150k`, `150-250k`, `250k+` (input + cache write + read). Goal badge is
  green when share `> 150k` is strictly under `maxShare` (default `0.5`, integer `%` in `0.01`–`1`), and hides when no
  reply has a known context size. Antigravity excludes replies with missing input or cache read from the share and
  notes how many replies are not counted there ("context not provided").
- **How to check**: `test/dashboard/lib/settings.test.mjs` (`contextGoal` validation and default);
  `test/dashboard/claude-page.test.mjs` (share `> 150k` by period);
  `test/dashboard/antigravity-page.test.mjs` (`unknownContext` and `missingContext` wording).
- **Code**: `plugin/dashboard/lib/aggregates.mjs`, `plugin/dashboard/page/view-calc.js`,
  `plugin/dashboard/page/charts-view.js`.

### Work folders (`dossiers`)
- **Need**: Find top work folders and click to filter sessions by folder.
- **Rule**: Sums `projets` over the period (all models/subagents). Clicking toggles the Sessions folder filter
  (highlighted even with a single folder) and scrolls there. In dollars, Claude turns `$0` into unknown if any reply is
  unpriced, lifts priced non-zero sub-half-cent folders to `< $0.01`, and marks partial rows; Antigravity notes
  assumed-price folders. Claude Desktop scratch folders group under `Claude Desktop (scratch)` unless renamed first.
- **Left out on purpose**: Ignores the model filter (`projets` has no model column).
- **How to check**: `test/dashboard/lib/settings.test.mjs` (scratch grouping and overrides);
  `test/dashboard/claude-page.test.mjs` (unpriced folder becomes unknown or partial).
- **Code**: `plugin/dashboard/lib/settings.mjs`, `plugin/dashboard/page/view-calc.js`.

### Sessions (`sessions`)
- **Need**: Find the costliest or largest conversations (with subagents) active in the period.
- **Rule**: Keeps sessions whose first-to-last active day overlaps the period; filters text, folder and model before
  taking the top 30 (by cost or tokens). Numeric sorts keep `null` ("unknown"/"not provided") at the bottom in both
  directions; an errored sessions table clears stale toolbar controls. Hovering a row breaks down per-type tokens
  (including Antigravity `thinking_tokens` when provided, marked outside total); CSV exports all matches. Shows main
  model (most replies), start time in the configured time zone, max main context (no subagents) and subagent share.
- **Left out on purpose**: Sorting by session ID was removed in 0.10.0 (`plugin/dashboard/CHANGELOG.md`).
- **How to check**: `test/dashboard/labels.test.mjs` (filtering before top 30, subagent column, tools);
  `test/dashboard/claude-page.test.mjs` (CSV token detail, partial cost);
  `test/dashboard/antigravity-page.test.mjs` (hover token breakdown including `thinking_tokens`).
- **Code**: `plugin/dashboard/page/charts-calc.js`, `plugin/dashboard/page/tables.js`,
  `plugin/dashboard/page/charts-view.js`.

### Data quality (`qualite`)
- **Need**: Know what is missing, assumed, incomplete or counted apart across all models.
- **Rule**: Claude lists unpriced replies/models (formatted via `modelName`, `—` if errored), gap days, compactions,
  capped weeks and off-PC points (summed across reset-split segments). Antigravity
  lists compactions (outside totals), assumed-price cost/models, unpriced/incomplete replies (missing expected counter
  or unpriced cache write, e.g. `gemini-helium` from `2027-01-12`) and folderless sessions
  (`Antigravity (sans dossier)`). Foldable note documents sources, limits and updates.
- **How to check**: `test/dashboard/antigravity-page.test.mjs` (assumed, unpriced, incomplete, compactions).
- **Code**: `plugin/dashboard/page/view-calc.js`, `plugin/dashboard/page/charts-view.js`.

## Features — Claude Code only

### Plan week (`forfait`)
- **Need**: Know whether the current plan week will last until the next weekly reset.
- **Rule**: Gauge uses last official `%` since week start/reset plus local cost divided by point price (caps at `99.9`
  unless `100` is official), else dollars / cap. Two tones split local vs off-PC. Time mark shows from hour 0;
  forecast requires `>= 24 h` elapsed and data `<= 24 h` old. `fableCredits` display separately. Header reserves at
  least `16rem` for the summary above `960 px` and stacks below.
- **How to check**: `test/dashboard/plan-page.test.mjs` (cycle details, default warning, pace, credits);
  `test/dashboard/claude-page.test.mjs` (same gauge in both units, 168 h DST week).
- **Code**: `plugin/dashboard/lib/weekly.mjs`, `plugin/dashboard/page/view-calc.js`.

### Weekly cap and off-PC usage (`plafond`)
- **Need**: Estimate the weekly plan limit in API dollars and detect usage outside this PC.
- **Rule**: Between readings `> 1 h` apart, rise `>= 1` pt with `< $0.50`/pt marks off-PC (`rise - cost / 2.44`).
  Each span adds `±1` pt; local share `< 10%` or range `> 25%` hides the cap dot. Cut weeks split per counter with
  `↺`. Sortable table expands for details and highlights the hovered week on the chart.
- **Known limit**: Simultaneous off-PC usage merges into the local point price (`weekly.mjs`).
- **How to check**: `test/dashboard/lib/weekly.test.mjs` (off-PC detection, range cap, states);
  `test/dashboard/cap-page.test.mjs` (sort, expand, cut weeks, row hover sync).
- **Code**: `plugin/dashboard/lib/weekly.mjs`, `plugin/dashboard/page/charts-caps.js`.

### Weekly cap evolution (`pentes`)
- **Need**: See whether the price of 100% weekly is dropping, without start-of-week bias.
- **Rule**: Plots `cost / % delta` in dollars only (`>= 8` pts gap, no off-PC between). Solid `<= 12 h`, hollow
  `> 12 h`, dotted if `> 1 h` silent while spend `> $5`. Y axis breaks (`//`) if `min > 45%` of `max`.
  Scrolls past `22 px`/day with an overview strip.
- **Left out on purpose**: Hidden in tokens; slopes only measure dollars per `%` (`index.html`).
- **How to check**: `test/dashboard/lib/weekly.test.mjs` (8-pt gap, off-PC split);
  `test/dashboard/lib/scatter.test.mjs` (Y-axis `//` break, silence style, dots on top);
  `test/dashboard/cap-page.test.mjs` (dates, overview strip).
- **Code**: `plugin/dashboard/lib/weekly.mjs`, `plugin/dashboard/page/charts-caps.js`.

### 5-hour windows (`plafond5h`)
- **Need**: On plans with a 5-hour session limit, see what that limit is worth and whether it changes. Verified Ultra
  accounts have no such limit.
- **Rule**: Plots reached limits (solid dot) and projections with `pct >= 50` (hollow). Follows dollars or output
  tokens (tooltip keeps both). When there are many projected dots for the chart width, same-day projections fold into
  min/median/max whiskers; reached limits stay individual. Scrolls past `22 px`/day with overview strip.
- **How to check**: `test/dashboard/lib/tables.test.mjs` (`>= 50%` projection filter);
  `test/dashboard/lib/scatter.test.mjs` (daily whiskers, reached dots on top, tokens tooltip);
  `test/dashboard/cap-page.test.mjs` (dates, overview strip).
- **Code**: `plugin/dashboard/lib/tables.mjs`, `plugin/dashboard/page/charts-caps.js`.

### Fable weekly cap (`plafondFable`)
- **Need**: See what the weekly cap on Fable models is worth (main replies and advisor steps). It is a cap inside the
  weekly limit, not an extra allowance. What Fable costs is in "By model".
- **Rule**: Uses `fable` banners and readings `>= 10%`, excluding `fableCredits`. Off-PC heuristic is skipped (lower
  cap would false-trigger). `$0` cap reads unknown. Cut windows split per counter with `↺`; the table formats opening
  dates as localized short days (adding the year across multiple years) and uses the same status badges across single
  and split windows (keeping abbreviated state details such as exceeded projections or `100%` projected notes). Card
  hides if none exist.
- **Left out on purpose**: Table spend stays in dollars even in tokens view (stated on the page).
- **How to check**: `test/dashboard/lib/weekly.test.mjs` (cut windows, `$0` cap, credits excluded);
  `test/dashboard/cap-page.test.mjs` (cut Fable chart and table rows).
- **Code**: `plugin/dashboard/lib/weekly.mjs`, `plugin/dashboard/page/tables.js`.

### Cache rebuilds (`reconstructions`)
- **Need**: Spot replies that had to rewrite most of their cached context and classify why.
- **Rule**: Flags replies reading `< 50%` of previous thread context while writing `>= minWrite` (default `20000`
  main, `10000` subagent). First match wins: `compactage`, `pause` (past TTL `auto`/`5m`/`1h`), `modele`, `outils`,
  `autre`. Compactions count apart from losses; zero causes hide.
- **Known limit**: Under ~100k context, instructions and tools alone exceed half (`index.html`).
- **How to check**: `test/dashboard/lib/aggregates.test.mjs` (cause order, TTL, subagent threads);
  `test/dashboard/labels.test.mjs` (bilingual causes, losses vs compactions wording).
- **Code**: `plugin/dashboard/lib/aggregates.mjs`, `plugin/dashboard/page/charts-breakdown.js`.

## Features — Antigravity only

### Weekly quotas (`quotas`)
- **Need**: Show official Gemini quota gauge and Claude/GPT quota without estimating caps.
- **Rule**: Reads `gemini` and `3p` pools from sonar's log and its rotated `quota-log.<timestamp>.jsonl` archives
  (`presence` lines included, deduplicating baseline lines carried over across rotation); Claude/GPT sits folded below.
  Weeks open on first use (`0%` with no fixed reset = "not started"). Drop `>= 5` pts without bounce marks an early
  reset; pace restarts only if `pct === 0` or `pct <= 5` within `1 h`. Past resets show unknown; older exports without
  `quotas` suggest `Refresh` only when served locally.
- **Left out on purpose**: No dollar cap (point price varies too much across Gemini models).
- **How to check**: `test/dashboard/lib/quotas-antigravity.test.mjs` (early reset, bounce filter, undated drop);
  `test/dashboard/lib/sources/antigravity-quotas.test.mjs` (rotated archives and carried-over baseline deduplication);
  `test/dashboard/quotas-page.test.mjs` (not started, past reset, folded Claude/GPT line, older-export Refresh gating).
- **Code**: `plugin/dashboard/lib/quotas-antigravity.mjs`, `plugin/dashboard/lib/sources/antigravity-quotas.mjs`.

### "Read Antigravity" switch
- **Need**: Turn `~/.gemini` reading on/off from the page without editing `config.local.json`.
- **Rule**: Local server only (absent in static mode). Writes `page-settings.json` via `POST /api/update`;
  `config.local.json`'s `antigravity` key locks it (`403`). If the update fails before `export` (`aggregate` failure,
  `409` busy, or thrown error), `page-settings.json` is restored to its prior state (deleted if absent or damaged,
  never writing a damaged file back); if `export` fails after `aggregate` succeeded, the new choice is kept so
  `page-settings.json` matches the data folder. Turning off confirms (focus on Cancel), keeps
  `archive-antigravity.json`, and blocks during updates, when `config.local.json` is unreadable, or when Claude has no
  data.
- **How to check**: `test/dashboard/antigravity-toggle-page.test.mjs` (states, Cancel focus, lock, single tool);
  `test/dashboard/lib/page-settings.test.mjs` (`capturePageSettings` restore cases);
  `test/dashboard/lib/server-antigravity.test.mjs` (`403` lock, rollback on pre-export failure, kept on export failure).
- **Code**: `plugin/dashboard/lib/page-settings.mjs`, `plugin/dashboard/lib/server.mjs`,
  `plugin/dashboard/page/antigravity-toggle.js`.

## Page frame

### Tool selector and "Tools shown"
- **Need**: Switch tools, pick which appear in the selector, order them and pick the opening tool.
- **Rule**: Selector shows when `>= 2` ticked tools are exported. Settings ticks, reorders (arrows keep focus) and
  opens last viewed or first ticked. Last ticked locks; if none ticked exist in export, filter is ignored. First
  visit opens the first tool with data or an error table.
- **How to check**: `test/dashboard/antigravity-page.test.mjs` (visibility rules, ordering, default opening tool);
  `test/dashboard/page-settings.test.mjs` (locked last box, arrow focus).
- **Code**: `plugin/dashboard/page/antigravity.js`, `plugin/dashboard/page/page-settings.js`.

### Period, unit, language and theme
- **Need**: Slice by date window, unit, language and theme in the browser.
- **Rule**: Presets `7`, `30`, `90` (default), `365`, `tout`, custom `Dates…` (restoring focus to `Dates…` on `OK`,
  `Enter` or `Escape`), and year dropdown when `>= 2` years
  exist. Segmented controls draw an inner focus ring and suppress hover on `aria-disabled="true"` buttons; empty
  topbar age lines collapse without leaving a grid gap. Unit
  switches `dollars`/`tokens` (default sort follows; topbar stays top-aligned when the summary wraps).
  Below `960 px`, sticky controls and section nav show scroll-edge shadows, and scrollspy centers the active link
  horizontally. Languages (`fr`, `en`) cover all text, with French local timestamps formatted consistently in 24-hour
  `HH:MM` across cycle/declared resets, data age and pace forecasts (UTC cycle setting labels keep `h UTC`).
  Theme `auto` deletes `cc-theme` so OS decides. Stored in `localStorage` per origin.
- **How to check**: `test/dashboard/lib/server.test.mjs` (3-year anchor, presets, custom range);
  `test/dashboard/labels.test.mjs` (single period bar, `Dates…` focus restoration, segmented focus, `[role="img"]`
  absent ARIA, full `fr`/`en` coverage);
  `test/dashboard/colors.test.mjs` (light/dark accent, peak dot, focus ring and selected model card contrast);
  `test/dashboard/page-settings.test.mjs` (`auto` clears saved theme).
- **Code**: `plugin/dashboard/page/context.js`, `plugin/dashboard/page/data.js`.

### Hidden folder names
- **Need**: Share screenshots or CSVs without exposing real local folder names.
- **Rule**: `Hidden` replaces names with deterministic `Folder 1`, `Folder 2`… ranked by full-history cost across
  charts, filters, sessions and CSV. Shared folders keep their Claude rank. `<option>` values use `#N` keys;
  turning it on clears session search text.
- **How to check**: `test/dashboard/labels.test.mjs` (deterministic ranking, natural sort, no search leak);
  `test/dashboard/page-settings.test.mjs` (button state persisted).
- **Code**: `plugin/dashboard/page/charts-calc.js`, `plugin/dashboard/page/context.js`.

### CSV export
- **Need**: Export filtered tables to spreadsheets offline without formula-injection risk.
- **Rule**: Exports weekly/Fable caps, sessions (all matches), daily/model and hourly/model details. Uses UTF-8 BOM
  and CRLF. Strings starting with `= + - @ \t \r` get a leading `'`; finite negatives stay numeric. Shared CSVs
  spell out `null` as "not provided"/"unknown".
- **Not covered**: Cap CSVs leave `null` numeric cells empty instead of spelling them out (reason unknown).
- **How to check**: `test/dashboard/labels.test.mjs` (formula neutralization, RFC 4180, cap & session CSVs);
  `test/dashboard/antigravity-page.test.mjs` (shared daily/hourly CSVs).
- **Code**: `plugin/dashboard/page/charts-calc.js`, `plugin/dashboard/page/view-calc.js`.

### Refresh button
- **Need**: Re-read logs and reload tables from the local page without a terminal.
- **Rule**: Shown only with `<meta name="conso-local-api" content="1">` (without it, `.cc-sidebar-pied` collapses so
  the sidebar has no phantom footer gap; below `960 px`, the compact topbar button
  replaces the sidebar button and collapses `.cc-maj` once a clean refresh finishes, keeping errors and check warnings
  visible). `POST /api/update` checks `Host`, `Origin`,
  `Sec-Fetch-Site`, `Content-Type`, returns `409` when busy (at once for a second request, after up to 4 s for
  a lock held by another process), enforces `updateTimeoutSeconds` (`5`–`3600` s, default `120`), and shows duration and
  `CHECKS`.
- **How to check**: `test/dashboard/lib/server.test.mjs` (header checks, `409` busy, timeout priority).
- **Code**: `plugin/dashboard/lib/server.mjs`, `plugin/dashboard/page/update.js`.

## Data and settings

### Archive and history
- **Need**: Keep counted replies past Claude Code's 30-day cleanup and speed up re-runs.
- **Rule**: Both archives write atomically and stop on unreadable JSON. Unchanged cold files (size/mtime, `±2 s` hot
  guard) are skipped; `--full` forces re-read. Claude keeps highest output, skips `assistant` lines lacking a
  non-empty string identifier (`message.id`, `requestId`, `uuid`, excluding literal `'undefined'`) as `unreadable`
  (stored as `illisibles` in the `fichiers` index), and
  purges any legacy `'undefined'` (`'undefined:advisor:<n>'`) archive keys; Antigravity keys by conversation, step and
  time and flags collisions `ambigue`. Passing `--output` outside the default `donnees.json` runs Claude Code in memory
  only (reading the existing archive if present) without locking or modifying the data folder, archives,
  `page-settings.json` or `donnees-antigravity.json`, requires Claude logs, and refuses any other path inside the data
  folder (exit code 2).
- **How to check**: `test/dashboard/aggregate.test.mjs` (incremental skip, `--full`, corrupt archive refusal,
  off-target `--output` isolation); `test/dashboard/lib/reading.test.mjs` (missing/invalid Claude reply IDs counted
  as `unreadable`); `test/dashboard/lib/sources/antigravity.test.mjs` (step collision flag, deleted transcript kept).
- **Code**: `plugin/dashboard/aggregate.mjs`, `plugin/dashboard/lib/reading.mjs`,
  `plugin/dashboard/lib/sources/claude-code.mjs`.

### Price updates
- **Need**: Refresh Claude API prices from Anthropic's page without corrupting rates.
- **Rule**: `conso-tokens prices [--page <file>]` fetches Anthropic's markdown (`15 s` timeout), checks headers and
  `1.25×`/`2×` cache-write ratios, refuses on doubt, keeps removed models' valid base prices and long-context tiers
  (from the same prior file, dropping old tiers for models still on the page), writes `tarifs.json` atomically.
  Gemini prices are manual (read 2026-12-30; `gemini-4-hydrogen-tiered` marked `assumed: true`; from `2027-01-12`,
  Gemini 4 cache writes pay `1.25×` input while non-zero `gemini-helium` cache writes have unknown cost and count as
  incomplete).
- **Left out on purpose**: `prices` never updates Gemini rates (manual table preserves `assumed`).
- **How to check**: `test/dashboard/update-prices.test.mjs` (malformed page refusals, `15 s` timeout keeps file, retired
  model tiers and prior-file fallback); `test/dashboard/lib/prices.test.mjs` (`isValidPrice` / `isValidTier` and
  `loadPrices` fallback); `test/dashboard/lib/prices-antigravity.test.mjs` (manual Gemini rates, cache write rule).
- **Code**: `plugin/dashboard/update-prices.mjs`, `plugin/dashboard/lib/prices.mjs`,
  `plugin/dashboard/lib/prices-antigravity.mjs`.

### Consistency checks (`CHECKS`)
- **Need**: Separate certain calculation bugs from plausible warnings after every export.
- **Rule**: Two levels: `anomalies` (bug) and `toVerify` (warning). Reconciles totals (signed rounding if raw costs
  exist), checks states, no cross-tool session overlap, `0.5×`–`2×` slope-median band (last 2 weeks), sonar silence
  `> 24 h`, and confirmed weekly drops `>= 3` pts.
- **How to check**: `test/dashboard/lib/checks.test.mjs` (breaks one rule per test; skipped without real data).
- **Code**: `plugin/dashboard/lib/checks.mjs`, `plugin/dashboard/export.mjs`.

### Declared resets
- **Need**: Split cap windows when a manual reset clears a meter mid-week.
- **Rule**: List `{ when, type, note }` (UTC `YYYY-MM-DDTHH:MMZ`, no seconds) cuts `weekly`/`hebdo`, `fable` (5 h +
  Fable), or `all` (conflicts refused). Legacy `{ "YYYY-MM-DD": "note" }` marks the week `reset`. Future resets cut
  nothing until reached.
- **How to check**: `test/dashboard/lib/settings.test.mjs` (validation, legacy form, `all` conflicts);
  `test/dashboard/resets-page.test.mjs` (chart rendering of resets and future-reset hiding).
- **Code**: `plugin/dashboard/lib/settings.mjs`, `plugin/dashboard/lib/aggregates.mjs`.

### Usage promotions
- **Need**: Normalize caps during temporary multiplier promotions without faking costs.
- **Rule**: `promotions` takes non-overlapping UTC `[start, end[`, `multiplier` `0.1`–`10` (`!== 1`), optional `fable`
  (default `true`) and `note` (`<= 40` chars). Costs stay real; weighted cost (`cost / multiplier`) drives caps and
  checks. Cap projects remainder at end-of-window multiplier; mixed windows are indicative.
- **How to check**: `test/dashboard/lib/promotions.test.mjs` (window classification, real cap formula);
  `test/dashboard/lib/settings.test.mjs` (overlap and bound checks).
- **Code**: `plugin/dashboard/lib/promotions.mjs`, `plugin/dashboard/lib/weekly.mjs`.

### Fable on usage credits
- **Need**: Exclude credit-billed Fable usage (Pro/Team) from plan caps while keeping costs.
- **Rule**: `fableCredits` lists non-overlapping UTC `[start, end[` (`end` optional, open last). Replies leave
  weekly/5 h/Fable caps, slopes and off-PC checks but stay in cost totals and charts. Plan week card prints them apart;
  `export.mjs` refuses config mismatches.
- **Left out on purpose**: Nothing is inferred from `plans` (launch offers changed eligibility).
- **How to check**: `test/dashboard/lib/settings.test.mjs` (period validation);
  `test/dashboard/lib/aggregates.test.mjs` (excluded from caps, kept in costs).
- **Code**: `plugin/dashboard/lib/settings.mjs`, `plugin/dashboard/lib/aggregates.mjs`.

### Plan changes
- **Need**: Separate caps across plan upgrades or downgrades without mixing histories.
- **Rule**: `plans` maps `YYYY-MM-DD` to a label (`<= 40` chars). Case-insensitive changes mark transition weeks
  indicative (`previous -> new`): cap line uses a dashed bridge, checks/medians stay per plan, transition weeks skip
  comparisons and reset alerts.
- **How to check**: `test/dashboard/lib/settings.test.mjs` (label/date rules, case folding);
  `test/dashboard/lib/checks.test.mjs` (per-plan plausibility medians).
- **Code**: `plugin/dashboard/lib/settings.mjs`, `plugin/dashboard/lib/checks.mjs`.

### Periods with missing logs
- **Need**: Mark dates known to lack Claude Code logs so they do not read as quiet days.
- **Rule**: `gaps` (`trous`) accepts `["YYYY-MM-DD", "YYYY-MM-DD", "reason"]` (real dates, year `2020` to
  `currentYear + 1`, `start <= end`). Day series expand to gap bounds; orange band on days, "incomplete" on
  weeks/months.
- **How to check**: `test/dashboard/lib/settings.test.mjs` (date and year bounds);
  `test/dashboard/lib/tables.test.mjs` (continuous days include declared gaps).
- **Code**: `plugin/dashboard/lib/settings.mjs`, `plugin/dashboard/lib/tables.mjs`.

### Manual readings
- **Need**: Feed official `%` readings when sonar is absent or missed a limit.
- **Rule**: `readings.json` (or `releves.json`, never both) takes `[{ ts, hebdo, hebdoReset, cinqH, cinqHReset,
  fable, fableReset }]`. Bad entries or `%` outside `0`–`100` are warned and dropped. `< 10%` feeds only the gauge.
- **How to check**: `test/dashboard/lib/reading.test.mjs` (validation and `%` range);
  `test/dashboard/fingerprints.test.mjs` (snapshot includes a manual reading).
- **Code**: `plugin/dashboard/lib/reading.mjs`, `plugin/dashboard/lib/aggregates.mjs`.

### Sonar quota log
- **Need**: Feed official `%` readings from the sonar plugin's log when it is installed.
- **Rule**: `--quota-log <file>` (default `~/.claude/sonar/quota-log.jsonl`) reads one JSON line per `%` or reset-time
  change; lines from another source are skipped. Past 3 MiB the Claude mod moves the log to
  `quota-log.<timestamp>.jsonl` beside it and starts over: the rotated archives are read too, oldest first (with
  identical readings deduplicated and optional UTF-8 BOM stripped), so a rotation never erases past weeks
  of cap projections.
- **How to check**: `test/dashboard/lib/reading.test.mjs` (archives read oldest first, deduplication,
  `win32` case folding, look-alike files ignored, active file missing).
- **Code**: `plugin/dashboard/lib/reading.mjs` (`readSonar`), `plugin/dashboard/lib/sources/scan.mjs`
  (`rotatedArchivesOf`).

## Ways to open it

### Sonar button or `/sonar dashboard`
- **Need**: Open an up-to-date dashboard from Claude Desktop or Antigravity with no server.
- **Rule**: Runs `node plugin/dashboard/cli.mjs update --sonar` (`~/.conso-tokens/` unless `CONSO_TOKENS_DIR`),
  builds self-contained `dashboard.html` and opens it over `file://` (`120 s` timeout, Node 22+). The Claude mod
  adds `--antigravity` if `~/.gemini` contains `sonar`, `antigravity`, `antigravity-cli` or `antigravity-ide`. The
  Antigravity plugin always passes `CONSO_TOKENS_ANTIGRAVITY=1`. A saved choice is never changed.
- **How to check**: `test/dashboard/clone.test.mjs` (`--sonar` keeps `~/.conso-tokens`);
  `test/sonar/agy-dashboard.test.mjs` (forwards paths and keeps Antigravity enabled across Claude runs).
- **Code**: `plugin/claude/dashboard.ts`, `plugin/antigravity/lib/dashboard.mjs`.

### Dashboard data kept up to date by sonar
- **Need**: Keep the `dashboard.html` data current without a server, a command or a click.
- **Rule**: After an answer, sonar starts `cli.mjs update --sonar --auto`, whether the dashboard was ever opened or
  not: while sonar is active, the data stays fresh. It runs only if the last run is at least `dashboardEveryMs` old
  (the `dashboardEveryMin` setting, 1 to 1440 minutes, default 3; `dashboardAuto: false` disables the background
  refresh entirely); else it updates nothing. Exit code `3` means "ask again later" (too soon, or data locked). The
  run waits `--auto-delay` (10 s) after the throttle check and before the lock, so the answer's transcript lines are
  flushed; a run that finds nothing new rewrites nothing (aggregate keeps the previous `donnees.json` and its date,
  export writes only changed files, and the cli skips the export entirely). The first run creates `~/.conso-tokens`
  and the dashboard file, and no background run ever opens the browser — only a click does; a successful click
  cancels a due or racing `--auto` refresh, while a failed click keeps the retry armed. A click, or
  `conso-tokens update` by hand, waits up to 60 s for the lock (ignoring any
  inherited `CONSO_TOKENS_ATTENTE_MS`). On return to the tab or window, and every 30 s while visible without the focus
  nor a gesture (wheel, pointer, key) in the last 60 s, the page reads `dashboard-date.js` (date and non-empty sources
  `consoSourcesDonnees`) and reloads if it is newer. The Reload link always reloads; over HTTP, neither is active.
- **Settings**: `sonar-refresh.json` (data folder) keeps `openedAt` (the last click, still read by older bundled
  cli.mjs), `lastRunAt` and the paths given by each app
  (`claude.configDir` from `CLAUDE_CONFIG_DIR` / `--claude-dir`, `claude.logs`, `claude.quotaLog` — forwarded even
  when `quotaLog` is off — and `antigravity.dataDir`), so one app never drops the other's readings or profile.
  Returning to the default Claude profile resets `claude.configDir` to `null`. An incoming `--quota-log` identifies
  the default Claude `--auto` even without `--claude-dir`: it records `configDir: null` when that key is absent and
  updates `claude.quotaLog` for later bare autos. Any identified Claude `--auto` from a different saved profile exits
  `0` without mixing archives. A bare `--auto` remains available to Antigravity and older plugins. Deleting the file
  only resets the throttle and the remembered paths: the next `--auto` rebuilds it and runs. The on/off and the
  interval live in the app settings (`dashboardAuto`, `dashboardEveryMin`), forwarded to the cli as `--auto-gap` and
  `--auto-delay`.
- **Not covered**: `--auto` never turns the Antigravity reading on: that takes an opening. The page does not
  reload by itself when that would lose a filter, a sort, dates being entered, selected text or the tool on display
  (including when another tab changed `cc-outils`/`cc-ouverture` or when Claude Code gains its first replies while
  viewing Antigravity alone). In Antigravity, the last answer can be missing until the next one. Safari, macOS and
  Linux were not tried.
- **How to check**: `test/dashboard/cli.test.mjs` (delays, paths, `--claude-dir`, lock),
  `test/dashboard/age-page.test.mjs` (reload, `consoSourcesDonnees`, `cc-outils`/`cc-ouverture`),
  `test/claude/sonar.test.tsx`, `test/sonar/hook.test.mjs` and `test/sonar/agy-dashboard.test.mjs` (start after an
  answer even before the first opening, `quotaLogPath` with `quotaLog` off, click/`--auto` race).
- **Code**: `plugin/dashboard/cli.mjs`, `plugin/dashboard/export.mjs`, `plugin/dashboard/page/update.js`,
  `plugin/dashboard/page/app.js`, `plugin/claude/dashboard.ts`, `plugin/antigravity/lib/dashboard.mjs`.

### `conso-tokens serve`
- **Need**: Serve locally with active Refresh and "Read Antigravity" switch.
- **Rule**: Binds `127.0.0.1` only (default `8421`, `--port`, `--no-open`, `--update-timeout`). Whitelists static
  assets (excludes `page/package.json`, `d3.LICENSE`), adds `X-Conso-Gen`, injects local meta tags, guards
  `POST /api/update` with an RW lock.
- **How to check**: `test/dashboard/lib/server.test.mjs` (whitelist, CSP, RW lock, timeout);
  `test/dashboard/lib/server-antigravity.test.mjs` (switch endpoints and `403` lock).
- **Code**: `plugin/dashboard/lib/server.mjs`, `plugin/dashboard/cli.mjs`.

### Page hosted elsewhere
- **Need**: Optional: read the page from another device through a static web server (nginx, Caddy, TrueNAS), without
  Node on that server.
- **Rule**: `conso-tokens page` prints `page/` and `export/`. Expose only `export/` (never archives, readings or
  config). Sub-paths need a trailing slash. Refresh and switch hide without local meta tags.
- **Known limit**: Opening `page/index.html` over `file://` fails (`fetch` blocked); use `dashboard.html`.
- **How to check**: `test/dashboard/cli.test.mjs` (`page` command options and help);
  `test/dashboard/package.test.mjs` (asset whitelist covers page graph).
- **Code**: `plugin/dashboard/cli.mjs`, `plugin/dashboard/page/data.js`.

### Simulated data
- **Need**: Test and screenshot every view without touching real logs or configs. Internal: not in the npm package, no
  command for users.
- **Rule**: `test/dashboard/simulated-data/prepare.mjs <dir>` runs the generator, then the dashboard, under a frozen
  clock: same data every day (`--now today` for screenshots). It fills a fake home folder with 8 fixed-seed weeks
  (`~$180` weekly, `~$45` 5 h, `~$120` Fable, Mythos, full reset) + Antigravity. The tests that use
  the generator take the environment of `isolated-env.mjs`, without the five variables that lead to real logs or change
  what is read (`DROPPED_VARIABLES`).
- **How to check**: `test/dashboard/isolated-env.test.mjs` (no variable leads to real data, every test concerned imports
  `clean-env.mjs`); `test/dashboard/calendar.test.mjs` (weekly reset, time changes, new year);
  `test/dashboard/lib/server.test.mjs` (served and refreshed, real profile neither read nor changed);
  `test/dashboard/fingerprints.test.mjs` (exports match recorded fingerprints).
- **Code**: `test/dashboard/simulated-data/`.

## Known gaps

None.
