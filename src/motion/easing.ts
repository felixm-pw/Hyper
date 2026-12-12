export const EASE = {
  /** Default for nearly everything. */
  outQuint: "cubic-bezier(0.22, 1, 0.36, 1)",
  /** Snappier: caret, small UI state changes. */
  outExpo: "cubic-bezier(0.16, 1, 0.3, 1)",
  /** Slight overshoot for playful pops (emoji, characters). */
  outBack: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  /** Accelerating: things falling or leaving. */
  inCubic: "cubic-bezier(0.32, 0, 0.67, 0)",
  inOut: "cubic-bezier(0.4, 0, 0.2, 1)",
  reorder: "cubic-bezier(0.65, 0, 0.35, 1)",
  exit: "cubic-bezier(0.4, 0, 1, 1)",
} as const;
