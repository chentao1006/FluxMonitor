/* Native details keeps language links usable without JavaScript. */
(() => {
  const selector = 'details.site-language[open], details.guide-language[open], details.language[open]';
  function closeOutside(event) {
    document.querySelectorAll(selector).forEach(menu => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  }
  document.addEventListener('pointerdown', closeOutside, true);
  document.addEventListener('click', closeOutside, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll(selector).forEach(menu => {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    });
  });
  // Remember a deliberate language selection from home, guides, blog or privacy.
  document.addEventListener('click', event => {
    const choice = event.target.closest?.('details.site-language a[hreflang], details.guide-language a[hreflang], details.language a[hreflang], details.privacy-language [data-lang]');
    if (!choice) return;
    const value = choice.hreflang || choice.dataset.lang;
    if (value) { try { localStorage.setItem('flux-user-language-v2', value); } catch (_) {} }
  });
  window.addEventListener('pageshow', () => {
    document.querySelectorAll(selector).forEach(menu => { menu.open = false; });
  });
})();
