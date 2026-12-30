// Tests du plafond hebdo (hebdo.mjs) sur des relevés écrits à la main : pentes, usage hors de ce PC, état de chaque
// cas, resets et forfaits. Les phrases affichées sont testées à part (libelles.test.mjs, à la racine).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyserHebdo, analyserFable } from '../../../plugin/dashboard/lib/hebdo.mjs';
import { fabriquer, CYCLE_DEFAUT } from '../../../plugin/dashboard/lib/semaine.mjs';
import { controler, ETATS_HEBDO, rapport } from '../../../plugin/dashboard/lib/controles.mjs';
import { agreger } from '../../../plugin/dashboard/lib/agregats.mjs';
import { construireTables } from '../../../plugin/dashboard/lib/tables.mjs';

const { instantDebut, debutSemaine } = fabriquer(CYCLE_DEFAUT);
const SEMAINE = '2026-11-15', W = '2026-11-15T10:00:00.000Z';
const PENDANT = Date.parse('2026-11-18T12:00:00Z'); // semaine en cours
const APRES = Date.parse('2026-11-25T12:00:00Z'); // semaine finie
// Relevé hebdo du lundi 16/11 à l'heure donnée
const releve = (heure, pct, coutAuReleve, debutSegment = W) => ({
  type: 'hebdo', releve: `2026-11-16T${heure}:00Z`, pct, debutFenetre: W, debutSegment, coutAuReleve,
  plafondProjete: 0, sortieProjetee: 1000,
});
const analyser = (donnees, reglages = {}) => analyserHebdo(
  { projections: [], plafonds: [], segmentsHebdo: [], ...donnees },
  { resets: {}, forfaits: [], instantDebut, maintenant: PENDANT, ...reglages });
const semaine = cout => ({ cout, sortie: 0 });
// Champs sans objet pour un état : mêmes valeurs par défaut que hebdo.mjs
const VIDE = {
  etat: null, pct: null, enCours: false, projete100: false,
  fourchetteMin: null, fourchetteMax: null, fourchetteIncertaine: false,
  resetNote: null, coupeePremier: null, coupeeDepuis: null, indicatifDe: null, indicatifA: null,
  forfait: null, promo: null, multiplicateur: null, plafondBase: null, borneBasse: null, borneBasseSortie: null,
  depuisReset: null, consommeDepuis: null, sortieDepuis: null, pctDepuis: null, horsDepuis: null, plafondDepuis: null,
  plafondDepuisSortie: null, parties: [],
};
const sansPromo = pentes => pentes.map(p => ({ ...p, promo: null, multiplicateur: null, plafondBase: null }));

test('pente : coût entre deux relevés ÷ écart de % ; sous 8 points, on attend le relevé suivant', () => {
  const projections = [releve('00:00', 10, 20), releve('00:30', 15, 30), releve('01:00', 30, 60)];
  const { pentes } = analyser({ projections });
  assert.deepEqual(pentes, sansPromo([
    { debut: '2026-11-16T00:00', fin: '2026-11-16T01:00', ecart: 20, heures: 1, plafond: 200, silence: false },
  ]));
});

test('hors PC : une hausse sans coût local est retirée des relevés suivants, et la pente ne l\'enjambe pas', () => {
  const donnees = {
    projections: [
      releve('00:00', 10, 20), releve('00:30', 30, 60),
      releve('03:00', 40, 60.5), // +10 points pour 0,50 $ en 2 h 30 : 9,8 points pris hors de ce PC
      releve('03:30', 50, 80.5),
    ],
  };
  const { pentes, plafondSemaine } = analyser(donnees);
  assert.deepEqual(pentes, sansPromo([
    { debut: '2026-11-16T00:00', fin: '2026-11-16T00:30', ecart: 20, heures: 0.5, plafond: 200, silence: false },
    { debut: '2026-11-16T03:00', fin: '2026-11-16T03:30', ecart: 10, heures: 0.5, plafond: 200, silence: false },
  ]));
  // 50 % lus − 9,8 hors PC = 40,2 % local : 80,50 $ ÷ 40,2 % ; ±1 point d'arrondi → entre 80,50 ÷ 41,2 et ÷ 39,2
  assert.deepEqual(plafondSemaine(SEMAINE, semaine(80.5)), {
    semaine: SEMAINE, ...VIDE, etat: 'projete', pct: 50, enCours: true, projete100: true,
    fourchetteMin: 195.39, fourchetteMax: 205.36, fourchetteIncertaine: false,
    pctDepuis: 50, horsDepuis: 9.8, plafondDepuis: 180.62, plafondDepuisSortie: 0, // 80,50 $ + 50 points à 2,0025 $
    pctFin: 50, horsEstime: 9.8, plafond: 200.25, sortie: 1244, consomme: 80.5, consommeSortie: 0,
  });
  assert.equal(donnees.projections[3].pctLocal, undefined, 'les relevés de donnees.json ne sont pas modifiés');
});

test('hors PC depuis le dernier reset : le premier relevé est comparé au début du segment (0 %, 0 $)', () => {
  // Reset à W (15/11 10:00), premier relevé 14 h plus tard : 20 % pour 1 $ = 19,6 points pris hors de ce PC
  // (20 − 1 ÷ 2,44) ; ils ne comptent pas comme part locale du plafond
  const donnees = { projections: [releve('00:00', 20, 1), releve('01:00', 40, 41)] };
  const { pentes, plafondSemaine } = analyser(donnees);
  // La pente part toujours du premier relevé : inchangée
  assert.deepEqual(pentes, sansPromo([
    { debut: '2026-11-16T00:00', fin: '2026-11-16T01:00', ecart: 20, heures: 1, plafond: 200, silence: false },
  ]));
  // 40 % lus − 19,6 hors PC = 20,4 % local : 41 $ ÷ 20,4 % ; ±1 point → entre 41 ÷ 21,4 et 41 ÷ 19,4
  assert.deepEqual(plafondSemaine(SEMAINE, semaine(41)), {
    semaine: SEMAINE, ...VIDE, etat: 'projete', pct: 40, enCours: true, projete100: true,
    fourchetteMin: 191.59, fourchetteMax: 211.34, fourchetteIncertaine: false,
    // Presque la moitié prise ailleurs : prix de la pente, 2 $ le point ; 41 $ + 60 points
    pctDepuis: 40, horsDepuis: 19.6, plafondDepuis: 161, plafondDepuisSortie: 0,
    pctFin: 40, horsEstime: 19.6, plafond: 200.98, sortie: 1961, consomme: 41, consommeSortie: 0,
  });
});

test('hors PC depuis le dernier reset : un reset précis est le point de départ, pas le début de la fenêtre', () => {
  const R = '2026-11-17T12:00:00.000Z', FIN = '2026-11-22T10:00:00.000Z';
  const apresR = (iso, pct, cout) => ({ ...releve('00:00', pct, cout, R), releve: iso });
  const donnees = premier => ({
    segmentsHebdo: [
      { semaine: SEMAINE, debut: W, fin: R, cout: 20, sortie: 0 },
      { semaine: SEMAINE, debut: R, fin: FIN, cout: 41, sortie: 0 },
    ],
    projections: [releve('00:00', 10, 20), apresR(premier, 20, 1), apresR('2026-11-18T13:00:00Z', 40, 41)],
  });
  // Premier relevé du segment 12 h après le reset R : 19,6 points hors PC repérés, comme en début de fenêtre
  const loin = analyser(donnees('2026-11-18T00:00:00Z')).plafondSemaine(SEMAINE, semaine(61));
  assert.deepEqual([loin.coupeeDepuis, loin.horsEstime, loin.plafond], ['2026-11-17T12:00', 19.6, 200.98]);
  // 30 min après R : sous le seuil d'une heure, rien n'est repéré. Compté depuis W (2 jours plus tôt), on l'aurait
  // repéré : le point de départ est bien R
  const proche = analyser(donnees('2026-11-17T12:30:00Z')).plafondSemaine(SEMAINE, semaine(61));
  assert.deepEqual([proche.coupeeDepuis, proche.horsEstime, proche.plafond], ['2026-11-17T12:00', null, 102.5]);
});

test('fourchette trop large (plus de 25 % du plafond central) : pas de plafond, semaine seulement en cours', () => {
  const projections = [
    releve('00:00', 10, 20),
    releve('02:00', 15, 20), releve('04:00', 20, 20), // deux sauts de 5 points sans coût local : hors de ce PC
    releve('04:30', 22, 24),
  ];
  // 22 % lus − 10 hors PC = 12 % local, ±2 points : entre 24 $ ÷ 14 % et 24 $ ÷ 10 %, pour 200 $ au centre
  const ligne = analyser({ projections }).plafondSemaine(SEMAINE, semaine(24));
  assert.deepEqual(ligne, {
    semaine: SEMAINE, ...VIDE, etat: 'enCours', pct: 22, enCours: true, projete100: false,
    fourchetteMin: 171.43, fourchetteMax: 240, fourchetteIncertaine: true,
    pctDepuis: 22, horsDepuis: 10, // le % officiel reste connu, sans prix du point pour l'avancer
    pctFin: 22, horsEstime: 10, plafond: null, sortie: null, consomme: 24, consommeSortie: 0,
    borneBasse: 24, borneBasseSortie: 0,
  });
});

test('état : limite atteinte, relevé à 100 %, semaine finie, semaine sans relevé', () => {
  const atteint = { type: 'hebdo', debutSegment: W, atteinte: '2026-11-18T12:00:00Z', cout: 150, jetonsSortie: 1000 };
  const ligne = analyser({ plafonds: [atteint] }).plafondSemaine(SEMAINE, semaine(150));
  assert.equal(ligne.etat, 'atteint');
  assert.equal(ligne.plafond, 150);
  assert.equal(ligne.sortie, 1000);

  const plein = analyser({ projections: [releve('00:00', 100, 180)] }).plafondSemaine(SEMAINE, semaine(180));
  assert.equal(plein.etat, 'plein');
  assert.equal(plein.pct, null);
  assert.equal(plein.plafond, 180);

  const fini = analyser({ projections: [releve('00:00', 60, 120)] }, { maintenant: APRES })
    .plafondSemaine(SEMAINE, semaine(120));
  assert.deepEqual([fini.etat, fini.pct, fini.enCours, fini.projete100, fini.plafond],
    ['pasAtteint', 60, false, true, 200]);

  const vide = analyser({}).plafondSemaine(SEMAINE, semaine(5));
  assert.deepEqual([vide.etat, vide.pct, vide.plafond], ['enCours', null, null]);
  assert.equal(analyser({}, { maintenant: APRES }).plafondSemaine(SEMAINE, semaine(5)).etat, 'pasAtteint');
  for (const l of [ligne, plein, fini, vide]) assert.ok(ETATS_HEBDO.includes(l.etat), l.etat);
});

test('projection contredite : plus consommé que le 100 % projeté → état depasse, pas de plafond', () => {
  const ligne = analyser({ projections: [releve('00:00', 50, 100)] }).plafondSemaine(SEMAINE, semaine(250));
  assert.deepEqual([ligne.etat, ligne.pct, ligne.enCours], ['depasse', 50, true]);
  assert.equal(ligne.plafond, null);
  assert.equal(ligne.sortie, null);
});

test('reset déclaré pour toute la semaine : état reset, pas de plafond', () => {
  const ligne = analyser({ projections: [releve('00:00', 50, 100)] }, { resets: { [SEMAINE]: 'mardi soir' } })
    .plafondSemaine(SEMAINE, semaine(12.341));
  assert.deepEqual(ligne, {
    semaine: SEMAINE, ...VIDE, etat: 'reset', resetNote: 'mardi soir',
    pctFin: null, horsEstime: null, plafond: null, sortie: null, consomme: 12.34, consommeSortie: 0,
  });
});

test('semaine coupée par un reset précis : segment de plus grand % local, à égalité le plus récent', () => {
  const R = '2026-11-17T12:00:00.000Z';
  const donnees = {
    segmentsHebdo: [
      { semaine: SEMAINE, debut: W, fin: R, cout: 30, sortie: 0 },
      { semaine: SEMAINE, debut: R, fin: '2026-11-22T10:00:00.000Z', cout: 20, sortie: 100 },
    ],
    projections: [releve('00:00', 60, 30), { ...releve('00:00', 20, 10, R), releve: '2026-11-18T00:00:00Z' }],
  };
  const ligne = analyser(donnees).plafondSemaine(SEMAINE, semaine(50));
  assert.deepEqual([ligne.etat, ligne.pct, ligne.coupeePremier, ligne.coupeeDepuis],
    ['projete', 60, '2026-11-17T12:00', '2026-11-15T10:00']);
  assert.equal(ligne.plafond, 50); // 30 $ ÷ 60 %, coût du segment retenu seulement
  // Aucune pente : le point vaut 0,50 $ (plafond du segment retenu ÷ 100). 20 % lus à 10 $, puis 10 $ = 20 points ;
  // les 60 points qui restent valent 30 $
  const depuis = r => [r.depuisReset, r.consommeDepuis, r.sortieDepuis, r.pctDepuis, r.plafondDepuis];
  assert.deepEqual(depuis(ligne), ['2026-11-17T12:00', 20, 100, 40, 50]);
  assert.equal(ligne.plafondDepuisSortie, 250); // 100 jetons pour 20 $, donc 250 pour 50 $
  // Promotion ×2 commencée au reset : 10 $ de base consommés, dont 5 au relevé. 20 % + 5 ÷ 0,50 = 30 %, et chacun des
  // 70 points qui restent vaut 1 $ réel
  const segmentsHebdo = [donnees.segmentsHebdo[0], { ...donnees.segmentsHebdo[1], coutPondere: 10 }];
  const releves = [donnees.projections[0], { ...donnees.projections[1], coutPondere: 5 }];
  const promotions = [{
    debut: Date.parse(R), fin: Date.parse('2026-11-22T10:00:00Z'), multiplicateur: 2, fable: true,
  }];
  const enPromo = analyser({ projections: releves, segmentsHebdo, promotions }).plafondSemaine(SEMAINE, semaine(50));
  assert.deepEqual([enPromo.plafond, enPromo.pctDepuis, enPromo.plafondDepuis], [50, 30, 90]);

  donnees.projections[1] = { ...donnees.projections[1], pct: 60, coutAuReleve: 40 };
  donnees.segmentsHebdo[1].cout = 50;
  const egalite = analyser(donnees).plafondSemaine(SEMAINE, semaine(80));
  assert.equal(egalite.coupeeDepuis, '2026-11-17T12:00');
  assert.equal(egalite.plafond, 66.67); // 40 $ ÷ 60 %
  assert.deepEqual(depuis(egalite), ['2026-11-17T12:00', 50, 100, 75, 66.67]); // 60 + 10 ÷ 0,6667
});

// Reset le mardi 17 à 12:00, semaine en cours. avant, apres : relevés [heure, %, $] du lundi 16 et du mercredi 18
const RESET = '2026-11-17T12:00:00.000Z';
function depuisLeReset({ avant = [], apres = [], cout, plafonds = [], ...reglages }) {
  const donnees = {
    segmentsHebdo: [
      { semaine: SEMAINE, debut: W, fin: RESET, cout: avant.at(-1)?.[2] ?? 0, sortie: 0 },
      { semaine: SEMAINE, debut: RESET, fin: '2026-11-22T10:00:00.000Z', cout, sortie: 0 },
    ],
    projections: [
      ...avant.map(([heure, pct, dollars]) => releve(heure, pct, dollars)),
      ...apres.map(([heure, pct, dollars]) => (
        { ...releve(heure, pct, dollars, RESET), releve: `2026-11-18T${heure}:00Z` })),
    ],
    plafonds,
  };
  return analyser(donnees, reglages).plafondSemaine(SEMAINE, semaine(cout));
}
const jauge = r => [r.pctDepuis, r.horsDepuis, r.plafondDepuis];

test('jauge après un reset : dernier % officiel + dépense depuis ÷ prix d\'un point, pas le plafond d\'avant', () => {
  // Avant : 90 % pour 90 $, dont 40 points à 0,50 $ (usage ailleurs simultané, non repéré) et 40 à 1,50 $.
  // Médiane pondérée par la dépense (20 $ contre 60 $) : 1,50 $ le point
  const avant = [['00:00', 10, 10], ['00:30', 50, 30], ['01:00', 90, 90]];
  // 40 % lus à 60 $, puis 3 $ = 2 points ; il reste 58 points à 1,50 $
  const ligne = depuisLeReset({ avant, apres: [['01:00', 40, 60]], cout: 63 });
  assert.equal(ligne.coupeeDepuis, '2026-11-15T10:00', 'le plafond de la semaine reste celui du segment d\'avant');
  assert.equal(ligne.plafond, 100); // l'ancienne jauge : 63 ÷ 100, soit 63 % au lieu de 42 %
  assert.deepEqual(jauge(ligne), [42, null, 150]);
  // Avant le premier relevé : 0 % au reset
  assert.deepEqual(jauge(depuisLeReset({ avant, cout: 6 })), [4, null, 150]);
  // Une estimation ne dit jamais « atteint » : seuls un relevé à 100 % ou le message de limite le disent
  assert.deepEqual(jauge(depuisLeReset({ avant, apres: [['01:00', 90, 135]], cout: 165 })), [99.9, null, 165.15]);
  assert.deepEqual(jauge(depuisLeReset({ avant, apres: [['01:00', 100, 150]], cout: 165 })), [100, null, 165]);
  const limite = { type: 'hebdo', debutSegment: RESET, atteinte: '2026-11-18T02:00:00Z', cout: 150, jetonsSortie: 0 };
  assert.deepEqual(jauge(depuisLeReset({ avant, apres: [['01:00', 95, 140]], cout: 151, plafonds: [limite] })),
    [100, null, 151]);
});

test('jauge après un reset : points pris ailleurs compris, et part repérée à part', () => {
  const avant = [['00:00', 10, 10], ['00:30', 50, 50]]; // 1 $ le point
  // 20 points pour 0 $ en deux heures : pris ailleurs. Le dernier relevé (45 %) les contient déjà
  const ligne = depuisLeReset({ avant, apres: [['01:00', 20, 20], ['03:00', 40, 20], ['03:30', 45, 25]], cout: 30 });
  assert.deepEqual(jauge(ligne), [50, 20, 80]); // 30 $ + 50 points à 1 $
});

test('jauge après un reset : plafond de 0 $ avant (tout pris ailleurs), relevé en avance, reset sans heure', () => {
  // Limite atteinte sans rien dépenser ici : plafond mesuré de 0 $, qui ne donne pas le prix d'un point
  const limite = { type: 'hebdo', debutSegment: W, atteinte: '2026-11-16T02:00:00Z', cout: 0, jetonsSortie: 0 };
  for (const cout of [0, 5]) {
    const ligne = depuisLeReset({ cout, plafonds: [limite] });
    assert.deepEqual([ligne.plafond, ...jauge(ligne)], [0, null, null, null], `${cout} $ depuis le reset`);
  }
  // Coût au relevé supérieur à celui du segment : la jauge ne recule pas sous le % officiel
  const avant = [['00:00', 10, 10], ['00:30', 50, 50]];
  assert.deepEqual(jauge(depuisLeReset({ avant, apres: [['01:00', 40, 40]], cout: 38 })), [40, null, 98]);
  // Pente à 0,20 $ d'une semaine au reset déclaré sans heure : ignorée, reste le prix mesuré depuis le reset (1 $)
  const passe = '2026-11-08T10:00:00.000Z';
  const ancienne = (heure, pct, dollars) => (
    { ...releve(heure, pct, dollars, passe), releve: `2026-11-09T${heure}:00Z`, debutFenetre: passe });
  const donnees = {
    segmentsHebdo: [
      { semaine: SEMAINE, debut: W, fin: RESET, cout: 0, sortie: 0 },
      { semaine: SEMAINE, debut: RESET, fin: '2026-11-22T10:00:00.000Z', cout: 42, sortie: 0 },
    ],
    projections: [ancienne('00:00', 10, 2), ancienne('00:30', 50, 10),
      { ...releve('01:00', 40, 40, RESET), releve: '2026-11-18T01:00:00Z' }],
  };
  const { plafondSemaine } = analyser(donnees, { resets: { '2026-11-08': 'mardi soir' } });
  assert.deepEqual(jauge(plafondSemaine(SEMAINE, semaine(42))), [42, null, 100]);
});

test('jauge après un reset : rien sans prix du point, ni avec celui d\'un autre forfait', () => {
  assert.deepEqual(jauge(depuisLeReset({ cout: 5 })), [null, null, null]);
  const forfaits = [
    { semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { semaine: SEMAINE, forfait: 'Max 5x', changement: true },
  ];
  const avant = [['00:00', 10, 10], ['00:30', 50, 50]];
  assert.deepEqual(jauge(depuisLeReset({ avant, apres: [['01:00', 40, 60]], cout: 63, forfaits })), [40, null, null],
    'deux forfaits : le % relevé seul');
  // Avant le reset, un seul relevé (50 $ ÷ 50 %) : pas de pente, son plafond donne le prix d'un point
  assert.deepEqual(jauge(depuisLeReset({ avant: [['00:00', 50, 50]], cout: 6 })), [6, null, 100]);
  // Pente à 0,20 $ d'une semaine sous l'autre forfait : ignorée
  const passe = '2026-11-08T10:00:00.000Z';
  const ancienne = (heure, pct, dollars) => (
    { ...releve(heure, pct, dollars, passe), releve: `2026-11-09T${heure}:00Z`, debutFenetre: passe });
  const donnees = {
    segmentsHebdo: [
      { semaine: SEMAINE, debut: W, fin: RESET, cout: 0, sortie: 0 },
      { semaine: SEMAINE, debut: RESET, fin: '2026-11-22T10:00:00.000Z', cout: 8, sortie: 0 },
    ],
    projections: [ancienne('00:00', 10, 2), ancienne('00:30', 50, 10)],
  };
  const lire = reglages => jauge(analyser(donnees, reglages).plafondSemaine(SEMAINE, semaine(8)));
  assert.deepEqual(lire({}), [40, null, 20]); // même forfait : 0,20 $ le point
  const memeForfait = [forfaits[0], { ...forfaits[1], forfait: 'pro', changement: false }];
  assert.deepEqual(lire({ forfaits: memeForfait }), [40, null, 20], 'casse différente, même forfait');
  const sansChangement = [forfaits[0], { ...forfaits[1], changement: false }];
  assert.deepEqual(lire({ forfaits: sansChangement }), [null, null, null]);
});

test('jauge d\'une semaine sans reset : dernier % officiel, même sous 10 % ou en promotion non déclarée', () => {
  const lire = (donnees, cout, reglages) => jauge(analyser(donnees, reglages).plafondSemaine(SEMAINE, semaine(cout)));
  // Semaine d'avant : 2 $ le point
  const passe = '2026-11-08T10:00:00.000Z';
  const avant = [['00:00', 10, 20], ['00:30', 50, 100]].map(([heure, pct, dollars]) => (
    { ...releve(heure, pct, dollars, passe), releve: `2026-11-09T${heure}:00Z`, debutFenetre: passe }));
  // Sous 10 % : hors des projections, 4 % lus à 16 $ (deux fois moins vite que d'habitude), puis 2 $ = 1 point
  const compteurHebdo = { releve: '2026-11-15T20:00:00Z', pct: 4, debutSegment: W, coutAuReleve: 16 };
  assert.deepEqual(lire({ projections: avant, compteurHebdo }, 18), [5, null, 208]); // 18 $ + 95 points à 2 $
  assert.deepEqual(lire({ projections: avant }, 18), [9, null, 200], 'sans relevé : 18 $ à 2 $ le point');
  assert.deepEqual(lire({ projections: avant, compteurHebdo: { ...compteurHebdo, debutSegment: passe } }, 18),
    [9, null, 200], 'relevé de la semaine d\'avant : il ne dit rien de celle-ci');
  // Dès 10 % : le prix mesuré cette semaine (4 $ le point) suit la promotion, celui des pentes l'ignorerait
  const mesuree = [...avant, releve('00:00', 20, 80)];
  assert.deepEqual(lire({ projections: mesuree, compteurHebdo }, 88), [22, null, 400]);
  // Compteur retombé sans reset déclaré : le dernier relevé l'emporte, comme dans l'appli
  const retombe = { releve: '2026-11-17T00:00:00Z', pct: 1, debutSegment: W, coutAuReleve: 88 };
  assert.deepEqual(lire({ projections: mesuree, compteurHebdo: retombe }, 92), [2, null, 484]);
  // Plus du tiers pris hors de ce PC : le prix de cette semaine n'est plus sûr, celui des pentes sert
  const ailleurs = [...avant, releve('00:00', 20, 0), releve('01:00', 40, 60)];
  assert.deepEqual(lire({ projections: ailleurs }, 64), [42, 20, 180]);
  // Installation neuve : aucun prix du point, mais le % relevé est connu
  assert.deepEqual(lire({ compteurHebdo }, 18), [4, null, null]);
  // Semaine finie : pas de jauge ; qui mêle deux forfaits : le % relevé seul
  assert.deepEqual(lire({ projections: mesuree }, 88, { maintenant: APRES }), [null, null, null]);
  const forfaits = [{ semaine: SEMAINE, forfait: 'Max 5x', changement: true }];
  assert.deepEqual(lire({ projections: mesuree }, 88, { forfaits }), [20, null, null]);
});

test('changement de forfait : plafond indicatif, du forfait d\'avant au nouveau', () => {
  const forfaits = [
    { date: '2026-11-10', semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { date: '2026-11-16', semaine: SEMAINE, forfait: 'Max 5x', changement: true },
  ];
  const { plafondSemaine } = analyser({}, { forfaits });
  const change = plafondSemaine(SEMAINE, semaine(5));
  assert.deepEqual([change.etat, change.indicatifDe, change.indicatifA, change.forfait],
    ['enCours', 'Pro', 'Max 5x', 'Max 5x']);
  assert.equal(plafondSemaine('2026-11-08', semaine(5)).indicatifA, null);
  assert.equal(plafondSemaine('2026-11-08', semaine(5)).forfait, 'Pro');
});

test('forfait par semaine (#102) : null avant le premier forfait, renseigné sur toutes les semaines dont reset', () => {
  const forfaits = [
    { date: '2026-11-09', semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { date: '2026-11-16', semaine: SEMAINE, forfait: 'Max 5x', changement: true },
  ];
  const { plafondSemaine } = analyser({}, { forfaits, resets: { '2026-11-22': 'reset manuel' } });
  assert.equal(plafondSemaine('2026-11-01', semaine(1)).forfait, null);
  assert.equal(plafondSemaine('2026-11-08', semaine(2)).forfait, 'Pro');
  assert.equal(plafondSemaine(SEMAINE, semaine(3)).forfait, 'Max 5x');
  const reset = plafondSemaine('2026-11-22', semaine(4));
  assert.equal(reset.etat, 'reset');
  assert.equal(reset.forfait, 'Max 5x');
});

test('analyserFable (#6) : vide sans relevé Fable ; projection, atteinte et découpage par reset Fable', () => {
  assert.deepEqual(analyserFable({ projections: [], plafonds: [], segmentsFable: [] }, { maintenant: PENDANT }), []);

  const R = '2026-11-17T12:00:00.000Z';
  const FIN = '2026-11-22T10:00:00.000Z';
  const donnees = {
    segmentsFable: [
      { debutFenetre: W, debut: W, fin: R, cout: 12, sortie: 300000 },
      { debutFenetre: W, debut: R, fin: FIN, cout: 8, sortie: 200000 },
    ],
    projections: [
      {
        type: 'fable', releve: '2026-11-17T11:00:00Z', pct: 60, debutFenetre: W, debutSegment: W,
        coutAuReleve: 12, plafondProjete: 20, sortieProjetee: 500000,
      },
      {
        type: 'fable', releve: '2026-11-18T10:00:00Z', pct: 40, debutFenetre: W, debutSegment: R,
        coutAuReleve: 8, plafondProjete: 20, sortieProjetee: 500000,
      },
    ],
    plafonds: [],
  };
  const [{ parties, ...ligne }] = analyserFable(donnees, { maintenant: PENDANT });
  assert.equal(parties.length, 2); // leur contenu : test « parties Fable »
  assert.deepEqual(ligne, {
    semaine: SEMAINE,
    debutFenetre: '2026-11-15T10:00',
    etat: 'projete',
    pct: 60,
    enCours: true,
    projete100: true,
    coupeePremier: '2026-11-17T12:00',
    coupeeDepuis: '2026-11-15T10:00',
    plafond: 20,
    promo: null,
    multiplicateur: null,
    sortie: 500000,
    consomme: 20,
    consommeSortie: 500000,
    borneBasse: null,
    borneBasseSortie: null,
  });

  // À égalité de % (60 % sur les deux segments), le segment le plus récent est retenu
  donnees.projections[1] = { ...donnees.projections[1], pct: 60, plafondProjete: 13.33, sortieProjetee: 333333 };
  const [egalite] = analyserFable(donnees, { maintenant: PENDANT });
  assert.equal(egalite.coupeeDepuis, '2026-11-17T12:00');
  assert.equal(egalite.plafond, 13.33);
});

test('analyserFable : semaine = jour de Paris de l\'ouverture, même ouverte à 23:30 UTC (relecture DSH)', () => {
  const debut = '2026-11-15T23:30:00.000Z'; // lundi 16/11 00:30 à Paris
  const proj = {
    type: 'fable', releve: '2026-11-17T10:00:00.000Z', pct: 40, debutFenetre: debut, debutSegment: debut,
    coutAuReleve: 4, plafondProjete: 10, sortieProjetee: 1000,
  };
  const [ligne] = analyserFable({ projections: [proj], plafonds: [], segmentsFable: [] },
    { maintenant: Date.parse('2026-11-18T00:00:00Z') });
  assert.equal(ligne.semaine, '2026-11-16');
  assert.equal(ligne.debutFenetre, '2026-11-15T23:30');
});

test('tri par instant : relevés +01:00 / +02:00 entremêlés à Z et égalité d’instants', () => {
  // Ordre réel : 08:00Z (10 %) → 09:00Z (30 %) → 09:00Z égalité → 10:00Z (50 %).
  // En texte, 11:00+02:00 passerait après 10:00Z alors qu'il vaut 09:00Z.
  const mk = (ts, pct, coutAuReleve) => ({
    ...releve('00:00', pct, coutAuReleve), releve: ts,
  });
  const projections = [
    mk('2026-11-16T10:00:00Z', 50, 100),
    mk('2026-11-16T11:00:00+02:00', 29, 58), // 09:00Z (gardé avant 10:00+01:00 par stabilité du tri)
    mk('2026-11-16T10:00:00+01:00', 30, 60), // 09:00Z (égalité exacte avec 11:00+02:00)
    mk('2026-11-16T08:00:00Z', 10, 20),
  ];
  const { pentes, plafondSemaine } = analyser({ projections });
  assert.deepEqual(pentes, sansPromo([
    { debut: '2026-11-16T08:00', fin: '2026-11-16T09:00', ecart: 19, heures: 1, plafond: 200, silence: false },
    { debut: '2026-11-16T09:00', fin: '2026-11-16T10:00', ecart: 21, heures: 1, plafond: 200, silence: false },
  ]));
  const ligne = plafondSemaine(SEMAINE, semaine(100));
  assert.equal(ligne.pct, 50);
  assert.equal(ligne.plafond, 200);

  const fable = [
    {
      type: 'fable', releve: '2026-11-16T10:00:00Z', pct: 40,
      debutFenetre: W, debutSegment: W, coutAuReleve: 8, plafondProjete: 20, sortieProjetee: 1000,
    },
    {
      type: 'fable', releve: '2026-11-16T11:00:00+02:00', pct: 15,
      debutFenetre: W, debutSegment: W, coutAuReleve: 3, plafondProjete: 20, sortieProjetee: 1000,
    },
  ];
  const [ligneFable] = analyserFable({ projections: fable, plafonds: [], segmentsFable: [] }, { maintenant: PENDANT });
  assert.equal(ligneFable.pct, 40);
});

test('crédits Fable (#135) : ni plafond gonflé, ni usage hors PC caché, ni fausse anomalie ; consommé total', () => {
  const tarifs = { 'Opus 5.5': [4, 20, 0.2], 'Fable 5.2': [8, 40, 0.2] };
  const appel = (heure, modele, sortie) => ({
    ts: `2026-11-16T${heure}:00Z`, projet: 'p', session: 's', sousAgent: false, modele, sortie,
    entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, reflexion: 0,
  });
  const lu = (heure, hebdo) => ({ ts: `2026-11-16T${heure}:00Z`, hebdo, hebdoReset: '2026-11-22T10:00:00Z' });
  const chaine = (creditsFable, apres = []) => {
    const donnees = agreger({
      // 40 $ d'Opus = 20 % (200 $ de plafond) ; puis 100 $ de Fable en crédits pendant que 20 points sont pris ailleurs
      appels: [appel('00:00', 'Opus 5.5', 2e6), appel('01:00', 'Fable 5.2', 2.5e6), ...apres],
      releves: [lu('00:30', 20), lu('03:00', 40)], limites: [], tarifs, paliers: {}, cycle: CYCLE_DEFAUT,
      resets: {}, resetsPrecis: [], creditsFable,
    });
    const maintenant = Date.parse('2026-11-16T04:00:00Z');
    const { tables, series } = construireTables(donnees, {
      cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], forfaits: [], trous: [], maintenant,
    });
    const verdict = controler({ ...donnees, tarifs }, tables, { maintenant, groupes: series, debutSemaine });
    return { ligne: tables.plafondsHebdo[0], pentes: tables.pentes, verdict: rapport(verdict) };
  };
  const sans = chaine([]);
  assert.deepEqual([sans.ligne.plafond, sans.ligne.horsEstime, sans.pentes[0].plafond], [350, null, 500]);
  assert.ok(!('coutCredits' in sans.ligne), 'sans la clé : mêmes colonnes');

  const periode = [{ debut: Date.parse('2026-11-16T00:45:00Z'), fin: null }];
  const avec = chaine(periode);
  assert.deepEqual([avec.ligne.etat, avec.ligne.plafond, avec.ligne.horsEstime], ['projete', 200, 20]);
  assert.deepEqual([avec.ligne.consomme, avec.ligne.coutCredits, avec.ligne.sortieCredits], [140, 100, 2.5e6]);
  assert.deepEqual(avec.pentes, []);
  // 140 $ + 100 $ de crédits de plus après le relevé : consommé (240 $) > plafond (200 $), et ce n'est pas une anomalie
  const plus = chaine(periode, [appel('03:30', 'Fable 5.2', 2.5e6)]);
  assert.deepEqual([plus.ligne.etat, plus.ligne.plafond, plus.ligne.consomme], ['projete', 200, 240]);
  assert.equal(plus.verdict, 'CONTRÔLES : OK');
});

// Borne basse du plafond (« au moins X $ »), quand la semaine n'en a pas
const COUPURE = '2026-11-17T12:00:00.000Z', FIN_SEMAINE = '2026-11-22T10:00:00.000Z';
const bornes = ligne => [ligne.plafond, ligne.borneBasse, ligne.borneBasseSortie];
// Semaine coupée en deux segments ; `avant` et `apres` : { cout, sortie, coutPondere }
const coupee = (avant, apres, reste = {}) => ({
  segmentsHebdo: [
    { semaine: SEMAINE, debut: W, fin: COUPURE, ...avant },
    { semaine: SEMAINE, debut: COUPURE, fin: FIN_SEMAINE, ...apres },
  ],
  ...reste,
});

// [début, état, en cours, %, consommé, plafond, borne basse] de chaque partie
const lireParties = ligne => ligne.parties.map(p => [
  p.debutPartie, p.etat, p.enCours, p.pct, p.consomme, p.plafond, p.borneBasse,
]);
const DEBUT_1 = '2026-11-15T10:00', DEBUT_2 = '2026-11-17T12:00';
const apresCoupure = (pct, cout) => ({ ...releve('00:00', pct, cout, COUPURE), releve: '2026-11-18T12:00:00Z' });

test('parties : un compteur entre deux resets, avec son consommé, son plafond et son état', () => {
  const donnees = coupee({ cout: 60, sortie: 600 }, { cout: 30, sortie: 300 }, {
    projections: [releve('20:00', 60, 60), apresCoupure(20, 20)],
  });
  const total = { cout: 90, sortie: 900 }, maintenant = Date.parse('2026-11-19T00:00:00Z');
  const ligne = analyser(donnees, { maintenant }).plafondSemaine(SEMAINE, total);
  // La première est finie, même si la semaine continue
  assert.deepEqual(lireParties(ligne), [
    [DEBUT_1, 'pasAtteint', false, 60, 60, 100, null], [DEBUT_2, 'projete', true, 20, 30, 100, null],
  ]);
  assert.deepEqual(ligne.parties.map(p => p.consommeSortie), [600, 300]);
  assert.deepEqual([ligne.consomme, ligne.enCours, ligne.coupeeDepuis], [90, true, DEBUT_1], 'la ligne ne change pas');
  const finie = analyser(donnees, { maintenant: APRES }).plafondSemaine(SEMAINE, total);
  assert.deepEqual(finie.parties.map(p => [p.etat, p.enCours]), [['pasAtteint', false], ['pasAtteint', false]]);
  assert.deepEqual(analyser({}).plafondSemaine(SEMAINE, semaine(90)).parties, [], 'semaine sans reset');
});

test('parties : limite atteinte hors de ce PC en partie, projection dépassée, aucun relevé', () => {
  const limite = {
    type: 'hebdo', debutSegment: W, atteinte: '2026-11-17T08:00:00Z', cout: 80, jetonsSortie: 800,
  };
  // 20 points pris ailleurs avant le premier relevé : 80 $ pour 80 %, donc 100 $
  const [avant, apres] = analyser(coupee({ cout: 80, sortie: 800 }, { cout: 50, sortie: 500 }, {
    plafonds: [limite], projections: [releve('10:00', 20, 0), apresCoupure(40, 20)],
  }), { maintenant: APRES }).plafondSemaine(SEMAINE, { cout: 130, sortie: 1300 }).parties;
  assert.deepEqual([avant.etat, avant.horsEstime, avant.plafond, avant.sortie], ['atteint', 20, 100, 1000]);
  // 20 $ à 40 % : 50 $ projetés, atteints ; 1 $ de plus les dépasse
  assert.deepEqual([apres.etat, apres.plafond], ['pasAtteint', 50]);
  const depasse = analyser(coupee({ cout: 80, sortie: 800 }, { cout: 51, sortie: 510 }, {
    projections: [apresCoupure(40, 20)],
  }), { maintenant: APRES }).plafondSemaine(SEMAINE, { cout: 131, sortie: 1310 });
  // Chacun a tenu dans 100 % : le plafond vaut au moins le plus coûteux des deux, 80 $
  assert.deepEqual(lireParties(depasse), [
    [DEBUT_1, 'pasAtteint', false, null, 80, null, 80], [DEBUT_2, 'depasse', false, 40, 51, null, 80],
  ]);
});

test('parties : trois compteurs, changement de forfait, promotion d\'une seule partie, crédits Fable', () => {
  const FIN_2 = '2026-11-19T12:00:00.000Z';
  const segmentsHebdo = [[W, COUPURE, 10], [COUPURE, FIN_2, 20], [FIN_2, FIN_SEMAINE, 30]].map(([debut, fin, cout]) => (
    { semaine: SEMAINE, debut, fin, cout, coutPondere: cout, sortie: cout * 10 }));
  const promotions = [{
    debut: Date.parse('2026-11-20T00:00:00Z'), fin: Date.parse('2026-11-30T00:00:00Z'), multiplicateur: 2, fable: false,
  }];
  const forfaits = [
    { semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { semaine: SEMAINE, forfait: 'Max', changement: true },
  ];
  // 100 $ dont 40 $ de crédits : les parties n'en ont que 60
  const ligne = analyser({ segmentsHebdo, promotions, creditsFable: [{}] }, { forfaits, maintenant: APRES })
    .plafondSemaine(SEMAINE, { cout: 100, sortie: 1000, coutCredits: 40, sortieCredits: 400 });
  assert.deepEqual(ligne.parties.map(p => [p.consomme, p.coutCredits, p.promo]),
    [[10, 0, null], [20, 0, null], [30, 0, 'mixte']]);
  assert.deepEqual(ligne.parties.map(p => [p.indicatifDe, p.indicatifA]), Array(3).fill(['Pro', 'Max']));
  assert.deepEqual([ligne.consomme, ligne.coutCredits], [100, 40]);
});

test('borne basse : semaine non coupée → le consommé, sauf les crédits Fable ; rien si le plafond est connu', () => {
  const { plafondSemaine } = analyser({});
  assert.deepEqual(bornes(plafondSemaine(SEMAINE, { cout: 25.5, sortie: 1000 })), [null, 25.5, 1000]);
  // 140 $ dont 100 $ de Fable en crédits : le forfait n'a compté que 40 $
  const credits = { cout: 140, sortie: 45000, coutCredits: 100, sortieCredits: 25000 };
  assert.deepEqual(bornes(analyser({ creditsFable: [{}] }).plafondSemaine(SEMAINE, credits)), [null, 40, 20000]);
  const connu = analyser({ projections: [releve('00:00', 60, 120)] }).plafondSemaine(SEMAINE, semaine(120));
  assert.deepEqual(bornes(connu), [200, null, null]);
});

test('borne basse : semaine coupée → le segment le plus coûteux, retenu ou non, jamais la somme', () => {
  const cher = { cout: 180.5, sortie: 1500000 }, moins = { cout: 90.25, sortie: 800000 };
  const total = { cout: 270.75, sortie: 2300000 };
  // Sans relevé, le segment retenu est le dernier ; chaque segment est reparti de 0 % et tient dans 100 %
  const nonRetenu = analyser(coupee(cher, moins)).plafondSemaine(SEMAINE, total);
  assert.equal(nonRetenu.coupeeDepuis, '2026-11-17T12:00');
  assert.deepEqual(bornes(nonRetenu), [null, 180.5, 1500000]);
  assert.equal(nonRetenu.consomme, 270.75);
  assert.deepEqual(bornes(analyser(coupee(moins, cher)).plafondSemaine(SEMAINE, total)), [null, 180.5, 1500000]);
  // Crédits Fable : déjà hors de segmentsHebdo, donc pas retirés une seconde fois
  const avecCredits = { cout: 370.75, sortie: 2400000, coutCredits: 100, sortieCredits: 100000 };
  const ligne = analyser(coupee(cher, moins, { creditsFable: [{}] })).plafondSemaine(SEMAINE, avecCredits);
  assert.deepEqual([ligne.consomme, ...bornes(ligne)], [370.75, null, 180.5, 1500000]);
});

test('borne basse : les jetons viennent du segment qui donne la borne en dollars, même s\'il en a moins', () => {
  const donnees = coupee({ cout: 100, sortie: 1000 }, { cout: 60, sortie: 5000 });
  assert.deepEqual(bornes(analyser(donnees).plafondSemaine(SEMAINE, { cout: 160, sortie: 6000 })), [null, 100, 1000]);
});

test('borne basse en promotion : segments comparés en coût pondéré, borne en dollars du segment retenu', () => {
  const promo = (debut, fin) => [{ debut: Date.parse(debut), fin: Date.parse(fin), multiplicateur: 2, fable: true }];
  const total = { cout: 250, sortie: 25000 };
  // ×2 avant la coupure : 150 $ réels = 75 $ de base ; après, 100 $ de base. Le 2e segment prouve plus.
  const avant = coupee(
    { cout: 150, coutPondere: 75, sortie: 15000 }, { cout: 100, coutPondere: 100, sortie: 10000 },
    { promotions: promo(W, COUPURE) },
  );
  assert.deepEqual(bornes(analyser(avant).plafondSemaine(SEMAINE, total)), [null, 100, 10000]);
  // 180 $ réels = 90 $ de base, plus que les 70 $ du segment retenu, hors promotion : borne de 90 $, jetons ÷ 2
  const converti = coupee(
    { cout: 180, coutPondere: 90, sortie: 18000 }, { cout: 70, coutPondere: 70, sortie: 7000 },
    { promotions: promo(W, COUPURE) },
  );
  assert.deepEqual(bornes(analyser(converti).plafondSemaine(SEMAINE, total)), [null, 90, 9000]);
  // Segment retenu en ×2 (40 $ = 20 $ de base), l'autre à 100 $ de base : 40 + (100 − 20) × 2 = 200 $ réels
  const apres = coupee(
    { cout: 100, coutPondere: 100, sortie: 10000 }, { cout: 40, coutPondere: 20, sortie: 4000 },
    { promotions: promo(COUPURE, FIN_SEMAINE) },
  );
  assert.deepEqual(bornes(analyser(apres).plafondSemaine(SEMAINE, total)), [null, 200, 20000]);
  // Non coupée, à cheval sur la promotion : le coût réel, sans conversion
  const mixte = analyser({ promotions: promo(COUPURE, FIN_SEMAINE) })
    .plafondSemaine(SEMAINE, { cout: 80, coutPondere: 60, sortie: 8000 });
  assert.deepEqual([mixte.promo, ...bornes(mixte)], ['mixte', null, 80, 8000]);
});

test('borne basse : aucune pour un reset déclaré sans heure (rien ne dit où couper le consommé)', () => {
  const ligne = analyser({}, { resets: { [SEMAINE]: 'mardi soir' } }).plafondSemaine(SEMAINE, semaine(12));
  assert.deepEqual([ligne.etat, ligne.consomme, ...bornes(ligne)], ['reset', 12, null, null, null]);
});

test('parties Fable : chaque compteur a son consommé, son plafond et son état ; la ligne garde le total', () => {
  // Inventé : 50 $ atteints avant le reset, puis 30 $ à 40 %, soit 75 $ projetés
  const segmentsFable = [
    { debutFenetre: W, debut: W, fin: COUPURE, cout: 50, sortie: 500_000 },
    { debutFenetre: W, debut: COUPURE, fin: FIN_SEMAINE, cout: 30, sortie: 300_000 },
  ];
  const atteint = {
    type: 'fable', debutFenetre: W, debutSegment: W, atteinte: '2026-11-17T09:00:00.000Z', cout: 50,
    jetonsSortie: 500_000,
  };
  const proj = {
    type: 'fable', debutFenetre: W, debutSegment: COUPURE, releve: '2026-11-18T10:00:00.000Z', pct: 40,
    coutAuReleve: 30, plafondProjete: 75, sortieProjetee: 750_000,
  };
  const lire = (reste = {}, maintenant = PENDANT) => analyserFable(
    { segmentsFable, plafonds: [atteint], projections: [proj], ...reste }, { maintenant })[0];
  const vues = r => r.parties.map(p => [
    p.debutPartie, p.etat, p.pct, p.enCours, p.consomme, p.consommeSortie, p.plafond, p.sortie]);
  const avant = ['2026-11-15T10:00', 'atteint', null, false, 50, 500_000, 50, 500_000];
  const ligne = lire();
  assert.deepEqual(vues(ligne), [avant, ['2026-11-17T12:00', 'projete', 40, true, 30, 300_000, 75, 750_000]]);
  assert.deepEqual([ligne.etat, ligne.consomme, ligne.consommeSortie, ligne.plafond], ['atteint', 80, 800_000, 50]);
  assert.deepEqual(vues(lire({}, APRES)),
    [avant, ['2026-11-17T12:00', 'pasAtteint', 40, false, 30, 300_000, 75, 750_000]]);

  // Promotion ×2 pour Fable après le reset : 30 $ comptent pour 15 $, soit 37,50 $ de base et 75 $ réels
  const enPromo = lire({
    promotions: [{ debut: Date.parse(COUPURE), fin: Date.parse(FIN_SEMAINE), multiplicateur: 2, fable: true }],
    segmentsFable: [{ ...segmentsFable[0], coutPondere: 50 }, { ...segmentsFable[1], coutPondere: 15 }],
    plafonds: [{ ...atteint, coutPondere: 50 }], projections: [{ ...proj, coutPondere: 15 }],
  });
  assert.deepEqual(enPromo.parties.map(p => [p.promo, p.multiplicateur, p.plafond]),
    [[null, null, 50], ['pure', 2, 75]]);

  // Fenêtre non coupée, et donnees.json d'avant segmentsFable
  const entiere = { ...segmentsFable[0], fin: FIN_SEMAINE };
  assert.deepEqual(lire({ segmentsFable: [entiere], projections: [] }).parties, []);
  assert.deepEqual(lire({ segmentsFable: undefined, projections: [] }).parties, []);
});

test('parties Fable : sans relevé ou projection contredite, « au moins » le segment le plus coûteux', () => {
  const SECONDE = '2026-11-18T06:00:00.000Z';
  const segmentsFable = [[W, COUPURE, 20, 400_000], [COUPURE, SECONDE, 12, 200_000], [SECONDE, FIN_SEMAINE, 5, 90_000]]
    .map(([debut, fin, cout, sortie]) => ({ debutFenetre: W, debut, fin, cout, sortie }));
  // 60 % pour 6 $ : 10 $ projetés, or 12 $ consommés
  const projections = [{
    type: 'fable', releve: '2026-11-17T20:00:00Z', pct: 60, debutFenetre: W, debutSegment: COUPURE,
    coutAuReleve: 6, plafondProjete: 10, sortieProjetee: 100_000,
  }];
  const [ligne] = analyserFable({ projections, plafonds: [], segmentsFable }, { maintenant: PENDANT });
  assert.deepEqual(ligne.parties.map(p => [p.etat, p.enCours, p.consomme, ...bornes(p)]), [
    ['pasAtteint', false, 20, null, 20, 400_000], ['depasse', false, 12, null, 20, 400_000],
    ['enCours', true, 5, null, 20, 400_000],
  ]);
});

test('Fable pris hors de ce PC seulement : plafond inconnu, jamais 0 $', () => {
  // 40 % avant le reset sans rien dépenser ici, puis 32 $ à 25 % : 128 $ projetés
  const segmentsFable = [
    { debutFenetre: W, debut: W, fin: COUPURE, cout: 0, sortie: 0 },
    { debutFenetre: W, debut: COUPURE, fin: FIN_SEMAINE, cout: 32, sortie: 200_000 },
  ];
  const proj = (debutSegment, pct, coutAuReleve, plafondProjete, sortieProjetee) => ({
    type: 'fable', debutFenetre: W, debutSegment, releve: '2026-11-17T10:00:00.000Z', pct, coutAuReleve, plafondProjete,
    sortieProjetee,
  });
  const projections = [proj(W, 40, 0, 0, 0), proj(COUPURE, 25, 32, 128, 800_000)];
  const lire = donnees => analyserFable(
    { segmentsFable, plafonds: [], projections, ...donnees }, { maintenant: PENDANT })[0];
  const vue = p => [p.etat, p.pct, p.projete100, p.sortie, ...bornes(p)];
  assert.deepEqual(lire().parties.map(vue), [
    ['pasAtteint', 40, false, null, null, 32, 200_000], ['projete', 25, true, 800_000, 128, null, null],
  ]);
  // Dépense après ce relevé : la projection de 0 $ n'est pas « dépassée », elle n'existe pas
  const apres = lire({
    segmentsFable: [{ ...segmentsFable[1], debut: W }], projections: [proj(W, 40, 0, 0, 0)],
  });
  assert.deepEqual(vue(apres), ['enCours', 40, false, null, null, 32, 200_000]);
  // Limite atteinte sans rien dépenser ici
  const atteint = {
    type: 'fable', debutFenetre: W, debutSegment: W, atteinte: '2026-11-17T09:00:00.000Z', cout: 0, jetonsSortie: 0,
  };
  assert.deepEqual(vue(lire({ plafonds: [atteint] }).parties[0]), ['atteint', null, false, null, null, 32, 200_000]);
});

test('parties Fable et crédits Fable : la somme retombe sur le consommé, qui les laisse de côté', () => {
  const heure = h => `2026-11-16T${h}:00Z`;
  const appel = (h, sortie) => ({
    ts: heure(h), projet: 'p', session: 's', sousAgent: false, modele: 'Fable 5.2', sortie, entree: 0, ecritureCache: 0,
    ecriture1h: 0, ecriture5m: 0, lectureCache: 0, reflexion: 0,
  });
  const lu = (h, fable) => ({ ts: heure(h), fable, fableReset: '2026-11-22T10:00:00Z' });
  const tarifs = { 'Fable 5.2': [8, 40, 0.2] }, maintenant = Date.parse(heure('14:00'));
  const resetsPrecis = [{ quand: Date.parse(heure('06:00')), type: 'fable', note: '', semaine: SEMAINE }];
  // 10 $ avant le reset, 20 $ après, puis 100 $ en crédits
  const donnees = agreger({
    appels: [appel('01:00', 250_000), appel('08:00', 500_000), appel('13:00', 2_500_000)],
    releves: [lu('02:00', 20), lu('10:00', 25)], limites: [], tarifs, paliers: {}, cycle: CYCLE_DEFAUT, resets: {},
    resetsPrecis, creditsFable: [{ debut: Date.parse(heure('12:00')), fin: null }],
  });
  const { tables, series } = construireTables(donnees, {
    cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis, forfaits: [], trous: [], maintenant,
  });
  const [ligne] = tables.plafondsFable;
  assert.deepEqual([ligne.consomme, ...ligne.parties.map(p => [p.consomme, p.plafond])], [30, [10, 50], [20, 80]]);
  const verdict = controler({ ...donnees, tarifs }, tables, { maintenant, groupes: series, debutSemaine });
  assert.equal(rapport(verdict), 'CONTRÔLES : OK');
});

test('reset déclaré à une date à venir : il ne coupe encore ni la semaine ni la fenêtre Fable', () => {
  const FUTUR = '2026-11-20T12:00:00.000Z';
  const couper = (...instants) => [W, ...instants].map((debut, i) => ({
    semaine: SEMAINE, debutFenetre: W, debut, fin: instants[i] ?? FIN_SEMAINE, cout: [50, 30, 0][i], sortie: 0,
  }));
  const lireSemaine = (segmentsHebdo, cout, reglages) => analyser({ segmentsHebdo }, reglages)
    .plafondSemaine(SEMAINE, semaine(cout));
  const seule = lireSemaine(couper(FUTUR).map((s, i) => ({ ...s, cout: i ? 0 : 50 })), 50);
  assert.deepEqual([seule.parties, seule.coupeePremier, seule.coupeeDepuis, seule.depuisReset], [[], null, null, null]);
  // Un reset passé, un à venir : deux compteurs, le second en cours
  const deux = lireSemaine(couper(COUPURE, FUTUR), 80);
  assert.deepEqual(deux.parties.map(p => [p.consomme, p.enCours]), [[50, false], [30, true]]);
  assert.equal(deux.depuisReset, '2026-11-17T12:00');
  assert.equal(lireSemaine(couper(COUPURE, FUTUR), 80, { maintenant: Date.parse(FUTUR) }).parties.length, 3);

  const projections = [{
    type: 'fable', releve: '2026-11-17T10:00:00Z', pct: 50, debutFenetre: W, debutSegment: W, coutAuReleve: 50,
    plafondProjete: 100, sortieProjetee: 1000,
  }];
  const lireFable = segmentsFable => analyserFable(
    { projections, plafonds: [], segmentsFable }, { maintenant: PENDANT })[0];
  const fenetre = lireFable(couper(FUTUR).map((s, i) => ({ ...s, cout: i ? 0 : 50 })));
  assert.deepEqual([fenetre.parties, fenetre.coupeeDepuis, fenetre.consomme, fenetre.plafond], [[], null, 50, 100]);
  assert.equal(lireFable(couper(COUPURE, FUTUR)).parties.length, 2);

  // Promotion ×2 déclarée après cette date : elle compte, le dernier compteur va jusqu'au bout de la semaine.
  // 30 $ à 40 % : 75 $ de base, dont 45 $ restants qui en valent 90 en promotion, soit 120 $
  const promotions = [{ debut: Date.parse('2026-11-20T18:00:00Z'), fin: Date.parse(FIN_SEMAINE), multiplicateur: 2,
    fable: true }];
  const mesure = { releve: '2026-11-18T10:00:00Z', pct: 40, debutFenetre: W, debutSegment: COUPURE, coutAuReleve: 30,
    plafondProjete: 75, sortieProjetee: 1000 };
  const enSemaine = analyser({ segmentsHebdo: couper(COUPURE, FUTUR), promotions,
    projections: [{ ...mesure, type: 'hebdo' }] }).plafondSemaine(SEMAINE, semaine(80));
  assert.deepEqual([enSemaine.plafond, enSemaine.plafondDepuis, enSemaine.parties[1].plafond], [120, 120, 120]);
  const [enFable] = analyserFable({ segmentsFable: couper(COUPURE, FUTUR), promotions, plafonds: [],
    projections: [{ ...mesure, type: 'fable' }] }, { maintenant: PENDANT });
  assert.deepEqual([enFable.plafond, enFable.parties[1].plafond, enFable.parties[1].promo], [120, 120, 'mixte']);
});

test('borne basse Fable : segment Fable le plus coûteux ; fenêtre non coupée, tout le consommé', () => {
  // Projection contredite sur le segment retenu (60 % pour 6 $ → 10 $, or 12 $ consommés) : pas de plafond
  const proj = {
    type: 'fable', releve: '2026-11-18T10:00:00Z', pct: 60, debutFenetre: W, debutSegment: COUPURE,
    coutAuReleve: 6, plafondProjete: 10, sortieProjetee: 100000,
  };
  const segments = [
    { debutFenetre: W, debut: W, fin: COUPURE, cout: 15, sortie: 300000 },
    { debutFenetre: W, debut: COUPURE, fin: FIN_SEMAINE, cout: 12, sortie: 200000 },
  ];
  const lire = (projection, segmentsFable) =>
    analyserFable({ projections: [projection], plafonds: [], segmentsFable }, { maintenant: PENDANT })[0];
  const ligne = lire(proj, segments);
  assert.deepEqual([ligne.etat, ligne.consomme, ...bornes(ligne)], ['depasse', 27, null, 15, 300000]);
  const entiere = lire({ ...proj, debutSegment: W }, [{ ...segments[1], debut: W }]);
  assert.deepEqual([entiere.etat, entiere.consomme, ...bornes(entiere)], ['depasse', 12, null, 12, 200000]);
  // Promotion ×2 sans Fable sur le segment retenu : son compteur n'a pas bougé, donc rien à convertir
  const promotions = [{ debut: Date.parse(COUPURE), fin: Date.parse(FIN_SEMAINE), multiplicateur: 2, fable: false }];
  const [horsPromo] = analyserFable({ projections: [proj], plafonds: [], segmentsFable: segments, promotions },
    { maintenant: PENDANT });
  assert.deepEqual([horsPromo.promo, ...bornes(horsPromo)], [null, null, 15, 300000]);
});
