// Réglages du plugin et commandes de /sonar. Rien n'y est propre à un abonnement ou à une personne : seuils, langue,
// segments et branches viennent de la config.

const ALIAS = { bandeau: 'banner', masquer: 'hide', afficher: 'show' };
// Pas de contexte : Claude Code l'affiche déjà (comme le % des 5 h). « context » dans l'option est ignoré.
export const SEGMENTS = ['quotas', 'cache', 'repo', 'cost'];
// `depot` et `cout` : noms internes jusqu'à la 0.12.0, acceptés dans l'option.
const ALIAS_SEGMENTS = { quota: 'quotas', limits: 'quotas', git: 'repo', depot: 'repo', cout: 'cost' };

export const DEFAULTS = {
  language: 'en',
  clock: '24h',
  pace: { warn: 5, alert: 15 },
  quota: { warn: 70, alert: 90 },
  segments: SEGMENTS,
  branches: ['main', 'master'],
  banner: false,
  // Journal des relevés de quota : null = désactivé, sinon l'option quotaLogPath telle quelle (vide = chemin par défaut).
  log: null,
};

const toList = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : [])
  .map((x) => x.trim().toLowerCase()).filter(Boolean);
// Défaut champ par champ, puis la paire doit rester cohérente (0 ≤ warn ≤ alert ≤ max), sinon défaut complet.
const pair = (a, b, fallback, max = 100) => {
  const x = Number.isFinite(a) ? a : fallback.warn;
  const y = Number.isFinite(b) ? b : fallback.alert;
  return x >= 0 && y <= max && x <= y ? { warn: x, alert: y } : fallback;
};

// Langue POSIX (LC_ALL, LC_MESSAGES, puis LANG ; ex. « fr_FR.UTF-8 ») → « fr-FR » ; '' si rien, ou C / POSIX (pas de langue).
// Sous Linux, Intl du moteur répond en-US quelle que soit LANG (mesuré le 05/11 sous Ubuntu) : voir hostLanguage.
export function systemLocale(lcAll, lcMessages, lang) {
  const v = [lcAll, lcMessages, lang].map((x) => String(x ?? '').trim()).find(Boolean) ?? '';
  const m = /^([a-z]{2,3})(?:_([a-z]{2}|\d{3}))?(?:[.@]|$)/i.exec(v);
  if (!m) return '';
  return m[2] ? `${m[1].toLowerCase()}-${m[2].toUpperCase()}` : m[1].toLowerCase();
}

// La langue retenue : celle d'Intl, sauf s'il ne répond rien ou seulement en-US (sa valeur par défaut, celle de Linux) ;
// alors celle du système si elle est posée. Un Windows en français garde fr-FR même si un terminal a hérité de LANG.
export const hostLanguage = (intl, system) => (system && (!intl || /^en-us$/i.test(intl)) ? system : intl ?? '');

// Options du plugin (userConfig) → config complète ; une valeur invalide reprend son défaut.
// `hostLocale` : la langue de l'environnement (ex. « fr-FR »), utilisée quand language = auto.
export function readConfig(options = {}, hostLocale = '') {
  const o = options ?? {};
  const auto = String(hostLocale).toLowerCase().startsWith('fr') ? 'fr' : 'en';
  const language = ['fr', 'en'].includes(o.language) ? o.language : auto;
  // Horloge sur 12 h seulement là où c'est l'usage (anglais des États-Unis) ; 24 h partout ailleurs.
  const clock = ['24h', '12h'].includes(o.clock) ? o.clock : language === 'en' && /^en-us/i.test(String(hostLocale)) ? '12h' : '24h';
  const segs = toList(o.segments).map((x) => ALIAS_SEGMENTS[x] ?? x).filter((x) => SEGMENTS.includes(x));
  const branches = o.protectedBranches === undefined ? DEFAULTS.branches : toList(o.protectedBranches);
  return {
    language,
    clock,
    pace: pair(o.paceWarn, o.paceAlert, DEFAULTS.pace),
    quota: pair(o.quotaWarn, o.quotaAlert, DEFAULTS.quota),
    segments: o.segments === undefined || segs.length === 0 ? SEGMENTS : segs,
    branches,
    // Option `banner` (0.8.0). L'ancienne `placement` (d'avant la 0.8.0) n'est plus lue depuis la 0.9.0.
    banner: o.banner === true,
    log: o.quotaLog === true ? String(o.quotaLogPath ?? '') : null,
  };
}

// Arguments de `/sonar` (français ou anglais) : « bandeau [on|off] », « ttl [5m|1h|auto] », masquer/afficher, ou rien (aide).
export function parseCommand(args) {
  const words = String(args ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).map((m) => ALIAS[m] ?? m);
  if (words.length === 0) return { help: true };
  if (words[0] === 'banner' && (words.length === 1 || (words.length === 2 && ['on', 'off'].includes(words[1])))) return { banner: words[1] !== 'off' };
  if (words[0] === 'ttl' && words.length === 1) return { showTtl: true };
  if (words[0] === 'ttl' && words.length === 2 && ['5m', '1h', 'auto'].includes(words[1])) return { ttl: words[1] };
  if (words.length === 1 && (words[0] === 'hide' || words[0] === 'show')) return { hidden: words[0] === 'hide' };
  return { error: String(args ?? '').trim() };
}
