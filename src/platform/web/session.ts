import { IndexedDBStore } from "matrix-js-sdk/lib/store/indexeddb";
import { OAuth2, createClient, ClientEvent, SyncState, HttpApiEvent, type MatrixClient } from "matrix-js-sdk";
import { decodeRecoveryKey } from "matrix-js-sdk/lib/crypto-api";
import { get, set, clear, createStore } from "idb-keyval";
import type { RecoveryState, Session } from "@/types";
import { emit } from "./events";

export const store = createStore("hyper-web", "data");
type Credentials = Session & {
  accessToken: string;
  deviceId: string;
  passphrase: string;
  storageId: string;
  refreshToken?: string;
  oauthClientId?: string;
};
let active: MatrixClient | undefined;
let key: Uint8Array<ArrayBuffer> | undefined;
export function client() {
  if (!active) throw Error("Sign in first");
  return active;
}
export async function recover(input: string) {
  const crypto = client().getCrypto()!;
  key = decodeRecoveryKey(input.trim());
  try {
    await crypto.loadSessionBackupPrivateKeyFromSecretStorage();
    if (await crypto.userHasCrossSigningKeys()) await crypto.bootstrapCrossSigning({});
    await crypto.restoreKeyBackup();
    emit("recoveryState", "Enabled");
  } finally {
    key = undefined;
  }
}
// A non-exportable local wrapping key protects against casual credential disclosure.
// Code executing on this origin can still use the key.
async function persist(data: Credentials, c: MatrixClient) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(data)),
  );
  if (active === c) await set("session", { key, iv, ciphertext }, store);
}
async function saved(): Promise<Credentials | null> {
  const entry = await get("session", store);
  if (!entry) return null;
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: entry.iv }, entry.key, entry.ciphertext);
  return JSON.parse(new TextDecoder().decode(bytes));
}
function origin(value: string) {
  const url = new URL(value.includes("://") ? value : "https://" + value);
  if (url.protocol !== "https:" || url.username || url.password) throw Error("Use an HTTPS homeserver");
  return url.origin;
}
async function discover(input: string) {
  const base = origin(input.trim());
  const data = await fetch(base + "/.well-known/matrix/client", {
    credentials: "omit",
    signal: AbortSignal.timeout(6000),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return origin(data?.["m.homeserver"]?.base_url ?? base);
}
let locked = false;
async function lock() {
  if (locked) return;
  if (!navigator.locks) throw Error("Use a modern browser with HTTPS and Web Locks");
  await new Promise<void>((resolve, reject) => {
    navigator.locks
      .request("hyper-session", { ifAvailable: true }, async (held) => {
        if (!held) return reject(Error("Hyper is open in another tab. Close it and reload."));
        locked = true;
        resolve();
        await new Promise(() => {});
      })
      .catch(reject);
  });
}
let prefix = "";
export async function logout(remote = true) {
  const c = client();
  active = undefined;
  c.stopClient();
  c.removeAllListeners();
  // A phone's notifications stop with the session (the server forgets the rest).
  void navigator.serviceWorker?.getRegistration().then((r) => r?.pushManager?.getSubscription()).then((s) => s?.unsubscribe()).catch(() => {});
  await clear(store);
  for (const name of Object.keys(localStorage))
    if (name.startsWith("hyper.") || name.startsWith("hyperchat.")) localStorage.removeItem(name);
  if (remote) await Promise.race([c.logout().catch(() => {}), new Promise((done) => setTimeout(done, 3000))]);
  try {
    await c.clearStores({ cryptoDatabasePrefix: prefix });
  } finally {
    if (c.store instanceof IndexedDBStore) await c.store.destroy();
  }
}
export function sessions(bind: (c: MatrixClient) => void) {
  async function start(data: Credentials, fresh = false): Promise<Session> {
    const { userId, homeserver, accessToken, deviceId, passphrase } = data;
    prefix = "hyper-crypto-" + data.storageId;
    const sync = new IndexedDBStore({
      indexedDB,
      dbName: "hyper-sync-" + data.storageId,
      workerFactory: () => new Worker(new URL("./sync.worker.ts", import.meta.url), { type: "module" }),
    });
    const c = createClient({
      store: sync,
      baseUrl: homeserver,
      userId,
      accessToken,
      deviceId,
      refreshToken: data.refreshToken,
      oauthClientId: data.oauthClientId,
      onTokenRefresh: (tokens) => {
        data.accessToken = tokens.accessToken;
        data.refreshToken = tokens.refreshToken ?? data.refreshToken;
        void persist(data, c).catch(() => emit("syncState", "offline"));
      },
      cryptoCallbacks: {
        getSecretStorageKey: async ({ keys }) => (key ? [Object.keys(keys)[0], key] : null),
      },
    });
    active = c;
    try {
      await sync.startup();
      await c.initRustCrypto({ cryptoDatabasePrefix: prefix, storagePassword: passphrase });
      if (fresh) await persist(data, c);
      bind(c);
      c.on(HttpApiEvent.SessionLoggedOut, () => {
        if (active === c) void logout(false).finally(() => location.replace("/"));
      });
      c.on(ClientEvent.Sync, (state) =>
        emit(
          "syncState",
          state === SyncState.Error
            ? "offline"
            : state === SyncState.Reconnecting
              ? "reconnecting"
              : "running",
        ),
      );
      await c.startClient({ initialSyncLimit: 30 });
      void navigator.storage?.persist?.().catch(() => {});
      return { userId, homeserver };
    } catch (e) {
      c.stopClient();
      active = undefined;
      if (fresh) {
        await clear(store);
        await c.clearStores({ cryptoDatabasePrefix: prefix });
      }
      await sync.destroy();
      throw e;
    }
  }
  async function login(
    baseUrl: string,
    auth:
      | { type: "m.login.password"; username: string; password: string }
      | { type: "m.login.token"; token: string },
  ) {
    await lock();
    if (await saved()) throw Error("A saved session exists. Reload Hyper to restore it.");
    const c = createClient({ baseUrl });
    const result = await c.login(auth.type, {
      ...(auth.type === "m.login.password"
        ? { identifier: { type: "m.id.user", user: auth.username }, password: auth.password }
        : { token: auth.token }),
      initial_device_display_name: "Hyper Web",
    });
    return start(
      {
        homeserver: baseUrl,
        userId: result.user_id,
        deviceId: result.device_id,
        accessToken: result.access_token,
        passphrase: crypto.randomUUID(),
        storageId: crypto.randomUUID(),
      },
      true,
    );
  }
  return {
    async restoreSession() {
      await lock();
      const params = new URLSearchParams(location.search);
      if (params.has("code") || params.has("error")) {
        history.replaceState(null, "", location.pathname);
        const pending = sessionStorage.getItem("hyper-oauth");
        sessionStorage.removeItem("hyper-oauth");
        if (!pending || (await saved())) throw Error("Unexpected sign-in callback");
        const { context, metadata, baseUrl, state } = JSON.parse(pending);
        if (
          params.get("state") !== state ||
          !params.get("code") ||
          (params.has("iss") && params.get("iss") !== metadata.issuer)
        )
          throw Error("Sign-in cancelled or expired");
        const auth = new OAuth2(metadata, context);
        const tokens = await auth.completeAuthorizationCodeGrant(params.get("code")!, location.origin + "/");
        const { user_id, device_id } = await createClient({
          baseUrl,
          accessToken: tokens.access_token,
        }).whoami();
        if (!device_id || device_id !== context.deviceId) throw Error("Unexpected Matrix device");
        return start(
          {
            homeserver: baseUrl,
            userId: user_id,
            deviceId: device_id,
            passphrase: crypto.randomUUID(),
            storageId: crypto.randomUUID(),
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            oauthClientId: context.clientId,
          },
          true,
        );
      }
      if (params.has("loginToken")) {
        const pending = sessionStorage.getItem("hyper-sso");
        sessionStorage.removeItem("hyper-sso");
        history.replaceState(null, "", location.pathname);
        if (!pending || JSON.parse(pending).state !== params.get("state")) throw Error("Sign-in expired");
        return login(JSON.parse(pending).baseUrl, {
          type: "m.login.token",
          token: params.get("loginToken")!,
        });
      }
      const data = await saved();
      return data ? start(data) : null;
    },
    async loginPassword(h: string, username: string, password: string) {
      return login(await discover(h), { type: "m.login.password", username, password });
    },
    async loginOAuth(h: string): Promise<Session> {
      await lock();
      const baseUrl = await discover(h);
      const c = createClient({ baseUrl });
      const redirect = location.origin + "/";
      async function sso(reason: string): Promise<Session> {
        const flows = await c.loginFlows().catch(() => null);
        if (!flows?.flows.some((flow) => flow.type === "m.login.sso")) throw Error(reason);
        const state = crypto.randomUUID();
        sessionStorage.setItem("hyper-sso", JSON.stringify({ state, baseUrl }));
        location.assign(c.getSsoLoginUrl(redirect + "?state=" + state));
        return new Promise(() => {});
      }
      const metadata = await c.getAuthMetadata().catch(() => null);
      if (metadata) {
        // Web OAuth clients need an HTTPS client URI and callback. Never
        // register a browser as a native client to bypass redirect rules.
        if (location.protocol !== "https:") {
          return sso(
            "This server needs HTTPS for browser sign-in. Open the HTTPS version of Hyper or use password sign-in if available.",
          );
        }
        for (const endpoint of [
          metadata.issuer,
          metadata.authorization_endpoint,
          metadata.registration_endpoint,
          metadata.token_endpoint,
        ])
          origin(endpoint);
        let clientId: string;
        try {
          clientId = await OAuth2.registerClient(metadata, {
            application_type: "web",
            client_name: "Hyper",
            client_uri: redirect,
            redirect_uris: [redirect],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          });
        } catch {
          return sso(
            "OAuth registration failed for " +
              location.origin +
              ". Check that your homeserver allows dynamic registration and browser access from this site.",
          );
        }
        const state = crypto.randomUUID();
        const auth = new OAuth2(metadata, { clientId });
        const url = await auth.generateAuthorizationCodeGrantUrl(state, redirect, "query");
        sessionStorage.setItem(
          "hyper-oauth",
          JSON.stringify({ baseUrl, context: auth.context, state, metadata }),
        );
        location.assign(url);
        return new Promise(() => {});
      }
      return sso("Browser sign-in unavailable. Check your homeserver or use password sign-in if available.");
    },
  };
}
export const isActive = (c = active) => !!active && active === c;

// Secret storage can exist without every cross-signing secret being populated.
// Only an explicit "no backup" response is sufficient to offer first-time setup.
export async function readRecovery(c: MatrixClient, fresh = false): Promise<RecoveryState> {
  const crypto = c.getCrypto()!;
  const cached = fresh ? null : await crypto.getKeyBackupInfo();
  const backup =
    cached ??
    (await import("matrix-js-sdk/lib/rust-crypto/backup").then(({ requestKeyBackupVersion }) =>
      requestKeyBackupVersion(c.http),
    ));
  if (backup) {
    const trust = await crypto.isKeyBackupTrusted(backup);
    return trust.matchesDecryptionKey ? "Enabled" : "Incomplete";
  }
  if (await c.secretStorage.getDefaultKeyId()) return "StorageOnly";
  return c.isInitialSyncComplete() ? "Disabled" : "Unknown";
}

// Never replace a remote backup or cross-signing identity during first-time setup.
export async function recoveryEnable(password?: string) {
  const c = client(),
    crypto = c.getCrypto()!;
  const state = await readRecovery(c, true);
  if (state !== "Disabled") {
    emit("recoveryState", state);
    throw Error(
      state === "Unknown"
        ? "Wait for sync to finish before setting up backup."
        : "Recovery already exists. Check Security settings.",
    );
  }
  if (!(await crypto.isCrossSigningReady())) {
    if (await crypto.userHasCrossSigningKeys(c.getSafeUserId(), true))
      throw Error("Verify this session from an existing device first.");
    await crypto.bootstrapCrossSigning({
      authUploadDeviceSigningKeys: async (request) => {
        try {
          await request(null);
        } catch (error) {
          const challenge = (error as { data?: { session?: string; flows?: { stages: string[] }[] } }).data;
          if (!challenge?.flows?.some((f) => f.stages.includes("m.login.password"))) throw error;
          if (!password) throw Error("PASSWORD");
          await request({
            type: "m.login.password",
            session: challenge.session,
            identifier: { type: "m.id.user", user: c.getSafeUserId() },
            password,
          });
        }
      },
    });
  }
  const generated = await crypto.createRecoveryKeyFromPassphrase();
  if (!generated.encodedPrivateKey) throw Error("No security key generated");
  key = generated.privateKey;
  try {
    await crypto.bootstrapSecretStorage({
      createSecretStorageKey: async () => generated,
      setupNewKeyBackup: true,
    });
    emit("recoveryState", "Enabled");
    return generated.encodedPrivateKey;
  } finally {
    key = undefined;
  }
}
