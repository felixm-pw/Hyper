use crate::matrix::emoji;
use crate::media::seventv;
use crate::{current_client, err, AppState, CmdResult};
use matrix_sdk::Client;
use tauri::{AppHandle, Emitter, State};

// ------------------------------------------------------------------ emoji

#[tauri::command]
pub(crate) async fn list_emojis(state: State<'_, AppState>) -> CmdResult<Vec<emoji::Emoji>> {
    let client = current_client(&state)?;
    let emojis = emoji::load(&client).await;
    *state.emojis.lock().unwrap() = emojis.clone();
    Ok(emojis)
}

#[tauri::command]
pub(crate) async fn emoji_packs(state: State<'_, AppState>) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    Ok(emoji::packs(&client).await)
}

/// After an edit: refresh the emoji used for sending, and return the packs.
async fn after_emoji_edit(state: &AppState, client: &Client) -> emoji::Packs {
    let emojis = emoji::load(client).await;
    *state.emojis.lock().unwrap() = emojis;
    emoji::packs(client).await
}

/// Raw-bytes upload of an image into your pack. Headers:
///   x-shortcode (URI-encoded), x-mime, x-width, x-height (optional)
#[tauri::command]
pub(crate) async fn emoji_add(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> CmdResult<emoji::Packs> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
    };
    let shortcode =
        percent_encoding::percent_decode_str(&header("x-shortcode").unwrap_or_default())
            .decode_utf8_lossy()
            .into_owned();
    let mime_text = header("x-mime").ok_or("missing header x-mime")?;
    let mime: mime::Mime = mime_text.parse().map_err(err)?;
    if mime.type_() != mime::IMAGE {
        return Err("Emoji must be images".into());
    }
    let dim = |name: &str| header(name).and_then(|v| v.parse::<u32>().ok());
    let data = data.clone();
    let size = data.len();

    let client = current_client(&state)?;
    let uploaded = client
        .media()
        .upload(&mime, data, None)
        .await
        .map_err(err)?;
    emoji::add(
        &client,
        &shortcode,
        emoji::NewImage {
            sticker_pack: None,
            emoji_pack: None,
            mxc: uploaded.content_uri.to_string(),
            mime: mime_text,
            size,
            width: dim("x-width"),
            height: dim("x-height"),
            source: None,
        },
    )
    .await?;
    Ok(after_emoji_edit(&state, &client).await)
}

#[tauri::command]
pub(crate) async fn seventv_preview(
    state: State<'_, AppState>,
    link: String,
) -> CmdResult<seventv::Preview> {
    let client = current_client(&state)?;
    seventv::preview(&client, &link).await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SevenTvImported {
    packs: emoji::Packs,
    added: usize,
    failed: Vec<String>,
}

/// Imports the chosen emotes; emits "emoji-import" {done, total} as it goes.
#[tauri::command]
pub(crate) async fn seventv_import(
    app: AppHandle,
    state: State<'_, AppState>,
    emotes: Vec<seventv::Emote>,
) -> CmdResult<SevenTvImported> {
    let client = current_client(&state)?;
    let result = seventv::import(&client, emotes, |done, total| {
        let _ = app.emit(
            "emoji-import",
            serde_json::json!({ "done": done, "total": total }),
        );
    })
    .await?;
    Ok(SevenTvImported {
        packs: after_emoji_edit(&state, &client).await,
        added: result.added,
        failed: result.failed,
    })
}

#[tauri::command]
pub(crate) async fn emoji_rename(
    state: State<'_, AppState>,
    from: String,
    to: String,
) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    emoji::rename(&client, &from, &to).await?;
    Ok(after_emoji_edit(&state, &client).await)
}

#[tauri::command]
pub(crate) async fn emoji_remove(
    state: State<'_, AppState>,
    shortcode: String,
) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    emoji::remove(&client, &shortcode).await?;
    Ok(after_emoji_edit(&state, &client).await)
}

// Stage individual uploads, then edit the entire personal pack just once.
#[tauri::command]
pub(crate) async fn upload_sticker(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> CmdResult<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected sticker bytes".into());
    };
    let mime = request
        .headers()
        .get("x-mime")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("");
    if !matches!(
        mime,
        "image/png" | "image/gif" | "image/webp" | "image/jpeg"
    ) || bytes.len() > 4 * 1024 * 1024
    {
        return Err("Unsupported sticker".into());
    }
    let client = current_client(&state)?;
    let response = client
        .media()
        .upload(&mime.parse().map_err(err)?, bytes.clone(), None)
        .await
        .map_err(err)?;
    Ok(response.content_uri.to_string())
}

#[derive(serde::Deserialize)]
pub(crate) struct SavedSticker {
    #[serde(rename = "stickerPack")]
    sticker_pack: Option<String>,
    #[serde(rename = "emojiPack")]
    emoji_pack: Option<String>,
    shortcode: String,
    mxc: String,
    source: String,
    info: StickerInfo,
}

#[derive(serde::Deserialize)]
struct StickerInfo {
    w: u32,
    h: u32,
    size: usize,
    mimetype: String,
}

#[tauri::command]
pub(crate) async fn save_stickers(
    state: State<'_, AppState>,
    stickers: Vec<SavedSticker>,
) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    let images = stickers
        .into_iter()
        .map(|s| {
            (
                s.shortcode,
                emoji::NewImage {
                    sticker_pack: s.sticker_pack,
                    emoji_pack: s.emoji_pack,
                    mxc: s.mxc,
                    mime: s.info.mimetype,
                    size: s.info.size,
                    width: Some(s.info.w),
                    height: Some(s.info.h),
                    source: Some(s.source),
                },
            )
        })
        .collect();
    emoji::add_many(&client, images).await?;
    Ok(emoji::packs(&client).await)
}

#[tauri::command]
pub(crate) async fn send_sticker(
    state: State<'_, AppState>,
    room_id: String,
    content: serde_json::Value,
) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room = client
        .get_room(&crate::parse_room_id(&room_id)?)
        .ok_or("Unknown chat")?;
    room.send_raw("m.sticker", content).await.map_err(err)?;
    Ok(())
}

/// Only public directory data and encrypted Signal files. Never accept an
/// arbitrary URL or a pack key from the frontend.
#[tauri::command]
pub(crate) async fn signal_file(
    id: Option<String>,
    sticker: Option<u32>,
    alternate: bool,
) -> CmdResult<tauri::ipc::Response> {
    static HTTP: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .expect("http client")
    });
    let (url, limit) = match id {
        None => (
            "https://api.signalstickers.org/v2/packs".to_owned(),
            24 * 1024 * 1024,
        ),
        Some(id) => {
            if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("Invalid pack ID".into());
            }
            let host = if alternate {
                "cdn.signal.org"
            } else {
                "cdn-ca.signal.org"
            };
            let root = format!("https://{host}/stickers/{id}");
            match sticker {
                None => (format!("{root}/manifest.proto"), 256 * 1024),
                Some(index) => (format!("{root}/full/{index}"), 4 * 1024 * 1024 + 64),
            }
        }
    };
    let mut response = HTTP.get(url).send().await.map_err(err)?;
    if !response.status().is_success() {
        return Err(format!("Sticker download failed ({})", response.status()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(err)? {
        if bytes.len() + chunk.len() > limit {
            return Err("Sticker download too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub(crate) async fn remove_stickers(
    state: State<'_, AppState>,
    entries: Vec<emoji::StickerRef>,
) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    emoji::remove_stickers(&client, entries).await?;
    Ok(after_emoji_edit(&state, &client).await)
}

#[tauri::command]
pub(crate) async fn rename_sticker_pack(
    state: State<'_, AppState>,
    entries: Vec<emoji::StickerRef>,
    to: String,
) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    emoji::rename_sticker_pack(&client, entries, &to).await?;
    Ok(after_emoji_edit(&state, &client).await)
}

#[tauri::command]
pub(crate) async fn remove_custom_pack(state: State<'_, AppState>, id: String) -> CmdResult<emoji::Packs> {
    let client = current_client(&state)?;
    emoji::remove_custom_pack(&client, &id).await?;
    Ok(after_emoji_edit(&state, &client).await)
}
