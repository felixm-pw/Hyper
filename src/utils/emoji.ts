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
