// Signing devices out on the web version (removeDevice.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const js = ts.transpileModule(readFileSync("src/platform/web/removeDevice.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
}).outputText;
const { removeDevice } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

const asks = (stage) => Object.assign(Error("401"), { data: { session: "s1", flows: [{ stages: [stage] }] } });
function server({ meta, stage, password }) {
  const calls = [];
  return {
    calls,
    getSafeUserId: () => "@me:x",
    getAuthMetadata: async () => { if (!meta) throw Error("404"); return meta; },
    deleteDevice: async (id, auth) => {
      calls.push({ id, auth });
      if (stage && (!auth || auth.password !== password)) throw asks(stage);
    },
  };
}

test("a password server asks for it, then deletes the device", async () => {
  const c = server({ stage: "m.login.password", password: "pw" });
  await assert.rejects(removeDevice(c, "A"), { message: "PASSWORD" });
  await assert.rejects(removeDevice(c, "A", "no"), { message: "That password didn't work" });
  await removeDevice(c, "A", "pw");
  const last = c.calls.at(-1);
  assert.equal(last.id, "A");
  assert.equal(last.auth.session, "s1");
  assert.equal(last.auth.identifier.user, "@me:x");
});

test("an account page server gets its page, and no delete request", async () => {
  const page = (actions) => server({ meta: { account_management_uri: "https://acc.x/", account_management_actions_supported: actions } });
  const c = page(["org.matrix.device_delete", "org.matrix.session_end"]);
  await assert.rejects(removeDevice(c, "A"), { message: "APPROVE https://acc.x/?action=org.matrix.device_delete&device_id=A" });
  await assert.rejects(removeDevice(page(["org.matrix.session_end"]), "A"), { message: "APPROVE https://acc.x/?action=org.matrix.session_end&device_id=A" });
  assert.equal(c.calls.length, 0);
});

test("other checks and plain failures are reported", async () => {
  await assert.rejects(removeDevice(server({ stage: "m.login.sso" }), "A"), /can't do yet/);
  const c = server({});
  c.deleteDevice = async () => { throw Error("offline"); };
  await assert.rejects(removeDevice(c, "A"), { message: "offline" });
});
