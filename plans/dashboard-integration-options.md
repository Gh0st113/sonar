# Dashboard integration options for Sonar

Goal: open the usage dashboard directly from Sonar (`/sonar dashboard` or a **Dashboard** button in the panel/pane) with **no `npm` command** and **no background HTTP server** (`conso-tokens serve`).

Two approaches are realistic. They differ mainly on **Anthropic's official Claude Directory review** (see `plans/restructure.md`), whether **Claude-only users need Node.js**, and how much of `conso-tokens` you want to keep.

---

## Side-by-side comparison

| Criterion | Approach 1: Sonar-native Board | Approach 2: Bundled `conso-tokens` → single HTML |
|---|---|---|
| **User entry point** | `/sonar dashboard` or **Dashboard** button in Claude & Antigravity | `/sonar dashboard` or **Dashboard** button in Claude & Antigravity |
| **Needs `npm` install / `npx`?** | No | No |
| **Needs background HTTP server?** | No (opens a single `file://` HTML file, or Antigravity sidebar) | No (bundles `page/` + JSON into one `file://` HTML file) |
| **Needs Node.js 22+?** | **No** for Claude-only users; Antigravity already requires Node for Sonar | **Yes** for both Claude and Antigravity users |
| **Charts & UI** | Hand-drawn inline SVG (no D3, lightweight) | Full existing `conso-tokens` UI (D3 v7, 27 tables, bilingual FR/EN) |
| **Historical logs before install** | Live-recorded going forward (optional separate import script if wanted) | Full historical scan of `~/.claude/projects/**/*.jsonl` + Antigravity SQLite DB |
| **Anthropic official Claude Directory** | **Compatible** (no transcript scanner, no minified D3, no external price fetch) | **Blocked** (full transcript scanning, ~280 KB minified `d3.v7.min.js`, external fetch in `maj-tarifs.mjs`) |
| **Self-hosted GitHub marketplace & `agy`** | Works | Works |
| **Standalone users (without Sonar)** | No | No (unless npm publish is kept separately) |

---

## Approach 1 — Sonar-native Board inside `plugin/`

Sonar records compact session summaries as you work and generates a single self-contained HTML page on disk.

### How it works

1. **Live local ledger (no full transcript scanning):**
   - Both plugins already observe every turn, session cost, model, workspace folder, and quota reading.
   - Alongside `quota-log.jsonl` (`~/.claude/sonar/` and `~/.gemini/sonar/`), Sonar appends one small JSONL/CSV summary line per session (updated as the session progresses): timestamps, folder, model, token counters, cost, cache hit rate. Never conversation content.
2. **Single-file HTML builder in `plugin/core/`:**
   - One pure module (shared by both Claude and Antigravity, no I/O) takes the ledger + quota log and outputs one complete `dashboard.html` string:
     - Inline CSS (dark/light theme, reusing `PALETTE` from `plugin/core/gauge.mjs`).
     - Inline SVG charts (no D3 or third-party minified bundle).
     - Embedded `<script type="application/json">` data block + small inline JS for filters, tooltips, language toggle, and CSV export.
   - Because there is no `fetch()` and no external ES module file, `file://` works directly in every browser without CORS errors or a local server.
3. **Opening the dashboard:**
   - **Claude Desktop / Claude Code (`plugin/claude/`):** `/sonar dashboard` or a **Dashboard** button in the `/sonar` pane writes `dashboard.html` via `$.fs.write` and opens it with `open` (macOS), `xdg-open` (Linux), or `cmd /c start "" <file>` (Windows). Rewriting `dashboard.html` at the end of a turn (or on click) means a normal browser `F5` refreshes the data.
   - **Antigravity (`plugin/antigravity/`):** Either renders the same view as a tab directly inside Sonar's existing full-page **Global Sidebar MCP App** (`ui://sonar/app.html`, zero browser window required), or writes and opens the same `dashboard.html` via `mcp-server.mjs`.

### Pros

- Truly **one plugin, zero `npm`, zero server**, and **zero Node.js requirement** for Claude Desktop/Code users.
- Avoids Claude Code's `$.fs.read` 4 MiB file limit because Sonar only reads its own small ledger files instead of raw multi-megabyte session transcripts.
- Stays eligible for **Anthropic's official Claude Directory**: no bulk transcript scanning, no minified third-party library over the size limit, and no external web fetch (`maj-tarifs.mjs`).
- Shared rendering logic lives in `plugin/core/`, matching Sonar's architecture.

### Cons

- Does not reuse `conso-tokens`'s 27-table D3 dashboard — requires building a new, leaner board (weekly quota history & pace, daily/weekly cost, model breakdown, folder breakdown, session list, cache stats).
- Only shows sessions recorded after Sonar is installed, unless you also offer an optional one-time import script for past logs.
- No live "Refresh" button inside a `file://` browser page (refresh happens from Sonar or when a turn finishes).
- If you drop `dashboard/` completely, standalone users without Sonar lose `conso-tokens`.

### Impact on current `chore/import-dashboard` branch

- You would not need to import `conso-tokens` into `sonar` (or you keep `conso-tokens` archived/separate as a standalone tool) and instead implement the board directly in `plugin/core/` + `plugin/claude/` + `plugin/antigravity/`.

---

## Approach 2 — Full `conso-tokens` engine bundled with Sonar (single HTML, no npm, no server)

Keep the full `conso-tokens` aggregation and D3 dashboard, move it inside `plugin/`, and eliminate both `npm` and the background `conso-tokens serve` HTTP server by emitting one self-contained HTML file.

### How it works

1. **Bundle inside `plugin/` (respecting host layout rules):**
   - Place the dashboard code under `plugin/dashboard/` (never `plugin/bin/`, which `claude.ai` rejects).
   - Remove npm publishing (`publish-dashboard.yml`, `bin`, `files` packaging concerns) and `servir.mjs` / `lib/serveur.mjs` (or keep `serve` optional for self-hosting only).
2. **Emit one self-contained `dashboard.html` from `exporter.mjs`:**
   - Instead of requiring `http://127.0.0.1:8421` to `fetch('./export/*.json')` and load ES modules from `page/*.js`, add a small bundle step at the end of `exporter.mjs`:
     - Inline `page/theme.css`, `page/vendor/d3.v7.min.js`, the `page/*.js` scripts (concatenated in dependency order or wrapped cleanly without `import`/`export`), and all exported JSON tables as an embedded `<script type="application/json">` payload.
     - Write `<data>/dashboard.html` atomically.
   - Opening `<data>/dashboard.html` over `file://` works in any browser with no local server and no Windows `conhost.exe --headless` startup shortcut.
3. **Launch directly from Sonar:**
   - **Claude Desktop / Claude Code (`plugin/claude/`):** `/sonar dashboard` (or a **Dashboard** button in `/sonar`) spawns `node <pluginDir>/dashboard/cli.mjs update` (using `$.process.run`) and opens the resulting `dashboard.html` in the browser.
   - **Antigravity (`plugin/antigravity/`):** `/sonar dashboard` or a button in the MCP App panel runs the same Node pipeline from `mcp-server.mjs` and opens `dashboard.html` in the browser.

### Pros

- Keeps **100% of `conso-tokens`**: all 27 tables, D3 charts, weekly dollar caps, 5-hour & Fable caps, off-PC usage detection, promotions, resets, cache rebuilds, Antigravity SQLite folder attribution, bilingual FR/EN UI, anonymous mode, and CSV export.
- **No `npm install -g conso-tokens`**, **no `npx`**, and **no background HTTP server** to start/stop across updates.
- Far less new code to write than rebuilding a board from scratch.

### Cons

- **Still requires Node.js 22+** on every user's machine (including Claude-only users):
  - Claude Code's mod sandbox caps `$.fs.read` at 4 MiB (real transcripts exceed this) and does not expose `node:sqlite` (needed for Antigravity's `conversation_summaries.db`), so the mod must shell out to `node`.
- **Blocks Anthropic's official Claude Directory submission** (as documented in `plans/restructure.md`):
  - Everything under `plugin/` is scanned during directory review: full-history transcript reading, minified `d3.v7.min.js` (~280 KB), and external HTTP fetching in `maj-tarifs.mjs` (even if `maj-tarifs.mjs` is removed, the first two remain).
  - Still works without issue via your own GitHub marketplace (`claude plugin marketplace add Gh0st113/sonar`) and `agy plugin install`.
- Bigger plugin install size (~200+ KB of vendored D3 + 27-table pipeline inside every Sonar install).
- In-page **Refresh** button goes away on `file://` (user clicks **Dashboard** / runs `/sonar dashboard` in Sonar to rebuild & reopen).

### Impact on current `chore/import-dashboard` branch

- The `git subtree` import stays useful as the starting point (preserving `conso-tokens` history), then a follow-up step moves it into `plugin/dashboard/`, adds the single-HTML bundler to `exporter.mjs`, drops npm publishing / `serve`, and wires `/sonar dashboard` into both `plugin/claude/` and `plugin/antigravity/`.

---

## Decision guide

- Pick **Approach 1 (Sonar-native Board)** if:
  - You want to submit Sonar to **Anthropic's official Claude Directory**.
  - You want Claude Desktop/Code users to need **zero Node.js**.
  - You prefer a lean, fast, tightly integrated board (quota history, costs, models, folders, sessions) over maintaining two large codebases.
- Pick **Approach 2 (Bundled `conso-tokens` → single HTML)** if:
  - Distributing via `Gh0st113/sonar` (GitHub marketplace + `agy plugin install`) is enough and official Claude Directory submission is not a goal.
  - Requiring Node 22+ is acceptable.
  - You want every existing `conso-tokens` chart and historical analysis feature right away with minimal rewrite.
