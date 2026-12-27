// /roll and /flip: what they accept, that they're fair, and that data on a
// message is checked before it's drawn.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const js = ts.transpileModule(readFileSync("src/features/games/games.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
}).outputText;
const { gameText, readGame, runCommand } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

test("reads commands", () => {
  const range = (text) => { const { game } = runCommand(text); return [game.min, game.max]; };
  assert.deepEqual(range("/roll"), [1, 100]);
  assert.deepEqual(range("/ROLL 20"), [1, 20]);
  assert.deepEqual(range("/roll 5-20"), [5, 20]);
  assert.deepEqual(range(" /roll 5 20 "), [5, 20]);
  assert.deepEqual(range("/roll 1000000"), [1, 1_000_000]);
  for (const text of ["/roll 0", "/roll 20-5", "/roll 1000001", "/roll -5", "/roll 1.5", "/roll up", "/flip 3"])
    assert.ok(runCommand(text).error, text);
  for (const text of ["roll", "/rolls", "/rolling", "hi /roll", "//roll", "/flipper", "/shrug"]) assert.equal(runCommand(text), null, text);
});

test("rolls and flips are even", () => {
  const seen = {};
  for (let i = 0; i < 60_000; i++) {
    const { game } = runCommand(i % 2 ? "/roll 6" : "/flip");
    seen[game.result] = (seen[game.result] ?? 0) + 1;
    assert.deepEqual(readGame(JSON.parse(JSON.stringify(game))), game);
  }
  for (let n = 1; n <= 6; n++) assert.ok(Math.abs(seen[n] - 5000) < 400, `${n}: ${seen[n]}`);
  assert.ok(Math.abs(seen.heads - 15_000) < 600, `heads: ${seen.heads}`);
  assert.equal(Object.keys(seen).length, 8);
});

test("other apps get readable text", () => {
  assert.equal(gameText({ id: "abcd", type: "roll", min: 1, max: 100, result: 42 }), "🎲 rolled 42 (1-100)");
  assert.equal(gameText({ id: "abcd", type: "flip", result: "tails" }), "🪙 flipped tails");
});

test("ignores nonsense from other clients", () => {
  const roll = { id: "abcd", type: "roll", min: 1, max: 6, result: 3 };
  assert.ok(readGame(roll));
  for (const bad of [null, 5, "roll", {}, [], { ...roll, result: 7 }, { ...roll, result: "3" }, { ...roll, max: 1e9, result: 1e8 },
    { ...roll, id: undefined }, { ...roll, type: "x" }, { id: "abcd", type: "flip", result: "edge" }]) assert.equal(readGame(bad), undefined);
});
