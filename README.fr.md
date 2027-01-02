# sonar

*[English version](README.md)*

**Vos limites Claude et Antigravity d'un coup d'œil, sans quitter votre conversation.**

Comme le sonar d'un navire, il sonde en continu ce qui vous entoure, pour ne jamais toucher le fond par surprise.

![Bandeau : limite 5 h en rouge, semaine en vert, cache chaud en orange sanguin ; au pied, le coût](docs/bandeau.png)

- ⏱️ **Vos limites** : où vous en êtes sur 5 heures et sur la semaine, et si vous allez trop vite pour tenir.
- 🔥 **Votre cache** : encore chaud, ou déjà froid (le prochain message coûtera plus cher).
- 💰 **Le coût** de la session, au prix catalogue, et votre **branche git**.
- 🔒 **Discret** : ni télémétrie, ni compte à créer. Dans Claude, il ne consomme aucun token
  ([et dans Antigravity ?](#questions-fréquentes)).

**[Installer dans Claude](#installer-dans-claude)** · **[Installer dans Antigravity](#installer-dans-antigravity)** ·
**[Commandes](#commandes)** · **[Questions fréquentes](#questions-fréquentes)**

## Ce que vous voyez

### Lire une barre

Chaque barre est une course entre **votre consommation** et **le temps qui passe**. Le **bleu** est le chemin fait
ensemble ; ensuite, la couleur dit qui mène.

![États d'une barre : vert, orange, rouge, puis cache bientôt froid en bleu](docs/barres.png)

| Couleur | Ce que ça veut dire |
|---|---|
| 🟢 vert | vous avez de la marge |
| 🟠 orange | vous allez un peu trop vite, ou 70 % de la limite sont atteints |
| 🔴 rouge | vous allez beaucoup trop vite : la limite arrive bien avant la remise à zéro, ou 90 % sont atteints |

La barre du **cache**, elle, se vide avec le temps qu'il lui reste. Elle passe au bleu juste avant de refroidir : envoyer
un message à ce moment-là évite de payer plus cher.

### Dans Claude

| Où | Quoi |
|---|---|
| **Le pied**, sous la saisie | l'état du cache (🔥 chaud, ❔ incertain, ❄️ froid) et le coût ; dans le terminal, la branche aussi |
| **Le bandeau**, avec `/sonar bandeau` | au-dessus de la saisie, une barre par limite et une pour le cache (qui quitte alors le pied) |
| **Le panneau**, avec `/sonar` | tout le détail : remises à zéro, budget par jour, fichiers modifiés, tableau de bord |

<img src="docs/panneau.png" alt="Panneau /sonar : limites, cache, branche, coût et historique des quotas" width="480">

### Dans Antigravity

Un panneau à côté de la conversation, qui suit vos deux groupes de limites : Gemini d'un côté, Claude et GPT de l'autre.
L'**Antigravity CLI** (`agy`) peut aussi afficher sonar sous l'invite, avec
[un réglage à copier](docs/details.fr.md#ligne-détat-du-cli-antigravity).

<img src="docs/panneau-antigravity.png" alt="Panneau Sonar dans Antigravity : limites, cache, dépôt et session, historique des quotas" width="600">

<sub>Images reconstituées, chiffres d'exemple.</sub>

<a name="installer"></a>

## Installer dans Claude

Dans un terminal, une ligne après l'autre :

```sh
claude plugin marketplace add Gh0st113/sonar
```
```sh
claude plugin install sonar@sonar-mods
```

Puis ouvrez une nouvelle session dans Claude Desktop (onglet **Code**), ou lancez `claude` dans le terminal. Dans une
session déjà ouverte, tapez `/reload-plugins`. Les chiffres arrivent avec la première réponse.

<details>
<summary>Jamais ouvert de terminal, ou « claude » ou « git » introuvable ? Pas à pas</summary>

**1. Ouvrir un terminal.** Windows : touche Windows, tapez `PowerShell`, puis Entrée. macOS : Cmd + Espace, tapez
`Terminal`, puis Entrée. Linux : votre terminal habituel.

**2. Installer la commande `claude`**, si `claude --version` n'affiche pas de numéro. Claude Desktop ne l'ajoute pas au
terminal.

- Windows :
  ```powershell
  irm https://claude.ai/install.ps1 | iex
  ```
- macOS et Linux :
  ```sh
  curl -fsSL https://claude.ai/install.sh | bash
  ```

Rien ne s'affiche pendant le téléchargement : patientez jusqu'au retour de l'invite. Fermez et rouvrez ensuite le
terminal, puis vérifiez avec `claude --version`. En cas de souci :
[guide officiel](https://code.claude.com/docs/en/setup) (en anglais).

**3. Installer git**, si `git --version` n'affiche pas de numéro : [téléchargement](https://git-scm.com/downloads), puis
rouvrez le terminal. Claude s'en sert pour télécharger sonar.

**4. Installer sonar** : copiez-collez les deux lignes d'installation ci-dessus, une par une, avec Entrée après chacune.
La première ajoute le catalogue de sonar, la seconde installe le mod.
</details>

<details>
<summary>Mettre à jour ou désinstaller</summary>

Les nouvelles versions ne s'installent pas seules. Dans un terminal, tapez ces deux lignes, puis `/reload-plugins` dans
Claude :

```sh
claude plugin marketplace update sonar-mods
```
```sh
claude plugin update sonar@sonar-mods
```

Pour désinstaller, dans un terminal : `claude plugin uninstall sonar@sonar-mods`, puis `/reload-plugins` dans Claude.
</details>

## Installer dans Antigravity

Il faut [Node.js](https://nodejs.org) 22 ou plus récent, [git](https://git-scm.com/downloads) et la commande
[`agy`](https://antigravity.google/docs/cli) d'Antigravity. Dans un terminal :

```sh
agy plugin install https://github.com/Gh0st113/sonar/tree/main/plugin
```

Redémarrez Antigravity, puis ouvrez **Plug-ins** > **Sonar** dans le volet à côté de la conversation. Vous pouvez aussi
passer par son menu `+`, par la barre latérale gauche, ou taper `/sonar` dans la conversation (`/sonar:sonar` dans le CLI).

<details>
<summary>Mettre à jour, désinstaller, ligne d'état du CLI, dépannage</summary>

- **Mettre à jour** : fermez Antigravity et vos sessions `agy`, relancez la commande ci-dessus, puis rouvrez-les.
- **Désinstaller** : `agy plugin uninstall sonar`.
- **Ligne d'état du CLI** : un réglage à copier, ou à corriger si vous l'aviez fait avec la 0.11.0 ou avant, voir
  [docs/details.fr.md](docs/details.fr.md#ligne-détat-du-cli-antigravity).
- **L'installation échoue** : `node --version` doit afficher 22 ou plus, et `git --version` et `agy --version` un numéro.
</details>

## Commandes

| Tapez | Pour |
|---|---|
| `/sonar` | ouvrir le détail |
| `/sonar tableau` | ouvrir le [tableau de bord](#tableau-de-bord) dans le navigateur |
| `/sonar bandeau` / `/sonar bandeau off` | ajouter ou retirer le bandeau |
| `/sonar ttl` | dire combien de temps dure le cache |
| `/sonar ttl 5m` / `1h` / `auto` | régler cette durée (`auto` la trouve dans les réponses) |
| `/sonar masquer` / `/sonar afficher` | tout cacher / tout réafficher |

Dans Antigravity, le bandeau s'affiche seulement dans le CLI, où il faut taper `/sonar:sonar` au lieu de `/sonar`. Le
détail et ses commandes en plus : [commandes dans Antigravity](plugin/README.fr.md#commandes).

## Réglages

Langue, horloge, seuils des couleurs, éléments affichés, branches protégées, journal des limites :

- **Claude Desktop** : bouton **+** sous la saisie, **Plug-ins**, **Gérer les plug-ins**, **Sonar**, puis l'onglet
  **Paramètres**. Un texte ou un nombre jamais réglé est vide : la valeur par défaut, écrite dessous, s'applique. Les
  nouvelles sessions sur cet ordinateur prennent vos réglages.
- **Claude Code dans un terminal** : dans une session, tapez `/plugin configure sonar@sonar-mods`.
- **Antigravity** : bouton **Réglages** du panneau Sonar.

En savoir plus sur les options [dans Claude](docs/details.fr.md#options) et [dans Antigravity](docs/details.fr.md#plugin-antigravity).

## Tableau de bord

Envie de recul ? `/sonar tableau` ouvre **conso-tokens**, embarqué dans sonar : votre semaine de forfait, le coût par jour,
par dossier, par modèle et par session, et l'historique des quotas. Il demande [Node.js](https://nodejs.org) 22 ou plus récent.

| Claude Code | Google Antigravity |
|---|---|
| <img src="docs/dashboard/apercu-cockpit-fr.png" alt="Synthèse du tableau de bord Claude Code" width="400"> | <img src="docs/dashboard/apercu-antigravity-fr.png" alt="Synthèse du tableau de bord Antigravity" width="400"> |

<sub>Données simulées, pas un usage réel.</sub>

Il est 100 % local : il compte vos tokens et ne garde jamais le texte de vos échanges. Ses données restent à jour toute seule en arrière-plan tant que sonar est actif (réglages `dashboardAuto`, `dashboardEveryMin`) ; le navigateur ne s'ouvre que sur demande. Le
[guide du tableau de bord](docs/dashboard/README.fr.md) décrit tous les graphiques, les options et l'usage sans sonar.

## Questions fréquentes

<details>
<summary>Rien ne s'affiche ?</summary>

Dans Claude, c'est normal avant la première réponse : Claude Code n'a encore rien mesuré. Si rien n'apparaît après une
réponse, tapez `/reload-plugins`. Le mod fonctionne dans les sessions sur votre ordinateur, pas dans les sessions cloud.

Dans Antigravity, ouvrez **Plug-ins** > **Sonar** dans le volet à côté de la conversation. Juste après une installation ou
une mise à jour, redémarrez Antigravity.
</details>

<details>
<summary>Pourquoi un chiffre pâle, avec « ≥ » ?</summary>

Dans une nouvelle session, Claude Code ne donne vos limites qu'avec la première réponse. En attendant, sonar affiche le
dernier relevé connu, en pâle : le vrai chiffre est au moins celui-là. Une indication comme « il y a 3 h » donne son âge.
</details>

<details>
<summary>Ça coûte des tokens ?</summary>

Dans Claude : non. Sonar n'envoie rien au modèle : il lit les chiffres que Claude Code reçoit déjà et lance `git status`
sur votre ordinateur.

Dans Antigravity : afficher et actualiser les chiffres ne coûte rien, mais comme tout plugin qui apporte un outil et un
skill, sonar ajoute leur courte description à ce que lit le modèle : environ 700 caractères, soit 180 tokens selon une
estimation. Taper `/sonar` dans une conversation est un message normal pour le modèle ; le panneau s'actualise
ensuite tout seul, sans passer par le modèle.
</details>

<details>
<summary>Sur quels systèmes ?</summary>

Sonar est essayé sous Windows et macOS, et sous Linux dans le terminal, avec Claude Code et le CLI d'Antigravity. L'appli de
bureau Antigravity n'a pas encore été essayée sous Linux : [retours bienvenus](https://github.com/Gh0st113/sonar/issues).

Avec Claude Code dans le terminal, les barres sont remplacées par du texte.
</details>

<details>
<summary>Je ne vois pas la limite de 5 heures ou de la semaine.</summary>

Dans Claude, ces limites n'existent qu'avec un abonnement. Sonar n'affiche que les chiffres que Claude Code connaît :
le reste n'apparaît pas.

Dans Antigravity, elles viennent de la commande `agy` : vérifiez que `agy --version` répond dans un terminal.
</details>

## Pour aller plus loin

- [Fonctionnement complet, options et journal des limites](docs/details.fr.md)
- Ce que sonar lit et écrit [dans Claude](plugin/README.fr.md#données-et-confidentialité) et
  [dans Antigravity](plugin/README.fr.md#données-et-confidentialité-1)
- [Organisation du dépôt, tests et releases](docs/maintaining.fr.md)

## Crédits et licence

Licence : [MIT](LICENSE).

- **[UI+ for Claude](https://github.com/LukasvanUden/ui-plus-for-claude)**, de Lukas van Uden (support Windows par
  DarkstarDEV), sous licence MIT : la ligne de temps des jauges en reprend l'idée et les couleurs. Jusqu'à la 0.7.0, l'extension
  sonar pour Windows reprenait son code ; fichiers repris, licence et audit : `windows/PROVENANCE.md` au
  [commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb).
