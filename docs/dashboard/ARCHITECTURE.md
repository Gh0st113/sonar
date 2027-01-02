# Architecture

Detailed map of the modules and of the dashboard files, for contributors and coding agents. The short rules (what may
touch the disk, what must stay pure, cross-file checklists) are in
[`plugin/dashboard/AGENTS.md`](../../plugin/dashboard/AGENTS.md); this file holds the per-module detail. Files are named
from `plugin/dashboard/`; the tests are in `test/dashboard/`.

## Pipeline: what `export.mjs` computes

`export.mjs` turns `donnees.json` into the dashboard tables: off-PC usage detection (`OFF_PC`), slopes, weekly caps,
reset segments, plan-change weeks. It writes them to `export/`, and all together in `dashboard.html` (`lib/bundle.mjs`).
Last, it writes `dashboard-date.js`, two lines with the date of the figures (`consoDateDonnees`, from `genereLe`) and
per-source presence booleans (`consoSourcesDonnees`), read by an open `dashboard.html` (`page/update.js` and
`hasUnsavedForReload` in `page/app.js`).

## Pipeline: background refresh

Static page, background regeneration: no server. After an answer, `plugin/claude/dashboard.ts` (`refreshDashboard`) or
`plugin/antigravity/lib/dashboard.mjs` (`refreshInBackground`) starts `cli.mjs update --sonar --auto`. `cli.mjs`
(`prepareSonar`) alone decides, under the data lock, from `sonar-refresh.json`; it is the only reader and writer of that
file. The decision is only the throttle (`--auto-gap`, the `dashboardEveryMin` setting) and the Claude-profile check
below: a run happens even before the first opening (it then creates the data folder), and no background run opens the
browser. The run sleeps `--auto-delay` (10 s) after the throttle check and before the lock so the last answer's logs
are flushed. A run that finds nothing new rewrites nothing: aggregate keeps the previous `donnees.json` (content
compared, `genereLe` ignored), export writes only changed files, and the cli skips the export when neither aggregated
file changed. `--claude-dir` (passed by Claude's launcher when `CLAUDE_CONFIG_DIR` is set) is persisted in `claude.configDir` and
forwarded as `CLAUDE_CONFIG_DIR` to `aggregate` across clicks and `--auto` runs from both apps (cleared on return to the
default Claude profile; an `--auto --claude-dir` from a different profile exits `0` without mixing archives). `CONSO_TOKENS_ATTENTE_MS`, set by `cli.mjs` for a click, makes `aggregate` and `export` wait
for the lock.

## Pipeline: the dashboard page

**`page/`** is a standalone static HTML5 dashboard (`page/index.html`, `theme.css`, `theme-init.js`, `glossary.js`,
   `labels.js`, `data.js`, `context.js`, `claude.js`, `antigravity.js`, `models.js`, `view-calc.js`,
   `view-utils.js`, `overview.js`, `charts-view.js`, `update.js`, `page-settings.js`, `antigravity-toggle.js`,
   `charts.js`, `charts-calc.js`, `charts-core.js`, `charts-caps.js`, `charts-trends.js`,
   `charts-breakdown.js`, `tables.js`, `app.js`, `vendor/d3.v7.min.js`, plus `page/package.json` with
   `{"type":"module"}` so Node tests can import its ES modules directly). Served locally and 100% offline by
   `conso-tokens serve` (`lib/server.mjs`) with strict CSP (`script-src 'self'; style-src 'self'; style-src-attr
   'unsafe-inline'`, no inline `<script>` or `<style>`) and `<meta name="conso-local-api" content="1">` injected before
   `</head>` so the sidebar Refresh button is enabled only on the local server (hidden by construction in static
   hosting). Each table in `<data>/export/` is fetched over relative paths (`./export/<name>.json`). `page/labels.js`
   turns codes into sentences in French or English (Settings menu; to add a language, see "Adding a language" in
   `README.md`).

## Module boundaries

The scripts at the root (`aggregate`, `export`, `update-prices`, `serve`, `compare-ccusage`, `cli`) only parse options,
read and write files, and print. Everything else is in `lib/`; only `config`, `page-settings`, `prices`, `reading`,
`sources/*`, `files`, `repo` and `server` touch the disk or run a process. A new module must also be added to
`files` in `package.json`, or the npm package breaks.

- `config.mjs` is the only reader of `config.local.json`. It maps English keys to the old names (`legacyNames`), adds
  the `config.local.json: …` prefix to errors and exports `DATA_DIR`, `RESET_CYCLE`, `RESETS`, `EXACT_RESETS`,
  `PROMOTIONS`, `FABLE_CREDITS`, `PLANS`, `GAPS`, `TIMEZONE`, `projectName`, plus `HERE` (the package root, not
  `lib/`), `MODE` (`clone` or `package`), `BASE` and the two `tarifs.json` paths (`BUNDLED_PRICES`, `WRITTEN_PRICES`).
  `ANTIGRAVITY.enabled` is a getter: a damaged `page-settings.json` must stop `aggregate` and `export`, not the
  server, since the page is what repairs it. `reloadAntigravity` reads both files again at each call, for the server.
- `page-settings.mjs` is the only module that reads and writes `page-settings.json`, in the data folder: the choice made
  with the "Read Antigravity" switch, `{ "antigravity": { "enabled": true } }`. `capturePageSettings` captures the prior
  state (delete if absent or damaged, atomic rewrite if valid) so the server can roll back a failed switch without
  touching the file directly. No program ever writes
  `config.local.json`. The rule is `chooseAntigravity` (`settings.mjs`): the config key wins and locks the switch,
  else the choice of the page, else off.
- `settings.mjs` holds the pure validators (`parseCycle`, `parseResets`, `parsePromotions`, `parseFableCredits`,
  `parsePlans`, `parseTimeZone`, `chooseBase`, `sonarRoot`, `refuseInsideRepo`, `chooseDataDir`, `legacyNames`): it imports nothing and reads
  no file. This is the canonical API; `week.mjs` re-exports `parseCycle` / `DEFAULT_CYCLE` for older imports.
  `sonarRoot` recognises a clone or worktree of the sonar repository: its base folder is then `plugin/dashboard/`,
  unless `CONSO_TOKENS_SONAR=1` (set by `update --sonar`, which both sonar launchers use) asks for `~/.conso-tokens`. In
  that repository, whoever starts the run, `refuseInsideRepo` only allows data in `data/` and `donnees/` of the dashboard,
  the folders git ignores; the dashboard folder itself can only be the base folder (`config.local.json`, ignored too,
  and `tarifs.json`, tracked). `config.mjs` and `update-prices.mjs` give it real paths (`realRelative`), so a link, a short
  name or another case does not get around it.
- `week.mjs` is the only module that computes plan-week dates (`createCycle(cycle)` → `weekStart`, `startInstant`).
  The weekly cycle is in UTC (default Sunday 10:00), while calendar days use the configured `timeZone` (default
  `Europe/Paris`).
- `time.mjs`: durations (`DAY_MS`, `WEEK_MS`…), `parisDay`, `parisToUtc`, `parisDateTimeToUtc`
  (parameterized by `timeZone = 'Europe/Paris'`). Use it instead of writing `864e5` or a new date formatter.
- `prices.mjs`: built-in prices, `isValidPrice`, `isValidTier`, `loadPrices` (reads `tarifs.json`), `computeCosts(call, { prices, tiers })`.
- `prices-antigravity.mjs` is pure: the Gemini prices (`GEMINI_PRICES`, entered by hand with their source and date in
  `GEMINI_SOURCE`; `assumed: true` marks a price that is not on Google's page) and `priceReply(reply, { prices, tiers
  })`, which returns a copy with the model without its effort suffix (`stripEffort`), its costs, `unpriced` and
  `assumed`. Claude models use the Anthropic prices, long-context tier included. Unknown model: cost `null`. Missing
  counter: that part is `null` and the total counts the rest. Cache writes are not provided today; if they are one day,
  Claude and (from 2027-01-12) Gemini 4 pay 1.25 × input; Helium, which the page does not name, gets an unknown write
  cost (`null`, or `$0` for 0 tokens) from that date, and `cout: null` if no other counter is priced.
- `reading.mjs`: archive (`readArchive` / `writeArchive`), the readings file (`chooseReadingsFile`,
  `readManualReadings`), the Antigravity archive (`readAntigravityArchive` / `writeAntigravityArchive`, same
  guarantees) and the sonar log (`readSonar` reads rotated `quota-log.<timestamp>.jsonl` archives and the active file
  oldest first, deduplicating identical readings, and keeps the lines without `source` or with
  `source: "claude-code"`; readings of another tool are counted and left out). It re-exports the functions of
  `sources/`, so `aggregate.mjs` has a single import.
- `sources/scan.mjs` is what every log source shares and parses no log payload: `listFiles`, `rotatedArchivesOf`
  (sibling `.<yyyy-MM-ddTHHmmssZ>` rotated quota logs, oldest first, case-insensitive stem/extension on `win32`),
  `recordEntry` (stores a counter in an archive Map and tells whether it changed) and
  `scanFiles(files, index, readFile, options)`, the incremental loop.
- `sources/claude-code.mjs` reads the Claude Code and Cowork logs (`readLogs`, the only code that opens them, so the
  "never conversation content" rule lives there).
  `callsFromLine` (pure) turns one log line into answers: the main model's (top-level `usage`), then one per advisor
  step (`usage.iterations` of type `advisor_message`, own model, key `<id>:advisor:<n>`, as ccusage does); `message`
  steps are already in the top-level counters. If no non-empty string identifier (`message.id`, `requestId`, `uuid`,
  excluding literal `'undefined'`) is present, `callsFromLine` returns `[]` and the line is counted as `unreadable`
  (stored as `illisibles` in the `fichiers` index);
  on read, `readLogs` also purges any legacy `'undefined'` (`'undefined:advisor:<n>'`) archive keys and clears the
  `fichiers` cache when it does so. At equal output, a known answer takes the counters of the line read but keeps its
  time, folder, session and sub-agent flag (a resumed session copies the original's messages); an advisor step follows
  its main answer. `archive-appels.json` also stores an optional `fichiers` incremental index
  (`taille`, `mtimeMs`, `lignes`, `illisibles` keyed by resolved path): unchanged cold files are skipped (with a ±2 s
  hot-file guard to avoid racing active writes), vanished file entries are pruned without dropping archived counters,
  `scanFiles` reports `modified` so `aggregate.mjs` skips rewriting the archive when unchanged, and `--full` forces a
  complete re-read and rewrite.
- `sources/antigravity.mjs` reads the Google Antigravity transcripts (desktop app, IDE, `agy` CLI) when the
  `antigravity` config key or the switch of the page enables them:
  `~/.gemini/<app>/brain/<conversation>/.system_generated/logs/transcript.jsonl`, never `transcript_full.jsonl` or
  `chunks/`, which repeat the same answers. It exports `antigravity`, the contract of a source: `id`, `costKind`,
  `listFiles(home)`, `readFile(entry, tables)` for `scanFiles`, and `missingFields(responses)`, the counters no answer
  carries. `stepFromLine` (pure) turns one line into a step: `PLANNER_RESPONSE` → `reponses`, `CHECKPOINT`
  (compaction: tokens but no model) → `compactages`, never in the answer totals. A missing counter is `null` ("not
  provided"), never 0; the model slug is kept as written; tokens on an unknown step type, or a line without a usable
  number or time, count as unreadable. Key: `<conversation>:<step_index>:<created_at>`, because Antigravity sometimes
  reuses a step number for another answer. Same number and second with different counters: only the largest output is
  kept, marked `ambigue` and reported on every run. `archive-antigravity.json` holds `reponses`, `compactages`,
  `conversations` (next item) and its own `fichiers` index; an answer only stores its conversation id.
- `sources/antigravity-folders.mjs` finds the folders and the parent of each Antigravity conversation.
  `refreshConversations(conversations, home)` completes the archive table `conversations` (`{ <id>: { dossiers:
  [path…], parent: id | null } }`, absent from older archives) from, in order, the `conversation_summaries.db` of each
  app (desktop first), what the table already holds, and `~/.gemini/sonar/sessions-index.jsonl`: a known folder or
  parent is only replaced by the database's, never erased. SQL reads three columns, never titles or previews, and the
  database is never copied. It is opened so that no file next to it is created or changed: `-wal` and `-shm` both
  present → read-only with `readonly_shm=1` (a plain read-only connection still writes to `-shm`); neither →
  `immutable=1`; only one → not opened. Without `node:sqlite`, or with an unreadable database, a warning and the
  fallbacks. `attachConversations(responses, conversations, projectName)` (pure) returns copies with `session` (top conversation),
  `sousAgent`, `agent`, `cleProjet` (same form as Claude Code's folder keys, so naming rules are shared) and `projet`.
  It runs on every pass and is never archived: a folder may arrive after a transcript that will not be read again.
  Several folders: the first one counts. No folder: `NO_FOLDER` (`'Antigravity (sans dossier)'`), never `null`, which means Cowork in `aggregates.mjs`.
- `sources/antigravity-quotas.mjs` reads the weekly quota readings of the sonar plugin for Antigravity
  (`readQuotas`), found by `quotasFile` (`SONAR_AGY_QUOTA_LOG`, else `quotaLogPath` in the plugin's `config.json`, else
  `~/.gemini/sonar/quota-log.jsonl`) together with its rotated `quota-log.<timestamp>.jsonl` archives (oldest first,
  deduplicating baseline lines carried over across the 3 MiB rotation boundary). The rules copy those of the plugin,
  which the npm package cannot import; a test compares the answers of `isAllowedLogPath` and `isSafeLogPath`. One
  `{ quota, t, pct, resetAt }` per line. `quota` is the `pool` of the
  log: `gemini`, or `3p` for the Claude and GPT models. `presence` lines (nothing changed for 15 minutes) count as readings.
- `quotas-antigravity.mjs` is pure: those readings → one row per quota (`weeklyQuotas`), the last official percentage and
  the start of its counter (`debut`): seven days before the reset, or the time of an early reset. A drop of 5 points or
  more in the same window is one, unless the next reading goes back up. `debut` is `null` when the time of the drop is
  not known (not near 0, or found after a long gap): the page then shows no pace. No estimate and no cap in dollars: the
  price of one point varies too much between Gemini models.
- `files.mjs`: shared atomic writes (`writeAtomic`, unique temp file + `renameSync`) and exclusive data-directory
  locking (`acquireLock` / `withLock`, `wx` lock file with PID + timestamp and stale-lock recovery). Also the real
  path of a folder that may not exist yet (`realPath`, `realRelative`).
- `aggregates.mjs` is pure: answers, limits and readings → the fields of `donnees.json` (`aggregate`). It works on copies,
  sorts all inputs canonically so `donnees.json` is byte-for-byte deterministic regardless of archive Map iteration
  order, and precomputes exact picodollar `BigInt` / `Float64Array` prefix sums in `indexByTime` so `sumBetween` answers
  interval sums in `O(log N)` without `slice`. Fable answers inside a `fableCredits` period (stored as `creditsFable` in
  `donnees.json`) are left out of these indexes, so out of every cap, but stay in all cost totals; `parSemaine` keeps their share
  (`coutCredits`, `sortieCredits`), which `weekly.mjs` subtracts from the week and copies to `plafondsHebdo`, where
  `computePlan` (`view-calc.js`) subtracts them from the amount written next to the gauge. These
  fields exist only with the key set, and `export.mjs` refuses to run if the periods differ from the config.
- `aggregates-antigravity.mjs` is pure: attached answers (`attachConversations`) → `donnees-antigravity.json` (`aggregateAntigravity`:
  unrounded sums per day, folder, model, hour and session, `total`, `compactages` apart) → the eight `…_antigravity`
  tables (`buildAntigravityTables`). Nothing in common with `donnees.json`: no cap, and `quotas_antigravity` is
  the output of `weeklyQuotas` as is. A sum stays
  `null` while no answer provides the counter. `reglages_antigravity` is one row with `genereLe`, apart
  from `reglages` so that Claude Code's tables stay the same. The five main tables share the columns `cout`, `appels`,
  `jetons`,
  `entree`, `ecritureCache`, `lectureCache`, `sortie`, `reflexion`, `coutSuppose` (part of `cout` at an assumed price),
  `appelsSansTarif` and `appelsIncomplets` (answers with a missing expected counter or an unpriced cache write);
  `compactages_antigravity` has only the
  counters. `modeles_antigravity` also has the cost per token type (`coutEntree`, `coutEcriture`, `coutLecture`,
  `coutSortie`) and the replies per context size (same ranges as `details`); `sansContexte` counts the replies whose
  size is unknown, because the input or the cache read is missing. `heures_antigravity` has one row per day, clock hour (`heure`, 0 to 23, same time zone as the days) and
  model, none for an hour without any answer; when clocks go back, both 2 am hours share a row. Costs are rounded to a
  millionth of a dollar, not a cent; days without any answer have no row. A session is a top conversation with its
  sub-agents. `aggregate.mjs` writes the file in the data folder and deletes it when the source is off, except when
  `--output` points outside the default `donnees.json` (in-memory Claude-only run that leaves the data folder,
  archives, lock and Antigravity files untouched); `export.mjs` refuses to run if the source is on and the file is
  missing, uses another time zone or predates `heures` (0.8.0).
- `weekly.mjs` is pure: off-PC detection, slopes, the weekly-cap row of each week (`analyzeWeekly`) and optional Fable
  weekly-cap rows (`analyzeFable`): an `etat` code plus fields (`pct`, `forfait`, `fourchette…`, `coupee…`,
  `indicatif…`, `resetNote`), the same columns in every row (`forfait` carries the active plan for each week, or `null`
  before the first declared plan, so the page never recomputes it). Without a cap, `borneBasse` / `borneBasseSortie`
  (« at least X ») carry the costliest segment of the week: each segment restarts at 0% and fits within 100%, so the
  cap is at least that one, never their sum (`null` for a reset declared without its time). A week cut by declared
  resets has one entry per part in `parties` (`[]` otherwise): the same columns for that counter alone, plus
  `debutPartie`; in the row itself, the state, the cap and its range keep describing the part with the highest local %,
  and the use (`consomme`, `consommeSortie`) the whole week. Fable rows have `parties` too, with the columns
  of a Fable row. A reset declared for a later date cuts nothing until then. For the current week,
  `pctDepuis`, `horsDepuis`, `plafondDepuis` and `plafondDepuisSortie` describe the meter since it last started, at the
  opening of the week or at the last declared reset (then `depuisReset`, `consommeDepuis` and `sortieDepuis` are filled
  too): the page's gauge uses them. `pctDepuis` is the last official % read since then (0 without any), which already
  includes all off-PC usage and any promotion, declared or not, plus the cost since that reading ÷ the price of a point.
  Readings under 10% are too low to measure a cap and stay out of `projections`: `aggregates.mjs` keeps the latest
  reading apart, in `compteurHebdo`. The price of a point is the one measured since the meter started, from 10% and if
  at least two thirds of the points were used on this PC. Otherwise it is the cost-weighted median of the 40 latest
  slopes of the same plan: a slope made mostly off this PC cost almost nothing here, so it hardly counts. Without any
  slope, it is the cap of the retained segment ÷ 100. `pctDepuis` is 100 only when the cap is known to be reached: an estimate stops at 99.9.
  `plafondDepuis` is the cost so far plus the points left at that price. When no price is known, or when the week mixes
  two plans, `pctDepuis` is the reading alone and `plafondDepuis` is `null`. It never modifies `donnees`.
- `promotions.mjs` is pure: temporary usage promotions (`multiplierAt`, `windowPromo`, `actualCap`). A weighted
  cost (each answer ÷ the multiplier at its time) moves like the plan meter, so weighted cost ÷ % is the base cap, even
  when a window straddles a promotion boundary; every comparison (off-PC, slopes, checks) uses it. The displayed cap is
  `cost + (base − weighted) × multiplier at the end of the window`. Cap rows carry `promo` (`null`, `pure`, `mixte`)
  and `multiplicateur`, plus `plafondBase` for the two tables `checks.mjs` compares (`plafondsHebdo`, `pentes`), all
  `null` without a promotion. `aggregate.mjs` stores the promotions it used in
  `donnees.json`, and `export.mjs` refuses to run if they differ from the config.
- `tables.mjs` is pure: `donnees.json` → the 19 tables (`buildTables`), with `GROUPS` and `isLegacyFormat`.
  `details` has one row per day, plan week and model (counters, cost per token type, replies per context size), so the
  page can filter every figure by model; the day of the weekly reset has rows in two weeks. `heures` has one row per
  day, clock hour and model, like `heures_antigravity`. Their costs are rounded to a millionth of a dollar. `sessions`
  has the tokens per type and `appelsSansTarif`, the replies of any of its models without a price. `projets` has
  `appelsSansTarif` too, counted by `aggregates.mjs` in `jourProjet`. Both keep such replies at $0: the page turns that into
  an unknown cost (`prepareSession` in `claude.js`) or marks it partial (`prepareSessions` in `antigravity.js`); for
  folders, `computeFolders` in `view-calc.js` does both, on the whole period.
- `checks.mjs` is pure (no disk access, `now` passed in). There are two levels: `anomalies` (a certain bug in
  `aggregate`/`export`) and `toVerify` (implausible but possibly true), formatted by `formatReport` (`CHECKS: OK` or a
  list). It owns `WEEKLY_STATES` (the list of weekly states,
  same list as `STATES` in the page), `checkAntigravity` (each Antigravity table against its own total, no session
  counted in both tools; an unpriced model is `toVerify`) and `planOf` (used by `weekly.mjs` to populate
  `plafondsHebdo.forfait` and by `checks.mjs`).
- `bundle.mjs`: `dashboard.html`, the page with its CSS, scripts, D3 and tables in a single file that opens over
  `file://`.
- `repo.mjs`: the `REPO:` lines (`repoStatus`, runs `git status` on the dashboard folder only).
- `server.mjs`: local `node:http` server (`createServer`, `127.0.0.1` only), strict `Host`/`Origin`/`Content-Type`
  checks, `POST /api/update` RW lock + `X-Conso-Gen` generation header, strict CSP (`script-src 'self'`), explicit
  static asset whitelist (never serves `page/package.json` or `page/vendor/d3.LICENSE`), and `injectLocalApi`
  inserting `<meta name="conso-local-api" content="1">` before `</head>` for static-mode safety, plus
  `<meta name="conso-version">` with the package version for the Settings menu and `<meta name="conso-antigravity">`
  (`on`, `off` or, if `config.local.json` cannot be read, `unknown`; then `locked` if the page cannot choose), read
  again at each page load; no such tag when `createServer` gets no `settings`. The body of
  `POST /api/update` may carry
  `{ "antigravity": { "enabled": … } }`: refused (403) if the config key decides or if that file cannot be read, else
  captured via `settings.capture` and written under the update lock before `aggregate`. If the update fails before
  `export` (or throws), the prior state is restored before replying; if `export` fails after `aggregate` succeeded, the
  new choice is kept. Every reply gives the real state back.
- `page/` is a standalone modular ES frontend, bilingual (FR / EN) and 100% offline. Claude Code and Antigravity share
  one layout (#152): same blocks, same drawings, separate data. `state.raw` keeps every table and `state.tables` only
  those of the source shown (`installTables` in `app.js`), so nothing can add the two up. In `index.html`,
  `data-pour="claude"` or `data-pour="antigravity"` limits an element to one source (hidden by `theme.css`, from the
  `cc-source-antigravity` class of `.cc`, which also carries the blue accent and that source's model colours).
  - `index.html`: full HTML5 document with no inline `<script>` or `<style>` and no `<meta name="conso-local-api">` on
    disk; fixed texts carry every language (`<span lang="fr">…</span><span lang="en">…</span>`, dollars / tokens
    variants in `cc-usd` / `cc-jet`), toggled by classes on `.cc` (`cc-lang-xx`, `cc-jetons`) read by `theme.css`.
  - `theme.css` + `theme-init.js`: design tokens, layout/component styles and early theme initialization.
  - `glossary.js`: `LANGUAGES`, `DEFAULT_LANGUAGE`, `GLOSSARY`, `tr`, `weekday` (UI strings and `aria-label`s).
  - `labels.js`: `PHRASES` and code-to-sentence formatters (`STATES`, `types`, `buckets`, `causes`, `threads`).
  - `data.js`: fetches `./export/*.json` (and triggers `POST /api/update` when `<meta name="conso-local-api"
    content="1">` is present).
  - `context.js`: page state, `localStorage` persistence, `Intl` formatter cache and shared `ctx` accessors.
  - `antigravity.js`: the Antigravity source (#130). `displayableSource` picks the source among the tools
    shown (Antigravity only if its five 0.8.0 tables are in `_tables.json`; without `heures_antigravity`, only the hours
    card says so); without a choice, the first one with data or a table in error. "Tools shown" is an ordered list
    (`cc-outils`, e.g. `antigravity,-claude`: `-` = unticked) whose pure rules are here too and work for any number of
    tools: `parseTools`, `visibleTools` (ignores the setting when no ticked tool is in the export, so the page always
    has something to show), `toggleTool`, `moveTool`, `initialSource` (`cc-ouverture`: last viewed or first).
    `antigravityView` prepares its tables for the page (a `null` model becomes `UNKNOWN_MODEL`, so it can be filtered);
    its weeks and months are calendar ones, since each quota has its own reset. Without `quotas_antigravity`, only the
    quota card says so. Whether a window is over is decided on the page (`computeQuota` in `view-calc.js`), not in the export, which may
    be read much later. So is a week that has not started: at 0%, with no reset date or one seven days after the reading.
  - `claude.js`: the Claude Code source. `claudeView` gives its tables the same shape as those of `antigravityView`, from
    `details` and `heures`; the cost of a model without a price, 0 in the export, becomes `null`. With an export from
    before 0.10, the missing counters are `null`, the hours card says so, and `missingDetail` shows a note; it also does
    when the sessions have no tokens per type (up to 0.14).
  - `models.js`: name, symbol, version and colour of a model, for both sources. `modelName` makes a readable name from
    any slug; `CLAUDE_FAMILIES` declares each Claude family's hues (Opus and Sonnet grade their three latest versions
    across the full history, then fall back to neutral grey), and Antigravity reuses `--cc-opus-0` and `--cc-sonnet-0`
    alongside its Gemini hues (`--cc-vue-f0` to `f4`) and two GPT hues (`--cc-vue-g0`, `g1`), given to the two most
    recent GPT models of the history. All hues are checked for colour blindness in `colors.test.mjs`, which also keeps
    the hues of Antigravity apart from those of Claude Code (except Carbon, black on purpose, and the shared ones);
    models sharing a hue share one legend entry (`modelLegend`).
  - `view-calc.js`: pure computations of the shared blocks and their three CSV files. The period is clipped to the
    data; averages follow the dollars / tokens unit, and cost averages leave out replies without a known price; the model
    filter (`sessionsFilter.model`, also the one of the sessions table) applies everywhere except the plan gauge, caps,
    cache rebuilds, folders and data quality. The plan gauge and its forecast are the same in both units: the official
    percentage, else dollars ÷ cap in dollars; only the written amounts follow the unit. A sum goes through `addKnown`, never `Number()`, so `null` stays
    unknown.
  - `view-utils.js`: small parts of those drawings (known or unknown value, HTML node, model tile, proportion bar).
  - `overview.js`: overview strip of a chart wider than its card (click, drag, arrow keys), shared by the hours grid and
    the two scatter plots.
  - `charts-view.js`: the drawings of the shared blocks (`VIEW_DRAWS`), on top of `charts-core.js`. What a
    tooltip shows is also in a CSV file. In anonymous mode, a folder used in both tools keeps its Claude number.
  - `update.js`: sidebar Refresh card controller (`POST /api/update`, progress bar, status and controls summary), and, in
    `dashboard.html` only, the Reload link and the reload on return to the tab (`bindReload`). The date comes
    from a `<script>` tag because browsers block `fetch` over `file://`.
  - `page-settings.js`: tool selector and "Tools shown" (`syncTools`: one element per tool, never recreated nor
    moved while it has the focus) and Settings menu (open, close, position, and its place in the DOM, which changes at 960 px so that
    Tab follows the screen), theme (`auto` = no `cc-theme` key, so the system decides) and version, read from the `conso-version` meta that the local server injects. Browser choices only: it never
    writes `config.local.json`.
  - `antigravity-toggle.js`: "Read Antigravity" switch of the Settings menu, sent through the `run` of `update.js`.
    Its state is always the one given by the server (meta, then each reply). It asks before turning off, with the focus on
    Cancel, is blocked during any update, and cannot be turned off when only Antigravity has data.
  - `charts-calc.js`: pure helpers without DOM or D3 (off-PC formatting, cap segments/bridges, reconstruction
    totals, folder anonymity, session filters, CSV encoding and the CSV files of the caps).
  - `charts-core.js`: shared SVG/DOM primitives (horizontal scrolling with pinned Y axis, tooltips, axis styling,
    horizontal bars, UTC extent, empty/error markers).
  - `charts-caps.js`: weekly cap charts (all-models and Fable, sharing a common renderer; `↺` under
    the date of the weeks with a declared reset) and UTC scatter plots (slopes and 5 h caps,
    sharing a common renderer; at least 22 px per day, then they scroll).
  - `charts-trends.js`: the single trend chart (days, weeks or months, stacked by model) with its title and
    legend; for Claude Code, also the declared resets (lines per day, `↺` under the date per week, tooltip per month), days
    without logs
    and incomplete weeks.
  - `charts-breakdown.js`: cache reconstructions.
  - `tables.js`: HTML tables of the caps (weekly: sortable, one expandable row per week linked to the
    chart, or a total and one row per counter if a reset cuts it; Fable: simple rows, cut the same
    way), and the tools of the sessions table (search, filters, count, CSV button).
  - `charts.js`: thin barrel re-exporting chart/table renderers and pure helpers (bundled D3 v7 in
    `vendor/d3.v7.min.js`).
  - `app.js`: UI orchestration, data loading, filters, language, unit and folder-name switches, observers and redraws.
  - `package.json` (`{"type":"module"}`): allows `node --test` to import `page/*.js` as ES modules; never served by
    `lib/server.mjs`.

