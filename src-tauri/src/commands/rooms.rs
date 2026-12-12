//! A chat's settings (the cog in its header): its name, topic and picture,
//! who's in it, adding people, and leaving. Works for any chat: a DM, a
//! group, or a channel in a server.
//!
//! What you may change follows the room's power levels; the UI shows the
//! rest read-only.

use matrix_sdk::{
    room::RoomMember,
    ruma::events::{room::power_levels::UserPowerLevel, StateEventType},
    Room, RoomMemberships,
};
use serde::Serialize;
use tauri::State;

use super::directory::parse_user_id;
use crate::{current_client, err, media, parse_room_id, AppState, CmdResult};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    user_id: String,
    name: Option<String>,
    avatar: Option<String>,
    /// "admin" (power 100 or a room creator), "mod" (50+) or "".
    role: &'static str,
    /// Invited, not joined yet.
    invited: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomDetails {
    id: String,
    /// What the chat is called (its own name, or one made from the members).
    display_name: String,
    /// The name it was given, if any.
    name: Option<String>,
    topic: Option<String>,
    avatar: Option<String>,
    /// Marked as a direct message.
    direct: bool,
    encrypted: bool,
    /// Joined members, then invited ones.
    members: Vec<Member>,
    can_rename: bool,
    can_set_topic: bool,
    can_set_avatar: bool,
    /// A server you can "delete" (shut down: see spaces::delete_server).
    can_delete: bool,
    can_invite: bool,
}

fn role(member: &RoomMember) -> &'static str {
    match member.power_level() {
        UserPowerLevel::Infinite => "admin",
        UserPowerLevel::Int(n) if i64::from(n) >= 100 => "admin",
        UserPowerLevel::Int(n) if i64::from(n) >= 50 => "mod",
        _ => "",
    }
}

fn joined_room(client: &matrix_sdk::Client, room_id: &str) -> CmdResult<Room> {
    client.get_room(&parse_room_id(room_id)?).ok_or_else(|| "Unknown chat".into())
}

#[tauri::command]
pub async fn room_details(state: State<'_, AppState>, room_id: String) -> CmdResult<RoomDetails> {
    let client = current_client(&state)?;
    let room = joined_room(&client, &room_id)?;
    let me = client.user_id().ok_or("Not logged in")?.to_owned();

    let mut members: Vec<Member> = room
        .members(RoomMemberships::JOIN | RoomMemberships::INVITE)
        .await
        .map_err(err)?
        .iter()
        .map(|m| Member {
            user_id: m.user_id().to_string(),
            name: m.display_name().map(str::to_owned),
            avatar: m.avatar_url().and_then(|mxc| media::thumbnail_url(mxc.as_str())),
            role: role(m),
            invited: m.membership() == &matrix_sdk::ruma::events::room::member::MembershipState::Invite,
        })
        .collect();
    // Joined before invited; admins, then mods, then everyone; then by name.
    let rank = |r: &str| match r {
        "admin" => 0,
        "mod" => 1,
        _ => 2,
    };
    members.sort_by_cached_key(|m| {
        (m.invited, rank(m.role), m.name.clone().unwrap_or_else(|| m.user_id.clone()).to_lowercase())
    });

    let power = room.power_levels().await.ok();
    let can = |t: StateEventType| power.as_ref().is_some_and(|p| p.user_can_send_state(&me, t));
    Ok(RoomDetails {
        id: room.room_id().to_string(),
        display_name: room.display_name().await.map(|n| n.to_string()).unwrap_or_else(|_| room.room_id().to_string()),
        name: room.name(),
        topic: room.topic(),
        avatar: room.avatar_url().and_then(|mxc| media::thumbnail_url(mxc.as_str())),
        direct: room.is_direct().await.unwrap_or(false),
        encrypted: room.encryption_state().is_encrypted(),
        members,
        can_rename: can(StateEventType::RoomName),
        can_set_topic: can(StateEventType::RoomTopic),
        can_set_avatar: can(StateEventType::RoomAvatar),
        can_invite: power.as_ref().is_some_and(|p| p.user_can_invite(&me)),
        can_delete: room.is_space() && crate::matrix::spaces::can_delete(&room, &me).await,
    })
}

#[tauri::command]
pub async fn set_room_name(state: State<'_, AppState>, room_id: String, name: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    joined_room(&client, &room_id)?.set_name(name.trim().to_owned()).await.map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn set_room_topic(state: State<'_, AppState>, room_id: String, topic: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    joined_room(&client, &room_id)?.set_room_topic(topic.trim()).await.map_err(err)?;
    Ok(())
}

/// A new picture for the chat. Raw bytes, with headers x-room (its ID) and
/// x-mime. Returns its thumbnail URL.
#[tauri::command]
pub async fn set_room_avatar(request: tauri::ipc::Request<'_>, state: State<'_, AppState>) -> CmdResult<Option<String>> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or(format!("missing header {name}"));
    let mime: mime::Mime = header("x-mime")?.parse().map_err(err)?;
    if mime.type_() != mime::IMAGE {
        return Err("The picture must be an image".into());
    }
    let client = current_client(&state)?;
    let room = joined_room(&client, header("x-room")?)?;
    // Upload ourselves (rather than upload_avatar) to know the new address
    // now, before sync brings the change back.
    let uploaded = client.media().upload(&mime, data.clone(), None).await.map_err(err)?;
    room.set_avatar_url(&uploaded.content_uri, None).await.map_err(err)?;
    Ok(media::thumbnail_url(uploaded.content_uri.as_str()))
}

#[tauri::command]
pub async fn invite_to_room(state: State<'_, AppState>, room_id: String, user_id: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    let user = parse_user_id(&user_id)?;
    joined_room(&client, &room_id)?.invite_user_by_id(&user).await.map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn leave_room(state: State<'_, AppState>, room_id: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    joined_room(&client, &room_id)?.leave().await.map_err(err)?;
    Ok(())
}

/// The biggest file your homeserver accepts, in bytes (its media config; the
/// SDK keeps it after the first ask). Matrix has no plans: this is the limit.
#[tauri::command]
pub async fn max_upload_size(state: State<'_, AppState>) -> CmdResult<u64> {
    let client = current_client(&state)?;
    Ok(client.load_or_fetch_max_upload_size().await.map_err(err)?.into())
}

/// Developer tools: a group chat with nobody else in it, to try group
/// features without bothering anyone. A real room on your account (leave it
/// from its settings to get rid of it).
#[tauri::command]
pub async fn create_test_group(state: State<'_, AppState>, name: String) -> CmdResult<String> {
    use matrix_sdk::ruma::api::client::room::{
        create_room::v3::{Request as CreateRoom, RoomPreset},
        Visibility,
    };
    let client = current_client(&state)?;
    let mut req = CreateRoom::new();
    req.name = Some(name);
    req.topic = Some("A test group made by Hyper's developer tools.".to_owned());
    req.preset = Some(RoomPreset::PrivateChat);
    req.visibility = Visibility::Private;
    req.is_direct = false;
    let room = client.create_room(req).await.map_err(err)?;
    Ok(room.room_id().to_string())
}

/// The newest message in a chat, for a system notification: who sent it and
/// a short preview. Reads (and decrypts) the last few events from the server.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestMessage {
    sender: String,
    body: String,
    /// The chat or channel name.
    room: String,
    /// It's yours (sent from another device): no notification.
    mine: bool,
}

#[tauri::command]
pub async fn latest_message(state: State<'_, AppState>, room_id: String) -> CmdResult<Option<LatestMessage>> {
    use matrix_sdk::room::MessagesOptions;
    use matrix_sdk::ruma::events::{
        room::message::MessageType, AnySyncMessageLikeEvent, AnySyncTimelineEvent, SyncMessageLikeEvent,
    };
    let client = current_client(&state)?;
    let room = joined_room(&client, &room_id)?;
    let mut opts = MessagesOptions::backward();
    opts.limit = 10u32.into();
    let page = room.messages(opts).await.map_err(err)?;
    for event in page.chunk {
        let Ok(AnySyncTimelineEvent::MessageLike(AnySyncMessageLikeEvent::RoomMessage(SyncMessageLikeEvent::Original(ev)))) =
            event.raw().deserialize()
        else {
            continue;
        };
        // Edits carry the new text; skip them and show the message itself.
        if ev.content.relates_to.as_ref().is_some_and(|r| matches!(r, matrix_sdk::ruma::events::room::message::Relation::Replacement(_))) {
            continue;
        }
        let body = match &ev.content.msgtype {
            MessageType::Text(t) => t.body.clone(),
            MessageType::Notice(t) => t.body.clone(),
            MessageType::Emote(t) => format!("* {}", t.body),
            MessageType::Image(_) => "Sent a picture".to_owned(),
            MessageType::Video(_) => "Sent a video".to_owned(),
            MessageType::Audio(_) => "Sent a voice message".to_owned(),
            MessageType::File(f) => format!("Sent a file: {}", f.body),
            _ => "Sent a message".to_owned(),
        };
        let sender = match room.get_member_no_sync(&ev.sender).await {
            Ok(Some(m)) => m.display_name().unwrap_or(ev.sender.localpart()).to_owned(),
            _ => ev.sender.localpart().to_owned(),
        };
        let body: String = if body.chars().count() > 200 { body.chars().take(200).chain("…".chars()).collect() } else { body };
        let name = room.display_name().await.map(|n| n.to_string()).unwrap_or_default();
        return Ok(Some(LatestMessage { sender, body, room: name, mine: Some(ev.sender.as_ref()) == client.user_id() }));
    }
    Ok(None)
}
