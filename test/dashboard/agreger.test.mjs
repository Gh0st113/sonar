// Tests d'agreger.mjs : validation stricte des options, refus sur verrou actif, récupération de verrou mort, --help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireOptionsAgreger } from '../../plugin/dashboard/agreger.mjs';
import { NOM_VERROU } from '../../plugin/dashboard/lib/fichiers.mjs';

const AGREGER = fileURLToPath(new URL('../../plugin/dashboard/agreger.mjs', import.meta.url));

function envIsole(maison, dataDir) {
  return {
    ...process.env,
    HOME: maison,
    USERPROFILE: maison,
    APPDATA: maison,
    LOCALAPPDATA: maison,
    XDG_CONFIG_HOME: maison,
    CLAUDE_CONFIG_DIR: '',
    CONSO_TOKENS_DIR: dataDir,
  };
}

function creerJournalMinimal(maison, id = 'msg_ok') {
  const proj = join(maison, '.claude', 'projects', 'C--projet');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
    type: 'assistant',
    timestamp: '2026-11-15T10:00:00.000Z',
    message: {
      id,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  }) + '\n');
}

test('lireOptionsAgreger : options valides, répétabilité de --logs et rejets stricts', () => {
  assert.deepEqual(lireOptionsAgreger([]), {
    sortie: null, journalQuota: null, dossiersLogs: [], complet: false, aide: false,
  });
  assert.deepEqual(
    lireOptionsAgreger(['--output', 'out.json', '--logs', 'a', '--logs', 'b', '--quota-log', 'q.jsonl', '--full']),
    { sortie: 'out.json', journalQuota: 'q.jsonl', dossiersLogs: ['a', 'b'], complet: true, aide: false },
  );
  assert.deepEqual(
    lireOptionsAgreger(['--sortie', 'out.json', '--journaux', 'a', '--journal-quota', 'q.jsonl', '-h']),
    { sortie: 'out.json', journalQuota: 'q.jsonl', dossiersLogs: ['a'], complet: false, aide: true },
  );

  assert.throws(() => lireOptionsAgreger(['--output']), /valeur|manquant/);
  assert.throws(() => lireOptionsAgreger(['--output', '--logs', 'x']), /manquant/);
  assert.throws(() => lireOptionsAgreger(['--logs']), /manquant/);
  assert.throws(() => lireOptionsAgreger(['--quota-log']), /manquant/);
  assert.throws(() => lireOptionsAgreger(['--inconnu']), /option inconnue/);
  assert.throws(() => lireOptionsAgreger(['positionnel']), /option inconnue/);
  assert.throws(() => lireOptionsAgreger(['--output', 'a', '--output', 'b']), /qu’une fois/);
  assert.throws(() => lireOptionsAgreger(['--quota-log', 'a', '--quota-log', 'b']), /qu’une fois/);
  assert.throws(() => lireOptionsAgreger(['--full', '--full']), /qu’une fois/);
  assert.throws(() => lireOptionsAgreger(['--output', 'a', '--sortie', 'b']), /deux noms/);
  assert.throws(() => lireOptionsAgreger(['--logs', 'a', '--journaux', 'b']), /deux noms/);
  assert.throws(() => lireOptionsAgreger(['--quota-log', 'a', '--journal-quota', 'b']), /deux noms/);
});

test('agreger.mjs : option invalide échoue AVANT toute création de dossier, verrou ou archive', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-opt-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    creerJournalMinimal(maison);

    const dossierSortie = join(base, 'sortie-dir');
    mkdirSync(dossierSortie);
    const invalides = [
      ['--output'], ['--output', '--logs', maison], ['--inconnu'], ['--output', 'a', '--sortie', 'b'],
      ['--output', join(base, 'absent', 'donnees.json')],
      ['--output', dossierSortie],
    ];
    for (const args of invalides) {
      const r = spawnSync(process.execPath, [AGREGER, ...args], {
        env: envIsole(maison, dataDir),
        encoding: 'utf8',
      });
      assert.equal(r.status, 2, `args=${args.join(' ')}`);
      assert.equal(existsSync(dataDir), false, `aucun dossier créé pour ${args.join(' ')}`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs : refuse un 2e run si verrou actif sans toucher l’archive, et récupère un verrou mort', async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-lock-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donneesDir = join(dataDir, 'data');
    creerJournalMinimal(maison, 'msg_initial');

    // Premier run : crée une archive propre
    const r0 = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataDir), encoding: 'utf8' });
    assert.equal(r0.status, 0, r0.stderr);
    const fichierArchive = join(donneesDir, 'archive-appels.json');
    const archiveAvant = readFileSync(fichierArchive, 'utf8');

    // Verrou détenu par un autre processus vivant
    const bloqueur = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    try {
      writeFileSync(join(donneesDir, NOM_VERROU), JSON.stringify({
        pid: bloqueur.pid, creeLe: new Date().toISOString(), jeton: 'bloqueur',
      }));
      const rBloque = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataDir), encoding: 'utf8' });
      assert.equal(rBloque.status, 3);
      assert.match(rBloque.stderr, /déjà en cours/);
      assert.equal(readFileSync(fichierArchive, 'utf8'), archiveAvant);
    } finally {
      bloqueur.kill();
    }

    // Verrou laissé par un PID mort : doit être récupéré automatiquement
    const mort = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
    writeFileSync(join(donneesDir, NOM_VERROU), JSON.stringify({
      pid: mort.pid, creeLe: new Date().toISOString(), jeton: 'mort',
    }));
    creerJournalMinimal(maison, 'msg_apres');
    const rReprise = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataDir), encoding: 'utf8' });
    assert.equal(rReprise.status, 0, rReprise.stderr);
    assert.equal(existsSync(join(donneesDir, NOM_VERROU)), false);
    const archiveApres = JSON.parse(readFileSync(fichierArchive, 'utf8'));
    assert.ok(archiveApres.appels.msg_initial);
    assert.ok(archiveApres.appels.msg_apres);
    assert.deepEqual(
      readdirSync(donneesDir).filter(n => n.endsWith('.tmp') || n.endsWith('.perime') || n.endsWith('.fin')),
      [],
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs : refuse une archive corrompue sans écrire ni laisser de verrou', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-arch-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donneesDir = join(dataDir, 'data');
    creerJournalMinimal(maison, 'msg_arch');
    mkdirSync(donneesDir, { recursive: true });
    const fichierArchive = join(donneesDir, 'archive-appels.json');
    writeFileSync(fichierArchive, '{archive-cassee');

    const r = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataDir), encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /archive illisible/);
    assert.equal(readFileSync(fichierArchive, 'utf8'), '{archive-cassee');
    assert.equal(existsSync(join(donneesDir, 'donnees.json')), false);
    assert.equal(existsSync(join(donneesDir, NOM_VERROU)), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs (#96) : gaps invalide refuse avant toute écriture ; erreur sonar avertit sans perdre l’archive',
  () => {
    const base = mkdtempSync(join(tmpdir(), 'conso-agr-val-'));
    try {
      const maison = join(base, 'home');
      const dataDir = join(base, 'conso');
      creerJournalMinimal(maison, 'msg_sonar');

      // config.local.json avec un trou à date impossible : doit échouer proprement
      mkdirSync(dataDir, { recursive: true });
      const cfg = join(dataDir, 'config.local.json');
      writeFileSync(cfg, JSON.stringify({ gaps: [['2026-02-30', '2026-03-01', 'impossible']] }));
      const rBadGap = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataDir), encoding: 'utf8' });
      assert.notEqual(rBadGap.status, 0);
      assert.match(rBadGap.stderr, /trous/);
      assert.equal(existsSync(join(dataDir, 'data', 'archive-appels.json')), false);

      // config valide + --quota-log sur un dossier (EISDIR) : archive écrite et avertissement émis
      writeFileSync(cfg, JSON.stringify({ gaps: [['2026-01-10', '2026-01-12', 'perdus']] }));
      const dirQuota = join(base, 'quota-dir');
      mkdirSync(dirQuota);
      const rSonar = spawnSync(process.execPath, [AGREGER, '--quota-log', dirQuota], {
        env: envIsole(maison, dataDir),
        encoding: 'utf8',
      });
      assert.equal(rSonar.status, 0, rSonar.stderr);
      assert.match(rSonar.stderr, /ATTENTION.*sonar/);
      assert.equal(existsSync(join(dataDir, 'data', 'archive-appels.json')), true);
      assert.equal(existsSync(join(dataDir, 'data', 'donnees.json')), true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

function ecrireFroid(fichier, contenu, ageSec = 60) {
  writeFileSync(fichier, contenu);
  const t = new Date(Date.now() - ageSec * 1000);
  utimesSync(fichier, t, t);
}

function sansDateGen(jsonTexte) {
  return jsonTexte.replace(/"genereLe": "[^"]+"/, '"genereLe": "FIXE"');
}

function ligneUsage(id, ts, modele = 'claude-opus-5-5', sortie = 50) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    message: {
      id,
      model: modele,
      usage: { input_tokens: 100, output_tokens: sortie, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
}

test('agreger.mjs (#99) : incrémental sans réécriture d’archive, modification, suppression et --full', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-inc-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donneesDir = join(dataDir, 'data');
    const proj = join(maison, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    const f1 = join(proj, 'a-session.jsonl');
    const f2 = join(proj, 'b-session.jsonl');
    ecrireFroid(f1, [ligneUsage('m1', '2026-11-15T10:00:00.000Z'), '{"usage":casse}'].join('\n') + '\n');
    ecrireFroid(f2, ligneUsage('m2', '2026-11-15T11:00:00.000Z', 'claude-haiku-5-5', 80) + '\n');

    const env = envIsole(maison, dataDir);
    const fichierArchive = join(donneesDir, 'archive-appels.json');
    const fichierDonnees = join(donneesDir, 'donnees.json');

    // 1er passage : peuple archive.fichiers
    const r1 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stderr);
    assert.match(r1.stdout, /2\/2 fichiers lus/);
    const arch1 = JSON.parse(readFileSync(fichierArchive, 'utf8'));
    assert.equal(Object.keys(arch1.fichiers).length, 2);
    const donnees1 = sansDateGen(readFileSync(fichierDonnees, 'utf8'));

    // Vieillit l'archive pour vérifier que le 2e passage ne la réécrit pas
    const vieux = new Date(Date.now() - 120_000);
    utimesSync(fichierArchive, vieux, vieux);
    const mtimeAvant = statSync(fichierArchive).mtimeMs;

    // 2e passage inchangé : aucun fichier relu, archive non réécrite, donnees.json octet-pour-octet identique
    const r2 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /0\/2 fichiers lus/);
    assert.match(r2.stdout, /inchangée/);
    assert.equal(statSync(fichierArchive).mtimeMs, mtimeAvant);
    assert.equal(sansDateGen(readFileSync(fichierDonnees, 'utf8')), donnees1);

    // --full : relit tout, réécrit l'archive, donnees.json identique octet-pour-octet
    const rFull = spawnSync(process.execPath, [AGREGER, '--full'], { env, encoding: 'utf8' });
    assert.equal(rFull.status, 0, rFull.stderr);
    assert.match(rFull.stdout, /2\/2 fichiers lus/);
    assert.notEqual(statSync(fichierArchive).mtimeMs, mtimeAvant);
    assert.equal(sansDateGen(readFileSync(fichierDonnees, 'utf8')), donnees1);

    // Modification d'un seul fichier : seul celui-ci est relu
    ecrireFroid(f2, [
      ligneUsage('m2', '2026-11-15T11:00:00.000Z', 'claude-haiku-5-5', 80),
      ligneUsage('m3', '2026-11-15T12:00:00.000Z', 'claude-opus-5-5', 90),
    ].join('\n') + '\n', 50);
    const rMod = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(rMod.status, 0, rMod.stderr);
    assert.match(rMod.stdout, /1\/2 fichiers lus/);
    const archMod = JSON.parse(readFileSync(fichierArchive, 'utf8'));
    assert.ok(archMod.appels.m3);

    // Suppression de f2 : compteurs conservés, entrée retirée de archive.fichiers
    unlinkSync(f2);
    const rSup = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(rSup.status, 0, rSup.stderr);
    const archSup = JSON.parse(readFileSync(fichierArchive, 'utf8'));
    assert.ok(archSup.appels.m2);
    assert.ok(archSup.appels.m3);
    assert.equal(Object.keys(archSup.fichiers).length, 1);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test(
  'agreger.mjs (#99) : ajout de fichiers en ordre inverse → donnees.json identique octet-pour-octet à --full',
  () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-det-'));
  try {
    const maison = join(base, 'home');
    const dataInc = join(base, 'conso-inc');
    const dataFull = join(base, 'conso-full');
    const proj = join(maison, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    const fA = join(proj, 'a.jsonl');
    const fB = join(proj, 'b.jsonl');
    const contenuA = [
      ligneUsage('mA1', '2026-11-15T10:00:00.000Z', 'claude-opus-5-5', 50),
      ligneUsage('mA2', '2026-11-15T10:05:00.000Z', 'claude-haiku-5-5', 70),
    ].join('\n') + '\n';
    const contenuB = [
      ligneUsage('mB1', '2026-11-15T10:00:00.000Z', 'claude-opus-5-5', 60),
      ligneUsage('mB2', '2026-11-15T11:00:00.000Z', 'claude-fable-5-2', 40),
    ].join('\n') + '\n';

    // Incrémental : b.jsonl vu d'abord, puis a.jsonl ajouté au 2e passage (ordre inversé dans archive.appels)
    ecrireFroid(fB, contenuB);
    let r = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataInc), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    ecrireFroid(fA, contenuA);
    r = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataInc), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);

    // Lecture complète à neuf (a.jsonl puis b.jsonl)
    r = spawnSync(process.execPath, [AGREGER, '--full'], { env: envIsole(maison, dataFull), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);

    const dInc = sansDateGen(readFileSync(join(dataInc, 'data', 'donnees.json'), 'utf8'));
    const dFull = sansDateGen(readFileSync(join(dataFull, 'data', 'donnees.json'), 'utf8'));
    assert.equal(dInc, dFull);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// { chemin relatif: contenu + date de modification } de tout ce qui est sous dossier
function photographier(dossier) {
  return Object.fromEntries(readdirSync(dossier, { recursive: true }).sort().map(nom => {
    const info = statSync(join(dossier, nom));
    return [nom, `${info.mtimeMs} ${info.isFile() ? readFileSync(join(dossier, nom), 'utf8') : 'dossier'}`];
  }));
}

const TEMOIN = 'TEXTE-TEMOIN-PRIVE';
const etapeAntigravity = (step_index, champs = {}) => JSON.stringify({
  step_index, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-20T10:00:00Z',
  model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 2000, output_tokens: 50,
  content: TEMOIN, thinking: TEMOIN, tool_calls: [{ name: 'outil', args: { texte: TEMOIN } }], ...champs,
});

// Maison avec un journal Claude Code et deux transcripts Antigravity ; lancer(args) rend le résultat du passage
function avecAntigravity(fn) {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-source-'));
  try {
    const maison = join(base, 'home'), dataDir = join(base, 'conso'), donnees = join(dataDir, 'data');
    creerJournalMinimal(maison);
    mkdirSync(dataDir);
    const transcript = (appli, conversation) => join(
      maison, '.gemini', appli, 'brain', conversation, '.system_generated', 'logs', 'transcript.jsonl',
    );
    const [f1, f2] = [transcript('antigravity', 'c1'), transcript('antigravity-cli', 'c2')];
    for (const f of [f1, f2]) mkdirSync(dirname(f), { recursive: true });
    ecrireFroid(f1, [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: '2026-12-20T09:59:00Z', content: TEMOIN }),
      etapeAntigravity(1), etapeAntigravity(2, { status: 'ERROR', error: TEMOIN, output_tokens: undefined }),
      etapeAntigravity(3), etapeAntigravity(3, { output_tokens: 60 }),
      etapeAntigravity(4, { type: 'CHECKPOINT', model: undefined }),
      `{"type":"PLANNER_RESPONSE","content":"${TEMOIN}`,
    ].join('\n') + '\n');
    ecrireFroid(f2, etapeAntigravity(1, { model: 'modele-jamais-vu' }) + '\n');
    const lancerAvec = (env, ...args) => spawnSync(process.execPath, [AGREGER, ...args], {
      env: { ...envIsole(maison, dataDir), ...env }, encoding: 'utf8',
    });
    fn({
      maison, donnees, f1, archive: join(donnees, 'archive-antigravity.json'),
      configurer: config => writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify(config)),
      lancer: (...args) => lancerAvec({}, ...args), lancerAvec,
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test('agreger.mjs (#130) : source Antigravity éteinte → ~/.gemini pas ouvert, aucune archive, aucun message', () => {
  avecAntigravity(({ maison, donnees, configurer, lancer }) => {
    // brain remplacé par un fichier : l'ouvrir donnerait un avertissement
    rmSync(join(maison, '.gemini'), { recursive: true });
    mkdirSync(join(maison, '.gemini', 'antigravity'), { recursive: true });
    writeFileSync(join(maison, '.gemini', 'antigravity', 'brain'), 'piège');
    for (const config of [{}, { antigravity: { enabled: false } }]) {
      configurer(config);
      const r = lancer();
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout + r.stderr, /antigravity/i);
      assert.deepEqual(readdirSync(donnees).sort(), ['archive-appels.json', 'donnees.json']);
    }
    // Contre-épreuve : allumée, le même piège est bien signalé, sans arrêter le passage
    configurer({ antigravity: { enabled: true } });
    const r = lancer();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /dossier Antigravity illisible/);
  });
});

test('agreger.mjs (#130) : aucun journal Claude Code → Antigravity suffit s’il est allumé, sinon refus', () => {
  avecAntigravity(({ maison, donnees, configurer, lancer }) => {
    rmSync(join(maison, '.claude'), { recursive: true });
    configurer({});
    const refus = lancer();
    assert.equal(refus.status, 1);
    assert.match(refus.stderr, /Aucun journal Claude Code/);
    configurer({ antigravity: { enabled: true } });
    const r = lancer();
    assert.equal(r.status, 0, r.stderr);
    // 3 réponses Neon : 0,0003 + 0,0003 + 0,00075 ; 0,0006 sans sortie ; 0,0003 + 0,0003 + 0,0009 → 0,00345 $
    const { total, sansTarif } = JSON.parse(readFileSync(join(donnees, 'donnees-antigravity.json'), 'utf8'));
    assert.equal(total.cout.toFixed(8), '0.00345000');
    assert.deepEqual([total.appels, total.appelsSansTarif, sansTarif], [4, 1, ['modele-jamais-vu']]);
    assert.match(r.stdout, /ATTENTION : Antigravity : modèle\(s\) sans tarif.*modele-jamais-vu/);
    // Sans ~/.gemini, le refus vient avant toute création de dossier
    rmSync(join(maison, '.gemini'), { recursive: true });
    rmSync(donnees, { recursive: true });
    assert.equal(lancer().status, 1);
    assert.ok(!existsSync(donnees));
  });
});

test('agreger.mjs : aucun journal et Antigravity éteint par un choix → refus, même demandé par sonar', () => {
  avecAntigravity(({ maison, donnees, configurer, lancer, lancerAvec }) => {
    rmSync(join(maison, '.claude'), { recursive: true });
    const choix = join(donnees, 'page-settings.json');
    const refuser = quoi => {
      for (const r of [lancer('--antigravity'), lancerAvec({ CONSO_TOKENS_ANTIGRAVITY: '1' })]) {
        assert.equal(r.status, 1, quoi);
        assert.match(r.stderr, /Aucun journal Claude Code/, quoi);
        for (const nom of ['donnees.json', 'archive-appels.json', NOM_VERROU])
          assert.equal(existsSync(join(donnees, nom)), false, `${quoi} : ${nom}`);
      }
    };
    configurer({ antigravity: { enabled: false } });
    refuser('éteint par config.local.json');
    assert.equal(existsSync(choix), false);
    configurer({});
    writeFileSync(choix, JSON.stringify({ antigravity: { enabled: false } }));
    refuser('éteint dans la page');
    assert.deepEqual(JSON.parse(readFileSync(choix, 'utf8')), { antigravity: { enabled: false } });
    // Aucun choix : la demande de sonar réussit et s'enregistre
    rmSync(choix);
    const r = lancer('--antigravity');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(choix, 'utf8')), { antigravity: { enabled: true } });
  });
});

test('agreger.mjs (#130) : archive Antigravity, second passage, suppression ; aucun texte, ~/.gemini intact', () => {
  avecAntigravity(({ maison, donnees, f1, archive, configurer, lancer }) => {
    configurer({ antigravity: { enabled: true } });
    const avant = photographier(join(maison, '.gemini'));
    const sorties = [];
    const passer = (...args) => {
      const r = lancer(...args);
      assert.equal(r.status, 0, r.stderr);
      sorties.push(r.stdout + r.stderr);
      return r.stdout;
    };

    const premier = passer();
    assert.match(premier, /Antigravity : 4 réponses, dont 4 nouvelles, et 1 compactages comptés à part, 2\/2 trans/);
    assert.match(premier, /1 lignes illisibles/);
    assert.match(premier, /non fournis par ses transcripts : ecritureCache, reflexion, ecriture5m, ecriture1h/);
    assert.match(premier, /1 réponse\(s\) sans modèle ou à compteur manquant/);
    assert.match(premier, /1 étape\(s\) de même numéro et de même heure/);
    const { reponses, compactages } = JSON.parse(readFileSync(archive, 'utf8'));
    assert.deepEqual(Object.values(reponses).map(r => [r.modele, r.sortie]), [
      ['gemini-4-neon-high', 50], ['gemini-4-neon-high', null], ['gemini-4-neon-high', 60], ['modele-jamais-vu', 50],
    ]);
    assert.equal(Object.values(compactages).length, 1);

    // Second passage : rien relu, archive pas réécrite, cas à signaler toujours signalés
    const octets = readFileSync(archive, 'utf8');
    const second = passer();
    assert.match(second, /dont 0 nouvelles.*0\/2 transcripts lus \(1 lignes illisibles\) \(inchangée/);
    assert.match(second, /1 étape\(s\) de même numéro et de même heure/);
    assert.equal(readFileSync(archive, 'utf8'), octets);
    // --full : tout relu, mêmes compteurs
    assert.match(passer('--full'), /2\/2 transcripts lus/);
    assert.deepEqual(JSON.parse(readFileSync(archive, 'utf8')).reponses, reponses);
    assert.deepEqual(photographier(join(maison, '.gemini')), avant);

    // Le témoin est dans les transcripts, mais dans aucun fichier produit ni aucun message
    assert.ok(readFileSync(f1, 'utf8').includes(TEMOIN));
    for (const [nom, contenu] of Object.entries(photographier(donnees))) assert.ok(!contenu.includes(TEMOIN), nom);
    assert.ok(!sorties.join('').includes(TEMOIN));

    unlinkSync(f1);
    passer();
    const apres = JSON.parse(readFileSync(archive, 'utf8'));
    assert.deepEqual(apres.reponses, reponses);
    assert.deepEqual(apres.compactages, compactages);
    assert.equal(Object.keys(apres.fichiers).length, 1);
  });
});

test('agreger.mjs (#130) : archive Antigravity illisible → arrêt avant toute écriture, rien d’écrasé', () => {
  avecAntigravity(({ donnees, archive, configurer, lancer }) => {
    configurer({ antigravity: { enabled: true } });
    mkdirSync(donnees, { recursive: true });
    for (const contenu of ['{archive-cassee', '{"reponses":[]}']) {
      writeFileSync(archive, contenu);
      const r = lancer();
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /archive (illisible|de forme inattendue), rien n'est écrit/);
      assert.equal(readFileSync(archive, 'utf8'), contenu);
      assert.deepEqual(readdirSync(donnees), ['archive-antigravity.json']);
    }
    // Une fois la source éteinte, l'archive cassée ne gêne plus Claude Code et reste en place
    configurer({});
    assert.equal(lancer().status, 0);
    assert.equal(readFileSync(archive, 'utf8'), '{"reponses":[]}');
  });
});

test('agreger.mjs (#130) : dossiers arrivés après, perdus par la base, node:sqlite absent', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  avecAntigravity(({ maison, donnees, archive, configurer, lancerAvec }) => {
    // Deux dossiers renommés pareil : le bilan n'en compte qu'un
    configurer({ antigravity: { enabled: true }, renameProjects: [['dossier-secret', 'Masqué']] });
    const gemini = join(maison, '.gemini'), base = join(gemini, 'antigravity', 'conversation_summaries.db');
    const creerBase = lignes => {
      rmSync(base, { force: true });
      const db = new DatabaseSync(base);
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('CREATE TABLE conversation_summaries (conversation_id, title, preview, workspace_uris, '
        + 'parent_conversation_id)');
      const ajout = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)');
      for (const [id, uri, parent] of lignes) ajout.run(id, TEMOIN, TEMOIN, JSON.stringify([uri]), parent);
      db.close();
    };
    const lireJson = () => JSON.parse(readFileSync(archive, 'utf8'));
    const passer = (env = {}) => {
      const avant = photographier(gemini);
      const r = lancerAvec(env);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(photographier(gemini), avant);
      assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${TEMOIN}|dossier-secret|Masqué`));
      for (const [nom, contenu] of Object.entries(photographier(donnees))) assert.ok(!contenu.includes(TEMOIN), nom);
      return r.stdout + r.stderr;
    };

    const sansBase = passer();
    assert.match(sansBase, /Antigravity : 0 dossiers, 0 sous-agents, 4 réponses sans dossier/);
    assert.match(sansBase, /aucune base des conversations lue/);
    const { reponses, conversations: vides, ...reste } = lireJson();
    assert.deepEqual(vides, {});
    // Archive écrite avant la table des conversations : toujours lisible
    writeFileSync(archive, JSON.stringify({ reponses, ...reste }));

    creerBase([
      ['c1', 'file:///c%3A/dossier-secret-1', ''], ['c2', 'file:///home/dossier-secret-2', 'c1'],
    ]);
    const avecBase = passer();
    assert.match(avecBase, /0\/2 transcripts lus/);
    assert.match(avecBase, /Antigravity : 1 dossiers, 1 sous-agents, 0 réponses sans dossier/);
    assert.doesNotMatch(avecBase, /aucune base/);
    const complete = lireJson();
    assert.deepEqual(complete.reponses, reponses);
    assert.deepEqual(complete.conversations, {
      c1: { dossiers: ['C:\\dossier-secret-1'], parent: null },
      c2: { dossiers: ['/home/dossier-secret-2'], parent: 'c1' },
    });

    const octets = readFileSync(archive, 'utf8');
    const inchangee = () => assert.equal(readFileSync(archive, 'utf8'), octets);
    creerBase([]);
    assert.match(passer(), /Antigravity : 1 dossiers, 1 sous-agents, 0 réponses sans dossier/);
    inchangee();
    // Option de Node.js qui retire node:sqlite, comme une version qui ne l'a pas
    const sansSqlite = passer({ NODE_OPTIONS: '--no-experimental-sqlite' });
    assert.match(sansSqlite, /node:sqlite absent/);
    assert.match(sansSqlite, /Antigravity : 1 dossiers, 1 sous-agents, 0 réponses sans dossier/);
    inchangee();
  });
});

test('agreger.mjs : CLAUDE_CONFIG_DIR lit les journaux là-bas mais garde le quota-log sous ~/.claude/sonar', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cfg-dir-'));
  try {
    const maison = join(base, 'home');
    const claudeAlt = join(base, 'claude-work');
    const dataDir = join(base, 'conso');
    const proj = join(claudeAlt, 'projects', 'C--work');
    const sonarDir = join(maison, '.claude', 'sonar');
    mkdirSync(proj, { recursive: true });
    mkdirSync(sonarDir, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-20T10:00:00.000Z',
      message: {
        id: 'm_alt',
        model: 'claude-opus-5-6',
        usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n');
    writeFileSync(join(sonarDir, 'quota-log.jsonl'), JSON.stringify({
      ts: '2026-12-20T10:05:00.000Z',
      seven_day: { pct: 33, resets_at: '2026-12-27T10:00:00.000Z' },
    }) + '\n');
    const env = {
      ...process.env, HOME: maison, USERPROFILE: maison, CLAUDE_CONFIG_DIR: claudeAlt, CONSO_TOKENS_DIR: dataDir,
    };
    const r = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 réponses uniques.*1 relevés sonar/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test(
  'agreger.mjs (#209) : écriture du cache Helium sans tarif dès le 12/01/2027 signalée et comptée incomplète',
  () => {
    const base = mkdtempSync(join(tmpdir(), 'conso-agr-helium-'));
    try {
      const maison = join(base, 'home');
      const dataDir = join(base, 'conso');
      const donnees = join(dataDir, 'data');
      creerJournalMinimal(maison);
      mkdirSync(dataDir);
      writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
      const f = join(
        maison, '.gemini', 'antigravity', 'brain', 'c-helium', '.system_generated', 'logs', 'transcript.jsonl',
      );
      mkdirSync(dirname(f), { recursive: true });
      ecrireFroid(f, etapeAntigravity(1, {
        created_at: '2027-02-01T10:00:00Z',
        model: 'gemini-helium-high',
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 500,
        cache_creation_tokens: 5000,
      }) + '\n');
      const env = {
        ...envIsole(maison, dataDir), APPDATA: maison, LOCALAPPDATA: maison, XDG_CONFIG_HOME: maison,
      };
      const r = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.match(
        r.stdout,
        /ATTENTION : Antigravity : 1 réponse\(s\) dont l'écriture du cache est sans tarif, coût sous-estimé/,
      );
      const agy = JSON.parse(readFileSync(join(donnees, 'donnees-antigravity.json'), 'utf8'));
      assert.equal(agy.total.appelsIncomplets, 1);
      assert.equal(agy.ecrituresSansTarif, 1);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  },
);

test('agreger.mjs (#207) : --output hors cible avec --logs, --full et verrou actif garde DONNEES intact', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c1-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donnees = join(dataDir, 'data');
    const ailleurs = join(base, 'ailleurs');
    const logsExternes = join(base, 'logs-externes');
    creerJournalMinimal(maison, 'msg_local');
    mkdirSync(dataDir);
    mkdirSync(ailleurs);
    mkdirSync(join(logsExternes, 'C--autre-pc'), { recursive: true });
    writeFileSync(
      join(logsExternes, 'C--autre-pc', 'ext.jsonl'),
      ligneUsage('msg_externe', '2026-11-16T10:00:00.000Z') + '\n',
    );
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    const fAgy = join(
      maison, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
    );
    mkdirSync(dirname(fAgy), { recursive: true });
    ecrireFroid(fAgy, etapeAntigravity(1) + '\n');

    const env = envIsole(maison, dataDir);
    const r0 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(r0.status, 0, r0.stderr);
    assert.deepEqual(
      readdirSync(donnees).sort(),
      ['archive-antigravity.json', 'archive-appels.json', 'donnees-antigravity.json', 'donnees.json'],
    );
    const photoAvant = photographier(donnees);

    const sortieExterne = join(ailleurs, 'test.json');
    const bloqueur = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const cheminVerrou = join(donnees, NOM_VERROU);
    try {
      writeFileSync(cheminVerrou, JSON.stringify({
        pid: bloqueur.pid, creeLe: new Date().toISOString(), jeton: 'bloqueur-207',
      }));
      const r1 = spawnSync(
        process.execPath,
        [AGREGER, '--logs', logsExternes, '--output', sortieExterne, '--full'],
        { env, encoding: 'utf8' },
      );
      assert.equal(r1.status, 0, r1.stderr);
      assert.match(r1.stdout, /en mémoire.*--output hors cible/);
      assert.doesNotMatch(r1.stdout, /Antigravity/);
      const resultat = JSON.parse(readFileSync(sortieExterne, 'utf8'));
      assert.equal(resultat.reponsesUniques, 2);
    } finally {
      bloqueur.kill();
      rmSync(cheminVerrou, { force: true });
    }
    assert.deepEqual(photographier(donnees), photoAvant);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs (#207) : --output hors cible sans archive, avec --antigravity et sans journal', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c2-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donnees = join(dataDir, 'data');
    const ailleurs = join(base, 'ailleurs');
    creerJournalMinimal(maison, 'msg_local');
    mkdirSync(ailleurs);
    const env = envIsole(maison, dataDir);

    // DONNEES vierge + --antigravity : ni archive, ni page-settings, ni annonce nouvelle archive
    const sortieVierge = join(ailleurs, 'vierge.json');
    const r1 = spawnSync(process.execPath, [AGREGER, '--antigravity', '--output', sortieVierge], {
      env, encoding: 'utf8',
    });
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(JSON.parse(readFileSync(sortieVierge, 'utf8')).reponsesUniques, 1);
    assert.equal(existsSync(join(donnees, 'archive-appels.json')), false);
    assert.equal(existsSync(join(donnees, 'page-settings.json')), false);
    assert.doesNotMatch(r1.stdout, /nouvelle archive/);
    assert.match(r1.stdout, /en mémoire/);

    // Antigravity éteint avec un ancien donnees-antigravity.json : ne le supprime pas
    const ancienAgy = '{"temoin":"garde"}';
    const fichierAgy = join(donnees, 'donnees-antigravity.json');
    writeFileSync(fichierAgy, ancienAgy);
    const sortieTest = join(ailleurs, 'test.json');
    const r2 = spawnSync(process.execPath, [AGREGER, '--antigravity', '--output', sortieTest], {
      env, encoding: 'utf8',
    });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(readFileSync(fichierAgy, 'utf8'), ancienAgy);
    assert.equal(existsSync(join(donnees, 'archive-appels.json')), false);
    assert.equal(existsSync(join(donnees, 'page-settings.json')), false);
    assert.doesNotMatch(r2.stdout, /nouvelle archive/);

    // sansJournal vrai avec Antigravity activé dans config.local.json : échec propre code 1
    rmSync(join(maison, '.claude'), { recursive: true, force: true });
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    const fAgy = join(
      maison, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
    );
    mkdirSync(dirname(fAgy), { recursive: true });
    ecrireFroid(fAgy, etapeAntigravity(1) + '\n');
    const sortieVide = join(ailleurs, 'vide.json');
    const r3 = spawnSync(process.execPath, [AGREGER, '--output', sortieVide], { env, encoding: 'utf8' });
    assert.equal(r3.status, 1);
    assert.match(r3.stderr, /Aucun journal Claude Code/);
    assert.equal(existsSync(sortieVide), false);
    assert.equal(readFileSync(fichierAgy, 'utf8'), ancienAgy);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs (#207) : --output vers la cible par défaut (relatif et casse win32) écrit l’archive', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c3-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donnees = join(dataDir, 'data');
    creerJournalMinimal(maison, 'msg_rel');
    mkdirSync(donnees, { recursive: true });

    const rRel = spawnSync(
      process.execPath,
      [AGREGER, '--output', join('conso', 'data', 'donnees.json')],
      { cwd: base, env: envIsole(maison, dataDir), encoding: 'utf8' },
    );
    assert.equal(rRel.status, 0, rRel.stderr);
    assert.equal(existsSync(join(donnees, 'archive-appels.json')), true);
    assert.equal(existsSync(join(donnees, 'donnees.json')), true);
    assert.doesNotMatch(rRel.stdout, /en mémoire/);

    if (process.platform === 'win32') {
      const dataDirCasse = join(base, 'conso-casse');
      const donneesCasse = join(dataDirCasse, 'data');
      mkdirSync(donneesCasse, { recursive: true });
      const rCasse = spawnSync(
        process.execPath,
        [AGREGER, '--output', join(donneesCasse, 'DONNEES.JSON')],
        { env: envIsole(maison, dataDirCasse), encoding: 'utf8' },
      );
      assert.equal(rCasse.status, 0, rCasse.stderr);
      assert.equal(existsSync(join(donneesCasse, 'archive-appels.json')), true);
      assert.equal(existsSync(join(donneesCasse, 'donnees.json')), true);
      assert.doesNotMatch(rCasse.stdout, /en mémoire/);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs (#207) : --output refuse tout autre fichier dans DONNEES et échoue si archive corrompue', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c4-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donnees = join(dataDir, 'data');
    const ailleurs = join(base, 'ailleurs');
    creerJournalMinimal(maison, 'msg_local');
    mkdirSync(dataDir);
    mkdirSync(ailleurs);
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    const fAgy = join(
      maison, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
    );
    mkdirSync(dirname(fAgy), { recursive: true });
    ecrireFroid(fAgy, etapeAntigravity(1) + '\n');

    const env = envIsole(maison, dataDir);
    const r0 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(r0.status, 0, r0.stderr);
    const photoAvant = photographier(donnees);

    for (const cibleInterdite of ['archive-appels.json', 'donnees-antigravity.json']) {
      const rRefus = spawnSync(process.execPath, [AGREGER, '--output', join(donnees, cibleInterdite)], {
        env, encoding: 'utf8',
      });
      assert.equal(rRefus.status, 2, cibleInterdite);
      assert.match(rRefus.stderr, /seul donnees\.json/, cibleInterdite);
      assert.deepEqual(photographier(donnees), photoAvant, cibleInterdite);
    }

    // Archive principale corrompue avec --output ailleurs : échec propre sans écrire la sortie
    const fichierArchive = join(donnees, 'archive-appels.json');
    writeFileSync(fichierArchive, '{archive-cassee');
    const sortieCorrompu = join(ailleurs, 'corrompu.json');
    const rCorr = spawnSync(process.execPath, [AGREGER, '--output', sortieCorrompu], { env, encoding: 'utf8' });
    assert.notEqual(rCorr.status, 0);
    assert.match(rCorr.stderr, /archive illisible/);
    assert.equal(existsSync(sortieCorrompu), false);
    assert.equal(readFileSync(fichierArchive, 'utf8'), '{archive-cassee');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('agreger.mjs (#124) : coût console Antigravity inconnu si null, mixte supposé, et vrai 0.00 $', () => {
  const etape = (step_index, champs) => JSON.stringify({
    step_index, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE',
    created_at: '2026-12-20T10:00:00Z', ...champs,
  });
  const executerCas = (nom, lignes) => {
    const base = mkdtempSync(join(tmpdir(), `conso-agr-124-${nom}-`));
    try {
      const maison = join(base, 'home');
      const dataDir = join(base, 'conso');
      const donnees = join(dataDir, 'data');
      mkdirSync(dataDir);
      writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
      const f = join(
        maison, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
      );
      mkdirSync(dirname(f), { recursive: true });
      ecrireFroid(f, lignes.join('\n') + '\n');
      const r = spawnSync(process.execPath, [AGREGER], { env: envIsole(maison, dataDir), encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const agy = JSON.parse(readFileSync(join(donnees, 'donnees-antigravity.json'), 'utf8'));
      const lignesAgy = r.stdout.split(/\r?\n/).filter(l => l.includes('Antigravity'));
      return { stdout: r.stdout, lignesAgy, agy };
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  };

  // 1. Uniquement modèle sans tarif : total.cout === null
  const c1 = executerCas('sans-tarif', [
    etape(1, { model: 'modele-jamais-vu', input_tokens: 100, cache_read_tokens: 2000, output_tokens: 50 }),
  ]);
  assert.equal(c1.agy.total.cout, null);
  assert.match(c1.stdout, /Antigravity : coût inconnu, compactages non comptés -> /);
  assert.equal(c1.lignesAgy.some(l => l.includes('0.00 $')), false, c1.lignesAgy.join('\n'));

  // 2. total.cout === null avec écriture cache Helium post-2027-01-12 sans autres compteurs + supposé sans compteurs
  const c2 = executerCas('helium-suppose', [
    etape(1, {
      created_at: '2027-02-01T10:00:00Z',
      model: 'gemini-helium-high',
      cache_creation_tokens: 5000,
    }),
    etape(2, { model: 'gemini-4-hydrogen-tiered-high' }),
  ]);
  assert.equal(c2.agy.total.cout, null);
  assert.equal(c2.agy.ecrituresSansTarif, 1);
  assert.match(c2.stdout, /Antigravity : coût inconnu, compactages non comptés -> /);
  assert.match(
    c2.stdout,
    /Antigravity : prix supposé, absent de la page de Google, pour gemini-4-hydrogen-tiered : coût inconnu/,
  );
  assert.match(
    c2.stdout,
    /ATTENTION : Antigravity : 1 réponse\(s\) dont l'écriture du cache est sans tarif, coût inconnu/,
  );
  assert.equal(c2.lignesAgy.some(l => l.includes('0.00 $')), false, c2.lignesAgy.join('\n'));

  // 3. Cas mixte : Neon (cout > 0) + supposé sans compteurs → coût inconnu ; puis avec compteurs → X.XX $ du total
  const c3a = executerCas('mixte-inconnu', [
    etape(1, { model: 'gemini-4-neon-high', input_tokens: 100000, cache_read_tokens: 0, output_tokens: 0 }),
    etape(2, { model: 'gemini-4-hydrogen-tiered-high' }),
  ]);
  assert.equal(c3a.agy.total.cout.toFixed(2), '0.30');
  assert.match(c3a.stdout, /Antigravity : 0\.30 \$ au prix de l'API, compactages non comptés -> /);
  assert.match(
    c3a.stdout,
    /Antigravity : prix supposé, absent de la page de Google, pour gemini-4-hydrogen-tiered : coût inconnu/,
  );
  assert.doesNotMatch(c3a.stdout, /0\.00 \$ du total/);

  const c3b = executerCas('mixte-connu', [
    etape(1, { model: 'gemini-4-neon-high', input_tokens: 100000, cache_read_tokens: 0, output_tokens: 0 }),
    etape(2, { model: 'gemini-4-hydrogen-tiered-high' }),
    etape(3, {
      model: 'gemini-4-hydrogen-tiered-high',
      input_tokens: 100000,
      cache_read_tokens: 0,
      output_tokens: 0,
    }),
  ]);
  assert.equal(c3b.agy.total.cout.toFixed(2), '0.45');
  assert.match(c3b.stdout, /Antigravity : 0\.45 \$ au prix de l'API, compactages non comptés -> /);
  assert.match(
    c3b.stdout,
    /Antigravity : prix supposé, absent de la page de Google, pour gemini-4-hydrogen-tiered : 0\.15 \$ du total/,
  );

  // 4. Vrai zéro : modèle tarifé avec compteurs à 0 → total.cout === 0 et 0.00 $ au prix de l'API
  const c4 = executerCas('vrai-zero', [
    etape(1, { model: 'gemini-4-neon-high', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 }),
  ]);
  assert.equal(c4.agy.total.cout, 0);
  assert.match(c4.stdout, /Antigravity : 0\.00 \$ au prix de l'API, compactages non comptés -> /);
});
