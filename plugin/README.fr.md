# Sonar

*[English version](README.md)*

Limites d'utilisation, état du cache, coût de la session et branche git, dans **Claude Desktop** (onglet Code),
**Claude Code** dans le terminal et **Antigravity** (Desktop et CLI). Ce dossier est le plugin des deux applis.

## Claude

- **Pied** : état du cache et coût de la session sous la zone de saisie, avec la branche git dans le terminal.
- **Bandeau** (désactivé au départ) : `/sonar bandeau` ajoute une barre par limite et une pour le cache, au-dessus de la
  zone de saisie.
- **Détail** : `/sonar` ouvre un panneau avec les heures de remise à zéro, le budget par jour, le cache, la branche et le
  coût.

Il travaille avec des chiffres que Claude Code a déjà sur votre ordinateur : rien n'est envoyé au modèle. Ce qu'il lit,
lance et écrit est décrit dans [Données et confidentialité](#données-et-confidentialité).

**Exemples**

- `/sonar` : « Quand ma limite de la semaine est-elle remise à zéro, et combien puis-je utiliser par jour d'ici là ? » Le
  panneau montre les deux.
- `/sonar bandeau` : garder un œil sur les limites de 5 h et de la semaine et sur le cache pendant le travail, au-dessus de
  la zone de saisie.
- `/sonar ttl 1h` : dire à Sonar que votre cache dure une heure, au lieu de le laisser déduire cette durée.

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
  `$CLAUDE_CONFIG_DIR/projects`), pour savoir si son cache est encore chaud. Il n'ouvre aucun autre transcript. Le fichier est lu en
  mémoire, et seuls l'heure, le nombre de jetons, le modèle et la durée du cache de la dernière réponse sont gardés, jamais
  le texte de la conversation.
- **Quand ce transcript dépasse 4 Mio, manque ou est illisible** : Sonar lit la fin d'un gros transcript avec `tail`, là où
  cette commande existe. Sinon, dans Claude Desktop sous Windows, il lit la fiche que l'appli garde de la session, un
  petit fichier sous `%LOCALAPPDATA%\Claude-Data`, et n'en garde que l'heure de dernière activité.
- **Depuis les variables d'environnement** : la langue du système, le dossier personnel, celui de Claude et celui des
  données d'application locales, et les identifiants de compte, d'organisation et de session fournis par Claude Desktop,
  qui servent à trouver cette fiche.
- **Programmes lancés** : `git status` dans le dossier de la session, et `tail` dans le cas ci-dessus.
- **Ce qu'il garde**, dans le stockage local du plugin : vos choix de bandeau et de durée du cache, et les dernières limites
  vues. Quand Claude Desktop donne l'identifiant du compte, il est gardé avec elles, pour distinguer les limites de deux
  comptes.
- **Ce qu'il écrit** : rien en dehors de ce stockage au départ. Avec l'option `quotaLog`, il lit son propre journal,
  `~/.claude/sonar/quota-log.jsonl`, et y ajoute une ligne quand une limite a changé : heure, pourcentages et heures de remise
  à zéro seulement. Au-delà de 3 Mio, le fichier plein est gardé à côté du nouveau. `quotaLogPath` change l'emplacement.
  Vous pouvez supprimer ces fichiers quand vous voulez.

Sans `cache` dans l'option `segments`, ni le transcript ni la fiche ne sont lus.

## Antigravity

Rythme de vos limites (5 h et semaine), état du cache, branche git et coût de la session pour **Antigravity Desktop** et le
**CLI d'Antigravity (`agy`)**.

- **Panneau** : ouvrez **Sonar** depuis le menu `+` du panneau latéral, la barre latérale gauche, ou tapez `/sonar`. Barres
  de rythme pour les groupes Gemini et Claude/GPT, compte à rebours du cache et dernier défaut de cache, branche git,
  jetons et coût de la session, réglages. **Auto** suit la conversation ouverte dans Desktop ; vous pouvez aussi en choisir
  une autre.
- **Ligne d'état du CLI** : état du cache, coût de la session et branche git sous l'invite `agy`. `/sonar bandeau` ajoute les
  jauges : limites de 5 h et de la semaine du groupe du modèle en cours, et cache.
- **Journal des quotas** (désactivé au départ) : `/sonar journal on` écrit les changements de chaque groupe dans
  `~/.gemini/sonar/quota-log.jsonl`. À côté, `sessions-index.jsonl` reçoit l'identifiant, le dossier et le chemin du
  transcript de chaque conversation, jamais son contenu. Les deux servent à
  [conso-tokens](https://github.com/Gh0st113/conso-tokens), et le panneau trace alors l'historique des quotas.

**Installer, mettre à jour, désinstaller, ligne d'état du CLI** : voir
[Installer dans Antigravity](https://github.com/Gh0st113/sonar/blob/main/README.fr.md#installer-dans-antigravity) dans le
README principal.

**Fonctionnement, sources des données, tokens** : voir
[docs/details.fr.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.fr.md#plugin-antigravity).

### Données et confidentialité

Dans Antigravity aussi, Sonar n'a pas de télémétrie et ne fait aucune requête réseau lui-même.

- **Ce qu'il lit** : les transcripts locaux de vos conversations Antigravity (heures, nombre de jetons, modèles,
  compactions), et la date et l'état archivé de chaque conversation, pour suivre celle que vous avez ouverte. Il ne garde
  jamais le texte ni le titre.
- **Programmes lancés** : `git status`, et `agy usage`, la commande d'Antigravity, pour obtenir vos limites.
- **Ce qu'il écrit** : ses réglages, ses caches et la liste des conversations récentes (identifiant, dossier, chemin du
  transcript, modèle) dans `~/.gemini/sonar`, et au même endroit le journal des quotas décrit plus haut, si vous l'activez.

### Commandes

| Tapez | Pour |
|---|---|
| `/sonar` | ouvrir ou actualiser le panneau, avec un résumé dans la conversation |
| `/sonar bandeau` / `bandeau off` | ajouter ou retirer les jauges dans la ligne d'état du CLI |
| `/sonar ttl` | dire combien de temps dure le cache, et si cette durée est forcée |
| `/sonar ttl 5m` / `1h` / `auto` | régler la durée de vie du cache (`auto` la déduit, sauf pour Gemini) |
| `/sonar masquer` / `afficher` | cacher la ligne d'état du CLI et le petit résumé en haut du panneau / les réafficher |
| `/sonar langue auto` / `en` / `fr` | choisir la langue |
| `/sonar horloge auto` / `24h` / `12h` | choisir le format de l'heure |
| `/sonar journal on` / `off` | activer ou désactiver le journal des quotas |
| `/sonar actualiser` | mesurer de nouveau les quotas |

Les mots anglais marchent aussi : `banner`, `hide`, `show`, `lang`, `clock`, `log`, `refresh`.
