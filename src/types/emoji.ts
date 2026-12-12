export type Emoji = { shortcode: string; mxc: string; url: string; pack: string };

export type PackImage = { shortcode: string; mxc: string; url: string; stickerOnly: boolean };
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
