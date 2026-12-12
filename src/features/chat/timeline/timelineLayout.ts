// Let the browser skip distant rows while keeping find-in-page, selection,
// reply targets and media state intact. Never guess a row's initial size.
export function observeHistory(content: HTMLElement) {
  if (!CSS.supports("content-visibility", "auto")) return () => {};
  // contain-intrinsic-size uses the content box, excluding compact row padding.
  const measure = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const row = entry.target as HTMLElement;
      const { width, height } = entry.contentRect;
      if (!width || !height) continue;
      measure.unobserve(row);
      row.style.setProperty("--row-height", height + "px");
      row.style.setProperty("--row-width", width + "px");
      row.classList.add("distant");
    }
  });
  const visibility = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const row = entry.target as HTMLElement;
      if (entry.isIntersecting || content.childElementCount < 100) {
        measure.unobserve(row);
        row.classList.remove("distant");
      } else {
        measure.observe(row);
      }
    }
  }, { root: content.parentElement, rootMargin: "100% 0px" });
  const watch = (node: Node) => {
    if (node instanceof HTMLElement && node.matches(".msg")) visibility.observe(node);
  };
  const changes = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (node instanceof HTMLElement) {
          visibility.unobserve(node);
          measure.unobserve(node);
        }
      }
      record.addedNodes.forEach(watch);
    }
  });
  changes.observe(content, { childList: true });
  content.childNodes.forEach(watch);
  return () => {
    changes.disconnect();
    measure.disconnect();
    visibility.disconnect();
  };
}
