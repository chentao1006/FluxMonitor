(() => {
  const paths = __PATHS__;
  const key = "__STORAGE_KEY__";
  function supported(value) {
    const lang = (value || "").trim().toLowerCase().replace(/_/g, "-");
    if (lang === "zh-hant" || /^zh-(?:hant(?:-|$)|tw$|hk$|mo$)/.test(lang)) return "zh-hant";
    if (lang === "zh" || /^zh-(?:hans(?:-|$)|cn$|sg$)/.test(lang)) return "zh";
    if (lang === "pt" || lang === "pt-br") return paths["pt-br"] ? "pt-br" : null;
    const primary = lang.split("-")[0];
    return Object.hasOwn(paths, primary) && primary !== "zh" ? primary : null;
  }
  document.addEventListener("click", event => {
    const link = event.target.closest?.("a[data-homepage-language]");
    if (!link) return;
    const locale = supported(link.dataset.homepageLanguage);
    if (!locale) return;
    try { localStorage.setItem(key, locale); } catch (_) {}
  });
  // The explicit paths are never redirected, including the default-language alias.
  if (window.location.pathname !== "/") return;
  const url = new URL(window.location.href);
  const explicit = supported(url.searchParams.get("lang"));
  let remembered = null;
  try { remembered = supported(localStorage.getItem(key)); } catch (_) {}
  const preferences = navigator.languages?.length ? navigator.languages : [navigator.language];
  const system = Array.from(preferences).map(supported).find(Boolean);
  const locale = explicit || remembered || system || "__DEFAULT__";
  if (!explicit && locale === "__DEFAULT__") return;
  if (explicit) url.searchParams.delete("lang");
  window.location.replace(paths[locale] + url.search + url.hash);
})();
