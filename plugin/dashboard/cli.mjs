#!/usr/bin/env node
// Commande « conso-tokens » (issue #19) : lance les scripts du dossier du code, depuis n'importe quel dossier courant.
// Chaque sous-commande est un processus Node à part (mêmes options que « node script.mjs ») ; code de retour rendu.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireOptionsAgreger } from './agreger.mjs';

const script = nom => fileURLToPath(new URL(`./${nom}`, import.meta.url));
const SCRIPTS = { agreger: 'agreger.mjs', exporter: 'exporter.mjs', tarifs: 'maj-tarifs.mjs', servir: 'servir.mjs' };
// Noms anglais (lot 1, 17/11) → noms français, qui restent acceptés
const NOM_ANGLAIS = {
  update: 'maj', aggregate: 'agreger', export: 'exporter', prices: 'tarifs', serve: 'servir',
  help: 'aide', '--help': 'aide', '-h': 'aide',
};
// Aide en français, comme toutes les autres sorties de console (issue #54)
const AIDE = `conso-tokens : coût de l'usage de Claude Code et Antigravity, d'après les journaux de ce PC

  conso-tokens update [options]            agrège, puis exporte et génère dashboard.html (--logs <dossier>, --full, …)
  conso-tokens aggregate [options]         journaux → donnees.json (--logs <dossier>, --output <fichier>, --full, …)
  conso-tokens export                      donnees.json → export/ + dashboard.html autonome + la ligne CONTRÔLES
  conso-tokens prices [--page <fichier>]   met à jour les tarifs depuis la page Pricing officielle
  conso-tokens serve [--port <n>]          tableau de bord local sur 127.0.0.1 (--demo, --no-open, --update-timeout <s>)
  conso-tokens page                        dossiers page/ (autonome) et export/ (pour hébergement statique)
  conso-tokens --version
  conso-tokens help                        ce texte (sans argument : pareil)

Réglages et données : dans le dossier du code pour un clone, sinon dans ~/.conso-tokens ; la variable
d'environnement CONSO_TOKENS_DIR (chemin absolu ou ~/…) remplace ce dossier. Détails : README.
Les noms français des commandes (maj, agreger, exporter, tarifs, servir, aide) sont aussi acceptés, de même que
les noms français des options (--journaux pour --logs, --sortie pour --output, --journal-quota pour
--quota-log, --sans-ouvrir pour --no-open).`;

const AIDE_MAJ = `Usage : conso-tokens update [--logs <dossier>]... [--quota-log <fichier>] [--antigravity] [--full]

  Agrège les journaux puis exporte les tables (pas d'export si l'agrégation échoue).
  --logs <dossier>       dossier « projects » supplémentaire, répétable (ancien nom : --journaux)
  --quota-log <fichier>  journal du mod sonar (ancien nom : --journal-quota)
  --antigravity          active la lecture d'Antigravity si aucun choix n'est enregistré
  --full                 relit tous les journaux même inchangés et réécrit l'archive
  --sonar                réservé au plugin sonar : réglages et données dans ~/.conso-tokens, même depuis un clone
                         (CONSO_TOKENS_DIR reste prioritaire)
  --help, -h             affiche cette aide`;

const AIDE_PAGE = `Usage : conso-tokens page

  Affiche les dossiers page/ et export/ pour un hébergement statique.
  --help, -h      affiche cette aide`;

const demandeAide = args => args.includes('--help') || args.includes('-h');

const lancer = (nom, args, env = process.env) => {
  const r = spawnSync(process.execPath, [script(nom), ...args], { stdio: 'inherit', env });
  if (r.error) { console.error(`conso-tokens : lancement de ${nom} impossible (${r.error.message})`); return 1; }
  return r.status ?? 1; // tué par un signal : échec
};

const [cmdSaisi, ...args] = process.argv.slice(2);
const cmd = Object.hasOwn(NOM_ANGLAIS, cmdSaisi ?? '') ? NOM_ANGLAIS[cmdSaisi] : cmdSaisi;
if (Object.hasOwn(SCRIPTS, cmd ?? '')) process.exitCode = lancer(SCRIPTS[cmd], args);
else if (cmd === 'maj') {
  // --sonar ne concerne que cette commande : agreger et exporter reçoivent le même choix par l'environnement, pour lire
  // et écrire dans le même dossier. Un doublon reste dans les options, qui le refusent.
  const rangSonar = args.indexOf('--sonar');
  const optionsAgreger = rangSonar === -1 ? args : args.toSpliced(rangSonar, 1);
  const env = rangSonar === -1 ? process.env : { ...process.env, CONSO_TOKENS_SONAR: '1' };
  let optsMaj;
  try { optsMaj = lireOptionsAgreger(optionsAgreger); }
  catch (e) {
    console.error(`conso-tokens update : ${e.message}\n\n${AIDE_MAJ}`);
    process.exitCode = 2;
  }
  if (optsMaj) {
    // exporter lit toujours donnees.json du dossier des données : un --output ailleurs lui ferait exporter l'ancien
    if (optsMaj.sortie !== null) {
      console.error('conso-tokens update : --output refusé (exporter lirait l\'ancien donnees.json) ; '
        + 'utiliser conso-tokens aggregate --output (ou --sortie)');
      process.exitCode = 2;
    } else if (optsMaj.aide) {
      console.log(AIDE_MAJ);
    } else {
      const code = lancer('agreger.mjs', optionsAgreger, env);
      process.exitCode = code !== 0 ? code : lancer('exporter.mjs', [], env);
    }
  }
} else if (cmd === 'page') {
  const inconnu = args.find(a => a !== '--help' && a !== '-h');
  if (inconnu) {
    console.error(`conso-tokens page : option inconnue « ${inconnu} »\n\n${AIDE_PAGE}`);
    process.exitCode = 2;
  } else if (demandeAide(args)) {
    console.log(AIDE_PAGE);
  } else {
    const { DONNEES } = await import('./lib/config.mjs');
    console.log(`Dossier page/ (autonome) : ${script('page')}`);
    console.log(`Dossier export/ (tables) : ${join(DONNEES, 'export')}`);
    console.log('Hébergement statique (nginx / Caddy / TrueNAS) : servir page/ (sans package.json) et export/.');
  }
} else if (cmd === '--version' || cmd === '-v') {
  if (demandeAide(args)) console.log(AIDE);
  else console.log(JSON.parse(readFileSync(script('package.json'), 'utf8')).version);
} else if (cmd === undefined || cmd === 'aide') console.log(AIDE);
else { console.error(`conso-tokens : commande inconnue « ${cmd} »\n\n${AIDE}`); process.exitCode = 2; }
