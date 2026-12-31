// Apply the saved theme before first render to avoid a light/dark flash.
// Classic synchronous script loaded in <head>, compatible with Content-Security-Policy script-src 'self'.
(() => {
  try {
    const theme = localStorage.getItem('cc-theme');
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.dataset.theme = theme;
    }
  } catch {
    // Local storage unavailable (strict private browsing or restricted context): fall back to system theme.
  }
})();
