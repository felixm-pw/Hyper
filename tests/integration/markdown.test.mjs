// Markdown in messages: what becomes what, that nothing gets through
// unescaped, and that long nasty messages don't hang.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const load = (path, swap = (s) => s) => {
  const js = ts.transpileModule(swap(readFileSync(path, "utf8")), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
  }).outputText;
  return "data:text/javascript;base64," + Buffer.from(js).toString("base64");
};
const links = load("src/utils/links.ts");
const emoji = load("src/utils/emoji.ts", (s) => s.replace('"./links"', JSON.stringify(links)));
const { inOpenFence, looksLikeCode, matrixHtml, preview, render } = await import(
  load("src/utils/markdown.ts", (s) => s.replace('"./links"', JSON.stringify(links)).replace('"./emoji"', JSON.stringify(emoji))));

const one = (text, opts) => {
  const { parts } = render(text, { matrix: true, ...opts });
  assert.equal(parts.length, 1, text);
  return parts[0].html;
};
const same = (text) => assert.equal(one(text).replaceAll("<br>", "\n"), text);

test("emphasis", () => {
  assert.equal(one("**bold** and *it* and _it_ and ~~no~~"), "<strong>bold</strong> and <em>it</em> and <em>it</em> and <del>no</del>");
  assert.equal(one("***both***"), "<strong><em>both</em></strong>");
  assert.equal(one("**bold *it***"), "<strong>bold <em>it</em></strong>");
  assert.equal(one("*it **bold***"), "<em>it <strong>bold</strong></em>");
  assert.equal(one("(**a**, *b*)"), "(<strong>a</strong>, <em>b</em>)");
  assert.equal(one("**🔥**"), "<strong>🔥</strong>");
});

test("leaves ordinary text alone", () => {
  for (const text of ["2 * 3 * 4", "2*3*4", "snake_case_name", "*_*", "-_-", "^_^", "T_T", "~5 ~6", "a ** b", "**", "****", "***",
    "¯\\_(ツ)_/¯", "`", "``` never closed", "#hashtag", "#1 fan", "-5 degrees", ">_<", ">:(", "1.5", "5 > 3", "C:\\new\\folder", "*open", "[a](b)", "12:30:00"]) {
    assert.equal(one(text), text.replaceAll(">", "&gt;").replaceAll("<", "&lt;"), text);
    assert.equal(matrixHtml(text), undefined, text);
  }
  same("two\nlines\n\nand a gap");
});

test("code", () => {
  assert.equal(one("run `a **b** <c>` now"), "run <code>a **b** &lt;c&gt;</code> now");
  assert.equal(one("``a`b``"), "<code>a`b</code>");
  assert.deepEqual(render("```js\nlet a = 1;\n\n  b\n```").parts, [{ code: "let a = 1;\n\n  b", lang: "js" }]);
  assert.deepEqual(render("see:\n```\n**x**\n```\ndone").parts, [{ html: "see:" }, { code: "**x**", lang: "" }, { html: "done" }]);
  assert.deepEqual(render("```one line```").parts, [{ code: "one line", lang: "" }]);
  assert.deepEqual(render("````\n```\n````").parts, [{ code: "```", lang: "" }]);
  assert.deepEqual(render("```C++\nint a;\n```").parts, [{ code: "int a;", lang: "c++" }]);
  assert.equal(matrixHtml("```ts\na < b\n```"), '<pre><code class="language-ts">a &lt; b\n</code></pre>');
});

test("headings, quotes and lists", () => {
  assert.equal(one("# Big *one*\ntext"), "<h1>Big <em>one</em></h1>text");
  assert.equal(one("a\n\n## b\n\nc"), "a<h2>b</h2>c");
  assert.equal(one("> a\n> b\nc"), "<blockquote>a<br>b</blockquote>c");
  assert.equal(one("- a\n- b\n  - c\n- d"), "<ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul>");
  assert.equal(one("3. a\n4. b"), '<ol start="3"><li>a</li><li>b</li></ol>');
  assert.equal(one("- a\n1. b"), "<ul><li>a</li></ul><ol><li>b</li></ol>");
});

test("dividers", () => {
  const html = (s) => render(s).parts.map((p) => p.html).join("|");
  assert.equal(html("## RPC\n\n---\n\nList users"), "<h2>RPC</h2><hr>List users");
  assert.equal(html("a\n---\nb"), "a<hr>b");
  for (const s of ["---", "-----", "- - -", "--- "]) assert.equal(html(s), "<hr>", s);
  for (const s of ["--", "***", "___", "--- x", "a ---", "-- -x"]) assert.ok(!html(s).includes("<hr>"), s);
  assert.equal(render("```\n---\n```").parts[0].code, "---");
  assert.equal(matrixHtml("a\n---\nb"), "a<hr>b");
  assert.equal(preview("---\nhello"), "hello");
});

test("links", () => {
  assert.equal(one("**https://a.example/x_y_z**"), '<strong><a href="https://a.example/x_y_z">https://a.example/x_y_z</a></strong>');
  assert.equal(one("[a *b*](https://a.example/(x))"), '<a href="https://a.example/(x)">a *b*</a>');
  assert.equal(one("[x](javascript:alert(1))"), "[x](javascript:alert(1))");
  assert.deepEqual(render("https://a.example `https://b.example` [c](https://c.example)\n```\nhttps://d.example\n```").links, ["https://a.example"]);
  const hide = ["https://a.example"];
  assert.equal(one("see https://a.example , ok", { hide }), "see, ok");
  assert.equal(one("one\nhttps://a.example\ntwo", { hide }), "one<br>two");
  assert.deepEqual(render(" https://a.example ", { hide }).parts, []);
});

test("custom emoji", () => {
  const emoji = (code) => (code === "a_b" ? "mxc://x/y" : null);
  const img = '<img data-mx-emoticon src="mxc://x/y" alt=":a_b:" title=":a_b:" height="32">';
  assert.equal(matrixHtml("hi :a_b: :c_d:", emoji), `hi ${img} :c_d:`);
  assert.equal(matrixHtml("*:a_b:*", emoji), `<em>${img}</em>`);
  assert.equal(matrixHtml("`:a_b:`", emoji), "<code>:a_b:</code>");
});

test("nothing gets through unescaped", () => {
  const nasty = '<img src=x onerror=alert(1)> "&';
  const wraps = [(s) => s, (s) => `**${s}**`, (s) => `\`${s}\``, (s) => `# ${s}`, (s) => `- ${s}`, (s) => `> ${s}`, (s) => `[${s}](https://a.example/"><b>)`, (s) => "~~`" + s + "`~~\uFFFC", (s) => `\\*${s}`];
  for (const wrap of wraps) {
    for (const p of render(wrap(nasty)).parts) {
      const tags = p.html.match(/<[^>]*>/g) ?? [];
      for (const t of tags) assert.match(t, /^<\/?(strong|em|del|code|h1|ul|li|blockquote|a|br)( (href="https:[^"<>]*"|target="_blank"|rel="noopener noreferrer"))*>$/, t);
    }
  }
  assert.ok(!matrixHtml('```x"><b>\nhi\n```')?.includes("<b>"));
});

test("long nasty messages stay quick", () => {
  const n = 60_000;
  const of = (s) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
  for (const s of ["*", "*a ", "**a ", "_a *b ~~c ", "`a ``b ", "[", "[a](", "[a](https://a.example/(", "\\", ":a", "> ", "- a\n", "```a ", "`".repeat(300) + " ", "*a* ", "***a** ", "~~a", "https://a.example/*"]) {
    const started = performance.now();
    render(of(s));
    preview(of(s));
    looksLikeCode(of(s));
    looksLikeCode(of(s).replaceAll(" ", "\n"));
    assert.ok(performance.now() - started < 1500, `${JSON.stringify(s.slice(0, 20))} took ${Math.round(performance.now() - started)} ms`);
  }
  assert.equal(matrixHtml("**a** ".repeat(8000)), undefined); // too big to send twice
});

test("previews", () => {
  assert.equal(preview("```js\nlet a = 1;\n```"), "let a = 1;");
  assert.equal(preview("# **Hey** `you`, [here](https://a.example)"), "Hey you, here");
  assert.equal(preview("> quoted\nanswer"), "answer");
  assert.equal(preview("snake_case 2*3*4"), "snake_case 2*3*4");
});

test("spots pasted code, not prose", () => {
  for (const code of ["const a = 1;\nconst b = 2;", "def f(x):\n    return x + 1", "<div>\n  <p>hi</p>\n</div>", '{\n  "a": 1,\n  "b": [2]\n}',
    "#include <stdio.h>\nint main() {\n  return 0;\n}", "SELECT * FROM a\nWHERE b = 1;", ".a {\n  color: red;\n}", "if (a) {\n  b();\n}"]) assert.ok(looksLikeCode(code), code);
  for (const text of ["hello\nthere", "Shopping:\n- milk\n- eggs\n- bread", "for tomorrow\nif you can, bring snacks\nlet me know", "a poem\n  with indents\n  and more",
    "https://a.example\nhttps://b.example/?a=b", "From: me\nTo: you\nSubject: hi", "const a = 1;"]) assert.ok(!looksLikeCode(text), text);
});

test("knows when a code block is still open", () => {
  for (const t of ["```", "hi ```js\nlet a", "```a```\n```"]) assert.ok(inOpenFence(t), t);
  for (const t of ["", "`a`", "```a```", "```js\na\n```\n"]) assert.ok(!inOpenFence(t), t);
});
