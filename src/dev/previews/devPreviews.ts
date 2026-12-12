// Developer tools' "show me that screen" switches (right-click → Show login
// screen / Show verify banner). Kept apart from the components they show:
// a component file that hot-reloads gets a fresh copy of its module-level
// state, and the switch would split in two (the button flips one copy while
// the screen reads the other).

import { createSignal } from "solid-js";

const [loginPreview, setLoginPreview] = createSignal(false);
export { loginPreview, setLoginPreview };

const [verifyBannerPreview, setVerifyBannerPreview] = createSignal(false);
export { verifyBannerPreview, setVerifyBannerPreview };
export const toggleVerifyBannerPreview = () => setVerifyBannerPreview(!verifyBannerPreview());

/** Developer tools: the "Back up your encrypted messages" bar (and its Security
 *  Key dialog), shown whatever your backup's state. Nothing is created: the
 *  dialog shows a made-up key. */
const [backupBannerPreview, setBackupBannerPreview] = createSignal(false);
export { backupBannerPreview, setBackupBannerPreview };
export const toggleBackupBannerPreview = () => setBackupBannerPreview(!backupBannerPreview());

/** "Reconnecting…" under your name, as when sync drops (nothing is disconnected). */
const [reconnectingPreview, setReconnectingPreview] = createSignal(false);
export { reconnectingPreview };
export const toggleReconnectingPreview = () => setReconnectingPreview(!reconnectingPreview());

/** Call stats over the call (what video is really sent and received). */
const [callStatsShown, setCallStatsShown] = createSignal(false);
export { callStatsShown };
export const toggleCallStats = () => setCallStatsShown(!callStatsShown());
