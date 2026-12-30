// Libellés affichés à partir des codes des tables exportées : seul endroit qui fabrique ces phrases.
// Module ESM pur (sans DOM ni window) importé directement par la page et par libelles.test.mjs.
// La langue (libelles.langue, code de LANGUES) et ses formats (libelles.formats) sont réglés par la page.
// Ajouter une langue : une entrée dans PHRASES (mêmes clés que fr), une dans LANGUES et chaque clé dans DICO.
// Repli : une table ancienne (champ statut, libellés français) s’affiche telle quelle.

// Fin de la phrase « contre … », la même dans les deux langues : le signe et le « % » sont déjà écrits
const finEvolution = evolution => [evolution ? ` (${evolution}).` : '.'];

// « 2 j 11 h » au-delà d'un jour, « 5 h » en dessous, « 20 min » sous une heure
function ecrireDuree(ms, jour) {
  const minutes = Math.max(1, Math.floor(ms / 6e4)), heures = Math.floor(minutes / 60);
  if (heures === 0) return `${minutes} min`;
  if (heures < 24) return `${heures} h`;
  return `${Math.floor(heures / 24)} ${jour}${heures % 24 ? ` ${heures % 24} h` : ''}`;
}

export const PHRASES = {
  fr: {
    types: {
      cacheRead: 'Lecture du cache',
      cacheWrite: 'Écriture en cache',
      output: 'Sortie (réponses + réflexion)',
      input: 'Entrée neuve',
    },
    tranches: {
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
    fils: {
      principal: 'conversation principale',
      sousAgent: 'sous-agents',
    },
    dont: h => `, dont ${h} pts hors de ce PC`,
    fourchette: (min, max, incertaine) => {
      const prefixe = incertaine ? 'incertain : ' : '';
      return ` ; plafond ${prefixe}entre ${min} et ${max ?? '?'}`;
    },
    atteint: n => `atteint${n}`,
    plein: n => `atteint (relevé à 100 %${n})`,
    depasse: (enCours, pct, n) => {
      const etat = enCours ? 'en cours' : 'pas atteint';
      return `${etat} (projection à ${pct} % dépassée${n})`;
    },
    projete: (pct, n) => `projeté (${pct} %${n})`,
    enCours: (pct, n) => (pct == null ? 'en cours' : `en cours (${pct} %${n})`),
    pasAtteint: (pct, projete100, n) => {
      if (pct == null) return 'pas atteint';
      const proj = projete100 ? ', 100 % projeté' : '';
      return `pas atteint (fini à ${pct} %${proj}${n})`;
    },
    reset: note => `reset utilisé (${note})`,
    inconnu: etat => `état inconnu (${etat})`,
    coupee: (premier, depuis) => (
      ` ; coupée par un reset le ${premier} (segment retenu : depuis le ${depuis})`
    ),
    indicatif: (de, a) => ` ; plafond indicatif : mêle deux forfaits (${de} → ${a})`,
    promo: m => (m == null ? 'plafond indicatif : promo partielle' : `promo ×${m}`),
    ajout: texte => ` ; ${texte}`,
    plage: (min, max) => `${min} à ${max ?? '?'}`,
    resetLe: date => `↺ reset le ${date}`,
    compteurs: n => `${n} compteurs`,
    // Partie de semaine entre deux resets ; debut ou fin absent : début ou fin de la semaine
    partie: (debut, fin, enCours) => {
      if (!debut) return `avant le reset du ${fin}`;
      if (fin) return `du ${debut} au ${fin}`;
      return `${enCours ? 'depuis' : 'après'} le reset du ${debut}`;
    },
    // Pastille d'état du tableau des plafonds hebdo : quelques mots, le détail est dans la ligne dépliée
    pastille: {
      atteint: 'atteint', nonMesurable: 'non mesurable', sansReleve: 'sans relevé', enCours: 'en cours', reset: 'reset',
      a: pct => `à ${pct} %`, fini: pct => `fini à ${pct} %`,
    },
    date: iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`,
    cinqAtteint: 'atteint',
    cinqProjete: pct => `projeté (${pct} %)`,
    // En français, le pluriel commence à 2 : « 0 jeton »
    jetons: n => (n < 2 ? 'jeton' : 'jetons'),
    jetonsPerdus: n => (n < 2 ? 'jeton perdu' : 'jetons perdus'),
    jetonsSortie: n => (n < 2 ? 'jeton de sortie' : 'jetons de sortie'),
    // Page commune (#130, #152). resume : morceaux [texte, en gras] ; moment : 0 = nuit, 6 h chacun ; pluriels sur n
    vue: {
      resume: ({ debut, fin, unJour, n, total, avant, evolution, modele }) => [
        ...(modele ? [[modele, true], [unJour ? ', le ' : ', du ']] : [[unJour ? 'Le ' : 'Du ']]),
        [debut, true], ...(unJour ? [] : [[' au '], [fin, true]]), [' : '], [total, true],
        ...(avant === null ? [['.']] : [
          [', contre '], [avant, true], [unJour ? ' la veille' : ` les ${n} jours d'avant`],
          finEvolution(evolution),
        ]),
      ],
      age: minutes => {
        if (minutes < 1) return 'Données à jour à l\'instant';
        return `Données à jour il y a ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`}`;
      },
      ageAncien: (date, bouton) => `Données du ${date}${bouton ? ' : cliquez sur Actualiser' : ''}`,
      dernierJour: date => `Dernier jour actif, ${date} : `,
      parMillion: montant => `${montant} par million`,
      parSession: montant => `${montant} par session`,
      tousModeles: montant => `tous modèles : ${montant}`,
      sousAgents: (n, texte) => (n ? `${texte} avec sous-agents` : 'aucune avec sous-agents'),
      joursActifs: (n, texte, total) => `${texte} jour${n > 1 ? 's' : ''} actif${n > 1 ? 's' : ''} sur ${total}`,
      heures: (debut, fin) => `${debut} h à ${fin} h`,
      plageMoment: (debut, fin) => `${debut} h – ${fin} h`,
      heureAxe: h => `${String(h).padStart(2, '0')}h`,
      jourMoyen: jour => `Un ${jour} moyen`,
      tranches: (enJetons, fuseau) => (
        `${enJetons ? 'Jetons' : 'Coût'} des réponses par tranche de deux heures (fuseau ${fuseau}).`
      ),
      charge: (moment, part) => {
        const nom = ['la nuit', 'le matin', 'l\'après-midi', 'le soir'][moment];
        return `Moment le plus chargé : ${nom}, ${part} de la période.`;
      },
      picHebdo: (jour, debut, fin) => `Créneau moyen record : ${jour}, ${debut} h à ${fin} h.`,
      compteColonnesHeures: (grain, n, texte) => ({
        jours: `${texte} jour${n > 1 ? 's' : ''}`,
        semaines: `${texte} semaine${n > 1 ? 's' : ''}`,
        mois: `${texte} mois`,
      }[grain]),
      fenetreHeures: (plage, defile) => (defile ? `Fenêtre active : ${plage}` : plage),
      apercuHeures: (compte, plage) => `Vue d’ensemble · ${compte} (${plage})`,
      jetonsCompactages: texte => ` (${texte} jetons)`,
      titreTendances: (grain, enJetons, avecForfait) => {
        const semaine = avecForfait ? 'semaine de forfait' : 'semaine';
        return `${enJetons ? 'Jetons' : 'Coût'} par ${{ jours: 'jour', semaines: semaine, mois: 'mois' }[grain]}`;
      },
      sousTendances: (grain, avecForfait, fuseau) => ({
        jours: `Jours du calendrier, fuseau ${fuseau}.`,
        semaines: `${avecForfait ? 'D\'une remise à zéro à la suivante' : 'Du lundi au dimanche'}. Chaque semaine`
          + ' est entière, même au bord de la période ; la barre au contour pointillé est la semaine en cours.',
        mois: `Mois du calendrier, fuseau ${fuseau}, entiers même au bord de la période ; la barre au contour`
          + ' pointillé est le mois en cours.',
      }[grain]),
      partFamille: (famille, part, enJetons) => (
        `${famille}, toutes versions : ${part} ${enJetons ? 'des jetons' : 'du coût'}`
      ),
      titreSansForfait: 'Semaine de forfait',
      titreForfait: (enCours, jour, resetLe) => {
        if (!enCours) return `Dernière semaine de forfait connue, du ${jour}`;
        return `Semaine de forfait en cours, depuis le ${resetLe ? `reset du ${resetLe}` : jour}`;
      },
      forfait: ({ conso, plafond, credits, reference, atteint, coupee, horsPC, avant, depuis }) => {
        const sansCredits = credits ? `, hors Fable sur crédits (${credits})` : '';
        if (depuis) {
          const avantReset = ` (plafond ${depuis.atteint ? 'mesuré' : 'projeté'} avant le reset)`;
          const origine = depuis.mesureAvant ? avantReset : ' projetés';
          let sur = depuis.plafond ? `, sur environ ${depuis.plafond}${origine}` : ', plafond pas encore estimé';
          if (depuis.atteint && !depuis.mesureAvant) sur = ', plafond atteint';
          if (horsPC) sur += `, plus ${horsPC} du forfait pris hors de ce PC`;
          return `${depuis.conso} depuis le reset${sur}. `
            + `Semaine entière (depuis le ${depuis.debutSemaine}) : ${conso}${sansCredits}.`;
        }
        let texte = conso;
        if (atteint) texte += ', plafond atteint';
        else if (plafond) texte += ` sur environ ${plafond} projetés`;
        else if (!coupee) texte += ', plafond pas encore estimé';
        if (plafond && reference) texte += ` (d'après la semaine du ${reference})`;
        if (coupee) texte += ', semaine coupée par un reset';
        if (horsPC) texte += `, plus ${horsPC} du forfait pris hors de ce PC`;
        texte += sansCredits;
        if (avant) texte += `, contre ${avant} la semaine précédente`;
        return `${texte}.`;
      },
      rythme: {
        duree: ms => ecrireDuree(ms, 'j'),
        ecoule: (pct, depuisReset, decale) => (
          (depuisReset ? `Depuis le reset, ${pct} du temps est passé` : `${pct} de la semaine écoulée`)
          + `${decale ? ', à l\'heure des données' : ''}.`
        ),
        reset: date => `Remise à zéro ${date}, dans `,
        prevision: pct => `Au rythme actuel : environ ${pct} à la remise à zéro`,
        plafond: (jour, heure, avance) => (
          `Au rythme actuel : plafond atteint ${jour} vers ${heure.replace(':00', ' h')}, ${avance} trop tôt`
        ),
        depasse: bouton => (
          `Au rythme actuel : plafond sans doute déjà atteint${bouton ? ', cliquez sur Actualiser' : ''}`
        ),
      },
      quota: {
        tiers: 'Claude et GPT',
        // Reset vu par un relevé : son heure exacte n'est pas connue, d'où « vu le »
        titre: (nom, { jour, pasCommencee, depuisReset, resetVuLe } = {}) => {
          if (pasCommencee) return `Semaine ${nom} pas encore commencée`;
          if (resetVuLe) return `Semaine ${nom} en cours, depuis le reset vu le ${resetVuLe}`;
          if (depuisReset) return `Semaine ${nom} en cours, depuis un reset à l'heure inconnue`;
          return jour ? `Semaine ${nom} en cours, depuis le ${jour}` : `Semaine ${nom}`;
        },
        releve: ({ age, atteint, pasCommencee }) => (
          `${atteint ? 'Quota atteint. ' : ''}${pasCommencee ? 'Elle démarrera à la première utilisation. ' : ''}`
          + `Pourcentage officiel, relevé il y a ${ecrireDuree(age, 'j')}.`
        ),
        fini: date => `Remis à zéro ${date}. Pas de nouveau relevé depuis.`,
        aucun: 'Aucun relevé. Le pourcentage officiel vient du plugin sonar pour Antigravity.',
        ancienExport: 'Cet export vient d\'une version précédente. '
          + 'Cliquez sur Actualiser ou lancez conso-tokens update.',
        resume: pct => `Claude et GPT : ${pct ?? 'inconnu'}`,
      },
      auDela150k: ' des réponses au-delà de 150k ',
      contexteInconnu: (n, texte) => (
        `${texte} réponse${n > 1 ? 's' : ''} hors de ce compte : contexte non fourni.`
      ),
      contexteAbsent: (n, texte) => {
        const reponses = n > 1 ? `ces ${texte} réponses` : 'cette réponse';
        return `Taille inconnue : Antigravity n'a pas fourni le contexte de ${reponses}.`;
      },
      typesSansPrix: (n, texte) => (
        `Coût sans ${texte} réponse${n > 1 ? 's' : ''} d'un modèle sans tarif, dont les jetons sont comptés.`
      ),
      objectif: (atteint, part) => `objectif (moins de ${part}) ${atteint ? 'atteint' : 'pas atteint'}`,
    },
  },
  en: {
    types: {
      cacheRead: 'Cache read',
      cacheWrite: 'Cache write',
      output: 'Output (replies + reasoning)',
      input: 'Fresh input',
    },
    tranches: {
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
    fils: {
      principal: 'main conversation',
      sousAgent: 'subagents',
    },
    dont: h => `, of which ${h} pts off this PC`,
    fourchette: (min, max, incertaine) => {
      const prefixe = incertaine ? 'uncertain: ' : '';
      return `; cap ${prefixe}between ${min} and ${max ?? '?'}`;
    },
    atteint: n => `reached${n}`,
    plein: n => `reached (100 % reading${n})`,
    depasse: (enCours, pct, n) => {
      const etat = enCours ? 'in progress' : 'not reached';
      return `${etat} (projection of ${pct} % exceeded${n})`;
    },
    projete: (pct, n) => `projected (${pct} %${n})`,
    enCours: (pct, n) => (pct == null ? 'in progress' : `in progress (${pct} %${n})`),
    pasAtteint: (pct, projete100, n) => {
      if (pct == null) return 'not reached';
      const proj = projete100 ? ', 100 % projected' : '';
      return `not reached (ended at ${pct} %${proj}${n})`;
    },
    reset: note => `reset used (${note})`,
    inconnu: etat => `unknown state (${etat})`,
    coupee: (premier, depuis) => (
      `; cut by a reset on ${premier} (segment kept: from ${depuis})`
    ),
    indicatif: (de, a) => `; indicative cap: mixes two plans (${de} → ${a})`,
    promo: m => (m == null ? 'indicative cap: partial promo' : `promo ×${m}`),
    ajout: texte => `; ${texte}`,
    plage: (min, max) => `${min} to ${max ?? '?'}`,
    resetLe: date => `↺ reset on ${date}`,
    compteurs: n => `${n} counters`,
    partie: (debut, fin, enCours) => {
      if (!debut) return `before the reset on ${fin}`;
      if (fin) return `from ${debut} to ${fin}`;
      return `${enCours ? 'since' : 'after'} the reset on ${debut}`;
    },
    pastille: {
      atteint: 'reached', nonMesurable: 'not measurable', sansReleve: 'no reading', enCours: 'in progress',
      reset: 'reset', a: pct => `at ${pct} %`, fini: pct => `ended at ${pct} %`,
    },
    date: iso => `${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 16)}`,
    cinqAtteint: 'reached',
    cinqProjete: pct => `projected (${pct} %)`,
    jetons: n => (n === 1 ? 'token' : 'tokens'),
    jetonsPerdus: n => (n === 1 ? 'token lost' : 'tokens lost'),
    jetonsSortie: n => (n === 1 ? 'output token' : 'output tokens'),
    vue: {
      resume: ({ debut, fin, unJour, n, total, avant, evolution, modele }) => [
        ...(modele ? [[modele, true], [unJour ? ', on ' : ', from ']] : [[unJour ? 'On ' : 'From ']]),
        [debut, true], ...(unJour ? [] : [[' to '], [fin, true]]), [': '], [total, true],
        ...(avant === null ? [['.']] : [
          [', against '], [avant, true], [unJour ? ' the day before' : ` over the previous ${n} days`],
          finEvolution(evolution),
        ]),
      ],
      age: minutes => {
        if (minutes < 1) return 'Data updated just now';
        return `Data updated ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} ago`;
      },
      ageAncien: (date, bouton) => `Data from ${date}${bouton ? ': click Refresh' : ''}`,
      dernierJour: date => `Last active day, ${date}: `,
      parMillion: montant => `${montant} per million`,
      parSession: montant => `${montant} per session`,
      tousModeles: montant => `all models: ${montant}`,
      sousAgents: (n, texte) => (n ? `${texte} with subagents` : 'none with subagents'),
      joursActifs: (n, texte, total) => `${texte} active day${n > 1 ? 's' : ''} out of ${total}`,
      heures: (debut, fin) => `${debut}:00–${fin}:00`,
      plageMoment: (debut, fin) => `${debut}:00–${fin}:00`,
      heureAxe: h => `${String(h).padStart(2, '0')}:00`,
      jourMoyen: jour => `Average ${jour}`,
      tranches: (enJetons, fuseau) => (
        `${enJetons ? 'Tokens' : 'Cost'} of the replies in two-hour slots (time zone ${fuseau}).`
      ),
      charge: (moment, part) => {
        const nom = ['night', 'morning', 'afternoon', 'evening'][moment];
        return `Busiest time: ${nom}, ${part} of the period.`;
      },
      picHebdo: (jour, debut, fin) => `Busiest average slot: ${jour}, ${debut}:00–${fin}:00.`,
      compteColonnesHeures: (grain, n, texte) => ({
        jours: `${texte} day${n > 1 ? 's' : ''}`,
        semaines: `${texte} week${n > 1 ? 's' : ''}`,
        mois: `${texte} month${n > 1 ? 's' : ''}`,
      }[grain]),
      fenetreHeures: (plage, defile) => (defile ? `Active window: ${plage}` : plage),
      apercuHeures: (compte, plage) => `Overview · ${compte} (${plage})`,
      jetonsCompactages: texte => ` (${texte} tokens)`,
      titreTendances: (grain, enJetons, avecForfait) => {
        const par = { jours: 'day', semaines: avecForfait ? 'plan week' : 'week', mois: 'month' }[grain];
        return `${enJetons ? 'Tokens' : 'Cost'} per ${par}`;
      },
      sousTendances: (grain, avecForfait, fuseau) => ({
        jours: `Calendar days, time zone ${fuseau}.`,
        semaines: `${avecForfait ? 'From one reset to the next' : 'Monday to Sunday'}. Each week is whole, even`
          + ' at the edge of the period; the bar with a dashed outline is the week in progress.',
        mois: `Calendar months, time zone ${fuseau}, whole even at the edge of the period; the bar with a dashed`
          + ' outline is the month in progress.',
      }[grain]),
      partFamille: (famille, part, enJetons) => (
        `${famille}, all versions: ${part} ${enJetons ? 'of the tokens' : 'of the cost'}`
      ),
      titreSansForfait: 'Plan week',
      titreForfait: (enCours, jour, resetLe) => {
        if (!enCours) return `Last known plan week, from ${jour}`;
        return `Current plan week, since ${resetLe ? `the reset on ${resetLe}` : jour}`;
      },
      forfait: ({ conso, plafond, credits, reference, atteint, coupee, horsPC, avant, depuis }) => {
        const sansCredits = credits ? `, not counting Fable on credits (${credits})` : '';
        if (depuis) {
          const avantReset = ` (cap ${depuis.atteint ? 'measured' : 'projected'} before the reset)`;
          const origine = depuis.mesureAvant ? avantReset : ' projected';
          let sur = depuis.plafond ? `, out of about ${depuis.plafond}${origine}` : ', cap not estimated yet';
          if (depuis.atteint && !depuis.mesureAvant) sur = ', cap reached';
          if (horsPC) sur += `, plus ${horsPC} of the plan used off this PC`;
          return `${depuis.conso} since the reset${sur}. `
            + `Whole week (since ${depuis.debutSemaine}): ${conso}${sansCredits}.`;
        }
        let texte = conso;
        if (atteint) texte += ', cap reached';
        else if (plafond) texte += ` out of about ${plafond} projected`;
        else if (!coupee) texte += ', cap not estimated yet';
        if (plafond && reference) texte += ` (from the week of ${reference})`;
        if (coupee) texte += ', week cut by a reset';
        if (horsPC) texte += `, plus ${horsPC} of the plan used off this PC`;
        texte += sansCredits;
        if (avant) texte += `, against ${avant} the previous week`;
        return `${texte}.`;
      },
      rythme: {
        duree: ms => ecrireDuree(ms, 'd'),
        ecoule: (pct, depuisReset, decale) => (
          (depuisReset ? `Since the reset, ${pct} of the time is gone` : `${pct} of the week gone`)
          + `${decale ? ', when the data was read' : ''}.`
        ),
        reset: date => `Reset on ${date}, in `,
        prevision: pct => `At this pace: about ${pct} at the reset`,
        plafond: (jour, heure, avance) => `At this pace: cap reached on ${jour} around ${heure}, ${avance} too early`,
        depasse: bouton => `At this pace: cap probably already reached${bouton ? ', click Refresh' : ''}`,
      },
      quota: {
        tiers: 'Claude and GPT',
        titre: (nom, { jour, pasCommencee, depuisReset, resetVuLe } = {}) => {
          if (pasCommencee) return `${nom} week not started yet`;
          if (resetVuLe) return `Current ${nom} week, since the reset seen on ${resetVuLe}`;
          if (depuisReset) return `Current ${nom} week, since a reset at an unknown time`;
          return jour ? `Current ${nom} week, since ${jour}` : `${nom} week`;
        },
        releve: ({ age, atteint, pasCommencee }) => (
          `${atteint ? 'Quota reached. ' : ''}${pasCommencee ? 'It will start on first use. ' : ''}`
          + `Official percentage, read ${ecrireDuree(age, 'd')} ago.`
        ),
        fini: date => `Reset on ${date}. No new reading since.`,
        aucun: 'No reading. The official percentage comes from the sonar plugin for Antigravity.',
        ancienExport: 'This export comes from an earlier version. Click Refresh or run conso-tokens update.',
        resume: pct => `Claude and GPT: ${pct ?? 'unknown'}`,
      },
      auDela150k: ' of replies above 150k ',
      contexteInconnu: (n, texte) => (
        `${texte} repl${n > 1 ? 'ies' : 'y'} not counted here: context not provided.`
      ),
      contexteAbsent: (n, texte) => {
        const reponses = n > 1 ? `these ${texte} replies` : 'this reply';
        return `Unknown size: Antigravity did not provide the context of ${reponses}.`;
      },
      typesSansPrix: (n, texte) => (
        `Cost without ${texte} repl${n > 1 ? 'ies' : 'y'} from a model with no price, whose tokens are counted.`
      ),
      objectif: (atteint, part) => `goal (under ${part}) ${atteint ? 'reached' : 'not reached'}`,
    },
  },
};

export const TRANCHES = Object.keys(PHRASES.fr.tranches);
export const GROS = ['150-250k', '250k+'];
export const CAUSES = Object.keys(PHRASES.fr.causes);
export const FILS = Object.keys(PHRASES.fr.fils);
export const ETATS = ['atteint', 'plein', 'depasse', 'projete', 'enCours', 'pasAtteint', 'reset'];

// Les valeurs peuvent être relues en texte (« true », « 12.5 », « » ou « null ») selon l’origine des données.
const vrai = v => v === true || v === 'true';
const vide = v => v == null || v === '' || v === 'null';
const langueCourante = () => PHRASES[libelles.langue];
const dec = n => String(n).replace('.', libelles.formats.decimal);
const montant = n => libelles.formats.monnaie(Math.round(n));

// Une table (types, tranches) se lit par son code ; un libellé d’une langue connue remonte à ce code.
const codeDe = (table, v) => {
  const cles = Object.keys(PHRASES.fr[table]);
  if (cles.includes(v)) return v;
  return cles.find(k => Object.values(PHRASES).some(p => p[table][k] === v)) ?? v;
};
const libDe = (table, v) => {
  const dict = langueCourante()[table];
  const code = codeDe(table, v);
  return Object.hasOwn(dict, code) ? dict[code] : v;
};

// Note commune : points hors de ce PC, puis fourchette du plafond s’il y en a une.
function note(r) {
  if (vide(r.horsEstime)) return '';
  const phrases = langueCourante();
  let texte = phrases.dont(dec(r.horsEstime));
  if (!vide(r.fourchetteMin)) {
    const borneMax = vide(r.fourchetteMax) ? null : montant(r.fourchetteMax);
    texte += phrases.fourchette(montant(r.fourchetteMin), borneMax, vrai(r.fourchetteIncertaine));
  }
  return texte;
}

function base(r) {
  const n = note(r);
  const p = langueCourante();
  const pct = vide(r.pct) ? null : r.pct;
  switch (r.etat) {
    case 'atteint': return p.atteint(n);
    case 'plein': return p.plein(n);
    case 'depasse': return p.depasse(vrai(r.enCours), r.pct, n);
    case 'projete': return p.projete(r.pct, n);
    case 'enCours': return p.enCours(pct, n);
    case 'pasAtteint': return p.pasAtteint(pct, vrai(r.projete100), n);
    case 'reset': return p.reset(r.resetNote);
    default: return p.inconnu(r.etat);
  }
}

// Promotion d'une ligne (champ promo de l'export) : « pure » porte son multiplicateur, « mixte » n'en a pas un seul
const promo = r => (vide(r.promo) ? '' : langueCourante().promo(vide(r.multiplicateur) ? null : dec(r.multiplicateur)));
const ajoutPromo = r => (vide(r.promo) ? '' : langueCourante().ajout(promo(r)));

const dateUtc = iso => `${langueCourante().date(iso)} UTC`;

export const libelles = {
  langue: 'fr',
  formats: undefined, // { decimal, monnaie } de la langue : réglé par la page (table LANGUES)
  CODES: Object.keys(PHRASES), // codes de langue connus de ce module (comparés à LANGUES par un test)
  PHRASES,
  vide, // champ d’export vide, même arrivé en texte (« null », « »)
  TRANCHES,
  GROS, // au-delà de 150k de contexte
  type: v => libDe('types', v),
  codeType: v => codeDe('types', v),
  tranche: v => libDe('tranches', v),
  codeTranche: v => codeDe('tranches', v),
  CAUSES, // même liste que CAUSES de lib/agregats.mjs (vérifié par un test)
  cause: v => libDe('causes', v),
  FILS, // même liste que FILS de lib/agregats.mjs (vérifié par un test)
  fil: v => libDe('fils', v),
  plage: (min, max) => langueCourante().plage(min, max),
  resetLe: date => langueCourante().resetLe(date),
  compteurs: n => langueCourante().compteurs(n),
  partie: (debut, fin, enCours) => langueCourante().partie(debut, fin, vrai(enCours)),
  incertaine: r => vrai(r.fourchetteIncertaine),
  // ton : classe de couleur de la pastille (page/theme.css)
  etatHebdo(r) {
    const p = langueCourante().pastille, enCours = vrai(r.enCours);
    const pastille = (texte, ton) => ({ texte, ton, enCours });
    if (r.etat === undefined) return pastille(r.statut ?? '', 'info');
    if (libelles.atteint(r)) return pastille(p.atteint, 'ko');
    if (r.etat === 'depasse') return pastille(p.nonMesurable, 'info');
    if (r.etat === 'reset') return pastille(p.reset, 'info');
    if (!['projete', 'enCours', 'pasAtteint'].includes(r.etat)) return pastille(base(r), 'info');
    if (vide(r.pct)) return pastille(r.etat === 'enCours' ? p.enCours : p.sansReleve, 'info');
    return r.etat === 'pasAtteint' ? pastille(p.fini(r.pct), 'ok') : pastille(p.a(r.pct), 'ok');
  },
  // Phrase de l'état seul (« pas atteint (fini à 56 %, 100 % projeté) »), sans hors PC, fourchette ni reset
  etatSeul: r => (r.etat === undefined ? '' : base({ ...r, horsEstime: null })),
  // dater : la page passe son fuseau ; sans lui (CSV), l'heure reste celle de l'export et le dit
  statutHebdo(r, dater = dateUtc) {
    if (r.etat === undefined) return r.statut ?? '';
    const p = langueCourante();
    let texte = base(r);
    if (!vide(r.coupeeDepuis)) texte += p.coupee(dater(r.coupeePremier), dater(r.coupeeDepuis));
    if (!vide(r.indicatifA)) texte += p.indicatif(r.indicatifDe, r.indicatifA);
    return texte + ajoutPromo(r);
  },
  statutFable(r, dater = dateUtc) {
    if (r.etat === undefined) return r.statut ?? '';
    const p = langueCourante();
    let texte = base(r);
    if (!vide(r.coupeeDepuis)) texte += p.coupee(dater(r.coupeePremier), dater(r.coupeeDepuis));
    return texte + ajoutPromo(r);
  },
  estResetFable: r => r?.type === 'fable',
  estResetComplet: r => r?.type === 'all',
  statut5h(r) {
    if (r.etat === undefined) return r.statut ?? '';
    const p = langueCourante();
    return (r.etat === 'atteint' ? p.cinqAtteint : p.cinqProjete(r.pct)) + ajoutPromo(r);
  },
  promo,
  promoMixte: r => r?.promo === 'mixte',
  ETATS,
  atteint(r) {
    if (r.etat === undefined) return String(r.statut ?? '').startsWith('atteint');
    return r.etat === 'atteint' || r.etat === 'plein';
  },
};
