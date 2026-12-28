// Tests de cli.mjs et des scripts racine : --help / -h sur toutes les commandes sans aucune écriture sur disque.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
