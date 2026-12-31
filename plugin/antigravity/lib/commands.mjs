// Antigravity `/sonar` command parsing, help texts, refusals and settings changes.
import os from 'node:os';
import { parseCommand, readConfig } from '../../core/config.mjs';
import { readQuotaLogText, resolveAgyQuotaLogPath } from './quota-log.mjs';
import { detectHostLocale, loadUserConfig, saveUserConfig } from './store.mjs';
import { agyTexts } from './view.mjs';

/**
 * Extended /sonar command parser: supports 100% of Claude sonar EN/FR commands plus Antigravity extras.
 * @param {string | undefined} args raw command arguments
 * @returns {object} parsed command, with an error key when unknown
 */
export function parseAgyCommand(args) {
  const raw = String(args ?? '').trim();
  const base = parseCommand(raw);
  if (base.error === undefined) return base;
  const words = raw.toLowerCase().split(/\s+/).filter(Boolean);
  if ((words[0] === 'lang' || words[0] === 'language' || words[0] === 'langue') && words.length === 2 && ['auto', 'en', 'fr'].includes(words[1])) {
    return { language: words[1] };
  }
  if ((words[0] === 'clock' || words[0] === 'horloge') && words.length === 2 && ['auto', '12h', '24h'].includes(words[1])) {
    return { clock: words[1] };
  }
  if ((words[0] === 'log' || words[0] === 'journal') && words.length === 2 && ['on', 'off', 'true', 'false'].includes(words[1])) {
    return { quotaLog: words[1] === 'on' || words[1] === 'true' };
  }
  if (words.length === 1 && (words[0] === 'refresh' || words[0] === 'actualiser')) {
    return { refresh: true };
  }
  return base;
}

const AGY_HELP = {
  fr: [
    '/sonar — ouvre ou actualise le panneau Sonar',
    '/sonar tableau — met à jour et ouvre le tableau de bord complet dans le navigateur',
    "/sonar bandeau | bandeau off — active ou retire le bandeau dans la ligne d'état du CLI",
    '/sonar ttl | ttl 5m | 1h | auto — dit ou règle la durée de vie du cache (auto : déduite des réponses, sauf pour Gemini)',
    "/sonar masquer | afficher — masque ou affiche la ligne d'état du CLI",
    '/sonar lang auto|en|fr · /sonar clock auto|24h|12h',
    '/sonar journal on|off · /sonar actualiser',
    'Autres réglages (seuils, segments, branches) : bouton Réglages du panneau Sonar.',
  ].join('\n'),
  en: [
    '/sonar — open or refresh the Sonar panel',
    '/sonar dashboard — update and open the full usage dashboard in your browser',
    '/sonar banner | banner off — toggle the pace-gauge banner in the CLI status line',
    '/sonar ttl | ttl 5m | 1h | auto — say or set the prompt cache lifetime (auto: inferred from responses, except for Gemini)',
    '/sonar hide | show — hide or show the CLI status line',
    '/sonar lang auto|en|fr · /sonar clock auto|24h|12h',
    '/sonar log on|off · /sonar refresh',
    'Other options (thresholds, segments, branches): Settings button in the Sonar panel.',
  ].join('\n'),
};

/**
 * Localized refusal message for a rejected settings value, with an extra hint for quotaLogPath.
 * @param {string} name settings key that was refused
 * @param {string} dataDir sonar data directory, to read the language
 * @returns {string} refusal message in the configured language
 */
export function refusal(name, dataDir) {
  const fr = readConfig(loadUserConfig(dataDir), detectHostLocale()).language === 'fr';
  const hint = name === 'quotaLogPath' ? (fr
    ? ' : chemin absolu ou ~/…, terminé par .jsonl, pas le fichier d\'un autre programme'
    : ': absolute path or ~/…, ending in .jsonl, not another program\'s file') : '';
  return fr ? `Valeur refusée pour ${name}${hint}. Rien n'est changé.` : `Invalid value for ${name}${hint}. Nothing was changed.`;
}

/**
 * Parses and applies a /sonar command: saves settings changes and builds the reply message.
 * @param {string | undefined} argsStr raw command line, leading /sonar, /sonar:sonar or :sonar stripped
 * @param {string} dataDir sonar data directory
 * @param {string} [homeDir] home directory, for quota log path resolution
 * @returns {{ forceRefresh: boolean, openDashboard?: boolean, message?: string | Function }} outcome; message may be a function of the refreshed data
 */
export function applyCommand(argsStr, dataDir, homeDir = os.homedir()) {
  const raw = String(argsStr ?? '').trim().replace(/^(?:\/sonar(?::sonar)?|:sonar)(\s+|$)/i, '');
  if (!raw) return { forceRefresh: false };

  const curCfg = readConfig(loadUserConfig(dataDir), detectHostLocale());
  const txt = agyTexts(curCfg.language);
  const cmd = parseAgyCommand(raw);

  if (cmd.error !== undefined) {
    return { message: `${txt.unknown(cmd.error)}\n${AGY_HELP[curCfg.language] ?? AGY_HELP.en}`, forceRefresh: false };
  }
  if (cmd.help) return { forceRefresh: false };
  if (cmd.dashboard) return { forceRefresh: false, openDashboard: true };
  const [done, failed] = curCfg.language === 'fr' ? ['Mesures actualisées.', 'Quotas non actualisés :'] : ['Readings refreshed.', 'Limits not refreshed:'];
  if (cmd.refresh) return { forceRefresh: true, message: ({ usage }) => (usage?.error ? `${failed} ${usage.error}.` : done) };
  if (cmd.showTtl) return { forceRefresh: false, message: ({ view }) => view.ttlLine };
  if (cmd.banner !== undefined) {
    saveUserConfig({ banner: cmd.banner, hidden: false }, dataDir);
    return { message: cmd.banner ? txt.bannerAdded : txt.bannerRemoved, forceRefresh: false };
  }
  if (cmd.ttl) {
    if (cmd.ttl === 'auto') {
      saveUserConfig({ ttlForced: null }, dataDir);
      return { message: curCfg.language === 'fr' ? 'Durée du cache : déduite des réponses, sauf pour Gemini.' : 'Cache lifetime: inferred from responses, except for Gemini.', forceRefresh: false };
    }
    saveUserConfig({ ttlForced: cmd.ttl }, dataDir);
    return { message: txt.ttlForced(cmd.ttl), forceRefresh: false };
  }
  if (cmd.hidden !== undefined) {
    saveUserConfig({ hidden: Boolean(cmd.hidden) }, dataDir);
    return { message: cmd.hidden ? txt.nowHidden : txt.nowShown, forceRefresh: false };
  }
  if (cmd.language || cmd.clock) {
    saveUserConfig(cmd, dataDir);
    // In the language now in use, which this command may just have changed.
    const fr = readConfig(loadUserConfig(dataDir), detectHostLocale()).language === 'fr';
    const value = { auto: fr ? 'automatique' : 'automatic', fr: 'français', en: 'English' }[cmd.language ?? cmd.clock] ?? cmd.clock;
    const name = cmd.language ? (fr ? 'Langue :' : 'Language:') : (fr ? 'Horloge :' : 'Clock:');
    return { message: `${name} ${value}.`, forceRefresh: false };
  }
  if (cmd.quotaLog !== undefined) {
    if (cmd.quotaLog && readQuotaLogText(resolveAgyQuotaLogPath(loadUserConfig(dataDir).quotaLogPath, homeDir, dataDir)) === undefined) {
      return { message: refusal('quotaLogPath', dataDir), forceRefresh: false };
    }
    saveUserConfig({ quotaLog: cmd.quotaLog }, dataDir);
    return {
      message: curCfg.language === 'fr'
        ? (cmd.quotaLog ? 'Journal des quotas activé.' : 'Journal des quotas désactivé.')
        : (cmd.quotaLog ? 'Usage limit log enabled.' : 'Usage limit log disabled.'),
      forceRefresh: false,
    };
  }
  return { forceRefresh: false };
}
