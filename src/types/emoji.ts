export type Emoji = { shortcode: string; mxc: string; url: string; pack: string;
  /** Set when it came from a Custom Pack. */
  packId?: string | null;
};

export type PackImage = { shortcode: string; mxc: string; url: string; stickerOnly: boolean;
  sticker?: boolean; stickerPack?: string; emojiPack?: string; source?: string; info?: Partial<StickerInfo>;
};
/** Your personal pack. */
export type Packs = { images: PackImage[] };

/** An emote found on 7TV, as offered for import. */
export type SevenTvEmote = {
  id: string;
  shortcode: string;
  animated: boolean;
  /** 7TV "zero-width" overlay emote; imports as an ordinary emoji. */
  overlay: boolean;
  previewUrl: string;
  fileUrl: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  alreadyAdded: boolean;
};
export type SevenTvPreview = { kind: "emote" | "set"; title: string; by?: string | null; emotes: SevenTvEmote[] };
export type SevenTvImported = { packs: Packs; added: number; failed: string[] };

export type StickerInfo = { w: number; h: number; mimetype: string; size: number };
export type StickerUpload = { file: Blob; shortcode: string; source: string; info: StickerInfo };
export type SavedSticker = Omit<StickerUpload, "file"> & { mxc: string; stickerPack?: string; /** Name of the Custom Pack it's from. */ emojiPack?: string };
/** A saved sticker as last seen, so an edit can tell if it changed elsewhere. */
export type StickerRef = { shortcode: string; mxc: string; source?: string; pack?: string };
export type StickerMessage = {
  body: string;
  url: string;
  info: Partial<StickerInfo>;
  "m.relates_to"?: { "m.in_reply_to": { event_id: string } };
};
