# sonar

*[English version](README.md)*

**Vos limites Claude d'un coup d'œil, dans Claude Desktop.** Sonar affiche où vous en êtes :
limite de 5 heures, semaine, cache, coût de la session et branche git. Il ne consomme **aucun token** : il lit des
chiffres que Claude Code connaît déjà.

![Bandeau : limite 5 h en rouge, semaine en vert, cache chaud en orange sanguin ; au pied, le coût](docs/bandeau.png)

*Rendu reconstitué à partir du dessin du mod.*

## Installer

Il suffit de taper quelques commandes, une seule fois, dans un terminal. Aucune connaissance en programmation n'est
nécessaire : copiez-collez les lignes une par une et appuyez sur Entrée après chacune.

**1. Ouvrir un terminal.**
- Windows : appuyez sur la touche Windows, tapez `PowerShell`, puis Entrée.
- macOS : appuyez sur Cmd + Espace, tapez `Terminal`, puis Entrée.
- Linux : ouvrez votre terminal habituel.

**2. Installer la commande `claude`.** Claude Desktop ne l'ajoute pas au terminal. Tapez d'abord `claude --version` :
si un numéro de version s'affiche, passez à l'étape 3. Sinon, installez-la :

- Windows :
  ```powershell
  irm https://claude.ai/install.ps1 | iex
  ```
- macOS et Linux :
  ```sh
  curl -fsSL https://claude.ai/install.sh | bash
  ```

L'installation n'affiche rien pendant le téléchargement : patientez jusqu'au retour de l'invite. Fermez ensuite le
terminal et rouvrez-en un, pour qu'il trouve la nouvelle commande, puis vérifiez avec `claude --version`. En cas de
souci : [guide d'installation officiel](https://code.claude.com/docs/en/setup) (en anglais).

**3. Installer sonar.** La première ligne ajoute le catalogue de sonar, la seconde installe le mod :

```sh
claude plugin marketplace add Gh0st113/sonar
```
```sh
claude plugin install sonar@sonar-mods
```

**4. L'afficher.** Dans Claude Desktop (onglet **Code**), tapez `/reload-plugins` dans une session ouverte, ou ouvrez une
nouvelle session. Sans Claude Desktop (sous Linux, par exemple), lancez `claude` dans le terminal. Les chiffres
apparaissent après la première réponse de Claude.

**Mettre à jour** (les nouvelles versions ne s'installent pas seules) : dans un terminal, tapez ces deux lignes, puis
`/reload-plugins` dans Claude.

```sh
claude plugin marketplace update sonar-mods
```
```sh
claude plugin update sonar@sonar-mods
```

**Désinstaller** : `claude plugin uninstall sonar@sonar-mods`.

## Antigravity (appli de bureau et CLI)

Sonar existe aussi en plugin natif **Antigravity** dans [`plugin/`](plugin/README.fr.md#antigravity), avec la même logique de rythme, de cache et de git. Afficher et actualiser les chiffres ne consomme aucun token ; la présence du plugin ajoute un court texte fixe à ce que lit le modèle (voir les [questions fréquentes](#questions-fréquentes)) :

- **Antigravity Desktop** : embarque une **MCP App** (**panneau latéral** via le menu `+` et **barre latérale globale**) affichant les jauges SVG pour les groupes de quotas Gemini et Claude/GPT, le compte à rebours du cache et le dernier défaut de cache (avec sa cause) lus dans `transcript.jsonl`, la branche git, les jetons/coût de session, la commande `/sonar` et les hooks de cycle de vie (`hooks.json`).
- **Antigravity CLI (`agy`)** : fournit un script `statusLine` (`plugin/antigravity/bin/statusline.mjs`) qui affiche sonar en couleurs dans la ligne d'état du CLI (avec, en option, un bandeau de jauges sur une ligne), directement sous l'invite `agy`.

### Installer dans Antigravity

**1. Vérifier ce qu'il lui faut.** Dans un terminal, chacune de ces trois lignes doit afficher un numéro de version :
[Node.js](https://nodejs.org) 22 ou plus récent, git, et la commande `agy` d'Antigravity.

```sh
node --version
```
```sh
git --version
```
```sh
agy --version
```

**2. Installer sonar.**

```sh
agy plugin install https://github.com/Gh0st113/sonar/tree/main/plugin
```

Jusqu'à la 0.11.0, cette adresse finissait par `/antigravity` : celle-là ne marche plus.

**3. L'afficher.** Ouvrez **Sonar** depuis le menu `+` du panneau latéral, la barre latérale gauche, ou tapez `/sonar` (`/sonar:sonar` dans le CLI `agy`).

**4. Ligne d'état dans le CLI (facultatif).** Ouvrez `.gemini/antigravity-cli/settings.json`, dans votre dossier utilisateur,
avec un éditeur de texte.
- Si le fichier n'existe pas, créez-le et collez tout le bloc de votre système.
- S'il contient déjà des réglages, gardez-les : copiez seulement la partie `"statusLine": { … }` à l'intérieur des accolades
  existantes, séparée de ses voisines par une virgule.
- S'il a déjà un `statusLine`, remplacez-le. Sous Windows, la commande donnée ici jusqu'à la 0.10.1 ne marchait pas.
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

**Mettre à jour** : relancez la commande de l'étape 2, elle remplace la copie installée, puis redémarrez Antigravity : d'ici
là, une fenêtre ou une session `agy` ouverte peut encore chercher les anciens fichiers. Sonar ne réécrit pas automatiquement
`.gemini/antigravity-cli/settings.json` : utilisez la migration ci-dessus si votre commande nomme encore `sonar/bin/`.
**Désinstaller** : `agy plugin uninstall sonar`.

## Ce que vous voyez

### Le pied, toujours là

![Pied : cache chaud et coût de la session](docs/pied.png)

Sous la zone de saisie, à droite, devant le nom du modèle :
- 🔥 le cache est **chaud**, ❔ **incertain** (entre 5 min et 1 h tant que sa durée est inconnue), ❄️ **froid** (le
  prochain message coûtera plus cher) ; quand `/sonar bandeau` est actif, le cache passe dans le bandeau ;
- le **coût** de la session, au prix catalogue ;
- dans le terminal, la **branche** git. Claude Desktop la montre déjà à gauche de la même barre, sonar ne l'y répète donc
  pas : `/sonar` la donne toujours, en orange si elle est protégée (`main`, `master`…).

### Le bandeau, en option

Tapez `/sonar bandeau` pour afficher au-dessus de la saisie une barre par limite et une pour le cache.

Chaque barre est une course entre **votre consommation** et **le temps qui passe** dans la fenêtre (5 heures ou la
semaine). Le **bleu** est le chemin que les deux ont déjà fait ensemble. Ensuite, la couleur dit qui mène :

![États d'une barre : vert, orange, rouge, puis cache bientôt froid en bleu](docs/barres.png)

- **vert** : le temps mène, vous consommez moins vite que prévu ;
- **orange** : votre consommation mène, un peu trop vite ;
- **rouge** : à ce rythme, la limite sera atteinte avant la remise à zéro ;
- quel que soit le rythme, la barre passe aussi à l'**orange** dès 70 % de la limite et au **rouge** dès 90 % ;
- la barre du **cache** se vide avec le temps qu'il lui reste et passe au **bleu** juste avant de refroidir :
  envoyer un message avant évite de payer plus cher.

### Le détail, avec `/sonar`

![Panneau /sonar : limites, cache, branche et coût](docs/panneau.png)

`/sonar` ouvre un panneau qui montre tout le détail : heures de remise à zéro, budget par jour, part du cache relue,
fichiers modifiés, coût et bouton **Tableau de bord**. Il se ferme par sa croix.

## Tableau de bord (`conso-tokens`)

Sonar embarque le tableau de bord complet **conso-tokens** (100 % local, hors ligne, zéro dépendance npm, sans serveur
d'arrière-plan) : état de la semaine de forfait, coût équivalent API par semaine/jour/dossier/modèle/session,
reconstructions de cache et historique des quotas pour **Claude Code** et **Google Antigravity** (toujours séparés).

| Claude Code | Google Antigravity |
|---|---|
| <img src="docs/dashboard/apercu-cockpit-fr.png" alt="Synthèse du tableau de bord Claude Code" width="400"> | <img src="docs/dashboard/apercu-antigravity-fr.png" alt="Synthèse du tableau de bord Antigravity" width="400"> |

<sub>Données simulées (`plugin/dashboard/demo/generer-demo.mjs`), pas un usage réel.</sub>

- **Depuis Sonar** ([Node.js](https://nodejs.org) 22+ requis) : tapez `/sonar tableau` ou cliquez sur **Tableau de bord**
  dans le panneau Sonar pour mettre à jour votre archive locale et ouvrir `~/.conso-tokens/data/dashboard.html` dans le
  navigateur. Seuls les compteurs de jetons, modèles, horodatages et dossiers sont lus (jamais le texte des échanges),
  ainsi que `quota-log.jsonl` lorsque `quotaLog` est activé.
- **La page ouverte reste à jour toute seule** : pendant 7 jours après l'ouverture, Sonar refait le fichier après vos
  réponses, au plus toutes les 3 minutes, et la page se recharge quand vous y revenez, ou dans la minute ou les deux si
  elle reste visible à côté de l'appli. Un lien **Recharger** fait la même chose à la main.
- **Autonome / serveur local** : vous pouvez aussi lancer `npx conso-tokens serve --demo` ou l'installer globalement
  (`npm install -g conso-tokens`) pour profiter du serveur local avec bouton **Actualiser**.
- **Guide complet du tableau de bord** (tous les graphiques, options `config.local.json`, hébergement statique) : voir
  [docs/dashboard/README.fr.md](docs/dashboard/README.fr.md).

## Commandes

| Tapez | Pour |
|---|---|
| `/sonar` | ouvrir le détail |
| `/sonar tableau` | mettre à jour et ouvrir le tableau de bord embarqué dans le navigateur (Node.js 22+ requis) |
| `/sonar bandeau` | ajouter le bandeau |
| `/sonar bandeau off` | retirer le bandeau (dans l’appli de bureau, sa croix en haut à droite fait pareil) |
| `/sonar ttl` | dire combien de temps dure le cache, et si cette durée est forcée |
| `/sonar ttl 5m` / `1h` / `auto` | régler la durée de vie du cache (`auto` la trouve dans les réponses) |
| `/sonar masquer` / `/sonar afficher` | tout cacher / tout réafficher |

Dans le CLI d'Antigravity (`agy`), les commandes slash de plugin prennent le préfixe `/sonar:sonar` (par exemple `/sonar:sonar bandeau`).

## Réglages

Langue, horloge, seuils des couleurs, éléments affichés, branches protégées, journal des limites :

- **Claude Desktop** : bouton **+** sous la saisie, **Plug-ins**, **Gérer les plug-ins**, **Sonar**, puis l'onglet
  **Paramètres**. Un texte ou un nombre jamais réglé est vide : la valeur par défaut, écrite dessous, s'applique. Les
  nouvelles sessions sur cet ordinateur prennent vos réglages.
- **Claude Code dans un terminal** : dans une session, tapez `/plugin configure sonar@sonar-mods`.
- **Antigravity** : bouton **Réglages** du panneau Sonar.

En savoir plus sur les options [dans Claude](docs/details.fr.md#options) et [dans Antigravity](docs/details.fr.md#plugin-antigravity).

## Questions fréquentes

<details>
<summary>Rien ne s'affiche ?</summary>

Dans Claude, c'est normal avant la première réponse : Claude Code n'a encore rien mesuré. Si rien n'apparaît après une
réponse, tapez `/reload-plugins`. Le mod fonctionne dans les sessions sur votre ordinateur, pas dans les sessions cloud.

Dans Antigravity, ouvrez **Sonar** depuis le menu `+` du panneau latéral. Juste après une installation ou une mise à
jour, redémarrez Antigravity.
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
ensuite tout seul, sans lui.
</details>

<details>
<summary>Sur quels systèmes ?</summary>

Windows (Claude Desktop et terminal) et Linux (terminal). macOS devrait fonctionner mais n'a pas encore été essayé :
[testeurs bienvenus](https://github.com/Gh0st113/sonar/issues). Dans le terminal, les barres sont remplacées par du
texte.
</details>

<details>
<summary>Je ne vois pas la limite de 5 heures ou de la semaine.</summary>

Dans Claude, ces limites n'existent qu'avec un abonnement. Sonar n'affiche que les chiffres que Claude Code connaît :
le reste n'apparaît pas.

Dans Antigravity, elles viennent de la commande `agy` : vérifiez que `agy --version` répond dans un terminal.
</details>

## Pour aller plus loin

Le fonctionnement complet, les réglages (seuils, langue, branches protégées…), le journal des limites et les tests
sont décrits dans [docs/details.fr.md](docs/details.fr.md). Pour l'organisation du dépôt, la CI et les releases, voir
[docs/maintaining.fr.md](docs/maintaining.fr.md).

*(Comme le sonar d'un navire : il sonde en continu ce qui vous entoure pour ne jamais toucher le fond par surprise.)*

## Crédits et licence

Licence : [MIT](LICENSE).

- **[UI+ for Claude](https://github.com/LukasvanUden/ui-plus-for-claude)**, de Lukas van Uden (support Windows par
  DarkstarDEV), sous licence MIT : la ligne de temps des jauges en reprend l'idée et les couleurs. Jusqu'à la 0.7.0, l'extension
  sonar pour Windows reprenait son code ; fichiers repris, licence et audit : `windows/PROVENANCE.md` au
  [commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb).
