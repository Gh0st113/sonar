// Ce qui s'affiche : les éléments du pied, du bandeau et du panneau, et leur repli en texte.
import { TTL, cacheState } from './cache.mjs';
import { DEFAULTS } from './config.mjs';
import { H, deadline, whole, isNumber, clockTime, formatCost, percentText, pct } from './format.mjs';
import { shortBranch } from './git.mjs';
import { sortedQuotas, pace } from './quotas.mjs';
import { textsFor } from './texts.mjs';

// Le pied est toujours là ; le bandeau (au-dessus de la saisie) s'ajoute sur demande (0.8.0 : plus d'emplacement unique,
// « indice » et « ligne » retirés). Bandeau actif : il prend quotas et cache, le pied garde coût et branche (FOOTER_KEYS).
export const FOOTER_KEYS = ['repo', 'cost'];

// Coût nul : inconnu plutôt que gratuit (session d'avant l'enregistrement du coût, rechargée à 0 par le moteur ;
// session neuve avant sa première réponse) : rien n'est affiché.
const isCostKnown = (x) => isNumber(x) && x > 0;

const isProtected = (repo, cfg) => Boolean(repo?.branch && cfg.branches.includes(repo.branch.toLowerCase()));
const quotaValue = (r, t, cfg) => (r.wasReset ? t.wasReset : r.exhausted ? t.exhausted : percentText(r.used, cfg));

// Pied (choix de l'utilisateur, 05/11) : court, dans cet ordre, séparés par « · » :
//   1. l'icône du cache collée au coût de la session : 🔥 chaud, ❄️ froid (orange), ❔ incertain (orange), puis le
//      montant (`🔥 2,40 $`) ; pas d'icône si l'état du cache est inconnu, pas de montant si le coût l'est ;
//      bandeau actif (`withoutCache`) : le cache est dans le bandeau, le pied n'a que le montant ;
//   2. la branche, raccourcie (shortBranch) : `⎇ master` ; orange sur une branche protégée ; rien hors dépôt,
//      ni sur le bureau (`withoutRepo`) : l'appli y montre déjà la branche.
// Les limites (5 h, semaine) n'y sont jamais : bandeau, panneau et /sonar.
// Chacun { key, label, value, level } ; l'étiquette peut être vide.
export const SEP_FOOTER = ' · ';
const ICONS = { warm: '🔥', cold: '❄️', uncertain: '❔' };
export function footerItems(d, now, cfg = DEFAULTS, { withoutCache = false, withoutRepo = false } = {}) {
  const t = textsFor(cfg.language);
  const isShown = (k) => cfg.segments.includes(k);
  const e = [];
  const c = isShown('cache') && !withoutCache ? cacheState(d.cache, d.ttlMs, now, d.model) : undefined;
  const icon = ICONS[c?.state];
  const cost = isShown('cost') && isCostKnown(d.cost) ? formatCost(d.cost, cfg) : undefined;
  if (icon) {
    e.push({ key: 'cache', label: '', value: [icon, cost].filter(Boolean).join(' '), level: c.state === 'cold' || c.state === 'uncertain' ? 'warn' : 'ok' });
  } else if (cost) {
    e.push({ key: 'cost', label: '', value: cost, level: 'ok' });
  }
  if (isShown('repo') && !withoutRepo && d.repo?.name) {
    const b = d.repo.detached ? t.detachedShort : shortBranch(d.repo.branch);
    if (b) e.push({ key: 'repo', label: '⎇', value: b, level: isProtected(d.repo, cfg) ? 'warn' : 'ok' });
  }
  return e;
}

// Bandeau et panneau : tout le détail, chacun { key, label, value, detail, level, part?, elapsed? }.
// `part` (0 à 1) remplit la jauge ; `elapsed` marque la part de fenêtre écoulée (le rythme régulier). Sans `part`, pas de jauge.
export function gauges(d, now, cfg = DEFAULTS) {
  const t = textsFor(cfg.language);
  const isShown = (k) => cfg.segments.includes(k);
  const j = [];
  if (isShown('quotas')) {
    for (const q of sortedQuotas(d.quotas)) {
      const r = pace(q, now, cfg);
      if (!r) continue;
      // Relevé gardé (keptQuotas) : un minimum, « ≥ 87 % », arrondi vers le bas (87,6 → ≥ 87) ; « épuisé » reste un mot.
      // Ni %/j, ni reste, ni ligne de temps (sa marge verte serait fausse) ; le niveau reste : au moins X % ou au moins
      // N points d'avance sont des alertes vraies. Âge à partir d'1 h, arrondi vers le bas (heures, puis jours) : celui
      // du relevé gardé, ou de la lecture d'une valeur exacte (`readAt`, session silencieuse ; issue #35).
      const kept = isNumber(q.keptAt);
      const readAt = kept ? q.keptAt : q.readAt;
      const roundDown = (x) => (x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x));
      const value = !kept ? quotaValue(r, t, cfg) : r.exhausted ? t.exhausted : `≥ ${percentText(roundDown(r.used), cfg)}`;
      const detail = [];
      // Fenêtre déjà remise : son âge ne dit rien.
      if (isNumber(readAt) && !r.wasReset && now - readAt >= H) {
        const h = Math.floor((now - readAt) / H);
        detail.push(h < 24 ? t.ago(h, false) : t.ago(Math.floor(h / 24), true));
      }
      if (!kept && r.perDay !== undefined) detail.push(t.perDay(pct(r.perDay, cfg)));
      if (!kept && r.left !== undefined) detail.push(t.left(pct(r.left, cfg)));
      if (r.reset !== undefined) detail.push(t.resets(deadline(r.reset, now, cfg)));
      j.push({
        key: r.kind, label: Object.hasOwn(t.names, r.kind) ? t.names[r.kind] : r.kind, value, detail: detail.join(', '),
        level: r.level, part: r.wasReset ? 0 : Math.min(1, r.used / 100), ...(kept ? { kept: true } : { elapsed: r.part }),
      });
    }
  }
  const c = isShown('cache') ? cacheState(d.cache, d.ttlMs, now, d.model) : undefined;
  if (c?.state === 'warm') {
    // La jauge du cache se vide à mesure que son expiration approche.
    const lifetime = isNumber(d.ttlMs) ? d.ttlMs : TTL['5m'];
    const detail = [c.hitRate !== undefined ? t.reused(percentText(whole(100 * c.hitRate), cfg)) : '', t.until(clockTime(c.expiresAt, cfg), c.atLeast)];
    j.push({ key: 'cache', label: t.cache, value: t.warm, detail: detail.filter(Boolean).join(', '), level: 'ok', part: Math.min(1, Math.max(0, (c.expiresAt - now) / lifetime)) });
  } else if (c?.state === 'uncertain') {
    j.push({ key: 'cache', label: t.cache, value: t.uncertain, detail: '', level: 'ok' });
  } else if (c?.state === 'cold') {
    j.push({ key: 'cache', label: t.cache, value: c.otherModel ? t.otherModel : t.cold, detail: '', level: 'warn', part: 0 });
  }
  if (isShown('repo') && d.repo?.name) {
    const b = d.repo.detached ? t.detached : d.repo.branch;
    const detail = [b ? d.repo.name : '', d.repo.changed ? t.changed(d.repo.changed) : ''];
    j.push({ key: 'repo', label: t.branch, value: b ?? d.repo.name, detail: detail.filter(Boolean).join(', '), level: isProtected(d.repo, cfg) ? 'warn' : 'ok' });
  }
  if (isShown('cost') && isCostKnown(d.cost)) j.push({ key: 'cost', label: t.costLabel, value: formatCost(d.cost, cfg), detail: '', level: 'ok' });
  return j;
}

// Repli texte (terminal, ligne d'état, réponse de /sonar) : « semaine 41 % (20 %/j, reset ven. 12:00) ».
// Une étiquette vide (l'icône du cache au pied) ne laisse pas d'espace devant.
// `SEP` : trois espaces entre deux éléments (bandeau au terminal, ligne de texte) ; le pied a le sien (SEP_FOOTER).
export const SEP = '   ';
const text = (el) => `${el.label ? `${el.label} ` : ''}${el.value}${el.detail ? ` (${el.detail})` : ''}`;
export const toText = (els, sep = SEP) => els.map(text).join(sep);
