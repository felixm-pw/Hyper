import type { MatrixClient } from "matrix-js-sdk";

type Challenge = { session?: string; flows?: { stages: string[] }[] };
const challenge = (e: unknown) => {
  const data = (e as { data?: Challenge } | null)?.data;
  return data?.flows ? data : undefined;
};

/** Signs one of your devices out. Fails with "APPROVE <url>" (servers that only
 *  do it on their account page) or "PASSWORD" (call again with it). */
export async function removeDevice(
  c: Pick<MatrixClient, "getAuthMetadata" | "deleteDevice" | "getSafeUserId">,
  id: string,
  password?: string,
) {
  const meta = await c.getAuthMetadata().catch(() => null);
  if (meta?.account_management_uri) {
    const url = new URL(meta.account_management_uri);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw Error("Your server's account page has a bad address");
    // the older name for it, if that's the only one the server knows
    const known = meta.account_management_actions_supported ?? [];
    const old = !known.includes("org.matrix.device_delete") && known.includes("org.matrix.session_end");
    url.searchParams.set("action", old ? "org.matrix.session_end" : "org.matrix.device_delete");
    url.searchParams.set("device_id", id);
    throw Error("APPROVE " + url);
  }
  try {
    await c.deleteDevice(id);
  } catch (e) {
    const asked = challenge(e);
    if (!asked) throw e;
    if (!asked.flows!.some((f) => f.stages.includes("m.login.password")))
      throw Error("Your server wants a kind of sign-in check Hyper can't do yet");
    if (!password) throw Error("PASSWORD");
    try {
      await c.deleteDevice(id, {
        type: "m.login.password",
        session: asked.session,
        identifier: { type: "m.id.user", user: c.getSafeUserId() },
        password,
      });
    } catch (again) {
      throw challenge(again) ? Error("That password didn't work") : again;
    }
  }
}
