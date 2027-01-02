# sonar : le détail

*[English version](details.md) · [retour au README](../README.fr.md)*

Tout ce que le [README](../README.fr.md) simplifie : chaque élément affiché, d'où vient chaque chiffre, les cas
particuliers, les options et le fonctionnement interne.

## Le pied, le bandeau et le panneau

![Pied : cache chaud et coût de la session](pied.png)

**Le pied** de la zone de saisie (toujours affiché), entre le mode de permission et le nom du modèle. Court (l'appli coupe un
pied trop long par « … ») :

```
🔥 2,40 $               dans Claude Desktop
🔥 2,40 $ · ⎇ master    dans le terminal
```

Dans cet ordre, séparés par « · », chacun seulement s'il est connu :

1. l'état du cache collé au coût de la session : 🔥 chaud, ❄️ froid (orange, la prochaine réponse réécrira tout le cache),
   ❔ incertain (orange), puis le montant ; avec le bandeau, le cache y passe et le pied n'a plus que le montant ;
2. la branche (`⎇`), sauf dans Claude Desktop, qui la montre déjà à gauche de la même barre ; raccourcie : dernier segment après « / », sans suffixe d'empreinte, 20 caractères au plus
   (`claude/mod-pied-cache-79d924` → `mod-pied-cache`) ; `détachée` pour une tête détachée.

Les limites (5 h, semaine) n'y sont jamais, même en alerte : elles sont dans le bandeau, le panneau et `/sonar`.
Une seule couleur d'alerte au pied, l'orange, sur la valeur, dans Claude Desktop seulement : le terminal l'écrit d'une seule couleur (le rouge est réservé au bandeau et au panneau).

**Le bandeau** (`/sonar bandeau`, en option, en plus du pied) au-dessus de la saisie : une barre par fenêtre et pour le cache, à la même hauteur,
chacune dans sa colonne, sur toute la largeur du bandeau (elles passent à la ligne si la fenêtre est étroite). Pour un
quota, la barre est bleue jusqu'où usage et temps concordent, puis colorée jusqu'au plus avancé des deux. Chaque jauge a
une seule couleur, la même pour sa valeur et le bout de sa barre : verte quand le temps est devant (de la marge), orange
quand l'usage est devant (vous consommez plus vite que le rythme régulier) ; les seuils l'emportent : orange en attention,
rouge en alerte (dès 70 % et 90 % par défaut, ou trop d'avance sur le rythme), même quand le bout de la barre est de la
marge. Un relevé gardé d'une autre session est dessiné pâle, l'usage seul, en bleu sous les seuils. La barre du cache
montre le temps qui lui reste, en orange sanguin comme « chaud », et passe au bleu sur les 20 derniers % de sa durée de vie
(bientôt froid). La barre suit le temps réellement écoulé ; le niveau accorde une marge en début de fenêtre (1 h sur 5 h,
1 jour sur 7). Au terminal, les couleurs du thème les plus proches.
Le coût reste au pied, et la branche aussi dans le terminal.

**Le panneau** (`/sonar`) : tout le détail, jauges comprises, avec les heures de remise à zéro, le budget par jour, le taux
de lecture du cache, la branche et les fichiers modifiés, le coût, une ligne de synthèse (mode d'affichage et durée du
cache) et, si `quotaLog: true`, le chemin du fichier des relevés. Comme le panneau Antigravity, des blocs distincts
aux titres en majuscules : « Limites et cache » (les jauges sur deux colonnes, la légende des couleurs des barres
dessous), « Dépôt et session » (la branche et le coût en lignes libellé à gauche / valeur à droite) et, si `quotaLog`
est actif et que le journal tient deux relevés ou plus, « Historique des quotas » (la courbe des fenêtres journalisées,
le seuil d'alerte en pointillés ; bureau seulement). Un bloc reste caché quand ses segments sont désactivés. Dans
Claude Desktop, chaque bloc est délimité par une bordure arrondie et se replie par le chevron à droite de son titre
(▾ ouvert, ▸ fermé) ; le choix dure pour la session, tous ouverts au départ. Le terminal, qui ne dessine pas de jauge,
garde une ligne simple par élément sous les mêmes titres, sans bordure ni historique. Il se ferme par sa croix. Quand
le panneau ne peut pas s'ouvrir, `/sonar` écrit ce détail dans le fil, une ligne par élément, suivi de la ligne de
synthèse et de l'aide :

```
Limite 5 h 23 % (reset 15:00)
Semaine 41 % (20 %/j, reset ven. 13:00)
Cache chaud (92 % relu, jusqu'à 13:42)
branche feat/x (mon-depot, 2 modifiés)
coût 12,84 $
```

Dans le terminal, le bandeau et le panneau s'écrivent en texte (le terminal ne dessine pas de jauge). Les emplacements
`indice` et `ligne` des versions d'avant la 0.8.0 n'existent plus : le pied et le bandeau les remplacent.

Rien n'est propre à un abonnement ni à une personne : un chiffre que le moteur n'a pas (quotas hors abonnement,
coût quand il n'est pas suivi) n'est simplement pas affiché ; seuils, langue, segments et branches protégées sont des options.

## Installer depuis un clone local

Depuis un clone local (pour le modifier) :

```sh
claude plugin marketplace add <chemin-du-depot>
claude plugin install sonar@sonar-mods
```

Le mod est alors lu **depuis ce dossier** : après une modification, `/reload-plugins` dans la session suffit.

Systèmes : Windows, macOS et Linux dans le terminal (Claude Code essayé sous Ubuntu, le CLI d'Antigravity sous Debian 13).
L'appli de bureau Antigravity n'a pas encore été essayée sous Linux
([retours bienvenus](https://github.com/Gh0st113/sonar/issues)).

## Installer dans Antigravity : prérequis et mise à jour

L'installation elle-même est dans le [README](../README.fr.md#installer-dans-antigravity). Avant elle, chacune de ces trois lignes
doit afficher un numéro de version : [Node.js](https://nodejs.org) 22 ou plus récent, git, et la commande `agy` d'Antigravity.

```sh
node --version
```
```sh
git --version
```
```sh
agy --version
```

- **Adresse d'installation** : jusqu'à la 0.11.0, elle finissait par `/antigravity` ; celle-là ne marche plus.
- **Mettre à jour** : fermez Antigravity et vos sessions `agy`, puis relancez la commande d'installation, qui remplace la
  copie installée. Une fenêtre ou une session restée ouverte peut encore chercher les anciens fichiers.

### Ligne d'état du CLI Antigravity

Facultative : elle affiche sonar en couleurs sous l'invite `agy`, avec un bandeau de jauges sur une ligne si vous tapez
`/sonar:sonar bandeau`. Ouvrez `.gemini/antigravity-cli/settings.json`, dans votre dossier utilisateur, avec un éditeur de texte.

- Si le fichier n'existe pas, créez-le (et son dossier au besoin), puis collez tout le bloc de votre système.
- S'il contient déjà des réglages, gardez-les : copiez seulement la partie `"statusLine": { … }` à l'intérieur des accolades
  existantes, séparée de ses voisines par une virgule.
- S'il a déjà un `statusLine`, remplacez-le. Sous Windows, la commande donnée jusqu'à la 0.10.1 ne marchait pas.
- **Migration en 0.13.0** : le chemin de compatibilité utilisé jusqu'à la 0.11.0 (`sonar/bin/statusline.mjs`) est supprimé.
  Dans `.gemini/antigravity-cli/settings.json`, modifiez seulement `statusLine.command` et gardez tous les autres réglages :
  - Sous Windows : remplacez `cd /d %USERPROFILE% && node .gemini/config/plugins/sonar/bin/statusline.mjs` par
    `cd /d %USERPROFILE% && node .gemini/config/plugins/sonar/antigravity/bin/statusline.mjs`.
  - Sous Linux et macOS : remplacez `node ~/.gemini/config/plugins/sonar/bin/statusline.mjs` par
    `node ~/.gemini/config/plugins/sonar/antigravity/bin/statusline.mjs`.

Sous Windows :

```json
{
  "statusLine": {
    "type": "command",
    "command": "cd /d %USERPROFILE% && node .gemini/config/plugins/sonar/antigravity/bin/statusline.mjs",
    "stack_with_default": true
  }
}
```

Sous Linux et macOS :

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/sonar/antigravity/bin/statusline.mjs",
    "stack_with_default": true
  }
}
```

Sonar ne réécrit jamais ce fichier tout seul : si votre commande nomme encore `sonar/bin/`, suivez la migration ci-dessus.

## Ce qui est affiché

| Élément | Source | Pied | Couleur |
|---|---|---|---|
| `semaine` (quota sur 7 jours), heure de remise, budget par jour | `session.measure` | jamais, même en alerte | selon le **rythme** : consommation comparée à la part de la fenêtre déjà écoulée — orange à plus de `paceWarn` (5) points d'avance, rouge à plus de `paceAlert` (15) ; et orange dès `quotaWarn` (70 %), rouge dès `quotaAlert` (90 %) quel que soit le rythme ; à l'heure, vert (temps devant) ou orange (usage devant) ; la même couleur pour la valeur et sa barre |
| `Limite 5 h`, heure de remise | `session.measure` | jamais, même en alerte | comme `semaine` |
| autres limites (ex. `budget` d'une passerelle) | `session.measure` | jamais | seuils absolus seulement (durée de fenêtre inconnue) |
| `cache` chaud (taux de lecture, heure où il refroidit), incertain, froid | dernière requête du fil principal (`turn.step`, sous-agents exclus) ; à l'ouverture d'une session déjà commencée, sa dernière réponse lue dans le journal local de la session (voir plus bas) | 1ᵉʳ : l'icône, collée au coût (🔥 chaud, ❄️ froid, ❔ incertain) ; au bandeau quand il est actif | chaud en orange sanguin (bleu sur les 20 derniers % de sa durée de vie) au bandeau et au panneau ; froid en orange |
| `branche`, dépôt, fichiers modifiés | `$.session.repo()` + `git status` (au plus toutes les 5 s, délai 3 s), au démarrage, après chaque réponse et toutes les minutes ; dans Claude Desktop, seulement quand on tape `/sonar` et tant que son panneau est ouvert | 2ᵉ : `⎇` et le nom raccourci ; pas dans Claude Desktop | orange sur une branche protégée, dans le panneau |
| `coût` estimé de la session (prix catalogue) | `session.measure` | 1ᵉʳ, après l'icône du cache (`🔥 2,40 $`) ; rien s'il vaut 0 (session neuve, ou ancienne session dont le moteur n'a pas gardé le coût) | — |

Le mod n'affiche le contexte nulle part : Claude Code le montre déjà.

Durée de vie du cache : lue dans chaque réponse du fil principal qui écrit dans le cache (5 min ou 1 h). Elle est donc en général
connue dès la première, et un changement est suivi aussitôt (Claude Code peut passer à 5 min une fois la limite du forfait dépassée).
Une réponse qui n'écrit rien garde la dernière durée connue. Le moteur la donne aussi lors d'un changement de modèle, et
`/sonar ttl 5m` ou `1h` la force pour toutes les sessions, jusqu'à `auto` dans l'une d'elles ; une session déjà ouverte la reprend à sa
réponse suivante. Quand le moteur ne la donne pas, elle est déduite (une lecture du cache après plus de 6 minutes prouve 1 h ; une
réécriture complète indique 5 min). Tant qu'elle est inconnue, le cache est affiché chaud pendant 5 minutes (« au moins jusqu'à »),
incertain jusqu'à une heure, puis froid.

Session déjà commencée (reprise, appli relancée) : le mod n'a encore vu passer aucune réponse. Au chargement, il lit donc
la dernière réponse du fil principal dans le journal local que Claude Code tient pour chaque session
(`~/.claude/projects/<projet>/<id de session>.jsonl`, ou sous `CLAUDE_CONFIG_DIR`) : son heure, son usage du cache et
la durée qu'elle a écrite (5 min ou 1 h). Lecture seule, aucun token. L'heure retenue est celle de l'envoi de la requête
quand le journal la donne, sinon celle de la réponse moins une minute (prudence : le cache court depuis l'envoi).

Journal de plus de 4 Mio (une très longue session : sur le poste de l'auteur, environ une session sur cinq) : le moteur
ne lit pas un tel fichier. Le mod en lit alors la fin avec `tail -c` (3 Mio, de quoi contenir la dernière réponse),
avec le même résultat qu'un petit journal, là où `tail` existe (Linux, macOS ; Windows seulement s'il est dans le PATH).
Sinon, dans Claude Desktop, il prend l'heure de dernière activité que l'appli garde dans
sa fiche de la session (`%LOCALAPPDATA%\Claude-Data\claude_*\claude-code-sessions\…\<id>.json`, trouvée par les
variables que l'appli passe au moteur), moins la même minute. L'heure seule, sans taux ni durée du cache : chaud 5 min
« au moins », incertain jusqu'à une heure, puis froid. Elle suit la dernière réponse à quelques secondes près dans la
plupart des sessions, mais une activité sans réponse peut la décaler. Sans `tail` ni fiche (terminal Windows) : le
cache reste inconnu jusqu'au prochain message.

Session neuve (aucune réponse encore) : le moteur ne donne les quotas qu'avec la première réponse. Le mod garde donc
le dernier relevé vu dans n'importe quelle session (le % et l'heure de remise de `5 h` et `semaine`, dans le stockage
local du plugin, même sans `quotaLog`) et l'affiche en attendant, en pâle et comme un minimum, puisque le % ne fait que
monter jusqu'à la remise : `Limite 5 h ≥ 87 % (reset 03:30)`, avec son âge au-delà d'une heure (`il y a 3 h, reset 03:30`).
Une fenêtre déjà remise à zéro n'est pas affichée ; un relevé pris sous un autre compte non plus (Claude Desktop donne
le compte au moteur ; il n'est jamais affiché). La première réponse remet la valeur vive.

Session ouverte mais silencieuse : ses quotas datent de sa dernière réponse. Si une autre session du même compte a reçu
un relevé plus récent depuis, il remplace la valeur de la session, fenêtre par fenêtre, sans « ≥ » ni pâle puisqu'il
était exact à son heure ; sauf s'il est plus bas dans la même fenêtre (le % ne fait que monter : il n'est pas plus frais).
Toute valeur lue il y a plus d'une heure porte son âge (`Limite 5 h 75 % (il y a 2 h, reset 15:00)`), sauf une fenêtre déjà
remise à zéro. La réponse suivante de la session reprend la main. Seuls les relevés reçus avec une réponse sont gardés :
les quotas que le moteur redonne à l'ouverture d'une session déjà commencée datent de sa dernière réponse, d'heure
inconnue ; ils s'affichent sans âge et cèdent à tout relevé gardé.

Remise à zéro anticipée : lorsqu'un quota 5 h ou 7 j retombe d'au moins 20 % à 5 % ou moins sans que son heure de remise
change, le rythme repart de cette chute avec la même marge de début de fenêtre et reste gardé localement jusqu'au
changement de l'heure de remise (une remise dont le premier relevé dépasse déjà 5 % n'est pas détectée).

## Commande `/sonar` (mots français ou anglais)

| Commande | Effet |
|---|---|
| `/sonar` | ouvre le panneau de détail ; répond par l'affichage actuel (pied, ou pied + bandeau), la durée du cache et l'aide |
| `/sonar tableau` (`dashboard`) | met à jour et ouvre le tableau de bord HTML autonome `conso-tokens` embarqué (`~/.conso-tokens/data/dashboard.html`, Node.js 22+ requis) |
| `/sonar bandeau` (`banner`) | ajoute le bandeau (quotas et cache en jauges) au-dessus de la saisie ; le pied garde le reste |
| `/sonar bandeau off` (`banner off`) | retire le bandeau : le pied seul (par défaut) |
| `/sonar ttl` | dit la durée du cache en cours : forcée, détectée ou inconnue pour l'instant |
| `/sonar ttl 5m` / `1h` / `auto` | durée de vie du cache ; `auto` la lit ou la déduit |
| `/sonar masquer` / `afficher` (`hide` / `show`) | masquer pied et bandeau / les réafficher ; `/sonar bandeau` réaffiche aussi |

Le choix du bandeau et une `ttl` forcée sont gardés d'une session à l'autre. Depuis la 0.9.0, l'emplacement choisi
avant la 0.8.0 n'est plus repris : sans choix gardé, l'option `banner` décide (`/sonar bandeau` pour rouvrir le bandeau).

## Options

Ce sont les options du mod Claude ; pour Antigravity, voir [sa propre partie](#plugin-antigravity). Trois façons de les
régler. Les nouvelles sessions prennent les nouvelles valeurs ; celles déjà ouvertes gardent les leurs.

- **Dans Claude Desktop** : bouton **+** sous la saisie, **Plug-ins**, **Gérer les plug-ins**, **Sonar**, puis son onglet
  **Paramètres**. Les valeurs servent aux sessions lancées sur cet ordinateur, pas aux sessions SSH, WSL ou cloud.
- **Dans Claude Code** : dans une session, tapez `/plugin configure sonar@sonar-mods`. Dans un terminal,
  `claude plugin configure sonar@sonar-mods` liste les options et celles qui ne sont pas réglées.
- **À la main** : dans `~/.claude/settings.json`, sous `pluginConfigs["sonar@sonar-mods"].options` (la clé est
  `<plugin>@<catalogue>` une fois installé).

| Option | À l'écran | Valeurs | Par défaut |
|---|---|---|---|
| `language` | Language | `auto`, `en`, `fr` | `auto` |
| `clock` | Clock | `auto`, `24h`, `12h` | `auto` |
| `banner` | Banner | `true` : bandeau actif par défaut | `false` |
| `segments` | Segments | `quotas`, `cache`, `repo`, `cost`, séparés par des virgules | les quatre |
| `paceWarn` / `paceAlert` | Pace warning / alert | points d'avance sur un rythme régulier : orange / rouge | `5` / `15` |
| `quotaWarn` / `quotaAlert` | Limit warning / alert | % utilisé d'une limite : orange / rouge | `70` / `90` |
| `protectedBranches` | Protected branches | noms séparés par des virgules ; `""` désactive la liste | `main,master` |
| `quotaLog` | Usage limit log | `true` active le [journal des relevés](#journal-des-relevés-de-quota-désactivé-par-défaut) | `false` |
| `quotaLogPath` | Usage limit log file | chemin de ce journal | vide : `~/.claude/sonar/quota-log.jsonl` |
| `dashboardAuto` | Dashboard background refresh | `false` désactive le calcul en arrière-plan après les réponses | `true` |
| `dashboardEveryMin` | Dashboard refresh interval | minutes minimum entre deux calculs en arrière-plan, de 1 à 1440 | `3` |

Bon à savoir sur l'écran de Claude Desktop :

- **Un champ jamais réglé est vide, pas manquant** : l'écran laisse en blanc ces textes et ces nombres, et sonar
  prend la valeur par défaut, écrite sous chaque champ. Enregistrer l'écran n'y change rien.
- **Pour remettre un nombre à sa valeur par défaut, tapez-la** : vider un nombre déjà réglé garde l'ancien.
- **Vider « Protected branches » après l'avoir réglé désactive la liste**, au lieu de remettre `main,master` : retapez-les.
- **Vérifiez les deux nombres d'une paire** : l'orange ne doit pas dépasser le rouge, et les deux restent entre 0 et 100, sinon
  les deux reviennent à leur valeur par défaut. « Limit warning » à 95 seul, avec l'alerte restée à 90, donne 70 et 90.
- **Ce que vous avez fait dans une session passe avant la case « Banner »** : `/sonar bandeau`, `/sonar bandeau off` et la
  croix du bandeau sont gardés d'une session à l'autre. Ensuite, utilisez les commandes.

Une valeur invalide revient à sa valeur par défaut (pour `segments`, les jetons inconnus sont ignorés tant qu'il reste
au moins un segment valide) ; `contextWarn`, `contextAlert` et le segment `context` des versions précédentes sont ignorés,
de même que l'ancienne option `placement` depuis la 0.9.0.
`language` et `clock` à `auto` suivent la langue du système : français pour `fr`, anglais ailleurs, 12 h pour `en-US`.
Quand le moteur ne la connaît pas (sous Linux, il répond toujours `en-US`), elle est prise dans `LC_ALL`, `LC_MESSAGES`
ou `LANG` (`C` et `POSIX` ne comptent pas).

## Journal des relevés de quota (désactivé par défaut)

Pour suivre l'évolution de vos quotas dans le temps, `quotaLog: true` ajoute une ligne JSON à un fichier local chaque fois
que le pourcentage `5 h` ou `7 j` — ou son heure de remise à zéro — change. Aucune ligne si rien n'a bougé, aucun appel au
modèle (zéro token) ; l'écriture ne retarde jamais l'affichage et une erreur disque est ignorée.

```json
{"ts":"2026-10-27T22:42:00.000Z","five_hour":{"pct":66,"resets_at":"2026-10-27T23:00:00Z"},"seven_day":{"pct":67,"resets_at":"2026-11-01T10:00:00Z"}}
```

`pct` est le pourcentage utilisé tel que le moteur le donne, `resets_at` l'heure de remise en UTC ; une fenêtre inconnue est omise.
Le fichier est `quotaLogPath` (`~/…` accepté), par défaut `~/.claude/sonar/quota-log.jsonl` ; `/sonar` affiche le chemin
utilisé. Au-delà de 3 Mio, son contenu part dans une archive à côté (`quota-log.<date>.jsonl`) et le fichier repart de zéro.
Le tableau de bord lit aussi ces archives, de la plus ancienne à la plus récente : les projections des semaines
passées survivent à une rotation.

```json
"pluginConfigs": { "sonar@sonar-mods": { "options": { "quotaLog": true } } }
```

Le tableau de bord **[conso-tokens](https://github.com/Gh0st113/sonar/tree/main/plugin/dashboard)** (100 % local, hors
ligne, zéro dépendance npm, sans serveur HTTP d'arrière-plan) est embarqué directement sous `plugin/dashboard/`. Taper
`/sonar tableau` ou cliquer sur **Tableau de bord** dans l'une ou l'autre appli lance
`node <plugin>/dashboard/cli.mjs update --sonar` (Node.js 22+ requis ; `--sonar` garde réglages et archive dans
`~/.conso-tokens`, ou `CONSO_TOKENS_DIR` si elle est définie, même quand le plugin tourne depuis un clone), génère un unique fichier autonome
`~/.conso-tokens/data/dashboard.html` (tables JSON, CSS, JS et D3 embarqués) et l'ouvre dans le navigateur.

**Les données du tableau de bord restent à jour toute seule, sans serveur.** Après une réponse, sonar lance
`cli.mjs update --sonar --auto` en arrière-plan, que le tableau de bord ait déjà été ouvert ou non : tant que sonar est
actif, les données restent fraîches. Ce script décide, de la même façon pour les deux applis : il ne calcule que si le
dernier calcul a au moins 3 minutes (le réglage `dashboardEveryMin`, de 1 à 1440 minutes ; `dashboardAuto: false`
désactive le calcul en arrière-plan), il attend quelques secondes que les journaux de la réponse soient écrits, et un
calcul qui ne trouve rien de nouveau ne réécrit rien. Il n'ouvre jamais le navigateur — seul `/sonar tableau` ou le
bouton **Tableau de bord** le fait. L'export écrit alors `dashboard-date.js` à côté de la page : la date des chiffres, rien d'autre. Quand vous
revenez sur l'onglet ou sa fenêtre, la page lit ce fichier et se recharge s'il est plus récent. Elle vérifie aussi toutes les
30 secondes quand elle est visible mais que vous travaillez ailleurs, par exemple sur un autre écran ; elle attend si vous la
faites défiler ou si la souris bouge dessus. Vos réglages, la section et la position sont gardés. Elle ne se recharge pas
toute seule si vous deviez y perdre quelque chose : un filtre (dossier, modèle ou recherche), un tri, une plage de dates
en cours de saisie, du texte sélectionné, ou un autre outil que celui de l'ouverture. Utilisez alors le lien
**Recharger**, à côté de l'âge des données. Un `dashboard.html` copié sur un site n'a ni ce lien ni
le rechargement. Le premier calcul en arrière-plan crée `~/.conso-tokens` et le fichier du tableau de bord, sans rien
ouvrir. Dans Claude, une
réponse arrivée pendant l'attente est rattrapée par la minuterie d'une minute. Antigravity n'a pas cette minuterie :
sa dernière réponse peut manquer jusqu'à la suivante. Pour des chiffres exacts, cliquez sur **Tableau de bord**.

## Fonctionnement

Un plugin Claude Code en **TypeScript/JSX** (`plugin/claude/` : `register.tsx` pour les événements du moteur, `state.ts`
pour les réglages, les textes et le compte de la session, `session-cache.ts` pour le journal de session lu au démarrage,
`draw.tsx` pour l'affichage), chargé tel quel par le moteur : ni npm, ni build.

- **Données** : le mod s'abonne aux événements du moteur — `session.measure` (quotas, coût) et `turn.step` (usage du
  cache de chaque requête) — et garde les derniers chiffres dans des `atom()`.
- **Affichage** : des crochets `ui.render` sur les emplacements de l'appli — `SessionMode` (pied), `AbovePrompt` (bandeau),
  `Pane` (panneau) — renvoient du JSX avec les composants fournis par l'appli (`Box`, `Text`, `Svg` pour les jauges).
  Dans le terminal, pas de `Svg` : le même contenu sort en texte.
- **Logique pure** (rythme, seuils, textes) dans `plugin/core/`, un fichier par sujet, partagée avec le plugin Antigravity et testée à part.

## Tests

```sh
npm test
claude plugin validate ./plugin
npm run test:claude
agy plugin validate plugin --strict
npm --prefix plugin/dashboard test
```

`npm test` lance les tests de la logique partagée et ceux du plugin Antigravity, tous les `test/sonar/*.test.mjs`. `npm run test:claude`
lance `claude plugin test` sur `test/claude/sonar.test.tsx` dans une copie temporaire de `plugin/` (via `test/run-claude.mjs`), et
`npm --prefix plugin/dashboard test` lance `test/dashboard/`. Aucun fichier de test ne reste dans `plugin/`, ce qui allège le plugin
installé ; la contrepartie est que lancer `claude plugin test ./plugin` directement ne trouve aucun test — il faut passer par
`npm run test:claude` (`claude plugin validate ./plugin` continue en revanche à viser `plugin/` directement). GitHub Actions lance
les deux premières à chaque pull request et à chaque push sur `main`, et celle du tableau de bord quand il change ou qu'un fichier dont il dépend change. Pour les règles du dépôt, la CI et les releases, voir [docs/maintaining.fr.md](maintaining.fr.md).

## Plugin Antigravity

L'appli de bureau Antigravity n'offre pas d'emplacements JSX sous ou au-dessus de la zone de saisie ; le portage adapte sonar aux mécanismes natifs d'Antigravity en partageant `plugin/core/` avec le mod Claude. Les fichiers nommés ci-dessous sont dans `plugin/antigravity/`, sauf `hooks.json`, qu'Antigravity ne lit que dans `plugin/` :

- **MCP App (`bin/mcp-server.mjs` + `ui/app.js`, `ui/styles.css`)** : serveur MCP stdio en Node.js sans dépendance, exposant un seul outil visible du modèle (`sonar_open`, monté dans `aux_pane` et `global`) ainsi que trois outils réservés à l'interface (`sonar_snapshot`, `sonar_set_config`, `sonar_dashboard`) afin que le panneau s'actualise, enregistre ses réglages et ouvre le tableau de bord embarqué à zéro token. L'interface est en source simple, sans npm ni build : le serveur insère le script et la feuille de style dans une seule page HTML compatible CSP à chaque ouverture du panneau, et le script parle lui-même le protocole MCP Apps. Le numéro de version vient du seul `plugin/.antigravity-plugin/plugin.json`.
- **Ce que lit le modèle** : la fiche de `sonar_open` et l'en-tête du skill `/sonar`, environ 700 caractères en tout (180 tokens selon une estimation ; ce qu'Antigravity envoie vraiment n'a pas été mesuré). La liste des commandes est dans le corps du skill, lu seulement quand il sert, et une commande inconnue la reçoit en réponse.
- **Conversation affichée** : Antigravity ne dit pas au panneau quelle conversation est ouverte ; la liste commence donc par **Auto**, qui indique celle qu'il suit. Auto prend la dernière conversation que vous avez regardée dans Antigravity Desktop, sauf les archivées, et se met à jour en 10 secondes environ tant que le panneau est visible. La date vient des fichiers `annotations` d'Antigravity, un format non documenté : sonar en lit la date et l'indication d'archivage, ne garde ni n'affiche jamais le titre rangé à côté, et se rabat sans date sur la dernière conversation Desktop écrite, sous-agents exclus, puis sur le terminal. Une conversation choisie à la main reste affichée jusqu'à ce que vous repreniez Auto, tapiez `/sonar` dans Desktop ou rouvriez le panneau. Sous Auto viennent les 8 dernières conversations Desktop que sonar a vues tourner, puis les 3 dernières du terminal, où rien ne distingue un `agy -p` d'une session interactive. Tapé comme commande, `/sonar` répond pour la conversation du dossier courant, ou pour la plus récente quand Desktop et le terminal y travaillent tous les deux.
- **Réglages et messages** : chaque réglage est enregistré dès que vous quittez son champ. Les chiffres au-dessus continuent de se mettre à jour sans toucher au champ que vous remplissez, et une valeur refusée laisse la place à celle enregistrée, avec la raison en haut. Ce message, comme la réponse à une commande `/sonar`, reste une minute, ou jusqu'à ce que vous actualisiez, changiez un réglage ou de conversation, ou ouvriez ou fermiez Réglages. Activer le bandeau réaffiche aussi une ligne d'état masquée par `/sonar masquer`. **Cartes affichées** propose deux cases, cochées par défaut : **Autres groupes de quotas** (les cartes des groupes que le modèle actif n'utilise pas, qui restent tant que le modèle est inconnu ou que son propre groupe n'est pas mesuré) et **Historique des quotas** (le graphique, tracé à partir de deux relevés journalisés, donc seulement avec `quotaLog` activé). Elles ne changent que l'affichage du panneau : tous les groupes restent mesurés, et journalisés si `quotaLog` est activé.
- **Sources de données (zéro token)** :
  - **Quotas** : lus via `agy usage --json` (cache 60 s ; `agy` est cherché dans ses dossiers d'installation habituels, puis dans le `PATH`, et la variable d'environnement `SONAR_AGY_BIN` en désigne un autre : sous Windows un `.exe`, pas un `.cmd` ni un `.bat`), et directement depuis `stdin` de la `statusLine` du CLI `agy` : le panneau complète sa propre mesure avec les chiffres plus récents du CLI, fenêtre par fenêtre, donc une ligne d'état qui ne couvre que certains groupes ne masque rien ; si `agy usage` échoue, il montre les derniers chiffres du CLI. Une fenêtre jamais entamée dont `reset_time` vaut l'époque Unix 0 s'affiche à `0 %` sans faux « remis à zéro ». Une fenêtre sans `remaining_fraction` mais dont `reset_time` est encore à venir (Proto3 omet `0.0`) est épuisée et s'affiche à `100 %`. Les groupes Gemini et Claude/GPT sont tous deux lus ; le groupe du modèle actif pilote les jauges principales. Pendant l'utilisation d'un quota, `agy usage` répond tour à tour depuis deux compteurs distants de moins d'un point (92,86, 92,2, 92,86…) : dans la même fenêtre, une baisse de moins de 2 points entre deux mesures garde le chiffre précédent, une plus grande s'affiche aussitôt. Avec `quotaLog` activé, chaque groupe est journalisé dans `quota-log.jsonl` (par défaut `~/.gemini/sonar/quota-log.jsonl`, compatible `conso-tokens`) : chaque ligne porte `source: "antigravity"` et son `pool` (`gemini`, `3p`…), pour que deux groupes ne se mêlent jamais dans une même série hebdomadaire. `quotaLogPath` doit être absolu ou commencer par `~/`, et finir par `.jsonl` ; tout autre chemin (relatif, réseau, autre extension) est refusé, et le chemin par défaut sert si `config.json` en contient déjà un. Un fichier existant qui n'est pas un journal de quotas n'est jamais modifié.
  - **Ce que dit une ligne du journal** : `ts` est l'heure d'une vraie mesure (`agy usage --json`), lancée par le panneau ouvert, une nouvelle conversation, la fin d'un tour ou la `statusLine` du CLI (celle-ci au plus une fois par minute). Les chiffres propres à la ligne d'état ne sont pas journalisés, car `agy` ne dit pas quand ils ont été mesurés. Un groupe reçoit une ligne quand ses chiffres changent. Sinon, il reçoit la même ligne avec `"presence": true`, toutes les 15 minutes au plus tant que sonar mesure : elle prouve seulement que quelqu'un regardait, ce n'est pas un nouveau relevé. À cause des deux compteurs ci-dessus, une hausse peut être trop grande d'un point au plus, une seule fois : le chiffre reste ensuite stable jusqu'à ce que l'usage le rattrape. Pour la même raison, une remise à zéro sous 2 points d'usage qui garde la même date de remise ne se voit pas. Au-delà de 3 Mio, le journal est archivé à côté et le nouveau commence par les derniers chiffres de chaque groupe ; le tableau de bord lit aussi ces archives, de la plus ancienne à la plus récente, en dédoublonnant les lignes de base reprises à la rotation.
  - **Cache et jetons** : lus dans le `transcript.jsonl` local d'Antigravity (les entrées `PLANNER_RESPONSE` contiennent `input_tokens` hors cache, `cache_read_tokens`, `output_tokens`, `model` et `created_at`). Une compaction (étape `CHECKPOINT`) réinitialise l'état du cache. Sa durée peut être forcée par `/sonar ttl 5m` ou `1h`. En `auto`, elle est déduite pour Claude (`5m` / `1h`) des pauses de toute la session sur le même modèle. Elle ne l'est jamais pour Gemini, dont le cache n'a pas de durée fixe : il s'affiche **chaud** pendant 5 minutes, puis **incertain**, avec la plus longue pause après laquelle cette session l'a encore relu (`déjà relu après 25 min`), et **froid** au bout de 3 heures. Au-delà de 16 Mio, seule la fin d'un transcript est lue : jetons, tours et coût estimé portent alors un `≥`.
  - **Dernier défaut de cache** : quand un prompt d'au moins 10 000 jetons est suivi d'un tour qui en relit moins de la moitié dans le cache, le panneau garde une ligne pour le dernier défaut de la session : son heure, sa cause et les jetons qui n'ont pas été servis par le cache (par exemple `dernier défaut de cache 14:32 · inexpliqué · 272.0k hors cache`). La cause est la première que le transcript prouve : **compaction** (une étape `CHECKPOINT` entre les deux), **changement de modèle**, **cache expiré** (l'intervalle dépasse la durée forcée ou déduite du modèle en défaut ; tant que la durée est inconnue, seul un intervalle de plus d'une heure compte ; avec Gemini, un intervalle de plus de 5 minutes et plus long que toute pause à laquelle son cache a survécu dans la session), sinon **inexpliqué**. Le transcript ne permet pas de distinguer un préfixe système modifié d'une éviction côté serveur : les deux s'affichent comme inexpliqués. La ligne est masquée avec le segment `cache`.
  - **Git** : `git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --branch` (délai 3 s, cache 5 s). Le panneau ne la lance que dans un dossier ouvert comme espace de travail dans Antigravity : tout autre `cwd` passé à `sonar_open` n'est jamais lu, car la configuration d'un dépôt peut lancer des programmes. La `statusLine` du CLI utilise le dossier indiqué par `agy`.
  - **Coût** : reprend `cost.total_usd` lorsqu'il est fourni par la `statusLine` d'`agy`, sinon une estimation locale au prix catalogue public, qui n'est pas ce que facture un abonnement. Seules les versions exactes et publiées ont un prix : Claude Opus et Sonnet 4 à 5.6, Haiku 4.5 et 5.5, Gemini 4 Carbon, Neon et Hydrogen, Gemini Helium, et Gemini 2.5. Toute autre version ou variante (comme `gemini-4-hydrogen-tiered-high`) n'en a pas, plutôt qu'un prix deviné : seule, elle n'affiche aucun coût ; à côté de modèles connus, le coût porte un `≥`. `modelPricing` dans `config.json` fixe vos propres prix, par nom exact de modèle. À partir du 12 janvier 2027, Google facture l'écriture du cache de Gemini 4 à 1,25 fois le prix d'entrée ; le transcript ne la note pas, l'estimation sera donc un peu basse (au plus 10 % sur une session mesurée typique, 24 % sur la pire).
- **Hooks de cycle de vie (`hooks.json` + `bin/hook.mjs`)** : `SessionStart` et `Stop` enregistrent la session active (`conversationId`, `transcriptPath`, `cwd`, `modelName`) pour que le panneau connaisse le dossier de chaque conversation et liste les récentes. Aucun hook par outil : les étapes d'un agent ne paient pas de démarrage de Node en plus. `Stop` lance aussi la mise à jour du tableau de bord en arrière-plan. Avec `quotaLog` activé, ils lancent aussi une mesure des quotas en arrière-plan et ajoutent `{ ts, source, app, conversationId, cwd, transcriptPath }` à `~/.gemini/sonar/sessions-index.jsonl` (une fois par dossier de conversation, jamais le contenu des échanges) pour que `conso-tokens` rattache les sessions Antigravity à leurs projets.
- **Ligne d'état CLI (`bin/statusline.mjs`)** : lit le JSON envoyé sur `stdin` par `agy` et affiche sonar en couleurs ANSI. Les noms affichés envoyés par `agy` (avec leur champ `effort` séparé) sont normalisés avant de vérifier si le cache correspond au dernier modèle du transcript. Dans le CLI `agy`, les commandes slash de plugin prennent le préfixe `/sonar:sonar` (par exemple `/sonar:sonar langue fr`). Sous Windows, `agy` lance la ligne d'état avec `cmd /c`, où le `~` placé après `node` n'est pas remplacé par votre dossier utilisateur : la [partie sur son installation](#ligne-détat-du-cli-antigravity) donne une commande à part. Elle partage réglages et relevés de quotas avec l'appli de bureau.
- **Dossier de données** : Desktop et le CLI partagent `~/.gemini/sonar` (réglages, sessions, caches, `quota-log.jsonl`, `sessions-index.jsonl`). La version 0.10.0 gardait réglages et sessions dans un dossier `plugin_data/sonar` par application : ils sont repris une seule fois, au premier lancement de la nouvelle version, et les anciens dossiers restent tels quels. Les processus passent chacun leur tour grâce à un fichier `.lock` ; celui qui ne l'obtient pas n'écrit rien. Les relevés sont réécrits au rafraîchissement suivant ; un réglage non enregistré est signalé.

## Ancienne extension Windows et macOS

**L'extension sonar pour Windows et macOS n'existe plus** (retirée avec le mod 0.7.0) : depuis la version 6.28899 de
Claude Desktop (novembre 2026), l'appli ne charge plus d'extension par `REACT_PROFILE`. Pour la retirer d'une machine où
elle était installée, téléchargez le dépôt à son dernier état ([commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb)) et lancez
`windows\desinstaller.cmd` (Windows) ou `sh mac/installer.sh desinstaller` (macOS).

## Captures du README

Les images de `docs/` (sauf `docs/dashboard/`) sont des rendus reconstitués, pas des captures d'écran : `docs/captures/captures.html` redessine
le bandeau, le pied, les états d'une barre et le panneau avec les mêmes couleurs et proportions que le mod
(`gaugeSvg` dans `plugin/claude/draw.tsx`). Une vue par ancre (`#bandeau-fr`, `#pied-en`, `#barres-fr`,
`#panneau-en`…), capturée par Edge sans fenêtre, par exemple :

```powershell
& 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=763,142 --screenshot="$PWD\docs\bandeau.png" "file:///$(($PWD -replace '\\','/'))/docs/captures/captures.html#bandeau-fr"
```

Tailles : bandeau 763×142, pied 763×78, barres 763×112, panneau 520×441. Après un changement de dessin dans le mod,
reporter les couleurs ou les proportions dans `captures.html`, puis refaire les huit images (`.png` en français,
`.en.png` en anglais).

Le panneau Antigravity (`panneau-antigravity.png`, `panneau-antigravity.en.png`) vient de son vrai code
(`plugin/antigravity/ui/`), nourri de chiffres d'exemple. Le script écrit une page, qu'Edge photographie (640×567, échelle 1,5).
À refaire dans les deux langues après un changement du panneau. En français (pour l'anglais, `en` et `panneau-antigravity.en.png`) :

```powershell
node docs/captures/antigravity.mjs fr "$env:TEMP\panneau.html"
& 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' --headless --disable-gpu --hide-scrollbars --virtual-time-budget=3000 --force-device-scale-factor=1.5 --window-size=640,567 --screenshot="$PWD\docs\panneau-antigravity.png" "file:///$(($env:TEMP -replace '\\','/'))/panneau.html"
```
