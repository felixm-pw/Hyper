//! Media served to the web view through a custom `media` URI scheme.
//!
//! The web view never sees mxc:// URLs, access tokens, or encryption keys.
//! Rust downloads (and decrypts, for E2EE rooms) via the SDK, caches in the
//! sqlite media store, and streams raw bytes back. On Windows, Tauri exposes
//! the custom scheme as `http://media.localhost/...`.
//!
//! Paths:
//!   /p/<server>/<media id>  unencrypted mxc (also used for custom emoji)
//!   /e/<server>/<media id>  encrypted file; keys are looked up in the registry

use std::{collections::HashMap, sync::Mutex};

use matrix_sdk::{
    media::{MediaFormat, MediaRequestParameters, MediaThumbnailSettings},
    ruma::{events::room::MediaSource, media::Method},
};
use tauri::{http::Response, AppHandle, Manager};

use crate::AppState;

#[cfg(windows)]
pub const BASE: &str = "http://media.localhost";
#[cfg(not(windows))]
pub const BASE: &str = "media://localhost";

struct Entry {
    source: MediaSource,
    mime: Option<String>,
}

#[derive(Default)]
pub struct MediaRegistry {
    entries: Mutex<HashMap<String, Entry>>,
}

impl MediaRegistry {
    /// Register a media source from a timeline event and return the URL the
    /// web view should use for it.
    pub fn url_for(&self, source: &MediaSource, mime: Option<&str>) -> Option<String> {
        #[allow(unreachable_patterns)]
        let key = match source {
            MediaSource::Plain(uri) => {
                let (server, id) = split_mxc(uri.as_str())?;
                format!("p/{server}/{id}")
            }
            MediaSource::Encrypted(file) => {
                let (server, id) = split_mxc(file.url.as_str())?;
                format!("e/{server}/{id}")
            }
            _ => return None,
        };
        self.entries.lock().unwrap().insert(
            key.clone(),
            Entry { source: source.clone(), mime: mime.map(str::to_owned) },
        );
        Some(format!("{BASE}/{key}"))
    }
}

/// URL for a plain mxc URI (custom emoji, avatars) without registering it.
pub fn plain_url(mxc: &str) -> Option<String> {
    let (server, id) = split_mxc(mxc)?;
    Some(format!("{BASE}/p/{server}/{id}"))
}

/// Small square, server-cropped thumbnail of a plain mxc URI (avatars).
pub fn thumbnail_url(mxc: &str) -> Option<String> {
    let (server, id) = split_mxc(mxc)?;
    Some(format!("{BASE}/t/{server}/{id}"))
}

/// Avatars are shown at up to 40 CSS px; 96 covers 2x displays with room.
const AVATAR_PX: u32 = 96;

fn split_mxc(mxc: &str) -> Option<(&str, &str)> {
    let (server, id) = mxc.strip_prefix("mxc://")?.split_once('/')?;
    let ok = |s: &str| {
        !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:[]".contains(c))
    };
    (ok(server) && ok(id)).then_some((server, id))
}

pub async fn serve(app: &AppHandle, path: &str) -> Response<Vec<u8>> {
    match fetch(app, path).await {
        Ok((bytes, mime)) => {
            let mut resp = Response::builder()
                .status(200)
                .header("Cache-Control", "private, max-age=31536000, immutable")
                // Lets the UI read avatar pixels (canvas) for accent colours.
                .header("Access-Control-Allow-Origin", "*");
            if let Some(mime) = mime {
                resp = resp.header("Content-Type", mime);
            }
            resp.body(bytes).unwrap()
        }
        Err(e) => Response::builder().status(404).body(e.into_bytes()).unwrap(),
    }
}

async fn fetch(app: &AppHandle, path: &str) -> Result<(Vec<u8>, Option<String>), String> {
    let key = path.trim_start_matches('/');
    let state = app.state::<AppState>();

    let known = state
        .media
        .entries
        .lock()
        .unwrap()
        .get(key)
        .map(|e| (e.source.clone(), e.mime.clone()));

    let mut format = MediaFormat::File;
    let (source, mime) = match known {
        Some(found) => found,
        None => {
            // Unregistered plain media: emoji inside formatted HTML (p/) or
            // avatar thumbnails (t/).
            let mxc_path = if let Some(rest) = key.strip_prefix("t/") {
                format = MediaFormat::Thumbnail(MediaThumbnailSettings::with_method(
                    Method::Crop,
                    AVATAR_PX.into(),
                    AVATAR_PX.into(),
                ));
                rest
            } else {
                key.strip_prefix("p/").ok_or("unknown media")?
            };
            let mxc = format!("mxc://{mxc_path}");
            split_mxc(&mxc).ok_or("bad media path")?;
            (MediaSource::Plain(mxc.into()), None)
        }
    };

    let client = state.client.lock().unwrap().clone().ok_or("not logged in")?;
    let request = MediaRequestParameters { source, format };
    let bytes = client
        .media()
        .get_media_content(&request, true)
        .await
        .map_err(|e| e.to_string())?;
    Ok((bytes, mime))
}

/// "Download media": saves a file shown in the app (by the URL the web view
/// has for it) into your Downloads folder, under its own name (made unique
/// with " (2)", " (3)"… if taken), and shows it in the file manager.
/// Returns where it went.
#[tauri::command]
pub async fn save_media(app: AppHandle, url: String, name: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let path = url.strip_prefix(BASE).ok_or("That isn't a file from a chat")?;
    let path = path.split(['?', '#']).next().unwrap_or(path).to_owned();

    // Ask where to save it (Save As), starting in Downloads with its own name.
    let clean = clean_name(&name);
    let mut dialog = app.dialog().file().set_title("Save as").set_file_name(&clean);
    if let Ok(dir) = app.path().download_dir() {
        dialog = dialog.set_directory(dir);
    }
    if let Some((_, ext)) = clean.rsplit_once('.').filter(|(s, e)| !s.is_empty() && !e.is_empty()) {
        dialog = dialog.add_filter(format!("{} file", ext.to_uppercase()), &[ext]);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.save_file(move |picked| {
        let _ = tx.send(picked);
    });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(None); // cancelled
    };
    let target = picked.into_path().map_err(|e| format!("Couldn't save it there: {e}"))?;

    let (bytes, _) = fetch(&app, &path).await?;
    tokio::fs::write(&target, bytes).await.map_err(|e| format!("Couldn't save it: {e}"))?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

/// The clipboard, kept open: on Linux a copied picture only stays on the
/// clipboard while the app that copied it holds on to it.
static CLIPBOARD: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

/// Copy a chat's picture to the clipboard, ready to paste into other apps.
#[tauri::command]
pub async fn copy_media_image(app: AppHandle, url: String) -> Result<(), String> {
    let path = url.strip_prefix(BASE).ok_or("That isn't a picture from a chat")?;
    let path = path.split(['?', '#']).next().unwrap_or(path);
    let (bytes, _) = fetch(&app, path).await?;
    tauri::async_runtime::spawn_blocking(move || copy_image(bytes))
        .await.map_err(|e| e.to_string())?
}

fn copy_image(bytes: Vec<u8>) -> Result<(), String> {
    let img = image::load_from_memory(&bytes)
        .map_err(|e| format!("Couldn't read the picture: {e}"))?
        .into_rgba8();
    let (width, height) = img.dimensions();
    let data = arboard::ImageData {
        width: width as usize,
        height: height as usize,
        bytes: img.into_raw().into(),
    };
    let mut slot = CLIPBOARD.lock().map_err(|_| "The clipboard is busy")?;
    if slot.is_none() {
        *slot = Some(arboard::Clipboard::new().map_err(|e| format!("No clipboard: {e}"))?);
    }
    slot.as_mut().unwrap().set_image(data).map_err(|e| format!("Couldn't copy it: {e}"))
}

// Dedicated cache subtree only. Never remove files from the user's save dialog.
pub async fn clear_previews(app: &AppHandle) {
    if let Ok(cache) = app.path().app_cache_dir() {
        let _ = tokio::fs::remove_dir_all(cache.join("attachment-previews")).await;
    }
}

async fn preview_dir(root: &std::path::Path) -> std::io::Result<std::path::PathBuf> {
    tokio::fs::create_dir_all(root).await?;
    let id = getrandom::u64().map_err(|e| std::io::Error::other(e.to_string()))?;
    let dir = root.join(format!("{id:016x}"));
    let mut builder = tokio::fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.create(&dir).await?;
    Ok(dir)
}

/// Give each external viewer its own copy, even for identical attachment names.
#[tauri::command]
pub async fn open_media(app: AppHandle, url: String, name: String) -> Result<(), String> {
    let path = url.strip_prefix(BASE).ok_or("That isn't a file from a chat")?;
    let path = path.split(['?', '#']).next().unwrap_or(path);
    let (bytes, _) = fetch(&app, path).await?;
    let root = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("attachment-previews");
    let dir = preview_dir(&root).await.map_err(|e| e.to_string())?;
    let target = dir.join(clean_name(&name));
    let result = tokio::fs::write(&target, bytes).await.map_err(|e| e.to_string())
        .and_then(|_| tauri_plugin_opener::open_path(&target, None::<&str>).map_err(|e| e.to_string()));
    if result.is_err() {
        let _ = tokio::fs::remove_dir_all(dir).await;
    } else {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
            let _ = tokio::fs::remove_dir_all(dir).await;
        });
    }
    result
}

#[tokio::test]
async fn unique_previews() {
    let root = std::env::temp_dir().join(format!("hyper-test-{}", getrandom::u64().unwrap()));
    let a = preview_dir(&root).await.unwrap();
    let b = preview_dir(&root).await.unwrap();
    assert_ne!(a, b);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(a).unwrap().permissions().mode() & 0o077, 0);
    }
    tokio::fs::remove_dir_all(root).await.unwrap();
}

/// Only the file name, without anything a path could sneak in.
fn clean_name(name: &str) -> String {
    let clean: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .map(|c| if c.is_control() || r#"<>:"|?*"#.contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_matches('.');
    if clean.is_empty() { "download".to_owned() } else { clean.to_owned() }
}

pub(crate) mod seventv;
