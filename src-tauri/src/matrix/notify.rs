//! Per-chat notification modes (right-click a chat → Notifications): all
//! messages, mentions only, or muted. These are Matrix push rules on your
//! account, so they follow you to other clients (Element etc.) and back.
//!
//! Event:
//!   "notify-modes"  { roomId: "all" | "mentions" | "mute" }
//!                   chats you've set a mode for (the rest use the default);
//!                   sent at start and whenever the rules change (here or
//!                   from another client)

use std::collections::HashMap;

use matrix_sdk::{notification_settings::RoomNotificationMode, ruma::RoomId, Client};
use tauri::{AppHandle, Emitter, State};

use crate::{current_client, err, parse_room_id, AppState, CmdResult};

fn name(mode: RoomNotificationMode) -> &'static str {
    match mode {
        RoomNotificationMode::AllMessages => "all",
        RoomNotificationMode::MentionsAndKeywordsOnly => "mentions",
        RoomNotificationMode::Mute => "mute",
    }
}

async fn modes(settings: &matrix_sdk::notification_settings::NotificationSettings) -> HashMap<String, &'static str> {
    let mut out = HashMap::new();
    for id in settings.get_rooms_with_user_defined_rules(Some(true)).await {
        let Ok(room_id) = <&RoomId>::try_from(id.as_str()) else { continue };
        if let Some(mode) = settings.get_user_defined_room_notification_mode(room_id).await {
            out.insert(id, name(mode));
        }
    }
    out
}

/// Follow the rules: send the modes now and on every change.
pub async fn watch(app: AppHandle, client: Client) {
    let settings = client.notification_settings().await;
    let mut changes = settings.subscribe_to_changes();
    let _ = app.emit("notify-modes", modes(&settings).await);
    while changes.recv().await.is_ok() {
        let _ = app.emit("notify-modes", modes(&settings).await);
    }
}

/// Set a chat's mode: "all", "mentions", "mute", or "default" (no rule of
/// your own: the server's default for that kind of chat).
#[tauri::command]
pub async fn set_notify_mode(state: State<'_, AppState>, room_id: String, mode: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room_id = parse_room_id(&room_id)?;
    let settings = client.notification_settings().await;
    let mode = match mode.as_str() {
        "all" => RoomNotificationMode::AllMessages,
        "mentions" => RoomNotificationMode::MentionsAndKeywordsOnly,
        "mute" => RoomNotificationMode::Mute,
        "default" => return settings.delete_user_defined_room_rules(&room_id).await.map_err(err),
        other => return Err(format!("Unknown notification mode {other}")),
    };
    settings.set_room_notification_mode(&room_id, mode).await.map_err(err)
}
