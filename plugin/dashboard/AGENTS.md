# AGENTS.md

Guidance for coding agents (Claude Code, Codex, Gemini, others) working in this repository.
Per-module detail: `../../docs/dashboard/ARCHITECTURE.md`; release procedure: `../../docs/dashboard/RELEASING.md`.

Local dashboard of Claude Code usage: API-price cost of the logs, per plan week / day / folder / model / session, plus
an estimate of the weekly plan cap in dollars. **Code, comments and CLI output are in French**: keep them so.
**Everything git / GitHub is in English**: commit messages, PR titles and descriptions, issues, changelogs, releases.
What the user types or stores has English names (options, files, config keys, `cli.mjs` commands); the old French names
are still accepted, and giving both forms of one name is an error.

## Commands

Node.js 22+, plain ES modules (`.mjs`), no dependency, no build or lint step. `package.json` publishes the npm package
(`npm test` = `node --test` in `../../test/dashboard/`, also run by `prepublishOnly`; the `conso-tokens` command is `cli.mjs`: `update`,
`aggregate`, `export`, `prices`, `serve`, `page`, `help`).

```
node agreger.mjs                 # logs → <data>/donnees.json (+ archive-appels.json; Antigravity: + 2 files)
node exporter.mjs                # donnees.json → <data>/export/*.json (19 tables, or 27), CONTRÔLES, DÉPÔT
node servir.mjs [--port <n>] [--no-open]   # offline server on 127.0.0.1: page, export/, POST /api/update
npm test                         # all tests (../../test/dashboard/)
node --test ../../test/dashboard/lib/semaine.test.mjs   # one file
node --test --test-name-pattern "lireResets" ../../test/dashboard/lib/reglages.test.mjs   # one test
node maj-tarifs.mjs              # rewrite tarifs.json from the official Pricing page (refuses on any doubt)
node comparer-ccusage.mjs        # optional, clone only (not in `files`): per-day tokens vs pinned ccusage (npx)
```

`agreger.mjs` options: `--logs <projects dir>` (repeatable, logs from another PC), `--output <file>`,
`--quota-log <sonar quota-log.jsonl>` (old names `--journaux`, `--sortie`, `--journal-quota`), `--antigravity` (turns the
source on if no choice is saved), `--full`. `cli.mjs update --sonar` is for the two sonar launchers only, with `--auto`
for their background refresh and `--claude-dir <dir>` for Claude's `CLAUDE_CONFIG_DIR` (`sonar-refresh.json`, read and
written by `cli.mjs` alone).

`<data>` is `data/` (git-ignored; an existing `donnees/` is still used) or `dataDir` from `config.local.json`
(git-ignored; template `config.exemple.json`), in this folder for a clone. For the installed npm package, and for every
run started by sonar (`--sonar`), the base folder is `~/.conso-tokens/` instead; `CONSO_TOKENS_DIR` replaces it in all
cases (absolute path or `~/…`). Inside the repository, no other place is accepted: the data could be published.

Simulated data, isolated from your real logs and `config.local.json`: `demo/generer-demo.mjs`, see "Try with
simulated data" in `README.md`. Set `HOME` and `USERPROFILE` to the demo folder (`os.homedir()` reads `USERPROFILE` on
Windows and `HOME` on Linux/macOS) and `CONSO_TOKENS_DIR` to its `.conso-tokens` folder, where the demo's config is.

## Pipeline

1. **`agreger.mjs`** reads `~/.claude/projects/**/*.jsonl` (and on Windows, Cowork local sessions for history). It reads
   only `usage` / `model` / `timestamp` / path fields, **never conversation content** (only exception: the rate-limit
   banner of `<synthetic>` messages, to get the reset time): keep it that way. It merges in the counter archive (Claude
   Code deletes old logs; the archive keeps every answer already counted), the sonar quota log
   (`~/.claude/sonar/quota-log.jsonl`), `rate_limit_event` lines, and manual `readings.json` (or `releves.json`). Costs
   use `tarifs.json` (built-in `INTEGRES` / `PALIERS_INTEGRES` are only a fallback). Options and file names are checked
   before anything is written. An unreadable archive stops the run: it must never be overwritten with less; it is
   written to a temp file and then renamed. With Antigravity on (config key, else switch of the page; off by default),
   it also stores the counters of the Antigravity transcripts (`~/.gemini`, never written to), and the folders and
   parent of each conversation, in `archive-antigravity.json`, then prices them in `donnees-antigravity.json`: never
   mixed with Claude Code's answers, never used by `donnees.json` or the 19 tables (#130).
2. **`exporter.mjs`** turns `donnees.json` into the dashboard tables (`export/*.json`) and a self-contained `dashboard.html` via `lib/bundle.mjs` (what it computes: `../../docs/dashboard/ARCHITECTURE.md`). Tables
   hold **codes and numbers, never sentences** (e.g. `etat: 'projete'`, `type: 'cacheRead'`). It uses one `maintenant`
   for the whole run. With Antigravity on, it adds the `…_antigravity` tables; off, it deletes leftover ones. At the end
   it prints `rapport(controler(...))` (`CONTRÔLES : OK` or a list) and, in a clone, a `DÉPÔT` line if the git working
   tree changed (no such line: nothing changed): a data update must not change anything in the repo.
3. **`page/`** is a standalone, bilingual (FR / EN), 100 % offline ES-module dashboard served by `conso-tokens serve`
   (`lib/serveur.mjs`, `127.0.0.1` only) with a strict CSP: **no inline `<script>` or `<style>`** in `page/index.html`.
   The server injects `<meta name="conso-local-api" content="1">` so the Refresh button exists only on the local server.
   Files, CSP and language handling: `../../docs/dashboard/ARCHITECTURE.md`; adding a language: "Adding a language" in `README.md`.

## Module boundaries

The scripts at the root (`agreger`, `exporter`, `maj-tarifs`, `servir`, `comparer-ccusage`, `cli`) only parse options,
read and write files, and print. Everything else is in `lib/`; only `config`, `choix-page`, `tarifs`, `lecture`,
`sources/*`, `depot` and `serveur` touch the disk or run a process. A new module must also be added to `files` in
`package.json`, or the npm package breaks. Per-module detail (exports, rules, page files): `../../docs/dashboard/ARCHITECTURE.md`.

- `config.mjs` is the only reader of `config.local.json`; `reglages.mjs` holds the pure validators (canonical API).
- `choix-page.mjs` is the only reader and writer of `page-settings.json` (data folder), the choice made with the "Read
  Antigravity" switch. The `antigravity` key of `config.local.json` wins and locks the switch; no code ever writes
  `config.local.json`. Turning the reading off must never erase `archive-antigravity.json`.
- `semaine.mjs` is the only module that computes plan-week dates (weekly cycle in UTC, default Sunday 10:00; calendar
  days always Europe/Paris). Use `temps.mjs` for durations and Paris dates, never `864e5` or a new date formatter.
- `sources/` has one module per AI tool, the only code that opens and understands that tool's logs, so the "never
  conversation content" rule lives there (`claude-code.mjs`: `lireJournaux`; `antigravity.mjs`, off unless the
  `antigravity` config key or the switch of the page enables it; `antigravity-dossiers.mjs`: its folders and sub-agents,
  three columns of its database, never the titles; `antigravity-quotas.mjs`: its weekly quotas, from the log of the
  sonar plugin). `sources/parcours.mjs` holds what they share and knows no log format. `lecture.mjs` (one archive per
  tool, `%` readings) re-exports their functions.
- `agregats`, `agregats-antigravity`, `quotas-antigravity`, `tarifs-antigravity`, `hebdo`, `tables` and `controles` are pure (`controles`: no
  disk access, `maintenant` passed in; two levels, `anomalie` = certain bug, `aVerifier` = implausible but possibly
  true).
- `serveur.mjs`: strict `Host` / `Origin` / `Content-Type` checks, explicit static asset whitelist (never serves
  `page/package.json` or `page/vendor/d3.LICENSE`).

## Code style

These rules apply to new or modified code: older code may still break them (a nested ternary in `reglages.mjs`, short
names); fix it when you touch it, in a change of its own if it is more than formatting.

- Comments say **why**, not what: the reason for a rule, a trap, a source; the code already says what it does.
- **120 characters per line at most**, comments included (counted in characters, not bytes). A string literal
  (an error message, a test title) that cannot be split without changing it may stay longer. Some files not yet
  realigned still have longer lines: shorten them when you touch them.
- **One level of ternary** at most: beyond that, an `if`, a small function or a lookup table.
- **Readable names**, in French like the rest of the code (`debutSemaine`, not `ds`); short names only for a loop index
  or a one-line callback.
- **One module, one role**: see "Module boundaries" above; a new role gets its own module in `lib/`.

## Tests

- Tests live outside `plugin/` in `../../test/dashboard/` so they are not bundled in the installed Sonar plugin.
  Run them with `npm test` from `plugin/dashboard/` (`cd ../../test/dashboard && node --test`).
- GitHub Actions (`.github/workflows/dashboard.yml`) runs `npm test` on every PR and on `main` that changes
  `plugin/dashboard/`, `test/dashboard/` or a file they depend on (Ubuntu and Windows, Node 22 / 24 / 26), on demo data (asserted non-empty so `controles` cannot skip), then fails if the working tree
  changed or if git-ignored `data/` or `donnees/` appeared.
- `paquet.test.mjs` checks that `files` in `package.json` lists every file the command reaches (`tarifs.json`
  included), every `lib/` module and every page asset the server serves (`ASSETS_STATIQUES`, verified against the
  `page/index.html` and `page/*.js` graph). `style.test.mjs` is a ratchet on lines over 120 characters: per-file
  ceilings (`PLAFONDS`) that may only go down; lower a ceiling when you shorten lines.
- `clone.test.mjs` (root) copies the code into a fake sonar repository with a fake home folder: base folder, `--sonar`,
  refused data folders.
- `empreintes.test.mjs` (root) aggregates and exports the demo under a frozen clock and compares the fingerprint of
  every file with the recorded one: another AI source must not change the Claude Code exports by a byte. After an
  intended change of the tables, check that only the expected files differ, then record the new fingerprints. The
  scenarios take the reset from the demo's config: undeclared, the checks would report it. A second scenario fills the
  tables the demo leaves empty (invented plans and promotion) and adds `weekly` and `fable` resets and one manual
  reading; a third one records the `…_antigravity` tables of the demo.
- `agregats`, `hebdo` and `tables` tests are pure: small hand-written answers or readings, with expected values worked
  out by hand (e.g. 50,000 Opus 5.5 output tokens = $1). Add a case there when you change a rule.
- `libelles.test.mjs` (root) imports `page/libelles.js` and `page/dico.js` directly as ES modules: each code must give
  the exact sentence expected, each state of `ETATS_HEBDO` must have one, and every language in `LANGUES` must cover
  every phrase, `DICO` entry and fixed HTML text.
- `antigravity-page.test.mjs` (root) covers the Antigravity view: source choice, `null` against 0, period, model filter,
  weeks and months, hour slots, symbols and colours, rounding, wording in both languages, anonymous mode, CSV, and a
  Claude view that is the same with the source on or off.
- `claude-page.test.mjs` (root) covers what the shared page computes for Claude Code: key figures, unpriced models, token
  types, plan weeks and the day they share, week in progress, plan gauge, and an export older than `details`.
- `resets-page.test.mjs` (root) draws the trend chart and the weekly cap chart with the real D3 in a minimal DOM
  (`tests-dom.mjs`, shared): declared resets must show in days, weeks and months, and on the caps.
- `plafond-page.test.mjs` (root) draws the weekly cap table (states, sort, details, link with the chart) and the two
  scatter plots (axis dates, overview strip).
- `age-page.test.mjs` (root) covers the age of the data: wording, one age per source, older exports, and what the page
  redraws every minute, at midnight and at the weekly reset.
- `forfait-page.test.mjs` (root) covers the plan week card: where the cycle details are, the "default cycle" warning and
  the card without any known week.
- `quotas-page.test.mjs` (root) covers the weekly quota card of the Antigravity view: gauge, pace, early reset, folded
  second quota, reading too old or missing.
- `lecture-antigravity-page.test.mjs` (root) covers the "Read Antigravity" switch, from the real HTML: states,
  confirmation, keyboard focus, lock, only tool with data, update in progress. Its files are in
  `lib/choix-page.test.mjs` (history kept when off) and its requests in `lib/serveur-lecture.test.mjs`.
- `heures-page.test.mjs` (root) draws the hours grid twice in one frame: the first drawing must not overwrite the dates.
- `couleurs.test.mjs` (root) reads `page/theme.css` and computes the contrast of the accent and warning texts, and the
  distance between the model colours of each view, also as seen with three kinds of colour blindness. The colours of the
  Antigravity view must also stay apart from those of the Claude view, except Carbon (black on purpose) and the shared
  Opus and Sonnet.
- `semaine`, `reglages` and `maj-tarifs` tests are pure. `maj-tarifs.test.mjs` breaks a saved copy of the Pricing page
  (`tests-pricing-20261113.md`) in one way per test.
- `lib/controles.test.mjs` runs on **your real exported data** (`<data>/donnees.json` + `export/`) and breaks one thing
  per test. Without data every test is skipped, and a test needing more history than you have is skipped, not failed.
  Run `agreger` and then `exporter` first; `CONSO_TOKENS_DIR=<folder> npm test` points it at other data (e.g. demo).
  The check of the unbroken real data fails only on an `anomalie`; `aVerifier` items may be true, so they are printed
  as test diagnostics (and by `exporter`), never turned into a failure.

## Cross-file changes

- Behaviour a user can see, new or changed: update its section in `../../docs/dashboard/FUNCTIONAL.md` (need, rule, what
  is left out, how to check) in the same PR.
- New model or price: run `node maj-tarifs.mjs`. To give the model its own chart series, add it to `GROUPES` in
  `lib/tables.mjs`; unknown models already get an automatic series key. Fable and Mythos stay out of `GROUPES` on
  purpose: one series per version. The page works on exact model names (table `details`): its symbols and colours are
  in `page/modeles.js`, where a model without an entry gets a neutral grey. Check any new colour with
  `couleurs.test.mjs`.
- Gemini price: edit `GEMINI` and `SOURCE_GEMINI` (date of the page) in `lib/tarifs-antigravity.mjs` by hand, never
  `tarifs.json`, which `maj-tarifs.mjs` rewrites. A price that is not on Google's page gets `suppose: true`.
- Antigravity tables: a missing counter or an unknown cost is `null`, never 0; test it before adding (`null + 5` is 5).
- Page: **shared blocks, separate data** (#152). Both sources use the same blocks and drawings (`DESSINS_VUE`), fed by
  tables of the same shape (`vueClaude`, `vueAntigravity`), and `etat.tables` holds one source at a time: the two are
  never added up. A change to a shared block must be checked in both views. An element for one source only takes
  `data-pour="claude"` or `data-pour="antigravity"` in `page/index.html`, and its drawing goes in `DESSINS_CLAUDE`
  (`page/app.js`) if only Claude Code has the data.
- Unknown is `null` on the page too, never 0: a model without a price has an unknown cost, not a free one.
- New or renamed table: update `lib/tables.mjs`, the page, `lib/controles.mjs` if it is checked, and the table
  count/list in **both** `README.md` and `../../docs/dashboard/README.fr.md`. The two READMEs are kept in sync.
- New weekly state or field: `lib/hebdo.mjs`, `ETATS_HEBDO` in `lib/controles.mjs`, `ETATS` and its sentence in each
  language in `page/libelles.js`, and a case in `libelles.test.mjs`.
- New `config.local.json` key: add the validator in `lib/reglages.mjs`, read it in `lib/config.mjs`, add an example to
  `config.exemple.json` and a row to both READMEs.
- New module in `lib/`: add it to `files` in `package.json`.

## Releasing

Full procedure: `../../docs/dashboard/RELEASING.md`. In short: a PR bumps `version` and moves the `[Unreleased]` CHANGELOG entries
(merged on "ok merge"); pushing the tag `conso-tokens-v<version>` runs `.github/workflows/publish-dashboard.yml`
(npm trusted publishing).
Never publish from a PC, never move a published tag (any fix to a tracked file means a new version), and verify with
`npm view conso-tokens dist-tags.latest`.
