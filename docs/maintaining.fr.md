# Guide de maintenance

*[English version](maintaining.md)*

Organisation du dépôt, exécution des tests, règles techniques et procédure de publication. Pour le comportement
utilisateur et les sources de données, voir [docs/details.fr.md](details.fr.md) ; pour l'architecture interne et la
publication npm de `conso-tokens`, voir [docs/dashboard/ARCHITECTURE.md](dashboard/ARCHITECTURE.md) et
[docs/dashboard/RELEASING.md](dashboard/RELEASING.md).

## Organisation du dépôt

```text
plugin/                       # Tout ce qu'installent Claude Desktop / Code et Antigravity
  .claude-plugin/plugin.json  # Manifeste Claude (version identique à Antigravity)
  .antigravity-plugin/        # Manifeste Antigravity
  hooks.json, mcp_config.json # Configuration racine Antigravity
  core/                       # Logique pure partagée, sans I/O (couleurs, config, textes, chemins dashboard)
  claude/                     # Mod Claude Desktop (.ts / .tsx)
  antigravity/                # MCP App Antigravity, hooks, statusLine CLI, skill /sonar
  dashboard/                  # Pipeline conso-tokens embarqué (aussi publié seul sur npm)
test/                         # Tous les tests sont hors de plugin/ pour alléger l'installation
  sonar/                      # Tests Node pour plugin/core/ et plugin/antigravity/
  claude/                     # Tests du mod Claude (sonar.test.tsx)
  run-claude.mjs              # Monte test/claude/sonar.test.tsx dans une copie temporaire de plugin/
  dashboard/                  # Suite conso-tokens (unitaire, DOM, serveur, cliquet style, paquet npm)
  browser/                    # Tableau de bord dans un vrai navigateur (package.json à part : playwright-core, version exacte)
docs/                         # Documentation bilingue et captures (hors de plugin/)
  dashboard/                  # Architecture, guide de release et captures PNG de conso-tokens
.claude-plugin/               # Entrée du marketplace Claude pointant vers ./plugin
```

### Limites strictes dans `plugin/`

- **Ne jamais ajouter** `skills/`, `hooks/hooks.json` ou `bin/` directement à la racine de `plugin/` : Claude charge les
  deux premiers tout seul (ce qui ferait payer le skill Antigravity en jetons à chaque session Claude), et `claude.ai`
  refuse tout plugin contenant un dossier `bin/` à la racine.
- **Garder les tests, plans et captures hors de `plugin/`** : les marketplaces installent l'intégralité du dossier
  `plugin/`.
- **Dépôt public** : ne jamais commiter de données personnelles, chemins locaux, jetons, `config.local.json` ou
  journaux.

## Lancer les tests et validateurs

```sh
# 1. Tests du cœur partagé et du plugin Antigravity (test/sonar/)
npm test

# 2. Tests du mod Claude (test/claude/sonar.test.tsx monté dans une copie temporaire de plugin/)
npm run test:claude

# 3. Validateurs des manifestes (visent plugin/ directement)
claude plugin validate ./plugin
agy plugin validate plugin --strict

# 4. Suite du tableau de bord conso-tokens embarqué (test/dashboard/)
npm --prefix plugin/dashboard test

# 5. Tableau de bord dans un vrai navigateur (test/browser/), avec le Chrome de cet ordinateur
npm --prefix test/browser ci --ignore-scripts   # une fois
npm --prefix test/browser test
```

### Le tableau de bord dans un vrai navigateur (`test/browser/`)

Les tests de page de `test/dashboard/` utilisent un DOM minimal : ni feuille de style, ni clic sur ce qui est vraiment
au-dessus, ni `file://`. `test/browser/` ouvre la vraie page des deux façons : en fichier local (ce que fait sonar) et par
`serve`.

- **Les chiffres sont calculés à la main** à partir de `small-data.mjs`, en commentaire à côté de chacun. Si la page affiche
  autre chose, chercher lequel des deux est faux ; ne jamais recopier ce que la page affiche.
- **Ouvrir la page avec `visit()`** : le test échoue alors aussi sur une erreur ou un avertissement de console, un
  `console.assert` en échec, une erreur de script, un WebSocket, ou une requête qui sort du dossier ou du serveur de la
  page (bloquée : rien n'atteint Internet).
- Un test qui ajoute des réponses ou change un réglage enregistré prépare son propre dossier de données : celui des
  autres tests ne change jamais.
- Les fichiers de test tournent en même temps, chacun avec son navigateur et son dossier de données (`shared.mjs`).
- La CI utilise le Chromium qui va avec le `playwright-core` verrouillé (`SONAR_TEST_BROWSER=bundled`), et c'est elle qui
  décide. Pour le mettre à jour, changer la version exacte dans `package.json` et le fichier de verrouillage, dans une PR
  à part.
- `publish-dashboard.yml` ne l'installe jamais, et rien n'en est livré.

### Contrepartie : `npm run test:claude` vs `claude plugin test`

`claude plugin test <dossier>` ne découvre que les fichiers `*.test.tsx` situés à l'intérieur de `<dossier>`. Comme
`test/claude/sonar.test.tsx` est gardé hors de `plugin/` pour ne pas livrer de tests aux utilisateurs, lancer
`claude plugin test ./plugin` directement ne trouve aucun test. Utilisez `npm run test:claude` :
[test/run-claude.mjs](../test/run-claude.mjs) copie `plugin/` (en excluant `node_modules`, `.DS_Store`, les
types générés et les données personnelles du tableau de bord) avec `sonar.test.tsx` dans un dossier temporaire, lance `claude plugin test`, transmet les
options supplémentaires et le code de retour, puis supprime le dossier temporaire dans `finally`.
`claude plugin validate ./plugin` continue à viser `./plugin` directement.

### Lancer les contrôles de cohérence du tableau de bord (`checks.test.mjs`)

`test/dashboard/lib/checks.test.mjs` saute les contrôles sur données réelles s'il n'y a pas d'export. Pour lancer
toute la suite comme en CI, sur les mêmes données, sans rien écrire dans le dépôt :

```sh
(
  set -e
  # Ces variables mènent aux vrais journaux ou changent ce qui est lu, quel que soit le dossier personnel
  unset CLAUDE_CONFIG_DIR SONAR_DATA_DIR SONAR_AGY_QUOTA_LOG CONSO_TOKENS_ANTIGRAVITY CONSO_TOKENS_SONAR
  SIMULATED_HOME="$(mktemp -d)"
  trap 'rm -rf "$SIMULATED_HOME"' EXIT
  node test/dashboard/simulated-data/prepare.mjs "$SIMULATED_HOME"
  export HOME="$SIMULATED_HOME" USERPROFILE="$SIMULATED_HOME" CONSO_TOKENS_DIR="$SIMULATED_HOME/.conso-tokens"
  npm --prefix plugin/dashboard test
  # Pour les captures, ajouter ici : node plugin/dashboard/cli.mjs serve --no-open
)
```

`prepare.mjs` fige l'horloge : les données et les résultats sont les mêmes tous les jours. Pour les captures, ajouter
`--now today` après le dossier : les données s'arrêtent alors à aujourd'hui.

## Règles techniques et invariants

- **Logique pure partagée** : toute logique sans I/O va dans `plugin/core/`, un fichier par sujet. Les couleurs des
  jauges vivent uniquement dans `plugin/core/gauge.mjs` ; les chemins et commandes d'ouverture du tableau de bord dans
  `plugin/core/dashboard.mjs`.
- **Confidentialité et budget de jetons** : ne jamais enregistrer, journaliser ou renvoyer le contenu des conversations.
  Côté Antigravity, la fiche visible du modèle (`sonar_open`) et l'en-tête du skill `/sonar` doivent rester sous le
  plafond vérifié par `test/sonar/mcp-server.test.mjs`.
- **Commentaires de documentation** : JSDoc avec types entre accolades (`@param {number} x`) dans les `.mjs`, TSDoc
  sans accolades dans les `.ts`/`.tsx`. Ne jamais écrire la séquence `*/` dans un bloc `/** */` (elle casse le chargeur).
- **Conventions du tableau de bord (`plugin/dashboard/` et `test/dashboard/`)** :
  - Le code, les commentaires et la sortie CLI sont en **anglais** (les anciens alias français CLI/config restent
    acceptés, l'interface de la page reste bilingue FR/EN, et les noms de fichiers/schémas JSON sur disque restent
    inchangés).
  - La limite des 120 caractères est vérifiée en cliquet par `test/dashboard/style.test.mjs` (abaisser le plafond dans
    `CEILINGS` dès que vous raccourcissez des lignes).
  - Tout nouveau module runtime dans `plugin/dashboard/lib/` ou `page/` doit être ajouté à `files` dans
    `plugin/dashboard/package.json` (et à `STATIC_ASSETS` dans `lib/server.mjs` pour `page/`).
    `test/dashboard/package.test.mjs` bloque tout oubli.
  - Comme `plugin/dashboard/README.md` est publié sur npmjs.com, les captures dans `plugin/dashboard/README.md` et
    `docs/dashboard/README.fr.md` doivent utiliser des URL GitHub brutes absolues pointant vers `docs/dashboard/`, et
    non des chemins relatifs `../../` (`README.fr.md` vit dans `docs/dashboard/` hors de `plugin/` car npmjs.com ne lit
    que `README.md`).
- **Documentation bilingue** : `README`, `plugin/README`, `docs/details` et `docs/maintaining` existent en anglais et en
  français — toujours modifier les deux ensemble.

## Workflows CI

| Workflow | Déclencheur | Vérifications |
|---|---|---|
| [.github/workflows/tests.yml](../.github/workflows/tests.yml) | Chaque PR et push sur `main` | `npm test` sous Ubuntu + Windows (Node 22) et `npm run test:claude` sous Ubuntu + Windows avec `@anthropic-ai/claude-code` épinglé |
| [.github/workflows/dashboard.yml](../.github/workflows/dashboard.yml) | PR / push sur `main` touchant le tableau de bord, ses tests, les fichiers de sonar dont ils dépendent, `.gitattributes`, `.gitignore` ou ses workflows | Génère les données simulées dans un dossier temporaire (horloge figée), lance `npm --prefix plugin/dashboard test` avec les variables menant aux vrais journaux réglées exprès sur un profil cassé sous Ubuntu + Windows (Node 22 / 24 / 26), vérifie que le dépôt git reste propre |
| [.github/workflows/browser.yml](../.github/workflows/browser.yml) | PR / push sur `main` touchant le tableau de bord ou `test/browser/` | Tableau de bord dans le Chromium verrouillé, sur Ubuntu |
| [.github/workflows/publish-dashboard.yml](../.github/workflows/publish-dashboard.yml) | Push d'un tag `conso-tokens-v*` | Vérifie que le tag correspond à `plugin/dashboard/package.json`, lance les tests sur données simulées, publie `conso-tokens` sur npm en publication de confiance (provenance) |

Le ruleset GitHub `protect-main` exige les quatre vérifications de `tests.yml` avant toute fusion ; filtrés par chemins, `dashboard.yml` et `browser.yml` ne sont pas inscrits dans le ruleset afin de ne pas bloquer les autres PR, mais doivent aussi être au vert dès qu'une PR les déclenche.

Chaque `uses:` doit être épinglé par l'empreinte complète du commit (40 caractères), avec la version en commentaire
(`uses: actions/checkout@<sha> # vX.Y.Z`) : un réglage du dépôt fait échouer tout workflow qui utilise un simple tag ou
une branche. Dependabot met à jour l'empreinte et le commentaire ensemble.

## Branches et releases

Une branche et une pull request par changement ; ne jamais réécrire `main` ni déplacer un tag déjà publié.

Les releases GitHub sont **immuables** : une fois publiées, leur tag et leurs fichiers joints sont verrouillés, et le nom
du tag ne peut plus être réutilisé, même si la release est supprimée. Seuls le titre et les notes restent modifiables.
Pour joindre des fichiers, créer la release en brouillon, les ajouter, puis publier. Une release ratée se corrige par une
nouvelle version, jamais en refaisant la même. Les releases publiées avant le 2027-01-02 ne sont pas verrouillées.

### Publier Sonar (`vX.Y.Z`)

1. Incrémenter `"version"` à `X.Y.Z` dans **les deux** manifestes `plugin/.claude-plugin/plugin.json` et
   `plugin/.antigravity-plugin/plugin.json` (`test/sonar/mcp-server.test.mjs` vérifie qu'ils correspondent).
2. Mettre à jour la documentation bilingue (`README*.md`, `plugin/README*.md`, `docs/details*.md`) si le comportement
   change.
3. Fusionner la PR une fois la CI au vert (`tests.yml` et, si concernés, `dashboard.yml` et `browser.yml`).
4. Créer une release GitHub taguée `vX.Y.Z` sur le commit de fusion.

### Publier le paquet autonome `conso-tokens` (`conso-tokens-vX.Y.Z`)

`plugin/dashboard/` garde sa propre version semver dans `plugin/dashboard/package.json` et son journal dans
`plugin/dashboard/CHANGELOG.md`. Suivre la procédure complète dans
[docs/dashboard/RELEASING.md](dashboard/RELEASING.md) : PR qui incrémente la version et le changelog, fusion, puis push
du tag `conso-tokens-vX.Y.Z` pour laisser `publish-dashboard.yml` publier sur npm avec provenance (ne jamais lancer
`npm publish` depuis un poste local).
