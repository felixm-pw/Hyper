// The DM list's order (activity.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const js = ts.transpileModule(readFileSync("src/features/chat/sidebar/activity.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
}).outputText;
const { byActivity } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

let saved;
globalThis.localStorage = { getItem: () => saved ?? null, setItem: (_, v) => void (saved = v) };
const order = (times, reading) =>
  byActivity(Object.entries(times).map(([id, activity]) => ({ id, name: id, activity })), (id) => id === reading)
    .map((r) => r.id).join("");

test("a new message moves its chat to the top", () => {
  saved = undefined;
  assert.equal(order({ a: 30, b: 20, c: 10 }), "abc");
  assert.equal(order({ a: 30, b: 20, c: 40 }, "a"), "cab");
});

test("the chat you're reading stays put, also after you leave it", () => {
  saved = undefined;
  order({ a: 30, b: 20, c: 10 });
  assert.equal(order({ a: 30, b: 20, c: 40 }, "c"), "abc");
  assert.equal(order({ a: 30, b: 20, c: 40 }), "abc");
  assert.equal(order({ a: 30, b: 50, c: 40 }, "c"), "bac");
  assert.equal(order({ a: 30, b: 50, c: 60 }), "cba");
});

test("a newest message that disappears or comes back doesn't move anything", () => {
  saved = undefined;
  order({ a: 30, b: 20, c: 10 });
  assert.equal(order({ a: 0, b: 20, c: 10 }), "abc");
  assert.equal(order({ a: 15, b: 20, c: 10 }), "abc");
  assert.equal(order({ a: 30, b: 20, c: 10 }), "abc");
});
