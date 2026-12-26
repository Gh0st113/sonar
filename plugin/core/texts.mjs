/** All displayed texts, in French and English. */
const TEXTS = {
  fr: {
    names: { five_hour: 'Limite 5 h', seven_day: 'Semaine', spend_limit: 'Budget' },
    wasReset: 'remis à zéro', exhausted: 'épuisé',
    perDay: (p) => `${p} %/j`, left: (p) => `reste ${p} %`, resets: (e) => `reset ${e}`,
    ago: (n, days) => `il y a ${n} ${days ? 'j' : 'h'}`,
    cache: 'Cache', warm: 'chaud', cold: 'froid', otherModel: 'autre modèle', uncertain: 'incertain',
    reused: (p) => `${p} relu`, until: (h, atLeast) => `${atLeast ? 'au moins ' : ''}jusqu'à ${h}`,
    branch: 'branche', detached: 'HEAD détachée', detachedShort: 'détachée', changed: (n) => `${n} modifié${n > 1 ? 's' : ''}`,
    costLabel: 'coût', empty: 'Pas encore de mesure : elle arrive avec la prochaine réponse.',
    days: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'], decimal: ',',
    cost: (x) => `${x} $`,
    unknown: (a) => `argument inconnu : « ${a} »`,
    help: [
      '/sonar — ouvre le panneau de détail',
      '/sonar bandeau | bandeau off — ajoute ou retire le bandeau (quotas et cache) au-dessus de la saisie',
      '/sonar ttl | ttl 5m | 1h | auto — dit ou règle la durée de vie du cache (auto : déduite des réponses)',
      '/sonar masquer | afficher',
      'Seuils, langue, segments, branches : réglages du plugin (pluginConfigs["sonar@sonar-mods"] dans settings.json).',
    ].join('\n'),
    state: (banner, ttl, force) => `Sonar : pied${banner ? ' + bandeau' : ''}, durée du cache ${ttl ?? 'inconnue'}${force ? ' (forcée)' : ''}.`,
    bannerAdded: 'Bandeau affiché : quotas et cache au-dessus de la saisie, le reste au pied.',
    bannerRemoved: 'Bandeau retiré : le pied seul.',
    bannerClosed: 'Bandeau retiré. /sonar bandeau pour le rouvrir.',
    ttlAuto: 'Durée du cache : déduite des réponses.',
    ttlForced: (t) => `Durée du cache forcée : ${t}.`,
    ttlState: (t, force) => `Durée du cache : ${t ? `${t} (${force ? 'forcée' : 'détectée'})` : 'inconnue pour l\'instant'}. /sonar ttl 5m | 1h | auto pour la changer.`,
    nowHidden: 'Sonar masqué (/sonar afficher pour le remettre).',
    nowShown: 'Sonar affiché.',
    log: (c) => `Relevés de quota : ${c ?? 'dossier personnel introuvable, aucun relevé'}`,
  },
  en: {
    names: { five_hour: '5h limit', seven_day: 'Week', spend_limit: 'Budget' },
    wasReset: 'reset', exhausted: 'exhausted',
    perDay: (p) => `${p}%/d`, left: (p) => `${p}% left`, resets: (e) => `resets ${e}`,
    ago: (n, days) => `${n}${days ? 'd' : 'h'} ago`,
    cache: 'Cache', warm: 'warm', cold: 'cold', otherModel: 'other model', uncertain: 'uncertain',
    reused: (p) => `${p} reused`, until: (h, atLeast) => `${atLeast ? 'at least ' : ''}until ${h}`,
    branch: 'branch', detached: 'detached HEAD', detachedShort: 'detached', changed: (n) => `${n} modified`,
    costLabel: 'cost', empty: 'No reading yet: it comes with the next response.',
    days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], decimal: '.',
    cost: (x) => `$${x}`,
    unknown: (a) => `unknown argument: "${a}"`,
    help: [
      '/sonar — opens the detail pane',
      '/sonar banner | banner off — adds or removes the banner (limits and cache) above the prompt',
      '/sonar ttl | ttl 5m | 1h | auto — says or sets the prompt cache lifetime (auto: inferred from responses)',
      '/sonar hide | show',
      'Thresholds, language, segments, branches: plugin options (pluginConfigs["sonar@sonar-mods"] in settings.json).',
    ].join('\n'),
    state: (banner, ttl, force) => `Sonar: footer${banner ? ' + banner' : ''}, cache lifetime ${ttl ?? 'unknown'}${force ? ' (forced)' : ''}.`,
    bannerAdded: 'Banner shown: limits and cache above the prompt, the rest in the footer.',
    bannerRemoved: 'Banner removed: footer only.',
    bannerClosed: 'Banner removed. /sonar banner to bring it back.',
    ttlAuto: 'Cache lifetime: inferred from responses.',
    ttlForced: (t) => `Cache lifetime forced: ${t}.`,
    ttlState: (t, force) => `Cache lifetime: ${t ? `${t} (${force ? 'forced' : 'detected'})` : 'not known yet'}. /sonar ttl 5m | 1h | auto to change it.`,
    nowHidden: 'Sonar hidden (/sonar show to bring it back).',
    nowShown: 'Sonar shown.',
    log: (c) => `Usage limit log: ${c ?? 'home folder not found, nothing logged'}`,
  },
};
/**
 * All displayed texts of a language, English if unknown.
 * @param {string} language "fr" or "en"
 * @returns {object} the texts of the language
 */
export const textsFor = (language) => TEXTS[language] ?? TEXTS.en;
