# Sonar

*[English version](README.md)*

Limites d'utilisation, état du cache, coût de la session et branche git, dans **Claude Desktop** (onglet Code),
**Claude Code** dans le terminal et **Antigravity** (Desktop et CLI). Ce dossier est le plugin des deux applis.

## Claude

- **Pied** : état du cache et coût de la session sous la zone de saisie, avec la branche git dans le terminal.
- **Bandeau** (désactivé au départ) : `/sonar bandeau` ajoute une barre par limite et une pour le cache, au-dessus de la
  zone de saisie.
- **Détail** : `/sonar` ouvre un panneau avec les heures de remise à zéro, le budget par jour, le cache, la branche, le
  coût et un bouton **Tableau de bord**.
- **Tableau de bord** : `/sonar tableau` (ou le bouton **Tableau de bord**) met à jour et ouvre dans votre navigateur le
  tableau de bord HTML autonome `conso-tokens` embarqué (Node.js 22+ requis, sans npm ni serveur local).

Il lit des chiffres que Claude Code a déjà et lance `git status` : rien n'est envoyé au modèle.

```sh
claude plugin marketplace add Gh0st113/sonar
claude plugin install sonar@sonar-mods
```

**Prérequis, mise à jour, commandes** : voir le
[README principal](https://github.com/Gh0st113/sonar/blob/main/README.fr.md). **Options, sources des données** : voir
[docs/details.fr.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.fr.md).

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
  transcript de chaque conversation, jamais son contenu. Les deux servent au tableau de bord
  [conso-tokens](dashboard/README.fr.md) embarqué (`/sonar tableau` ou le bouton **Tableau de bord**), et le panneau trace alors l'historique des quotas.

**Installer, mettre à jour, désinstaller, ligne d'état du CLI** : voir
[Installer dans Antigravity](https://github.com/Gh0st113/sonar/blob/main/README.fr.md#installer-dans-antigravity) dans le
README principal.

**Fonctionnement, sources des données, tokens** : voir
[docs/details.fr.md](https://github.com/Gh0st113/sonar/blob/main/docs/details.fr.md#plugin-antigravity).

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
