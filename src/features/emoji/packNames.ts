import type { PackId } from "@/types";

// Packs offered under Settings → Custom Packs (CustomPacks.tsx). Their images
// carry a source of "<id>:<name>", which is how they're told apart from yours.
// Keep in step with CUSTOM_PACKS in src-tauri/src/matrix/emoji.rs.
export const PACK_NAMES: Record<PackId, string> = { wechat: "WeChat", msn: "MSN Messenger", yahoo: "Yahoo Messenger" };

/** The custom pack an image came from, if any. */
export function packOf(source?: string | null): PackId | undefined {
  const id = source?.split(":", 1)[0];
  return id && Object.hasOwn(PACK_NAMES, id) ? (id as PackId) : undefined;
}
