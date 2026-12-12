const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
/** OS "reduce motion", or Hyper's own setting (prefs.ts puts a class on <html>). */
export const reducedMotion = () =>
  reduced.matches || document.documentElement.classList.contains("reduce-motion");
