// Tests de cli.mjs et des scripts racine : --help / -h sur toutes les commandes sans aucune écriture sur disque.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acquerirVerrou } from '../../plugin/dashboard/lib/fichiers.mjs';

const CLI = fileURLToPath(new URL('../../plugin/dashboard/cli.mjs', import.meta.url));
const RACINE = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));

test('cli.mjs : --help et -h sur toutes les commandes (EN et FR) affichent l’aide et n’écrivent rien', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-help-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(maison, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: { id: 'msg_help', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } },
    }) + '\n');

    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: dataDir };
    const cas = [
      ['update', '--help'], ['update', '-h'], ['maj', '--help'], ['maj', '-h'],
      ['aggregate', '--help'], ['agreger', '-h'],
      ['export', '--help'], ['exporter', '-h'],
      ['prices', '--help'], ['tarifs', '-h'],
      ['serve', '--help'], ['servir', '-h'],
      ['page', '--help'], ['page', '-h'],
      ['help'], ['help', '--help'], ['aide', '-h'], ['--help'], ['-h'],
    ];

    for (const args of cas) {
      const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, `cli ${args.join(' ')} stderr=${r.stderr}`);
      assert.match(r.stdout, /conso-tokens|Usage/, `aide absente pour ${args.join(' ')}`);
      assert.equal(existsSync(dataDir), false, `aucune écriture permise pour ${args.join(' ')}`);
    }

    // Scripts racine appelés directement avec --help / -h
    for (const script of ['agreger.mjs', 'exporter.mjs', 'maj-tarifs.mjs']) {
      for (const flag of ['--help', '-h']) {
        const r = spawnSync(process.execPath, [join(RACINE, script), flag], { env, encoding: 'utf8' });
        assert.equal(r.status, 0, `${script} ${flag} stderr=${r.stderr}`);
        assert.match(r.stdout, /Usage :/, `${script} ${flag} sans aide`);
        assert.equal(existsSync(dataDir), false, `${script} ${flag} ne doit rien créer`);
      }
    }
    assert.deepEqual(readdirSync(base), ['home']);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('cli.mjs : update --inconnu échoue sans lancer exporter.mjs', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-err-'));
  try {
    const dataDir = join(base, 'conso');
    const env = { ...process.env, HOME: base, USERPROFILE: base, CONSO_TOKENS_DIR: dataDir };
    const r = spawnSync(process.execPath, [CLI, 'update', '--inconnu'], { env, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /option inconnue/);
    assert.equal(existsSync(dataDir), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('cli.mjs : options invalides rejetées sur export, prices et page sans rien écrire', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-opts-'));
  try {
    const dataDir = join(base, 'conso');
    const env = { ...process.env, HOME: base, USERPROFILE: base, CONSO_TOKENS_DIR: dataDir };
    const cas = [
      ['export', '--inconnu'], ['prices', '--page'], ['prices', '--inconnu'], ['page', '--x'],
      ['update', '--inconnu', '--help'], ['page', '--inconnu', '--help'],
      ['update', '--full', '--full'], ['aggregate', '--full', '--full'],
    ];
    for (const args of cas) {
      const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
      assert.equal(r.status, 2, `cli ${args.join(' ')}`);
      assert.equal(existsSync(dataDir), false);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('cli.mjs (#99) : update --full agrège et exporte ; --help documente --full', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-full-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(maison, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: { id: 'msg_full', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
    }) + '\n');
    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: dataDir };

    const rHelpMaj = spawnSync(process.execPath, [CLI, 'update', '--help'], { env, encoding: 'utf8' });
    assert.equal(rHelpMaj.status, 0);
    assert.match(rHelpMaj.stdout, /--full/);
    const rHelpAgr = spawnSync(process.execPath, [CLI, 'aggregate', '--help'], { env, encoding: 'utf8' });
    assert.equal(rHelpAgr.status, 0);
    assert.match(rHelpAgr.stdout, /--full/);

    const r = spawnSync(process.execPath, [CLI, 'update', '--full'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dataDir, 'data', 'donnees.json')), true);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// Dossier personnel d'essai : une réponse Claude, un dossier « projects » et un journal de quotas déplacés
function maisonSonar() {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-auto-'));
  const maison = join(base, 'home');
  const reponse = (dossier, id) => {
    mkdirSync(join(dossier, 'C--projet'), { recursive: true });
    writeFileSync(join(dossier, 'C--projet', `${id}.jsonl`), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
    }) + '\n');
  };
  reponse(join(maison, '.claude', 'projects'), 'msg_a');
  const donnees = join(maison, '.conso-tokens', 'data');
  const env = { ...process.env, HOME: maison, USERPROFILE: maison };
  for (const nom of ['CONSO_TOKENS_DIR', 'CLAUDE_CONFIG_DIR', 'SONAR_DATA_DIR', 'SONAR_AGY_QUOTA_LOG']) delete env[nom];
  const suivi = join(donnees, 'sonar-refresh.json');
  return {
    base, maison, donnees, suivi, reponse,
    maj: (args = [], plus = {}) => spawnSync(process.execPath, [CLI, 'update', '--sonar', ...args], {
      env: { ...env, ...plus }, encoding: 'utf8',
    }),
    lireSuivi: () => JSON.parse(readFileSync(suivi, 'utf8')),
    reglerSuivi: modif => {
      writeFileSync(suivi, JSON.stringify({ ...JSON.parse(readFileSync(suivi, 'utf8')), ...modif }));
    },
    lireDonnees: () => JSON.parse(readFileSync(join(donnees, 'donnees.json'), 'utf8')),
  };
}

const MINUTE = 6e4, JOUR = 864e5;

test('update --sonar --auto : rien sans ouverture, puis au plus toutes les 3 minutes pendant 7 jours', () => {
  const m = maisonSonar();
  try {
    // Jamais ouvert : silence, et aucun dossier créé
    let r = m.maj(['--auto']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
    assert.equal(existsSync(join(m.maison, '.conso-tokens')), false);

    // Dossier présent (npm conso-tokens), mais jamais ouvert par sonar : rien non plus
    mkdirSync(m.donnees, { recursive: true });
    r = m.maj(['--auto']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
    assert.deepEqual(readdirSync(m.donnees), []);

    assert.equal(m.maj().status, 0);
    const { openedAt } = m.lireSuivi();
    assert.ok(Math.abs(Date.now() - openedAt) < MINUTE);
    const { genereLe } = m.lireDonnees();
    assert.equal(readFileSync(join(m.donnees, 'dashboard-date.js'), 'utf8'),
      `globalThis.consoDateDonnees = "${genereLe}";\n`
      + 'globalThis.consoSourcesDonnees = {"claude":true};\n');
    assert.ok(readFileSync(join(m.donnees, 'dashboard.html'), 'utf8').includes(genereLe));

    // Trop tôt : code 3, sans message ni calcul
    r = m.maj(['--auto']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [3, '', '']);
    assert.equal(m.lireDonnees().genereLe, genereLe);

    // Après 3 minutes : calcul, qui ne compte pas comme une ouverture
    const ouvert = Date.now() - 2 * JOUR;
    m.reglerSuivi({ openedAt: ouvert, lastRunAt: Date.now() - 3 * MINUTE });
    assert.equal(m.maj(['--auto']).status, 0);
    assert.notEqual(m.lireDonnees().genereLe, genereLe);
    assert.equal(m.lireSuivi().openedAt, ouvert);
    assert.ok(Date.now() - m.lireSuivi().lastRunAt < MINUTE);

    // Une horloge reculée ne bloque pas : un calcul « dans le futur » n'est pas récent
    m.reglerSuivi({ lastRunAt: Date.now() + JOUR });
    assert.match(m.maj(['--auto']).stdout, /^dashboard -> /m);

    // Pas ouvert depuis 7 jours, ou suivi abîmé : plus rien
    m.reglerSuivi({ openedAt: Date.now() - 7 * JOUR, lastRunAt: 0 });
    r = m.maj(['--auto']);
    assert.deepEqual([r.status, r.stdout], [0, '']);
    writeFileSync(m.suivi, '{');
    r = m.maj(['--auto']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
    assert.equal(m.maj().status, 0, 'une ouverture refait le suivi');
    assert.ok(m.lireSuivi().openedAt > 0);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --auto sans --sonar : option inconnue', () => {
  const m = maisonSonar();
  try {
    const r = spawnSync(process.execPath, [CLI, 'update', '--auto'], {
      env: { ...process.env, HOME: m.maison, USERPROFILE: m.maison, CONSO_TOKENS_DIR: join(m.base, 'conso') },
      encoding: 'utf8',
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /option inconnue « --auto »/);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar : chaque appli garde les chemins de l\'autre, et --auto les reprend tous', () => {
  const m = maisonSonar();
  try {
    const autres = join(m.base, 'autres', 'projects'), quotas = join(m.base, 'quotas.jsonl');
    const sonarAgy = join(m.base, 'sonar-agy');
    m.reponse(autres, 'msg_b');
    writeFileSync(quotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', five_hour: { pct: 10, resets_at: '2026-11-15T14:00:00.000Z' },
      seven_day: { pct: 20, resets_at: '2026-11-22T10:00:00.000Z' },
    })}\n`);
    mkdirSync(join(m.maison, '.gemini', 'sonar'), { recursive: true });
    mkdirSync(sonarAgy);
    writeFileSync(join(sonarAgy, 'quota-log.jsonl'), `${JSON.stringify({
      ts: new Date().toISOString(), source: 'antigravity', pool: 'gemini',
      seven_day: { pct: 33, resets_at: new Date(Date.now() + 3 * JOUR).toISOString() },
    })}\n`);
    const agy = { CONSO_TOKENS_ANTIGRAVITY: '1', SONAR_DATA_DIR: sonarAgy };
    const relevesClaude = sortie => Number(/(\d+) relevés sonar/.exec(sortie)[1]);
    const tableQuotas = join(m.donnees, 'export', 'quotas_antigravity.json');
    const quotasAgy = () => JSON.parse(readFileSync(tableQuotas, 'utf8')).length;

    const claude = m.maj(['--logs', autres, '--quota-log', quotas]);
    assert.equal(claude.status, 0, claude.stderr);
    assert.match(claude.stdout, /^2 réponses uniques/m);
    assert.equal(relevesClaude(claude.stdout), 1);

    // Ouverture depuis Antigravity, qui ne connaît pas le journal de Claude
    const antigravity = m.maj([], agy);
    assert.equal(antigravity.status, 0, antigravity.stderr);
    assert.equal(relevesClaude(antigravity.stdout), 1);
    assert.equal(quotasAgy(), 1);
    assert.deepEqual([m.lireSuivi().claude, m.lireSuivi().antigravity],
      [{ configDir: null, logs: [autres], quotaLog: quotas }, { dataDir: sonarAgy }]);

    m.reglerSuivi({ lastRunAt: 0 });
    const auto = m.maj(['--auto']);
    assert.equal(relevesClaude(auto.stdout), 1);
    assert.equal(quotasAgy(), 1);

    // Dossier supprimé depuis : ignoré, sans bloquer la mise à jour
    rmSync(join(m.base, 'autres'), { recursive: true });
    m.reglerSuivi({ lastRunAt: 0 });
    assert.equal(m.maj(['--auto']).status, 0);

    // Claude rouvert sans chemin propre : les anciens sont oubliés, celui d'Antigravity reste
    assert.equal(m.maj().status, 0);
    assert.deepEqual([m.lireSuivi().claude, m.lireSuivi().antigravity],
      [{ configDir: null, logs: [], quotaLog: null }, { dataDir: sonarAgy }]);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar : --claude-dir et claude.configDir isolent ~/.claude dans tous les modes', () => {
  const m = maisonSonar();
  try {
    const alt = join(m.base, 'claude-alt');
    m.reponse(join(alt, 'projects'), 'msg_alt');
    const agy = { CONSO_TOKENS_ANTIGRAVITY: '1' };

    // (a) Clic Claude avec --claude-dir : ~/.claude/projects (msg_a) est ignoré sur clic, --auto et clic Antigravity
    const clicClaude = m.maj(['--claude-dir', alt]);
    assert.equal(clicClaude.status, 0, clicClaude.stderr);
    assert.equal(m.lireDonnees().reponsesUniques, 1);
    assert.equal(m.lireSuivi().claude.configDir, alt);

    // Une 2e session Claude (autre profil B) en --auto --claude-dir B sort en 0 sans toucher l'archive de A
    const autreProfil = join(m.base, 'claude-b');
    m.reponse(join(autreProfil, 'projects'), 'msg_b');
    m.reglerSuivi({ lastRunAt: 0 });
    const autoAutre = m.maj(['--auto', '--claude-dir', autreProfil]);
    assert.deepEqual([autoAutre.status, autoAutre.stdout, autoAutre.stderr], [0, '', '']);
    assert.equal(m.lireSuivi().lastRunAt, 0);
    assert.equal(m.lireDonnees().reponsesUniques, 1, '--auto d\'un autre profil ne doit pas polluer l\'archive');

    // --auto sans --claude-dir (forme réelle d'Antigravity, sans CONSO_TOKENS_ANTIGRAVITY) : calcule A, pas ~/.claude
    const autoAgy = m.maj(['--auto']);
    assert.equal(autoAgy.status, 0, autoAgy.stderr);
    assert.match(autoAgy.stdout, /^dashboard -> /m);
    assert.equal(m.lireDonnees().reponsesUniques, 1, '--auto Antigravity ne doit pas lire ~/.claude/projects');

    const clicAgy = m.maj([], agy);
    assert.equal(clicAgy.status, 0, clicAgy.stderr);
    assert.equal(m.lireDonnees().reponsesUniques, 1, 'clic Antigravity ne doit pas lire ~/.claude/projects');

    // (c) Retour sur le profil Claude par défaut : configDir revient à null et ~/.claude/projects est relu
    const clicDefaut = m.maj();
    assert.equal(clicDefaut.status, 0, clicDefaut.stderr);
    assert.equal(m.lireSuivi().claude.configDir, null);
    assert.equal(m.lireDonnees().reponsesUniques, 2);

    // Sur profil par défaut (configDir: null), un --auto --claude-dir /tmp/test sort en 0 sans détourner configDir
    m.reglerSuivi({ lastRunAt: 0 });
    const autoIsole = m.maj(['--auto', '--claude-dir', autreProfil]);
    assert.deepEqual([autoIsole.status, autoIsole.stdout, autoIsole.stderr], [0, '', '']);
    assert.equal(m.lireSuivi().claude.configDir, null);
    assert.equal(m.lireSuivi().lastRunAt, 0);
    assert.equal(m.lireDonnees().reponsesUniques, 2);

    // (b) Ouverture initiale depuis Antigravity seul : configDir absent, --auto sans --claude-dir le laisse absent,
    // puis --auto Claude avec --claude-dir le mémorise une fois
    rmSync(join(m.maison, '.conso-tokens'), { recursive: true, force: true });
    const alt2 = join(m.base, 'claude-alt2');
    m.reponse(join(alt2, 'projects'), 'msg_alt2');
    const logsAgy = join(m.maison, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs');
    mkdirSync(logsAgy, { recursive: true });
    assert.equal(m.maj([], agy).status, 0);
    assert.equal(Object.hasOwn(m.lireSuivi().claude, 'configDir'), false);
    m.reglerSuivi({ lastRunAt: 0 });
    assert.equal(m.maj(['--auto']).status, 0);
    assert.equal(Object.hasOwn(m.lireSuivi().claude, 'configDir'), false);
    m.reglerSuivi({ lastRunAt: 0 });
    const autoClaude = m.maj(['--auto', '--claude-dir', alt2]);
    assert.equal(autoClaude.status, 0, autoClaude.stderr);
    assert.equal(m.lireSuivi().claude.configDir, alt2);
    assert.equal(m.lireDonnees().reponsesUniques, 2);

    // (e) Ancien sonar-refresh.json sans clé configDir : relu sans erreur et laissé sans clé sur --auto sans option
    const { configDir: _, ...ancienClaude } = m.lireSuivi().claude;
    m.reglerSuivi({ claude: ancienClaude, lastRunAt: 0 });
    assert.equal(m.maj(['--auto']).status, 0);
    assert.equal(Object.hasOwn(m.lireSuivi().claude, 'configDir'), false);

    // (d) --claude-dir sans valeur, valeur en -, doublé, ou sans --sonar : code 2 sans rien écrire
    const dirErr = join(m.base, 'conso-err');
    const casErr = [
      ['--sonar', '--claude-dir'],
      ['--sonar', '--claude-dir', '--auto'],
      ['--sonar', '--claude-dir', alt, '--claude-dir', alt2],
      ['--claude-dir', alt],
    ];
    for (const args of casErr) {
      const r = spawnSync(process.execPath, [CLI, 'update', ...args], {
        env: { ...process.env, HOME: m.maison, USERPROFILE: m.maison, CONSO_TOKENS_DIR: dirErr },
        encoding: 'utf8',
      });
      assert.equal(r.status, 2, `update ${args.join(' ')}`);
      assert.equal(existsSync(dirErr), false);
    }
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update : verrou pris, --auto abandonne en silence ; ouverture et commande à la main attendent', async () => {
  const m = maisonSonar();
  try {
    assert.equal(m.maj().status, 0);
    m.reglerSuivi({ lastRunAt: 0 });
    let liberer = acquerirVerrou(m.donnees);
    const auto = m.maj(['--auto']);
    assert.deepEqual([auto.status, auto.stdout, auto.stderr], [3, '', '']);
    assert.equal(m.lireSuivi().lastRunAt, 0, 'à redemander : le calcul n\'a pas eu lieu');
    // Rien à faire : le verrou n'est même pas demandé
    const { openedAt } = m.lireSuivi();
    m.reglerSuivi({ openedAt: 0 });
    assert.equal(m.maj(['--auto']).status, 0);
    m.reglerSuivi({ openedAt });

    // Sans --sonar, un clone garderait ses données dans son dossier : celui d'essai est donné
    // CONSO_TOKENS_ATTENTE_MS=0 dans l'environnement parent ne doit pas couper l'attente du verrou
    const journalErr = join(m.base, 'diag-err.log');
    const capteur = join(m.base, 'capteur.mjs');
    writeFileSync(capteur, [
      'import { appendFileSync } from "node:fs";',
      `const f = ${JSON.stringify(journalErr)};`,
      'const log = msg => appendFileSync(f, `[pid=${process.pid} ${process.argv[1]}] ${msg}\\n`);',
      'process.on("uncaughtException", e => {',
      '  log(`UNCAUGHT code=${e?.code} syscall=${e?.syscall} path=${e?.path}\\n${e?.stack || e}`);',
      '  process.exit(1);',
      '});',
      'process.on("unhandledRejection", e => { log(`UNHANDLED ${e?.stack || e}`); process.exit(1); });',
      'const orig = console.error;',
      'console.error = (...a) => { log(`ERR: ${a.join(" ")}`); orig(...a); };',
      'process.on("exit", c => { if (c !== 0 && c !== 3) log(`EXIT=${c}`); });',
    ].join('\n'));
    writeFileSync(journalErr, '');
    const nodeOpts = `--import ${pathToFileURL(capteur).href}`;
    const paires = [[['--sonar'], ''], [[], join(m.maison, '.conso-tokens')]];
    for (let tour = 0; tour < 4; tour++) {
      for (const [options, dossier] of paires) {
        const enfant = spawn(process.execPath, [CLI, 'update', ...options], {
          env: {
            ...process.env, HOME: m.maison, USERPROFILE: m.maison, CONSO_TOKENS_DIR: dossier,
            CONSO_TOKENS_ATTENTE_MS: '0', NODE_OPTIONS: nodeOpts,
          },
          stdio: 'ignore',
        });
        const fin = once(enfant, 'exit');
        // Deux processus Node démarrent l'un après l'autre avant de demander le verrou
        await pause(1500);
        const trace = () => readFileSync(journalErr, 'utf8');
        assert.equal(enfant.exitCode, null, `tour=${tour} update ${options} : attend le verrou\n${trace()}`);
        const tLib = Date.now();
        liberer();
        const resultat = await fin;
        const dt = Date.now() - tLib;
        assert.deepEqual(resultat, [0, null], `tour=${tour} opts=${options} dt=${dt}ms\nTRACE:\n${trace()}`);
        liberer = acquerirVerrou(m.donnees);
      }
    }
    liberer();
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});
