import {
  VerificationPhase as Phase,
  VerificationRequestEvent,
  VerifierEvent,
  type VerificationRequest,
  type ShowSasCallbacks,
} from "matrix-js-sdk/lib/crypto-api";
import { emit } from "./events";
import { client, recover, recoveryEnable, isActive, readRecovery } from "./session";
import type { RecoveryState, VerificationStage } from "@/types";
let current: VerificationRequest | undefined;
let sas: ShowSasCallbacks | undefined;
function stage(stage: VerificationStage) {
  emit("verification", {
    stage,
    device: current?.otherDeviceId,
    emojis:
      stage === "emojis"
        ? (sas?.sas.emoji?.map(([symbol, description]) => ({ symbol, description })) ?? [])
        : [],
  });
  if (stage === "done") refreshRecovery();
  if (stage === "done" || stage === "cancelled") {
    current = undefined;
    sas = undefined;
  }
}
export function watch(request: VerificationRequest) {
  if (request.otherUserId !== client().getUserId() || current) return;
  current = request;
  stage(request.initiatedByMe ? "sent" : "requested");
  let started = false;
  async function update() {
    if (current !== request) return;
    if (request.phase === Phase.Cancelled) return stage("cancelled");
    if (request.phase === Phase.Done) return stage("done");
    if (
      started ||
      !(request.phase === Phase.Started || (request.phase === Phase.Ready && request.initiatedByMe))
    )
      return;
    started = true;
    try {
      const verifier = request.verifier ?? (await request.startVerification("m.sas.v1"));
      const show = (value: ShowSasCallbacks) => {
        if (current !== request) return;
        if (value.sas.emoji?.length !== 7) return value.cancel();
        sas = value;
        stage("emojis");
      };
      verifier.on(VerifierEvent.ShowSas, show);
      const existing = verifier.getShowSasCallbacks();
      if (existing) show(existing);
      await verifier.verify();
      if (current === request) stage("done");
    } catch {
      if (current === request) stage("cancelled");
    }
  }
  request.on(VerificationRequestEvent.Change, update);
  void update();
}
// Verification, cross-signing and backup key delivery can finish in any order.
// Discard older reads when another crypto event arrives while IndexedDB is busy.
let revision = 0;
export function refreshRecovery() {
  const c = client();
  const read = ++revision;
  void security
    .recoveryState()
    .then((state) => {
      if (isActive(c) && read === revision) emit("recoveryState", state);
    })
    .catch(() => {});
}

export const security = {
  recover,
  recoveryEnable,
  async deviceVerified() {
    const c = client();
    const status = await c.getCrypto()!.getDeviceVerificationStatus(c.getSafeUserId(), c.getDeviceId()!);
    // Local trust of our own device alone doesn't establish cross-signing.
    return status ? status.crossSigningVerified && !status.blocked : undefined;
  },
  async recoveryState(): Promise<RecoveryState> {
    return readRecovery(client());
  },
  async verificationStart() {
    watch(await client().getCrypto()!.requestOwnUserVerification());
  },
  async verificationAccept() {
    stage("waiting");
    await current?.accept();
  },
  async verificationConfirm() {
    if (sas) {
      stage("confirmed");
      await sas.confirm();
    }
  },
  async verificationMismatch() {
    sas?.mismatch();
  },
  async verificationCancel() {
    await current?.cancel();
  },
};
