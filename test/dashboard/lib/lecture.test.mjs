// Tests de la lecture des journaux (lecture.mjs) sur des lignes écrites à la main, sans aucun contenu de message :
// jetons du conseiller (#14), détail 5 min / 1 h de l'écriture cache, archive corrigée par un journal encore présent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, statSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  appelsDeLaLigne, lireJournaux, lister, compactageDeLaLigne, formeDeLaLigne, lireArchive, ecrireArchive,
  limiteDuTexte, relevesDeLAppli, lireSonar, lireRelevesManuels, detecterDeriveFormat, famille,
  lireArchiveAntigravity, ecrireArchiveAntigravity,
} from '../../../plugin/dashboard/lib/lecture.mjs';
import { couts, INTEGRES } from '../../../plugin/dashboard/lib/tarifs.mjs';
import { HEURE_MS, JOUR_MS, MINUTE_MS } from '../../../plugin/dashboard/lib/temps.mjs';

const LIEU = { projet: 'p1', session: 's1', sousAgent: false };
const ligne = (usage, extra = {}) => ({
  type: 'assistant', timestamp: '2026-11-15T10:00:00.000Z',
  message: { id: 'msg_1', model: 'claude-opus-5-5', usage }, ...extra,
});
const cache = (cinqMin, uneHeure) => ({ ephemeral_5m_input_tokens: cinqMin, ephemeral_1h_input_tokens: uneHeure });
// Réponse avec conseiller, forme des journaux Claude Code (nombres inventés) : deux étapes « message » du modèle
// principal autour d'une étape du conseiller ; le détail du haut ne couvre que la première étape « message »
const AVEC_CONSEILLER = {
  input_tokens: 4, output_tokens: 244, cache_creation_input_tokens: 12323, cache_read_input_tokens: 140030,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 11142 },
  iterations: [
    { type: 'message', input_tokens: 2, cache_creation: cache(0, 11142) },
    {
      type: 'advisor_message', model: 'claude-fable-5-2', input_tokens: 77025, output_tokens: 1500,
      cache_creation_input_tokens: 2000, cache_read_input_tokens: 0, cache_creation: cache(2000, 0),
    },
    { type: 'message', input_tokens: 2, cache_creation: cache(1181, 0) },
  ],
};

test('sans iterations : une seule réponse, compteurs du haut, écriture sans détail comptée à 5 min', () => {
  const appels = appelsDeLaLigne(ligne({ input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30 }), LIEU);
  assert.deepEqual(appels, [['msg_1', {
    ts: '2026-11-15T10:00:00.000Z', projet: 'p1', session: 's1', sousAgent: false, agent: null, modele: 'Opus 5.5',
    entree: 10, ecritureCache: 30, ecriture1h: 0, ecriture5m: 30, lectureCache: 0, sortie: 20, reflexion: 0,
  }]]);
});

test('conseiller : une réponse de plus, à son modèle, clé <id>:advisor:<n> ; étapes « message » non recomptées', () => {
  const appels = appelsDeLaLigne(ligne(AVEC_CONSEILLER), LIEU);
  assert.deepEqual(appels.map(([id, a]) => [id, a.modele, a.entree, a.sortie]), [
    ['msg_1', 'Opus 5.5', 4, 244],
    ['msg_1:advisor:0', 'Fable 5.2', 77025, 1500],
  ]);
  const [, conseiller] = appels[1];
  assert.deepEqual([conseiller.ecritureCache, conseiller.ecriture5m, conseiller.ecriture1h], [2000, 2000, 0]);
});

test('conseiller Fable et Mythos, toutes versions : chacun à son modèle et à son tarif', () => {
  const etape = model => ({ type: 'advisor_message', model, input_tokens: 1000000, output_tokens: 0 });
  const usage = {
    input_tokens: 1, output_tokens: 1,
    iterations: ['claude-fable-5-2', 'claude-mythos-5-2', 'claude-fable-5-1', 'claude-mythos-5-1', 'claude-fable-5',
      'claude-mythos-5'].map(etape),
  };
  const appels = appelsDeLaLigne(ligne(usage), LIEU).slice(1);
  assert.deepEqual(appels.map(([id, a]) => [id, a.modele]), [
    ['msg_1:advisor:0', 'Fable 5.2'], ['msg_1:advisor:1', 'Mythos 5.2'], ['msg_1:advisor:2', 'Fable 5.1'],
    ['msg_1:advisor:3', 'Mythos 5.1'], ['msg_1:advisor:4', 'Fable 5'], ['msg_1:advisor:5', 'Mythos 5'],
  ]);
  // 1 million de jetons d'entrée = le prix d'entrée du modèle, même avec la seule liste intégrée (sans tarifs.json)
  const prix = appels.map(([, a]) => couts(a, { tarifs: INTEGRES, paliers: {} }).cout);
  assert.deepEqual(prix, [8, 8, 10, 10, 10, 10]);
});

test('étape du conseiller sans modèle, ou d\'un autre type : ignorée', () => {
  const usage = {
    input_tokens: 1, output_tokens: 1,
    iterations: [{ type: 'advisor_message', input_tokens: 5 }, { type: 'autre', model: 'claude-fable-5-2' }],
  };
  assert.equal(appelsDeLaLigne(ligne(usage), LIEU).length, 1);
});

test('écriture cache : détail 5 min / 1 h = somme des étapes « message » (l\'étape du conseiller à part)', () => {
  const [[, principal]] = appelsDeLaLigne(ligne(AVEC_CONSEILLER), LIEU);
  assert.equal(principal.ecritureCache, 12323);
  assert.equal(principal.ecriture1h, 11142);
  assert.equal(principal.ecriture5m, 1181);
});

test('écriture cache : une étape « message » sans détail → détail du haut', () => {
  const usage = {
    ...AVEC_CONSEILLER, cache_creation: cache(500, 9000),
    iterations: [AVEC_CONSEILLER.iterations[0], { type: 'message', cache_creation_input_tokens: 1181 }],
  };
  const [[, principal]] = appelsDeLaLigne(ligne(usage), LIEU);
  assert.equal(principal.ecriture1h, 9000);
  assert.equal(principal.ecriture5m, 500);
});

test('écriture cache : détail sans la clé 5 min → 0 à 5 min (pas le total), comme ccusage', () => {
  const usage = {
    input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 30,
    cache_creation: { ephemeral_1h_input_tokens: 30 },
  };
  const [[, principal]] = appelsDeLaLigne(ligne(usage), LIEU);
  assert.deepEqual([principal.ecriture5m, principal.ecriture1h], [0, 30]);
});

test('écriture cache : total absent → total du détail (jetons et coût d\'accord)', () => {
  const usage = {
    input_tokens: 1, output_tokens: 1,
    iterations: [{ type: 'message', cache_creation: cache(10, 0) }, { type: 'message', cache_creation: cache(0, 20) }],
  };
  const [[, principal]] = appelsDeLaLigne(ligne(usage), LIEU);
  assert.deepEqual([principal.ecritureCache, principal.ecriture5m, principal.ecriture1h], [30, 10, 20]);
});

// lireJournaux sur un vrai fichier temporaire : <racine>/<clé du dossier>/<session>.jsonl
async function lire(lignes, archive = new Map()) {
  const racine = mkdtempSync(join(tmpdir(), 'conso-lecture-'));
  try {
    const f = join(racine, 'C--projet', 'session-1.jsonl');
    mkdirSync(join(racine, 'C--projet'));
    writeFileSync(f, lignes.map(l => JSON.stringify(l)).join('\n') + '\n');
    const tables = { appels: archive, limites: new Map(), releves: new Map() };
    await lireJournaux([{ f, racine, cowork: false }], tables, cle => cle);
    return tables.appels;
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
}

test('archive : à sortie égale, la réponse relue dans un journal présent remplace l\'ancienne', async () => {
  const ancienne = {
    ...appelsDeLaLigne(ligne(AVEC_CONSEILLER), LIEU)[0][1], ecriture5m: 0, projet: 'ancien', session: 's-ancien',
  };
  // La réponse occupe deux lignes : la première, au compteur de sortie plus petit, ne doit pas bloquer la seconde
  const debut = ligne({ ...AVEC_CONSEILLER, output_tokens: 10 });
  const appels = await lire([debut, ligne(AVEC_CONSEILLER)], new Map([['msg_1', ancienne]]));
  assert.equal(appels.get('msg_1').ecriture5m, 1181);
  assert.equal(appels.get('msg_1').projet, 'ancien'); // rattachement d'origine gardé, compteurs relus
  assert.equal(appels.get('msg_1').cleProjet, undefined); // archive d'avant #69 : ne prend pas la clé du nouveau lieu
  // L'étape du conseiller, nouvelle, suit le rattachement de sa réponse principale
  const conseiller = appels.get('msg_1:advisor:0');
  assert.deepEqual([conseiller.modele, conseiller.projet, conseiller.session], ['Fable 5.2', 'ancien', 's-ancien']);
  assert.equal(conseiller.cleProjet, undefined);
});

test('archive (#69) : cleProjet brute enregistrée, préservée sur session reprise, null pour Cowork', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-lecture-'));
  try {
    const fOrig = join(racine, 'C--Users-moi-orig', 's-orig.jsonl');
    const fRep = join(racine, 'C--Users-moi-reprise', 's-reprise.jsonl');
    const fCw = join(racine, 'compte', 'org', 'local_abc', 'cw.jsonl');
    mkdirSync(join(racine, 'C--Users-moi-orig'), { recursive: true });
    mkdirSync(join(racine, 'C--Users-moi-reprise'), { recursive: true });
    mkdirSync(join(racine, 'compte', 'org', 'local_abc'), { recursive: true });
    writeFileSync(fOrig, JSON.stringify(ligne(AVEC_CONSEILLER)) + '\n');
    writeFileSync(fRep, JSON.stringify(ligne(AVEC_CONSEILLER)) + '\n');
    const ligneCw = ligne(
      { input_tokens: 5, output_tokens: 10 },
      { message: { id: 'msg_cw', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 10 } } },
    );
    writeFileSync(fCw, JSON.stringify(ligneCw) + '\n');
    const tables = { appels: new Map(), limites: new Map(), releves: new Map() };
    await lireJournaux([
      { f: fOrig, racine, cowork: false },
      { f: fRep, racine, cowork: false },
      { f: fCw, racine, cowork: true },
    ], tables, cle => `nom:${cle}`);
    const principal = tables.appels.get('msg_1');
    const conseiller = tables.appels.get('msg_1:advisor:0');
    assert.equal(principal.projet, 'nom:C--Users-moi-orig');
    assert.equal(principal.cleProjet, 'C--Users-moi-orig');
    assert.equal(principal.session, 's-orig');
    assert.equal(conseiller.cleProjet, 'C--Users-moi-orig');
    assert.equal(conseiller.projet, 'nom:C--Users-moi-orig');
    const cw = tables.appels.get('msg_cw');
    assert.equal(cw.projet, 'Cowork');
    assert.equal(cw.cleProjet, null);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('archive (#69) : entrée d\'avant #69 complète cleProjet sur même session, pas sur reprise', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-lecture-'));
  try {
    const fMeme = join(racine, 'C--Users-moi-orig', 's-orig.jsonl');
    const fAutre = join(racine, 'C--Users-moi-autre', 's-reprise.jsonl');
    mkdirSync(join(racine, 'C--Users-moi-orig'), { recursive: true });
    mkdirSync(join(racine, 'C--Users-moi-autre'), { recursive: true });
    const msg2 = ligne(AVEC_CONSEILLER, { message: { ...ligne(AVEC_CONSEILLER).message, id: 'msg_2' } });
    const msg3 = ligne(AVEC_CONSEILLER, { message: { ...ligne(AVEC_CONSEILLER).message, id: 'msg_3' } });
    writeFileSync(fMeme, [JSON.stringify(ligne(AVEC_CONSEILLER)), JSON.stringify(msg3)].join('\n') + '\n');
    writeFileSync(fAutre, [JSON.stringify(ligne(AVEC_CONSEILLER)), JSON.stringify(msg2)].join('\n') + '\n');
    const sansCle = (id, projet, session) => [id, {
      ...appelsDeLaLigne(ligne(AVEC_CONSEILLER), { projet, session, sousAgent: false })[0][1],
    }];
    const appels = new Map([
      sansCle('msg_1', 'nom:C--Users-moi-orig', 's-orig'),
      sansCle('msg_2', 'nom:C--Users-moi-ailleurs', 's-ailleurs'),
      // Même session, mais nom archivé par une ancienne règle (relecture DSH) : la clé brute doit quand même revenir
      sansCle('msg_3', 'AncienNom', 's-orig'),
    ]);
    await lireJournaux([
      { f: fMeme, racine, cowork: false },
      { f: fAutre, racine, cowork: false },
    ], { appels, limites: new Map(), releves: new Map() }, cle => `nom:${cle}`);
    // Même projet (fMeme) : cleProjet complétée sur la réponse et son conseiller, puis gardée devant fAutre
    assert.equal(appels.get('msg_1').projet, 'nom:C--Users-moi-orig');
    assert.equal(appels.get('msg_1').cleProjet, 'C--Users-moi-orig');
    assert.equal(appels.get('msg_1:advisor:0').cleProjet, 'C--Users-moi-orig');
    // Nom archivé différent, même session : rattachement d'origine gardé, clé brute complétée (renommage rétroactif)
    assert.equal(appels.get('msg_3').projet, 'AncienNom');
    assert.equal(appels.get('msg_3').cleProjet, 'C--Users-moi-orig');
    // Reprise dans un autre dossier (fAutre) : ni projet ni cleProjet du nouveau dossier ne sont pris
    assert.equal(appels.get('msg_2').projet, 'nom:C--Users-moi-ailleurs');
    assert.equal(appels.get('msg_2').cleProjet, undefined);
    assert.equal(appels.get('msg_2:advisor:0').projet, 'nom:C--Users-moi-ailleurs');
    assert.equal(appels.get('msg_2:advisor:0').cleProjet, undefined);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('archive : le conseiller déjà archivé suit sa réponse principale quand elle change de rattachement', async () => {
  const [[, principal], [, conseiller]] = appelsDeLaLigne(ligne(AVEC_CONSEILLER), LIEU);
  const archive = new Map([
    ['msg_1', { ...principal, sortie: 10, projet: 'ancien', session: 's-ancien' }],
    ['msg_1:advisor:0', { ...conseiller, projet: 'ancien', session: 's-ancien' }],
  ]);
  const appels = await lire([ligne(AVEC_CONSEILLER)], archive);
  assert.deepEqual([appels.get('msg_1').projet, appels.get('msg_1').sortie], ['C--projet', 244]);
  const relu = appels.get('msg_1:advisor:0');
  assert.deepEqual([relu.projet, relu.session, relu.sortie], ['C--projet', 'session-1', 1500]);
});

test('archive : sortie plus grande dans l\'archive reste ; même passage : première ligne gardée', async () => {
  const grande = { ...appelsDeLaLigne(ligne(AVEC_CONSEILLER), LIEU)[0][1], sortie: 999, projet: 'ancien' };
  const appels = await lire([ligne(AVEC_CONSEILLER)], new Map([['msg_1', grande]]));
  assert.deepEqual([appels.get('msg_1').sortie, appels.get('msg_1').projet], [999, 'ancien']);
  assert.equal(appels.get('msg_1:advisor:0').projet, 'ancien');

  const doublon = ligne(AVEC_CONSEILLER, { isSidechain: true });
  const deux = await lire([ligne(AVEC_CONSEILLER), doublon]);
  assert.equal(deux.get('msg_1').sousAgent, false);
});

// Compactages (24/11) : seuls l'heure, le déclencheur et les tailles sont gardés ; ceux des sous-agents aussi, avec
// leur agent
const COMPACT = {
  type: 'system', subtype: 'compact_boundary', timestamp: '2026-11-16T10:30:00.000Z', uuid: 'c-1',
  compactMetadata: { trigger: 'auto', preTokens: 300000, postTokens: 30000, durationMs: 9 },
};
// Forme de la requête (24/11) : l'ordre des champs est celui de Claude Code 2.1.3xx ; la forme elle-même n'est pas lue
const FORME = (ts, empreinte) => `{"type":"api-request-shape","sessionId":"session-1","shapeHash":"${empreinte}",`
  + `"timestamp":"${ts}","version":"2.1.321","shape":{"system":[{"type":"text","text":"consignes \\"usage\\""}]}}`;

test('compactage : ligne compact_boundary → heure, agent, déclencheur, tailles ; autre ligne → null', () => {
  assert.deepEqual(compactageDeLaLigne(COMPACT, 's1'),
    { ts: '2026-11-16T10:30:00.000Z', session: 's1', agent: null, declencheur: 'auto', avant: 300000, apres: 30000 });
  const bizarre = { ...COMPACT, compactMetadata: { trigger: 'x' } };
  assert.deepEqual(compactageDeLaLigne(bizarre, 's1', 'agent-1'),
    { ts: COMPACT.timestamp, session: 's1', agent: 'agent-1', declencheur: 'inconnu', avant: null, apres: null });
  assert.equal(compactageDeLaLigne({ ...COMPACT, subtype: 'autre' }, 's1'), null);
  assert.equal(compactageDeLaLigne({ ...COMPACT, timestamp: 'pas une date' }, 's1'), null);
});

test('forme : heure et empreinte lues dans le début de la ligne ; autre ligne ou champ illisible → null', () => {
  assert.deepEqual(formeDeLaLigne(FORME('2026-11-16T10:30:00.000Z', 'ee04036777dc7766'), 's1', 'agent-1'),
    { ts: '2026-11-16T10:30:00.000Z', session: 's1', agent: 'agent-1', empreinte: 'ee04036777dc7766' });
  assert.equal(formeDeLaLigne(FORME('pas une date', 'ee04036777dc7766'), 's1'), null);
  assert.equal(formeDeLaLigne(FORME('2026-11-16T10:30:00.000Z', 'pas-hexa'), 's1'), null);
  // Un message qui cite le mot ne commence pas par la forme exacte
  assert.equal(formeDeLaLigne('{"type":"user","text":"{\\"type\\":\\"api-request-shape\\"}"}', 's1'), null);
});

test('compactage et forme : lus dans la conversation principale et dans un sous-agent ; la réponse voisine est comptée', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-lecture-'));
  try {
    const principal = join(racine, 'C--projet', 'session-1.jsonl');
    const sous = join(racine, 'C--projet', 'session-1', 'subagents', 'agent-1.jsonl');
    mkdirSync(join(racine, 'C--projet', 'session-1', 'subagents'), { recursive: true });
    writeFileSync(principal, [JSON.stringify(COMPACT), FORME('2026-11-16T10:31:00.000Z', 'aaaa0000'),
      JSON.stringify(ligne(AVEC_CONSEILLER))].join('\n') + '\n');
    writeFileSync(sous, [JSON.stringify({ ...COMPACT, uuid: 'c-2' }), FORME('2026-11-16T10:32:00.000Z', 'bbbb1111')].join('\n') + '\n');
    const tables = { appels: new Map(), limites: new Map(), releves: new Map(), compactages: new Map(), formes: new Map() };
    const { lignes } = await lireJournaux([principal, sous].map(f => ({ f, racine, cowork: false })), tables, cle => cle);
    assert.deepEqual([...tables.compactages.keys()], ['c-1', 'c-2']);
    assert.deepEqual([...tables.compactages.values()].map(c => [c.session, c.agent]), [['session-1', null], ['session-1', 'agent-1']]);
    assert.deepEqual([...tables.formes.values()].map(f => [f.agent, f.empreinte]), [[null, 'aaaa0000'], ['agent-1', 'bbbb1111']]);
    assert.equal(lignes, 1); // la forme, qui cite « usage », n'est pas lue comme une ligne de compteurs
    assert.ok(tables.appels.has('msg_1'));
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('archive : une archive d\'avant le 24/11 (sans compactages) se lit ; compactages de mauvaise forme → erreur', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-archive-'));
  try {
    const f = join(dossier, 'archive-appels.json');
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {} }));
    assert.equal(lireArchive(f).compactages.size, 0);
    assert.equal(lireArchive(f).formes.size, 0);
    // Les formes survivent à une écriture puis une relecture de l'archive
    const formes = new Map([['s/ /t', { ts: '2026-11-16T10:00:00Z', session: 's', agent: null, empreinte: 'aaaa' }]]);
    ecrireArchive(f, { appels: new Map(), limites: new Map(), releves: new Map(), formes });
    assert.deepEqual([...lireArchive(f).formes.values()], [...formes.values()]);
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {}, compactages: [] }));
    assert.throws(() => lireArchive(f), /forme inattendue/);
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {}, formes: [] }));
    assert.throws(() => lireArchive(f), /forme inattendue/);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('limites <synthetic> : session (5 h), hebdo tous modèles et hebdo Fable reconnus', async () => {
  const ts = '2026-11-18T14:00:00.000Z';
  assert.deepEqual(limiteDuTexte("You've hit your session limit · resets 5pm", ts), {
    cle: ts + 'session', valeur: { ts, type: '5h', h: 17, min: 0 },
  });
  assert.deepEqual(limiteDuTexte("You've hit your weekly limit · resets 11am", ts), {
    cle: ts + 'weekly', valeur: { ts, type: 'hebdo', h: 11, min: 0 },
  });
  assert.deepEqual(limiteDuTexte("You've hit your Fable weekly limit · resets 11:30am", ts), {
    cle: ts + 'fable', valeur: { ts, type: 'fable', h: 11, min: 30 },
  });
  assert.deepEqual(limiteDuTexte("You've hit your weekly Fable limit · resets Nov 22, 11pm", ts), {
    cle: ts + 'fable', valeur: { ts, type: 'fable', h: 23, min: 0, mois: 11, jour: 22 },
  });
  assert.deepEqual(limiteDuTexte("You've hit your Fable 5.2 limit · resets Nov 22 at 12am", ts), {
    cle: ts + 'fable', valeur: { ts, type: 'fable', h: 0, min: 0, mois: 11, jour: 22 },
  });

  // Lecture complète dans un journal temporaire : bandeau <synthetic> Fable + rate_limit_event avec seven_day_fable
  const racine = mkdtempSync(join(tmpdir(), 'conso-fable-'));
  try {
    const f = join(racine, 'C--projet', 'session-1.jsonl');
    mkdirSync(join(racine, 'C--projet'));
    const lignes = [
      {
        type: 'assistant', timestamp: ts,
        message: {
          model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 },
          content: [{ type: 'text', text: "You've hit your Fable weekly limit · resets 11am (Europe/Paris)" }],
        },
      },
      {
        type: 'rate_limit_event', uuid: 'rl-1', timestamp: '2026-11-18T10:00:00.000Z',
        rate_limit_info: {
          unifiedWindows: {
            five_hour: { utilization: 0.25, resetsAt: 1763470800 },
            seven_day: { utilization: 0.4, resetsAt: 1763805600 },
            seven_day_fable: { utilization: 0.55, resetsAt: 1763805600 },
          },
        },
      },
    ];
    writeFileSync(f, lignes.map(l => JSON.stringify(l)).join('\n') + '\n');
    const tables = { appels: new Map(), limites: new Map(), releves: new Map() };
    await lireJournaux([{ f, racine, cowork: false }], tables, cle => cle);
    assert.deepEqual(tables.limites.get(ts + 'fable'), { ts, type: 'fable', h: 11, min: 0 });
    const [rel] = relevesDeLAppli(tables.releves);
    assert.equal(rel.fable, 55);
    assert.equal(rel.fableReset, new Date(1763805600 * 1000).toISOString());
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('relevés Fable : rate_limit_event (clé canonique ou variante), sonar et readings.json', () => {
  // Variante de clé dans unifiedWindows + absence de fenêtre Fable → null sans erreur
  const map = new Map([
    ['r1', { ts: '2026-11-18T10:00:00Z', w: { fable_weekly: { utilization: 0.3, resetsAt: 1763805600 } } }],
    ['r2', { ts: '2026-11-18T11:00:00Z', w: { seven_day: { utilization: 0.2, resetsAt: 1763805600 } } }],
  ]);
  const [avecFable, sansFable] = relevesDeLAppli(map);
  assert.equal(avecFable.fable, 30);
  assert.equal(avecFable.fableReset, new Date(1763805600 * 1000).toISOString());
  assert.equal(sansFable.fable, null);
  assert.equal(sansFable.fableReset, null);

  const dossier = mkdtempSync(join(tmpdir(), 'conso-sonar-'));
  try {
    const fSonar = join(dossier, 'quota-log.jsonl');
    writeFileSync(fSonar, [
      JSON.stringify({
        ts: '2026-11-18T12:00:00Z',
        five_hour: { pct: 20, resets_at: '2026-11-18T15:00:00Z' },
        seven_day: { pct: 35, resets_at: '2026-11-22T10:00:00Z' },
        seven_day_fable: { pct: 50, resets_at: '2026-11-22T10:00:00Z' },
      }),
      JSON.stringify({
        ts: '2026-11-18T13:00:00Z',
        seven_day: { pct: 36, resets_at: '2026-11-22T10:00:00Z' },
      }),
    ].join('\n') + '\n');
    const lusSonar = lireSonar(fSonar);
    assert.equal(lusSonar.length, 2);
    assert.deepEqual([lusSonar[0].fable, lusSonar[0].fableReset], [50, '2026-11-22T10:00:00Z']);
    assert.deepEqual([lusSonar[1].fable, lusSonar[1].fableReset], [null, null]);

    const fManuel = join(dossier, 'readings.json');
    writeFileSync(fManuel, JSON.stringify([
      { ts: '2026-11-18T14:00:00Z', fable: 65, fableReset: '2026-11-22T10:00:00Z' },
    ]));
    const lusManuels = lireRelevesManuels(fManuel);
    assert.deepEqual([lusManuels[0].fable, lusManuels[0].fableReset], [65, '2026-11-22T10:00:00Z']);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('lireJournaux : un fichier illisible ou absent est signalé sans perdre les autres journaux', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-tol-'));
  const consoleErreur = console.error;
  const alertes = [];
  console.error = (...args) => alertes.push(args.join(' '));
  try {
    const fValide = join(racine, 'C--projet', 'valide.jsonl');
    const fAbsent = join(racine, 'C--projet', 'supprime.jsonl');
    const fDossier = join(racine, 'C--projet', 'piege.jsonl');
    mkdirSync(fDossier, { recursive: true });
    writeFileSync(fValide, JSON.stringify(ligne({ input_tokens: 10, output_tokens: 20 })) + '\n');

    const tables = { appels: new Map(), limites: new Map(), releves: new Map() };
    const res = await lireJournaux(
      [fAbsent, fDossier, fValide].map(f => ({ f, racine, cowork: false })),
      tables,
      cle => cle,
    );
    assert.equal(res.fichiersEnEchec, 2);
    assert.equal(res.lignes, 1);
    assert.equal(tables.appels.size, 1);
    assert.ok(tables.appels.has('msg_1'));
    assert.equal(alertes.length, 2);
    assert.match(alertes[0], /supprime\.jsonl/);
    assert.match(alertes[1], /piege\.jsonl/);
  } finally {
    console.error = consoleErreur;
    rmSync(racine, { recursive: true, force: true });
  }
});

test('lister : ignore les liens symboliques cassés et les boucles de dossiers sans planter', t => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-sym-'));
  try {
    const sous = join(racine, 'projet');
    mkdirSync(sous);
    const vrai = join(sous, 'ok.jsonl');
    writeFileSync(vrai, '{}\n');
    try {
      symlinkSync(join(racine, 'inexistant.jsonl'), join(sous, 'casse.jsonl'), 'file');
      symlinkSync(racine, join(sous, 'boucle'), 'dir');
    } catch (e) {
      if (e.code === 'EPERM') {
        t.skip('Création de liens symboliques refusée par le système (EPERM)');
        return;
      }
      throw e;
    }
    const trouves = lister(racine);
    assert.deepEqual(trouves, [vrai]);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('lireArchive : une archive corrompue continue de stopper net avant toute écriture', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-arch-err-'));
  try {
    const f = join(dossier, 'archive-appels.json');
    writeFileSync(f, '{corrompu');
    assert.throws(() => lireArchive(f), /archive illisible, rien n'est écrit/);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

function avecConsoleErreur(fn) {
  const origine = console.error;
  const alertes = [];
  console.error = (...args) => alertes.push(args.join(' '));
  try {
    return { resultat: fn(), alertes };
  } finally {
    console.error = origine;
  }
}

async function avecConsoleErreurAsync(fn) {
  const origine = console.error;
  const alertes = [];
  console.error = (...args) => alertes.push(args.join(' '));
  try {
    return { resultat: await fn(), alertes };
  } finally {
    console.error = origine;
  }
}

test('lireRelevesManuels (#96) : écarte les pourcentages invalides avec avertissement', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-rel-val-'));
  try {
    const f = join(dossier, 'readings.json');
    writeFileSync(f, JSON.stringify([
      { ts: '2026-11-18T10:00:00Z', hebdo: 40, cinqH: 0, fable: 100 },
      { ts: '2026-11-18T11:00:00Z', hebdo: '50' },
      { ts: '2026-11-18T12:00:00Z', hebdo: -5, cinqH: 25 },
      { ts: '2026-11-18T13:00:00Z', fable: 101 },
      { ts: '2026-11-18T14:00:00Z', hebdo: null, cinqH: 15 },
      { ts: 'pas-une-date', hebdo: 30 },
    ]));
    const { resultat, alertes } = avecConsoleErreur(() => lireRelevesManuels(f));
    assert.equal(resultat.length, 2);
    assert.equal(resultat[0].hebdo, 40);
    assert.equal(resultat[0].cinqH, 0);
    assert.equal(resultat[0].fable, 100);
    assert.equal(resultat[1].hebdo, null);
    assert.equal(resultat[1].cinqH, 15);
    assert.ok(alertes.some(a => /hebdo/.test(a)));
    assert.ok(alertes.some(a => /fable/.test(a)));
    assert.ok(alertes.some(a => /ts/.test(a)));
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('lireSonar (#96) : ENOENT silencieux, autre erreur signalée, lignes malformées comptées', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-sonar-err-'));
  try {
    const absent = avecConsoleErreur(() => lireSonar(join(dossier, 'absent.jsonl')));
    assert.deepEqual(absent.resultat, []);
    assert.deepEqual(absent.alertes, []);

    const dirPiege = join(dossier, 'piege.jsonl');
    mkdirSync(dirPiege);
    const echec = avecConsoleErreur(() => lireSonar(dirPiege));
    assert.deepEqual(echec.resultat, []);
    assert.equal(echec.alertes.length, 1);
    assert.match(echec.alertes[0], /ATTENTION.*sonar/);

    const fMalforme = join(dossier, 'quota-log.jsonl');
    writeFileSync(fMalforme, [
      JSON.stringify({ ts: '2026-11-18T12:00:00Z', seven_day: { pct: 35, resets_at: '2026-11-22T10:00:00Z' } }),
      '{json-casse',
      JSON.stringify({ pasDeTs: true }),
      '',
    ].join('\n'));
    const partiel = avecConsoleErreur(() => lireSonar(fMalforme));
    assert.equal(partiel.resultat.length, 1);
    assert.equal(partiel.alertes.length, 1);
    assert.match(partiel.alertes[0], /ATTENTION.*2 ligne/);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('lireSonar (#130) : ne garde que les relevés de Claude Code, avec ou sans champ source', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-sonar-src-'));
  const consoleLog = console.log;
  const infos = [];
  console.log = (...args) => infos.push(args.join(' '));
  try {
    const f = join(dossier, 'quota-log.jsonl');
    const releve = (pct, plus) => JSON.stringify({
      ts: '2026-11-18T12:00:00Z', ...plus, seven_day: { pct, resets_at: '2026-11-22T10:00:00Z' },
    });
    writeFileSync(f, [releve(10), releve(11, { source: 'claude-code' })].join('\n'));
    assert.deepEqual(lireSonar(f).map(r => r.hebdo), [10, 11]);
    assert.deepEqual(infos, []);

    writeFileSync(f, [
      releve(10),
      releve(90, { source: 'antigravity', pool: 'gemini' }),
      releve(80, { source: 'antigravity', pool: '3p' }),
      releve(70, { source: 'inconnue' }),
      releve(60, { source: '' }),
      releve(50, { source: null }),
      releve(12),
    ].join('\n'));
    const { resultat, alertes } = avecConsoleErreur(() => lireSonar(f));
    assert.deepEqual(resultat.map(r => r.hebdo), [10, 12]);
    assert.deepEqual(resultat.map(r => r.source), ['sonar', 'sonar']);
    assert.deepEqual(alertes, []);
    assert.equal(infos.length, 1);
    assert.match(infos[0], /5 relevé\(s\) d'une autre source/);
  } finally {
    console.log = consoleLog;
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('dérive de format (#96) : alerte sur volume récent sans forme/compactage, silencieuse sur petit jeu',
  async () => {
    const t0 = Date.parse('2026-12-10T10:00:00.000Z');
    const appel = (i, ageJours = 0) => ({
      ts: new Date(t0 - ageJours * JOUR_MS + i * MINUTE_MS).toISOString(),
      cleProjet: 'C--projet',
    });

    // Petit jeu de 2 messages : aucune alerte
    assert.equal(detecterDeriveFormat({
      appels: new Map([['a', appel(0)], ['b', appel(1)]]), maintenant: t0 + HEURE_MS,
    }), null);

    // Volume significatif récent (60 réponses) sans forme ni compactage : alerte déclenchée
    const beaucoup = new Map(Array.from({ length: 60 }, (_, i) => [`m${i}`, appel(i)]));
    const alerte = detecterDeriveFormat({
      appels: beaucoup, compactages: new Map(), formes: new Map(), maintenant: t0 + 2 * HEURE_MS,
    });
    assert.match(alerte, /^ATTENTION :/);

    // Une forme récente présente : aucune alerte
    const formesRecentes = new Map([['f1', { ts: new Date(t0).toISOString() }]]);
    assert.equal(detecterDeriveFormat({
      appels: beaucoup, compactages: new Map(), formes: formesRecentes, maintenant: t0 + 2 * HEURE_MS,
    }), null);

    // Ancienne forme (> 14 j) mais aucune récente malgré 60 réponses récentes : alerte déclenchée
    const formesAnciennes = new Map([['f0', { ts: new Date(t0 - 20 * JOUR_MS).toISOString() }]]);
    assert.match(detecterDeriveFormat({
      appels: beaucoup, compactages: new Map(), formes: formesAnciennes, maintenant: t0 + 2 * HEURE_MS,
    }), /^ATTENTION :/);

    // Archive inactive (> 14 j avant maintenant) ou Cowork seul (même sans cleProjet) : aucune alerte
    assert.equal(detecterDeriveFormat({
      appels: beaucoup, compactages: new Map(), formes: new Map(), maintenant: t0 + 30 * JOUR_MS,
    }), null);
    const coworkSeul = new Map(Array.from({ length: 60 }, (_, i) => [`c${i}`, {
      ts: new Date(t0 + i * MINUTE_MS).toISOString(), projet: 'Cowork',
    }]));
    assert.equal(detecterDeriveFormat({
      appels: coworkSeul, compactages: new Map(), formes: new Map(), maintenant: t0 + 2 * HEURE_MS,
    }), null);

    // Déclenchement réel via lireJournaux sur 60 messages récents sans forme ni compactage
    const racine = mkdtempSync(join(tmpdir(), 'conso-derive-'));
    try {
      const f = join(racine, 'C--projet', 'session-1.jsonl');
      mkdirSync(join(racine, 'C--projet'));
      const debutRecent = Date.now() - 2 * HEURE_MS;
      const contenu = Array.from({ length: 60 }, (_, i) => JSON.stringify(ligne(
        { input_tokens: 1, output_tokens: 2 },
        {
          timestamp: new Date(debutRecent + i * MINUTE_MS).toISOString(),
          message: { id: `msg_${i}`, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 2 } },
        },
      ))).join('\n') + '\n';
      writeFileSync(f, contenu);
      const tables = { appels: new Map(), limites: new Map(), releves: new Map() };
      const { alertes } = await avecConsoleErreurAsync(() =>
        lireJournaux([{ f, racine, cowork: false }], tables, cle => cle));
      assert.equal(alertes.length, 1);
      assert.match(alertes[0], /^ATTENTION :/);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

test('rattachement (#96) : session reprise recopiant un sous-agent conserve agent et sousAgent', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-ratt-agent-'));
  try {
    const fSous = join(racine, 'C--projet', 's-orig', 'subagents', 'agent-1.jsonl');
    const fReprise = join(racine, 'C--projet', 's-reprise.jsonl');
    mkdirSync(join(racine, 'C--projet', 's-orig', 'subagents'), { recursive: true });
    const msg = ligne(AVEC_CONSEILLER);
    writeFileSync(fSous, JSON.stringify(msg) + '\n');
    writeFileSync(fReprise, JSON.stringify(msg) + '\n');

    const tables = { appels: new Map(), limites: new Map(), releves: new Map() };
    await lireJournaux([
      { f: fSous, racine, cowork: false },
      { f: fReprise, racine, cowork: false },
    ], tables, cle => cle);

    const principal = tables.appels.get('msg_1');
    const conseiller = tables.appels.get('msg_1:advisor:0');
    assert.equal(principal.session, 's-orig');
    assert.equal(principal.sousAgent, true);
    assert.equal(principal.agent, 'agent-1');
    assert.equal(conseiller.session, 's-orig');
    assert.equal(conseiller.sousAgent, true);
    assert.equal(conseiller.agent, 'agent-1');

    // Archive antérieure sans champ agent : complétée sur même session, pas sur session reprise
    const sansAgent = (session, sousAgent) => ({
      ...appelsDeLaLigne(msg, { projet: 'C--projet', session, sousAgent })[0][1],
    });
    const mOrig = sansAgent('s-orig', true);
    const mReprise = sansAgent('s-autre', false);
    delete mOrig.agent;
    delete mReprise.agent;
    const archAncienne = new Map([['msg_1', mOrig], ['msg_2', mReprise]]);
    const fOrigSous = join(racine, 'C--projet', 's-orig', 'subagents', 'agent-9.jsonl');
    writeFileSync(fOrigSous, JSON.stringify(msg) + '\n');
    const msg2 = ligne(AVEC_CONSEILLER, { message: { ...msg.message, id: 'msg_2' } });
    writeFileSync(fReprise, JSON.stringify(msg2) + '\n');
    await lireJournaux([
      { f: fOrigSous, racine, cowork: false },
      { f: fReprise, racine, cowork: false },
    ], { appels: archAncienne, limites: new Map(), releves: new Map() }, cle => cle);
    assert.equal(archAncienne.get('msg_1').agent, 'agent-9');
    assert.equal(archAncienne.get('msg_2').agent, undefined);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('archive (#99) : champ fichiers rétrocompatible, persisté et validé strictement', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-arch-fichiers-'));
  try {
    const f = join(dossier, 'archive-appels.json');
    // Ancienne archive sans fichiers : Map vide
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {} }));
    assert.equal(lireArchive(f).fichiers.size, 0);

    // Persistance de fichiers (mtimeMs peut être fractionnaire, taille/lignes/illisibles entiers ≥ 0)
    const fichiers = new Map([
      ['/tmp/a.jsonl', { taille: 120, mtimeMs: 1700000000000.25, lignes: 3, illisibles: 1 }],
    ]);
    ecrireArchive(f, { appels: new Map(), limites: new Map(), releves: new Map(), fichiers });
    assert.deepEqual([...lireArchive(f).fichiers.entries()], [...fichiers.entries()]);

    // Archive racine null : erreur de forme (jamais TypeError brute)
    writeFileSync(f, 'null');
    assert.throws(() => lireArchive(f), /archive de forme inattendue/);

    // Formes invalides refusées (y compris flottants sur taille/lignes/illisibles)
    const invalides = [
      [],
      null,
      { '/a': null },
      { '/a': [] },
      { '/a': { taille: -1, mtimeMs: 1, lignes: 0, illisibles: 0 } },
      { '/a': { taille: 10.5, mtimeMs: 1, lignes: 0, illisibles: 0 } },
      { '/a': { taille: 10, mtimeMs: 1, lignes: 1.5, illisibles: 0 } },
      { '/a': { taille: 10, mtimeMs: 1, lignes: 0, illisibles: 0.5 } },
      { '/a': { taille: 10, mtimeMs: 1, lignes: 0 } },
      { '/a': { taille: '10', mtimeMs: 1, lignes: 0, illisibles: 0 } },
    ];
    for (const mauvais of invalides) {
      writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {}, fichiers: mauvais }));
      assert.throws(() => lireArchive(f), /forme inattendue/);
    }
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('lireJournaux (#99) : incrémental, garde fichier chaud, modification, troncature, purge et --full', async () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-inc-'));
  try {
    const dir = join(racine, 'C--projet');
    mkdirSync(dir, { recursive: true });
    const f1 = join(dir, 's1.jsonl');
    const f2 = join(dir, 's2.jsonl');
    const msg = (id, out = 20) => JSON.stringify(ligne(
      { input_tokens: 10, output_tokens: out },
      { message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: out } } },
    ));
    writeFileSync(f1, [msg('m1'), '{"usage":tronquee}'].join('\n') + '\n');
    writeFileSync(f2, msg('m2') + '\n');
    const froid = new Date(Date.now() - 60_000);
    utimesSync(f1, froid, froid);
    utimesSync(f2, froid, froid);
    const maintenant = Date.now();

    const tables = {
      appels: new Map(), limites: new Map(), releves: new Map(),
      compactages: new Map(), formes: new Map(), fichiers: new Map(),
    };
    const entrees = [f1, f2].map(f => ({ f, racine, cowork: false }));

    // 1er passage : lit tout et peuple fichiers
    const r1 = await lireJournaux(entrees, tables, cle => cle, { maintenant });
    assert.deepEqual(
      { lignes: r1.lignes, illisibles: r1.illisibles, modifiee: r1.modifiee, fichiersRelus: r1.fichiersRelus },
      { lignes: 3, illisibles: 1, modifiee: true, fichiersRelus: 2 },
    );
    assert.equal(tables.fichiers.size, 2);

    // 2e passage sans changement : 0 fichier relu, mêmes compteurs, modifiee === false
    const r2 = await lireJournaux(entrees, tables, cle => cle, { maintenant });
    assert.deepEqual(
      { lignes: r2.lignes, illisibles: r2.illisibles, modifiee: r2.modifiee, fichiersRelus: r2.fichiersRelus },
      { lignes: 3, illisibles: 1, modifiee: false, fichiersRelus: 0 },
    );

    // Ajout dans f2 (froid) : seul f2 est relu
    writeFileSync(f2, [msg('m2'), msg('m3', 30)].join('\n') + '\n');
    const froid2 = new Date(Date.now() - 30_000);
    utimesSync(f2, froid2, froid2);
    const r3 = await lireJournaux(entrees, tables, cle => cle, { maintenant });
    assert.equal(r3.fichiersRelus, 1);
    assert.equal(r3.modifiee, true);
    assert.equal(r3.lignes, 4);
    assert.ok(tables.appels.has('m3'));

    // Troncature de f2 (taille réduite, froid) : seul f2 est relu
    writeFileSync(f2, msg('m4', 40) + '\n');
    const froid3 = new Date(Date.now() - 20_000);
    utimesSync(f2, froid3, froid3);
    const r4 = await lireJournaux(entrees, tables, cle => cle, { maintenant });
    assert.equal(r4.fichiersRelus, 1);
    assert.equal(r4.modifiee, true);
    assert.ok(tables.appels.has('m4'));
    assert.ok(tables.appels.has('m2')); // les anciens compteurs restent dans l'archive

    // Fichier chaud (mtime === maintenant) : réponses comptées mais entrée retirée de tables.fichiers
    writeFileSync(f2, [msg('m4', 40), msg('m5', 50)].join('\n') + '\n');
    const stChaud = statSync(f2);
    const rChaud = await lireJournaux(entrees, tables, cle => cle, { maintenant: stChaud.mtimeMs });
    assert.equal(rChaud.fichiersRelus, 1);
    assert.equal(rChaud.modifiee, true);
    assert.ok(tables.appels.has('m5'));
    assert.equal(tables.fichiers.has(resolve(f2)), false);

    // Une fois refroidi (+5 s), f2 est relu et figé dans tables.fichiers
    const rRefroidi = await lireJournaux(entrees, tables, cle => cle, { maintenant: stChaud.mtimeMs + 5000 });
    assert.equal(rRefroidi.fichiersRelus, 1);
    assert.equal(rRefroidi.modifiee, true);
    assert.equal(tables.fichiers.has(resolve(f2)), true);

    // Entrée déjà en cache mais dans la fenêtre chaude (±2 s) : n'est PAS sautée et est retirée du cache
    const rDejaCacheChaud = await lireJournaux(entrees, tables, cle => cle, { maintenant: stChaud.mtimeMs });
    assert.equal(rDejaCacheChaud.fichiersRelus, 1);
    assert.equal(rDejaCacheChaud.modifiee, true);
    assert.equal(tables.fichiers.has(resolve(f2)), false);

    // Refroidi à nouveau avant le test de purge
    await lireJournaux(entrees, tables, cle => cle, { maintenant: stChaud.mtimeMs + 5000 });
    assert.equal(tables.fichiers.has(resolve(f2)), true);

    // Purge : f2 absent du listage → retiré de tables.fichiers mais compteurs conservés
    const rPurge = await lireJournaux([{ f: f1, racine, cowork: false }], tables, cle => cle, {
      maintenant: stChaud.mtimeMs + 5000,
    });
    assert.equal(rPurge.fichiersRelus, 0);
    assert.equal(rPurge.modifiee, true);
    assert.equal(tables.fichiers.has(resolve(f2)), false);
    assert.ok(tables.appels.has('m5'));

    // Mode complet (--full) : relit f1 même inchangé
    const rComplet = await lireJournaux([{ f: f1, racine, cowork: false }], tables, cle => cle, {
      complet: true, maintenant: stChaud.mtimeMs + 5000,
    });
    assert.equal(rComplet.fichiersRelus, 1);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});

test('famille (#131) : identifiants Opus 5.6 et Sonnet 5.6 avec date, [1m] ou suffixe', () => {
  assert.equal(famille('claude-opus-5-6'), 'Opus 5.6');
  assert.equal(famille('claude-opus-5-6-20261221'), 'Opus 5.6');
  assert.equal(famille('claude-opus-5-6-20261221[1m]'), 'Opus 5.6');
  assert.equal(famille('claude-sonnet-5-6'), 'Sonnet 5.6');
  assert.equal(famille('claude-sonnet-5-6-20261221:beta'), 'Sonnet 5.6');
});

test('archive Antigravity (#130) : aller-retour, absente → nouvelle, illisible ou inattendue → erreur', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-archive-antigravity-'));
  try {
    const f = join(dossier, 'archive-antigravity.json');
    const vide = lireArchiveAntigravity(f);
    assert.equal(vide.nouvelle, true);
    assert.equal(vide.reponses.size, 0);

    const tables = {
      reponses: new Map([['c:1:t', { ts: 't', sortie: 5, reflexion: null }]]),
      compactages: new Map([['c:2:t', { ts: 't', entree: 9 }]]),
      conversations: new Map([['c', { dossiers: ['/x'], parent: null }], ['d', { dossiers: [], parent: 'c' }]]),
      fichiers: new Map([['/x/transcript.jsonl', { taille: 10, mtimeMs: 5, lignes: 2, illisibles: 0 }]]),
    };
    ecrireArchiveAntigravity(f, tables);
    assert.deepEqual(lireArchiveAntigravity(f), { ...tables, nouvelle: false });

    writeFileSync(f, '{"reponses":{');
    assert.throws(() => lireArchiveAntigravity(f), /archive illisible, rien n'est écrit/);
    const ok = { reponses: {}, compactages: {}, fichiers: {} };
    // Archive d'avant la table des conversations : lue, table vide
    writeFileSync(f, JSON.stringify(ok));
    assert.deepEqual(lireArchiveAntigravity(f).conversations, new Map());
    const conversation = c => ({ ...ok, conversations: { a: c } });
    const inattendues = [
      { ...ok, conversations: null }, { ...ok, conversations: [] }, conversation(null), conversation({ parent: null }),
      conversation({ dossiers: [3], parent: null }), conversation({ dossiers: [] }),
      null, [], {}, { ...ok, reponses: undefined }, { ...ok, reponses: [] }, { ...ok, reponses: { a: null } },
      { ...ok, compactages: undefined }, { ...ok, compactages: { a: 3 } }, { ...ok, fichiers: undefined },
      { ...ok, fichiers: { a: { taille: -1, mtimeMs: 0, lignes: 0, illisibles: 0 } } },
      // Archive de Claude Code copiée sous ce nom
      { appels: {}, limites: {}, releves: {}, fichiers: {} },
    ];
    for (const contenu of inattendues) {
      writeFileSync(f, JSON.stringify(contenu));
      assert.throws(() => lireArchiveAntigravity(f), /forme inattendue/, JSON.stringify(contenu));
    }
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('appelsDeLaLigne (#210) : sans identifiant chaîne non vide → [], sinon repli id → requestId → uuid', () => {
  assert.deepEqual(appelsDeLaLigne({}, LIEU), []);
  assert.deepEqual(appelsDeLaLigne({ message: {} }, LIEU), []);
  const usage = { input_tokens: 10, output_tokens: 20 };
  const sansId = (idMsg, extra = {}, u = usage) => ({
    type: 'assistant', timestamp: '2026-11-15T10:00:00.000Z',
    message: { ...(idMsg === undefined ? {} : { id: idMsg }), model: 'claude-opus-5-5', usage: u }, ...extra,
  });
  for (const invalide of [undefined, null, '', '   ', 'undefined', ' undefined ', 123, {}]) {
    assert.deepEqual(appelsDeLaLigne(sansId(invalide), LIEU), []);
    const avecConseiller = sansId(invalide, { requestId: invalide, uuid: invalide }, AVEC_CONSEILLER);
    assert.deepEqual(appelsDeLaLigne(avecConseiller, LIEU), []);
  }
  // Identifiant valide entouré d'espaces : conservé tel quel sans trim (rétrocompatibilité des clés d'archive)
  const avecEspaces = appelsDeLaLigne(sansId(' msg_1 '), LIEU);
  assert.deepEqual(avecEspaces.map(([id]) => id), [' msg_1 ']);
  // Repli message.id vide/invalide → requestId valide, puis requestId vide/invalide → uuid valide
  const viaReq = appelsDeLaLigne(sansId('   ', { requestId: 'req_42', uuid: 'uuid_99' }), LIEU);
  assert.deepEqual(viaReq.map(([id]) => id), ['req_42']);
  const viaReqLiteral = appelsDeLaLigne(sansId('undefined', { requestId: 'req_44' }), LIEU);
  assert.deepEqual(viaReqLiteral.map(([id]) => id), ['req_44']);
  const viaReqNonChaine = appelsDeLaLigne(sansId(123, { requestId: 'req_43' }), LIEU);
  assert.deepEqual(viaReqNonChaine.map(([id]) => id), ['req_43']);
  const viaUuid = appelsDeLaLigne(sansId(null, { requestId: '  ', uuid: 'uuid_77' }, AVEC_CONSEILLER), LIEU);
  assert.deepEqual(viaUuid.map(([id]) => id), ['uuid_77', 'uuid_77:advisor:0']);
  const viaUuidNonChaine = appelsDeLaLigne(sansId('', { requestId: {}, uuid: 'uuid_78' }), LIEU);
  assert.deepEqual(viaUuidNonChaine.map(([id]) => id), ['uuid_78']);
});

test('lireJournaux (#210) : lignes assistant sans identifiant comptées en illisibles et purge archive',
  async () => {
    const racine = mkdtempSync(join(tmpdir(), 'conso-sans-id-'));
    try {
      const dir = join(racine, 'C--projet');
      mkdirSync(dir, { recursive: true });
      const f = join(dir, 's1.jsonl');
      const sansId1 = {
        type: 'assistant', timestamp: '2026-11-15T10:00:00.000Z',
        message: { model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
      };
      const sansId2 = {
        type: 'assistant', timestamp: '2026-11-15T10:01:00.000Z', requestId: '   ', uuid: 'undefined',
        message: { id: '', model: 'claude-opus-5-5', usage: AVEC_CONSEILLER },
      };
      const valide = {
        type: 'assistant', timestamp: '2026-11-15T10:02:00.000Z',
        message: { id: 'msg_ok', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 15 } },
      };
      writeFileSync(f, [sansId1, sansId2, valide].map(o => JSON.stringify(o)).join('\n') + '\n');
      const froid = new Date(Date.now() - 60_000);
      utimesSync(f, froid, froid);
      const st = statSync(f);
      const maintenant = Date.now();
      const ancien = appelsDeLaLigne(ligne({ input_tokens: 1, output_tokens: 2 }), LIEU)[0][1];

      // Archive héritée polluée par 'undefined' / 'undefined:advisor:0', avec une vieille réponse hors disque
      // et un index froid à illisibles: 0 : la purge nettoie, garde msg_ancien et force la relecture du fichier froid
      const tables = {
        appels: new Map([
          ['undefined', ancien],
          ['undefined:advisor:0', ancien],
          ['msg_ancien', ancien],
        ]),
        limites: new Map(), releves: new Map(),
        compactages: new Map(), formes: new Map(),
        fichiers: new Map([[resolve(f), { taille: st.size, mtimeMs: st.mtimeMs, lignes: 3, illisibles: 0 }]]),
      };
      const entrees = [{ f, racine, cowork: false }];

      const r1 = await lireJournaux(entrees, tables, cle => cle, { maintenant });
      assert.equal(r1.fichiersRelus, 1);
      assert.equal(r1.modifiee, true);
      assert.equal(r1.lignes, 3);
      assert.equal(r1.illisibles, 2);
      assert.equal(tables.appels.size, 2);
      assert.deepEqual([...tables.appels.keys()], ['msg_ancien', 'msg_ok']);
      assert.equal(tables.appels.has(undefined), false);
      assert.equal(tables.appels.has('undefined'), false);
      assert.equal(tables.appels.has('undefined:advisor:0'), false);
      assert.equal(tables.fichiers.get(resolve(f)).illisibles, 2);

      // Passage suivant sans changement : l'index incrémental saute le fichier froid et conserve illisibles: 2
      const r2 = await lireJournaux(entrees, tables, cle => cle, { maintenant });
      assert.equal(r2.fichiersRelus, 0);
      assert.equal(r2.modifiee, false);
      assert.equal(r2.lignes, 3);
      assert.equal(r2.illisibles, 2);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });
