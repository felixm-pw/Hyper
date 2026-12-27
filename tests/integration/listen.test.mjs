// Two (or more) Listen Together sessions talking over a fake network with
// delays and clocks that disagree.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const js = ts.transpileModule(readFileSync("src/features/listen/sync.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
}).outputText;
const { createSession, MAX_QUEUE } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

const V = (n) => String(n).padStart(11, "v");
function network(delay = 80) {
  let time = 1_800_000_000_000;
  const people = [], mail = [];
  let biggest = 0;
  function person(name, skew = 0) {
    const me = { userId: `@${name}:x`, deviceId: name.toUpperCase() };
    const p = { me, online: true, skew };
    p.s = createSession({
      me, now: () => time + skew, changed() {},
      send(content, to) {
        const text = JSON.stringify(content);
        biggest = Math.max(biggest, text.length);
        for (const other of people) {
          if (other === p || (to && !to.some((t) => t.userId === other.me.userId && t.deviceId === other.me.deviceId))) continue;
          mail.push({ at: time + delay, from: me, to: other, content: JSON.parse(text) });
        }
      },
    });
    people.push(p);
    return p;
  }
  function run(ms) {
    for (const end = time + ms; time < end; time += 10) {
      for (const m of mail.filter((m) => m.at <= time && m.to.online)) {
        mail.splice(mail.indexOf(m), 1);
        m.to.s.receive(m.from, m.content);
      }
      if (time % 5000 === 0) for (const p of people) if (p.online) p.s.tick();
    }
  }
  return { person, run, mail, biggest: () => biggest };
}
const queue = (p) => p.s.queue().map((s) => s.video);
const same = (...ps) => {
  for (const p of ps.slice(1)) {
    assert.deepEqual(queue(p), queue(ps[0]));
    assert.deepEqual(p.s.playing()?.song, ps[0].s.playing()?.song);
    assert.equal(p.s.playing()?.playing, ps[0].s.playing()?.playing);
    assert.ok(Math.abs(p.s.position() - ps[0].s.position()) < 0.05, `${p.s.position()} vs ${ps[0].s.position()}`);
  }
};

test("someone joining late lands on the same song and moment, whatever their clock says", () => {
  const n = network(), a = n.person("a"), b = n.person("b", 47_000);
  a.s.join();
  a.s.add([V(1), V(2), V(3)]);
  n.run(60_000);
  assert.deepEqual(b.s.listeners(), ["@a:x"]);
  b.s.watch(true);
  b.s.join();
  n.run(1000);
  same(a, b);
  assert.deepEqual(a.s.listeners().sort(), ["@a:x", "@b:x"]);
  assert.ok(b.s.position() > 55);
  b.s.set(false);
  n.run(300);
  same(a, b);
  a.s.set(true, 120);
  n.run(300);
  same(a, b);
});

test("a clock hours out still works", () => {
  const n = network(), a = n.person("a"), b = n.person("b", -5 * 3600_000);
  a.s.join();
  a.s.add([V(1), V(2)]);
  n.run(3000);
  b.s.watch(true);
  b.s.join();
  n.run(3000);
  same(a, b);
  b.s.add([V(3)]);
  n.run(300);
  same(a, b);
  assert.deepEqual(queue(a), [V(2), V(3)]);
});

test("changes made at the same moment both survive", () => {
  const n = network(), a = n.person("a"), b = n.person("b"), c = n.person("c");
  for (const p of [a, b, c]) p.s.join();
  n.run(1000);
  a.s.add([V(1)]); // both start the first song at once
  b.s.add([V(2)]);
  n.run(1000);
  same(a, b, c);
  assert.equal([a.s.playing().song.video, ...queue(a)].sort().join(), [V(1), V(2)].join());
  a.s.add([V(3), V(4)]);
  b.s.add([V(5)]);
  n.run(1000);
  same(a, b, c);
  assert.equal(queue(a).length, 4);
  // everyone's player reaches the end at once: one song on, not three
  const was = a.s.playing().song.id;
  for (const p of [a, b, c]) p.s.next(was);
  n.run(1000);
  same(a, b, c);
  assert.equal(queue(a).length, 3);
  // two different picks: one plays, the other stays queued
  const now = a.s.playing().song.id, [x, y] = a.s.queue();
  a.s.next(now, x.id);
  b.s.next(now, y.id);
  n.run(1000);
  same(a, b, c);
  assert.equal(queue(a).length, 2);
});

test("a lost message is caught up", () => {
  const n = network(), a = n.person("a"), b = n.person("b");
  a.s.join(); b.s.join();
  n.run(1000);
  a.s.add([V(1), V(2)]);
  n.mail.length = 0;
  n.run(35_000);
  same(a, b);
  assert.deepEqual(queue(b), [V(2)]);
});

test("coming back online finds the session; leaving ends it", () => {
  const n = network(), a = n.person("a"), b = n.person("b");
  b.online = false;
  a.s.join();
  a.s.add([V(1), V(2)]);
  n.run(600_000);
  b.online = true;
  n.run(1000);
  assert.deepEqual(b.s.listeners(), ["@a:x"]);
  same(a, b);
  b.s.join();
  n.run(500);
  a.s.leave();
  n.run(500);
  assert.deepEqual(b.s.listeners(), ["@b:x"]);
  assert.deepEqual(queue(b), [V(2)]);
  b.s.leave();
  n.run(500);
  assert.equal(a.s.playing(), null);
  assert.deepEqual(a.s.listeners(), []);
});

test("a big playlist fits in messages, and the queue has a limit", () => {
  const n = network(), a = n.person("a"), b = n.person("b");
  a.s.join();
  assert.equal(a.s.add(Array.from({ length: 700 }, (_, i) => V(i))), MAX_QUEUE);
  b.s.join();
  n.run(1000);
  same(a, b);
  assert.ok(n.biggest() < 30_000, String(n.biggest()));
});

test("junk is ignored, and only listeners can change things", () => {
  const n = network(), a = n.person("a");
  a.s.join();
  a.s.add([V(1)]);
  const from = { userId: "@z:x", deviceId: "Z" };
  const base = { v: 1, sent: 1_800_000_000_000, joined: true };
  for (const m of [null, 3, "x", {}, { ...base, add: [["../x", "<script>", 1, "a"], null, 4] },
    { ...base, play: { rev: 9e99, author: "z", song: null, playing: true, position: 0 } },
    { ...base, play: { rev: 5, author: "z", song: ["bad"], playing: true, position: 0 } },
    { ...base, play: { rev: 5, author: "z", song: null, playing: true, position: NaN } },
    { ...base, joined: false, play: { rev: 5, author: "z", song: null, playing: false, position: 0 } }])
    a.s.receive(from, m);
  assert.equal(a.s.playing().song.video, V(1));
  assert.equal(a.s.playing().playing, true);
  assert.deepEqual(queue(a), []);
});
