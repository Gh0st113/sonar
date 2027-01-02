// Display labels derived from exported table codes: the single place that builds these phrases.
// Pure ESM module (no DOM or window) imported directly by the page and by labels tests.
// The language (labels.lang, key of LANGUAGES) and its formats (labels.formats) are set by the page.
// Adding a language: an entry in PHRASES (same keys as fr), one in LANGUAGES and every key in GLOSSARY.
// Fallback: an older table (statut field, French labels) is displayed as-is.

/**
 * Ending of the "against ..." phrase, identical in both languages (the sign and "%" are already formatted).
 * @param {string | null | undefined} delta formatted percentage delta
 * @returns {string[]} single-element chunk ending the summary phrase
 */
const endDelta = delta => [delta ? ` (${delta}).` : '.'];

/**
 * Formats a duration: "2 d 11 h" above one day, "5 h" below, "20 min" under one hour.
 * @param {number} ms duration in milliseconds
 * @param {string} dayUnit localized day unit ("j" or "d")
 * @returns {string} formatted duration
 */
function formatDuration(ms, dayUnit) {
  const minutes = Math.max(1, Math.floor(ms / 6e4)), hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} min`;
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} ${dayUnit}${hours % 24 ? ` ${hours % 24} h` : ''}`;
}

export const PHRASES = {
  fr: {
    types: {
      cacheRead: 'Lecture du cache',
      cacheWrite: 'Écriture en cache',
      output: 'Sortie (réponses + réflexion)',
      input: 'Entrée neuve',
    },
    buckets: {
      '0-50k': 'moins de 50k',
      '50-100k': '50k à 100k',
      '100-150k': '100k à 150k',
      '150-250k': '150k à 250k',
      '250k+': 'plus de 250k',
    },
    causes: {
      compactage: 'après un compactage (résumé écrit)',
      pause: 'après une pause (cache expiré)',
      modele: 'changement de modèle',
      outils: 'consignes ou outils changés',
      autre: 'autre cause',
    },
    threads: {
      principal: 'conversation principale',
      sousAgent: 'sous-agents',
    },
    ofWhich: h => `, dont ${h} pts hors de ce PC`,
    rangeNote: (min, max, uncertain) => {
      const prefix = uncertain ? 'incertain : ' : '';
      return ` ; plafond ${prefix}entre ${min} et ${max ?? '?'}`;
    },
    reached: n => `atteint${n}`,
    full: n => `atteint (relevé à 100 %${n})`,
    exceeded: (inProgress, pct, n) => {
      const state = inProgress ? 'en cours' : 'pas atteint';
      return `${state} (projection à ${pct} % dépassée${n})`;
    },
    projected: (pct, n) => `projeté (${pct} %${n})`,
    inProgress: (pct, n) => (pct == null ? 'en cours' : `en cours (${pct} %${n})`),
    notReached: (pct, projected100, n) => {
      if (pct == null) return 'pas atteint';
      const proj = projected100 ? ', 100 % projeté' : '';
      return `pas atteint (fini à ${pct} %${proj}${n})`;
    },
    reset: noteText => `reset utilisé (${noteText})`,
    unknown: state => `état inconnu (${state})`,
    cut: (first, since) => (
      ` ; coupée par un reset le ${first} (segment retenu : depuis le ${since})`
    ),
    indicative: (from, to) => ` ; plafond indicatif : mêle deux forfaits (${from} → ${to})`,
    promo: m => (m == null ? 'plafond indicatif : promo partielle' : `promo ×${m}`),
    append: text => ` ; ${text}`,
    range: (min, max) => `${min} à ${max ?? '?'}`,
    resetOn: date => `↺ reset le ${date}`,
    counters: n => `${n} compteurs`,
    // Part of a week between two resets; missing start or end means start or end of the week
    part: (start, end, inProgress) => {
      if (!start) return `avant le reset du ${end}`;
      if (end) return `du ${start} au ${end}`;
      return `${inProgress ? 'depuis' : 'après'} le reset du ${start}`;
    },
    // Status badge in the weekly cap table: a few words, details are in the expanded row
    badge: {
      reached: 'atteint', notMeasurable: 'non mesurable', noReading: 'sans relevé', inProgress: 'en cours',
      reset: 'reset', at: pct => `à ${pct} %`, ended: pct => `fini à ${pct} %`,
    },
    date: iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`,
    fiveReached: 'atteint',
    fiveProjected: pct => `projeté (${pct} %)`,
    // In French, plural starts at 2: "0 jeton"
    tokens: n => (n < 2 ? 'jeton' : 'jetons'),
    lostTokens: n => (n < 2 ? 'jeton perdu' : 'jetons perdus'),
    outputTokens: n => (n < 2 ? 'jeton de sortie' : 'jetons de sortie'),
    // Shared page (#130, #152). summary: [text, bold] chunks; slot: 0 = night, 6 h each; plurals on n
    view: {
      summary: ({ start, end, oneDay, n, total, prev, delta, model }) => [
        ...(model ? [[model, true], [oneDay ? ', le ' : ', du ']] : [[oneDay ? 'Le ' : 'Du ']]),
        [start, true], ...(oneDay ? [] : [[' au '], [end, true]]), [' : '], [total, true],
        ...(prev === null ? [['.']] : [
          [', contre '], [prev, true], [oneDay ? ' la veille' : ` les ${n} jours d'avant`],
          endDelta(delta),
        ]),
      ],
      age: minutes => {
        if (minutes < 1) return 'Données à jour à l\'instant';
        return `Données à jour il y a ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`}`;
      },
      staleAge: (date, hasButton) => `Données du ${date}${hasButton ? ' : cliquez sur Actualiser' : ''}`,
      lastDay: date => `Dernier jour actif, ${date} : `,
      perMillion: value => `${value} par million`,
      perSession: value => `${value} par session`,
      allModels: value => `tous modèles : ${value}`,
      subagents: (n, text) => (n ? `${text} avec sous-agents` : 'aucune avec sous-agents'),
      activeDays: (n, text, total) => `${text} jour${n > 1 ? 's' : ''} actif${n > 1 ? 's' : ''} sur ${total}`,
      hours: (start, end) => `${start} h à ${end} h`,
      slotRange: (start, end) => `${start} h – ${end} h`,
      axisHour: h => `${String(h).padStart(2, '0')}h`,
      averageDay: day => `Un ${day} moyen`,
      slots: (inTokens, timeZone) => (
        `${inTokens ? 'Jetons' : 'Coût'} des réponses par tranche de deux heures (fuseau ${timeZone}).`
      ),
      busiest: (slot, share) => {
        const name = ['la nuit', 'le matin', 'l\'après-midi', 'le soir'][slot];
        return `Moment le plus chargé : ${name}, ${share} de la période.`;
      },
      weeklyPeak: (day, start, end) => `Créneau moyen record : ${day}, ${start} h à ${end} h.`,
      hoursColumnCount: (grain, n, text) => ({
        jours: `${text} jour${n > 1 ? 's' : ''}`,
        semaines: `${text} semaine${n > 1 ? 's' : ''}`,
        mois: `${text} mois`,
      }[grain]),
      hoursWindow: (span, scrollable) => (scrollable ? `Fenêtre active : ${span}` : span),
      hoursOverview: (count, span) => `Vue d’ensemble · ${count} (${span})`,
      missingHours: hasButton => (
        'Données par heure absentes de cet export : '
        + (hasButton
          ? 'cliquez sur Actualiser ou lancez conso-tokens update.'
          : 'lancez /sonar tableau ou conso-tokens update.')
      ),
      compactionTokens: text => ` (${text} jetons)`,
      trendsTitle: (grain, inTokens, withPlan) => {
        const week = withPlan ? 'semaine de forfait' : 'semaine';
        return `${inTokens ? 'Jetons' : 'Coût'} par ${{ jours: 'jour', semaines: week, mois: 'mois' }[grain]}`;
      },
      trendsSubtitle: (grain, withPlan, timeZone) => ({
        jours: `Jours du calendrier, fuseau ${timeZone}.`,
        semaines: `${withPlan ? 'D\'une remise à zéro à la suivante' : 'Du lundi au dimanche'}. Chaque semaine`
          + ' est entière, même au bord de la période ; la barre au contour pointillé est la semaine en cours.',
        mois: `Mois du calendrier, fuseau ${timeZone}, entiers même au bord de la période ; la barre au contour`
          + ' pointillé est le mois en cours.',
      }[grain]),
      familyShare: (family, share, inTokens) => (
        `${family}, toutes versions : ${share} ${inTokens ? 'des jetons' : 'du coût'}`
      ),
      noPlanTitle: 'Semaine de forfait',
      planTitle: (inProgress, day, resetOn) => {
        if (!inProgress) return `Dernière semaine de forfait connue, du ${day}`;
        return `Semaine de forfait en cours, depuis le ${resetOn ? `reset du ${resetOn}` : day}`;
      },
      plan: ({ used, cap, credits, ref, reached, cut, offPC, prev, since }) => {
        const exclCredits = credits ? `, hors Fable sur crédits (${credits})` : '';
        if (since) {
          const beforeReset = ` (plafond ${since.reached ? 'mesuré' : 'projeté'} avant le reset)`;
          const origin = since.measuredBefore ? beforeReset : ' projetés';
          let outOf = since.cap ? `, sur environ ${since.cap}${origin}` : ', plafond pas encore estimé';
          if (since.reached && !since.measuredBefore) outOf = ', plafond atteint';
          if (offPC) outOf += `, plus ${offPC} du forfait pris hors de ce PC`;
          return `${since.used} depuis le reset${outOf}. `
            + `Semaine entière (depuis le ${since.weekStart}) : ${used}${exclCredits}.`;
        }
        let text = used;
        if (reached) text += ', plafond atteint';
        else if (cap) text += ` sur environ ${cap} projetés`;
        else if (!cut) text += ', plafond pas encore estimé';
        if (cap && ref) text += ` (d'après la semaine du ${ref})`;
        if (cut) text += ', semaine coupée par un reset';
        if (offPC) text += `, plus ${offPC} du forfait pris hors de ce PC`;
        text += exclCredits;
        if (prev) text += `, contre ${prev} la semaine précédente`;
        return `${text}.`;
      },
      pace: {
        duration: ms => formatDuration(ms, 'j'),
        elapsed: (pct, sinceReset, shifted) => (
          (sinceReset ? `Depuis le reset, ${pct} du temps est passé` : `${pct} de la semaine écoulée`)
          + `${shifted ? ', à l\'heure des données' : ''}.`
        ),
        reset: date => `Remise à zéro ${date}, dans `,
        forecast: pct => `Au rythme actuel : environ ${pct} à la remise à zéro`,
        cap: (day, time, early) => (
          `Au rythme actuel : plafond atteint ${day} vers ${time}, ${early} trop tôt`
        ),
        exceeded: hasButton => (
          `Au rythme actuel : plafond sans doute déjà atteint${hasButton ? ', cliquez sur Actualiser' : ''}`
        ),
      },
      quota: {
        thirdParty: 'Claude et GPT',
        // Reset spotted via a reading: its exact time is unknown, hence "vu le"
        title: (name, { day, notStarted, sinceReset, resetSeenOn } = {}) => {
          if (notStarted) return `Semaine ${name} pas encore commencée`;
          if (resetSeenOn) return `Semaine ${name} en cours, depuis le reset vu le ${resetSeenOn}`;
          if (sinceReset) return `Semaine ${name} en cours, depuis un reset à l'heure inconnue`;
          return day ? `Semaine ${name} en cours, depuis le ${day}` : `Semaine ${name}`;
        },
        reading: ({ age, reached, notStarted }) => (
          `${reached ? 'Quota atteint. ' : ''}${notStarted ? 'Elle démarrera à la première utilisation. ' : ''}`
          + `Pourcentage officiel, relevé il y a ${formatDuration(age, 'j')}.`
        ),
        ended: date => `Remis à zéro ${date}. Pas de nouveau relevé depuis.`,
        none: 'Aucun relevé. Le pourcentage officiel vient du plugin sonar pour Antigravity.',
        oldExport: hasButton => (
          'Cet export vient d\'une version précédente. '
          + (hasButton
            ? 'Cliquez sur Actualiser ou lancez conso-tokens update.'
            : 'Lancez /sonar tableau ou conso-tokens update.')
        ),
        summary: pct => `Claude et GPT : ${pct ?? 'inconnu'}`,
      },
      above150k: ' des réponses au-delà de 150k ',
      unknownContext: (n, text) => {
        const s = n > 1 ? 's' : '';
        return `${text} réponse${s} non comptée${s} ici : contexte non fourni.`;
      },
      missingContext: (n, text) => {
        const replies = n > 1 ? `ces ${text} réponses` : 'cette réponse';
        return `Taille inconnue : Antigravity n'a pas fourni le contexte de ${replies}.`;
      },
      unpricedTypes: (n, text) => (
        `Coût sans ${text} réponse${n > 1 ? 's' : ''} d'un modèle sans tarif, dont les jetons sont comptés.`
      ),
      goal: (reached, share) => `objectif (moins de ${share}) ${reached ? 'atteint' : 'pas atteint'}`,
    },
  },
  en: {
    types: {
      cacheRead: 'Cache read',
      cacheWrite: 'Cache write',
      output: 'Output (replies + reasoning)',
      input: 'Fresh input',
    },
    buckets: {
      '0-50k': 'under 50k',
      '50-100k': '50k to 100k',
      '100-150k': '100k to 150k',
      '150-250k': '150k to 250k',
      '250k+': 'over 250k',
    },
    causes: {
      compactage: 'after a compaction (summary written)',
      pause: 'after a pause (cache expired)',
      modele: 'model change',
      outils: 'instructions or tools changed',
      autre: 'other cause',
    },
    threads: {
      principal: 'main conversation',
      sousAgent: 'subagents',
    },
    ofWhich: h => `, of which ${h} pts off this PC`,
    rangeNote: (min, max, uncertain) => {
      const prefix = uncertain ? 'uncertain: ' : '';
      return `; cap ${prefix}between ${min} and ${max ?? '?'}`;
    },
    reached: n => `reached${n}`,
    full: n => `reached (100 % reading${n})`,
    exceeded: (inProgress, pct, n) => {
      const state = inProgress ? 'in progress' : 'not reached';
      return `${state} (projection of ${pct} % exceeded${n})`;
    },
    projected: (pct, n) => `projected (${pct} %${n})`,
    inProgress: (pct, n) => (pct == null ? 'in progress' : `in progress (${pct} %${n})`),
    notReached: (pct, projected100, n) => {
      if (pct == null) return 'not reached';
      const proj = projected100 ? ', 100 % projected' : '';
      return `not reached (ended at ${pct} %${proj}${n})`;
    },
    reset: noteText => `reset used (${noteText})`,
    unknown: state => `unknown state (${state})`,
    cut: (first, since) => (
      `; cut by a reset on ${first} (segment kept: from ${since})`
    ),
    indicative: (from, to) => `; indicative cap: mixes two plans (${from} → ${to})`,
    promo: m => (m == null ? 'indicative cap: partial promo' : `promo ×${m}`),
    append: text => `; ${text}`,
    range: (min, max) => `${min} to ${max ?? '?'}`,
    resetOn: date => `↺ reset on ${date}`,
    counters: n => `${n} counters`,
    part: (start, end, inProgress) => {
      if (!start) return `before the reset on ${end}`;
      if (end) return `from ${start} to ${end}`;
      return `${inProgress ? 'since' : 'after'} the reset on ${start}`;
    },
    badge: {
      reached: 'reached', notMeasurable: 'not measurable', noReading: 'no reading', inProgress: 'in progress',
      reset: 'reset', at: pct => `at ${pct} %`, ended: pct => `ended at ${pct} %`,
    },
    date: iso => `${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 16)}`,
    fiveReached: 'reached',
    fiveProjected: pct => `projected (${pct} %)`,
    tokens: n => (n === 1 ? 'token' : 'tokens'),
    lostTokens: n => (n === 1 ? 'token lost' : 'tokens lost'),
    outputTokens: n => (n === 1 ? 'output token' : 'output tokens'),
    view: {
      summary: ({ start, end, oneDay, n, total, prev, delta, model }) => [
        ...(model ? [[model, true], [oneDay ? ', on ' : ', from ']] : [[oneDay ? 'On ' : 'From ']]),
        [start, true], ...(oneDay ? [] : [[' to '], [end, true]]), [': '], [total, true],
        ...(prev === null ? [['.']] : [
          [', against '], [prev, true], [oneDay ? ' the day before' : ` over the previous ${n} days`],
          endDelta(delta),
        ]),
      ],
      age: minutes => {
        if (minutes < 1) return 'Data updated just now';
        return `Data updated ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} ago`;
      },
      staleAge: (date, hasButton) => `Data from ${date}${hasButton ? ': click Refresh' : ''}`,
      lastDay: date => `Last active day, ${date}: `,
      perMillion: value => `${value} per million`,
      perSession: value => `${value} per session`,
      allModels: value => `all models: ${value}`,
      subagents: (n, text) => (n ? `${text} with subagents` : 'none with subagents'),
      activeDays: (n, text, total) => `${text} active day${n > 1 ? 's' : ''} out of ${total}`,
      hours: (start, end) => `${start}:00–${end}:00`,
      slotRange: (start, end) => `${start}:00–${end}:00`,
      axisHour: h => `${String(h).padStart(2, '0')}:00`,
      averageDay: day => `Average ${day}`,
      slots: (inTokens, timeZone) => (
        `${inTokens ? 'Tokens' : 'Cost'} of the replies in two-hour slots (time zone ${timeZone}).`
      ),
      busiest: (slot, share) => {
        const name = ['night', 'morning', 'afternoon', 'evening'][slot];
        return `Busiest time: ${name}, ${share} of the period.`;
      },
      weeklyPeak: (day, start, end) => `Busiest average slot: ${day}, ${start}:00–${end}:00.`,
      hoursColumnCount: (grain, n, text) => ({
        jours: `${text} day${n > 1 ? 's' : ''}`,
        semaines: `${text} week${n > 1 ? 's' : ''}`,
        mois: `${text} month${n > 1 ? 's' : ''}`,
      }[grain]),
      hoursWindow: (span, scrollable) => (scrollable ? `Active window: ${span}` : span),
      hoursOverview: (count, span) => `Overview · ${count} (${span})`,
      missingHours: hasButton => (
        'No hourly data in this export: '
        + (hasButton
          ? 'click Refresh or run conso-tokens update.'
          : 'run /sonar dashboard or conso-tokens update.')
      ),
      compactionTokens: text => ` (${text} tokens)`,
      trendsTitle: (grain, inTokens, withPlan) => {
        const per = { jours: 'day', semaines: withPlan ? 'plan week' : 'week', mois: 'month' }[grain];
        return `${inTokens ? 'Tokens' : 'Cost'} per ${per}`;
      },
      trendsSubtitle: (grain, withPlan, timeZone) => ({
        jours: `Calendar days, time zone ${timeZone}.`,
        semaines: `${withPlan ? 'From one reset to the next' : 'Monday to Sunday'}. Each week is whole, even`
          + ' at the edge of the period; the bar with a dashed outline is the week in progress.',
        mois: `Calendar months, time zone ${timeZone}, whole even at the edge of the period; the bar with a dashed`
          + ' outline is the month in progress.',
      }[grain]),
      familyShare: (family, share, inTokens) => (
        `${family}, all versions: ${share} ${inTokens ? 'of the tokens' : 'of the cost'}`
      ),
      noPlanTitle: 'Plan week',
      planTitle: (inProgress, day, resetOn) => {
        if (!inProgress) return `Last known plan week, from ${day}`;
        return `Current plan week, since ${resetOn ? `the reset on ${resetOn}` : day}`;
      },
      plan: ({ used, cap, credits, ref, reached, cut, offPC, prev, since }) => {
        const exclCredits = credits ? `, not counting Fable on credits (${credits})` : '';
        if (since) {
          const beforeReset = ` (cap ${since.reached ? 'measured' : 'projected'} before the reset)`;
          const origin = since.measuredBefore ? beforeReset : ' projected';
          let outOf = since.cap ? `, out of about ${since.cap}${origin}` : ', cap not estimated yet';
          if (since.reached && !since.measuredBefore) outOf = ', cap reached';
          if (offPC) outOf += `, plus ${offPC} of the plan used off this PC`;
          return `${since.used} since the reset${outOf}. `
            + `Whole week (since ${since.weekStart}): ${used}${exclCredits}.`;
        }
        let text = used;
        if (reached) text += ', cap reached';
        else if (cap) text += ` out of about ${cap} projected`;
        else if (!cut) text += ', cap not estimated yet';
        if (cap && ref) text += ` (from the week of ${ref})`;
        if (cut) text += ', week cut by a reset';
        if (offPC) text += `, plus ${offPC} of the plan used off this PC`;
        text += exclCredits;
        if (prev) text += `, against ${prev} the previous week`;
        return `${text}.`;
      },
      pace: {
        duration: ms => formatDuration(ms, 'd'),
        elapsed: (pct, sinceReset, shifted) => (
          (sinceReset ? `Since the reset, ${pct} of the time is gone` : `${pct} of the week gone`)
          + `${shifted ? ', when the data was read' : ''}.`
        ),
        reset: date => `Reset on ${date}, in `,
        forecast: pct => `At this pace: about ${pct} at the reset`,
        cap: (day, time, early) => `At this pace: cap reached on ${day} around ${time}, ${early} too early`,
        exceeded: hasButton => `At this pace: cap probably already reached${hasButton ? ', click Refresh' : ''}`,
      },
      quota: {
        thirdParty: 'Claude and GPT',
        title: (name, { day, notStarted, sinceReset, resetSeenOn } = {}) => {
          if (notStarted) return `${name} week not started yet`;
          if (resetSeenOn) return `Current ${name} week, since the reset seen on ${resetSeenOn}`;
          if (sinceReset) return `Current ${name} week, since a reset at an unknown time`;
          return day ? `Current ${name} week, since ${day}` : `${name} week`;
        },
        reading: ({ age, reached, notStarted }) => (
          `${reached ? 'Quota reached. ' : ''}${notStarted ? 'It will start on first use. ' : ''}`
          + `Official percentage, read ${formatDuration(age, 'd')} ago.`
        ),
        ended: date => `Reset on ${date}. No new reading since.`,
        none: 'No reading. The official percentage comes from the sonar plugin for Antigravity.',
        oldExport: hasButton => (
          'This export comes from an earlier version. '
          + (hasButton
            ? 'Click Refresh or run conso-tokens update.'
            : 'Run /sonar dashboard or conso-tokens update.')
        ),
        summary: pct => `Claude and GPT: ${pct ?? 'unknown'}`,
      },
      above150k: ' of replies above 150k ',
      unknownContext: (n, text) => (
        `${text} repl${n > 1 ? 'ies' : 'y'} not counted here: context not provided.`
      ),
      missingContext: (n, text) => {
        const replies = n > 1 ? `these ${text} replies` : 'this reply';
        return `Unknown size: Antigravity did not provide the context of ${replies}.`;
      },
      unpricedTypes: (n, text) => (
        `Cost without ${text} repl${n > 1 ? 'ies' : 'y'} from a model with no price, whose tokens are counted.`
      ),
      goal: (reached, share) => `goal (under ${share}) ${reached ? 'reached' : 'not reached'}`,
    },
  },
};

export const BUCKETS = Object.keys(PHRASES.fr.buckets);
export const LARGE_BUCKETS = ['150-250k', '250k+'];
export const CAUSES = Object.keys(PHRASES.fr.causes);
export const THREADS = Object.keys(PHRASES.fr.threads);
export const STATES = ['atteint', 'plein', 'depasse', 'projete', 'enCours', 'pasAtteint', 'reset'];

// Values may come back as strings ("true", "12.5", "" or "null") depending on the data source.
const isTrue = v => v === true || v === 'true';
const empty = v => v == null || v === '' || v === 'null';
const currentLang = () => PHRASES[labels.lang];
const dec = n => String(n).replace('.', labels.formats.decimal);
const amount = n => labels.formats.currency(Math.round(n));

// A table (types, buckets) is looked up by its code; a label in any known language maps back to that code.
const codeOf = (table, v) => {
  const keys = Object.keys(PHRASES.fr[table]);
  if (keys.includes(v)) return v;
  return keys.find(k => Object.values(PHRASES).some(p => p[table][k] === v)) ?? v;
};
const labelOf = (table, v) => {
  const dict = currentLang()[table];
  const code = codeOf(table, v);
  return Object.hasOwn(dict, code) ? dict[code] : v;
};

/**
 * Builds the shared cap note: points used off this PC, then cap range when present.
 * @param {Object} r weekly or Fable cap row
 * @returns {string} formatted note fragment, or empty string
 */
function note(r) {
  if (empty(r.horsEstime)) return '';
  const phrases = currentLang();
  let text = phrases.ofWhich(dec(r.horsEstime));
  if (!empty(r.fourchetteMin)) {
    const upper = empty(r.fourchetteMax) ? null : amount(r.fourchetteMax);
    text += phrases.rangeNote(amount(r.fourchetteMin), upper, isTrue(r.fourchetteIncertaine));
  }
  return text;
}

function base(r) {
  const n = note(r);
  const p = currentLang();
  const pct = empty(r.pct) ? null : r.pct;
  switch (r.etat) {
    case 'atteint': return p.reached(n);
    case 'plein': return p.full(n);
    case 'depasse': return p.exceeded(isTrue(r.enCours), r.pct, n);
    case 'projete': return p.projected(r.pct, n);
    case 'enCours': return p.inProgress(pct, n);
    case 'pasAtteint': return p.notReached(pct, isTrue(r.projete100), n);
    case 'reset': return p.reset(r.resetNote);
    default: return p.unknown(r.etat);
  }
}

/**
 * Formats the row promotion (export `promo` field): "pure" carries its multiplier, "mixte" has no single one.
 * @param {Object} r exported cap row
 * @returns {string} localized promotion text, or empty string
 */
const promo = r => (empty(r.promo) ? '' : currentLang().promo(empty(r.multiplicateur) ? null : dec(r.multiplicateur)));
const appendPromo = r => (empty(r.promo) ? '' : currentLang().append(promo(r)));

const utcDate = iso => `${currentLang().date(iso)} UTC`;

export const labels = {
  lang: 'fr',
  formats: undefined, // { decimal, currency } for the language: set by the page (LANGUAGES table)
  CODES: Object.keys(PHRASES), // language codes known to this module (checked against LANGUAGES by a test)
  PHRASES,
  empty, // empty export field, even when parsed as text ("null", "")
  BUCKETS,
  LARGE_BUCKETS, // above 150k context
  type: v => labelOf('types', v),
  typeCode: v => codeOf('types', v),
  bucket: v => labelOf('buckets', v),
  bucketCode: v => codeOf('buckets', v),
  CAUSES, // same list as CAUSES in lib/aggregates.mjs (checked by a test)
  cause: v => labelOf('causes', v),
  THREADS, // same list as THREADS in lib/aggregates.mjs (checked by a test)
  thread: v => labelOf('threads', v),
  range: (min, max) => currentLang().range(min, max),
  resetOn: date => currentLang().resetOn(date),
  counters: n => currentLang().counters(n),
  part: (start, end, inProgress) => currentLang().part(start, end, isTrue(inProgress)),
  isUncertain: r => isTrue(r.fourchetteIncertaine),
  // tone: badge colour class (page/theme.css)
  weeklyBadge(r) {
    const p = currentLang().badge, inProgress = isTrue(r.enCours);
    const badge = (text, tone) => ({ text, tone, inProgress });
    if (r.etat === undefined) return badge(r.statut ?? '', 'info');
    if (labels.isReached(r)) return badge(p.reached, 'ko');
    if (r.etat === 'depasse') return badge(p.notMeasurable, 'info');
    if (r.etat === 'reset') return badge(p.reset, 'info');
    if (!['projete', 'enCours', 'pasAtteint'].includes(r.etat)) return badge(base(r), 'info');
    if (empty(r.pct)) return badge(r.etat === 'enCours' ? p.inProgress : p.noReading, 'info');
    return r.etat === 'pasAtteint' ? badge(p.ended(r.pct), 'ok') : badge(p.at(r.pct), 'ok');
  },
  // Standalone state phrase ("pas atteint (fini à 56 %, 100 % projeté)"), without off-PC, range or reset
  statusOnly: r => (r.etat === undefined ? '' : base({ ...r, horsEstime: null })),
  // Extra state detail omitted by the short Fable badge ("pas atteint (projection à 40 % dépassée)", etc.)
  fableDetail(r) {
    if (r.etat === 'depasse' || r.etat === 'reset') return labels.statusOnly(r);
    return r.etat === 'pasAtteint' && isTrue(r.projete100) ? labels.statusOnly(r) : '';
  },
  // Standalone cut-by-reset note without leading semicolon, for pre-parts Fable table cells
  cutNote(r, formatDate = utcDate) {
    if (r.etat === undefined || empty(r.coupeeDepuis)) return '';
    return currentLang().cut(formatDate(r.coupeePremier), formatDate(r.coupeeDepuis)).replace(/^\s*;\s*/, '');
  },
  // formatDate: the page passes its time zone; without it (CSV), the time stays in UTC and says so
  weeklyStatus(r, formatDate = utcDate) {
    if (r.etat === undefined) return r.statut ?? '';
    const p = currentLang();
    let text = base(r);
    if (!empty(r.coupeeDepuis)) text += p.cut(formatDate(r.coupeePremier), formatDate(r.coupeeDepuis));
    if (!empty(r.indicatifA)) text += p.indicative(r.indicatifDe, r.indicatifA);
    return text + appendPromo(r);
  },
  fableStatus(r, formatDate = utcDate) {
    if (r.etat === undefined) return r.statut ?? '';
    const p = currentLang();
    let text = base(r);
    if (!empty(r.coupeeDepuis)) text += p.cut(formatDate(r.coupeePremier), formatDate(r.coupeeDepuis));
    return text + appendPromo(r);
  },
  isFableReset: r => r?.type === 'fable',
  isFullReset: r => r?.type === 'all',
  status5h(r) {
    if (r.etat === undefined) return r.statut ?? '';
    const p = currentLang();
    return (r.etat === 'atteint' ? p.fiveReached : p.fiveProjected(r.pct)) + appendPromo(r);
  },
  promo,
  isMixedPromo: r => r?.promo === 'mixte',
  STATES,
  isReached(r) {
    if (r.etat === undefined) return String(r.statut ?? '').startsWith('atteint');
    return r.etat === 'atteint' || r.etat === 'plein';
  },
};
