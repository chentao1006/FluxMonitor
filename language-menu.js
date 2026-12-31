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
  window.addEventListener('pageshow', () => {
    document.querySelectorAll(selector).forEach(menu => { menu.open = false; });
  });
})();
