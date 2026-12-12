use crate::{current_client, err, parse_room_id, AppState, CmdResult};
use tauri::State;

fn draft_room(state: &AppState, user_id: &str, room_id: &str) -> CmdResult<matrix_sdk::Room> {
    let client = current_client(state)?;
    if client.user_id().map(|id| id.as_str()) != Some(user_id) {
        return Err("Account changed".into());
    }
    client
        .get_room(&parse_room_id(room_id)?)
        .ok_or_else(|| "Unknown room".into())
}

#[tauri::command]
pub(crate) async fn load_draft(
    state: State<'_, AppState>,
    user_id: String,
    room_id: String,
) -> CmdResult<String> {
    let room = draft_room(&state, &user_id, &room_id)?;
    Ok(room
        .load_composer_draft(None)
        .await
        .map_err(err)?
        .map(|draft| draft.plain_text)
        .unwrap_or_default())
}

#[tauri::command]
pub(crate) async fn save_draft(
    state: State<'_, AppState>,
    user_id: String,
    room_id: String,
    text: String,
) -> CmdResult<()> {
    let room = draft_room(&state, &user_id, &room_id)?;
    if text.trim().is_empty() {
        return room.clear_composer_draft(None).await.map_err(err);
    }
    room.save_composer_draft(
        matrix_sdk::ComposerDraft {
            plain_text: text,
            html_text: None,
            draft_type: matrix_sdk::ComposerDraftType::NewMessage,
            attachments: Vec::new(),
        },
        None,
    )
    .await
    .map_err(err)
}
