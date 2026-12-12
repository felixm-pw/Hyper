import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import test from "node:test";
import ts from "typescript";

const source = resolve("src");
const desktop = resolve(source, "platform/desktop") + sep;
const entry = resolve(source, "platform/index.ts");
const files = readdirSync(source, { recursive: true })
  .filter(file => /\.tsx?$/.test(file))
  .map(file => resolve(source, file));
const read = file => readFileSync(file, "utf8");

test("only the desktop adapter loads Tauri and only the platform entry selects the adapter", () => {
  for (const file of files) {
    if (file.startsWith(desktop)) continue;
    for (const { fileName } of ts.preProcessFile(read(file), true, true).importedFiles) {
      assert.ok(!fileName.startsWith("@tauri-apps/"), file);
      const path = fileName.startsWith("@/") ? resolve(source, fileName.slice(2)) : resolve(dirname(file), fileName);
      if (file !== entry) assert.ok(!(path + sep).startsWith(desktop), file);
      if (file.startsWith(resolve(source, "platform/contracts") + sep)) {
        assert.match(fileName, /^(?:@\/types|\.\/)/, file);
      }
    }
  }
});

test("desktop commands match Rust's registered handlers", () => {
  const rust = read("src-tauri/src/lib.rs");
  const handlers = rust.match(/tauri::generate_handler!\[([\s\S]+?)\]/)[1];
  const registered = handlers.split(",").map(path => path.trim().split("::").pop()).filter(Boolean);
  const invoked = new Set();
  for (const file of files.filter(path => path.startsWith(desktop))) {
    const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(tree) === "invoke") {
        const command = node.arguments[0];
        assert.ok(ts.isStringLiteral(command), "Expected a literal command in " + file);
        invoked.add(command.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  assert.ok(invoked.size);
  assert.deepEqual([...invoked].sort(), registered.sort());
});
