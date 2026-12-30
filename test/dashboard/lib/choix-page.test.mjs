// Interrupteur « Lire Antigravity », côté fichiers : règle (config.local.json l'emporte), page-settings.json, état
// relu, et historique gardé quand on éteint. Dossiers temporaires et données simulées seulement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FICHIER_CHOIX, ecrireChoixPage, garderChoixPage, lireChoixPage,
} from '../../../plugin/dashboard/lib/choix-page.mjs';
import { choisirAntigravity } from '../../../plugin/dashboard/lib/reglages.mjs';

const RACINE = fileURLToPath(new URL('../../../plugin/dashboard', import.meta.url));

function executerMaj(env) {
  execFileSync(process.execPath, [join(RACINE, 'agreger.mjs')], { env, stdio: 'pipe' });
  execFileSync(process.execPath, [join(RACINE, 'exporter.mjs')], { env, stdio: 'pipe' });
}

// Un seul processus, comme le serveur : config.mjs n'y est évalué qu'une fois. `corps` rend ce qu'il faut contrôler.
function avecConfig(dossier, corps) {
  const configUrl = new URL('../../../plugin/dashboard/lib/config.mjs', import.meta.url).href;
  const sonde = `
    import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const [base] = process.argv.slice(1), config = join(base, 'config.local.json');
    const page = join(base, 'data', 'page-settings.json');
    const importer = () => import(${JSON.stringify(configUrl)});
    const essayer = fn => { try { return fn(); } catch (e) { return e.message; } };
    console.log(JSON.stringify(await (async () => { ${corps} })()));`;
  const env = { ...process.env, CONSO_TOKENS_DIR: dossier, HOME: dossier, USERPROFILE: dossier };
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', sonde, dossier], {
    env, encoding: 'utf8',
  }));
}

async function avecDossier(fn) {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-choix-'));
  try { return await fn(dossier); } finally { rmSync(dossier, { recursive: true, force: true, maxRetries: 5 }); }
}

test('règle : la clé de config l\'emporte et verrouille, sinon le choix de la page, sinon éteint', () => {
  const oui = { enabled: true }, non = { enabled: false };
  assert.deepEqual(choisirAntigravity(undefined, undefined), { active: false, verrouille: false });
  assert.deepEqual(choisirAntigravity(undefined, oui), { active: true, verrouille: false });
  assert.deepEqual(choisirAntigravity(oui, non), { active: true, verrouille: true });
  assert.deepEqual(choisirAntigravity(non, oui), { active: false, verrouille: true });
  assert.throws(() => choisirAntigravity(null, oui), /objet/, 'une clé à null est présente : pas prise pour absente');
});

test('page-settings.json : contenu exact, relu tel quel ; absent, aucun choix', () => avecDossier(dossier => {
  assert.equal(lireChoixPage(dossier), undefined);
  writeFileSync(join(dossier, FICHIER_CHOIX), '{}');
  assert.equal(lireChoixPage(dossier), undefined, 'sans la clé, aucun choix');
  for (const enabled of [true, false]) {
    ecrireChoixPage(dossier, enabled);
    assert.deepEqual(JSON.parse(readFileSync(join(dossier, FICHIER_CHOIX), 'utf8')), { antigravity: { enabled } });
    assert.deepEqual(lireChoixPage(dossier), { enabled });
  }
  assert.deepEqual(readdirSync(dossier), [FICHIER_CHOIX], 'pas de fichier temporaire oublié');
}));

test('page-settings.json abîmé : erreur qui nomme le fichier et dit quoi faire, jamais « éteint » en silence',
  () => avecDossier(dossier => {
    for (const abime of ['', '{', 'null', '{"antigravity":true}', '{"antigravity":{"enabled":"oui"}}']) {
      writeFileSync(join(dossier, FICHIER_CHOIX), abime);
      assert.throws(() => lireChoixPage(dossier), /page-settings\.json .*illisible.*le supprimer suffit/s, abime);
    }
    ecrireChoixPage(dossier, true);
    assert.deepEqual(lireChoixPage(dossier), { enabled: true }, 'l\'écriture répare');
  }));

test('garderChoixPage : absent, valide ou abîmé — restaure sans jamais remettre un fichier corrompu',
  () => avecDossier(dossier => {
    const fichier = join(dossier, FICHIER_CHOIX);

    // 1. Absent au départ : la restauration supprime le fichier créé entre-temps
    const restaurerAbsent = garderChoixPage(dossier);
    ecrireChoixPage(dossier, true);
    assert.equal(existsSync(fichier), true);
    restaurerAbsent();
    assert.equal(existsSync(fichier), false);
    assert.equal(lireChoixPage(dossier), undefined);

    // 2. Valide existant (booléen ou objet vide) : contenu exact rétabli
    ecrireChoixPage(dossier, false);
    const avantFaux = readFileSync(fichier, 'utf8');
    const restaurerFaux = garderChoixPage(dossier);
    ecrireChoixPage(dossier, true);
    restaurerFaux();
    assert.equal(readFileSync(fichier, 'utf8'), avantFaux);
    assert.deepEqual(lireChoixPage(dossier), { enabled: false });

    writeFileSync(fichier, '{}');
    const restaurerVide = garderChoixPage(dossier);
    ecrireChoixPage(dossier, true);
    restaurerVide();
    assert.equal(readFileSync(fichier, 'utf8'), '{}');
    assert.equal(lireChoixPage(dossier), undefined);

    // 3. Abîmé : ne lève pas à la capture et supprime le fichier au repli (jamais corrompu ni laissé à true)
    for (const abime of ['abîmé', '{"antigravity":"oui"}']) {
      writeFileSync(fichier, abime);
      const restaurerAbime = garderChoixPage(dossier);
      ecrireChoixPage(dossier, true);
      restaurerAbime();
      assert.equal(existsSync(fichier), false, abime);
      assert.equal(lireChoixPage(dossier), undefined, abime);
    }
  }));

test('état relu à chaque appel, serveur ouvert : clé ajoutée, retirée, fichiers abîmés', () => avecDossier(dossier => {
  const etats = avecConfig(dossier, `
    const { relireAntigravity } = await importer();
    const etats = [relireAntigravity()];
    const apres = fn => { fn(); etats.push(relireAntigravity()); };
    apres(() => writeFileSync(page, '{"antigravity":{"enabled":true}}'));
    apres(() => writeFileSync(config, '{"antigravity":{"enabled":false}}'));
    apres(() => writeFileSync(page, 'abîmé'));
    apres(() => rmSync(config));
    apres(() => writeFileSync(config, '{"antigravity":{"enabled":true},}'));
    apres(() => writeFileSync(config, '{"antigravity":"oui"}'));
    return etats;`);
  const etat = (active, verrouille) => ({ active, verrouille });
  assert.deepEqual(etats, [
    etat(false, false), etat(true, false),
    etat(false, true), etat(false, true), // la clé gagne, même sur un fichier abîmé, qui n'est pas lu
    etat(false, false), // abîmé et sans clé : montré éteint, pour qu'un clic le répare
    etat(null, true), etat(null, true), // config.local.json illisible ou faux : on ne sait pas ce qu'il décide
  ]);
}));

test('page-settings.json abîmé avant le démarrage : le serveur démarre et peut le réparer, seul un calcul échoue',
  () => avecDossier(dossier => {
    const [montre, calcul, repare] = avecConfig(dossier, `
      mkdirSync(join(base, 'data'));
      writeFileSync(page, 'abîmé');
      const cfg = await importer();
      const vus = [cfg.relireAntigravity(), essayer(() => cfg.ANTIGRAVITY.active)];
      writeFileSync(page, '{"antigravity":{"enabled":true}}');
      return [...vus, cfg.ANTIGRAVITY.active];`);
    assert.deepEqual(montre, { active: false, verrouille: false });
    assert.match(calcul, /page-settings\.json .*illisible/);
    assert.equal(repare, true);
  }));

test('clé antigravity fausse dans config.local.json : refusée dès le démarrage, comme les autres clés',
  () => avecDossier(dossier => {
    const message = avecConfig(dossier, `
      writeFileSync(config, '{"antigravity":"oui"}');
      return importer().then(() => 'accepté', e => e.message);`);
    assert.match(message, /config\.local\.json : antigravity/);
  }));

test('éteindre n\'efface jamais l\'historique : rallumé, les chiffres reviennent à l\'identique',
  () => avecDossier(async maison => {
    execFileSync(process.execPath, [join(RACINE, 'demo/generer-demo.mjs'), maison], { stdio: 'ignore' });
    const base = join(maison, '.conso-tokens'), donnees = join(base, 'data');
    // La démo allume Antigravity par la clé : l'utilisateur passe ici à l'interrupteur
    rmSync(join(base, 'config.local.json'));
    mkdirSync(donnees, { recursive: true });
    const env = {
      ...process.env, HOME: maison, USERPROFILE: maison, CONSO_TOKENS_DIR: base,
      XDG_CONFIG_HOME: join(maison, '.config'), APPDATA: join(maison, 'AppData', 'Roaming'),
      LOCALAPPDATA: join(maison, 'AppData', 'Local'),
    };
    const maj = () => executerMaj(env);
    // Sans la date ni la liste des fichiers déjà lus, qui dépendent de l'heure du passage
    const archive = () => {
      const lue = JSON.parse(readFileSync(join(donnees, 'archive-antigravity.json'), 'utf8'));
      return [lue.reponses, lue.compactages, lue.conversations];
    };
    // Sans l'heure de lecture ni les quotas, qui dépendent de l'heure du passage
    const tables = () => Object.fromEntries(readdirSync(join(donnees, 'export'))
      .filter(f => f.includes('_antigravity') && !/^(reglages|quotas)_/.test(f))
      .map(f => [f, readFileSync(join(donnees, 'export', f), 'utf8')]));

    ecrireChoixPage(donnees, true);
    await maj();
    const [archiveAvant, tablesAvant] = [archive(), tables()];
    assert.ok(archiveAvant.every(partie => Object.keys(partie).length > 0));
    assert.equal(Object.keys(tablesAvant).length, 6);

    ecrireChoixPage(donnees, false);
    await maj();
    await maj();
    assert.deepEqual(tables(), {}, 'la vue disparaît');
    assert.deepEqual(archive(), archiveAvant, 'l\'historique ne bouge pas');

    // Pire cas : ses journaux ont disparu entre-temps
    renameSync(join(maison, '.gemini'), join(maison, 'gemini-disparu'));
    ecrireChoixPage(donnees, true);
    await maj();
    assert.deepEqual(archive(), archiveAvant);
    assert.deepEqual(tables(), tablesAvant);
    assert.equal(existsSync(join(base, 'config.local.json')), false, 'config.local.json n\'est jamais écrit');
  }));
