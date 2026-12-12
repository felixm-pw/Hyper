// Web Animations API durations in milliseconds.
export const duration = {
  menuOut: 120, lightboxOut: 240,
  pane: 520, panelIn: 460, panelOut: 260, dialogOut: 160, pickerOut: 140,
  bannerIn: 320, bannerOut: 280, message: 480, reorder: 620,
  rail: 380, channel: 300, callIn: 560, callOut: 420, voice: 520,
  glyphIn: 320, glyphDrop: 300, glyphSend: 380,
  welcome: 1100, welcomeText: 700, wiggle: 520, tab: 360, tile: 450,
} as const;

export const stagger = {
  glyph: (index: number) => Math.min(index * 6, 180),
  tile: (index: number) => Math.min(index * 35, 280),
} as const;
