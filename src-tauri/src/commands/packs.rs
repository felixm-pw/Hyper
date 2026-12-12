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
