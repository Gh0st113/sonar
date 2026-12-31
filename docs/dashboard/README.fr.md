# conso-tokens

[English](../../plugin/dashboard/README.md) · **Français**

Tableau de bord **100 % local** de votre usage de **Claude Code** et de **Google Antigravity** : où en est votre
semaine, ce que cet usage coûterait au prix de l'API, et ce qui le consomme.

Il lit les compteurs de jetons, l'heure, le modèle et le dossier, **jamais le contenu de vos conversations** (seule
exception : le message de limite atteinte de Claude Code, pour sa date). Aucune dépendance npm, aucun compte.

| Claude Code | Google Antigravity |
|---|---|
| <img src="https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-cockpit-fr.png" alt="Synthèse de la vue Claude Code : jauge de la semaine de forfait et chiffres clés" width="400"> | <img src="https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-antigravity-fr.png" alt="Synthèse de la vue Antigravity : jauge de la semaine Gemini et chiffres clés" width="400"> |

Un sélecteur passe d'un outil à l'autre : même page, chiffres jamais additionnés. Le menu Réglages dit quels outils
afficher, dans quel ordre, et lequel ouvrir en premier. En français ou en anglais, en sombre ou en clair.

<sub>Toutes les captures montrent des **données simulées** (`demo/generate-demo.mjs`), pas un usage réel.</sub>

## Démarrage rapide

Il faut [Node.js](https://nodejs.org) 22 ou plus récent.

- **Depuis Sonar** (Claude ou Antigravity) : tapez `/sonar tableau` (ou cliquez sur **Tableau de bord** dans le panneau
  Sonar) — Sonar met à jour l'archive, génère `~/.conso-tokens/data/dashboard.html` autonome et l'ouvre dans votre
  navigateur, sans `npm` ni serveur en arrière-plan. Pendant les 7 jours qui suivent, Sonar refait le fichier après vos
  réponses (au plus toutes les 3 minutes) et la page ouverte se recharge quand vous y revenez, ou dans la minute ou les
  deux si elle reste visible.
- **En autonome / avec des données simulées** :

```bash
npx conso-tokens serve --demo
```

Pour suivre votre propre usage :

```bash
npm install -g conso-tokens
conso-tokens update     # lit vos journaux
conso-tokens serve      # ouvre le tableau de bord dans le navigateur
```

Ensuite, `conso-tokens serve` suffit : le bouton **Actualiser** relit les journaux. Sous Windows, si PowerShell bloque
la commande, remplacez `conso-tokens` par `conso-tokens.cmd`.

### Claude Code : gardez vos journaux plus longtemps

Claude Code est lu sans rien régler, mais il **efface ses journaux après 30 jours**. Ce qui est effacé avant d'avoir été
lu est perdu pour le tableau de bord. Mieux vaut allonger ce délai tout de suite, dans `~/.claude/settings.json`
(fichier à créer s'il n'existe pas ; sinon, ajoutez la clé aux autres) :

```json
{ "cleanupPeriodDays": 365 }
```

Ce que conso-tokens a déjà lu reste dans sa propre archive, même une fois les journaux effacés.

### Antigravity : un interrupteur à allumer

Ouvrez **Réglages** en bas à gauche et mettez **Lire Antigravity** sur **Oui**, puis choisissez **Antigravity** en haut
à gauche. Cela marche aussi sans Claude Code : la vue Claude Code reste alors vide.

Vous pouvez aussi le décider dans un fichier : la clé `antigravity` de `config.local.json` (voir « Configuration »)
l'emporte sur l'interrupteur et le verrouille. `/sonar tableau` allume la lecture de lui-même quand Antigravity est
présent sur ce PC, sauf si vous avez déjà choisi : un choix enregistré n'est jamais changé. Si vous utilisez déjà cette clé et préférez l'interrupteur, retirez-la,
rechargez la page, puis allumez l'interrupteur.

### Conseillé : sonar

[sonar](https://github.com/Gh0st113/sonar) relève le pourcentage officiel de vos quotas dans les deux outils. Son
journal de quota est **coupé par défaut** et doit être allumé (`quotaLog: true` — option *Usage limit log* — dans
Claude, `/sonar log on` dans Antigravity), sinon le tableau de bord n'a aucun relevé de sonar : pas de jauge de la
semaine pour Antigravity, et des plafonds moins précis pour Claude Code.

## Ce que vous voyez

### Votre semaine tiendra-t-elle ?

La barre montre ce qui est consommé, le trait vertical la part de la semaine déjà écoulée. Après 24 heures, une
étiquette dit où vous arriverez à ce rythme.

![Claude Code : jauge de la semaine de forfait, avec son rythme et la date de remise à zéro][semaine-claude]

![Antigravity : jauge de la semaine Gemini, avec son rythme ; Claude et GPT repliés dessous][semaine-antigravity]

### Combien vaut votre forfait ?

**Claude Code seulement.** Le plafond estimé de chaque semaine, au prix de l'API, face à ce que vous avez consommé.

![Claude Code : plafond hebdo estimé de huit semaines ; celle coupée par un reset a deux barres et un repère ↺][plafond]

### Quels modèles coûtent le plus ?

**Vue Antigravity.** Une carte par modèle. Un clic filtre les chiffres clés, les jours, les heures, les jetons et les
sessions.

![Antigravity : une carte par modèle, avec son symbole, son coût, ses réponses et ses jetons][modeles]

### Comment votre usage évolue-t-il ?

**Vue Claude Code.** Par jour, par semaine ou par mois, en dollars ou en jetons.

![Claude Code : coût par semaine de forfait, empilé par modèle, avec ↺ sous la semaine du reset][tendances]

### À quelles heures ?

**Vue Antigravity.** Plus la case est vive, plus la tranche de deux heures a coûté.

![Antigravity : coût par tranche de deux heures, jour par jour et sur une semaine type][heures]

### Quels dossiers et quelles sessions ?

**Vue Claude Code**, puis **vue Antigravity.** Un clic sur un dossier filtre les sessions.

![Claude Code : coût par dossier de travail][dossiers]

![Antigravity : les sessions les plus coûteuses, avec leur modèle, leurs réponses et leurs jetons][sessions]

**Et aussi** : la taille du contexte, l'export CSV, les noms de dossiers masqués pour partager une capture, et des
contrôles automatiques après chaque mise à jour (`CHECKS: OK`). Pour Claude Code, le plafond Fable, celui des
fenêtres de 5 h, l'usage repéré hors de ce PC et les reconstructions du cache.

---

## Documentation détaillée

<details>
<summary><strong>Commandes</strong></summary>

| Commande | Rôle |
|---|---|
| `conso-tokens update` | Agrège les journaux puis exporte les 19 tables (27 avec `antigravity` allumée), `_tables.json`, `dashboard.html` autonome et `CHECKS` (`--full` pour tout relire, `--antigravity` pour allumer cette source si aucun choix n'est enregistré) |
| `conso-tokens serve` | Lance le serveur local sur `127.0.0.1:8421` (`--port <n>`, `--no-open`, `--update-timeout <secondes>`, `--demo`) |
| `conso-tokens aggregate` | Lit les journaux → `donnees.json` (`--logs <dir>`, `--output <file>` — un autre chemin que `donnees.json` travaille en mémoire sans modifier les archives ni `donnees-antigravity.json`, `--quota-log <file>`, `--antigravity`, `--full`) |
| `conso-tokens export` | Génère `export/*.json` et `dashboard.html` autonome depuis `donnees.json` + contrôles |
| `conso-tokens prices` | Met à jour `tarifs.json` depuis la page Pricing officielle (`--page <fichier>`) |
| `conso-tokens page` | Affiche les chemins de `page/` et `export/`, pour héberger la page ailleurs |
| `conso-tokens --version` | Affiche la version installée (`conso-tokens help` pour l'aide complète) |

<sub>Les anciens noms français (`maj`, `servir`, `agreger`, `exporter`, `tarifs`, `aide`, `--journaux`, `--sortie`, `--journal-quota`, `--sans-ouvrir`) restent tous acceptés.</sub>

</details>

<details>
<summary><strong>Mettre à jour, installer depuis un clone GitHub</strong></summary>

**Mettre à jour**

- **Via npm** : arrêtez `conso-tokens serve` s'il tourne, lancez `npm install -g conso-tokens@latest`, puis relancez
  `conso-tokens serve` et cliquez sur **Actualiser** (ou lancez `conso-tokens update`).
- **Depuis un clone GitHub** : dans `plugin/dashboard/`, arrêtez `node cli.mjs serve` s'il tourne, lancez `git pull`
  puis `node cli.mjs update`, et relancez `node cli.mjs serve`.

**Installer depuis un clone GitHub**

```bash
git clone https://github.com/Gh0st113/sonar
cd sonar/plugin/dashboard
node cli.mjs update
node cli.mjs serve
```

Lancez toutes les commandes `node cli.mjs …` depuis `plugin/dashboard/`. *(Optionnel : `npm link`, lancé dans ce même
dossier, met la commande `conso-tokens` dans le PATH tout en gardant les données dans le clone.)*

Dans un clone, `config.local.json` et `data/` sont dans `plugin/dashboard/`, pas à la racine du dépôt. Tout autre
dossier de données dans le dépôt est refusé : git pourrait le publier.

`/sonar tableau` utilise `~/.conso-tokens/` (ou `CONSO_TOKENS_DIR`, si elle est définie), même si Sonar tourne lui-même
depuis un clone : son archive et celle du clone restent séparées. Pour n'en garder qu'une, donnez `~/.conso-tokens` à `CONSO_TOKENS_DIR` avant les
commandes du clone.

</details>

<details>
<summary><strong>Lancer en arrière-plan sous Windows</strong> (sans fenêtre ouverte)</summary>

Lancer `conso-tokens serve` dans un terminal classique garde la fenêtre ouverte (la fermer coupe
`http://127.0.0.1:8421/`). Sous Windows 10/11, `conhost.exe --headless` fait tourner le serveur local en silence, sans
fenêtre ni icône dans la barre des tâches :

1. Appuyez sur `Win + R`, tapez `shell:startup` puis **Entrée** (ouvre votre dossier *Démarrage* Windows).
2. Clic droit dans le dossier → **Nouveau** → **Raccourci**.
3. Collez cette commande comme emplacement (pour l'installation globale via npm) :
   ```text
   C:\Windows\System32\conhost.exe --headless cmd.exe /c conso-tokens.cmd serve --no-open
   ```
   *(Pour un clone GitHub, remplacez `conso-tokens.cmd serve --no-open` par
   `node "C:\chemin\vers\sonar\plugin\dashboard\cli.mjs" serve --no-open`.)*
4. Nommez-le `conso-tokens serve`, cliquez sur **Terminer**, puis double-cliquez dessus une première fois pour le
   démarrer tout de suite — ouvrez ensuite `http://127.0.0.1:8421/`.

Pour arrêter ce serveur d'arrière-plan avant une mise à jour (ne coupe que le processus `node` à l'écoute sur le port
`8421`), lancez dans PowerShell :

```powershell
Get-NetTCPConnection -LocalPort 8421 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } |
  Where-Object ProcessName -eq 'node' | Stop-Process
```

Une fois la mise à jour faite, double-cliquez à nouveau sur le raccourci dans `shell:startup`.

</details>

<details>
<summary><strong>Configuration</strong> — <code>config.local.json</code></summary>

Tout est facultatif. Créez `config.local.json` dans `~/.conso-tokens/` (paquet npm et `/sonar tableau`) ou dans
`plugin/dashboard/` (clone), avec seulement les clés utiles : [`config.example.json`](../../plugin/dashboard/config.example.json) en montre un exemple pour presque chacune.

| Clé *(ancien nom accepté)* | Rôle |
|---|---|
| `dataDir` *(dossierDonnees)* | Dossier des données (défaut `data/`, ou `donnees/` s'il est seul ; `~/…` accepté ; un chemin relatif part du dossier de `config.local.json`) |
| `projectPattern` *(motifProjet)* | Regex dont le groupe 1 extrait le nom court du dossier depuis les journaux |
| `renameProjects` *(renommerProjets)* | `[[regex, nom], …]` appliqués en priorité (ex. masquer un nom sensible) |
| `weeklyReset` *(remiseAZero)* | Jour et heure UTC du reset hebdo : `{ "day": "monday", "hourUTC": "08:00" }` (défaut : dimanche 10:00 UTC) |
| `timeZone` | Fuseau horaire des jours calendaires (nom IANA, ex. `"America/New_York"`, `"Asia/Tokyo"` ; défaut `"Europe/Paris"`) |
| `resets` | Resets utilisés : `{ "AAAA-MM-JJ": "note" }` ou `[{ "when": "…Z", "type": "weekly" \| "fable" \| "all" }]` |
| `promotions` | Promotions d'usage temporaires : `[{ "start": "…Z", "end": "…Z", "multiplier": 2, "fable": false, "note": "…" }]` (voir le bloc « Resets, promotions… ») |
| `fableCredits` | Périodes où Fable passe par des crédits d'usage : `[{ "start": "…Z", "end": "…Z" }]` (`end` facultatif, voir le bloc « Resets, promotions… ») |
| `gaps` *(trous)* | Périodes connues sans journaux de Claude Code : `[["AAAA-MM-JJ", "AAAA-MM-JJ", "raison"]]` |
| `plans` *(forfaits)* | Changements de forfait déclarés à la main : `{ "2026-01-04": "Pro", "2026-01-13": "Max 5x" }` (libellé affiché sur la page, semaine de changement marquée indicative) |
| `cache` | Reconstructions du cache pour `main` et `subagents` : `{ "main": { "ttl": "auto", "minWrite": 20000 }, "subagents": { "ttl": "auto", "minWrite": 10000 } }` (`ttl` : `auto`, `5m` ou `1h`) |
| `contextGoal` | Objectif max d'appels > 150k : `{ "maxShare": 0.4 }` (défaut `0.5`, entre `0.01` et `1`) |
| `updateTimeoutSeconds` | Délai maximal par étape (`aggregate`, puis `export`) du bouton Actualiser (`POST /api/update`) : entier `5`–`3600` s (défaut `120` ; surchargé par `--update-timeout`) |
| `antigravity` | Google Antigravity comme seconde source : `{ "enabled": true }` (défaut : l'interrupteur **Lire Antigravity** de la page, éteint au départ : `~/.gemini` n'est pas ouvert). L'emporte sur l'interrupteur et le verrouille, voir le bloc « Antigravity » |

Chaque clé s'écrit en anglais **ou** sous son ancien nom français, pas les deux.

**Noms de dossiers** : les dossiers temporaires de Claude Desktop (`…-Claude-…-scratch-workspaces-…` sous `AppData`,
`Application Support` ou `.config` / `.local/share`, et `…-Temp-claude-…-scratchpad`) sont regroupés par défaut sous
`Claude Desktop (scratch)`. `renameProjects` puis `projectPattern` passent avant : une règle à vous peut donc les
renommer ou les garder séparés. Ces règles sont réappliquées à chaque mise à jour sur tout l'historique, réponses
archivées comprises, sans réécrire l'archive. Pour partager des captures d'écran, **Noms des dossiers : Masqués** dans
le menu Réglages remplace chaque nom de dossier par un libellé déterministe (`Dossier 1`, `Dossier 2`…) dans les
graphiques, le tableau des sessions, les filtres et les exports CSV.

**Les choix faits sur la page** (période, langue, unité, thème, outils affichés…) sont gardés par le navigateur, séparément
pour chaque adresse. La page ouverte par `/sonar dashboard` et celle de `conso-tokens serve` ont donc chacune les leurs : si
leurs chiffres diffèrent, comparez d'abord la période choisie.

</details>

<details>
<summary><strong>Antigravity : ce qui est lu, quotas et limites</strong></summary>

**Affiché ou lu** : décocher Antigravity dans le menu Réglages cache seulement sa vue, dans ce navigateur : son
historique reste complet. **Lire Antigravity** décide, pour ce PC, si ses journaux sont lus. Son choix est gardé dans
`page-settings.json`, dans le dossier des données ; `config.local.json` n'est jamais écrit. L'éteindre n'efface jamais
l'historique déjà lu, qui revient quand vous rallumez ; seule une conversation supprimée entre-temps par Antigravity y
manquerait. L'interrupteur ne peut pas être éteint si Claude Code n'a aucune donnée : le tableau de bord serait vide.

**Ce qui est lu** : une fois cette lecture allumée, `update` lit aussi les compteurs de jetons, le modèle et l'heure de
chaque réponse dans les transcripts locaux d'Antigravity (`~/.gemini`, où rien n'est jamais écrit), **jamais le contenu
des conversations**, et les garde dans `archive-antigravity.json`, à part de ceux de Claude Code. Le dossier et le
parent de chaque conversation (sous-agents) viennent de la base d'Antigravity, dont seules les colonnes identifiant,
parent et dossier sont lues, jamais les titres ni les aperçus. Il faut Node.js 22.15 ou plus ; sinon, ou si la base ne
peut pas être lue, les dossiers viennent des passages précédents et de l'index tenu par le plugin sonar, et un
avertissement le dit. Tout cela est conservé dès maintenant, même si Antigravity supprime un transcript plus tard.

**Coût** : ces réponses sont chiffrées aux tarifs publics de l'API (un équivalent, pas une facture) dans
`donnees-antigravity.json` et dans huit tables à part de `export/` : `jours_antigravity`, `projets_antigravity`,
`modeles_antigravity`, `heures_antigravity` (par heure de la journée), `sessions_antigravity`,
`compactages_antigravity`, `quotas_antigravity` (quotas hebdo) et `reglages_antigravity` (heure de lecture des
transcripts). Elles ne sont jamais ajoutées aux chiffres de Claude Code, qui ne changent pas. Dans ces tables, `null`
veut dire « non fourni » ou « inconnu », pas 0. L'éteindre les retire à l'`update` suivant ; l'archive reste.

**La vue** : la page s'ouvre sur Claude Code la première fois, puis retient votre choix. Les semaines d'Antigravity sont
celles du calendrier, car chacun de ses quotas a sa propre remise à zéro. Cliquer sur un modèle ne garde que lui
partout, sauf dans les dossiers, dont la table ne connaît pas le modèle. « Qualité des données » dit quelle part du coût
est à un prix supposé, combien de réponses n'ont pas de tarif ou sont incomplètes (compteur manquant ou écriture du
cache sans tarif), et ce qu'Antigravity ne fournit pas.

**Quotas hebdo** : en haut de cette vue, une jauge montre le pourcentage officiel du quota Gemini, et une ligne repliée
celui des modèles Claude et GPT. Ils viennent du journal du plugin [sonar](https://github.com/Gh0st113/sonar) pour
Antigravity (`~/.gemini/sonar/quota-log.jsonl`, ou le `quotaLogPath` du `config.json` voisin), jamais d'une estimation, et la carte dit de quand date le relevé. Sans
ce plugin, la carte dit seulement qu'il n'y a aucun relevé. Les sept jours de chaque quota démarrent à sa première
utilisation, pas à une heure fixe : d'ici là, la carte dit que la semaine n'a pas commencé. Si Google remet un quota à
zéro en avance, le rythme repart de ce moment, dès que le pourcentage baisse d'au moins 5 points. Une remise à zéro anticipée sous 5 % passe inaperçue :
le rythme est alors trop optimiste pendant un temps. Sous 2 %, sonar garde l'ancien chiffre jusqu'à ce que l'usage le
dépasse. Pas de plafond en dollars : le prix d'un point dépend trop du modèle Gemini.

Ce que ces coûts ne disent pas :

- **Jetons de réflexion** : Google les facture dans la sortie, mais rien ne prouve que les `output_tokens` des
  transcripts les contiennent. Sinon, le coût est sous-estimé.
- **Écriture du cache** : absente des transcripts, donc coût sans doute un peu bas pour les modèles Claude, et aussi
  pour les modèles Gemini 4 à partir du 12 janvier 2027, quand Google commencera à la facturer. Si l'écriture du cache
  est un jour fournie à partir de cette date, une écriture non nulle sur `gemini-helium` (absente de l'annonce de
  Google) est comptée comme réponse incomplète au lieu de 0 $.
- **Prix supposé** : `gemini-4-hydrogen-tiered` n'est pas sur la
  [page de prix](https://aistudio.google.com/docs/pricing) de Google ; il prend le prix de Hydrogen. `aggregate` le
  signale, et la colonne `coutSuppose` donne cette part du coût.
- **Prix Gemini** : saisis à la main (page lue le 30 décembre 2026), `conso-tokens prices` ne les met pas à jour. Un
  modèle sans prix connu garde ses jetons, n'a pas de coût et est signalé.
- **Compactages** : ils ont des jetons mais pas de modèle, donc pas de prix ; ils sont gardés à part, hors de tout
  total.
- **Quota partagé entre plusieurs personnes** : l'usage des autres est dans le pourcentage du quota, pas dans les coûts.

</details>

<details>
<summary><strong>Resets, promotions, Fable sur crédits et relevés manuels</strong></summary>

**Types de resets (`resets`)** : sous forme de liste (`[{ "when": "AAAA-MM-JJTHH:MMZ", "type": "…", "note": "…" }]`),
`"weekly"` (ou `"hebdo"`) découpe la semaine tous modèles en segments, tandis que `"fable"` découpe la **fenêtre de
5 h** et la **fenêtre hebdo Fable** sans toucher au plafond hebdo tous modèles. `"all"` découpe les trois d'un coup : à
utiliser pour le bouton de reset de *Settings > Usage* quand il vide tous les compteurs. Sur le graphe par jour,
chaque reset déclaré est un trait devant les barres : fin pour `"weekly"`, pointillé pour `"fable"`, épais pour
`"all"`. Sur le graphe par semaine et ceux des plafonds hebdo, un `↺` sous la date marque chaque semaine (ou
fenêtre Fable) avec un reset déclaré, et `×2`, `×3`… dit combien quand il y en a plusieurs (sur un graphe de
plafond, seulement ceux qui remettent ce plafond à zéro) ; les infobulles des semaines et des mois, dans les tendances,
donnent sa date et sa note. La jauge de la
semaine en cours repart du dernier reset `"weekly"` ou `"all"` : elle prend le dernier % officiel relevé depuis et y
ajoute ce qui a été dépensé après ce relevé.

**Promotions d'usage (`promotions`)** : pendant une promotion, les compteurs du forfait se remplissent `multiplier`
fois moins vite (`2` = deux fois plus d'usage, de `0.1` à `10`), sans reset. Déclarez son début (`start`) et sa fin
(`end`) en UTC, sinon une promotion ressemble à de l'usage hors PC ou à un plafond qui change. La jauge de la semaine en
cours n'en dépend pas : elle part du dernier pourcentage officiel. `"fable": false` laisse
les réponses Fable et le plafond hebdo Fable au tarif normal (défaut `true`) ; `note` est limitée à 40 caractères. Les
périodes ne doivent pas se chevaucher. Les coûts restent en dollars réels ; les plafonds estimés sont ce que vous
pouvez vraiment dépenser dans chaque fenêtre. Une fenêtre en partie seulement sous promotion est marquée indicative, et
son plafond suppose que le reste est dépensé au tarif en vigueur à la fin de la fenêtre. Les graphiques montrent les
promotions par une bande grise. Après avoir modifié cette clé, lancez `conso-tokens update`.

**Fable sur crédits d'usage (`fableCredits`)** : en Pro et sur les sièges Team standard, Fable passe normalement par des
crédits d'usage et non par les limites du forfait : il ne doit donc pas compter dans les plafonds. Déclarez chaque
période en UTC (`end` exclu, sans chevauchement) ; sans `end`, elle est toujours en cours et doit donc être la dernière.
Pendant ces périodes, les réponses Fable sortent des plafonds
hebdo, 5 h et Fable, des pentes et de la détection hors PC. Elles restent dans tous les totaux et graphiques de coût,
et l'infobulle du plafond hebdo montre leur part. La carte de la semaine de forfait les donne à part, à côté du reste
de la semaine, pour s'accorder à sa jauge ; seule la carte du plafond Fable les laisse de côté, car elle montre ce que le
forfait a compté. Rien n'est déduit de `plans` : Anthropic a
[inclus Fable dans les limites Pro](https://support.claude.com/en/articles/17506494-claude-fable-5-2-launch-offers) du 9
au 16 novembre 2026 (23:59 PT), donc en Pro la période actuelle est `[{ "start": "2026-11-17T08:00Z" }]`. Sans cette
clé, toute réponse Fable compte, comme en Max. Après l'avoir modifiée, lancez `conso-tokens update`.

**Relevés à la main (`readings.json` / `releves.json`)** dans le dossier des données (facultatif, sans sonar ; sous
10 %, une valeur sert à la jauge mais pas aux plafonds ; `fable` et `fableReset` facultatifs) :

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
<summary><strong>Données, plusieurs PC et tests</strong></summary>

- **Emplacement des données** : `data/` (ou `donnees/` existant) dans `plugin/dashboard/` pour un clone, dans
  `~/.conso-tokens/` pour le paquet npm et `/sonar tableau`. La variable `CONSO_TOKENS_DIR` (chemin absolu ou `~/…`)
  surcharge ce dossier.
- **Garder l'historique d'un ancien clone** : *avant* la première mise à jour, copiez `config.local.json` et `data/` (ou
  `donnees/`), qui contient `archive-appels.json` et les réponses déjà purgées par Claude Code après 30 jours, depuis
  l'ancien dossier :
  - dans `~/.conso-tokens/` si vous passez par `/sonar tableau` ou le paquet npm (avec `tarifs.json`, si vous l'aviez
    mis à jour) ;
  - dans `plugin/dashboard/` si vous lancez les commandes d'un clone de sonar. N'y copiez pas l'ancien `tarifs.json` :
    ce fichier est suivi par git, et l'ancien remettrait de vieux prix. Lancez `node cli.mjs prices` au besoin.

  Ce sont deux archives distinctes. Si `dataDir` est un chemin relatif, adaptez-le au nouveau dossier. Vérifiez que la
  page montre tout votre historique avant de supprimer l'ancien dossier.
- **Journal de sonar ou dossier Claude déplacé (Claude)** : quand `quotaLogPath` (lu par `/sonar tableau` même quand
  l'écriture `quotaLog` est coupée) ou `CLAUDE_CONFIG_DIR` est défini dans Claude, `/sonar tableau` mémorise chaque
  réglage défini dans `sonar-refresh.json`, afin que les ouvertures depuis Antigravity et les mises à jour en
  arrière-plan (`--auto`) le réutilisent aussi. Hors Sonar (npm, clone), passez `--quota-log <fichier>` ou
  `CLAUDE_CONFIG_DIR` : les réglages de Claude Code ne sont jamais lus.
- **Journaux d'un autre PC** : `conso-tokens aggregate --logs <chemin/.claude/projects>` (répétable). Avec
  `--output <fichier>` hors du `donnees.json` par défaut, l'agrégation travaille en mémoire sans modifier les archives
  ni `donnees-antigravity.json`.
- **Lecture incrémentale** : les fichiers `.jsonl` inchangés (même taille et date de modification) sont sautés aux
  passages suivants et `archive-appels.json` n'est réécrite qu'en cas de changement. Passez `--full` (à `update` ou
  `aggregate`) pour forcer la relecture complète et la réécriture de l'archive.
- **Tests & contrôle croisé** (dans un clone) : `npm test` lance les tests unitaires, serveur, libellés et contrôles
  sur vos données. `node compare-ccusage.mjs` compare vos jours à [ccusage](https://github.com/ryoppippi/ccusage) via
  `npx` (réseau requis, lecture seule).

</details>

<details>
<summary><strong>Héberger la page ailleurs</strong> (nginx, Caddy, TrueNAS)</summary>

`page/` est un site HTML5 autonome (modules ES + D3.js v7 embarqué, chemins relatifs `./export/*.json`). Vous pouvez le
servir avec votre dossier `export/` depuis n'importe quel serveur HTTP statique (en excluant `page/package.json` dans un
clone). Sans le serveur Node local, la carte **Actualiser** reste masquée automatiquement.

- Ouvrir `page/index.html` directement en `file://` ne fonctionne pas (les navigateurs bloquent `fetch` sur fichiers
  locaux) : ouvrez le fichier autonome généré `data/dashboard.html` en `file://`, ou passez par un serveur HTTP
  (`conso-tokens serve`, nginx, Caddy, TrueNAS…).
- **Sous-chemin** (ex. `/conso/`) : redirigez `/conso` → `/conso/` (barre oblique finale obligatoire pour
  `./export/_tables.json`).
- **Exposition minimale** : exposez **uniquement** `export/`, **jamais** le dossier parent (`data/` ou
  `~/.conso-tokens/`) qui contient `donnees.json`, `archive-appels.json`, `donnees-antigravity.json`,
  `archive-antigravity.json`, `readings.json`, `page-settings.json`, `sonar-refresh.json` et `config.local.json`.
- **Durcissement recommandé** : désactivez le listing (`autoindex off` sous nginx, sans `browse` sous Caddy), gardez
  l'accès privé (LAN ou authentification), et envoyez :
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline';
    img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors
    'none'`
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
    `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`
  - `Cache-Control: no-store` sur `export/*.json`

</details>

<details>
<summary><strong>Essayer avec des données simulées</strong> (génération et inspection manuelles)</summary>

`serve --demo` (ci-dessus, ou `node cli.mjs serve --demo` dans un clone) génère 8 semaines fictives à graine fixe avec
un journal sonar simulé (~180 $ de plafond, ~120 $ pour Fable), des réponses Fable et Mythos, un reset complet utilisé
vers 90 % d'une semaine chargée et des conversations Antigravity simulées. Il garde le bouton **Actualiser** fonctionnel
et supprime le dossier temporaire à l'arrêt.

Pour générer et inspecter les fichiers simulés manuellement, lancez `demo/generate-demo.mjs` avec un dossier de votre
choix, puis pointez `CONSO_TOKENS_DIR` sur le dossier `.conso-tokens` qu'il contient (hors du dépôt, qui le refuse). `update` et `serve` prennent alors
la config de la démo, qui allume `antigravity` et déclare le reset simulé (sans lui, les contrôles signalent un reset
probable) :

```powershell
# PowerShell, depuis plugin/dashboard/
$avant = $env:USERPROFILE, $env:CONSO_TOKENS_DIR
$demo = Join-Path $env:TEMP "conso-demo-$(Get-Random)"
node demo/generate-demo.mjs $demo
$env:USERPROFILE = $demo
$env:CONSO_TOKENS_DIR = Join-Path $demo .conso-tokens
node cli.mjs update
node cli.mjs serve
```

Une fois le serveur arrêté (`Ctrl + C`), revenez à vos propres données dans cette fenêtre :

```powershell
$env:USERPROFILE, $env:CONSO_TOKENS_DIR = $avant
```

```bash
# macOS / Linux, depuis plugin/dashboard/
demo="$(mktemp -d)"
node demo/generate-demo.mjs "$demo"
CONSO_TOKENS_DIR="$demo/.conso-tokens" HOME="$demo" node cli.mjs update
CONSO_TOKENS_DIR="$demo/.conso-tokens" HOME="$demo" node cli.mjs serve
```

</details>

<details>
<summary><strong>Ajouter une langue</strong></summary>

1. `page/glossary.js` : ajouter une entrée dans `LANGUAGES` (exemple ci-dessous) et la clé correspondante dans chaque entrée
   de `GLOSSARY`.
   ```js
   zh: {
     name: '中文', locale: 'zh-CN', decimal: '.', sep: ': ', currency: n => '$' + n, timeInfo: s => s,
     utcTime: (h, m) => `${h}:${m} UTC`, rangePhrase: (start, end) => (end ? `${start}–${end}` : start),
     ordinal: d => d,
   }
   ```
2. `page/labels.js` : ajouter la même clé dans `PHRASES` (`types`, `buckets`, `causes`, `threads` et toutes les
   fonctions de phrase).
3. `page/index.html` : ajouter `<span lang="zh">…</span>` à côté de chaque `<span lang="en">…</span>`.
4. `page/theme.css` : ajouter `.cc:not(.cc-lang-zh) [lang="zh"]` à la règle qui masque les autres langues.
5. `../../test/dashboard/labels.test.mjs` : ajouter le code dans la liste attendue puis lancer `npm test` (qui signale toute chaîne
   manquante).

</details>

<details>
<summary><strong>Limites de la méthode</strong></summary>

- L'« équivalent API » est un ordre de grandeur comparatif, pas la facturation réelle du forfait ni le `%` exact de
  `/usage`.
- Le cycle hebdo (`weeklyReset`, défaut dimanche 10:00 UTC) s'applique à tout l'historique ; les jours calendaires
  utilisent `timeZone` (défaut `Europe/Paris`).
- Sans sonar, les plafonds de Claude Code viennent des messages de limite atteinte et des relevés à la main. La carte du
  plafond Fable n'apparaît qu'une fois une limite hebdo Fable relevée.
- L'usage hors PC est déduit de pourcentages entiers (fourchette si repéré ; pas de plafond si part locale < 10 % ou
  fourchette > 25 %).
- Un reset de compteur non déclaré dans `resets` peut fausser le plafond de la fenêtre (`CHECKS` signale les baisses
  confirmées de ≥ 3 pts sur les fenêtres hebdo et hebdo Fable comme « reset probable » ; un relevé sous 10 % ne mesure
  pas de plafond).
- Claude Code efface par défaut les journaux après 30 jours
  ([`cleanupPeriodDays`](https://code.claude.com/docs/en/settings-reference#cleanupperioddays)), sauf ceux des sessions
  menées dans Claude Desktop ou Cowork. L'archive locale garde les réponses déjà lues. Les jetons conseiller (*advisor*)
  sont comptés depuis la 0.3.1 ; les réponses déjà archivées avant ne peuvent être recalculées.
- Les changements de forfait (`plans`) s'appliquent à la semaine entière (marquée indicative, exclue des comparaisons).

</details>

## Licence

MIT

[semaine-claude]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-semaine-claude-fr.png
[semaine-antigravity]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-semaine-antigravity-fr.png
[plafond]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-plafond-fr.png
[modeles]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-modeles-fr.png
[tendances]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-tendances-fr.png
[heures]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-heures-fr.png
[dossiers]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-dossiers-fr.png
[sessions]: https://raw.githubusercontent.com/Gh0st113/sonar/main/docs/dashboard/apercu-sessions-fr.png
