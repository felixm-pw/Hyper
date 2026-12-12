// Taking links that got a card out of a message's text, so the card stands in
// for the link instead of repeating it.

/** Plain text without the links, tidied ("see  , ok" -> "see, ok"). */
export function stripLinks(text: string, links: string[]): string {
  let out = text;
  for (const link of links) out = out.split(link).join("");
  return tidy(out);
}

/**
 * Sanitised HTML without the links: <a> elements pointing at them are removed
 * along with the bare text. Returns "" when nothing worth showing is left.
 */
export function stripLinksHtml(html: string, links: string[]): string {
  const doc = document.createElement("template");
  doc.innerHTML = html;
  const root = doc.content;
  const wanted = new Set(links);
  root.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href")!;
    if (wanted.has(href) || wanted.has(a.textContent?.trim() ?? "")) a.remove();
  });
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    let t = n.textContent ?? "";
    for (const link of links) t = t.split(link).join("");
    n.textContent = t.replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?;:])/g, "$1");
  }
  const hasMedia = root.querySelector("img, video, audio");
  if (!hasMedia && !(root.textContent ?? "").trim()) return "";
  const div = document.createElement("div");
  div.append(root.cloneNode(true));
  return div.innerHTML.trim();
}

function tidy(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?;:])/g, "$1").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
