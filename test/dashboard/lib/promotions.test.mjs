// Tests des promotions (#134) : module pur, puis chaîne complète (réponses → donnees.json → tables → contrôles) sur un
// compteur simulé. Plafond de base partout : 250 $ (2,50 $ le point, 5 $ pendant une promotion ×2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { multiplicateurA, plafondReel, promoFenetre } from '../../../plugin/dashboard/lib/promotions.mjs';
import { analyserFable, analyserHebdo } from '../../../plugin/dashboard/lib/hebdo.mjs';
import { agreger } from '../../../plugin/dashboard/lib/agregats.mjs';
import { construireTables } from '../../../plugin/dashboard/lib/tables.mjs';
import { controler, rapport } from '../../../plugin/dashboard/lib/controles.mjs';
import { CYCLE_DEFAUT, fabriquer } from '../../../plugin/dashboard/lib/semaine.mjs';
import { HEURE_MS, JOUR_MS } from '../../../plugin/dashboard/lib/temps.mjs';

const { debutSemaine, instantDebut } = fabriquer(CYCLE_DEFAUT);
const t = s => Date.parse(s + ':00Z');
const DEBUT = t('2026-12-21T19:00'), FIN = t('2027-01-04T00:00');
const PROMO = { debut: DEBUT, fin: FIN, multiplicateur: 2, fable: true, note: 'Holiday 2026' };
const SANS_FABLE = { ...PROMO, fable: false };

test('multiplicateurA : début inclus, fin exclue, Fable exclu si fable = false', () => {
  assert.deepEqual([DEBUT - 1, DEBUT, FIN - 1, FIN].map(x => multiplicateurA([PROMO], x)), [1, 2, 2, 1]);
  assert.equal(multiplicateurA([SANS_FABLE], DEBUT), 2);
  assert.equal(multiplicateurA([SANS_FABLE], DEBUT, true), 1);
  assert.equal(multiplicateurA([], DEBUT), 1);
});

test('promoFenetre : aucune, pure (bornes comprises), mixte au début, à la fin, ou promotion courte au milieu', () => {
  const etat = (a, b, promos = [PROMO], fable = false) => promoFenetre(promos, t(a), t(b), fable);
  const aucune = { promo: null, multiplicateur: null, dernier: 1 };
  assert.deepEqual(etat('2026-12-13T10:00', '2026-12-20T10:00'), aucune);
  assert.deepEqual(etat('2026-12-21T12:00', '2026-12-21T19:00'), aucune, 'finit pile au début de la promotion');
  assert.deepEqual(etat('2026-12-21T19:00', '2027-01-04T00:00'), { promo: 'pure', multiplicateur: 2, dernier: 2 });
  assert.deepEqual(etat('2026-12-20T10:00', '2026-12-27T10:00'), { promo: 'mixte', multiplicateur: null, dernier: 2 });
  assert.deepEqual(etat('2027-01-03T10:00', '2027-01-10T10:00'), { promo: 'mixte', multiplicateur: null, dernier: 1 });
  assert.deepEqual(etat('2026-12-01T10:00', '2027-02-01T10:00'), { promo: 'mixte', multiplicateur: null, dernier: 1 });
  assert.deepEqual(etat('2026-12-27T10:00', '2027-01-03T10:00', [SANS_FABLE], true), aucune);
  // Deux promotions qui se touchent : la fenêtre n'a pas un seul multiplicateur
  const suite = { ...PROMO, debut: FIN, fin: FIN + JOUR_MS, multiplicateur: 3 };
  assert.equal(etat('2027-01-03T10:00', '2027-01-04T10:00', [PROMO, suite]).promo, 'mixte');
});

test('plafondReel : déjà dépensé + reste au tarif de fin de fenêtre', () => {
  assert.equal(plafondReel(250, { cout: 100, pondere: 50 }, { dernier: 2 }), 500); // tout en promotion
  assert.equal(plafondReel(250, { cout: 270, pondere: 210 }, { dernier: 2 }), 350); // 270 + 40 × 2
  assert.equal(plafondReel(250, { cout: 400, pondere: 250 }, { dernier: 1 }), 400); // compteur plein
});

// Relevés écrits à la main : [instant, %, coût réel cumulé, coût pondéré cumulé]
const semaineDe = (debut, releves, total, options = {}) => {
  const { promotions = [PROMO], maintenant = t('2027-01-20T12:00'), ...reste } = options;
  const ouverture = `${debut}T10:00:00.000Z`;
  const projections = releves.map(([releve, pct, coutAuReleve, coutPondere]) => ({
    type: 'hebdo', releve: `${releve}:00Z`, pct, debutFenetre: ouverture, debutSegment: ouverture,
    coutAuReleve, coutPondere, plafondProjete: 0, sortieProjetee: 100000,
  }));
  const donnees = { projections, plafonds: [], segmentsHebdo: [], promotions, ...reste };
  const { plafondSemaine, pentes } = analyserHebdo(donnees, { resets: {}, forfaits: [], instantDebut, maintenant });
  return { ligne: plafondSemaine(debut, { sortie: 0, ...total }), pentes };
};

test('début de promotion : 60 % à 1x puis 120 $ sans relevé → pas « depasse », 270 $ + 40 $ pondérés × 2', () => {
  const { ligne, pentes } = semaineDe('2026-12-20', [
    ['2026-12-20T20:00', 30, 75, 75], ['2026-12-21T18:55', 60, 150, 150],
  ], { cout: 270, coutPondere: 210 }, { maintenant: t('2026-12-22T12:00') });
  assert.equal(ligne.etat, 'projete');
  assert.deepEqual([ligne.promo, ligne.multiplicateur, ligne.plafondBase, ligne.plafond], ['mixte', null, 250, 350]);
  assert.deepEqual([pentes[0].promo, pentes[0].plafond, pentes[0].plafondBase], [null, 250, null]);
  // Plus que le compteur ne permet, même pondéré : vraie projection contredite
  const trop = semaineDe('2026-12-20', [['2026-12-21T18:55', 60, 150, 150]], { cout: 400, coutPondere: 275 });
  assert.deepEqual([trop.ligne.etat, trop.ligne.plafond, trop.ligne.plafondBase], ['depasse', null, null]);
});

test('fin de promotion : 60 % à 2x puis 100 $ à 1x → 400 $ avec ou sans relevé ensuite, pentes à 250 $', () => {
  const avant = [['2027-01-03T18:00', 30, 150, 75], ['2027-01-03T23:55', 60, 300, 150]];
  const sans = semaineDe('2027-01-03', avant, { cout: 400, coutPondere: 250 });
  assert.deepEqual([sans.ligne.etat, sans.ligne.plafond], ['pasAtteint', 400]);
  const apres = [...avant, ['2027-01-04T06:00', 80, 350, 200]];
  const { ligne, pentes } = semaineDe('2027-01-03', apres, { cout: 350, coutPondere: 200 });
  assert.deepEqual([ligne.promo, ligne.plafond], ['mixte', 400]);
  assert.deepEqual(pentes.map(p => [p.promo, p.multiplicateur, p.plafondBase]),
    [['pure', 2, 250], ['mixte', null, 250]]);
  assert.equal(pentes[0].plafond, 500, 'la pente affichée garde les dollars réels');
});

test('semaine entière en promotion : plafond ×2 en dollars et en jetons', () => {
  const { ligne } = semaineDe('2026-12-27', [['2026-12-29T10:00', 40, 200, 100]], { cout: 200, coutPondere: 100 });
  assert.deepEqual([ligne.promo, ligne.multiplicateur, ligne.plafondBase, ligne.plafond, ligne.sortie],
    ['pure', 2, 250, 500, 100000]);
});

test('hors PC en promotion : +20 points dont 3 locaux (15 $) → ≈ 17 points repérés, aucune pente inventée', () => {
  const { ligne, pentes } = semaineDe('2026-12-27', [
    ['2026-12-28T08:00', 20, 100, 50], ['2026-12-28T12:00', 40, 115, 57.5],
  ], { cout: 115, coutPondere: 57.5 });
  assert.equal(ligne.horsEstime, 16.9); // 20 − 7,50 ÷ 2,44
  assert.deepEqual(pentes, []);
  assert.equal(ligne.plafondBase, 248.92); // 57,50 ÷ 23,1 %
  assert.equal(ligne.plafond, 497.84);
  assert.deepEqual([ligne.fourchetteMin, ligne.fourchetteMax], [477.18, 520.36]); // ×2 aussi
});

test('limite atteinte avant le début de la promotion : semaine non marquée, plafond mesuré tel quel', () => {
  const ouverture = '2026-12-20T10:00:00.000Z';
  const atteint = {
    type: 'hebdo', atteinte: '2026-12-21T12:00:00Z', debutFenetre: ouverture, debutSegment: ouverture,
    cout: 250, coutPondere: 250, jetonsSortie: 7,
  };
  const { ligne } = semaineDe('2026-12-20', [], { cout: 260, coutPondere: 255 }, { plafonds: [atteint] });
  assert.deepEqual([ligne.etat, ligne.promo, ligne.plafond, ligne.sortie], ['atteint', null, 250, 7]);
});

test('Fable : même règle sur son propre compteur ; fable = false → aucune promotion sur sa fenêtre', () => {
  const debut = '2026-12-20T10:00:00.000Z', fin = '2026-12-27T10:00:00.000Z';
  const donnees = (promotions, coutPondere) => ({
    promotions, plafonds: [],
    segmentsFable: [{ debutFenetre: debut, debut, fin, cout: 27, coutPondere, sortie: 0 }],
    projections: [{
      type: 'fable', releve: '2026-12-21T18:55:00Z', pct: 60, debutFenetre: debut, debutSegment: debut,
      coutAuReleve: 15, coutPondere: 15, plafondProjete: 25, sortieProjetee: 1000,
    }],
  });
  const maintenant = t('2026-12-22T12:00');
  const [avec] = analyserFable(donnees([PROMO], 21), { maintenant });
  assert.deepEqual([avec.etat, avec.promo, avec.plafond, avec.sortie], ['projete', 'mixte', 35, 1400]); // 27 + 4 × 2
  const [sans] = analyserFable(donnees([SANS_FABLE], 27), { maintenant });
  assert.deepEqual([sans.etat, sans.promo, sans.plafond], ['depasse', null, null]);
});

// Chaîne complète : 3 $ par heure, de 11 h à 18 h UTC, du 06/12 au 08/01, un relevé après chaque réponse. Le % est
// arrondi à l'entier inférieur, comme à l'écran.
const TARIFS = { 'Opus 5.5': [4, 20, 0.20] };
const chaine = (declarees, maintenant) => {
  const appels = [], releves = [];
  let semaine = null, compteur = 0;
  for (let jour = t('2026-12-06T00:00'); jour < maintenant; jour += JOUR_MS) {
    for (let h = 11; h <= 18; h++) {
      const instant = jour + h * HEURE_MS + 6e4;
      if (instant > maintenant) break;
      if (debutSemaine(instant) !== semaine) { semaine = debutSemaine(instant); compteur = 0; }
      compteur += 3 / multiplicateurA([PROMO], instant);
      appels.push({
        ts: new Date(instant).toISOString(), projet: 'p', session: 's', sousAgent: false, modele: 'Opus 5.5',
        entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, sortie: 150000, reflexion: 0,
      });
      releves.push({
        ts: new Date(instant + 1000).toISOString(), hebdo: Math.floor(compteur / 2.5),
        hebdoReset: new Date(instantDebut(semaine) + 7 * JOUR_MS).toISOString(),
      });
    }
  }
  const donnees = agreger({
    appels, limites: [], releves, tarifs: TARIFS, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [],
    promotions: declarees,
  });
  const { tables, series } = construireTables(donnees, {
    cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], forfaits: [], trous: [], maintenant,
  });
  const verdict = controler({ ...donnees, tarifs: TARIFS }, tables, { maintenant, groupes: series, debutSemaine });
  return { donnees, tables, verdict };
};

test('chaîne complète : promotion déclarée → CONTRÔLES : OK avant, pendant et après, plafonds de base ≈ 250 $', () => {
  // Pas le premier jour d'une semaine : les relevés sous 10 % sont ignorés, le contrôle de fraîcheur parlerait seul
  const instants = ['2026-12-21T18:30', '2026-12-23T20:00', '2026-12-30T20:00', '2027-01-05T20:00', '2027-01-08T20:00'];
  for (const instant of instants) {
    const { tables, verdict } = chaine([PROMO], t(instant));
    assert.equal(rapport(verdict), 'CONTRÔLES : OK', instant);
    for (const r of tables.plafondsHebdo) {
      assert.notEqual(r.etat, 'depasse', `${instant}, semaine ${r.semaine}`);
      assert.equal(r.horsEstime, null, `${instant}, semaine ${r.semaine}`);
    }
  }
  const { tables } = chaine([PROMO], t('2027-01-08T20:00'));
  assert.deepEqual(tables.plafondsHebdo.map(r => r.promo), [null, null, 'mixte', 'pure', 'mixte']);
  for (const r of tables.plafondsHebdo) {
    const base = r.plafondBase ?? r.plafond;
    assert.ok(Math.abs(base - 250) < 8, `semaine ${r.semaine} : base ${base}`);
  }
  assert.deepEqual(tables.promotions,
    [{ debut: '2026-12-21T19:00', fin: '2027-01-04T00:00', multiplicateur: 2, fable: true, note: 'Holiday 2026' }]);
});

test('chaîne complète : sans promotion déclarée, champs de promotion vides et donnees.json sans coût pondéré', () => {
  const { donnees, tables } = chaine([], t('2026-12-30T20:00'));
  assert.ok(!JSON.stringify(donnees).includes('coutPondere'));
  assert.deepEqual(tables.promotions, []);
  assert.ok([...tables.plafondsHebdo, ...tables.pentes].every(r => r.promo === null && r.plafondBase === null));
});
