// Applique le thème enregistré avant le premier rendu pour éviter tout flash clair/sombre.
// Script classique synchrone chargé dans <head>, compatible avec Content-Security-Policy script-src 'self'.
(() => {
  try {
    const theme = localStorage.getItem('cc-theme');
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.dataset.theme = theme;
    }
  } catch {
    // Stockage local indisponible (navigation privée stricte ou contexte restreint) : repli système.
  }
})();
