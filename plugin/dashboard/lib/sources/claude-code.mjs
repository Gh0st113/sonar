// Source Claude Code : lit ses journaux (~/.claude/projects, et Cowork pour l'historique) et range leurs compteurs dans
// les Map de l'archive.
// Des journaux, seuls les champs usage / model / timestamp / chemin sont lus, jamais le contenu des conversations ; des
// lignes de compactage (subtype compact_boundary), seulement l'heure, le déclencheur et les tailles avant / après ; des
// lignes api-request-shape (forme de la requête : consignes et outils), seulement l'heure et l'empreinte shapeHash.
// Seule exception : le bandeau « You've hit your … limit · resets … » des messages <synthetic>, pour l'heure de remise
// à zéro.
import { readdirSync, lstatSync, createReadStream } from 'node:fs';
import { join, basename, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { enregistrer, parcourir } from './parcours.mjs';
import { JOUR_MS } from '../temps.mjs';

// Cowork (sessions locales de Claude Desktop sous Windows) : même format de journal que Claude Code. Il n'y écrit plus
// depuis fin octobre 2026 (son usage passe en hors PC) : le dossier n'est lu que pour l'historique.
export function racinesCowork(maison) {
  const base = join(maison, 'AppData', 'Local', 'Claude-Data');
  const estDossier = p => {
    try {
      const info = lstatSync(p);
      return !info.isSymbolicLink() && info.isDirectory();
    } catch {
      return false;
    }
  };
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter(e => !e.isSymbolicLink() && e.name.startsWith('claude_') && e.isDirectory())
      .map(e => join(base, e.name, 'local-agent-mode-sessions'))
      .filter(estDossier);
  } catch {
    return [];
  }
}

// claude-opus-4-6, claude-opus-4-1-20250805 → « Opus 4.6 », « Opus 4.1 » ; ancien ordre claude-3-7-sonnet-20250219 →
// « Sonnet 3.7 » ; suffixe « [1m] » ou « :… » ignoré. Autre forme : nom brut (il sera signalé « sans tarif »).
export function famille(model) {
  const id = model.replace(/\[.*\]$|:.*$/, '');
  const FAM = 'opus|sonnet|haiku|fable|mythos', VER = '\\d+(?:-\\d)?', DATE = '(?:-\\d{8})?$';
  let fam, ver, m;
  if ((m = id.match(new RegExp(`^claude-(${FAM})-(${VER})${DATE}`)))) [, fam, ver] = m;
  else if ((m = id.match(new RegExp(`^claude-(${VER})-(${FAM})${DATE}`)))) [, ver, fam] = m;
  else return model;
  return fam[0].toUpperCase() + fam.slice(1) + ' ' + ver.replaceAll('-', '.');
}

// Détail 5 min / 1 h de l'écriture cache. Une réponse avec conseiller fait plusieurs étapes « message » : le détail du
// haut ne couvre que la première, alors que le total du haut les couvre toutes. Somme des étapes quand chacune a son
// détail, sinon le détail du haut (même règle que ccusage).
function detailEcriture(u) {
  const etapes = (Array.isArray(u.iterations) ? u.iterations : []).filter(e => e?.type === 'message');
  const objet = v => v && typeof v === 'object';
  if (!etapes.length || !etapes.every(e => objet(e.cache_creation))) return null;
  let cinqMin = 0, uneHeure = 0;
  for (const { cache_creation: c } of etapes) {
    cinqMin += c.ephemeral_5m_input_tokens || 0;
    uneHeure += c.ephemeral_1h_input_tokens || 0;
  }
  return { cinqMin, uneHeure };
}

// Compteurs d'un objet usage (celui du haut, ou une étape du conseiller). Sans aucun détail 5 min / 1 h, toute
// l'écriture cache est comptée à 5 min ; avec un détail, une clé absente vaut 0 (comme ccusage). Total absent : celui
// du détail, pour que jetons et coût restent d'accord.
function compteurs(v, detail) {
  const c = v.cache_creation && typeof v.cache_creation === 'object' ? v.cache_creation : null;
  const total = v.cache_creation_input_tokens;
  const ecriture1h = detail?.uneHeure ?? c?.ephemeral_1h_input_tokens ?? 0;
  const ecriture5m = detail?.cinqMin ?? (c ? c.ephemeral_5m_input_tokens ?? 0 : total || 0);
  return {
    entree: v.input_tokens || 0,
    ecritureCache: typeof total === 'number' ? total : ecriture1h + ecriture5m,
    ecriture1h,
    ecriture5m,
    lectureCache: v.cache_read_input_tokens || 0,
    sortie: v.output_tokens || 0,
    reflexion: v.output_tokens_details?.thinking_tokens || 0,
  };
}

const identifiant = v => (typeof v === 'string' && v.trim() && v.trim() !== 'undefined' ? v : null);

// Réponses d'une ligne « assistant » : celle du modèle principal (compteurs du haut de usage), puis une par étape du
// conseiller (usage.iterations, type advisor_message), avec son propre modèle et la clé « <id>:advisor:<n> » de
// ccusage. Les étapes « message » sont déjà dans les compteurs du haut : jamais ajoutées une seconde fois. Sans
// identifiant chaîne non vide (message.id, requestId ou uuid), renvoie [] pour ne jamais créer de clé undefined.
export function appelsDeLaLigne(o, { projet, cleProjet, session, sousAgent, agent = null }) {
  const m = o?.message, u = m?.usage;
  if (!m || !u) return [];
  const id = identifiant(m.id) ?? identifiant(o.requestId) ?? identifiant(o.uuid);
  if (!id) return [];
  // agent : nom du fichier du sous-agent (24/11, fil de son cache) ; null pour la conversation principale.
  // cleProjet : clé brute du dossier dans ~/.claude/projects (null pour Cowork), gardée dans l'archive (#69)
  // afin que renommerProjets et motifProjet restent rétroactifs et réversibles.
  const base = {
    ts: o.timestamp, projet, ...(cleProjet !== undefined ? { cleProjet } : {}),
    session, sousAgent: sousAgent || !!o.isSidechain, agent,
  };
  const appels = [[id, { ...base, modele: famille(m.model), ...compteurs(u, detailEcriture(u)) }]];
  const conseiller = (Array.isArray(u.iterations) ? u.iterations : [])
    .filter(e => e?.type === 'advisor_message' && typeof e.model === 'string' && e.model);
  conseiller.forEach((e, n) => {
    appels.push([`${id}:advisor:${n}`, { ...base, modele: famille(e.model), ...compteurs(e, null) }]);
  });
  return appels;
}

const rattachement = precedent => ({
  ts: precedent.ts, projet: precedent.projet,
  ...(precedent.cleProjet !== undefined ? { cleProjet: precedent.cleProjet } : {}),
  session: precedent.session, sousAgent: precedent.sousAgent,
  ...(precedent.agent !== undefined ? { agent: precedent.agent } : {}),
});

// Une archive d'avant #69 n'a pas `cleProjet` : on la complète si le journal relu est celui de la même session, mais
// on retire celle d'un autre dossier (#14, session reprise ailleurs) pour ne pas détourner le rattachement d'origine.
// Même règle pour `agent` (archive d'avant le 24/11) : une session reprise ne doit pas imposer son fil de sous-agent.
// Identité par la session et non par le nom : le nom archivé dépend des règles d'alors (renameProjects,
// projectPattern), alors qu'une session reprise ailleurs porte toujours un autre identifiant de session.
function rattacher(appel, precedent) {
  const copie = { ...appel, ...rattachement(precedent) };
  if (precedent.cleProjet === undefined && !(precedent.session === appel.session && appel.cleProjet)) {
    delete copie.cleProjet;
  }
  if (precedent.agent === undefined && precedent.session !== appel.session) {
    delete copie.agent;
  }
  return copie;
}

// Une réponse découpée en plusieurs lignes monte en jetons de sortie ; à sortie égale, un journal encore présent
// corrige les compteurs archivés (#14) sans déplacer le rattachement d'origine (une session reprise recopie les lignes)
function garder(appels, id, appel) {
  const precedent = appels.get(id);
  if (!precedent || appel.sortie > precedent.sortie) return enregistrer(appels, id, appel);
  if (appel.sortie === precedent.sortie) return enregistrer(appels, id, rattacher(appel, precedent));
  return false;
}

// Ligne de compactage (type system, subtype compact_boundary) → { ts, session, agent, declencheur, avant, apres }, ou
// null. Seuls l'heure, le déclencheur (manual / auto) et les tailles avant / après sont gardés. agent : nom du fichier
// du sous-agent (un sous-agent compacte aussi, constaté le 24/11), null pour la conversation principale.
export function compactageDeLaLigne(o, session, agent = null) {
  if (o?.type !== 'system' || o.subtype !== 'compact_boundary' || !horodate(o)) return null;
  const m = o.compactMetadata && typeof o.compactMetadata === 'object' ? o.compactMetadata : {};
  const nombre = v => Number.isFinite(v) ? v : null;
  return {
    ts: o.timestamp, session, agent,
    declencheur: m.trigger === 'auto' || m.trigger === 'manual' ? m.trigger : 'inconnu',
    avant: nombre(m.preTokens), apres: nombre(m.postTokens),
  };
}

// Ligne api-request-shape (forme de la requête envoyée : consignes et outils, écrite par Claude Code depuis le 20/10)
// → { ts, session, agent, empreinte }, ou null. Seuls l'heure et l'empreinte shapeHash sont lus, dans le début de la
// ligne : la forme elle-même (texte des consignes) n'est jamais lue.
const DEBUT_FORME = '{"type":"api-request-shape"';
export function formeDeLaLigne(l, session, agent = null) {
  if (!l.startsWith(DEBUT_FORME)) return null;
  const tete = l.slice(0, 400);
  const empreinte = tete.match(/"shapeHash":"([0-9a-f]{8,128})"/)?.[1];
  const ts = tete.match(/"timestamp":"([^"]{10,40})"/)?.[1];
  if (!empreinte || !Number.isFinite(Date.parse(ts))) return null;
  return { ts, session, agent, empreinte };
}

// Bandeau de blocage <synthetic> : session (5 h), hebdo tous modèles ou hebdo Fable (date facultative avant l'heure)
const MOIS_BANDEAU = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MOTIF_MOIS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?'
  + '|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const LIMITE = new RegExp(
  'hit your (session|weekly|fable(?:\\s+\\d+(?:\\.\\d+)?)?(?:\\s+weekly)?|weekly\\s+fable(?:\\s+\\d+(?:\\.\\d+)?)?)'
  + ` limit · resets (?:(${MOTIF_MOIS})\\.?\\s+(\\d{1,2}),?\\s+(?:at\\s+)?)?(\\d{1,2})(?::(\\d\\d))?(am|pm)`,
  'i',
);
const CLE_ARCHIVE_LIMITE = { '5h': 'session', hebdo: 'weekly', fable: 'fable' };
export function limiteDuTexte(texte, ts) {
  const lim = String(texte ?? '').match(LIMITE);
  if (!lim) return null;
  const nom = lim[1].toLowerCase();
  let type = '5h';
  if (nom.includes('fable')) type = 'fable';
  else if (nom === 'weekly') type = 'hebdo';
  const mois = lim[2] ? MOIS_BANDEAU[lim[2].slice(0, 3).toLowerCase()] : null;
  const jour = lim[3] ? +lim[3] : null;
  const h = (+lim[4] % 12) + (lim[6].toLowerCase() === 'pm' ? 12 : 0);
  const valeur = { ts, type, h, min: +(lim[5] || 0) };
  if (mois && jour >= 1 && jour <= 31) {
    valeur.mois = mois;
    valeur.jour = jour;
  }
  return { cle: ts + CLE_ARCHIVE_LIMITE[type], valeur };
}
const horodate = o => Number.isFinite(Date.parse(o.timestamp));

// Lit un journal et complète les Map de l'archive :
// - appels : clé = id du message (une réponse en plusieurs blocs garde le dernier, au plus grand compteur de sortie ;
//   l'étape du conseiller suit le rattachement de sa réponse principale) ;
// - limites : messages de blocage, clé = horodatage + type (évite les doublons lors d'une reprise de session) ;
// - releves : % écrits par l'appli (rate_limit_event), clé = uuid ;
// - compactages : lignes compact_boundary, conversation principale et sous-agents, clé = uuid ;
// - formes : lignes api-request-shape (heure + empreinte), clé = session / agent / heure.
async function lireFichierJournal({ f, racine, cowork }, etat, nomProjet) {
  const { appels, limites, releves, compactages, formes } = etat;
  // Claude Code : <clé du dossier>/<session>.jsonl (ou <session>/subagents/…) ; Cowork : <compte>/<org>/<session>/…
  const rel = relative(racine, f).split(sep);
  const cleProjet = cowork ? null : rel[0];
  const projet = cowork ? 'Cowork' : nomProjet(cleProjet);
  let session = basename(f, '.jsonl');
  if (cowork) session = 'cw-' + (rel[2]?.replace(/^local_/, '') ?? session);
  else if (rel.length > 2) session = rel[1];
  const sousAgent = rel.includes('subagents');
  const agent = sousAgent ? basename(f, '.jsonl') : null;

  let lignes = 0;
  let illisibles = 0;
  let modifiee = false;
  const flux = createReadStream(f, 'utf8');
  flux.on('error', () => {});
  const rl = createInterface({ input: flux, crlfDelay: Infinity });
  try {
    for await (const l of rl) {
      if (l.includes('"rate_limit_event"')) {
        try {
          const o = JSON.parse(l), w = o.rate_limit_info?.unifiedWindows;
          if (o.type === 'rate_limit_event' && w && horodate(o)) {
            if (enregistrer(releves, o.uuid ?? o.timestamp, { ts: o.timestamp, w })) modifiee = true;
          }
        } catch { /* ligne tronquée */ }
        continue;
      }
      // Forme de la requête : jamais une ligne de compteurs (ses descriptions d'outils peuvent citer « usage »)
      if (l.startsWith(DEBUT_FORME)) {
        const forme = formeDeLaLigne(l, session, agent);
        if (forme && enregistrer(formes, `${session}/${agent ?? ''}/${forme.ts}`, forme)) modifiee = true;
        continue;
      }
      // Forme exacte, non échappée : un message qui cite ce mot dans son texte ne la contient pas. Une ligne qui n'est
      // pas un compactage continue vers la lecture des compteurs.
      if (l.includes('"subtype":"compact_boundary"')) {
        let c = null, o;
        try {
          o = JSON.parse(l);
          c = compactageDeLaLigne(o, session, agent);
        } catch { /* ligne tronquée */ }
        if (c) {
          if (enregistrer(compactages, o.uuid ?? o.timestamp + session + (agent ?? ''), c)) modifiee = true;
          continue;
        }
      }
      if (!l.includes('"usage"')) continue;
      lignes++;
      let o;
      try {
        o = JSON.parse(l);
      } catch {
        illisibles++;
        continue;
      }
      const m = o.message;
      if (m?.model === '<synthetic>') {
        if (!horodate(o)) continue; // sans horodatage, la remise à zéro est incalculable
        const texte = (Array.isArray(m.content) ? m.content : []).map(c => String(c?.text ?? '')).join(' ');
        const lim = limiteDuTexte(texte, o.timestamp);
        if (lim && enregistrer(limites, lim.cle, lim.valeur)) modifiee = true;
        continue;
      }
      if (o.type !== 'assistant' || !m?.usage || !m.model) continue;
      if (!horodate(o)) { // sans horodatage : ni jour ni semaine
        illisibles++;
        continue;
      }
      const lus = appelsDeLaLigne(o, { projet, cleProjet, session, sousAgent, agent });
      if (!lus.length) { // sans identifiant : la clé undefined écraserait les réponses entre elles
        illisibles++;
        continue;
      }
      const [[id, principal], ...conseiller] = lus;
      if (garder(appels, id, principal)) modifiee = true;
      const principalGarde = appels.get(id);
      for (const [idConseiller, appel] of conseiller) {
        if (garder(appels, idConseiller, appel)) modifiee = true;
        if (enregistrer(appels, idConseiller, rattacher(appels.get(idConseiller), principalGarde))) modifiee = true;
      }
    }
  } finally {
    rl.close();
    flux.destroy();
  }
  return { lignes, illisibles, modifiee };
}

// Signale une éventuelle dérive du format des journaux : la détection par texte exact en début de ligne
// (`api-request-shape` et `compact_boundary`) protège la confidentialité, mais deviendrait muette si Claude Code
// changeait l'ordre des clés. Seuil minimal pour éviter de polluer un tout petit jeu d'essai.
const SEUIL_DERIVE_REPONSES = 50;
const JOURS_DERIVE = 14;
export function detecterDeriveFormat({
  appels, compactages = [], formes = [], jours = JOURS_DERIVE, seuil = SEUIL_DERIVE_REPONSES,
  maintenant = Date.now(),
}) {
  const valeurs = x => (x instanceof Map ? [...x.values()] : [...(x ?? [])]);
  // Cowork s'est arrêté avant l'apparition d'api-request-shape : exclu du comptage (y compris avant #69 sans cleProjet)
  const estCowork = a => a?.cleProjet === null || (a?.cleProjet === undefined && a?.projet === 'Cowork');
  const appelsClaude = valeurs(appels).filter(a => !estCowork(a) && Number.isFinite(Date.parse(a?.ts)));
  if (appelsClaude.length < seuil) return null;
  const debut = maintenant - jours * JOUR_MS;
  let recents = 0;
  for (const a of appelsClaude) {
    const t = Date.parse(a.ts);
    if (t >= debut && t <= maintenant) recents++;
  }
  if (recents < seuil) return null;

  const listeFormes = valeurs(formes);
  const dansFenetre = x => { const t = Date.parse(x?.ts); return t >= debut && t <= maintenant; };
  const formesRecentes = listeFormes.filter(dansFenetre).length;
  const compactagesRecents = valeurs(compactages).filter(dansFenetre).length;
  if (formesRecentes === 0 && compactagesRecents === 0) {
    return `ATTENTION : aucune ligne api-request-shape ni compact_boundary sur les ${jours} derniers jours `
      + `(${recents} réponses) : format des journaux modifié ?`;
  }
  if (listeFormes.length > 0 && formesRecentes === 0) {
    return `ATTENTION : aucune ligne api-request-shape sur les ${jours} derniers jours (${recents} réponses) `
      + 'alors que l’archive en contient : format des journaux modifié ?';
  }
  return null;
}

const CLE_UNDEFINED = /^undefined(?::advisor:\d+)?$/;
function purgerClesUndefined(appels) {
  let purgee = false;
  for (const cle of appels.keys()) {
    if (cle === undefined || (typeof cle === 'string' && CLE_UNDEFINED.test(cle))) {
      appels.delete(cle);
      purgee = true;
    }
  }
  return purgee;
}

// Lit les journaux [{ f, racine, cowork }] nouveaux ou modifiés (parcourir) et complète les Map de l'archive (tables)
export async function lireJournaux(fichiers, tables, nomProjet, { complet = false, maintenant = Date.now() } = {}) {
  const etat = {
    appels: tables.appels,
    limites: tables.limites,
    releves: tables.releves,
    compactages: tables.compactages ?? new Map(),
    formes: tables.formes ?? new Map(),
    fichiers: tables.fichiers ?? new Map(),
  };
  const purgee = purgerClesUndefined(etat.appels);
  if (purgee) etat.fichiers.clear(); // force la relecture des journaux froids pour recalculer illisibles (#210)
  const bilan = await parcourir(
    fichiers, etat.fichiers, entree => lireFichierJournal(entree, etat, nomProjet), { complet, maintenant },
  );
  if (purgee) bilan.modifiee = true;
  const derive = detecterDeriveFormat({ ...etat, maintenant });
  if (derive) console.error(derive);
  return bilan;
}
