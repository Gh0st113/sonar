// Tests d'exporter.mjs : validation des options, détection d'un changement de cycle après agrégation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  creditsFableIncompatibles, cycleIncompatible, fuseauIncompatible, promotionsIncompatibles, lireOptionsExporter,
} from '../../plugin/dashboard/exporter.mjs';
import { NOM_VERROU } from '../../plugin/dashboard/lib/fichiers.mjs';
import { executerMajParDefaut } from '../../plugin/dashboard/lib/serveur.mjs';

const AGREGER = fileURLToPath(new URL('../../plugin/dashboard/agreger.mjs', import.meta.url));
const EXPORTER = fileURLToPath(new URL('../../plugin/dashboard/exporter.mjs', import.meta.url));

test('lireOptionsExporter : --help / -h et refus des options inconnues', () => {
  assert.deepEqual(lireOptionsExporter([]), { aide: false });
  assert.deepEqual(lireOptionsExporter(['--help']), { aide: true });
  assert.deepEqual(lireOptionsExporter(['-h']), { aide: true });
  assert.throws(() => lireOptionsExporter(['--inconnu']), /option inconnue/);
});

test('cycleIncompatible : compare donnees.reset à la config (noms FR/EN normalisés)', () => {
  const dimanche10 = { jour: 'dimanche', jourNum: 0, heureUTC: '10:00' };
  assert.equal(cycleIncompatible({ reset: { jour: 'dimanche', heureUTC: '10:00', fuseau: 'UTC' } }, dimanche10), null);
  assert.equal(cycleIncompatible({ reset: { jour: 'Sunday', heureUTC: '10:00', fuseau: 'UTC' } }, dimanche10), null);
  assert.equal(cycleIncompatible({}, dimanche10), null);
  const lundi08 = { jour: 'lundi', jourNum: 1, heureUTC: '08:00' };
  assert.equal(
    cycleIncompatible({ reset: { jour: 'dimanche', heureUTC: '10:00' } }, lundi08),
    'dimanche 10:00 UTC',
  );
  assert.equal(
    cycleIncompatible({ reset: { jour: 'dimanche', heureUTC: '12:00' } }, dimanche10),
    'dimanche 12:00 UTC',
  );
});

test('exporter.mjs : refuse si weeklyReset a changé depuis agreger.mjs, réussit après ré-agrégation', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-reset-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(maison, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: {
        id: 'msg_reset',
        model: 'claude-opus-5-5',
        usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n');
    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: dataDir };

    // 1. Agrégation avec le cycle par défaut (dimanche 10:00 UTC)
    const agr1 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(agr1.status, 0, agr1.stderr);

    // 2. L'utilisateur change weeklyReset dans config.local.json sans ré-agréger
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({
      weeklyReset: { day: 'monday', hourUTC: '08:00' },
    }));
    const expKo = spawnSync(process.execPath, [EXPORTER], { env, encoding: 'utf8' });
    assert.notEqual(expKo.status, 0);
    assert.match(expKo.stderr, /cycle de reset/);
    assert.match(expKo.stderr, /conso-tokens aggregate|conso-tokens update/);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), false);
    assert.equal(existsSync(join(dataDir, 'data', NOM_VERROU)), false);

    // 3. Après ré-agrégation, l'export réussit et écrit _tables.json
    const agr2 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(agr2.status, 0, agr2.stderr);
    const expOk = spawnSync(process.execPath, [EXPORTER], { env, encoding: 'utf8' });
    assert.equal(expOk.status, 0, expOk.stderr);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), true);
    const donnees = JSON.parse(readFileSync(join(dataDir, 'data', 'donnees.json'), 'utf8'));
    assert.deepEqual(donnees.reset, { jour: 'lundi', heureUTC: '08:00', fuseau: 'UTC' });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('fuseauIncompatible (#98) : ancien donnees.json, casse normalisée et écart de fuseau', () => {
  // Ancien donnees.json sans champ timeZone → Europe/Paris implicite
  assert.equal(fuseauIncompatible({}, 'Europe/Paris'), null);
  assert.equal(fuseauIncompatible({}, 'America/New_York'), 'Europe/Paris');
  // Même fuseau (avec normalisation de casse)
  assert.equal(fuseauIncompatible({ timeZone: 'europe/paris' }, 'Europe/Paris'), null);
  assert.equal(fuseauIncompatible({ timeZone: 'America/New_York' }, 'america/new_york'), null);
  // Fuseaux différents ou valeur invalide enregistrée (jamais falsy)
  assert.equal(fuseauIncompatible({ timeZone: 'America/New_York' }, 'Europe/Paris'), 'America/New_York');
  assert.equal(fuseauIncompatible({ timeZone: 'Mars/Olympus' }, 'Europe/Paris'), 'Mars/Olympus');
  assert.equal(fuseauIncompatible({ timeZone: '' }, 'Europe/Paris'), '""');
  assert.equal(fuseauIncompatible({ timeZone: '   ' }, 'Europe/Paris'), '"   "');
  assert.equal(fuseauIncompatible({ timeZone: null }, 'Europe/Paris'), 'null');
});

test('promotionsIncompatibles (#134) : champ absent = aucune promotion ; toute différence impose de ré-agréger', () => {
  const promo = { debut: 1, fin: 2, multiplicateur: 2, fable: true, note: '' };
  assert.equal(promotionsIncompatibles({}, []), false);
  assert.equal(promotionsIncompatibles({ promotions: [promo] }, [{ ...promo }]), false);
  assert.equal(promotionsIncompatibles({}, [promo]), true);
  assert.equal(promotionsIncompatibles({ promotions: [promo] }, [{ ...promo, fable: false }]), true);
  assert.equal(promotionsIncompatibles({ promotions: [promo] }, []), true);
});

test('exporter.mjs (#98) : refuse si timeZone a changé depuis agreger.mjs, réussit après ré-agrégation', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-tz-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(maison, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-01-01T03:30:00.000Z',
      message: {
        id: 'msg_tz',
        model: 'claude-opus-5-5',
        usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n');
    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: dataDir };

    // 1. Agrégation avec le fuseau par défaut (Europe/Paris)
    const agr1 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(agr1.status, 0, agr1.stderr);

    // 2. Changement de timeZone sans ré-agréger → code de sortie 1
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ timeZone: 'America/New_York' }));
    const expKo = spawnSync(process.execPath, [EXPORTER], { env, encoding: 'utf8' });
    assert.equal(expKo.status, 1);
    assert.match(expKo.stderr, /fuseau horaire/);
    assert.match(expKo.stderr, /conso-tokens aggregate|conso-tokens update/);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), false);
    assert.equal(existsSync(join(dataDir, 'data', NOM_VERROU)), false);

    // 3. Ré-agrégation puis export : timeZone propagé, reset.fuseau reste UTC
    const agr2 = spawnSync(process.execPath, [AGREGER], { env, encoding: 'utf8' });
    assert.equal(agr2.status, 0, agr2.stderr);
    const expOk = spawnSync(process.execPath, [EXPORTER], { env, encoding: 'utf8' });
    assert.equal(expOk.status, 0, expOk.stderr);
    const donnees = JSON.parse(readFileSync(join(dataDir, 'data', 'donnees.json'), 'utf8'));
    assert.equal(donnees.timeZone, 'America/New_York');
    assert.equal(donnees.reset.fuseau, 'UTC');
    assert.ok('2025-12-31' in donnees.parJour);
    const reglages = JSON.parse(readFileSync(join(dataDir, 'data', 'export', 'reglages.json'), 'utf8'));
    assert.equal(reglages[0].fuseau, 'UTC');
    assert.equal(reglages[0].timeZone, 'America/New_York');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('exporter.mjs (#130) : Antigravity allumé → refuse un résultat absent, d’un autre fuseau ou de la 0.8.0', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-antigravity-'));
  try {
    const maison = join(base, 'home'), donnees = join(base, 'data');
    mkdirSync(join(maison, '.claude', 'projects'), { recursive: true });
    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: base };
    const lancer = (script, statut) => {
      const r = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
      assert.equal(r.status, statut, r.stderr);
      return r.stdout + r.stderr;
    };
    lancer(AGREGER, 0);
    // Source allumée depuis l'agrégation : ses tables manqueraient sans rien dire
    writeFileSync(join(base, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    assert.match(lancer(EXPORTER, 1), /donnees-antigravity\.json absent.*conso-tokens update/);
    assert.equal(existsSync(join(donnees, 'export')), false);

    lancer(AGREGER, 0);
    assert.match(lancer(EXPORTER, 0), /jours_antigravity: 0.*CONTRÔLES : OK/s);
    const fichier = join(donnees, 'donnees-antigravity.json');
    const lu = JSON.parse(readFileSync(fichier, 'utf8'));
    // Ses contrôles rejoignent ceux de Claude Code sur la même ligne
    writeFileSync(fichier, JSON.stringify({ ...lu, total: { ...lu.total, appels: 1 } }));
    assert.match(lancer(EXPORTER, 0), /CONTRÔLES : \d+ anomalie.*somme appels de « jours_antigravity »/s);
    writeFileSync(fichier, JSON.stringify({ ...lu, timeZone: 'Asia/Tokyo' }));
    assert.match(lancer(EXPORTER, 1), /donnees-antigravity\.json agrégé avec un autre fuseau/);
    // Mise à jour depuis la 0.8.0, qui n'avait pas les heures
    const { heures, ...ancien } = lu;
    assert.deepEqual(heures, []);
    writeFileSync(fichier, JSON.stringify(ancien));
    assert.match(lancer(EXPORTER, 1), /agrégé par une version précédente.*conso-tokens update/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('creditsFableIncompatibles (#135) : champ absent = aucune période ; période ouverte relue du JSON', () => {
  const ouverte = { debut: 1, fin: null };
  assert.equal(creditsFableIncompatibles({}, []), false);
  const relu = JSON.parse(JSON.stringify({ creditsFable: [ouverte] }));
  assert.equal(creditsFableIncompatibles(relu, [ouverte]), false);
  assert.equal(creditsFableIncompatibles({}, [ouverte]), true);
  assert.equal(creditsFableIncompatibles({ creditsFable: [ouverte] }, [{ debut: 1, fin: 2 }]), true);
  assert.equal(creditsFableIncompatibles({ creditsFable: [ouverte] }, []), true);
});

test('exporter.mjs : verrou actif → code 3, et serveur.mjs renvoie erreur occupe', async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-lock-'));
  try {
    const maison = join(base, 'home');
    const dataDir = join(base, 'conso');
    const donneesDir = join(dataDir, 'data');
    mkdirSync(donneesDir, { recursive: true });
    writeFileSync(join(donneesDir, NOM_VERROU), JSON.stringify({
      pid: process.pid, creeLe: new Date().toISOString(), jeton: 'test-lock',
    }));
    const env = { ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: dataDir };
    const r = spawnSync(process.execPath, [EXPORTER], { env, encoding: 'utf8' });
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /déjà en cours/);

    // Le serveur local doit aussi traduire un code 3 d'exporter.mjs en erreur « occupe » (HTTP 409)
    const fauxCode = join(base, 'code');
    mkdirSync(fauxCode, { recursive: true });
    writeFileSync(join(fauxCode, 'agreger.mjs'), 'process.exit(0);\n');
    writeFileSync(join(fauxCode, 'exporter.mjs'), 'console.error("déjà en cours"); process.exit(3);\n');
    const res = await executerMajParDefaut(fauxCode, { env });
    assert.equal(res.ok, false);
    assert.equal(res.etape, 'export');
    assert.equal(res.erreur, 'occupe');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
