// Tests des dossiers et sous-agents Antigravity : bases, index et chemins inventés, jamais de vrais.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  actualiserConversations, dossierDeLUri, dossiersDesUris, rattacher, SANS_DOSSIER,
} from '../../../../plugin/dashboard/lib/sources/antigravity-dossiers.mjs';

const TEMOIN = 'TEXTE-TEMOIN-PRIVE';
const CREATION = 'CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, '
  + 'workspace_uris TEXT, parent_conversation_id TEXT)';
const AJOUT = `INSERT INTO conversation_summaries VALUES (?, '${TEMOIN}', '${TEMOIN}', ?, ?)`;
const uris = (...liste) => JSON.stringify(liste);

test('dossierDeLUri : même résultat sous Windows et sous Linux, une seule écriture par dossier', () => {
  const cas = [
    ['file:///c%3A/Code/mon%20projet', 'C:\\Code\\mon projet'],
    ['file:///C:/Code/mon%20projet/', 'C:\\Code\\mon projet'],
    ['file:///c%3a/Code/%C3%A9t%C3%A9', 'C:\\Code\\été'], ['file:///d%3A/', 'D:\\'], ['file:///d:', 'D:'],
    ['file://serveur/partage/projet', '\\\\serveur\\partage\\projet'],
    ['file:///home/moi/projet/', '/home/moi/projet'], ['file:///', '/'],
    ['file://localhost/home/moi/projet', '/home/moi/projet'], ['file://localhost/c%3A/Code', 'C:\\Code'],
  ];
  for (const [uri, chemin] of cas) assert.equal(dossierDeLUri(uri), chemin, uri);
  // %2F : séparateur caché dans un nom, refusé par fileURLToPath
  for (const uri of [null, 5, '', 'projet', 'https://exemple.test/a', 'file:///home/a%2Fb', 'file:///c%3A/a%5Cb']) {
    assert.equal(dossierDeLUri(uri), null, String(uri));
  }
});

test('dossiersDesUris : 0, 1 ou 2 dossiers, doublon retiré, forme inattendue comptée', () => {
  const [a, b] = ['file:///home/moi/a', 'file:///home/moi/b'];
  const cas = [
    [null, [], 0], ['', [], 0], ['[]', [], 0], [uris(a), ['/home/moi/a'], 0],
    [uris(a, b), ['/home/moi/a', '/home/moi/b'], 0],
    [uris(a, `${a}/`), ['/home/moi/a'], 0], [uris('vscode-remote://x/y', b), ['/home/moi/b'], 1],
    [`["${TEMOIN}`, [], 1], ['{}', [], 1], [7, [], 1],
  ];
  for (const [brut, dossiers, illisibles] of cas) {
    assert.deepEqual(dossiersDesUris(brut), { dossiers, illisibles }, String(brut));
  }
});

// { chemin: taille, date et contenu } : « rien n'est créé ni modifié » se vérifie octet par octet
function photographier(dossier) {
  return Object.fromEntries(readdirSync(dossier, { recursive: true }).sort().map(nom => {
    const f = join(dossier, nom), info = statSync(f);
    return [nom, info.isFile() ? `${info.mtimeMs} ${readFileSync(f, 'base64')}` : 'dossier'];
  }));
}

// Maison jetable. lire(conversations) : une actualisation, qui ne doit rien changer sous .gemini ni montrer le témoin
async function avecMaison(t, fn) {
  const maison = mkdtempSync(join(tmpdir(), 'conso-dossiers-'));
  const gemini = join(maison, '.gemini');
  const chemin = (appli = 'antigravity') => join(gemini, appli, 'conversation_summaries.db');
  const erreurs = [];
  // Node 22 annonce node:sqlite « expérimental » par console.error, une fois par processus : pas un message de l'outil
  t.mock.method(console, 'error', message => {
    if (!/ExperimentalWarning/.test(message)) erreurs.push(message);
  });
  mkdirSync(gemini);
  try {
    await fn({
      maison, chemin, erreurs,
      creerBase(lignes, appli) {
        mkdirSync(dirname(chemin(appli)), { recursive: true });
        rmSync(chemin(appli), { force: true });
        const db = new DatabaseSync(chemin(appli));
        db.exec('PRAGMA journal_mode = WAL');
        db.exec(CREATION);
        for (const [id, dossiers, parent = ''] of lignes) db.prepare(AJOUT).run(id, dossiers, parent);
        db.close();
      },
      ecrireIndex(...lignes) {
        mkdirSync(join(gemini, 'sonar'), { recursive: true });
        writeFileSync(join(gemini, 'sonar', 'sessions-index.jsonl'), lignes.map(l => `${l}\n`).join(''));
      },
      async lire(conversations = new Map()) {
        const avant = photographier(gemini);
        const bilan = await actualiserConversations(conversations, maison);
        assert.deepEqual(photographier(gemini), avant);
        assert.ok(!JSON.stringify([...conversations]).includes(TEMOIN));
        assert.ok(!erreurs.join('').includes(TEMOIN));
        return { ...bilan, conversations };
      },
    });
  } finally {
    rmSync(maison, { recursive: true, force: true, maxRetries: 5 });
  }
}

const ligneIndex = (conversationId, cwd) => JSON.stringify({ ts: '2026-12-20T10:00:00Z', conversationId, cwd });

test('base fermée : dossiers et parent lus, second passage sans changement, aucun fichier créé', async t => {
  await avecMaison(t, async ({ creerBase, lire, erreurs }) => {
    creerBase([
      ['c1', uris('file:///c%3A/a', 'file:///c%3A/b')], ['c2', '', 'c1'], ['c3', uris('file:///home/x'), 'c3'],
    ]);
    const { conversations, modifiee, bases } = await lire();
    assert.deepEqual([...conversations], [
      ['c1', { dossiers: ['C:\\a', 'C:\\b'], parent: null }], ['c2', { dossiers: [], parent: 'c1' }],
      ['c3', { dossiers: ['/home/x'], parent: null }],
    ]);
    assert.deepEqual([modifiee, bases], [true, 1]);
    assert.equal((await lire(conversations)).modifiee, false);
    assert.deepEqual(erreurs, []);
  });
});

// Autre processus qui garde la base ouverte, sa dernière ligne encore dans -wal, jusqu'à sa fin
async function ouvrirAilleurs(base) {
  const code = `
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.prepare(process.argv[2]).run('recente', '["file:///home/recent"]', '');
    console.log('pret');
    process.stdin.once('data', () => { db.close(); process.exit(0); });`;
  const fils = spawn(process.execPath, ['--input-type=module', '-e', code, base, AJOUT], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const [sortie] = await once(fils.stdout, 'data');
  assert.match(String(sortie), /pret/);
  const attendre = async action => {
    const fin = once(fils, 'exit');
    action();
    await fin;
  };
  return { fermer: () => attendre(() => fils.stdin.write('fin')), tuer: () => attendre(() => fils.kill('SIGKILL')) };
}

test('base ouverte par un autre processus, puis arrêt brutal : conversation récente vue, rien d’écrit', async t => {
  await avecMaison(t, async ({ creerBase, chemin, lire, erreurs }) => {
    creerBase([['ancienne', uris('file:///home/ancien')]]);
    const ailleurs = await ouvrirAilleurs(chemin());
    try {
      const { conversations } = await lire();
      assert.deepEqual(conversations.get('recente')?.dossiers, ['/home/recent']);
      assert.equal(conversations.size, 2);
    } finally {
      await ailleurs.tuer();
    }
    assert.deepEqual(readdirSync(dirname(chemin())).length, 3, '-wal et -shm restent après un arrêt brutal');
    assert.deepEqual((await lire()).conversations.get('recente')?.dossiers, ['/home/recent']);
    assert.deepEqual(erreurs, []);
  });
});

test('un seul des fichiers -wal et -shm : base pas ouverte, signalée, dossiers connus gardés', async t => {
  await avecMaison(t, async ({ creerBase, chemin, lire, erreurs }) => {
    for (const manquant of ['-shm', '-wal']) {
      creerBase([['ancienne', uris('file:///home/ancien')]]);
      await (await ouvrirAilleurs(chemin())).tuer();
      unlinkSync(chemin() + manquant);
      const connues = new Map([['ancienne', { dossiers: ['/home/connu'], parent: null }]]);
      const { modifiee, bases } = await lire(connues);
      assert.deepEqual([modifiee, bases], [false, 0]);
      assert.match(erreurs.pop(), /non lue.*un seul des fichiers -wal et -shm/);
      assert.deepEqual(erreurs, []);
      for (const fin of ['-shm', '-wal']) rmSync(chemin() + fin, { force: true });
    }
  });
});

test('base absente, illisible ou de forme inconnue : signalée, sans arrêt, repli sur l’index de sonar', async t => {
  await avecMaison(t, async ({ chemin, ecrireIndex, lire, erreurs }) => {
    ecrireIndex(ligneIndex('c1', 'c:\\Code\\a\\'));
    const attendu = [['c1', { dossiers: ['C:\\Code\\a'], parent: null }]];
    const absente = await lire();
    assert.equal(absente.bases, 0);
    assert.deepEqual([...absente.conversations], attendu);
    assert.deepEqual(erreurs, []);

    mkdirSync(dirname(chemin()));
    writeFileSync(chemin(), `${TEMOIN} `.repeat(500));
    assert.deepEqual([...(await lire()).conversations], attendu);
    assert.match(erreurs.pop(), /base des conversations Antigravity non lue/);

    rmSync(chemin());
    const db = new DatabaseSync(chemin());
    db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT)');
    db.close();
    assert.deepEqual([...(await lire()).conversations], attendu);
    assert.match(erreurs.pop(), /non lue.*no such column/);
    assert.deepEqual(erreurs, []);
  });
});

test('ordre : base, puis dossier déjà connu, puis index ; rien de connu ne se perd', async t => {
  await avecMaison(t, async ({ creerBase, ecrireIndex, lire }) => {
    creerBase([
      ['base', uris('file:///home/base')], ['index', ''], ['connu', ''], ['deux', ''],
    ]);
    const indexDes = nom => ligneIndex(nom, '/home/index');
    ecrireIndex(
      indexDes('base'), ligneIndex('index', '/home/vieux'), indexDes('index'), indexDes('connu'), indexDes('hors base'),
      ligneIndex('deux', '/home/b'),
    );
    const connue = (...dossiers) => ({ dossiers, parent: 'p' });
    const { conversations } = await lire(new Map([
      ['base', connue('/home/connu')], ['index', connue()], ['connu', connue('/home/connu')],
      ['deux', connue('/home/a', '/home/b')], ['disparue', connue('/home/disparu')],
      ['hors base', connue('/home/connu')],
    ]));
    assert.deepEqual([...conversations], [
      ['base', connue('/home/base')], ['index', connue('/home/index')], ['connu', connue('/home/connu')],
      ['deux', connue('/home/a', '/home/b')], ['disparue', connue('/home/disparu')],
      ['hors base', connue('/home/connu')],
    ]);
  });
});

test('plusieurs applis : la base du bureau prime, celle du CLI complète, une base cassée est sautée', async t => {
  await avecMaison(t, async ({ creerBase, chemin, lire, erreurs }) => {
    creerBase([['c1', uris('file:///home/bureau')], ['c2', '']]);
    const lignesCli = [['c1', uris('file:///home/cli')], ['c2', uris('file:///home/cli')], ['c3', '', 'c2']];
    creerBase(lignesCli, 'antigravity-cli');
    const { conversations, bases } = await lire();
    assert.equal(bases, 2);
    assert.deepEqual([...conversations.values()], [
      { dossiers: ['/home/bureau'], parent: null }, { dossiers: ['/home/cli'], parent: null },
      { dossiers: [], parent: 'c2' },
    ]);
    writeFileSync(chemin(), 'pas une base'.repeat(100));
    const suite = await lire();
    assert.equal(suite.bases, 1);
    assert.equal(suite.conversations.size, 3);
    assert.equal(erreurs.length, 1);
  });
});

test('index de sonar : lignes illisibles comptées sans être montrées, adresse de dossier illisible aussi', async t => {
  await avecMaison(t, async ({ creerBase, ecrireIndex, lire, erreurs }) => {
    creerBase([['c1', uris(`https://${TEMOIN}`)]]);
    ecrireIndex(`{"cwd":"${TEMOIN}`, '', 'null', ligneIndex('c2', `relatif/${TEMOIN}`), ligneIndex('c3', '/home/c'));
    const { conversations } = await lire();
    assert.deepEqual([...conversations.keys()], ['c1', 'c3']);
    assert.equal(erreurs.length, 2);
    assert.match(erreurs[0], /1 adresse\(s\) de dossier illisible/);
    assert.match(erreurs[1], /3 ligne\(s\) illisible/);
  });
});

test('rattacher : session, sous-agent, agent et dossier ; sans dossier → libellé explicite, jamais null', () => {
  const conversations = new Map([
    ['mere', { dossiers: ['C:\\Users\\moi\\Code\\a.b', 'D:\\autre'], parent: null }],
    ['fille', { dossiers: ['/home/moi/x'], parent: 'mere' }], ['petite', { dossiers: [], parent: 'fille' }],
    ['b1', { dossiers: [], parent: 'b2' }], ['b2', { dossiers: [], parent: 'b1' }],
  ]);
  const reponses = ['mere', 'fille', 'petite', 'inconnue', 'b1'].map(conversation => ({ conversation, sortie: 5 }));
  const avant = structuredClone(reponses);
  const vues = rattacher(reponses, conversations, cle => `<${cle}>`);
  assert.deepEqual(vues.map(r => [r.session, r.sousAgent, r.agent, r.cleProjet]), [
    ['mere', false, null, 'C--Users-moi-Code-a-b'], ['mere', true, 'fille', '-home-moi-x'],
    ['mere', true, 'petite', SANS_DOSSIER], ['inconnue', false, null, SANS_DOSSIER],
    // Boucle de parents : le calcul se termine
    ['b2', true, 'b1', SANS_DOSSIER],
  ]);
  assert.ok(vues.every(r => r.projet === `<${r.cleProjet}>` && r.sortie === 5));
  assert.deepEqual(reponses, avant, 'réponses de l’archive pas modifiées');
});
