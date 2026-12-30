// Couleurs de page/theme.css : lisibilité des textes en thème clair, et teintes des modèles, dans chaque vue, assez
// éloignées pour un daltonien. Calculé, parce que l'œil de l'auteur ne peut pas le voir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAMILLES_CLAUDE, TEINTES_ANTIGRAVITY, TEINTES_CLAUDE } from '../../plugin/dashboard/page/modeles.js';

const css = readFileSync(
  new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8',
).replaceAll('\r\n', '\n');

// Variables du premier bloc ouvert par `selecteur` à partir de `depuis`
function variables(selecteur, depuis = 0) {
  const debut = css.indexOf(`${selecteur} {`, depuis);
  assert.ok(debut >= 0, `bloc introuvable : ${selecteur}`);
  const bloc = css.slice(debut, css.indexOf('}', debut));
  return Object.fromEntries([...bloc.matchAll(/(--[\w-]+): ([^;]+);/g)].map(([, nom, valeur]) => [nom, valeur]));
}

const CLAIR = variables(':root');
const SOMBRE = variables(':root[data-theme="dark"]');
const CLAUDE = { clair: CLAIR, sombre: SOMBRE };
const VUES = {
  clair: { ...CLAIR, ...variables('\n.cc.cc-source-antigravity') },
  sombre: { ...SOMBRE, ...variables(':root[data-theme="dark"] .cc.cc-source-antigravity') },
};

const composantes = hexa => [1, 3, 5].map(i => parseInt(hexa.slice(i, i + 2), 16) / 255);
const versLineaire = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const produit = (matrice, v) => matrice.map(ligne => ligne.reduce((somme, k, i) => somme + k * v[i], 0));

// Contraste WCAG entre deux couleurs données en composantes sRGB
function contraste(a, b) {
  const [clair, fonce] = [a, b]
    .map(c => produit([[0.2126, 0.7152, 0.0722]], c.map(versLineaire))[0])
    .sort((x, y) => y - x);
  return (clair + 0.05) / (fonce + 0.05);
}

// Couleur translucide `rgba(…)` posée sur un fond opaque
function poser(rgba, fond) {
  const [r, v, b, opacite] = rgba.match(/[\d.]+/g).map(Number);
  return [r, v, b].map((c, i) => (c / 255) * opacite + composantes(fond)[i] * (1 - opacite));
}

// Vision sans rouge, sans vert, sans bleu : matrices de Machado, Oliveira et Fernandes (2009), sévérité 1
const VISIONS = {
  normale: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'sans rouge': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  'sans vert': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  'sans bleu': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const VERS_CONES = [
  [0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const VERS_OKLAB = [
  [0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

// Position dans OKLab (×100), où la distance suit à peu près la différence perçue
function oklab(hexa, vision) {
  const vue = produit(VISIONS[vision], composantes(hexa).map(versLineaire)).map(c => Math.min(1, Math.max(0, c)));
  return produit(VERS_OKLAB, produit(VERS_CONES, vue).map(Math.cbrt)).map(c => c * 100);
}

test('thème clair : textes d\'accent et d\'alerte à 4,5 de contraste, sur leur fond pâle comme sur les boutons', () => {
  const fonds = ['--cc-sidebar-bg', '--cc-page-bg', '--color-panel'];
  for (const [vue, v] of [['Claude', CLAIR], ['Antigravity', VUES.clair]]) {
    for (const [texte, pale] of [['--cc-accent', '--cc-accent-soft'], ['--color-warn', '--color-warn-soft']]) {
      for (const fond of fonds) {
        const mesure = contraste(composantes(v[texte]), poser(v[pale], v[fond]));
        assert.ok(mesure >= 4.5, `${vue}, ${texte} sur ${fond} : ${mesure.toFixed(2)}`);
      }
    }
    for (const bouton of ['--cc-accent', '--cc-accent-hover']) {
      const mesure = contraste(composantes(v[bouton]), composantes(v['--cc-accent-fg']));
      assert.ok(mesure >= 4.5, `${vue}, bouton ${bouton} : ${mesure.toFixed(2)}`);
    }
  }
});

const distance = (a, b) => Math.hypot(...a.map((c, i) => c - b[i]));

function verifierTeintes(vue, teintes) {
  for (const [theme, v] of Object.entries(vue)) {
    for (const vision of Object.keys(VISIONS)) {
      // Le gris réunit les modèles sans teinte : seuil plus bas, leur symbole et leur nom les séparent aussi
      const [entreModeles, avecGris] = vision === 'normale' ? [15, 10] : [8, 6];
      const gris = oklab(v['--cc-vue-neutre'], vision);
      const points = teintes.map(t => oklab(v[t], vision));
      points.forEach((a, i) => {
        const ici = `${theme}, vision ${vision}, ${teintes[i]}`;
        const auGris = distance(a, gris);
        assert.ok(auGris >= avecGris, `${ici} et le gris neutre : ${auGris.toFixed(1)}`);
        for (let k = i + 1; k < points.length; k++) {
          const ecart = distance(a, points[k]);
          assert.ok(ecart >= entreModeles, `${ici} et ${teintes[k]} : ${ecart.toFixed(1)}`);
        }
      });
    }
  }
}
test('vue Claude : modèles distincts deux à deux et du gris neutre, aussi pour un daltonien', () => {
  verifierTeintes(CLAUDE, TEINTES_CLAUDE);
});
test('vue Antigravity : modèles distincts deux à deux et du gris neutre, aussi pour un daltonien', () => {
  verifierTeintes(VUES, TEINTES_ANTIGRAVITY);
});

test('entre les vues : une teinte propre à Antigravity ne reprend pas celle d\'un modèle de Claude Code', () => {
  // Opus et Sonnet sont partagés exprès. Carbon est noir par choix, près du plus ancien Opus : jamais affichés ensemble
  const propres = TEINTES_ANTIGRAVITY.filter(t => t.startsWith('--cc-vue-') && t !== '--cc-vue-f0');
  assert.equal(propres.length, 6);
  for (const [theme, v] of Object.entries(VUES)) {
    for (const teinte of propres) {
      for (const autre of TEINTES_CLAUDE) {
        // Un peu moins que dans une même vue (15) : ces couleurs ne sont jamais côte à côte
        const ecart = distance(oklab(v[teinte], 'normale'), oklab(CLAUDE[theme][autre], 'normale'));
        assert.ok(ecart >= 14, `${theme}, ${teinte} et ${autre} : ${ecart.toFixed(1)}`);
      }
    }
  }
});

test('chaque vue : mêmes couleurs en sombre choisi et en sombre du système', () => {
  const duSysteme = variables(':root:not([data-theme="light"]) .cc.cc-source-antigravity');
  assert.deepEqual(duSysteme, variables(':root[data-theme="dark"] .cc.cc-source-antigravity'));
  assert.deepEqual(variables(':root:not([data-theme="light"])'), SOMBRE);
});

test('vue Claude : intensité (chroma OKLab) strictement décroissante dans chaque famille dégradée', () => {
  const chroma = hexa => {
    const [, a, b] = oklab(hexa, 'normale');
    return Math.hypot(a, b);
  };
  const variableDe = cssVar => /^var\((--[\w-]+)\)$/.exec(cssVar)[1];
  for (const famille of FAMILLES_CLAUDE.filter(f => f.teintes.length > 1)) {
    const cles = famille.teintes.map(variableDe);
    for (const [theme, v] of Object.entries(CLAUDE)) {
      const chromas = cles.map(cle => chroma(v[cle]));
      for (let i = 0; i < chromas.length - 1; i++) {
        assert.ok(
          chromas[i] > chromas[i + 1],
          `${famille.nom}, ${theme} : ${cles[i]}=${chromas[i].toFixed(1)}`
            + ` <= ${cles[i + 1]}=${chromas[i + 1].toFixed(1)}`,
        );
      }
    }
  }
});

test('pastille verte : texte à 4,5 de contraste sur une carte, dans les deux thèmes', () => {
  for (const [theme, v] of Object.entries(CLAUDE)) {
    const mesure = contraste(composantes(v['--color-ok']), poser(v['--color-ok-soft'], v['--color-panel']));
    assert.ok(mesure >= 4.5, `${theme} : ${mesure.toFixed(2)}`);
  }
});
