use crate::media;
use crate::{current_client, err, AppState, CmdResult};
use serde::Serialize;
use tauri::State;

// ---------------------------------------------------------------- profile

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Profile {
    user_id: String,
    display_name: Option<String>,
    /// Thumbnail URL of your avatar.
    avatar: Option<String>,
    device_id: Option<String>,
    /// This device's ed25519 fingerprint, for checking a verification by hand.
    device_key: Option<String>,
}

/// Change your profile picture: the image (already cropped) as raw bytes, its
/// type in the x-mime header. Returns the new picture's thumbnail URL.
#[tauri::command]
pub(crate) async fn set_avatar(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> CmdResult<Option<String>> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let mime: mime::Mime = request
        .headers()
        .get("x-mime")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing header x-mime")?
        .parse()
        .map_err(err)?;
    if mime.type_() != mime::IMAGE {
        return Err("Your picture must be an image".into());
    }
    let client = current_client(&state)?;
    let uploaded = client
        .media()
        .upload(&mime, data.clone(), None)
        .await
        .map_err(err)?;
    client
        .account()
        .set_avatar_url(Some(&uploaded.content_uri))
        .await
        .map_err(err)?;
    Ok(media::thumbnail_url(uploaded.content_uri.as_str()))
}

/// Your display name; empty clears it (others then see your Matrix ID).
#[tauri::command]
pub(crate) async fn set_display_name(state: State<'_, AppState>, name: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    let name = name.trim();
    client
        .account()
        .set_display_name((!name.is_empty()).then_some(name))
        .await
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn my_profile(state: State<'_, AppState>) -> CmdResult<Profile> {
    let client = current_client(&state)?;
    let account = client.account();
    let display_name = account.get_display_name().await.ok().flatten();
    let avatar = account
        .get_avatar_url()
        .await
        .ok()
        .flatten()
        .and_then(|mxc| media::thumbnail_url(mxc.as_str()));
    Ok(Profile {
        user_id: client.user_id().map(|u| u.to_string()).unwrap_or_default(),
        display_name,
        avatar,
        device_id: client.device_id().map(|d| d.to_string()),
        device_key: client.encryption().ed25519_key().await,
    })
}
