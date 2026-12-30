// Carte de la semaine de forfait (vue Claude) : elle porte aussi la prochaine remise à zéro et le détail du cycle.
// Lancer : node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ctx, dessinerUn, etat } from '../../plugin/dashboard/page/app.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import { Noeud, creerDocument } from './tests-dom.mjs';

const ok = data => ({ status: 'ok', data });
const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
const REGLAGES = { jourNum: 3, heureUTC: '08:30', timeZone: 'Europe/Paris' };

let avant;
const regler = langue => {
  etat.langue = libelles.langue = langue;
  libelles.formats = LANGUES[langue];
};
before(() => { avant = { document: globalThis.document, etat: { ...etat } }; });
after(() => {
  Object.assign(etat, avant.etat);
  regler(avant.etat.langue);
  globalThis.document = avant.document;
});

function dessiner(nom, tables, { langue = 'fr', charge = true, serveurLocal = false } = {}) {
  regler(langue);
  Object.assign(etat, { charge, source: 'claude', tables });
  const el = new Noeud('div');
  globalThis.document = creerDocument(s => (s === `[data-draw="${nom}"]` ? [el] : []));
  if (serveurLocal) document.head = { querySelector: s => (s.includes('conso-local-api') ? {} : null) };
  dessinerUn(nom);
  return el;
}

test('page : plus de carte dans le menu ; tout est dans la carte du forfait, propre à Claude', () => {
  const menu = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
  assert.doesNotMatch(menu, /data-draw="(prochain|cycleJour|heureReset|cycleRepli)"/);
  const debut = html.indexOf('<section class="cc-card cc-forfait" id="forfait" data-pour="claude">');
  assert.ok(debut > 0);
  const carte = html.slice(debut, html.indexOf('</section>', debut));
  const detail = carte.slice(carte.indexOf('<details'), carte.indexOf('</details>'));
  for (const attendu of ['data-draw="prochain"', 'data-draw="cycleJour"', 'data-draw="heureReset"', 'data-fuseau',
    '<code>/usage</code>', '<code>weeklyReset</code>', 'ce PC seulement', 'this PC only', 'La jauge ajoute']) {
    assert.ok(detail.includes(attendu), attendu);
  }
  assert.match(detail, /The gauge adds the\s+usage detected elsewhere/);
  assert.doesNotMatch(detail, /Ce PC seulement :|This PC only:/);
  // Hors du bloc redessiné (il se refermerait à chaque dessin), et l'alerte se lit sans rien déplier
  assert.match(carte, /data-draw="vueForfait"><\/div>/);
  const alerte = carte.indexOf('data-draw="cycleRepli"');
  assert.ok(alerte > 0 && alerte < carte.indexOf('<details'));
  assert.ok(carte.includes('href="#plafond"'));
  assert.doesNotMatch(html, /(id="|href="#)reset"/);
});

test('notes pliables : une ligne par intitulé, avec son explication, dans un ordre logique', () => {
  const notes = html.match(/<details class="cc-aide">[\s\S]*?<\/details>/g);
  assert.equal(notes.length, 5);
  // Celle de la qualité a une fiche par source
  const fiches = notes.map(note => note.match(/<dl[\s\S]*?<\/dl>/g));
  assert.deepEqual(fiches.map(f => f.length), [1, 2, 1, 1, 1]);
  const lignes = fiches.flat().map(fiche => (
    fiche.split('<div>').slice(1).map(ligne => ligne.replace(/\s+/g, ' ').match(
      /^ <dt><span lang="fr">([^<]+)<\/span><span lang="en">([^<]+)<\/span><\/dt> <dd>.+<\/dd> <\/div>/))));
  assert.deepEqual(lignes.map(l => l.length), [5, 8, 10, 9, 5, 6]);
  for (const ligne of lignes.flat()) {
    assert.ok(ligne, 'une ligne = un intitulé en deux langues et une explication');
    assert.doesNotMatch(ligne[1] + ligne[2], /\./);
  }
  const intitules = i => lignes[i].map(l => l[1]);
  // Les deux fiches des données disent ce qui manque aux chiffres et comment les mettre à jour
  for (const i of [1, 2]) {
    for (const nom of ['Hors périmètre', 'Vue jetons', 'Mise à jour']) assert.ok(intitules(i).includes(nom), nom);
  }
  const contenu = (i, nom) => lignes[i].find(l => l[1] === nom)[0].replace(/<[^>]+>/g, '');
  assert.match(contenu(1, 'Vue jetons'), /plus de 90 % : la courbe suit surtout la longueur des sessions\./);
  assert.match(contenu(1, 'Vue jetons'), /over 90 %, so the curve mostly follows session length\./);
  assert.match(contenu(2, 'Hors périmètre'), /sur le même quota : .* pas dans les jetons ni les coûts affichés ici\./);
  assert.match(contenu(2, 'Hors périmètre'), /on the same quota: .* not toward the tokens or costs shown here\./);
  assert.equal(contenu(2, 'Mise à jour'), contenu(1, 'Mise à jour'));
  assert.deepEqual(intitules(3), ['Barre', 'Point plein', 'Point creux', 'Sans point', 'Semaine avec reset (↺)',
    'Hors PC', 'Repérage', 'Fourchette', 'Limites']);
  assert.deepEqual(intitules(5).slice(0, 4), ['Ordre', 'Compactage', 'Pause', 'Consignes ou outils']);
});

test('cycle par défaut : signalé si « reglages » manque, est vide, en erreur ou invalide, pas au chargement', () => {
  const visible = (reglages, options) => !dessiner('cycleRepli', reglages ? { reglages } : {}, options).hidden;
  for (const valide of [{}, { jourNum: 0 }, { heureUTC: '00:00' }, { heureUTC: '23:59' }]) {
    assert.equal(visible(ok([{ ...REGLAGES, ...valide }])), false, JSON.stringify(valide));
  }
  assert.equal(visible(undefined, { charge: false }), false, 'chargement');
  assert.equal(visible(undefined), true, 'absente');
  assert.equal(visible(ok([])), true, 'vide');
  assert.equal(visible({ status: 'error', data: [] }), true, 'en erreur');
  const invalides = [
    { jourNum: 9 }, { jourNum: '' }, { jourNum: null }, { heureUTC: 'midi' }, { heureUTC: null },
    { heureUTC: '25:00' }, { heureUTC: '24:00' }, { heureUTC: '08:60' }, { heureUTC: '8:30' },
  ];
  for (const invalide of invalides) {
    assert.equal(visible(ok([{ ...REGLAGES, ...invalide }])), true, JSON.stringify(invalide));
  }
});

test('détail : jour, heure et prochaine remise à zéro viennent du cycle réglé', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
  const lire = (nom, langue) => dessiner(nom, { reglages: ok([REGLAGES]) }, { langue }).textContent;
  assert.equal(lire('cycleJour', 'fr'), 'mercredi');
  assert.equal(lire('heureReset', 'fr'), '8 h 30 UTC');
  assert.equal(lire('prochain', 'fr'), 'mercredi 30 décembre à 9:30 (Europe/Paris)');
  assert.equal(lire('cycleJour', 'en'), 'Wednesday');
});

test('aucune semaine connue : la carte garde un titre et dit pourquoi', () => {
  const lire = (plafondsHebdo, options) => (
    dessiner('vueForfait', { reglages: ok([REGLAGES]), plafondsHebdo }, options).enfants.map(n => n.textContent));
  assert.deepEqual(lire(ok([])), ['Semaine de forfait', 'Aucune donnée à afficher']);
  assert.deepEqual(lire(ok([]), { langue: 'en' }), ['Plan week', 'No data to display']);
  assert.deepEqual(lire({ status: 'error', data: [] }), ['Semaine de forfait', 'Impossible de charger les données']);
  assert.deepEqual(lire({ status: 'loading', data: [] }, { charge: false }), []);
  assert.equal(ctx.cycle().repli, false);
});

// Semaine du mercredi 16 décembre 8:30 UTC (9:30 à Paris), données lues à la moitié, 84 h plus tard
const MOITIE = '2026-12-19T20:30:00.000Z';
function lireCarte(t, {
  consomme, maintenant = MOITIE, lu = MOITIE, heureUTC = '08:30', langue, serveurLocal, unite = 'usd', passee,
  ...champs
}) {
  t.mock.timers.setTime(Date.parse(maintenant));
  etat.unite = unite;
  const ligne = {
    semaine: '2026-12-16', etat: 'projete', forfait: 'Max 5x', consomme, consommeSortie: 1000, plafond: 200,
    sortie: 4000, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...champs,
  };
  const el = dessiner('vueForfait', {
    reglages: ok([{ ...REGLAGES, heureUTC, genereLe: lu }]),
    plafondsHebdo: ok(passee ? [{ ...ligne, ...passee }, ligne] : [ligne]),
  }, { langue, serveurLocal });
  const [un] = el.querySelectorAll('.cc-forfait-rythme'), pastille = el.querySelectorAll('.cc-pastille')[0];
  return {
    texte: un?.enfants[0].textContent.replace(/\s+/g, ' ').trim(), pastille: pastille?.textContent.replace(/\s/g, ' '),
    alerte: pastille?.className.includes('cc-ko'), tete: el.enfants[0].textContent,
    caches: [...un?.enfants[0].enfants ?? [], ...el.querySelectorAll('.cc-forfait-piste')]
      .filter(n => n.getAttribute?.('aria-hidden') === 'true').map(n => n.className),
    barre: el.querySelectorAll('.cc-forfait-piste').length === 1,
    largeurs: el.querySelectorAll('.cc-forfait-barre')[0]?.enfants.map(n => Math.round(parseFloat(n.style.width))),
    chiffre: el.querySelectorAll('.cc-vue-chiffre')[0]?.textContent.replace(/\s/g, ' '),
    repere: el.querySelectorAll('.cc-forfait-piste')[0]?.enfants[1]?.style.left,
  };
}

test('rythme : trait, temps restant et pastille, dans les deux langues', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const reset = 'Remise à zéro mercredi 23 décembre à 9:30, dans';
  const calme = lireCarte(t, { consomme: 78 });
  assert.equal(calme.texte, `50 % de la semaine écoulée. ${reset} 3 j 12 h.`);
  assert.deepEqual([calme.pastille, calme.alerte, calme.repere],
    ['Au rythme actuel : environ 78 % à la remise à zéro', false, '50%']);
  // Un lecteur d'écran a les phrases : ni la barre ni le trait de légende ne sont lus
  assert.deepEqual(calme.caches, ['cc-forfait-repere', 'cc-forfait-piste']);
  assert.doesNotMatch(calme.tete, /Remise à zéro/, 'dite une seule fois');
  assert.equal(lireCarte(t, { consomme: 99.6 }).pastille, 'Au rythme actuel : environ 99 % à la remise à zéro');
  assert.equal(lireCarte(t, { consomme: 0 }).pastille, 'Au rythme actuel : environ 0 % à la remise à zéro');
  assert.equal(lireCarte(t, { consomme: 0.1 }).pastille, 'Au rythme actuel : environ 1 % à la remise à zéro');
  const pile = lireCarte(t, { consomme: 100 });
  assert.deepEqual([pile.pastille, pile.alerte], ['Au rythme actuel : environ 100 % à la remise à zéro', true]);
  // Remise à zéro à 9:35 : arrondi à 9:30, le plafond semblerait atteint avant
  for (const consomme of [100, 100.05]) {
    assert.equal(lireCarte(t, { consomme, heureUTC: '08:35', lu: '2026-12-19T20:35:00Z' }).pastille, pile.pastille);
  }
  // 112 h après l'ouverture : lundi 21 à 0:30 UTC, 1:30 à Paris, arrondi à 2 h ; de là à mercredi 9:30, 55 h 30
  const tot = lireCarte(t, { consomme: 150 });
  assert.deepEqual([tot.pastille, tot.alerte],
    ['Au rythme actuel : plafond atteint lundi 21 décembre vers 2 h, 2 j 7 h trop tôt', true]);
  // Plafond à 3:20, lu à 3:10 : l'heure ronde (3 h) serait déjà passée
  assert.equal(lireCarte(t, { consomme: 187, maintenant: '2026-12-20T02:10:00Z' }).pastille,
    'Au rythme actuel : plafond atteint dimanche 20 décembre vers 3:30, 3 j 6 h trop tôt');
  const anglais = lireCarte(t, { consomme: 78, langue: 'en' });
  assert.equal(anglais.texte, '50% of the week gone. Reset on Wednesday, December 23 at 9:30 AM, in 3 d 12 h.');
  assert.equal(anglais.pastille, 'At this pace: about 78% at the reset');
  assert.equal(lireCarte(t, { consomme: 150, langue: 'en' }).pastille,
    'At this pace: cap reached on Monday, December 21 around 2:00 AM, 2 d 7 h too early');
  const tard = lireCarte(t, { consomme: 196, langue: 'en', maintenant: '2026-12-20T06:30:00Z' });
  assert.match(tard.texte, /^50% of the week gone, when the data was read\. /);
  assert.equal(tard.pastille, 'At this pace: cap probably already reached');
});

test('jauge sans % officiel : même dessin en dollars et en jetons, et un plafond écrit qui lui correspond', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const passee = { semaine: '2026-12-09', etat: 'atteint', consomme: 100, plafond: 100, sortie: 1000 };
  const commun = { passee, plafond: null, sortie: null };
  const lire = (champs, unite, langue = 'fr') => {
    const { tete, ...reste } = lireCarte(t, { ...commun, ...champs, unite, langue });
    return { phrase: tete.replace(/\s/g, ' ').replace(/^.*(décembre|December 16)/, ''), reste };
  };
  const semaine = { consomme: 60, consommeSortie: 900 };
  for (const langue of ['fr', 'en']) {
    assert.deepEqual(lire(semaine, 'jetons', langue).reste, lire(semaine, 'usd', langue).reste, langue);
  }
  assert.deepEqual([lire(semaine, 'jetons').reste.chiffre, lire(semaine, 'jetons').reste.largeurs], ['60 %', [60, 0]]);
  assert.match(lire(semaine, 'usd').phrase, /^60 \$ sur environ 100 \$ projetés \(d'après la semaine du 9 déc\.\)/);
  assert.match(lire(semaine, 'jetons').phrase,
    /^900 jetons de sortie sur environ 1,5 k projetés \(d'après la semaine du 9 déc\.\)/);
  assert.match(lire(semaine, 'jetons', 'en').phrase,
    /^900 output tokens out of about 1\.5K projected \(from the week of Dec 9\)/);
  // Rien à convertir : ni « environ 0 », ni semaine de référence sans plafond écrit
  for (const vide of [{ consomme: 0, consommeSortie: 0 }, { consomme: 60, consommeSortie: 0 }]) {
    assert.match(lire(vide, 'jetons').phrase, /^0 jeton de sortie, plafond pas encore estimé, contre /);
    assert.match(lire(vide, 'jetons', 'en').phrase, /^0 output tokens, cap not estimated yet, against /);
  }
  // Après un reset, chaque montant a son unité : le second ouvre une autre phrase
  const reset = {
    consomme: 100, coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30', consommeDepuis: 30,
    sortieDepuis: 600, plafondDepuis: 200,
  };
  assert.match(lire(reset, 'jetons').phrase, / : 1 k jetons de sortie\.$/);
  assert.match(lireCarte(t, { ...reset, unite: 'jetons' }).tete.replace(/\s/g, ' '),
    /600 jetons de sortie depuis le reset, sur environ 4 k projetés\. Semaine entière .* : 1 k jetons de sortie\.$/);
  assert.match(lireCarte(t, { ...reset, unite: 'jetons', langue: 'en' }).tete,
    /600 output tokens since the reset, out of about 4K projected\. Whole week .*: 1K output tokens\.$/);
  const perimetre = html.replace(/\s+/g, ' ').match(/>Périmètre<.*?<\/dd>/)[0];
  assert.match(perimetre, /<span lang="fr">[^<]*Le pourcentage de la jauge est le même en dollars et en jetons : /);
  assert.match(perimetre, /<span lang="en">[^<]*The gauge percentage is the same in dollars and in tokens: /);
});

// Phrase de la carte, sans son titre
const phraseCarte = (t, champs) => lireCarte(t, champs).tete.replace(/\s/g, ' ')
  .replace(/^.*?(décembre|December 16)/, '');

test('jetons de sortie : accordés à 0, 1, 2 et 1 500, avant et après un reset', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const reset = {
    coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30', consommeDepuis: 1, plafondDepuis: 200,
  };
  const attendus = {
    fr: ['0 jeton de sortie', '1 jeton de sortie', '2 jetons de sortie', '1,5 k jetons de sortie'],
    en: ['0 output tokens', '1 output token', '2 output tokens', '1.5K output tokens'],
  };
  for (const [langue, textes] of Object.entries(attendus)) {
    for (const [i, n] of [0, 1, 2, 1500].entries()) {
      const champs = { consomme: 10, consommeSortie: n, unite: 'jetons', langue };
      assert.match(phraseCarte(t, champs), new RegExp(`^${textes[i]}(,| sur | out )`), `${langue} ${n}`);
      const coupee = lireCarte(t, { ...champs, ...reset, sortieDepuis: n }).tete.replace(/\s/g, ' ');
      assert.equal(coupee.split(textes[i]).length, 3, `après un reset, ${langue} ${n}`);
    }
  }
});

test('crédits Fable : hors du montant écrit, dits à part, à côté du total de la semaine', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const credits = { consomme: 100, consommeSortie: 2000, sortie: 5000, coutCredits: 40, sortieCredits: 500 };
  const passee = { semaine: '2026-12-09', consomme: 90, consommeSortie: 900, coutCredits: 20, sortieCredits: 100 };
  const lire = champs => phraseCarte(t, { ...credits, ...champs });
  assert.equal(lire({ passee }),
    '60 $ sur environ 200 $ projetés, hors Fable sur crédits (40 $), contre 70 $ la semaine précédente.');
  assert.equal(lire({ passee, unite: 'jetons' }), '1,5 k jetons de sortie sur environ 5 k projetés, '
    + 'hors Fable sur crédits (500 jetons de sortie), contre 800 la semaine précédente.');
  assert.equal(lire({ horsEstime: 5, langue: 'en' }), '$60 out of about $200 projected, '
    + 'plus 5% of the plan used off this PC, not counting Fable on credits ($40).');
  // Plus de crédits que de dépense la semaine d'avant : jamais un montant négatif
  assert.match(lire({ passee: { ...passee, coutCredits: 91 } }), /contre 0 \$ la semaine précédente/);
  // Crédits d'avant le reset : à côté du total de la semaine, pas du montant depuis le reset
  const reset = {
    coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30', consommeDepuis: 20, sortieDepuis: 400,
    plafondDepuis: 200,
  };
  const depuis = champs => lireCarte(t, { ...credits, ...reset, ...champs }).tete.replace(/\s/g, ' ');
  assert.match(depuis({}), new RegExp('20 \\$ depuis le reset, sur environ 200 \\$ projetés\\. '
    + 'Semaine entière \\(depuis le mercredi 16 décembre\\) : 60 \\$, hors Fable sur crédits \\(40 \\$\\)\\.$'));
  assert.match(depuis({ langue: 'en' }), /Whole week \(since .*\): \$60, not counting Fable on credits \(\$40\)\.$/);
  // Page rouverte après la fin de cette semaine coupée : plus de compteur, les crédits restent dits
  assert.equal(phraseCarte(t, { ...credits, ...reset, maintenant: '2026-12-24T08:30:00Z' }),
    '60 $, semaine coupée par un reset, hors Fable sur crédits (40 $).');
  // Sans crédits : la phrase d'avant
  assert.equal(phraseCarte(t, { consomme: 60 }), '60 $ sur environ 200 $ projetés.');
});

test('rythme : après un reset déclaré, et bouton Actualiser du serveur local', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  // Reset le vendredi 18 à 8:30 UTC : 5 jours jusqu'à la remise à zéro, dont 36 h écoulées
  const reset = {
    consomme: 100, plafond: null, coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30',
    consommeDepuis: 30, plafondDepuis: 200,
  };
  const coupee = lireCarte(t, reset);
  assert.match(coupee.texte, /^Depuis le reset, 30 % du temps est passé\. /);
  assert.deepEqual([coupee.pastille, coupee.repere], ['Au rythme actuel : environ 50 % à la remise à zéro', '30%']);
  // La barre part du reset, donc le titre aussi ; le début de la semaine reste dit à côté de son total
  assert.equal(coupee.tete.replace(/\s/g, ' '),
    'Semaine de forfait en cours, depuis le reset du vendredi 18 décembre à 9:30'
    + '30 $ depuis le reset, sur environ 200 $ projetés. Semaine entière (depuis le mercredi 16 décembre) : 100 $.');
  const anglais = lireCarte(t, { ...reset, langue: 'en' });
  assert.match(anglais.texte, /^Since the reset, 30% of the time is gone\. /);
  assert.equal(anglais.tete.replace(/\s/g, ' '),
    'Current plan week, since the reset on Friday, December 18 at 9:30 AM'
    + '$30 since the reset, out of about $200 projected. Whole week (since Wednesday, December 16): $100.');
  // Export actuel : le % officiel avancé du coût, les points pris ailleurs en second ton et dans la phrase
  const mesuree = { ...reset, pctDepuis: 45, horsDepuis: 15, plafondDepuis: 85 };
  const carte = lireCarte(t, mesuree), sansEspaces = s => s.replace(/\s/g, ' ');
  assert.match(sansEspaces(carte.tete),
    /sur environ 85 \$ projetés, plus 15 % du forfait pris hors de ce PC\. Semaine entière/);
  assert.deepEqual([carte.largeurs, carte.chiffre], [[30, 15], '45 %']);
  // 45 % en 36 h : 100 % en 80 h, soit lundi 21 à 16:30 UTC, 17:30 à Paris
  assert.match(carte.pastille, /plafond atteint lundi 21 décembre vers 18 h/);
  assert.match(sansEspaces(lireCarte(t, { ...mesuree, langue: 'en' }).tete),
    /out of about \$85 projected, plus 15% of the plan used off this PC\. Whole week/);
  const passe = { consomme: 196, maintenant: '2026-12-20T06:30:00Z', serveurLocal: true };
  assert.equal(lireCarte(t, passe).pastille,
    'Au rythme actuel : plafond sans doute déjà atteint, cliquez sur Actualiser');
  assert.equal(lireCarte(t, { ...passe, langue: 'en' }).pastille,
    'At this pace: cap probably already reached, click Refresh');
});

test('rythme : données lues il y a plus d\'une heure, plafond passé, ou prévision impossible', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const apres = lireCarte(t, { consomme: 78, maintenant: '2026-12-20T06:30:00Z' });
  assert.match(apres.texte, /^50 % de la semaine écoulée, à l'heure des données\. Remise .+, dans 3 j 2 h\.$/);
  const passe = lireCarte(t, { consomme: 196, maintenant: '2026-12-20T06:30:00Z' });
  assert.equal(passe.pastille, 'Au rythme actuel : plafond sans doute déjà atteint', 'aucun bouton Actualiser ici');
  // Plafond inconnu : la remise à zéro reste, sans trait ni pastille
  const sans = lireCarte(t, { consomme: 78, plafond: null, sortie: null });
  assert.deepEqual([sans.texte, sans.barre, sans.pastille],
    ['Remise à zéro mercredi 23 décembre à 9:30, dans 3 j 12 h.', false, undefined]);
  // Premier jour, 23 h 30 sur 168 : le trait et sa phrase, sans prévision
  const debut = lireCarte(t, { consomme: 78, lu: '2026-12-17T08:00:00Z', maintenant: '2026-12-17T08:00:00Z' });
  assert.match(debut.texte, /^14 % de la semaine écoulée\. Remise .+, dans 6 j\.$/);
  assert.deepEqual([Math.round(parseFloat(debut.repere)), debut.pastille], [14, undefined]);
  // Plafond connu, mais données trop vieilles, ou plafond déjà atteint : la jauge seule
  for (const [cas, attendu] of [
    [{ consomme: 78, maintenant: '2026-12-23T08:10:00Z' }, '20 min'],
    [{ consomme: 200, etat: 'atteint' }, '3 j 12 h'],
  ]) {
    const carte = lireCarte(t, cas);
    assert.deepEqual([carte.texte, carte.barre, carte.repere, carte.pastille],
      [`Remise à zéro mercredi 23 décembre à 9:30, dans ${attendu}.`, true, undefined, undefined]);
  }
  assert.equal(lireCarte(t, { consomme: 78, maintenant: '2026-12-23T08:30:00Z' }).texte, undefined, 'semaine finie');
});
