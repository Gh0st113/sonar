// Quotas : rythme d'une fenêtre, et relevé gardé d'une session à l'autre.
import { DEFAULTS } from './config.mjs';
import { H, isNumber } from './format.mjs';
import { LOG_WINDOWS } from './quota-log.mjs';

// Fenêtres connues : leur durée permet de calculer le rythme. Un autre quota (ex. `spend_limit` d'une passerelle)
// s'affiche quand même, avec les seuils absolus seulement.
const WINDOW_MS = { five_hour: 5 * H, seven_day: 7 * 24 * H };
const QUOTA_ORDER = ['five_hour', 'seven_day'];

export const sortedQuotas = (quotas) => [...(quotas ?? [])].filter((q) => q && typeof q.kind === 'string')
  .sort((a, b) => (QUOTA_ORDER.indexOf(a.kind) + 1 || 99) - (QUOTA_ORDER.indexOf(b.kind) + 1 || 99));

// Au début d'une fenêtre, le moindre usage paraît « en avance » : on accorde d'office
// une part minimale de la fenêtre (1 h sur 5 h, 1 jour sur 7 j).
const GRACE = { five_hour: 0.2, seven_day: 1 / 7 };

// Rythme d'un quota : compare l'usage à la part de fenêtre écoulée.
// undefined : quota illisible. `wasReset` : la remise à zéro est passée, le nouveau chiffre arrivera à la prochaine réponse.
// `part` : part de la fenêtre écoulée (0 à 1) ; `ahead` : points d'usage au-delà du rythme régulier (grâce comprise).
export function pace(q, now, cfg = DEFAULTS) {
  if (!q || !isNumber(q.percentUsed)) return undefined;
  const duration = Object.hasOwn(WINDOW_MS, q.kind) ? WINDOW_MS[q.kind] : undefined;
  const used = Math.max(0, q.percentUsed);
  const reset = q.resetsAt ? Date.parse(q.resetsAt) : NaN;
  const o = { kind: q.kind, used };
  if (isNumber(reset) && reset <= now) return { ...o, wasReset: true, level: 'ok' };
  if (isNumber(reset)) o.reset = reset;
  if (duration && isNumber(reset)) {
    const f = Math.min(1, Math.max(0, 1 - (reset - now) / duration));
    o.part = f;
    o.expected = 100 * Math.max(f, GRACE[q.kind] ?? 0);
    const days = (reset - now) / (24 * H);
    // Sous un jour, un budget « par jour » n'a plus de sens : on montre ce qui reste.
    if (duration > 24 * H && used < 100) {
      if (days >= 1) o.perDay = (100 - used) / days;
      else o.left = 100 - used;
    }
  }
  o.exhausted = used >= 100;
  if (o.expected !== undefined) o.ahead = used - o.expected;
  const ahead = o.ahead ?? 0;
  o.level = used >= cfg.quota.alert || ahead > cfg.pace.alert ? 'alert'
    : ahead > cfg.pace.warn || used >= cfg.quota.warn ? 'warn' : 'ok';
  return o;
}

// ——— Dernier relevé gardé (store du plugin, clé « releve » ; issue #33) ———
// Le moteur ne donne les quotas qu'après la 1re réponse de la session : une session neuve n'en aurait aucun. Le mod garde
// le dernier relevé vif (forme de `takeReading`, plus `compte` quand l'appli le donne) et le ressort comme minimum : dans une
// fenêtre, le % ne fait que monter jusqu'à sa remise. Seulement les fenêtres pas encore remises ; rien si le relevé
// vient d'un autre compte, est daté dans le futur (horloge reculée) ou est illisible. Sans limite d'âge : l'âge s'affiche.
export function keptQuotas(r, now, account) {
  if (!r || typeof r !== 'object') return [];
  const ts = Date.parse(String(r.ts ?? ''));
  if (!isNumber(ts) || ts > now) return [];
  if (account && r.compte && account !== r.compte) return [];
  return LOG_WINDOWS.flatMap((kind) => {
    const f = r[kind];
    const end = Date.parse(String(f?.resets_at ?? ''));
    return f && isNumber(f.pct) && isNumber(end) && end > now ? [{ kind, percentUsed: f.pct, resetsAt: f.resets_at, keptAt: ts }] : [];
  });
}

// Session chaude mais silencieuse (issue #35) : ses quotas vifs datent de sa dernière réponse (`at`), alors qu'une
// autre session a pu garder un relevé plus récent du même compte. Fenêtre par fenêtre, ce relevé remplace la valeur vive
// s'il est strictement plus récent et que sa fenêtre court encore (mêmes contrôles que keptQuotas). Il est exact à son
// heure : pas de « ≥ », seulement l'heure de lecture (`readAt`), qui donne l'âge. Les autres quotas restent vifs.
// Sans `at` (quotas repris au démarrage, datés de la dernière réponse de la session, heure inconnue) : tout relevé valide
// l'emporte, la valeur vive n'a pas d'âge. Jamais un relevé d'une fenêtre plus ancienne (remise avant celle de la vive).
export function freshQuotas(live, at, r, now, account) {
  const date = isNumber(at);
  const dated = date ? live.map((q) => ({ ...q, readAt: at })) : live;
  const ts = Date.parse(String(r?.ts ?? ''));
  if (date && !(ts > at)) return dated;
  const newer = new Map(keptQuotas(r, now, account).map(({ keptAt, ...q }) => [q.kind, { ...q, readAt: keptAt }]));
  return dated.map((q) => {
    const n = newer.get(q.kind);
    const liveEnd = Date.parse(String(q.resetsAt ?? ''));
    // Deux fenêtres d'un même type sont espacées d'au moins 5 h : 1 h de marge absorbe un écart de lecture.
    if (!n || Date.parse(n.resetsAt) < liveEnd - H) return q;
    // Même fenêtre : le % ne fait que monter, un relevé plus bas n'est pas plus frais (vive sans heure, relevé d'avant).
    // Remise vive inconnue : rien ne dit que c'est la même fenêtre, le relevé (plus récent) l'emporte.
    const same = isNumber(liveEnd) && !(Date.parse(n.resetsAt) > liveEnd + H);
    return same && n.percentUsed < q.percentUsed ? q : n;
  });
}
