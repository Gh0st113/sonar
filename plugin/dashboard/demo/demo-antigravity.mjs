// Partie Antigravity des données SIMULÉES (#130), à part de generer-demo.mjs : son propre tirage, pour que les faux
// journaux de Claude Code ne changent pas d'un octet. Tout est inventé, et rien n'est écrit hors de <dossier>/.gemini.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const JOUR_MS = 864e5;
const HEURE_MS = 36e5;
// [modèle, poids]. « tiered » a un prix supposé : la page doit le signaler
const MODELES = [
  ['gemini-4-carbon-high', 5], ['gemini-4-neon-medium', 3], ['gemini-helium-high', 4], ['claude-opus-5-5-high', 2],
  ['gemini-4-hydrogen-tiered-high', 1],
];
// null : conversation sans dossier. Deux noms sont aussi des dossiers de Claude Code dans la démo
const DOSSIERS = [['site-vitrine', 4], ['app-mobile', 3], ['maquettes', 2], [null, 1.5]];

// mulberry32, comme generer-demo.mjs
function tirage(graine) {
  let etat = graine | 0;
  return () => {
    etat = (etat + 0x6d2b79f5) | 0;
    let t = Math.imul(etat ^ (etat >>> 15), 1 | etat);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Le lien entre un sous-agent et sa conversation n'existe que dans la base d'Antigravity. Sans node:sqlite (Node.js
// trop ancien), la démo se fait sans elle : les sous-agents y deviennent des conversations ordinaires.
async function ecrireBase(fichier, conversations) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    return;
  }
  const db = new DatabaseSync(fichier);
  try {
    db.exec('CREATE TABLE conversation_summaries '
      + '(conversation_id TEXT, parent_conversation_id TEXT, workspace_uris TEXT)');
    const ajout = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?)');
    // Dossiers laissés vides : ils viennent de l'index de sonar, comme pour une base qui ne les connaît pas
    for (const { id, parent } of conversations) ajout.run(id, parent, '');
  } finally {
    db.close();
  }
}

// Relevés du plugin sonar sur les dix derniers jours : deux quotas, chacun avec sa remise à zéro hebdo. Montée
// régulière et sans tirage, pour ne rien changer aux conversations.
function relevesQuotas(maintenant) {
  const seconde = t => `${new Date(t).toISOString().slice(0, 19)}Z`;
  const quotas = [
    { pool: 'gemini', ouverture: maintenant - 4 * JOUR_MS, parHeure: 0.5 },
    { pool: '3p', ouverture: maintenant - 2.5 * JOUR_MS, parHeure: 0.25 },
  ];
  const releves = [];
  // Dernier relevé quelques minutes avant la fin : la page affiche un âge
  for (let t = maintenant - 10 * JOUR_MS - 4 * 60e3; t < maintenant; t += HEURE_MS) {
    for (const { pool, ouverture, parHeure } of quotas) {
      const debut = t < ouverture ? ouverture - 7 * JOUR_MS : ouverture;
      releves.push({
        ts: seconde(t), source: 'antigravity', pool,
        seven_day: {
          pct: Math.round((t - debut) / HEURE_MS * parHeure * 100) / 100, resets_at: seconde(debut + 7 * JOUR_MS),
        },
      });
    }
  }
  return releves;
}

// Écrit les conversations de [debut, maintenant] et rend leur nombre
export async function ecrireDemoAntigravity(dest, { debut, maintenant }) {
  const alea = tirage(20260130);
  const entre = (a, b) => a + alea() * (b - a);
  const choisir = poids => {
    let reste = alea() * poids.reduce((somme, [, p]) => somme + p, 0);
    return (poids.find(([, p]) => (reste -= p) < 0) ?? poids[0])[0];
  };
  const hex = n => Array.from({ length: n }, () => Math.floor(alea() * 16).toString(16)).join('');
  const conversations = [];

  const ajouter = ({ depart, dossier, parent = null, nbAppels }) => {
    const id = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
    const modele = choisir(MODELES);
    const lignes = [];
    let t = depart;
    let contexte = entre(8e3, 30e3);
    for (let n = 0; n < nbAppels && t < maintenant; n++, t += entre(15, 120) * 1e3) {
      const etape = { step_index: lignes.length + 1, created_at: `${new Date(t).toISOString().slice(0, 19)}Z` };
      if (contexte > 190e3) { // compactage : des jetons, mais aucun modèle
        lignes.push({
          ...etape, type: 'CHECKPOINT', status: 'DONE', input_tokens: Math.round(contexte / 4),
          cache_read_tokens: Math.round(contexte * 0.75), output_tokens: Math.round(entre(1e3, 4e3)),
        });
        contexte = entre(15e3, 25e3);
        continue;
      }
      const entree = Math.round(entre(500, 12e3));
      lignes.push({
        ...etape, type: 'PLANNER_RESPONSE', status: 'DONE', model: modele, input_tokens: entree,
        // Compteur parfois absent : la réponse compte comme incomplète
        ...(alea() < 0.004 ? {} : { cache_read_tokens: Math.round(contexte) }),
        output_tokens: Math.round(entre(100, 3e3)),
      });
      contexte += entree;
    }
    if (lignes.length) conversations.push({ id, parent, dossier, lignes });
    return id;
  };

  // Source plus récente que Claude Code et moins utilisée : les deux vues n'ont ni les mêmes jours ni les mêmes totaux
  for (let jour = debut + 24 * JOUR_MS; jour < maintenant; jour += JOUR_MS) {
    if (alea() < 0.3) continue;
    const nb = 1 + Math.floor(entre(0, 3));
    for (let i = 0; i < nb; i++) {
      const depart = jour + entre(0, 12) * HEURE_MS;
      const dossier = choisir(DOSSIERS);
      const parent = ajouter({ depart, dossier, nbAppels: Math.floor(entre(8, 70)) });
      if (depart < maintenant && alea() < 0.35) {
        ajouter({ depart: depart + 60e3, dossier, parent, nbAppels: Math.floor(entre(4, 25)) });
      }
    }
  }

  const appli = join(dest, '.gemini', 'antigravity');
  for (const { id, lignes } of conversations) {
    const logs = join(appli, 'brain', id, '.system_generated', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'transcript.jsonl'), lignes.map(l => JSON.stringify(l)).join('\n') + '\n');
  }
  const sonar = join(dest, '.gemini', 'sonar');
  mkdirSync(sonar, { recursive: true });
  writeFileSync(join(sonar, 'sessions-index.jsonl'), conversations.filter(c => c.dossier)
    .map(c => JSON.stringify({ conversationId: c.id, cwd: join(dest, c.dossier) }) + '\n').join(''));
  writeFileSync(join(sonar, 'quota-log.jsonl'), relevesQuotas(maintenant).map(r => JSON.stringify(r) + '\n').join(''));
  mkdirSync(appli, { recursive: true });
  await ecrireBase(join(appli, 'conversation_summaries.db'), conversations);
  return conversations.length;
}
