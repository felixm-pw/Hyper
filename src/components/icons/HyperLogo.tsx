import { createUniqueId } from "solid-js";

/**
 * Hyper's logo (proof of concept): a shooting star rising from the bottom
 * left to the top right on a gently curved trail, in a rounded square.
 * Drawn on a 512 grid so it scales cleanly from 16px to app-icon size.
 */
export function HyperLogo(props: { size?: number; class?: string }) {
  const id = createUniqueId();
  const bg = `hl-bg-${id}`;
  const halo = `hl-halo-${id}`;
  const trail = `hl-trail-${id}`;
  const glow = `hl-glow-${id}`;
  const core = `hl-core-${id}`;
  const blur = `hl-blur-${id}`;
  // The trail: a soft arc that rises steeply, then levels out into the star.
  const path = "M 100 408 Q 180 256 342 170";
  return (
    <svg
      class={props.class}
      width={props.size ?? 128}
      height={props.size ?? 128}
      viewBox="0 0 512 512"
      role="img"
      aria-label="Hyper"
    >
      <defs>
        <linearGradient id={bg} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stop-color="#140f33" />
          <stop offset="0.55" stop-color="#3a2a9a" />
          <stop offset="1" stop-color="#8b7bff" />
        </linearGradient>
        <radialGradient id={halo} cx="356" cy="156" r="190" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#ffffff" stop-opacity="0.35" />
          <stop offset="0.4" stop-color="#c9c0ff" stop-opacity="0.12" />
          <stop offset="1" stop-color="#c9c0ff" stop-opacity="0" />
        </radialGradient>
        <linearGradient id={trail} x1="100" y1="408" x2="342" y2="170" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#ffffff" stop-opacity="0" />
          <stop offset="0.6" stop-color="#d8d2ff" stop-opacity="0.55" />
          <stop offset="1" stop-color="#ffffff" stop-opacity="1" />
        </linearGradient>
        <linearGradient id={glow} x1="100" y1="408" x2="342" y2="170" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#a99cff" stop-opacity="0" />
          <stop offset="1" stop-color="#a99cff" stop-opacity="0.7" />
        </linearGradient>
        <linearGradient id={core} x1="100" y1="408" x2="342" y2="170" gradientUnits="userSpaceOnUse">
          <stop offset="0.35" stop-color="#ffffff" stop-opacity="0" />
          <stop offset="1" stop-color="#ffffff" stop-opacity="1" />
        </linearGradient>
        <filter id={blur} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
      </defs>

      <rect width="512" height="512" rx="116" fill={`url(#${bg})`} />
      <rect width="512" height="512" rx="116" fill={`url(#${halo})`} />

      {/* a few faint background stars */}
      <circle cx="132" cy="138" r="5" fill="#fff" opacity="0.45" />
      <circle cx="206" cy="92" r="3.5" fill="#fff" opacity="0.3" />
      <circle cx="420" cy="330" r="4" fill="#fff" opacity="0.35" />
      <circle cx="372" cy="420" r="3" fill="#fff" opacity="0.25" />

      {/* trail: soft glow, then a bright core that fades out behind the star */}
      <path d={path} fill="none" stroke={`url(#${glow})`} stroke-width="44" stroke-linecap="round" filter={`url(#${blur})`} />
      <path d={path} fill="none" stroke={`url(#${trail})`} stroke-width="20" stroke-linecap="round" />
      <path d={path} fill="none" stroke={`url(#${core})`} stroke-width="7" stroke-linecap="round" />

      {/* the star: a glow, then a four-point sparkle with a bright core */}
      <circle cx="356" cy="156" r="46" fill="#fff" opacity="0.55" filter={`url(#${blur})`} />
      <path
        d="M 356 72 Q 364 148 440 156 Q 364 164 356 240 Q 348 164 272 156 Q 348 148 356 72 Z"
        fill="#fff"
      />
      <circle cx="356" cy="156" r="16" fill="#fff" />
    </svg>
  );
}
