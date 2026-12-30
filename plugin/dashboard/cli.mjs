#!/usr/bin/env node
// Commande « conso-tokens » (issue #19) : lance les scripts du dossier du code, depuis n'importe quel dossier courant.
// Chaque sous-commande est un processus Node à part (mêmes options que « node script.mjs ») ; code de retour rendu.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireOptionsAgreger } from './agreger.mjs';
import { avecVerrou, ecrireAtomique } from './lib/fichiers.mjs';
import { choisirBase } from './lib/reglages.mjs';
import { JOUR_MS, MINUTE_MS } from './lib/temps.mjs';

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
  --auto                 avec --sonar : mise à jour en arrière-plan après une réponse, seulement si le tableau de bord
                         a été ouvert dans les 7 derniers jours et si le dernier calcul a au moins 3 minutes
  --claude-dir <dossier> avec --sonar : dossier de Claude Code (CLAUDE_CONFIG_DIR) transmis par sonar
  --help, -h             affiche cette aide`;

const AIDE_PAGE = `Usage : conso-tokens page

  Affiche les dossiers page/ et export/ pour un hébergement statique.
  --help, -h      affiche cette aide`;

const demandeAide = args => args.includes('--help') || args.includes('-h');

const lancer = (nom, args, env = process.env) => {
  const r = spawnSync(process.execPath, [script(nom), ...args], { stdio: 'inherit', env, windowsHide: true });
  if (r.error) { console.error(`conso-tokens : lancement de ${nom} impossible (${r.error.message})`); return 1; }
  return r.status ?? 1; // tué par un signal : échec
};

// Suivi des mises à jour lancées par sonar (dossier des données) : dernière ouverture, dernier calcul, et chemins
// propres à chaque appli. Chacune ne connaît que les siens : sinon, l'une retirerait de la page les relevés de l'autre.
const FICHIER_SUIVI = 'sonar-refresh.json';
const OUVERTURE_MAX_MS = 7 * JOUR_MS;
const ECART_AUTO_MS = 3 * MINUTE_MS;
const ATTENTE_CLIC_MS = MINUTE_MS;
// Code de retour de --auto quand il faut redemander plus tard (calcul trop récent, ou verrou pris) : celui du verrou
const PLUS_TARD = 3;

const texteOuNull = v => (typeof v === 'string' && v.trim() ? v.trim() : null);
const memeDossier = (a, b) => (process.platform === 'win32' && a && b ? a.toLowerCase() === b.toLowerCase() : a === b);

// --claude-dir ne sert qu'à --sonar (retransmis depuis Claude Desktop) : extrait avant lireOptionsAgreger
function extraireClaudeDir(options) {
  let dossier = null;
  for (let i = 0; i < options.length; i++) {
    if (options[i] !== '--claude-dir') continue;
    if (dossier !== null) throw new Error('--claude-dir ne peut être donné qu’une fois');
    const val = options[i + 1];
    if (!val || !val.trim() || val.startsWith('-')) throw new Error('--claude-dir : dossier manquant');
    dossier = val.trim();
    options.splice(i, 2);
    i--;
  }
  return dossier;
}

// Un suivi absent ou abîmé vaut un suivi vide : la prochaine ouverture le refait
function lireSuivi(fichier) {
  let lu;
  try { lu = JSON.parse(readFileSync(fichier, 'utf8')); } catch { /* absent ou abîmé */ }
  const logs = lu?.claude?.logs;
  const aConfigDir = Boolean(lu?.claude && Object.hasOwn(lu.claude, 'configDir'));
  return {
    openedAt: Number(lu?.openedAt) || 0,
    lastRunAt: Number(lu?.lastRunAt) || 0,
    claude: {
      ...(aConfigDir ? { configDir: texteOuNull(lu.claude.configDir) } : {}),
      logs: Array.isArray(logs) ? logs.filter(texteOuNull) : [],
      quotaLog: texteOuNull(lu?.claude?.quotaLog),
    },
    antigravity: { dataDir: texteOuNull(lu?.antigravity?.dataDir) },
  };
}

// Une date dans le futur (horloge reculée) ne compte pas comme récente : elle bloquerait tout jusque-là
const estRecent = (date, dureeMs, maintenant) => date <= maintenant && maintenant - date < dureeMs;

// Code de retour de --auto s'il n'a rien à calculer, sinon null
function refuserAuto(suivi, maintenant, claudeDirResolu) {
  // --auto ne compte pas comme une ouverture : les 7 jours se prolongeraient sans fin
  if (!estRecent(suivi.openedAt, OUVERTURE_MAX_MS, maintenant)) return 0;
  // --auto venant d'un autre profil Claude (--claude-dir différent) : ignorer sans mélanger les archives
  if (claudeDirResolu !== null && suivi.claude.configDir !== undefined
    && !memeDossier(claudeDirResolu, suivi.claude.configDir)) return 0;
  return estRecent(suivi.lastRunAt, ECART_AUTO_MS, maintenant) ? PLUS_TARD : null;
}

// Prépare une mise à jour lancée par sonar. Rend { code } s'il n'y a rien à lancer, sinon { options, env } à passer.
async function preparerSonar(auto, options, { dossiersLogs, journalQuota }, claudeDirOpt) {
  process.env.CONSO_TOKENS_SONAR = '1';
  if (auto) {
    // config.mjs crée le dossier des données : jamais ouvert, le tableau de bord ne doit rien écrire
    const ici = fileURLToPath(new URL('.', import.meta.url));
    const { base } = choisirBase({ ici, existe: existsSync, env: process.env, maison: homedir(), joindre: join });
    if (!existsSync(base)) return { code: 0 };
  }
  const { DONNEES } = await import('./lib/config.mjs');
  const fichier = join(DONNEES, FICHIER_SUIVI);
  const estAntigravity = process.env.CONSO_TOKENS_ANTIGRAVITY === '1';
  const claudeDirResolu = claudeDirOpt ? resolve(claudeDirOpt) : null;
  // Lu d'abord sans verrou : d'ordinaire, il n'y a rien à faire et rien n'est écrit
  const refus = auto ? refuserAuto(lireSuivi(fichier), Date.now(), claudeDirResolu) : null;
  if (refus !== null) return { code: refus };
  const attenteMs = auto ? 0 : ATTENTE_CLIC_MS;
  let suivi;
  const code = await avecVerrou(DONNEES, () => {
    suivi = lireSuivi(fichier);
    const maintenant = Date.now();
    if (auto) {
      const refusSousVerrou = refuserAuto(suivi, maintenant, claudeDirResolu);
      if (refusSousVerrou !== null) return refusSousVerrou;
      // Ouvert auparavant depuis Antigravity seul (ou 0.18.1) : un --auto Claude avec --claude-dir le mémorise une fois
      if (claudeDirResolu !== null && suivi.claude.configDir === undefined) suivi.claude.configDir = claudeDirResolu;
    } else {
      suivi.openedAt = maintenant;
      if (estAntigravity) {
        suivi.antigravity = { dataDir: texteOuNull(process.env.SONAR_DATA_DIR) };
      } else {
        const dirClaude = claudeDirOpt ?? texteOuNull(process.env.CLAUDE_CONFIG_DIR);
        suivi.claude = {
          configDir: dirClaude ? resolve(dirClaude) : null,
          logs: dossiersLogs.map(d => resolve(d)),
          quotaLog: journalQuota === null ? null : resolve(journalQuota),
        };
      }
    }
    // Noté avant le calcul : un calcul qui échoue n'est pas relancé aussitôt
    suivi.lastRunAt = maintenant;
    ecrireAtomique(fichier, `${JSON.stringify(suivi, null, 1)}\n`);
    return null;
  }, { attenteMs });
  if (code !== null) return { code };

  const { claude, antigravity } = suivi;
  const env = { ...process.env, CONSO_TOKENS_ATTENTE_MS: String(attenteMs) };
  if (claude.configDir && (!estAntigravity || !texteOuNull(env.CLAUDE_CONFIG_DIR))) {
    env.CLAUDE_CONFIG_DIR = claude.configDir;
  }
  if (antigravity.dataDir && !env.SONAR_DATA_DIR) env.SONAR_DATA_DIR = antigravity.dataDir;
  return {
    env,
    options: [
      ...options,
      // Dossier supprimé depuis : agreger refuserait toute la mise à jour
      ...(dossiersLogs.length ? [] : claude.logs.filter(d => existsSync(d)).flatMap(d => ['--logs', d])),
      ...(journalQuota === null && claude.quotaLog ? ['--quota-log', claude.quotaLog] : []),
    ],
  };
}

const [cmdSaisi, ...args] = process.argv.slice(2);
const cmd = Object.hasOwn(NOM_ANGLAIS, cmdSaisi ?? '') ? NOM_ANGLAIS[cmdSaisi] : cmdSaisi;
if (Object.hasOwn(SCRIPTS, cmd ?? '')) process.exitCode = lancer(SCRIPTS[cmd], args);
else if (cmd === 'maj') {
  // --sonar ne concerne que cette commande : agreger et exporter reçoivent le même choix par l'environnement, pour lire
  // et écrire dans le même dossier. Un doublon reste dans les options, qui le refusent.
  const rangSonar = args.indexOf('--sonar');
  const optionsAgreger = rangSonar === -1 ? args : args.toSpliced(rangSonar, 1);
  let claudeDirOpt = null;
  let auto = false;
  let optsMaj;
  try {
    if (rangSonar !== -1) claudeDirOpt = extraireClaudeDir(optionsAgreger);
    // --auto n'a de sens qu'avec --sonar : seul, il reste dans les options, refusé comme inconnu
    const rangAuto = rangSonar === -1 ? -1 : optionsAgreger.indexOf('--auto');
    auto = rangAuto !== -1;
    if (auto) optionsAgreger.splice(rangAuto, 1);
    optsMaj = lireOptionsAgreger(optionsAgreger);
  } catch (e) {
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
      // Attend aussi une mise à jour en arrière-plan de sonar, qui peut tomber au même moment
      let pret = {
        options: optionsAgreger, env: { ...process.env, CONSO_TOKENS_ATTENTE_MS: String(ATTENTE_CLIC_MS) },
      };
      if (rangSonar !== -1) {
        try { pret = await preparerSonar(auto, optionsAgreger, optsMaj, claudeDirOpt); }
        catch (e) {
          if (e?.code !== 'EVERROU') throw e;
          if (!auto) console.error(`conso-tokens update : ${e.message}`);
          pret = { code: PLUS_TARD };
        }
      }
      if (pret.code !== undefined) process.exitCode = pret.code;
      else {
        const code = lancer('agreger.mjs', pret.options, pret.env);
        process.exitCode = code !== 0 ? code : lancer('exporter.mjs', [], pret.env);
      }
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
