const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
// Punctuation that usually ends the sentence rather than the link.
const TRAILING = /[)\].,!?;:'"»”’*~]+$/;

export function* messageLinks(text: string) {
  for (const match of text.matchAll(URL_RE)) {
    const written = match[0].replace(TRAILING, "");
    try {
      const url = new URL(written);
      if (url.protocol === "https:" || url.protocol === "http:") {
        yield { written, url, index: match.index };
      }
    } catch {
      // Leave malformed URLs as literal text.
    }
  }
}
