use crate::matrix::spaces;
use crate::media;
use crate::{current_client, err, parse_room_id, AppState, CmdResult};
use futures_util::{pin_mut, StreamExt};
use matrix_sdk::Client;
use matrix_sdk_ui::{room_list_service::filters, room_list_service::RoomListService};
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RoomInfo {
    id: String,
    name: String,
    /// Thumbnail URL of the room avatar, or the other person's avatar.
    avatar: Option<String>,
    /// The other person in the DM; seeds a fallback colour when there's no avatar.
    user_id: Option<String>,
    /// Messages you haven't read yet (counted on this device from your read
    /// receipt, so it works in encrypted chats too).
    unread: u64,
    /// Of those, ones that mention you (a "mentions only" chat still pings for these).
    mentions: u64,
    /// When its newest message was sent (ms); 0 if not known (yet).
    activity: u64,
    /// A group chat (more than two people, or a room that isn't a DM).
    group: bool,
    /// People in it (joined or invited).
    members: u64,
}

/// An invite to a chat or a server, waiting for you to accept or decline it.
#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InviteInfo {
    room_id: String,
    name: String,
    avatar: Option<String>,
    /// "dm" (a one-to-one chat), "group" or "server".
    kind: &'static str,
    topic: Option<String>,
    /// People in it (joined), as far as the invite tells.
    members: u64,
    inviter_id: String,
    inviter_name: Option<String>,
    inviter_avatar: Option<String>,
    /// When you were invited (ms), if the server said.
    at: Option<u64>,
}

// ------------------------------------------------------------------ rooms

pub(crate) async fn watch_rooms(
    app: AppHandle,
    client: Client,
    rls: Arc<RoomListService>,
) -> anyhow::Result<()> {
    let list = rls.all_rooms().await?;
    let (stream, controller) = list.entries_with_dynamic_adapters(500);
    controller.set_filter(Box::new(filters::new_filter_non_left()));
    pin_mut!(stream);

    // We only use the stream as a "something changed" signal, and only tell
    // the UI when the DM list really changed (it fires on every sync).
    let mut last = dm_rooms(&client).await;
    let _ = app.emit("rooms", &last);
    let mut last_invites = invites(&client).await;
    let _ = app.emit("invites", &last_invites);
    spaces::reset().await; // a new session: nothing from the last one
    spaces::update(&app, &client).await;
    while stream.next().await.is_some() {
        let rooms = dm_rooms(&client).await;
        if rooms != last {
            let _ = app.emit("rooms", &rooms);
            last = rooms;
        }
        let now = invites(&client).await;
        if now != last_invites {
            let _ = app.emit("invites", &now);
            last_invites = now;
        }
        spaces::update(&app, &client).await;
    }
    Ok(())
}

/// Your chats for the Direct messages list: DMs and group chats, i.e. every
/// room you're in that isn't a server or part of one. Most recently active
/// first (newest message, then the server's recency stamp, the order
/// Element uses too).
async fn dm_rooms(client: &Client) -> Vec<RoomInfo> {
    let latest = client.latest_events().await;
    let in_servers = spaces::server_rooms(client).await;
    let mut rooms = Vec::new();
    for room in client.joined_rooms() {
        if room.is_space() || spaces::is_voice_room(&room) || in_servers.contains(room.room_id()) {
            continue;
        }
        let direct = room.is_direct().await.unwrap_or(false);
        let members = room.active_members_count();
        let group = !direct || members > 2;
        // Keep each DM's newest message (and its time) up to date; a no-op
        // for a room it already follows.
        if let Some(latest) = latest {
            let _ = latest.listen_to_room(room.room_id()).await;
        }
        let recency = (
            room.latest_event_timestamp()
                .map(|ts| u64::from(ts.0))
                .unwrap_or(0),
            room.recency_stamp().map(u64::from).unwrap_or(0),
        );
        let name = match room.display_name().await {
            Ok(name) => name.to_string(),
            Err(_) => room.room_id().to_string(),
        };
        // DMs rarely have their own avatar; fall back to the other person's.
        // A group without one gets its initial instead of someone's face.
        let hero = if group {
            None
        } else {
            room.heroes().await.into_iter().next()
        };
        let avatar = room
            .avatar_url()
            .or_else(|| hero.as_ref().and_then(|h| h.avatar_url.clone()))
            .and_then(|mxc| media::thumbnail_url(mxc.as_str()));
        rooms.push((
            recency,
            RoomInfo {
                id: room.room_id().to_string(),
                name,
                avatar,
                user_id: hero.map(|h| h.user_id.to_string()),
                unread: room.num_unread_messages(),
                mentions: room.num_unread_mentions(),
                activity: recency.0,
                group,
                members,
            },
        ));
    }
    rooms.sort_by(|(a, ra), (b, rb)| {
        b.cmp(a)
            .then_with(|| ra.name.to_lowercase().cmp(&rb.name.to_lowercase()))
    });
    rooms.into_iter().map(|(_, r)| r).collect()
}

/// Invites waiting for you, newest first.
async fn invites(client: &Client) -> Vec<InviteInfo> {
    let mut out = Vec::new();
    for room in client.invited_rooms() {
        let details = room.invite_details().await.ok();
        let inviter = details.as_ref().and_then(|d| d.inviter.as_ref());
        let inviter_id = details
            .as_ref()
            .map(|d| d.inviter_id.to_string())
            .unwrap_or_default();
        let me = details.as_ref().map(|d| d.invitee.event().clone());
        let direct = me
            .as_ref()
            .and_then(|e| match e.as_ref() {
                matrix_sdk::deserialized_responses::SyncOrStrippedState::Sync(
                    matrix_sdk::ruma::events::SyncStateEvent::Original(ev),
                ) => ev.content.is_direct,
                matrix_sdk::deserialized_responses::SyncOrStrippedState::Stripped(ev) => {
                    ev.content.is_direct
                }
                _ => None,
            })
            .unwrap_or(false)
            || room.is_direct().await.unwrap_or(false);
        let kind = if room.is_space() {
            "server"
        } else if direct {
            "dm"
        } else {
            "group"
        };
        let at = me.as_ref().and_then(|e| match e.as_ref() {
            matrix_sdk::deserialized_responses::SyncOrStrippedState::Sync(ev) => {
                Some(u64::from(ev.origin_server_ts().0))
            }
            _ => None,
        });
        let inviter_name = inviter.and_then(|m| m.display_name().map(str::to_owned));
        let inviter_avatar = inviter
            .and_then(|m| m.avatar_url())
            .and_then(|mxc| media::thumbnail_url(mxc.as_str()));
        // A DM invite is named after (and looks like) the one who sent it.
        let name = match room.display_name().await {
            Ok(n) if kind != "dm" => n.to_string(),
            _ => inviter_name.clone().unwrap_or_else(|| inviter_id.clone()),
        };
        let avatar = room
            .avatar_url()
            .and_then(|mxc| media::thumbnail_url(mxc.as_str()))
            .or_else(|| {
                if kind == "dm" {
                    inviter_avatar.clone()
                } else {
                    None
                }
            });
        out.push(InviteInfo {
            room_id: room.room_id().to_string(),
            name,
            avatar,
            kind,
            topic: room.topic(),
            members: room.joined_members_count(),
            inviter_id,
            inviter_name,
            inviter_avatar,
            at,
        });
    }
    out.sort_by(|a, b| {
        b.at.cmp(&a.at)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

#[tauri::command]
pub(crate) async fn list_invites(state: State<'_, AppState>) -> CmdResult<Vec<InviteInfo>> {
    let client = current_client(&state)?;
    Ok(invites(&client).await)
}

/// Accept an invite: join the chat or server.
#[tauri::command]
pub(crate) async fn accept_invite(state: State<'_, AppState>, room_id: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room = client
        .get_room(&parse_room_id(&room_id)?)
        .ok_or("That invite is gone")?;
    room.join().await.map_err(err)?;
    Ok(())
}

/// Decline an invite (it goes away; they can invite you again).
#[tauri::command]
pub(crate) async fn decline_invite(state: State<'_, AppState>, room_id: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room = client
        .get_room(&parse_room_id(&room_id)?)
        .ok_or("That invite is gone")?;
    room.leave().await.map_err(err)?;
    Ok(())
}

/// Someone you might start a chat with, from their public profile.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UserPreview {
    user_id: String,
    display_name: Option<String>,
    avatar: Option<String>,
    /// The DM you already have with them, if any.
    existing_room: Option<String>,
}

pub(crate) fn parse_user_id(user_id: &str) -> CmdResult<matrix_sdk::ruma::OwnedUserId> {
    matrix_sdk::ruma::UserId::parse(user_id.trim())
        .map_err(|_| "That isn't a Matrix ID (like @name:matrix.org)".to_owned())
}

/// Looks up a user's public profile (name and avatar) for the new-chat panel.
#[tauri::command]
pub(crate) async fn lookup_user(
    state: State<'_, AppState>,
    user_id: String,
) -> CmdResult<UserPreview> {
    let client = current_client(&state)?;
    let user_id = parse_user_id(&user_id)?;
    let profile = client
        .account()
        .fetch_user_profile_of(&user_id)
        .await
        .map_err(|_| "No one with that Matrix ID was found".to_owned())?;
    let text = |field: &str| {
        profile
            .get(field)
            .and_then(|v| v.as_str())
            .map(str::to_owned)
    };
    Ok(UserPreview {
        display_name: text("displayname"),
        avatar: text("avatar_url").and_then(|mxc| media::thumbnail_url(&mxc)),
        existing_room: client
            .get_dm_room(&user_id)
            .map(|r| r.room_id().to_string()),
        user_id: user_id.to_string(),
    })
}

/// Opens a DM with someone: the one you already have, or a new encrypted one
/// (they get an invite). Returns the room ID.
#[tauri::command]
pub(crate) async fn create_dm(state: State<'_, AppState>, user_id: String) -> CmdResult<String> {
    let client = current_client(&state)?;
    let user_id = parse_user_id(&user_id)?;
    if client.user_id() == Some(&*user_id) {
        return Err("That's you".into());
    }
    if let Some(room) = client.get_dm_room(&user_id) {
        return Ok(room.room_id().to_string());
    }
    let room = client.create_dm(&user_id).await.map_err(err)?;
    Ok(room.room_id().to_string())
}

#[tauri::command]
pub(crate) async fn list_rooms(state: State<'_, AppState>) -> CmdResult<Vec<RoomInfo>> {
    let client = current_client(&state)?;
    Ok(dm_rooms(&client).await)
}
