// Remix Icon (Apache-2.0, https://remixicon.com) SVGs, inlined at build time
// so only the icons used here end up in the bundle. They draw with
// currentColor, so they follow the button's text colour.

import dice from "remixicon/icons/Game & Sports/dice-line.svg?raw";
import coin from "remixicon/icons/Finance/copper-coin-line.svg?raw";
import emotion from "remixicon/icons/User & Faces/emotion-line.svg?raw";
import attachment from "remixicon/icons/Editor/attachment-2.svg?raw";
import mic from "remixicon/icons/Media/mic-line.svg?raw";
import stop from "remixicon/icons/Media/stop-fill.svg?raw";
import send from "remixicon/icons/Business/send-plane-2-fill.svg?raw";
import search from "remixicon/icons/System/search-line.svg?raw";
import gallery from "remixicon/icons/Media/gallery-line.svg?raw";
import close from "remixicon/icons/System/close-line.svg?raw";
import link from "remixicon/icons/Editor/link-m.svg?raw";
import voice from "remixicon/icons/Media/voiceprint-line.svg?raw";
import file from "remixicon/icons/Document/file-line.svg?raw";
import settings from "remixicon/icons/System/settings-3-line.svg?raw";
import user from "remixicon/icons/User & Faces/user-3-line.svg?raw";
import shield from "remixicon/icons/System/shield-keyhole-line.svg?raw";
import key from "remixicon/icons/Others/key-2-line.svg?raw";
import eye from "remixicon/icons/System/eye-line.svg?raw";
import folder from "remixicon/icons/Document/folder-3-line.svg?raw";
import arrowDown from "remixicon/icons/Arrows/arrow-down-line.svg?raw";
import chevronRight from "remixicon/icons/Arrows/arrow-right-s-line.svg?raw";
import chatNew from "remixicon/icons/Communication/chat-new-line.svg?raw";
import flag from "remixicon/icons/Business/flag-line.svg?raw";
import video from "remixicon/icons/Media/video-on-line.svg?raw";
import videoOff from "remixicon/icons/Media/video-off-line.svg?raw";
import share from "remixicon/icons/Device/airplay-line.svg?raw";
import fullscreen from "remixicon/icons/Media/fullscreen-line.svg?raw";
import fullscreenExit from "remixicon/icons/Media/fullscreen-exit-line.svg?raw";
import devices from "remixicon/icons/Device/computer-line.svg?raw";
import smartphone from "remixicon/icons/Device/smartphone-line.svg?raw";
import palette from "remixicon/icons/Design/palette-line.svg?raw";
import info from "remixicon/icons/System/information-line.svg?raw";
import copy from "remixicon/icons/Document/file-copy-line.svg?raw";
import check from "remixicon/icons/System/check-line.svg?raw";
import mail from "remixicon/icons/Business/mail-line.svg?raw";
import bell from "remixicon/icons/Media/notification-3-line.svg?raw";
import download from "remixicon/icons/System/download-2-line.svg?raw";
import filePdf from "remixicon/icons/Document/file-pdf-2-line.svg?raw";
import fileGeneric from "remixicon/icons/Document/file-line.svg?raw";
import fileZip from "remixicon/icons/Document/file-zip-line.svg?raw";
import fileText from "remixicon/icons/Document/file-text-line.svg?raw";
import external from "remixicon/icons/System/external-link-line.svg?raw";
import upload from "remixicon/icons/System/upload-2-line.svg?raw";
import bellOff from "remixicon/icons/Media/notification-off-line.svg?raw";
import logout from "remixicon/icons/System/logout-box-r-line.svg?raw";
import imageAdd from "remixicon/icons/Media/image-add-line.svg?raw";
import trash from "remixicon/icons/System/delete-bin-line.svg?raw";
import github from "remixicon/icons/Logos/github-fill.svg?raw";
import star from "remixicon/icons/System/star-line.svg?raw";
import fork from "remixicon/icons/Development/git-fork-line.svg?raw";
import youtube from "remixicon/icons/Logos/youtube-fill.svg?raw";
import play from "remixicon/icons/Media/play-fill.svg?raw";
import phone from "remixicon/icons/Device/phone-line.svg?raw";
import pause from "remixicon/icons/Media/pause-fill.svg?raw";
import edit from "remixicon/icons/Design/pencil-line.svg?raw";
import userAdd from "remixicon/icons/User & Faces/user-add-line.svg?raw";
import volume from "remixicon/icons/Media/volume-up-line.svg?raw";
import chats from "remixicon/icons/Communication/discuss-line.svg?raw";
import hashtag from "remixicon/icons/Editor/hashtag.svg?raw";
import add from "remixicon/icons/System/add-line.svg?raw";
import micOff from "remixicon/icons/Media/mic-off-line.svg?raw";
import headphone from "remixicon/icons/Media/headphone-line.svg?raw";
import code from "remixicon/icons/Development/code-line.svg?raw";
import bug from "remixicon/icons/Development/bug-line.svg?raw";
import reply from "remixicon/icons/Business/reply-line.svg?raw";
import music from "remixicon/icons/Media/music-2-line.svg?raw";
import skipNext from "remixicon/icons/Media/skip-forward-fill.svg?raw";
import playlist from "remixicon/icons/Media/play-list-2-line.svg?raw";
import volumeMute from "remixicon/icons/Media/volume-mute-line.svg?raw";

const icons = {
  dice, coin, emotion, attachment, mic, stop, send, search, gallery, close, link, voice, file,
  settings, user, shield, key, eye, folder, arrowDown, chevronRight, chatNew, flag, video, videoOff, share, fullscreen, fullscreenExit, devices, smartphone, palette, info, copy, check, logout, imageAdd, trash,
  github, star, fork, youtube, play, phone, userAdd, pause, edit, volume, chats, hashtag,
  micOff, headphone, add, code, bug, reply, mail, bell, bellOff, download, filePdf, fileGeneric, fileZip, fileText, external, upload,
  music, skipNext, volumeMute, playlist,
};
export type IconName = keyof typeof icons;

export default function Icon(props: { name: IconName }) {
  return <span class="ri" aria-hidden="true" innerHTML={icons[props.name]} />;
}
