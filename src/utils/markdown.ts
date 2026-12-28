// Markdown in messages: **bold**, *italic*, ~~struck~~, `code`, ``` blocks,
// # headings, > quotes, lists, --- dividers and [links](https://…).
//
// Built from the message's plain text, so everything ends up escaped and the
// only tags are the ones written here. It never goes back over text it has
// tried, so a long message made to be slow isn't.

import { escapeEmojiText as escape } from "./emoji";
import { messageLinks } from "./links";

export type Part = { html: string } | { code: string; lang: string };
export type Options = {
  /** A custom emoji's picture. */
  emoji?: (code: string) => string | null | undefined;
  /** Links to leave out: they have a card. */
  hide?: string[];
  /** For sending: no attributes that are only about showing it here. */
  matrix?: boolean;
};
export type Rendered = {
  parts: Part[];
  /** It has formatting (more than links and emoji). */
  rich: boolean;
  /** The links written out in the text, not in code or behind a [name]. */
  links: string[];
};

type Fence = { from: number; to: number; code: string; lang: string };

/** ``` blocks. One that's never closed is just text. */
function fences(body: string): Fence[] {
  const runs = [...body.matchAll(/`{3,}/g)].map((m) => ({ at: m.index, n: m[0].length }));
  const found: Fence[] = [];
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    let j = i + 1;
    while (j < runs.length && runs[j].n < open.n) j++;
    if (j >= runs.length) continue;
    const inside = body.slice(open.at + open.n, runs[j].at);
    if (!inside.trim()) continue;
    const lang = /^[ \t]*([\w+#.-]{1,20})[ \t]*\r?\n/.exec(inside);
    found.push({
      from: open.at,
      to: runs[j].at + runs[j].n,
      lang: lang?.[1].toLowerCase() ?? "",
      code: (lang ? inside.slice(lang[0].length) : inside.replace(/^[ \t]*\r?\n/, "")).replace(/\r\n/g, "\n").replace(/\n[ \t]*$/, ""),
    });
    i = j;
  }
  return found;
}

/** The end of `text` is inside a ``` block that's still open (while typing). */
export function inOpenFence(text: string): boolean {
  let open = 0;
  for (const m of text.matchAll(/`{3,}/g)) open = open ? (m[0].length >= open ? 0 : open) : m[0].length;
  return open > 0;
}

const ATOM = "\uFFFC"; // stands in for something finished (a link, an emoji)
const SHRUG = "¯\\_(ツ)_/¯";
const NAMED = /\[([^[\]\n]{1,300})\]\((https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*)\)/y;
const EMOJI = /:([\w.+-]+):/y;
const WORD = /[A-Za-z0-9_]/;
const TAGS: Record<string, [string, string]> = {
  "***": ["<strong><em>", "</em></strong>"], "___": ["<strong><em>", "</em></strong>"],
  "**": ["<strong>", "</strong>"], "__": ["<strong>", "</strong>"],
  "*": ["<em>", "</em>"], _: ["<em>", "</em>"], "~~": ["<del>", "</del>"],
};

class Renderer {
  rich = false;
  links: string[] = [];
  hidden = false; // the last line had a link taken out
  constructor(private opts: Options) {}

  private anchor(url: string, text: string) {
    return `<a href="${escape(url)}"${this.opts.matrix ? "" : ' target="_blank" rel="noopener noreferrer"'}>${text}</a>`;
  }

  /** One line. First whatever must not be looked into any further, then emphasis. */
  line(src: string): string {
    this.hidden = false;
    let s = "";
    const atoms = new Map<number, string>();
    const atom = (html: string) => {
      atoms.set(s.length, html);
      s += ATOM;
    };
    const links = new Map([...messageLinks(src)].map((l) => [l.index, l]));
    const ticks = new Set<number>(); // lengths of ` runs with no partner further on
    for (let i = 0; i < src.length; ) {
      const c = src[i];
      const link = links.get(i);
      if (link) {
        i += link.written.length;
        this.links.push(link.written);
        if (!this.opts.hide?.includes(link.written)) {
          atom(this.anchor(link.url.href, escape(link.written)));
          continue;
        }
        // Its card stands in for it: close the gap ("see  , ok" → "see, ok").
        this.hidden = true;
        while (src[i] === " " && (!s || s.endsWith(" "))) i++;
        if (/[.,!?;:]|^$/.test(src[i] ?? "")) s = s.trimEnd();
        continue;
      }
      if (c === "`") {
        let n = 1;
        while (src[i + n] === "`") n++;
        let end = -1;
        if (!ticks.has(n)) {
          for (let j = i + n; j < src.length; ) {
            if (src[j] !== "`") { j++; continue; }
            let m = 1;
            while (src[j + m] === "`") m++;
            if (m === n) { end = j; break; }
            j += m;
          }
          if (end < 0) ticks.add(n);
        }
        if (end >= 0 && src.slice(i + n, end).trim()) {
          const code = src.slice(i + n, end);
          atom(`<code>${escape(/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code)}</code>`);
          this.rich = true;
          i = end + n;
          continue;
        }
        s += src.slice(i, i + n);
        i += n;
        continue;
      }
      if (src.startsWith(SHRUG, i)) {
        atom(SHRUG);
        i += SHRUG.length;
        continue;
      }
      if (c === "\\" && /[\\`*_~[\]#>]/.test(src[i + 1] ?? "")) {
        atom(escape(src[i + 1]));
        this.rich = true;
        i += 2;
        continue;
      }
      if (c === "[") {
        NAMED.lastIndex = i;
        const m = NAMED.exec(src);
        const url = m && URL.canParse(m[2]) && new URL(m[2]).href;
        if (url) {
          atom(this.anchor(url, escape(m[1])));
          this.rich = true;
          i += m[0].length;
          continue;
        }
      }
      if (c === ":") {
        EMOJI.lastIndex = i;
        const m = EMOJI.exec(src);
        const url = m && this.opts.emoji?.(m[1]);
        if (url) {
          atom(`<img data-mx-emoticon src="${escape(url)}" alt="${m[0]}" title="${m[0]}" height="32">`);
          i += m[0].length;
          continue;
        }
      }
      s += c;
      i++;
    }
    return this.emphasis(s, atoms, 0, s.length, 0);
  }

  private emphasis(s: string, atoms: Map<number, string>, from: number, to: number, depth: number): string {
    let out = "";
    let plain = from;
    const text = (end: number) => {
      for (let i = plain; i < end; i++) out += atoms.get(i) ?? escape(s[i]);
    };
    const failed = new Set<string>(); // no end for it from here on, so none further on either
    const run = (i: number) => {
      let n = 1;
      while (i + n < to && s[i + n] === s[i]) n++;
      return n;
    };
    for (let i = from; i < to; ) {
      const c = s[i];
      if ((c !== "*" && c !== "_" && c !== "~") || atoms.has(i)) { i++; continue; }
      const n = run(i);
      let done = false;
      if (depth < 6 && n <= 3 && !(i > 0 && WORD.test(s[i - 1])) && i + n < to && !/\s/.test(s[i + n])) {
        for (const k of c === "~" ? [2] : n === 3 ? [3, 2, 1] : [n]) {
          const mark = c.repeat(k);
          if (n < k || failed.has(mark)) continue;
          const end = this.close(s, atoms, i + n, to, c, k);
          if (end < 0) { failed.add(mark); continue; }
          if (!/[\p{L}\p{N}\p{Extended_Pictographic}\uFFFC]/u.test(s.slice(i + k, end))) continue; // *_*
          text(i);
          const [open, shut] = TAGS[mark];
          out += open + this.emphasis(s, atoms, i + k, end, depth + 1) + shut;
          this.rich = true;
          i = plain = end + k;
          done = true;
          break;
        }
      }
      if (!done) i += n;
    }
    text(to);
    return out;
  }

  /** Where the closing mark starts, or -1. */
  private close(s: string, atoms: Map<number, string>, from: number, to: number, c: string, k: number): number {
    for (let j = from; j < to; ) {
      if (s[j] !== c || atoms.has(j)) { j++; continue; }
      let n = 1;
      while (j + n < to && s[j + n] === c) n++;
      const after = s[j + n] ?? "";
      if ((n === k || n >= 3) && n >= k && !/\s/.test(s[j - 1]) && !WORD.test(after)) return j + n - k;
      j += n;
    }
    return -1;
  }

  /** Lines between code blocks: paragraphs, headings, quotes, lists. */
  lines(lines: string[], depth = 0): string {
    let html = "";
    let inline = false; // the last thing was plain lines: the next needs a <br>
    const block = (b: string) => {
      html = html.replace(/(<br>)+$/, "") + b;
      inline = false;
      this.rich = true;
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const heading = /^(#{1,3}) +(\S.*)$/.exec(line);
      if (heading) {
        const h = `h${heading[1].length}`;
        block(`<${h}>${this.line(heading[2])}</${h}>`);
      } else if (RULE.test(line)) {
        block("<hr>");
      } else if (depth < 3 && /^> /.test(line)) {
        const quoted: string[] = [];
        for (; i < lines.length && /^>( |$)/.test(lines[i]); i++) quoted.push(lines[i].slice(2));
        i--;
        block(`<blockquote>${this.lines(quoted, depth + 1)}</blockquote>`);
      } else if (LIST.test(line)) {
        const items: string[] = [];
        for (; i < lines.length && LIST.test(lines[i]); i++) items.push(lines[i]);
        i--;
        block(this.list(items));
      } else {
        const text = this.line(line);
        if (this.hidden && !text.trim()) continue; // the line was just that link
        if (!inline && !text && html) continue; // the blank line after a block
        html += (inline ? "<br>" : "") + text;
        inline = true;
      }
    }
    return html;
  }

  private list(lines: string[]): string {
    let html = "";
    const open: { indent: number; tag: string }[] = [];
    const shut = () => { html += `</li></${open.pop()!.tag}>`; };
    for (const line of lines) {
      const [, space, mark, text] = LIST.exec(line)!;
      const indent = space.replaceAll("\t", "    ").length;
      const tag = /\d/.test(mark) ? "ol" : "ul";
      while (open.length > 1 && indent < open.at(-1)!.indent) shut();
      const last = open.at(-1);
      if (!last || (indent >= last.indent + 2 && open.length < 5)) {
        const start = parseInt(mark);
        html += tag === "ol" && start !== 1 ? `<ol start="${start}">` : `<${tag}>`;
        open.push({ indent, tag });
      } else if (last.tag !== tag) {
        shut();
        html += tag === "ol" && parseInt(mark) !== 1 ? `<ol start="${parseInt(mark)}">` : `<${tag}>`;
        open.push({ indent, tag });
      } else html += "</li>";
      html += `<li>${this.line(text)}`;
    }
    while (open.length) shut();
    return html;
  }
}
/** --- (or longer) on a line of its own. Not ***, which people write on its own to mean something else. */
const RULE = /^ {0,3}-(?: *-){2,}[ \t\r]*$/;
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(\S.*)$/;

export function render(body: string, opts: Options = {}): Rendered {
  const out = new Renderer(opts);
  const parts: Part[] = [];
  const text = (from: number, to: number, first: boolean, last: boolean) => {
    let s = body.slice(from, to);
    // The code block makes its own lines.
    if (!first) s = s.replace(/^[ \t]*\n/, "");
    if (!last) s = s.replace(/\n[ \t]*$/, "");
    if (!s.trim()) return;
    const html = out.lines(s.split("\n"));
    if (html.trim()) parts.push({ html });
  };
  let at = 0;
  for (const f of fences(body)) {
    text(at, f.from, at === 0, false);
    parts.push({ code: f.code, lang: f.lang });
    out.rich = true;
    at = f.to;
  }
  text(at, body.length, at === 0, true);
  return { parts, rich: out.rich, links: out.links };
}

/** Matrix allows 64 KB for a whole message, encrypted: past this it goes without the formatted copy. */
const MAX_BYTES = 40_000;
/** A message's `formatted_body`, for other apps; undefined if plain text says it all. */
export function matrixHtml(body: string, emoji: Options["emoji"], copies = 1): string | undefined {
  const { parts, rich } = render(body, { emoji, matrix: true });
  const html = parts
    .map((p) => ("code" in p ? `<pre><code${p.lang ? ` class="language-${escape(p.lang)}"` : ""}>${escape(p.code)}\n</code></pre>` : p.html))
    .join("");
  if (!rich && !html.includes("<img ")) return undefined;
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  return (bytes(body) + bytes(html)) * copies > MAX_BYTES ? undefined : html;
}

/** A message in one line of plain words, for quotes and previews. */
export function preview(body: string): string {
  const [first] = fences(body);
  const text = first && !body.slice(0, first.from).trim() ? first.code : body;
  const line = text.split("\n").find((l) => l.trim() && !/^>( |$)/.test(l) && !RULE.test(l)) ?? "";
  if (first && text === first.code) return line.trim();
  return line
    .replace(/^\s*#{1,3} +/, "")
    .replace(/\[([^[\]]+)\]\(https?:[^)\s]+\)/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1")
    .replace(/(\*{1,3}|~~|__)(?=\S)([^*~]+?)\1(?![\w])/g, "$2")
    .trim();
}

/** Pasted text that's most likely code: several lines, most of them looking the part. */
export function looksLikeCode(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length < 2) return false;
  const sure =
    /[;{}]\s*$|^\s*[)}\]]+[;,)]*\s*$|=>|^\s*<\/?[A-Za-z][\w-]*(\s[^<>]*)?\/?>|^\s*(#include|#!|\/\/|\/\*|\*\/|@\w+)|^\s*(import|from|export|const|let|var|function|class|interface|type|def|return|if|elif|else|for|while|switch|try|public|private|static|fn|use|impl|struct|enum|package|func)\b.*[({[=:;<"']|^\s*[\w.$[\]]+\s*[-+*/|&]?=\s*\S|^\s*[\w.$]+\([^)]*\)\s*$|^\s*"[^"]+"\s*:|^\s*(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE)\s/;
  const looks = lines.filter((l) => sure.test(l)).length;
  const indented = lines.filter((l) => /^(\t| {2,})\S/.test(l) && !LIST.test(l)).length;
  // Two sure lines, or one that opens a block with the rest under it.
  const enough = looks >= 2 || (looks === 1 && indented > 0 && /[:{(]\s*$/.test(lines[0]) && sure.test(lines[0]));
  return enough && (looks + indented * 0.5) / lines.length >= 0.5;
}
