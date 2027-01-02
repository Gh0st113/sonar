# Sonar

*[English version](README.md)*

Limites d'utilisation, état du cache, coût de la session et branche git, dans **Claude Desktop** (onglet Code),
**Claude Code** dans le terminal et **Antigravity** (Desktop et CLI). Ce dossier est le plugin des deux applis.

## Claude

- **Pied** : état du cache et coût de la session sous la zone de saisie, avec la branche git dans le terminal.
- **Bandeau** (désactivé au départ) : `/sonar bandeau` ajoute une barre par limite et une pour le cache, au-dessus de la
  zone de saisie.
- **Détail** : `/sonar` ouvre un panneau avec les heures de remise à zéro, le budget par jour, le cache, la branche, le
  coût, l'historique des quotas quand le journal est actif et un bouton **Tableau de bord**.
- **Tableau de bord** : `/sonar tableau` (ou le bouton **Tableau de bord**) met à jour et ouvre dans votre navigateur le
  tableau de bord HTML autonome `conso-tokens` embarqué (Node.js 22+ requis, sans npm ni serveur local). Tant que Sonar
  est actif, ses données restent à jour toute seule en arrière-plan (réglages `dashboardAuto`, `dashboardEveryMin`) ;
  le navigateur ne s'ouvre que sur demande.

Il travaille avec des chiffres que Claude Code a déjà sur votre ordinateur : rien n'est envoyé au modèle. Ce qu'il lit,
lance et écrit est décrit dans [Données et confidentialité](#données-et-confidentialité).

**Exemples**

- `/sonar` : « Quand ma limite de la semaine est-elle remise à zéro, et combien puis-je utiliser par jour d'ici là ? » Le
  panneau montre les deux.
- `/sonar bandeau` : garder un œil sur les limites de 5 h et de la semaine et sur le cache pendant le travail, au-dessus de
  la zone de saisie.
- `/sonar ttl 1h` : dire à Sonar que votre cache dure une heure, au lieu de le laisser trouver cette durée.

```sh
claude plugin marketplace add Gh0st113/sonar
claude plugin install sonar@sonar-mods
```

**Prérequis, mise à jour, commandes** : voir le
[README principal](https://github.com/Gh0st113/sonar/blob/main/README.fr.md). **Options, sources des données** : voir
[docs/details.fr.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.fr.md).

### Données et confidentialité

Dans Claude, Sonar ne fait aucune requête réseau, n'a pas de télémétrie et ne cherche jamais de mot de passe ni de jeton
d'accès. Tout reste sur votre ordinateur.

- **Depuis Claude Code, pendant qu'il tourne** : limites d'utilisation, coût de la session, modèle, nombre de jetons et
  heure de chaque requête, identifiant et dossier de la session, et son dépôt git (racine et adresse distante, pour
  afficher son nom).
- **Depuis le transcript local de la session** : à l'ouverture d'une session, Sonar cherche le transcript de cette
  session, `<id de session>.jsonl`, dans les dossiers de projet de `~/.claude/projects` (ou de
  `$CLAUDE_CONFIG_DIR/projects`), pour savoir si son cache est encore chaud. Il n'ouvre aucun autre transcript, sauf pour le tableau de bord (voir plus bas). Le fichier est lu en
  mémoire, et seuls l'heure, le nombre de jetons, le modèle et la durée du cache de la dernière réponse sont gardés, jamais
  le texte de la conversation.
- **Quand ce transcript dépasse 4 Mio, manque ou est illisible** : Sonar lit la fin d'un gros transcript avec `tail`, là où
  cette commande existe. Sinon, dans Claude Desktop sous Windows, il lit la fiche que l'appli garde de la session, un
  petit fichier sous `%LOCALAPPDATA%\Claude-Data`, et n'en garde que l'heure de dernière activité.
- **Depuis les variables d'environnement** : la langue du système, le dossier personnel, celui de Claude et celui des
  données d'application locales, et les identifiants de compte, d'organisation et de session fournis par Claude Desktop,
  qui servent à trouver cette fiche.
- **Programmes lancés** : `git status` dans le dossier de la session, qui peut lancer les filtres réglés dans ce dépôt, et
  `tail` dans le cas ci-dessus. Après une réponse, il cherche aussi Node.js (`node --version`) et lance le script du
  tableau de bord (voir plus bas).
- **Ce qu'il garde**, dans le stockage local du plugin : vos choix de bandeau et de durée du cache, et les dernières limites
  vues. Quand Claude Desktop donne l'identifiant du compte, il est gardé avec elles, pour distinguer les limites de deux
  comptes.
- **Ce qu'il écrit** : rien en dehors de ce stockage au départ, sauf pour le tableau de bord (voir plus bas). Avec l'option `quotaLog`, il lit son propre journal,
  `~/.claude/sonar/quota-log.jsonl`, et y ajoute une ligne quand une limite a changé : heure, pourcentages et heures de remise
  à zéro seulement. Au-delà de 3 Mio, le fichier plein est gardé à côté du nouveau. `quotaLogPath` change l'emplacement.
  Vous pouvez supprimer ces fichiers quand vous voulez.
- **Quand vous lancez `/sonar tableau` (ou cliquez sur Tableau de bord)** : Sonar vérifie `node --version`, puis lance `node` sur
  son script embarqué `dashboard/cli.mjs update --sonar` (en lisant `CLAUDE_PLUGIN_ROOT`, `CONSO_TOKENS_DIR`, `CLAUDE_CONFIG_DIR`, `USERPROFILE`, `HOME`, ainsi que les variables de détection OS/Node `SystemRoot`, `ProgramFiles`, `NVM_SYMLINK`, `APPDATA`, `LOCALAPPDATA`, `OSTYPE` et `WSL_DISTRO_NAME` lorsqu'elles sont définies). Cette exécution à la demande parcourt les transcripts locaux de `~/.claude/projects` (ou
  `$CLAUDE_CONFIG_DIR/projects`) — ainsi que ceux d'Antigravity et sa base SQLite locale `conversation_summaries.db` quand
  des journaux Antigravity sont présents ou activés, avec le journal de quotas du plugin Sonar pour Antigravity et, dans le
  `config.json` de ce plugin, l'emplacement de ce journal — en ne gardant que les horodatages, modèles, noms de dossiers et
  compteurs de jetons (jamais le texte des échanges), écrit les tables agrégées, les archives de compteurs et le fichier
  autonome `dashboard.html` dans `~/.conso-tokens` (ou `$CONSO_TOKENS_DIR`), puis ouvre `dashboard.html` dans votre
  navigateur par défaut (`rundll32`, `open` ou `xdg-open`), sans aucune requête réseau.
- **Tant que Sonar est actif**, depuis l'une ou l'autre appli : à la fin d'une réponse, Sonar relance le même script en
  arrière-plan (`update --sonar --auto`), au plus toutes les `dashboardEveryMin` minutes (3 par défaut ; le réglage
  `dashboardAuto` le désactive), sans ouvrir le navigateur — même avant la première ouverture du tableau de bord, le
  premier calcul créant `~/.conso-tokens` : mêmes lectures, mêmes fichiers, aucune requête réseau. Le calcul attend
  quelques secondes que les journaux de la réponse soient écrits, et un calcul qui ne trouve rien de nouveau ne
  réécrit rien. Quand vous revenez sur la page, et toutes les 30 secondes quand elle est visible sans être utilisée,
  elle lit la date dans `dashboard-date.js`, à côté d'elle, et se recharge si les chiffres sont plus récents. Dans le
  même dossier, `sonar-refresh.json` garde l'heure de la dernière ouverture et du dernier calcul, ainsi que les dossiers
  et emplacements de journaux donnés par chaque appli.

Sans `cache` dans l'option `segments`, ni le transcript de session ni la fiche ne sont lus à l'ouverture (seuls les calculs du tableau de bord décrits ci-dessus parcourent les transcripts).

## Antigravity

Rythme de vos limites (5 h et semaine), état du cache, branche git et coût de la session pour **Antigravity Desktop** et le
**CLI d'Antigravity (`agy`)**.

- **Panneau** : ouvrez **Plug-ins** > **Sonar** dans le volet à côté de la conversation, ou passez par son menu `+`, par la
  barre latérale gauche, ou tapez `/sonar`. Barres
  de rythme pour les groupes Gemini et Claude/GPT, compte à rebours du cache et dernier défaut de cache, branche git,
  jetons et coût de la session, réglages. **Auto** suit la conversation ouverte dans Desktop ; vous pouvez aussi en choisir
  une autre.
- **Ligne d'état du CLI** : état du cache, coût de la session et branche git sous l'invite `agy`. `/sonar bandeau` ajoute les
  jauges : limites de 5 h et de la semaine du groupe du modèle en cours, et cache.
- **Journal des quotas** (désactivé au départ) : `/sonar journal on` écrit les changements de chaque groupe dans
  `~/.gemini/sonar/quota-log.jsonl`. À côté, `sessions-index.jsonl` reçoit l'identifiant, le dossier et le chemin du
  transcript de chaque conversation, jamais son contenu. Les deux servent au tableau de bord
  [conso-tokens](https://github.com/Gh0st113/sonar/blob/main/docs/dashboard/README.fr.md) embarqué (`/sonar tableau` ou le bouton **Tableau de bord**), et le panneau trace alors l'historique des quotas.

**Installer, mettre à jour, désinstaller, ligne d'état du CLI** : voir
[Installer dans Antigravity](https://github.com/Gh0st113/sonar/blob/main/README.fr.md#installer-dans-antigravity) dans le
README principal.

**Fonctionnement, sources des données, tokens** : voir
[docs/details.fr.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.fr.md#plugin-antigravity).

### Données et confidentialité

Dans Antigravity aussi, Sonar n'a pas de télémétrie et n'ouvre aucune connexion réseau lui-même. Il lance `agy usage`, la
commande d'Antigravity, qui peut aller en ligne.

- **Ce que le modèle reçoit** : la courte description de l'outil et du skill `/sonar`, puis, à chaque appel de l'outil (quand
  vous tapez `/sonar`), sa réponse : limites, état du cache, branche git, nombre de jetons, coût estimé, réglages de Sonar,
  dernières lignes et emplacement du journal des quotas s'il est activé, et pour la conversation en cours et jusqu'à 11 récentes,
  l'identifiant, le nom du dossier, le modèle et l'heure. Jamais le texte ni le titre d'une conversation. Le panneau
  s'actualise sans le modèle. Le modèle peut aussi changer un réglage par cet outil, comme les commandes `/sonar`.
- **Ce qu'il lit** : les transcripts locaux de vos conversations Antigravity, et les petits fichiers où Antigravity Desktop
  note quand vous avez regardé chacune pour la dernière fois. Ces fichiers sont lus en mémoire : heures, nombre de jetons,
  modèles, compactions et état archivé sont utilisés, le texte et le titre ne sont pas gardés. Il lit aussi ce
  qu'Antigravity donne à ses hooks et à sa ligne d'état (dossier, modèle, limites, coût, identifiants), et ses propres
  fichiers.
- **Programmes lancés** : `git` (`status`, la racine et l'adresse distante, pour afficher le nom du dépôt ; l'adresse n'est
  pas gardée ; `status` peut lancer les filtres réglés dans le dépôt) et `agy usage --json`. Antigravity lance les scripts de Sonar avec Node.js ; avec le journal des quotas activé,
  ils en lancent un de plus en arrière-plan pour mesurer les limites. À la fin d'un tour, ils lancent aussi le script du
  tableau de bord (voir plus bas). Ces programmes héritent de vos variables
  d'environnement ; pour `agy usage`, Sonar désactive la mise à jour automatique d'`agy`.
- **Depuis les variables d'environnement** : la langue du système, la préférence de couleur, le dossier personnel et celui
  des données d'application locales, et `SONAR_DATA_DIR` et `SONAR_AGY_BIN` si vous les définissez.
- **Ce qu'il écrit**, dans `~/.gemini/sonar` : ses réglages, les dernières limites et le dernier coût de session, l'état des
  dossiers git récents, et jusqu'à 50 conversations récentes (identifiant, dossiers, chemin du transcript, modèle, heure).
  Avec le journal des quotas activé, aussi les deux fichiers décrits plus haut ; `quotaLogPath` peut placer le journal
  ailleurs, et au-delà de 3 Mio le fichier plein est gardé à côté du nouveau.
- **Anciennes versions** : la première fois, il copie les réglages et la liste de conversations que les versions jusqu'à la
  0.10.0 gardaient dans `~/.gemini/<appli>/plugin_data/sonar`, et laisse ces dossiers tels quels.
- **Quand vous lancez `/sonar tableau` (ou cliquez sur Tableau de bord)** : Sonar lance `node` sur son script embarqué
  `dashboard/cli.mjs update --sonar`, lit vos transcripts locaux Claude Code (`~/.claude/projects` ou `$CLAUDE_CONFIG_DIR/projects`)
  et Antigravity ainsi que l'index SQLite local `conversation_summaries.db` d'Antigravity et les journaux de quotas de Sonar :
  celui d'Antigravity là où `config.json` le place, et celui de Claude à son emplacement habituel — ou au `quotaLogPath` (lu par `/sonar tableau` même quand `quotaLog` est coupé) ou au `CLAUDE_CONFIG_DIR` mémorisé dans `sonar-refresh.json` après une première ouverture depuis Claude (horodatages, modèles, noms de dossiers et compteurs de jetons uniquement, jamais le texte des échanges), écrit les tables
  agrégées, archives et `dashboard.html` dans `~/.conso-tokens` (ou `$CONSO_TOKENS_DIR`), puis ouvre `dashboard.html` dans
  votre navigateur par défaut (`rundll32`, `open` ou `xdg-open`), sans requête réseau.
- **Tant que Sonar est actif**, depuis l'une ou l'autre appli : à la fin de chaque tour, Sonar relance le même script en
  arrière-plan (`update --sonar --auto`), au plus toutes les `dashboardEveryMin` minutes (3 par défaut), comme décrit
  plus haut pour Claude. La dernière réponse d'une conversation peut manquer jusqu'à la suivante : cliquez sur
  **Tableau de bord** pour des chiffres exacts.

### Commandes

| Tapez | Pour |
|---|---|
| `/sonar` | ouvrir ou actualiser le panneau, avec un résumé dans la conversation |
| `/sonar tableau` | mettre à jour et ouvrir le tableau de bord autonome embarqué dans le navigateur |
| `/sonar bandeau` / `bandeau off` | ajouter ou retirer les jauges dans la ligne d'état du CLI |
| `/sonar ttl` | dire combien de temps dure le cache, et si cette durée est forcée |
| `/sonar ttl 5m` / `1h` / `auto` | régler la durée de vie du cache (`auto` la déduit, sauf pour Gemini) |
| `/sonar masquer` / `afficher` | cacher la ligne d'état du CLI et le petit résumé en haut du panneau / les réafficher |
| `/sonar langue auto` / `en` / `fr` | choisir la langue |
| `/sonar horloge auto` / `24h` / `12h` | choisir le format de l'heure |
| `/sonar journal on` / `off` | activer ou désactiver le journal des quotas |
| `/sonar actualiser` | mesurer de nouveau les quotas |

Les mots anglais marchent aussi : `dashboard`, `banner`, `hide`, `show`, `lang`, `clock`, `log`, `refresh`.

Dans le CLI `agy`, les commandes slash de plugin prennent le préfixe `/sonar:sonar` (par exemple `/sonar:sonar langue fr`).
