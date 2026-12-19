# sonar

*[English version](README.md)*

**Vos limites Claude d'un coup d'œil, dans Claude Desktop.** Sonar affiche sous la zone de saisie où vous en êtes :
limite de 5 heures, semaine, cache, coût de la session et branche git. Il ne consomme **aucun token** : il lit des
chiffres que Claude Code connaît déjà.

![Bandeau : limite 5 h en rouge, semaine en vert, cache chaud en orange sanguin ; au pied, le coût et la branche](docs/bandeau.png)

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

Sonar existe aussi en plugin natif **Antigravity** dans [`antigravity/`](antigravity/README.md), avec la même logique de rythme, de cache et de git, toujours à **zéro token** :

- **Antigravity Desktop** : embarque une **MCP App** (**panneau latéral** via le menu `+` et **barre latérale globale**) affichant les jauges SVG pour les groupes de quotas Gemini et Claude/GPT, le compte à rebours du cache et le dernier défaut de cache (avec sa cause) lus dans `transcript.jsonl`, la branche git, les jetons/coût de session, la commande `/sonar` et les hooks de cycle de vie (`hooks.json`).
- **Antigravity CLI (`agy`)** : fournit un script `statusLine` (`antigravity/bin/statusline.mjs`) qui dessine le pied en couleurs ANSI (et le bandeau de jauges en option) directement sous l'invite `agy`.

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
agy plugin install https://github.com/Gh0st113/sonar/tree/main/antigravity
```

Tapez l'adresse en entier : l'adresse du dépôt seule installe le mod Claude Desktop, qui n'affiche rien dans
Antigravity.

**3. L'afficher.** Ouvrez **Sonar** depuis le menu `+` du panneau latéral, la barre latérale gauche, ou tapez `/sonar`.

**4. Ligne d'état dans le CLI (facultatif).** Ajoutez ceci à `~/.gemini/antigravity-cli/settings.json` :

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/sonar/bin/statusline.mjs",
    "stack_with_default": true
  }
}
```

**Mettre à jour** : relancez la commande de l'étape 2, elle remplace la copie installée. **Désinstaller** :
`agy plugin uninstall sonar`.

## Ce que vous voyez

### Le pied, toujours là

![Pied : cache chaud, coût de la session, branche main en orange](docs/pied.png)

Sous la zone de saisie, à droite, devant le nom du modèle :
- 🔥 le cache est **chaud**, ❔ **incertain** (entre 5 min et 1 h tant que sa durée est inconnue), ❄️ **froid** (le
  prochain message coûtera plus cher) ; quand `/sonar bandeau` est actif, le cache passe dans le bandeau ;
- le **coût** de la session, au prix catalogue ;
- la **branche** git, en orange si elle est protégée (`main`, `master`…).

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
fichiers modifiés et coût. Il se ferme par sa croix.

## Commandes

| Tapez | Pour |
|---|---|
| `/sonar` | ouvrir le détail |
| `/sonar bandeau` | ajouter le bandeau |
| `/sonar bandeau off` | retirer le bandeau (dans l’appli de bureau, sa croix en haut à droite fait pareil) |
| `/sonar ttl 5m` / `1h` / `auto` | régler la durée de vie du cache (`auto` la déduit) |
| `/sonar masquer` / `/sonar afficher` | tout cacher / tout réafficher |

## Questions fréquentes

<details>
<summary>Rien ne s'affiche ?</summary>

C'est normal avant la première réponse de Claude : Claude Code n'a encore rien mesuré. Si rien n'apparaît après une
réponse, tapez `/reload-plugins`. Le mod fonctionne dans les sessions sur votre ordinateur, pas dans les sessions cloud.
</details>

<details>
<summary>Pourquoi un chiffre pâle, avec « ≥ » ?</summary>

Dans une nouvelle session, Claude Code ne donne vos limites qu'avec la première réponse. En attendant, sonar affiche le
dernier relevé connu, en pâle : le vrai chiffre est au moins celui-là. Une indication comme « il y a 3 h » donne son âge.
</details>

<details>
<summary>Ça coûte des tokens ?</summary>

Non. Sonar n'envoie rien au modèle : il lit les chiffres que Claude Code reçoit déjà et lance `git status` sur votre
ordinateur.
</details>

<details>
<summary>Sur quels systèmes ?</summary>

Windows (Claude Desktop et terminal) et Linux (terminal). macOS devrait fonctionner mais n'a pas encore été essayé :
[testeurs bienvenus](https://github.com/Gh0st113/sonar/issues/22). Dans le terminal, les barres sont remplacées par du
texte.
</details>

<details>
<summary>Je ne vois pas la limite de 5 heures ou de la semaine.</summary>

Ces limites n'existent qu'avec un abonnement Claude. Sonar n'affiche que les chiffres que Claude Code connaît :
le reste n'apparaît pas.
</details>

## Pour aller plus loin

Le fonctionnement complet, les réglages (seuils, langue, branches protégées…), le journal des limites et les tests
sont décrits dans [docs/details.fr.md](docs/details.fr.md).

Pour visualiser l'historique de votre utilisation et de vos quotas, les tendances et les coûts dans le temps, le
tableau de bord compagnon **[conso-tokens](https://github.com/Gh0st113/conso-tokens)** fonctionne 100 % en local et hors
ligne, sans aucune dépendance npm. Il exploite notamment le journal `~/.claude/sonar/quota-log.jsonl` écrit par sonar
lorsque `quotaLog: true` est activé.

*(Comme le sonar d'un navire : il sonde en continu ce qui vous entoure pour ne jamais toucher le fond par surprise.)*

## Crédits et licence

Licence : [MIT](LICENSE).

- **[UI+ for Claude](https://github.com/LukasvanUden/ui-plus-for-claude)**, de Lukas van Uden (support Windows par
  DarkstarDEV), sous licence MIT : la ligne de temps des jauges en reprend l'idée et les couleurs. Jusqu'à la 0.7.0, l'extension
  sonar pour Windows reprenait son code ; fichiers repris, licence et audit : `windows/PROVENANCE.md` au
  [commit `c86aecb`](https://github.com/Gh0st113/sonar/tree/c86aecb).
