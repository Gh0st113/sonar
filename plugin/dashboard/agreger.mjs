// Agrège les compteurs de jetons des journaux Claude Code (~/.claude/projects/**/*.jsonl) dans donnees.json.
// Avec la clé de config antigravity (éteinte par défaut, #130), range aussi ceux des transcripts d'Antigravity à part
// (archive-antigravity.json) et les chiffre dans donnees-antigravity.json : donnees.json n'en dépend pas.
// Usage : node agreger.mjs [--output fichier.json] [--logs dossier]... [--quota-log quota-log.jsonl] [--antigravity]
//   [--full]
//   --output (ancien nom : --sortie) : défaut donnees.json dans le dossier des données (lib/config.mjs) ; un autre
//     chemin travaille en mémoire sans modifier les archives ni Antigravity
//   --logs (ancien nom : --journaux) : dossier « projects » de plus, au format Claude Code (ex. copie venue d'un autre
//     PC), répétable
//   --quota-log (ancien nom : --journal-quota) : journal du mod sonar ailleurs qu'à ~/.claude/sonar/quota-log.jsonl
//     (son option quotaLogPath)
//   --antigravity : allume la source Antigravity si aucun choix n'est enregistré (lancement par sonar)
//   --full : relit tous les journaux même inchangés et réécrit l'archive
// L'archive (archive-appels.json, dans le dossier des données) garde les compteurs de chaque réponse déjà vue : Claude
// Code efface les journaux non modifiés depuis cleanupPeriodDays jours (30 par défaut).
import { existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chargerTarifs } from './lib/tarifs.mjs';
import {
  racinesCowork, lister, lireArchive, ecrireArchive, lireJournaux, choisirFichierReleves, lireRelevesManuels,
  relevesDeLAppli, lireSonar, parcourir, antigravity, lireArchiveAntigravity, ecrireArchiveAntigravity,
  actualiserConversations, rattacher, SANS_DOSSIER, lireQuotas,
} from './lib/lecture.mjs';
import { agreger } from './lib/agregats.mjs';
import { agregerAntigravity } from './lib/agregats-antigravity.mjs';
import { ecrireChoixPage, lireChoixPage } from './lib/choix-page.mjs';
import { DOSSIERS_DONNEES } from './lib/reglages.mjs';
import { quotasHebdo } from './lib/quotas-antigravity.mjs';
import { avecVerrou, cheminReel, ecrireAtomique } from './lib/fichiers.mjs';

export const AIDE = 'Usage : conso-tokens aggregate [--output <fichier>] [--logs <dossier>]... '
  + `[--quota-log <fichier>] [--antigravity] [--full]

  --output <fichier>     fichier donnees.json de sortie (ancien nom : --sortie) ; un autre chemin
                         travaille en mémoire sans modifier les archives ni Antigravity
  --logs <dossier>       dossier « projects » supplémentaire, répétable (ancien nom : --journaux)
  --quota-log <fichier>  journal du mod sonar (ancien nom : --journal-quota)
  --antigravity          active la lecture d'Antigravity si aucun choix n'est enregistré
  --full                 relit tous les journaux même inchangés et réécrit l'archive
  --help, -h             affiche cette aide`;

// Analyse stricte de process.argv.slice(2) : aucune lecture ni écriture sur le disque.
export function lireOptionsAgreger(argv) {
  let sortie = null;
  let nomSortie = null;
  let journalQuota = null;
  let nomQuota = null;
  const dossiersLogs = [];
  let nomLogs = null;
  let complet = false;
  let activerAntigravity = false;
  let aide = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { aide = true; continue; }
    if (a === '--antigravity') {
      if (activerAntigravity) throw new Error('--antigravity ne peut être donné qu’une fois');
      activerAntigravity = true;
      continue;
    }
    if (a === '--full') {
      if (complet) throw new Error('--full ne peut être donné qu’une fois');
      complet = true;
      continue;
    }
    if (a === '--output' || a === '--sortie') {
      if (nomSortie && nomSortie !== a) {
        throw new Error('--output et --sortie : deux noms de la même option, n’en garder qu’un');
      }
      if (nomSortie === a) throw new Error(`${a} ne peut être donné qu’une fois`);
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${a} : fichier de sortie manquant`);
      sortie = val;
      nomSortie = a;
      continue;
    }
    if (a === '--quota-log' || a === '--journal-quota') {
      if (nomQuota && nomQuota !== a) {
        throw new Error('--quota-log et --journal-quota : deux noms de la même option, n’en garder qu’un');
      }
      if (nomQuota === a) throw new Error(`${a} ne peut être donné qu’une fois`);
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${a} : fichier sonar manquant`);
      journalQuota = val;
      nomQuota = a;
      continue;
    }
    if (a === '--logs' || a === '--journaux') {
      if (nomLogs && nomLogs !== a) {
        throw new Error('--logs et --journaux : deux noms de la même option, n’en garder qu’un');
      }
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${a} : dossier manquant`);
      dossiersLogs.push(val);
      nomLogs = a;
      continue;
    }
    throw new Error(`option inconnue « ${a} »`);
  }

  return {
    sortie, journalQuota, dossiersLogs, complet, aide,
    ...(activerAntigravity ? { activerAntigravity: true } : {}),
  };
}

function verifierDossiersLogs(dossiersLogs, racine, nomOption) {
  const etiquettes = nomOption || '--logs';
  const resolus = dossiersLogs.map(r => {
    if (!statSync(r, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`${etiquettes} : dossier introuvable : ${r}`);
    }
    return resolve(r);
  });
  return [...new Set(resolus)].filter(r => r !== resolve(racine));
}

const CHAMPS_ATTENDUS = ['modele', 'entree', 'lectureCache', 'sortie'];

// Rattachement des réponses d'Antigravity : des nombres seulement, jamais un nom de dossier
function afficherDossiers(reponses, basesLues) {
  const sansDossier = reponses.filter(r => r.cleProjet === SANS_DOSSIER).length;
  const dossiers = new Set(reponses.filter(r => r.cleProjet !== SANS_DOSSIER).map(r => r.projet));
  const sousAgents = new Set(reponses.filter(r => r.sousAgent).map(r => r.agent));
  console.log(`Antigravity : ${dossiers.size} dossiers, ${sousAgents.size} sous-agents, `
    + `${sansDossier} réponses sans dossier`);
  if (!basesLues) {
    console.log('ATTENTION : Antigravity : aucune base des conversations lue, dossiers pris dans l’index de sonar et '
      + 'les passages précédents');
  }
}

// Coût des réponses d'Antigravity, et ce qui le rend incertain
function afficherCout({ total, sansTarif, supposes, modeles = [], ecrituresSansTarif = 0 }, sortie) {
  const resume = total.cout === null
    ? 'coût inconnu'
    : `${total.cout.toFixed(2)} $ au prix de l'API`;
  console.log(`Antigravity : ${resume}, compactages non comptés -> ${sortie}`);
  if (sansTarif.length) {
    console.log('ATTENTION : Antigravity : modèle(s) sans tarif, jetons comptés mais coût inconnu : '
      + sansTarif.join(', '));
  }
  if (supposes.length) {
    const connu = modeles.some(m => supposes.includes(m.modele) && m.cout !== null);
    const part = connu ? `${total.coutSuppose.toFixed(2)} $ du total` : 'coût inconnu';
    console.log(`Antigravity : prix supposé, absent de la page de Google, pour ${supposes.join(', ')} : ${part}`);
  }
  if (ecrituresSansTarif > 0) {
    const effet = total.cout === null ? 'inconnu' : 'sous-estimé';
    console.log(`ATTENTION : Antigravity : ${ecrituresSansTarif} réponse(s) dont l'écriture du cache `
      + `est sans tarif, coût ${effet}`);
  }
}

// Lit les transcripts d'Antigravity, met à jour son archive et affiche son bilan. Rend ses réponses rattachées.
async function archiverAntigravity(archive, fichierArchive, { complet, nomProjet }) {
  const dejaArchivees = archive.reponses.size;
  const fichiers = antigravity.lister(homedir());
  const { illisibles, fichiersEnEchec, modifiee, fichiersRelus } = await parcourir(
    fichiers, archive.fichiers, entree => antigravity.lireFichier(entree, archive), { complet },
  );
  const { modifiee: conversationsModifiees, bases } = await actualiserConversations(archive.conversations, homedir());
  const archiveEcrite = archive.nouvelle || modifiee || conversationsModifiees || complet;
  if (archiveEcrite) ecrireArchiveAntigravity(fichierArchive, archive);

  const reponses = [...archive.reponses.values()];
  const absents = antigravity.champsAbsents(reponses);
  // Seulement les champs de toute réponse : un compteur fourni un jour manquera toujours aux réponses d'avant
  const incompletes = reponses.filter(r => CHAMPS_ATTENDUS.some(nom => r[nom] === null));
  const ambigues = [...reponses, ...archive.compactages.values()].filter(r => r.ambigue);
  const detailEchecs = fichiersEnEchec ? `, ${fichiersEnEchec} fichier(s) en échec` : '';
  const detailArchive = archiveEcrite ? `-> ${fichierArchive}` : `(inchangée : ${fichierArchive})`;
  console.log(`Antigravity : ${reponses.length} réponses, dont ${reponses.length - dejaArchivees} nouvelles, et `
    + `${archive.compactages.size} compactages comptés à part, ${fichiersRelus}/${fichiers.length} transcripts lus `
    + `(${illisibles} lignes illisibles${detailEchecs}) ${detailArchive}`);
  const rattachees = rattacher(reponses, archive.conversations, nomProjet);
  if (reponses.length) afficherDossiers(rattachees, bases);
  if (reponses.length && absents.length) {
    console.log(`Antigravity : compteurs non fournis par ses transcripts : ${absents.join(', ')}`);
  }
  if (incompletes.length) {
    console.log(`ATTENTION : Antigravity : ${incompletes.length} réponse(s) sans modèle ou à compteur manquant`);
  }
  if (ambigues.length) {
    console.log(`ATTENTION : Antigravity : ${ambigues.length} étape(s) de même numéro et de même heure qu'une autre, `
      + 'aux compteurs différents : seule la plus longue est comptée');
  }
  return { reponses: rattachees, champsAbsents: absents };
}

// Première archive : celle d'une autre installation n'est jamais reprise d'elle-même. tarifs.json n'est à copier que
// hors du dossier du code : dans un clone, il est suivi par git et l'ancien remettrait de vieux prix.
function annoncerNouvelleArchive({ DONNEES, BASE, BASE_CHOISIE, ici }) {
  const tarifs = BASE === ici ? '' : ' et son tarifs.json s\'il a été mis à jour,';
  console.log(`Info : nouvelle archive des compteurs créée dans ${DONNEES}. Si vous aviez un clone de `
    + `conso-tokens, copiez son config.local.json dans ${BASE} et, si ses données étaient dans son dossier `
    + `data/ ou donnees/ (défaut) ou à un chemin relatif (dataDir), copiez aussi ce dossier de données dans `
    + `${DONNEES},${tarifs} AVANT le prochain passage, pour garder son historique.`);
  // Dossier donné par CONSO_TOKENS_DIR : choisi en connaissance de cause (ou démo, ou test), rien à signaler
  if (BASE_CHOISIE) return;
  const autres = [join(homedir(), '.conso-tokens'), ici].flatMap(b => DOSSIERS_DONNEES.map(d => join(b, d)))
    .filter(d => d !== DONNEES && existsSync(join(d, 'archive-appels.json')));
  for (const d of autres) {
    console.log(`Info : une autre archive existe dans ${d} : elle reste séparée. Pour la continuer, donner son dossier `
      + 'parent à CONSO_TOKENS_DIR.');
  }
}

async function main(argv) {
  let opts;
  try {
    opts = lireOptionsAgreger(argv);
  } catch (e) {
    console.error(`conso-tokens aggregate : ${e.message}\n\n${AIDE}`);
    process.exit(2);
  }
  if (opts.aide) {
    console.log(AIDE);
    return;
  }

  if (opts.sortie) {
    const cible = resolve(opts.sortie);
    if (!statSync(dirname(cible), { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`conso-tokens aggregate : dossier de sortie introuvable : ${dirname(cible)}`);
      process.exit(2);
    }
    if (statSync(cible, { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`conso-tokens aggregate : la sortie désigne un dossier existant : ${cible}`);
      process.exit(2);
    }
  }

  const dossierClaude = process.env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude');
  const racine = join(dossierClaude, 'projects');
  let enPlus;
  try {
    const nomOpt = argv.find(a => a === '--logs' || a === '--journaux');
    enPlus = verifierDossiersLogs(opts.dossiersLogs, racine, nomOpt);
  } catch (e) {
    console.error(`conso-tokens aggregate : ${e.message}`);
    process.exit(2);
  }
  const cowork = racinesCowork(homedir());
  const sansJournal = !existsSync(racine) && !enPlus.length && !cowork.length;
  const refuserSansJournal = () => {
    console.error(`Aucun journal Claude Code dans ${racine} : lancer d'abord une session Claude Code, `
      + 'ou indiquer --logs <dossier>.');
    process.exit(1);
  };
  // Antigravity seul suffit, mais savoir s'il est allumé charge config.mjs, qui crée DONNEES : pas sans ~/.gemini
  if (sansJournal && !existsSync(join(homedir(), '.gemini'))) refuserSansJournal();

  // Import dynamique après validation des options : config.mjs crée DONNEES sur le disque dès son chargement
  const {
    DONNEES, BASE, BASE_CHOISIE, ici, TARIFS_ECRITS, TARIFS_LIVRES, REMISE_A_ZERO, RESETS, RESETS_PRECIS, CACHE, FUSEAU,
    nomProjet, PROMOTIONS, CREDITS_FABLE, ANTIGRAVITY,
  } = await import('./lib/config.mjs');

  const normaliserCible = p => (process.platform === 'win32' ? cheminReel(p).toLowerCase() : cheminReel(p));
  const cibleDefaut = join(DONNEES, 'donnees.json');
  const sortie = opts.sortie ?? cibleDefaut;
  const sortieNorm = normaliserCible(sortie);
  const horsCible = sortieNorm !== normaliserCible(cibleDefaut);
  const relDonnees = relative(normaliserCible(DONNEES), sortieNorm);
  const dansDonnees = !isAbsolute(relDonnees) && relDonnees !== '..' && !relDonnees.startsWith(`..${sep}`);
  if (horsCible && dansDonnees) {
    console.error(`conso-tokens aggregate : --output dans le dossier des données (${DONNEES}) : `
      + 'seul donnees.json y est accepté, choisir un autre dossier');
    process.exit(2);
  }
  const journalQuota = opts.journalQuota ?? join(homedir(), '.claude', 'sonar', 'quota-log.jsonl');
  const demanderAntigravity = opts.activerAntigravity || process.env.CONSO_TOKENS_ANTIGRAVITY === '1';
  const fichierArchive = join(DONNEES, 'archive-appels.json');
  const fichierArchiveAntigravity = join(DONNEES, 'archive-antigravity.json');
  const sortieAntigravity = join(DONNEES, 'donnees-antigravity.json');
  const { tarifs, paliers } = chargerTarifs([TARIFS_ECRITS, TARIFS_LIVRES]);
  // Hors cible : aucune écriture ni suppression dans DONNEES, les lectures voient des remplacements atomiques
  const executer = horsCible ? fn => fn() : fn => avecVerrou(DONNEES, fn);

  try {
    await executer(async () => {
      // Mémorise l'activation venue de Sonar tant qu'aucun choix explicite n'a été posé : les deux applis voient
      // ainsi le même dashboard.html sans effacer les tables Antigravity au lancement suivant depuis Claude.
      if (!horsCible && demanderAntigravity && !ANTIGRAVITY.verrouille && lireChoixPage(DONNEES) === undefined) {
        ecrireChoixPage(DONNEES, true);
      }
      // Jugé une fois le choix fait : --antigravity ne rallume pas une source éteinte dans la page ou par la
      // configuration, et rien ne serait lu (--output hors cible n'agrège que Claude Code, jamais Antigravity)
      if (sansJournal && (horsCible || !ANTIGRAVITY.active)) {
        throw Object.assign(new Error('aucune source de journaux'), { code: 'ESANSJOURNAL' });
      }
      const fichierReleves = choisirFichierReleves(DONNEES);
      const archive = lireArchive(fichierArchive);
      // Lue avant toute écriture : illisible, elle arrête le passage comme celle de Claude Code
      const archiveAntigravity = !horsCible && ANTIGRAVITY.active
        ? lireArchiveAntigravity(fichierArchiveAntigravity)
        : null;
      if (!horsCible && archive.nouvelle) annoncerNouvelleArchive({ DONNEES, BASE, BASE_CHOISIE, ici });
      const dejaArchives = archive.appels.size;

      const fichiers = [
        ...(existsSync(racine) ? lister(racine) : []).map(f => ({ f, racine, cowork: false })),
        ...enPlus.flatMap(r => lister(r).map(f => ({ f, racine: r, cowork: false }))),
        ...cowork.flatMap(r => lister(r).map(f => ({ f, racine: r, cowork: true }))),
      ];
      const { lignes, illisibles, fichiersEnEchec, modifiee, fichiersRelus } = await lireJournaux(
        fichiers, archive, nomProjet, { complet: opts.complet },
      );
      const archiveEcrite = !horsCible && (archive.nouvelle || modifiee || opts.complet);
      if (archiveEcrite) ecrireArchive(fichierArchive, archive);

      const sonar = lireSonar(journalQuota);
      const releves = [...lireRelevesManuels(fichierReleves), ...relevesDeLAppli(archive.releves), ...sonar];
      const { sansTarif, ...calcul } = agreger({
        appels: archive.appels.values(), limites: archive.limites.values(),
        compactages: archive.compactages.values(), formes: archive.formes.values(), releves, tarifs, paliers,
        cycle: REMISE_A_ZERO, resets: RESETS, resetsPrecis: RESETS_PRECIS, cache: CACHE, nomProjet, fuseau: FUSEAU,
        promotions: PROMOTIONS, creditsFable: CREDITS_FABLE,
      });
      ecrireAtomique(sortie, JSON.stringify({
        genereLe: new Date().toISOString(), lignesUsage: lignes, illisibles,
        ...(fichiersEnEchec ? { fichiersEnEchec } : {}), reponsesUniques: archive.appels.size,
        reset: { jour: REMISE_A_ZERO.jour, heureUTC: REMISE_A_ZERO.heureUTC, fuseau: 'UTC' }, timeZone: FUSEAU,
        tarifs, paliers, ...calcul,
      }, null, 1));

      const detailEchecs = fichiersEnEchec ? `, ${fichiersEnEchec} fichier(s) en échec` : '';
      console.log(`${archive.appels.size} réponses uniques (${lignes} lignes « usage », ${illisibles} illisibles`
        + `${detailEchecs}), ${calcul.sessions.length} sessions, ${sonar.length} relevés sonar -> ${sortie}`);
      let detailArchive = `(inchangée : ${fichierArchive})`;
      if (horsCible) detailArchive = '(en mémoire, --output hors cible)';
      else if (archiveEcrite) detailArchive = `-> ${fichierArchive}`;
      console.log(`archive : ${dejaArchives} réponses déjà connues, ${archive.appels.size - dejaArchives} nouvelles, `
        + `${fichiersRelus}/${fichiers.length} fichiers lus ${detailArchive}`);
      if (sansTarif.length) {
        console.log(`ATTENTION : modèle(s) sans tarif, comptés à 0 $ : ${sansTarif.join(', ')} `
          + '→ relancer node maj-tarifs.mjs, sinon les ajouter à INTEGRES (lib/tarifs.mjs)');
      }
      if (horsCible) return;
      if (!archiveAntigravity) {
        // Résultat d'un passage où la source était allumée : périmé, et refait depuis l'archive si on la rallume
        rmSync(sortieAntigravity, { force: true });
        return;
      }
      const { reponses, champsAbsents } = await archiverAntigravity(
        archiveAntigravity, fichierArchiveAntigravity, { complet: opts.complet, nomProjet },
      );
      const antigravityChiffre = agregerAntigravity({
        reponses, compactages: archiveAntigravity.compactages.values(), tarifs, paliers, fuseau: FUSEAU,
        quotas: quotasHebdo(lireQuotas(homedir()), Date.now()),
      });
      ecrireAtomique(sortieAntigravity, JSON.stringify({
        genereLe: new Date().toISOString(), source: antigravity.id, costKind: antigravity.costKind, timeZone: FUSEAU,
        champsAbsents, ...antigravityChiffre,
      }, null, 1));
      if (reponses.length) afficherCout(antigravityChiffre, sortieAntigravity);
    });
  } catch (e) {
    if (e?.code === 'EVERROU') {
      console.error(`conso-tokens aggregate : ${e.message}`);
      process.exit(3);
    }
    if (e?.code === 'ESANSJOURNAL') refuserSansJournal();
    throw e;
  }
}

function estScriptPrincipal(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(url);
  }
}

if (estScriptPrincipal(import.meta.url)) await main(process.argv.slice(2));
