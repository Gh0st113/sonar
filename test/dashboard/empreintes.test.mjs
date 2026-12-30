// Filet de sécurité des autres sources (#64, #130) : sans elles, donnees.json et les tables exportées ne doivent pas
// changer d'un octet. La démo (graine fixe) est agrégée puis exportée avec une horloge figée, et l'empreinte de chaque
// fichier est comparée à celle enregistrée ici.
// Un changement VOULU des tables fait échouer ce test : vérifier que seules les tables attendues diffèrent, puis
// recopier ici les empreintes affichées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const INSTANT = '2026-12-20T12:00:00.000Z';
// Préchargé dans chaque processus : les dates explicites restent normales, seul « maintenant » est fixe
const HORLOGE_FIGEE = 'data:text/javascript,' + encodeURIComponent(`
  const Vraie = Date, instant = Vraie.parse('${INSTANT}');
  globalThis.Date = class extends Vraie {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  };`);

// Tarifs propres au test : une mise à jour de tarifs.json ne doit pas changer les empreintes
const TARIFS = {
  tarifs: {
    'Opus 5.5': [4, 20, 0.2], 'Sonnet 5.5': [2, 10, 0.1], 'Haiku 5.5': [0.1, 0.5, 0.01],
    'Fable 5.2': [8, 40, 0.2], 'Mythos 5.2': [8, 40, 0.2], 'Opus 4.6': [5, 25, 0.5],
  },
  paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
};

const ATTENDUES = {
  '_tables.json': '4099042d6cf0c74f',
  'contexte.json': 'eef4da8376420091',
  'details.json': '36ee8430e734ef30',
  'donnees.json': '23a404bce7c178d3',
  'forfaits.json': '4f53cda18c2baa0c',
  'heures.json': '327cc43933e77db4',
  'jours.json': '1d2c179fc5bf4ec7',
  'modeles.json': '59ba5a7e4ed87d1f',
  'mois.json': '96660b3b0beacd1f',
  'pentes.json': '86dcc541c32f89e5',
  'plafonds5h.json': 'aa069b3bae008171',
  'plafondsFable.json': 'd7cb42f75ecf808c',
  'plafondsHebdo.json': '2e203b7b1f3854ad',
  'projets.json': '5e3d5f1deee6c69e',
  'promotions.json': '4f53cda18c2baa0c',
  'reconstructions.json': '519f82d2ef62ca2c',
  'reglages.json': '558da503f11ecdc4',
  'resets.json': '4cad2d347372df89',
  'semaines.json': '1e62b54c2ee091c8',
  'sessions.json': 'ad03e36747e680a3',
  'types.json': '1302be5a67d58b19',
};

// Second scénario : ce que la démo laisse vide (forfaits, promotions), des resets d'un autre type que le sien et un
// relevé noté à la main. Réglages inventés, calés sur les dates de la démo figée
const CONFIG_REGLEE = {
  plans: { '2026-11-08': 'Pro', '2026-12-06': 'Max 5x' },
  promotions: [
    { start: '2026-12-15T00:00Z', end: '2026-12-17T00:00Z', multiplier: 2, fable: false, note: 'promotion inventee' },
  ],
  resets: [
    { when: '2026-12-09T12:00Z', type: 'weekly', note: 'hebdo inventé' },
    { when: '2026-12-16T12:00Z', type: 'fable', note: 'Fable inventé' },
  ],
};
// Un point de plus que le dernier relevé simulé de cette fenêtre (92 %)
const RELEVES_MANUELS = [{ ts: '2026-12-13T09:00:00Z', fable: 93, fableReset: '2026-12-13T10:00:00Z' }];
// Seuls ces fichiers changent avec les réglages : les tables de consommation doivent rester celles d'au-dessus
const ATTENDUES_REGLEES = {
  ...ATTENDUES,
  'donnees.json': '14e00147323e61b2',
  'forfaits.json': 'b570f5c8a3a351d2',
  'pentes.json': 'f935931d32490a68',
  'plafonds5h.json': '216fa9fc6a10fd7f',
  'plafondsFable.json': '12b2af58997a1276',
  'plafondsHebdo.json': '6b2375d81e0e625e',
  'promotions.json': '8ffa99bf3d0a4891',
  'resets.json': '4c89ebbd3d981599',
};

// Tables d'Antigravity faites des faux transcripts de la démo, source allumée : à côté des autres, qui ne changent pas
const ATTENDUES_ANTIGRAVITY = {
  'compactages_antigravity.json': 'fc69d94dbbd321a8',
  'heures_antigravity.json': '81d2dba8e1889565',
  'jours_antigravity.json': 'b65732e7aa838aa4',
  'modeles_antigravity.json': '9fbcd192c90adad5',
  'projets_antigravity.json': '94f2a13148eaefc7',
  'quotas_antigravity.json': '8becb03f879c1a34',
  'reglages_antigravity.json': '5f7306d302aa64c1',
  'sessions_antigravity.json': '2770d65a7f52585f',
};

const DASH = new URL('../../plugin/dashboard/', import.meta.url);
const script = nom => fileURLToPath(new URL(nom, DASH));
const empreinte = contenu => createHash('sha256').update(contenu).digest('hex').slice(0, 16);

function lancer(nom, args, env) {
  const r = spawnSync(process.execPath, ['--import', HORLOGE_FIGEE, script(nom), ...args], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, `${nom} : ${r.stderr}`);
  return r.stdout;
}

// { nom du fichier: contenu } de donnees.json et de export/
function lireSorties(donnees) {
  const dossier = join(donnees, 'export');
  return {
    'donnees.json': readFileSync(join(donnees, 'donnees.json'), 'utf8'),
    ...Object.fromEntries(readdirSync(dossier).sort().map(f => [f, readFileSync(join(dossier, f), 'utf8')])),
  };
}

function empreintes(sorties) {
  // Les tarifs recopiés dans donnees.json viennent aussi de la liste intégrée : un nouveau modèle n'est pas un écart
  const { tarifs, paliers, ...donnees } = JSON.parse(sorties['donnees.json']);
  assert.ok(tarifs && paliers);
  return Object.fromEntries(Object.entries({ ...sorties, 'donnees.json': JSON.stringify(donnees) })
    .map(([nom, contenu]) => [nom, empreinte(contenu)]));
}

// Même période et mêmes fenêtres que Claude Code, avec d'autres % : mélangés, ils fausseraient plafonds et pentes
const relevesAutreSource = journal => journal.trimEnd().split('\n').map((ligne, i) => {
  const { ts, five_hour: cinqH, seven_day: hebdo } = JSON.parse(ligne);
  return JSON.stringify({
    ts, source: 'antigravity', pool: i % 2 ? 'gemini' : '3p',
    five_hour: { ...cinqH, pct: 100 - cinqH.pct }, seven_day: { ...hebdo, pct: 100 - hebdo.pct },
  });
});

// Démo dans un dossier temporaire ; agregerEtExporter(...options) rend la sortie d'agreger.mjs et les fichiers écrits
function avecDemo(fn) {
  const racine = mkdtempSync(join(tmpdir(), 'conso-empreintes-'));
  try {
    const maison = join(racine, 'maison'), base = join(racine, 'base');
    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: base };
    lancer('./demo/generer-demo.mjs', [maison], env);
    mkdirSync(base);
    writeFileSync(join(base, 'tarifs.json'), JSON.stringify(TARIFS));
    // Reset simulé : non déclaré, les contrôles signaleraient à raison une baisse du % sans explication
    const { resets } = JSON.parse(readFileSync(join(maison, '.conso-tokens', 'config.local.json'), 'utf8'));
    writeFileSync(join(base, 'config.local.json'), JSON.stringify({ resets }));
    fn({
      maison, base, resets,
      agregerEtExporter: (...options) => {
        const sortie = lancer('./agreger.mjs', options, env);
        assert.match(lancer('./exporter.mjs', [], env), /CONTRÔLES : OK/);
        return { sortie, fichiers: lireSorties(join(base, 'data')) };
      },
    });
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
}

function comparerSorties(lues, attendues, quand) {
  assert.deepEqual(Object.keys(lues), Object.keys(attendues));
  for (const [nom, contenu] of Object.entries(attendues)) assert.ok(lues[nom] === contenu, `${nom} a changé ${quand}`);
}

// Source Antigravity allumée (#130) : ses fichiers s'ajoutent, rien d'autre ne change, archive de Claude Code comprise.
// avant : fichiers écrits sans elle, avec la même config
function verifierAntigravityAPart({ maison, base, agregerEtExporter }, avant, config) {
  // Sans les faux transcripts de la démo (ils ont leur propre test) : une seule réponse, au coût calculé à la main
  rmSync(join(maison, '.gemini'), { recursive: true });
  const archive = join(base, 'data', 'archive-appels.json');
  const archiveAvant = readFileSync(archive, 'utf8');
  const logs = join(maison, '.gemini', 'antigravity', 'brain', 'conv', '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify({
    step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-18T10:00:00Z',
    model: 'claude-opus-5-5-high', input_tokens: 5e6, cache_read_tokens: 5e6, output_tokens: 5e6,
  }) + '\n');
  const sonarAntigravity = join(maison, '.gemini', 'sonar');
  mkdirSync(sonarAntigravity);
  writeFileSync(join(sonarAntigravity, 'sessions-index.jsonl'), JSON.stringify({
    conversationId: 'conv', cwd: join(maison, 'projet'),
  }) + '\n');
  writeFileSync(join(base, 'config.local.json'), JSON.stringify({ ...config, antigravity: { enabled: true } }));
  const avecAntigravity = agregerEtExporter('--full');
  assert.match(avecAntigravity.sortie, /Antigravity : 1 réponses/);
  assert.match(avecAntigravity.sortie, /Antigravity : 1 dossiers, 0 sous-agents, 0 réponses sans dossier/);
  // 5 M de jetons de chaque sorte, Opus 5.5 : 20 + 1 + 100 $
  assert.match(avecAntigravity.sortie, /Antigravity : 121\.00 \$/);
  const estAjoute = nom => nom.includes('_antigravity');
  const ajoutes = Object.keys(avecAntigravity.fichiers).filter(estAjoute);
  assert.deepEqual(ajoutes, ['compactages', 'heures', 'jours', 'modeles', 'projets', 'quotas', 'reglages', 'sessions']
    .map(nom => `${nom}_antigravity.json`));
  const manifeste = JSON.parse(avecAntigravity.fichiers['_tables.json']);
  assert.deepEqual(manifeste.filter(estAjoute).map(n => `${n}.json`), ajoutes);
  comparerSorties({
    ...Object.fromEntries(Object.entries(avecAntigravity.fichiers).filter(([nom]) => !estAjoute(nom))),
    '_tables.json': JSON.stringify(manifeste.filter(nom => !estAjoute(nom))),
  }, avant, 'avec la source Antigravity');
  assert.ok(readFileSync(archive, 'utf8') === archiveAvant, 'archive-appels.json a changé avec Antigravity');

  // Éteinte de nouveau : ni table ni résultat périmé, mais son archive reste
  writeFileSync(join(base, 'config.local.json'), JSON.stringify(config));
  comparerSorties(agregerEtExporter().fichiers, avant, 'une fois la source Antigravity éteinte');
  assert.ok(!existsSync(join(base, 'data', 'donnees-antigravity.json')));
  assert.ok(existsSync(join(base, 'data', 'archive-antigravity.json')));
}

test('exports identiques octet par octet, avec ou sans autre source (relevés sonar, Antigravity)', () => {
  avecDemo(({ maison, base, resets, agregerEtExporter }) => {
    const seul = agregerEtExporter();
    assert.deepEqual(empreintes(seul.fichiers), ATTENDUES);
    assert.doesNotMatch(seul.sortie, /autre source/);

    const journal = join(maison, '.claude', 'sonar', 'quota-log.jsonl');
    const autres = relevesAutreSource(readFileSync(journal, 'utf8'));
    appendFileSync(journal, autres.join('\n') + '\n');
    const melange = agregerEtExporter();
    assert.ok(melange.sortie.includes(`${autres.length} relevé(s) d'une autre source`));
    comparerSorties(melange.fichiers, seul.fichiers, "avec les relevés d'une autre source");

    verifierAntigravityAPart({ maison, base, agregerEtExporter }, seul.fichiers, { resets });
  });
});

// Le parent d'un sous-agent vient d'une base SQLite : sans node:sqlite, la démo n'en a pas et ses sessions diffèrent
const sansSqlite = await import('node:sqlite').then(() => false, () => 'node:sqlite absent de ce Node.js');

test('démo Antigravity : tables à part, exports de Claude Code inchangés', { skip: sansSqlite }, () => {
  avecDemo(({ maison, base, agregerEtExporter }) => {
    // Réglage écrit par la démo : c'est lui qui allume la source avec serve --demo
    writeFileSync(join(base, 'config.local.json'),
      readFileSync(join(maison, '.conso-tokens', 'config.local.json'), 'utf8'));
    const lues = empreintes(agregerEtExporter().fichiers);
    const estAjoute = ([nom]) => nom.includes('_antigravity');
    assert.deepEqual(Object.fromEntries(Object.entries(lues).filter(estAjoute)), ATTENDUES_ANTIGRAVITY);
    const { '_tables.json': _, ...claude } = ATTENDUES;
    for (const [nom, attendue] of Object.entries(claude)) assert.equal(lues[nom], attendue, nom);
  });
});

test('exports identiques avec forfaits, promotions, trois types de reset et un relevé noté à la main', () => {
  avecDemo(({ maison, base, resets, agregerEtExporter }) => {
    const config = { ...CONFIG_REGLEE, resets: [...CONFIG_REGLEE.resets, ...resets] };
    writeFileSync(join(base, 'config.local.json'), JSON.stringify(config));
    mkdirSync(join(base, 'data'));
    writeFileSync(join(base, 'data', 'readings.json'), JSON.stringify(RELEVES_MANUELS));
    const { fichiers } = agregerEtExporter();
    for (const nom of ['forfaits', 'plafondsFable', 'promotions', 'resets']) {
      assert.notEqual(fichiers[`${nom}.json`], '[]', `${nom} vide : son empreinte ne protège rien`);
    }
    assert.deepEqual(empreintes(fichiers), ATTENDUES_REGLEES);
    verifierAntigravityAPart({ maison, base, agregerEtExporter }, fichiers, config);
  });
});
