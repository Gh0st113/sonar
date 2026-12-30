// Démarre le serveur HTTP local du tableau de bord sur 127.0.0.1 (100 % hors ligne, bouton Actualiser intégré).
// Usage : node servir.mjs [--port <n>] [--no-open] [--update-timeout <s>] [--demo]
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DELAI_MAJ_DEFAUT } from './lib/reglages.mjs';
import {
  creerServeur, executerMajParDefaut, lireOptionsServeur, PORT_DEFAUT, preparerDemo,
} from './lib/serveur.mjs';

const AIDE = `Usage : conso-tokens serve [--port <n>] [--no-open] [--update-timeout <s>] [--demo]

  --port <n>            port TCP sur 127.0.0.1 (défaut : ${PORT_DEFAUT}, 0 = port libre choisi par le système)
  --no-open             n’ouvre pas le navigateur automatiquement (ancien nom : --sans-ouvrir)
  --update-timeout <s>  délai max par étape d’Actualiser (5–3600 s ; défaut : config ou ${DELAI_MAJ_DEFAUT} s)
  --demo                données simulées dans un dossier temporaire isolé, supprimé à l’arrêt
  --help, -h            affiche cette aide`;

function ouvrirNavigateur(url) {
  let cmd;
  let args;
  if (process.platform === 'win32') { cmd = 'cmd.exe'; args = ['/c', 'start', '', url]; }
  else if (process.platform === 'darwin') { cmd = 'open'; args = [url]; }
  else { cmd = 'xdg-open'; args = [url]; }
  try {
    const fils = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    fils.on('error', () => {});
    fils.unref();
  } catch {
    // Ouverture non bloquante : l'URL reste affichée dans la console
  }
}

async function main(argv) {
  let opts;
  try { opts = lireOptionsServeur(argv); }
  catch (e) {
    console.error(`conso-tokens serve : ${e.message}\n\n${AIDE}`);
    process.exit(2);
  }
  if (opts.aide) {
    console.log(AIDE);
    return;
  }

  let ici;
  let dossierDonnees;
  let delaiMs;
  let demo = null;
  let executerMaj;
  let reglages; // absent en démo : pas d'interrupteur « Lire Antigravity »
  const signaux = process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
  if (opts.demo) {
    // Mode démo : ne jamais importer lib/config.mjs pour ignorer config.local.json et le vrai dataDir
    ici = dirname(fileURLToPath(import.meta.url));
    delaiMs = (opts.delaiMajS ?? DELAI_MAJ_DEFAUT) * 1000;
    const prepCtrl = new AbortController();
    let interrompu = false;
    const annulerPrep = () => {
      if (interrompu) process.exit(130);
      interrompu = true;
      prepCtrl.abort();
    };
    for (const sig of signaux) process.on(sig, annulerPrep);
    try {
      demo = await preparerDemo(ici, { delaiMs, signal: prepCtrl.signal });
    } catch (e) {
      if (interrompu) process.exit(130);
      console.error(`conso-tokens serve : préparation de la démo impossible (${e.message})`);
      process.exit(1);
    } finally {
      for (const sig of signaux) process.off(sig, annulerPrep);
    }
    process.on('exit', () => demo?.nettoyer());
    dossierDonnees = demo.dossierDonnees;
    executerMaj = optsMaj => executerMajParDefaut(ici, { ...optsMaj, delaiMs, env: demo.env });
  } else {
    const cfg = await import('./lib/config.mjs');
    ici = cfg.ici;
    dossierDonnees = cfg.DONNEES;
    delaiMs = (opts.delaiMajS ?? cfg.DELAI_MAJ_S) * 1000;
    executerMaj = optsMaj => executerMajParDefaut(ici, { ...optsMaj, delaiMs });
    const { ecrireChoixPage, garderChoixPage } = await import('./lib/choix-page.mjs');
    reglages = {
      lire: cfg.relireAntigravity,
      ecrire: active => ecrireChoixPage(cfg.DONNEES, active),
      garder: () => garderChoixPage(cfg.DONNEES),
    };
  }

  const { demarrer, arreter } = creerServeur({
    dossierPage: join(ici, 'page'),
    dossierDonnees,
    executerMaj,
    reglages,
    port: opts.port,
  });

  let info;
  try { info = await demarrer(); }
  catch (e) {
    demo?.nettoyer();
    if (e.code === 'EADDRINUSE') {
      console.error(`conso-tokens serve : le port ${opts.port} est déjà utilisé (essayer --port <autre>).`);
    } else {
      console.error(`conso-tokens serve : démarrage impossible (${e.message})`);
    }
    process.exit(1);
  }

  console.log(`Tableau de bord : ${info.url}`);
  if (demo) {
    console.log(`Données servies : ${join(dossierDonnees, 'export')} (démo temporaire, vraies données intactes)`);
  } else {
    console.log(`Données servies : ${join(dossierDonnees, 'export')}`);
  }
  console.log('Arrêt           : Ctrl+C');
  if (!opts.sansOuvrir) ouvrirNavigateur(info.url);

  let enArret = false;
  const stopper = async () => {
    if (enArret) {
      demo?.nettoyer();
      process.exit(130);
    }
    enArret = true;
    // Attendre la fin de tout enfant /api/update avant de supprimer le dossier temporaire (évite EBUSY sous Windows)
    await arreter();
    demo?.nettoyer();
    process.exit(0);
  };
  for (const sig of signaux) process.on(sig, stopper);
}

await main(process.argv.slice(2));
