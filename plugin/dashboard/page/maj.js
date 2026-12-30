// Carte et bouton Actualiser (barre latérale) : actifs uniquement sur le serveur local (`conso-local-api`).
// Page en un seul fichier : lien Recharger, et rechargement au retour sur l'onglet quand le fichier est plus récent.
import { LANGUES, tr } from './dico.js';
import { chargerLot, lancerMaj } from './donnees.js';

export const surServeurLocal = () => (
  Boolean(globalThis.document?.head?.querySelector('meta[name="conso-local-api"][content="1"]'))
);

// Page en un seul fichier (dashboard.html, ses tables sont dans le document),
// ouverte depuis le disque. Copiée sur un site, un cache pourrait garder l'ancienne page et la faire tourner en boucle.
const surPageAutonome = () => (
  globalThis.location?.protocol === 'file:' && Boolean(document.getElementById?.('conso-data'))
);

// dashboard.html ouvert dans un onglet : sonar refait le fichier en arrière-plan. Au retour sur la page, la date
// écrite à côté (dashboard-date.js) dit s'il est plus récent. Par une balise <script> : en file://, fetch est bloqué.
// location.reload() garde la section et la position ; un lien vers la même adresse perdrait la section.
// aPerdre : vrai si un rechargement effacerait un état non mémorisé (filtre, tri…). Le lien, lui, recharge toujours.
export function brancherRechargement({ etat, aPerdre, recharger = () => globalThis.location.reload() }) {
  if (!surPageAutonome()) return;
  for (const lien of document.querySelectorAll('[data-recharger]')) {
    lien.hidden = false;
    lien.addEventListener('click', ev => {
      ev.preventDefault();
      recharger();
    });
  }
  const plusRecent = () => (
    Date.parse(globalThis.consoDateDonnees) > Date.parse(etat.brutes?.reglages?.data?.[0]?.genereLe)
  );
  let enCours = false;
  const verifier = () => {
    if (enCours || document.visibilityState === 'hidden') return;
    enCours = true;
    const balise = document.createElement('script');
    balise.src = `dashboard-date.js?t=${Date.now()}`;
    balise.addEventListener('load', () => {
      balise.remove();
      enCours = false;
      if (plusRecent() && !aPerdre()) recharger();
    });
    // Page déplacée sans son fichier voisin : le lien suffit
    balise.addEventListener('error', () => {
      balise.remove();
      enCours = false;
    });
    document.head.append(balise);
  };
  document.addEventListener('visibilitychange', verifier);
  // Fenêtre restée visible à côté de l'appli : le retour ne change pas la visibilité, seulement le focus
  globalThis.addEventListener?.('focus', verifier);
  // Page regardée sans cliquer dedans (autre écran) : aucun des deux n'arrive. Vérification chaque minute, sauf si on
  // s'en sert : focus, ou molette et souris depuis la minute d'avant, qui ne donnent pas le focus.
  let dernierGeste = 0;
  for (const geste of ['wheel', 'pointermove', 'keydown']) {
    document.addEventListener(geste, () => { dernierGeste = Date.now(); }, { passive: true });
  }
  // unref : sous Node, la minuterie bloquerait la fin des tests
  setInterval(() => {
    if (!document.hasFocus() && Date.now() - dernierGeste >= 6e4) verifier();
  }, 6e4).unref?.();
}

export function monterCarteMaj({
  etat,
  ctx,
  formateurCache,
  chargerDonnees,
  synchroniserBoutonReessayer,
  surDebutMaj,
  surFinMaj,
  estMajEnCours,
  lancerMajFn = lancerMaj,
  chargerLotFn = chargerLot,
}) {
  if (!surServeurLocal()) return null;
  const bloc = document.querySelector('.cc-maj');
  const bouton = bloc?.querySelector('[data-maj]');
  if (!bloc || !bouton) return null;
  const boutons = [...(document.querySelectorAll?.('[data-maj]') ?? [])];
  if (!boutons.includes(bouton)) boutons.push(bouton);
  const progression = bloc.querySelector('[data-maj-prog]');
  const zoneEtat = bloc.querySelector('[data-maj-zone]');
  const chronoEl = bloc.querySelector('[data-maj-chrono]');
  const detail = bloc.querySelector('[data-maj-detail]');
  let dernierResultat = null;

  const afficherEtat = codeEtat => {
    if (zoneEtat) zoneEtat.hidden = !codeEtat;
    for (const s of bloc.querySelectorAll('[data-maj-etat]')) {
      s.hidden = s.dataset.majEtat !== codeEtat;
    }
  };

  const afficherDetail = () => {
    if (!detail) return;
    detail.replaceChildren();
    if (!dernierResultat) {
      detail.hidden = true;
      return;
    }
    const sep = LANGUES[etat.langue].sep;
    if (dernierResultat.issue === 'ok') {
      const { dateFin, dureeMs, controles, controlesDetails } = dernierResultat;
      const heure = formateurCache(
        `heureMaj:${etat.langue}`,
        () => new Intl.DateTimeFormat(ctx.locale(), { hour: '2-digit', minute: '2-digit' }),
      ).format(dateFin);
      const meta = document.createElement('div');
      meta.className = 'cc-maj-meta';
      const dureeTxt = Number.isFinite(dureeMs) ? ` · ${ctx.dec((dureeMs / 1000).toFixed(1))} s` : '';
      meta.textContent = `${heure}${dureeTxt}`;
      detail.append(meta);

      if (controlesDetails.length) {
        const detailsEl = document.createElement('details');
        detailsEl.className = 'cc-maj-controles';
        const sommaire = document.createElement('summary');
        const nbControles = controles || `${controlesDetails.length}`;
        sommaire.textContent = `${tr('maj.controles')}${sep}${nbControles}`;
        const ul = document.createElement('ul');
        for (const ligne of controlesDetails) {
          const li = document.createElement('li');
          li.textContent = ligne;
          ul.append(li);
        }
        detailsEl.append(sommaire, ul);
        detail.append(detailsEl);
      } else {
        const pastille = document.createElement('span');
        const resume = controles || 'OK';
        const estOk = resume === 'OK';
        pastille.className = estOk ? 'cc-pastille cc-ok' : 'cc-pastille cc-ko';
        pastille.textContent = `${tr('maj.controles')}${sep}${resume}`;
        detail.append(pastille);
      }
      detail.hidden = false;
      return;
    }
    if (dernierResultat.issue === 'erreur') {
      const message = document.createElement('div');
      message.className = 'cc-maj-err-msg';
      const prefixe = dernierResultat.etape ? `${dernierResultat.etape}${sep}` : '';
      message.textContent = `${prefixe}${dernierResultat.message}`;
      detail.append(message);
      detail.hidden = false;
      return;
    }
    detail.hidden = true;
  };

  const reglerEtatBoutons = actif => {
    for (const b of boutons) {
      b.disabled = actif;
      if (actif) b.dataset.chargement = 'true';
      else delete b.dataset.chargement;
    }
  };

  bloc.hidden = false;
  for (const b of boutons) b.hidden = false;

  const lancer = async choix => {
    if (estMajEnCours()) return;
    // État de la lecture d'Antigravity donné par le serveur, undefined s'il n'a pas répondu
    let antigravity;
    // Invalide tout chargement encore en vol (ex. démarrage) avant de lancer /api/update.
    const seqMaj = surDebutMaj();
    bloc.dataset.majActif = '1';
    reglerEtatBoutons(true);
    synchroniserBoutonReessayer(true);
    if (progression) progression.hidden = false;
    dernierResultat = null;
    afficherDetail();
    afficherEtat('enCours');
    const debutMs = Date.now();
    if (chronoEl) chronoEl.textContent = '0 s';
    const chronoId = setInterval(() => {
      if (chronoEl) chronoEl.textContent = `${Math.floor((Date.now() - debutMs) / 1000)} s`;
    }, 1000);

    try {
      const reponse = await lancerMajFn(undefined, choix);
      ({ antigravity } = reponse.corps);
      if (reponse.ok) {
        await chargerDonnees({ rechargement: true, chargerLotFn });
        dernierResultat = {
          issue: 'ok',
          dateFin: new Date(),
          dureeMs: Number.isFinite(Number(reponse.corps.dureeMs))
            ? Number(reponse.corps.dureeMs)
            : Date.now() - debutMs,
          controles: reponse.corps.controles || 'OK',
          controlesDetails: Array.isArray(reponse.corps.controlesDetails) ? reponse.corps.controlesDetails : [],
        };
        afficherEtat('ok');
        afficherDetail();
      } else if (reponse.codeHttp === 409) {
        afficherEtat('occupe');
      } else {
        dernierResultat = {
          issue: 'erreur',
          etape: reponse.corps.etape || '',
          message: reponse.corps.message || `HTTP ${reponse.codeHttp}`,
        };
        afficherEtat('erreur');
        afficherDetail();
      }
    } catch (e) {
      dernierResultat = {
        issue: 'erreur',
        etape: '',
        message: e?.message || '',
      };
      afficherEtat('erreur');
      afficherDetail();
    } finally {
      clearInterval(chronoId);
      reglerEtatBoutons(false);
      if (progression) progression.hidden = true;
      surFinMaj(seqMaj, antigravity);
    }
    // Si Actualiser a invalidé le chargement initial avant d'échouer, relancer un chargement pour sortir du squelette.
    if (!etat.charge) {
      await chargerDonnees({ rechargement: false, chargerLotFn });
    }
  };

  // Sans argument : `lancer` recevrait sinon l'événement du clic comme un réglage à enregistrer
  for (const b of boutons) b.addEventListener('click', () => lancer());

  return { afficherDetail, lancer };
}
