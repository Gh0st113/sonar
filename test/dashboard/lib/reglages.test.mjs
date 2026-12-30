// Tests des validateurs de réglages (15/11, plan #5) : node --test reglages.test.mjs
// Purs : aucune donnée ni config.local.json nécessaire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import {
  lireCycle, lireResets, lireForfaits, lireCache, lireObjectifContexte, lireTrous, lireFuseau, FUSEAU_DEFAUT,
  lireDelaiMaj, lirePromotions, lireCreditsFable, lireAntigravity, DELAI_MAJ_DEFAUT,
  CYCLE_DEFAUT, nomsAnciens, choisirDossierDonnees, fabriquerNomProjet, NOM_SCRATCH_CLAUDE_DESKTOP,
  choisirBase, INDICES_CLONE, racineSonar,
} from '../../../plugin/dashboard/lib/reglages.mjs';
import * as semaine from '../../../plugin/dashboard/lib/semaine.mjs';
import { fabriquer } from '../../../plugin/dashboard/lib/semaine.mjs';

test('lireObjectifContexte (#16) : défaut, pourcentages entiers acceptés, refus clairs', () => {
  assert.deepEqual(lireObjectifContexte(undefined), { partMax: 0.5 });
  assert.deepEqual(lireObjectifContexte({}), { partMax: 0.5 });
  assert.deepEqual(lireObjectifContexte({ maxShare: 0.4 }), { partMax: 0.4 });
  assert.deepEqual(lireObjectifContexte({ maxShare: 0.29 }), { partMax: 0.29 }, '0.29 × 100 n\'est pas un entier exact');
  assert.deepEqual(lireObjectifContexte({ maxShare: 1 }), { partMax: 1 });
  assert.deepEqual(lireObjectifContexte({ maxShare: 0.01 }), { partMax: 0.01 });
  for (const v of [0, -0.1, 1.5, 0.375, 1e-11, '0.4', null, NaN])
    assert.throws(() => lireObjectifContexte({ maxShare: v }), /maxShare/, JSON.stringify(v));
  assert.throws(() => lireObjectifContexte(0.4), /doit être un objet/);
  assert.throws(() => lireObjectifContexte([]), /doit être un objet/);
  assert.throws(() => lireObjectifContexte({ maxShare: 0.4, threshold: 100000 }), /champ inconnu « threshold »/);
});

const defaut = fabriquer(lireCycle(undefined)).debutSemaine;
const cycle = valeur => fabriquer(lireCycle(valeur)).debutSemaine;

test('lireCycle : même fonction depuis reglages.mjs et depuis semaine.mjs (API canonique)', () => {
  assert.equal(semaine.lireCycle, lireCycle);
  assert.equal(semaine.CYCLE_DEFAUT, CYCLE_DEFAUT);
});

test('lireResets : cinq entrées invalides, cinq erreurs', () => {
  const invalides = [
    [{ quand: '2026-11-03 21:00', type: 'hebdo' }],                                   // espace au lieu de T
    [{ quand: '2026-11-03T21:00', type: 'hebdo' }],                                   // sans Z
    [{ quand: '2026-11-03T21:00Z', type: '5h' }],                                     // type inconnu
    [{ quand: '2026-11-03T21:00Z', type: 'hebdo', lieu: 'x' }],                       // champ en trop
    [{ quand: '2026-11-03T21:00Z', type: 'hebdo' }, { quand: '2026-11-03T21:00Z', type: 'hebdo' }], // doublon
    [{ quand: '2026-11-03T21:00Z', type: 'fable' }, { quand: '2026-11-03T21:00Z', type: 'fable' }], // doublon fable
  ];
  for (const v of invalides) assert.throws(() => lireResets(v, defaut), Error, JSON.stringify(v));
  // « all » (#134) coupe déjà tout : refusé avec un autre type au même instant, dans les deux ordres
  for (const type of ['hebdo', 'fable']) {
    const paire = [{ quand: '2026-11-03T21:00Z', type }, { quand: '2026-11-03T21:00Z', type: 'all' }];
    assert.throws(() => lireResets(paire, defaut), /"all" coupe déjà tous les compteurs/);
    assert.throws(() => lireResets([...paire].reverse(), defaut), /"all" coupe déjà tous les compteurs/);
  }
  assert.throws(() => lireResets([{ quand: '2026-11-03T21:00:00Z', type: 'hebdo' }], defaut), /« quand »/,
    'secondes refusées');
  assert.throws(() => lireResets([{ quand: '2026-02-31T21:00Z', type: 'hebdo' }], defaut), /« quand »/,
    'date impossible');
});

test('lireResets : ancienne forme → même table semaines, precis vide', () => {
  assert.deepEqual(lireResets({ '2026-01-04': 'nuit du 3 au 4' }, defaut),
    { semaines: { '2026-01-04': 'nuit du 3 au 4' }, precis: [] });
});

test('lireResets : ancienne forme, clés et valeurs vérifiées (#53)', () => {
  assert.throws(() => lireResets({ '2026-1-4': 'x' }, defaut), /jour réel AAAA-MM-JJ/, 'forme de clé');
  assert.throws(() => lireResets({ '2026-02-31': 'x' }, defaut), /jour réel AAAA-MM-JJ/, 'jour impossible');
  assert.throws(() => lireResets({ '2026-01-05': 'x' }, defaut), /pas un début de semaine.*2026-01-04/, 'lundi, cycle dimanche');
  assert.throws(() => lireResets({ '2026-01-04': 3 }, defaut), /valeur doit être un texte/, 'valeur non texte');
  // Le début de semaine suit le cycle : lundi accepté avec un cycle du lundi, dimanche refusé
  const lundi = cycle({ jour: 'lundi', heureUTC: '08:00' });
  assert.deepEqual(lireResets({ '2026-01-05': 'x' }, lundi).semaines, { '2026-01-05': 'x' });
  assert.throws(() => lireResets({ '2026-01-04': 'x' }, lundi), /pas un début de semaine/);
  // Heure de remise à zéro tardive : le jour reste accepté
  assert.deepEqual(lireResets({ '2026-01-04': 'x' }, cycle({ jour: 'dimanche', heureUTC: '23:59' })).semaines,
    { '2026-01-04': 'x' });
  assert.deepEqual(lireResets({}, defaut), { semaines: {}, precis: [] });
});

test('lireResets : nouvelle forme → semaines vide, semaine du reset selon le cycle', () => {
  const v = [{ quand: '2026-11-03T21:00Z', type: 'hebdo', note: 'essai' }];
  const r = lireResets(v, defaut);
  assert.deepEqual(r.semaines, {});
  assert.equal(r.precis.length, 1);
  assert.equal(r.precis[0].semaine, '2026-11-01');   // dimanche 10:00 UTC : la semaine commence le 1er
  assert.equal(r.precis[0].quand, Date.parse('2026-11-03T21:00Z'));
  assert.equal(r.precis[0].note, 'essai');
  assert.equal(lireResets(v, cycle({ jour: 'lundi', heureUTC: '08:00' })).precis[0].semaine, '2026-11-02');
  assert.equal(lireResets([{ quand: '2026-11-01T09:00Z', type: 'hebdo' }], defaut).precis[0].semaine, '2026-10-25');
});

test('lireResets (#134) : type « all » accepté, et à côté d’un autre type à un autre instant', () => {
  const { precis } = lireResets([
    { quand: '2026-11-03T21:00Z', type: 'all', note: 'bouton' }, { quand: '2026-11-03T21:01Z', type: 'fable' },
  ], defaut);
  assert.deepEqual(precis.map(p => [p.type, p.note, p.semaine]), [['all', 'bouton', '2026-11-01'],
    ['fable', '', '2026-11-01']]);
});

test('lireResets : note facultative, absent → rien ; liste vide → rien', () => {
  assert.equal(lireResets([{ quand: '2026-11-03T21:00Z', type: 'hebdo' }], defaut).precis[0].note, '');
  assert.deepEqual(lireResets(undefined, defaut), { semaines: {}, precis: [] });
  assert.deepEqual(lireResets([], defaut), { semaines: {}, precis: [] });
});

// ---- Forfaits déclarés à la main (clé forfaits, 15/11, plan #2) ----
const forfaits = (valeur, cyc = lireCycle(undefined)) => lireForfaits(valeur, cyc, fabriquer(cyc).debutSemaine);
const semaineDe = (date, cyc) => forfaits({ [date]: 'Pro' }, cyc)[0].semaine;

test('lireForfaits : sans clé → liste vide', () => {
  assert.deepEqual(forfaits(undefined), []);
  assert.deepEqual(forfaits({}), []);
});

test('lireForfaits : le jour de la remise à zéro est dans la nouvelle semaine, quelle que soit l’heure du cycle', () => {
  assert.equal(semaineDe('2026-11-01', lireCycle(undefined)), '2026-11-01'); // dimanche 10:00 (défaut)
  assert.equal(semaineDe('2026-10-31', lireCycle(undefined)), '2026-10-25'); // samedi : semaine d'avant
  // après midi UTC
  assert.equal(semaineDe('2026-11-01', lireCycle({ jour: 'dimanche', heureUTC: '18:00' })), '2026-11-01');
  assert.equal(semaineDe('2026-11-02', lireCycle({ jour: 'lundi', heureUTC: '08:00' })), '2026-11-02'); // lundi 08:00
  // dimanche : semaine d'avant
  assert.equal(semaineDe('2026-11-01', lireCycle({ jour: 'lundi', heureUTC: '08:00' })), '2026-10-26');
  assert.equal(semaineDe('2026-11-03', lireCycle(undefined)), '2026-11-01'); // mardi : semaine qui le contient
});

test('lireForfaits : tri par date, changement vrai seulement si le libellé change', () => {
  const r = forfaits({ '2026-11-08': 'Max 5x', '2026-11-01': 'Pro', '2026-11-15': ' max 5X ' });
  assert.deepEqual(r.map(e => e.date), ['2026-11-01', '2026-11-08', '2026-11-15']);
  assert.deepEqual(r.map(e => e.changement), [false, true, false]);
  assert.deepEqual(r[0], { date: '2026-11-01', semaine: '2026-11-01', forfait: 'Pro', changement: false });
});

test('lireForfaits : espaces de bord retirés, « Pro » puis « pro » = pas de changement', () => {
  const r = forfaits({ '2026-11-01': '  Pro  ', '2026-11-08': ' pro ' });
  assert.equal(r[0].forfait, 'Pro');
  assert.equal(r[1].changement, false);
});

test('lireForfaits : libellés génériques acceptés (lettres de toutes langues, chiffres, . + -)', () => {
  const r = forfaits({ '2026-11-01': 'Team Premium', '2026-11-08': 'Équipe', '2026-11-15': 'Max 5x',
    '2026-11-22': 'Ultra+' });
  assert.deepEqual(r.map(e => e.forfait), ['Team Premium', 'Équipe', 'Max 5x', 'Ultra+']);
});

test('lireForfaits : entrées invalides → erreur (échec fermé)', () => {
  const invalides = [
    [[], 'objet'], [null, 'objet'], ['Pro', 'objet'], [3, 'objet'],
    [{ '2026-13-01': 'Pro' }, 'illisible'], [{ '2026-1-5': 'Pro' }, 'illisible'],
    [{ '2026-02-30': 'Pro' }, 'illisible'],
    [{ '2026-11-01': '' }, 'vide'], [{ '2026-11-01': '   ' }, 'vide'],
    [{ '2026-11-01': 'a'.repeat(41) }, '40 caractères'],
    [{ '2026-11-01': 3 }, 'texte'],
    [{ '2026-11-01': 'Pro (50 %)' }, 'alphabet'],
    [{ '2026-11-01': 'Pro', '2026-11-03': 'Max 5x' }, 'même semaine'],
  ];
  for (const [v, motif] of invalides) assert.throws(() => forfaits(v), new RegExp(motif), JSON.stringify(v));
  assert.doesNotThrow(() => forfaits({ '2026-11-01': 'a'.repeat(40) }));
});

test('lireForfaits : longueur comptée en caractères (et non en unités UTF-16) : 21 lettres astrales acceptées', () => {
  assert.equal(forfaits({ '2026-11-01': '𐐀'.repeat(21) })[0].forfait, '𐐀'.repeat(21));
  assert.throws(() => forfaits({ '2026-11-01': '𐐀'.repeat(41) }), /40 caractères/);
});

test('choisirBase : mode clone par chacun des indices, mode paquet sans indice, CONSO_TOKENS_DIR prioritaire', async () => {
  const { choisirBase } = await import('../../../plugin/dashboard/lib/reglages.mjs');
  const base = (presents, env) => choisirBase({ ici: '/code', maison: '/moi', env, existe: p => presents.includes(p) });
  for (const n of ['.git', 'config.local.json', 'donnees'])
    assert.deepEqual(base([`/code/${n}`]), { mode: 'clone', base: '/code', force: false });
  assert.deepEqual(base([]), { mode: 'paquet', base: '/moi/.conso-tokens', force: false });
  assert.deepEqual(base([], { CONSO_TOKENS_DIR: '/ailleurs' }), { mode: 'paquet', base: '/ailleurs', force: true });
  assert.deepEqual(base(['/code/.git'], { CONSO_TOKENS_DIR: '/ailleurs' }),
    { mode: 'clone', base: '/ailleurs', force: true });
  assert.deepEqual(base([], { CONSO_TOKENS_DIR: '   ' }), { mode: 'paquet', base: '/moi/.conso-tokens', force: false });
});

test('INDICES_CLONE : data/ n’en fait pas partie (un data/ égaré dans le paquet ne le fait pas passer en mode clone)',
  async () => {
    const { INDICES_CLONE, choisirBase } = await import('../../../plugin/dashboard/lib/reglages.mjs');
    assert.ok(!INDICES_CLONE.includes('data'));
    assert.ok(INDICES_CLONE.includes('donnees'));
    assert.equal(choisirBase({ ici: '/paquet', maison: '/moi', env: {}, existe: p => p === '/paquet/data' }).mode,
      'paquet');
  });

test('racineSonar : clone ou worktree de sonar seulement, pas un node_modules ni un plugin installé', () => {
  const racine = (ici, presents) => racineSonar({ ici, joindre: posix.join, existe: p => presents.includes(p) });
  const manifeste = '/sonar/plugin/.claude-plugin/plugin.json';
  assert.equal(racine('/sonar/plugin/dashboard', [manifeste, '/sonar/.git']), '/sonar');
  assert.equal(racine('/sonar/plugin/dashboard', [manifeste]), null);
  assert.equal(racine('/sonar/plugin/dashboard', ['/sonar/.git']), null);
  assert.equal(racine('/projet/node_modules/conso-tokens', ['/projet/.git']), null);
});

test('choisirBase : un dépôt sonar vaut un clone ; CONSO_TOKENS_SONAR=1 l’emporte sur chaque indice', () => {
  const depot = ['/s/plugin/.claude-plugin/plugin.json', '/s/.git'];
  const base = (presents, env) => choisirBase({
    ici: '/s/plugin/dashboard', maison: '/moi', env, joindre: posix.join, existe: p => presents.includes(p),
  });
  assert.deepEqual(base(depot), { mode: 'clone', base: '/s/plugin/dashboard', force: false });
  for (const presents of [depot, ...INDICES_CLONE.map(n => [`/s/plugin/dashboard/${n}`])]) {
    assert.deepEqual(base(presents, { CONSO_TOKENS_SONAR: '1' }),
      { mode: 'paquet', base: '/moi/.conso-tokens', force: false });
    assert.equal(base(presents, { CONSO_TOKENS_SONAR: '0' }).mode, 'clone');
  }
  assert.deepEqual(base(depot, { CONSO_TOKENS_SONAR: '1', CONSO_TOKENS_DIR: '/ailleurs' }),
    { mode: 'paquet', base: '/ailleurs', force: true });
});

test('choisirBase : CONSO_TOKENS_DIR en ~/ développé, chemin relatif refusé (il dépendrait du dossier courant)',
  async () => {
    const { choisirBase } = await import('../../../plugin/dashboard/lib/reglages.mjs');
    const base = env => choisirBase({ ici: '/code', maison: '/moi', env, existe: () => false }).base;
    assert.equal(base({ CONSO_TOKENS_DIR: '~/alt' }), '/moi/alt');
    assert.equal(base({ CONSO_TOKENS_DIR: '~' }), '/moi');
    assert.equal(base({ CONSO_TOKENS_DIR: 'C:/alt' }), 'C:/alt');
    for (const v of ['data', './data', '../data', 'C:alt', '~autre']) assert.throws(() => base({ CONSO_TOKENS_DIR: v }),
      /chemin absolu/);
  });

// ---- Noms anglais (lot 1, 17/11) : chaque réglage s'écrit sous son nom anglais ou son ancien nom,
// jamais les deux ----
const ANCIENNE = {
  dossierDonnees: '~/conso-tokens-donnees', renommerProjets: [['projet-a-masquer', 'masqué']],
  remiseAZero: { jour: 'monday', heureUTC: '08:00' },
  resets: [{ quand: '2026-01-06T19:30Z', type: 'hebdo', note: 'essai' }], forfaits: { '2026-01-04': 'Pro' },
  trous: [['2026-01-10', '2026-01-12', 'perdus']],
  motifProjet: '^Documents-(.*)$',
};
const NOUVELLE = {
  dataDir: '~/conso-tokens-donnees', renameProjects: [['projet-a-masquer', 'masqué']],
  weeklyReset: { day: 'monday', hourUTC: '08:00' },
  resets: [{ when: '2026-01-06T19:30Z', type: 'weekly', note: 'essai' }], plans: { '2026-01-04': 'Pro' },
  gaps: [['2026-01-10', '2026-01-12', 'perdus']],
  projectPattern: '^Documents-(.*)$',
};
test('nomsAnciens : une config entièrement nouvelle devient exactement l’ancienne (mêmes valeurs lues ensuite)', () => {
  assert.deepEqual(nomsAnciens(NOUVELLE), ANCIENNE);
  assert.deepEqual(nomsAnciens(ANCIENNE), ANCIENNE);   // l'ancienne ne change pas
  assert.deepEqual(nomsAnciens({}), {});
});

test('nomsAnciens : mélange entre clés différentes permis (day + heureUTC, plans + when)', () => {
  const r = nomsAnciens({ weeklyReset: { day: 'monday', heureUTC: '08:00' },
    resets: [{ when: '2026-01-06T19:30Z', type: 'hebdo' }] });
  assert.deepEqual(r.remiseAZero, { jour: 'monday', heureUTC: '08:00' });
  assert.deepEqual(r.resets, [{ quand: '2026-01-06T19:30Z', type: 'hebdo' }]);
});

test('nomsAnciens : type « weekly » devient « hebdo » et « fable » reste « fable »', () => {
  const r = nomsAnciens({
    resets: [
      { when: '2026-11-03T21:00Z', type: 'weekly' },
      { quand: '2026-11-10T21:00Z', type: 'hebdo' },
      { when: '2026-11-11T14:30Z', type: 'fable', note: 'reset Fable' },
      // Un reset hebdo et un reset Fable au même instant portent sur des compteurs distincts : permis
      { when: '2026-11-10T21:00Z', type: 'fable' },
    ],
  });
  assert.deepEqual(r.resets.map(e => e.type), ['hebdo', 'hebdo', 'fable', 'fable']);
  const lus = lireResets(r.resets, defaut);
  assert.equal(lus.precis.length, 4);
  assert.equal(lus.precis[2].type, 'fable');
  assert.equal(lus.precis[2].semaine, '2026-11-08');
  assert.equal(lireResets(nomsAnciens(NOUVELLE).resets, defaut).precis[0].note, 'essai');
});

test('nomsAnciens : même réglage sous les deux noms → arrêt (même valeur ou non)', () => {
  const doublons = [
    { dataDir: 'a', dossierDonnees: 'a' }, { weeklyReset: {}, remiseAZero: {} },
    { projectPattern: 'x', motifProjet: 'x' },
    { renameProjects: [], renommerProjets: [] }, { plans: {}, forfaits: {} }, { gaps: [], trous: [] },
    { weeklyReset: { day: 'monday', jour: 'monday' } }, { weeklyReset: { hourUTC: '08:00', heureUTC: '08:00' } },
    { resets: [{ when: '2026-11-03T21:00Z', quand: '2026-11-03T21:00Z', type: 'hebdo' }] },
  ];
  for (const c of doublons) assert.throws(() => nomsAnciens(c), /deux noms/, JSON.stringify(c));
});

test('nomsAnciens : clé nouvelle seule pour la forme resets objet (date → quand) : inchangée', () => {
  assert.deepEqual(nomsAnciens({ resets: { '2026-01-04': 'nuit' } }), { resets: { '2026-01-04': 'nuit' } });
});

// ---- Dossier des données sans chemin explicite (lot 1, 17/11) ----
test('choisirDossierDonnees : rien → data ; donnees seul → donnees (installation antérieure) ; data seul → data',
  () => {
    const dossier = presents =>
      choisirDossierDonnees({ base: '/base', existe: p => presents.includes(p), joindre: (a, b) => `${a}/${b}` });
    assert.equal(dossier([]), 'data');
    assert.equal(dossier(['/base/donnees']), 'donnees');
    assert.equal(dossier(['/base/data']), 'data');
  });

test('choisirDossierDonnees : data ET donnees présents → arrêt, message qui nomme les deux', () => {
  assert.throws(() => choisirDossierDonnees({ base: '/base', existe: () => true, joindre: (a, b) => `${a}/${b}` }),
    /« data » et « donnees »/);
});

test('lireCache : défauts, réglage partiel, refus clairs', () => {
  assert.deepEqual(lireCache(undefined),
    { principal: { ttl: 'auto', ecritureMin: 20000 }, sousAgent: { ttl: 'auto', ecritureMin: 10000 } });
  assert.deepEqual(lireCache({ subagents: { ttl: '1h' } }),
    { principal: { ttl: 'auto', ecritureMin: 20000 }, sousAgent: { ttl: '1h', ecritureMin: 10000 } });
  assert.deepEqual(lireCache({ main: { minWrite: 5000 } }).principal, { ttl: 'auto', ecritureMin: 5000 });
  assert.throws(() => lireCache([]), /doit être un objet/);
  assert.throws(() => lireCache({ principal: {} }), /clé inconnue « principal »/);
  assert.throws(() => lireCache({ main: { ttl: '30m' } }), /main\.ttl/);
  assert.throws(() => lireCache({ main: { minWrite: 0 } }), /main\.minWrite/);
  assert.throws(() => lireCache({ subagents: { duree: '5m' } }), /champ inconnu « duree »/);
});

test('fabriquerNomProjet (#69) : scratch Claude Desktop regroupés par défaut, surchargeables et idempotents', () => {
  const nom = fabriquerNomProjet({ maison: 'C:\\Users\\moi' });
  const casScratch = [
    'C--Users-moi-AppData-Local-Claude-Data-claude_1-scratch-workspaces-1af4-scratch-2026-11-20-abcdef',
    'AppData-Local-Claude-Data-claude-1-scratch-workspaces-1af4-scratch-2026-11-20-abcdef',
    'C--Users-moi-AppData-Roaming-Claude-scratch-workspaces-1af4',
    '-Users-moi-Library-Application-Support-Claude-scratch-workspaces-1af4',
    '-home-moi--config-Claude-scratch-workspaces-1af4',
    'C--Users-moi-AppData-Local-Temp-claude-1234-scratchpad',
    'AppData-Local-Temp-claude-1234-scratchpad',
    '-tmp-claude-1000-home-moi-projet-scratchpad',
    '-private-tmp-claude-501-scratchpad',
  ];
  for (const cle of casScratch) {
    assert.equal(nom(cle), NOM_SCRATCH_CLAUDE_DESKTOP, cle);
    assert.equal(nom(nom(cle)), NOM_SCRATCH_CLAUDE_DESKTOP, `idempotence : ${cle}`);
  }
  // Un vrai dossier utilisateur qui contient le mot « scratchpad » hors Temp/tmp-claude n'est pas regroupé
  assert.equal(nom('C--Users-moi-Documents-mon-scratchpad'), 'Documents-mon-scratchpad');
  // Idem pour « scratch-workspaces » hors dossier d'application Claude Desktop (même sous un parent « claude »)
  assert.equal(nom('C--Users-moi-Documents-scratch-workspaces-notes'), 'Documents-scratch-workspaces-notes');
  assert.equal(nom('C--Users-moi-Documents-claude-Code-scratch-workspaces'),
    'Documents-claude-Code-scratch-workspaces');
  assert.equal(nom('C--Users-moi--claude-scratch-workspaces'), '-claude-scratch-workspaces');
  assert.equal(
    fabriquerNomProjet({ maison: 'C:\\Users\\claude' })('C--Users-claude-Documents-scratch-workspaces-notes'),
    'Documents-scratch-workspaces-notes',
  );
  assert.equal(
    fabriquerNomProjet({ maison: '/Users/temp' })('-Users-temp-claude-scratchpad'),
    'claude-scratchpad',
  );
  assert.equal(nom('C--Users-moi-Documents-Code-projet--claude-worktrees-wt1'), 'Documents-Code-projet');
  assert.equal(nom('Documents-Code-projet'), 'Documents-Code-projet');

  // Priorité : renameProjects puis projectPattern l'emportent toujours sur le regroupement par défaut
  const avecRenommer = fabriquerNomProjet({
    maison: 'C:\\Users\\moi',
    renommer: [[/scratch-workspaces/i, 'Mes brouillons'], [/.*/, 'Tout']],
  });
  assert.equal(avecRenommer(casScratch[0]), 'Mes brouillons');
  assert.equal(avecRenommer('Cowork'), 'Cowork');

  const avecMotif = fabriquerNomProjet({
    maison: 'C:\\Users\\moi',
    motif: /scratch-(\d{4}-\d{2}-\d{2})-[0-9a-f]+$/i,
  });
  assert.equal(avecMotif(casScratch[0]), '2026-11-20');
  assert.equal(avecMotif('2026-11-20'), '2026-11-20');
  assert.equal(avecMotif(casScratch[3]), NOM_SCRATCH_CLAUDE_DESKTOP);
});

test('lireTrous (#96) : dates calendaires réelles, bornes d’année, début <= fin, raison texte', () => {
  assert.deepEqual(lireTrous(undefined), []);
  assert.deepEqual(lireTrous([]), []);
  const valides = [
    ['2026-01-10', '2026-01-12', 'journaux perdus'],
    ['2024-02-29', '2024-02-29', 'bissextile'],
  ];
  assert.deepEqual(lireTrous(valides, 2027), valides);

  const invalides = [
    [null, /liste/],
    ['2026-01-10', /liste/],
    [['2026-01-10'], /triplet/],
    [[['2026-01-10', '2026-01-12']], /triplet/],
    [[['2026-01-10', '2026-01-12', 'a', 'b']], /triplet/],
    [[['2026-02-30', '2026-03-01', 'février']], /date réelle/],
    [[['2026-02-29', '2026-03-01', 'non bissextile']], /date réelle/],
    [[['2026-13-01', '2026-13-02', 'mois 13']], /date réelle/],
    [[['2026-1-10', '2026-01-12', 'format']], /date réelle/],
    [[['pas-une-date', '2026-01-12', 'texte']], /date réelle/],
    [[['1999-12-31', '2026-01-12', 'année basse']], /année/],
    [[['2026-01-01', '2099-01-01', 'faute de frappe']], /année/],
    [[['2026-01-15', '2026-01-10', 'inversé']], /après fin/],
    [[['2026-01-10', '2026-01-12', 42]], /raison/],
    [[['2026-01-10', '2026-01-12', null]], /raison/],
  ];
  for (const [entree, motif] of invalides) {
    assert.throws(() => lireTrous(entree, 2027), motif, JSON.stringify(entree));
  }
  // Sans anneeMax explicite : 2099 reste rejetée aussi
  assert.throws(() => lireTrous([['2026-01-01', '2099-01-01', 'faute de frappe']]), /année/);
});

test('lirePromotions (#134) : absente → aucune ; bornes en ms, fable vrai par défaut, tri, contiguës acceptées', () => {
  assert.deepEqual(lirePromotions(undefined), []);
  assert.deepEqual(lirePromotions([]), []);
  const noel = { start: '2026-12-21T19:00Z', end: '2027-01-04T00:00Z', multiplier: 2, fable: false, note: 'Noël 2026' };
  const avant = { start: '2026-12-20T19:00Z', end: '2026-12-21T19:00Z', multiplier: 1.5 };
  assert.deepEqual(lirePromotions([noel, avant]), [
    { debut: Date.UTC(2026, 11, 20, 19), fin: Date.UTC(2026, 11, 21, 19), multiplicateur: 1.5, fable: true, note: '' },
    {
      debut: Date.UTC(2026, 11, 21, 19), fin: Date.UTC(2027, 0, 4),
      multiplicateur: 2, fable: false, note: 'Noël 2026',
    },
  ]);
});

test('lirePromotions (#134) : chaque entrée invalide → erreur qui nomme le champ', () => {
  const ok = { start: '2026-12-21T19:00Z', end: '2027-01-04T00:00Z', multiplier: 2 };
  const cas = [
    [null, /liste/], [{}, /liste/], [[null], /objet/], [[[ok]], /objet/],
    [[{ ...ok, debut: 'x' }], /champ inconnu « debut »/],
    [[{ ...ok, start: '2026-12-21 19:00' }], /« start »/], [[{ ...ok, end: '2027-02-31T00:00Z' }], /« end »/],
    [[{ ...ok, start: undefined }], /« start »/],
    [[{ ...ok, end: ok.start }], /doit être après/],
    ...[1, 0, -2, 11, NaN, Infinity, '2', undefined].map(multiplier => [[{ ...ok, multiplier }], /« multiplier »/]),
    [[{ ...ok, fable: 'non' }], /« fable »/], [[{ ...ok, fable: null }], /« fable »/],
    [[{ ...ok, note: 3 }], /« note »/], [[{ ...ok, note: 'a'.repeat(41) }], /« note »/],
    [[{ ...ok, note: '<b>' }], /« note »/],
    [[ok, { ...ok, start: '2027-01-03T23:59Z', end: '2027-01-05T00:00Z' }], /chevauche/],
  ];
  for (const [valeur, message] of cas) assert.throws(() => lirePromotions(valeur), message, JSON.stringify(valeur));
});

test('lireFuseau (#98) : défaut, fuseaux IANA valides, normalisation de casse et refus clairs', () => {
  assert.equal(FUSEAU_DEFAUT, 'Europe/Paris');
  assert.equal(lireFuseau(undefined), 'Europe/Paris');
  assert.equal(lireFuseau('America/New_York'), 'America/New_York');
  assert.equal(lireFuseau('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(lireFuseau('UTC'), 'UTC');
  assert.equal(lireFuseau('europe/paris'), 'Europe/Paris');
  assert.equal(lireFuseau('  america/new_york  '), 'America/New_York');
  // Un alias IANA valide (ex. Asia/Kathmandu → Asia/Katmandu selon ICU) est accepté et normalisé
  assert.equal(lireFuseau('asia/kathmandu'), lireFuseau('Asia/Kathmandu'));

  for (const v of ['', '   ', null, 42, {}, []]) {
    assert.throws(() => lireFuseau(v), /fuseau IANA non vide/, JSON.stringify(v));
  }
  for (const v of ['Mars/Olympus', 'Europe/Inconnue', 'Paris']) {
    assert.throws(() => lireFuseau(v), /fuseau IANA inconnu/, JSON.stringify(v));
  }
});

test('lireDelaiMaj (#92) : défaut 120, bornes 5..3600 et refus clairs', () => {
  assert.equal(DELAI_MAJ_DEFAUT, 120);
  assert.equal(lireDelaiMaj(undefined), 120);
  assert.equal(lireDelaiMaj(5), 5);
  assert.equal(lireDelaiMaj(120), 120);
  assert.equal(lireDelaiMaj(3600), 3600);
  for (const v of [4, 3601, 0, -1, 12.5, '120', null, NaN, true, {}]) {
    assert.throws(() => lireDelaiMaj(v), /entier entre 5 et 3600/, JSON.stringify(v));
  }
});

test('lireCreditsFable (#135) : absente → aucune ; fin facultative, tri, périodes contiguës acceptées', () => {
  assert.deepEqual(lireCreditsFable(undefined), []);
  assert.deepEqual(lireCreditsFable([]), []);
  const ete = { start: '2026-07-20T06:59Z', end: '2026-11-09T18:00Z' };
  assert.deepEqual(lireCreditsFable([{ start: '2026-11-17T08:00Z' }, ete]), [
    { debut: Date.UTC(2026, 6, 20, 6, 59), fin: Date.UTC(2026, 10, 9, 18) },
    { debut: Date.UTC(2026, 10, 17, 8), fin: null },
  ]);
  assert.equal(lireCreditsFable([ete, { start: ete.end }]).length, 2);
});

test('lireCreditsFable (#135) : chaque entrée invalide → erreur qui nomme le champ', () => {
  const ok = { start: '2026-11-17T08:00Z', end: '2026-12-01T00:00Z' };
  const cas = [
    [null, /liste/], [true, /liste/], [{}, /liste/], [[null], /objet/], [[[ok]], /objet/],
    [[{ ...ok, since: 'x' }], /champ inconnu « since »/],
    [[{ end: ok.end }], /« start »/], [[{ ...ok, start: '2026-11-17' }], /« start »/],
    [[{ ...ok, end: null }], /« end »/], [[{ ...ok, end: ok.start }], /doit être après/],
    [[ok, { start: '2026-11-30T23:59Z' }], /2026-11-30T23:59Z chevauche/],
    // Période ouverte suivie d'une autre : la première n'a pas de fin, elles se chevauchent forcément
    [[{ start: ok.start }, { start: '2026-12-25T00:00Z' }], /2026-12-25T00:00Z chevauche/],
  ];
  for (const [valeur, message] of cas) assert.throws(() => lireCreditsFable(valeur), message, JSON.stringify(valeur));
});

test('lireAntigravity (#130) : éteinte par défaut, booléen strict, refus clairs', () => {
  assert.deepEqual(lireAntigravity(undefined), { active: false });
  assert.deepEqual(lireAntigravity({ enabled: false }), { active: false });
  assert.deepEqual(lireAntigravity({ enabled: true }), { active: true });
  for (const v of [null, true, 'true', 1, []]) assert.throws(() => lireAntigravity(v), /objet/, JSON.stringify(v));
  for (const v of [{}, { enabled: 'true' }, { enabled: 1 }, { enabled: null }]) {
    assert.throws(() => lireAntigravity(v), /« enabled » doit être true ou false/, JSON.stringify(v));
  }
  assert.throws(() => lireAntigravity({ enabled: true, actif: true }), /champ inconnu « actif »/);
});
