// Emoji added from a Custom Pack carry a source of "<pack id>:<emoji name>" and
// the pack's display name, so they can be grouped without fetching the archive
// (archive.ts). Keep in step with custom_pack in src-tauri/src/matrix/emoji.rs.
export type PackLabel = { id: string; name: string };

/** Packs from before the name was saved with each emoji. */
const EARLY_PACKS = new Map([["wechat", "WeChat"], ["msn", "MSN Messenger"], ["yahoo", "Yahoo Messenger"]]);

/** The custom pack an image came from, if any. */
export function customPack(image: { source?: string | null; emojiPack?: string | null }): PackLabel | undefined {
  const end = image.source?.indexOf(":") ?? -1;
  if (end < 1) return;
  const id = image.source!.slice(0, end);
  const name = image.emojiPack || EARLY_PACKS.get(id);
  return name ? { id, name } : undefined;
}
