import { messageLinks } from "./links";

// Build Matrix emoji markup from literal text. Only the resolver supplies
// image URLs (MXC on send, trusted platform media URLs on display).
export const escapeEmojiText = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function substituteEmoji(body: string, resolve: (code: string) => string | null | undefined) {
  let found = false;
  const html = escapeEmojiText(body).replace(/:([\w.+-]+):/g, (token, code) => {
    const url = resolve(code);
    if (!url) return token;
    found = true;
    return `<img data-mx-emoticon src="${escapeEmojiText(url)}" alt="${token}" title="${token}" height="32">`;
  });
  return found ? html.replaceAll("\n", "<br>") : undefined;
}

// Split raw text before escaping it so query strings survive intact and
// shortcode-like text within a URL never turns into an image.
export function messageHtml(body: string, resolve: (code: string) => string | null | undefined) {
  const render = (text: string) => substituteEmoji(text, resolve) ?? escapeEmojiText(text).replaceAll("\n", "<br>");
  let html = "";
  let offset = 0;
  for (const { written, url, index } of messageLinks(body)) {
    html += render(body.slice(offset, index));
    html += `<a href="${escapeEmojiText(url.href)}" target="_blank" rel="noopener noreferrer">${escapeEmojiText(written)}</a>`;
    offset = index + written.length;
  }
  return offset ? html + render(body.slice(offset)) : substituteEmoji(body, resolve);
}
