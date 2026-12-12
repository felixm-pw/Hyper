//! Servers and channels: Matrix spaces (what Discord calls a server) and the
//! rooms in them (its channels). The same spaces Element and Cinny show.
//!
//! Events emitted to the UI:
//!   "spaces"   Vec<Server>             your top-level spaces (with unread totals)
//!   "unreads"  { roomId: count, ... }  unread counts of every channel you're in
//!   "mentions" { roomId: count, ... }  of those, ones mentioning you (non-zero only)
//!
//! Channels come from the space's /hierarchy, so they include rooms you
//! haven't joined yet (join_channel joins one). A space inside a space shows
//! as a category with its own channels, one level deep, like Discord.

use std::{
    collections::{BTreeSet, HashMap, HashSet},
    sync::{Arc, LazyLock},
};

use matrix_sdk::{
    ruma::{room::RoomType, OwnedRoomId, OwnedServerName, RoomOrAliasId},
    Client, RoomState,
};
use matrix_sdk_ui::spaces::{room_list::SpaceRoomListPaginationState, SpaceRoom, SpaceRoomList, SpaceService};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

use crate::{current_client, err, media, parse_room_id, AppState, CmdResult};

/// Room types used for voice/video rooms: MSC3417 (Element Call, Cinny) and
/// Element Web's older video rooms.
const VOICE_TYPES: &[&str] = &["org.matrix.msc3417.call", "io.element.video"];
/// Pages of /hierarchy to read per space at most (each holds many rooms).
const MAX_PAGES: usize = 10;

#[derive(Default)]
struct Spaces {
    service: Option<Arc<SpaceService>>,
    /// A space's channel list, kept once loaded (it follows joins and leaves).
    lists: HashMap<OwnedRoomId, Arc<SpaceRoomList>>,
    /// What the UI was last told, so unchanged syncs send nothing.
    last_servers: Vec<Server>,
    last_unreads: HashMap<String, u64>,
    last_mentions: HashMap<String, u64>,
}

static SPACES: LazyLock<Mutex<Spaces>> = LazyLock::new(Default::default);

/// Every room that belongs to a server: the spaces themselves and all the
/// rooms under them. Everything else you're in is a chat (a DM or a group).
pub async fn server_rooms(client: &Client) -> HashSet<OwnedRoomId> {
    let mut rooms = HashSet::new();
    for f in service(client).await.space_filters().await {
        rooms.insert(f.space_room.room_id.clone());
        rooms.extend(f.descendants.iter().cloned());
    }
    rooms
}

/// A voice (or video) room, which only makes sense as a server's channel.
pub fn is_voice_room(room: &matrix_sdk::Room) -> bool {
    room.room_type().is_some_and(|t| VOICE_TYPES.contains(&t.to_string().as_str()))
}

/// Forget everything (logging out, or a new session).
pub async fn reset() {
    *SPACES.lock().await = Spaces::default();
}

async fn service(client: &Client) -> Arc<SpaceService> {
    let mut spaces = SPACES.lock().await;
    if let Some(s) = &spaces.service {
        return s.clone();
    }
    let s = Arc::new(SpaceService::new(client.clone()).await);
    spaces.service = Some(s.clone());
    s
}

#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    id: String,
    name: String,
    /// Thumbnail URL of the space's avatar.
    avatar: Option<String>,
    /// Unread messages across the channels you're in.
    unread: u64,
    /// The channels you're in (the UI totals them up, minus muted ones).
    channels: Vec<String>,
}

/// Your spaces and channel unread counts, worked out from local state. Called
/// whenever the room list changes (every sync); tells the UI only what changed.
pub async fn update(app: &AppHandle, client: &Client) {
    let service = service(client).await;
    let filters = service.space_filters().await;

    // Level 0: top-level spaces (direct children). Level 1: spaces inside
    // them (all their descendants). Together: every room under a top-level space.
    let deeper: HashMap<&OwnedRoomId, &Vec<OwnedRoomId>> = filters
        .iter()
        .filter(|f| f.level == 1)
        .map(|f| (&f.space_room.room_id, &f.descendants))
        .collect();
    let unread_of = |id: &OwnedRoomId| {
        client
            .get_room(id)
            .filter(|r| r.state() == RoomState::Joined)
            .map(|r| (r.num_unread_messages(), r.num_unread_mentions()))
    };

    let mut servers = Vec::new();
    let mut unreads = HashMap::new();
    let mut mentions = HashMap::new();
    for top in filters.iter().filter(|f| f.level == 0) {
        let mut rooms: BTreeSet<&OwnedRoomId> = top.descendants.iter().collect();
        for child in &top.descendants {
            if let Some(more) = deeper.get(child) {
                rooms.extend(more.iter());
            }
        }
        let mut unread = 0;
        let mut channels = Vec::new();
        for id in rooms {
            if let Some((n, m)) = unread_of(id) {
                unread += n;
                unreads.insert(id.to_string(), n);
                if m > 0 {
                    mentions.insert(id.to_string(), m);
                }
                channels.push(id.to_string());
            }
        }
        let room = &top.space_room;
        servers.push(Server {
            id: room.room_id.to_string(),
            name: room.display_name.clone(),
            avatar: room.avatar_url.as_ref().and_then(|mxc| media::thumbnail_url(mxc.as_str())),
            unread,
            channels,
        });
    }

    let mut spaces = SPACES.lock().await;
    if servers != spaces.last_servers {
        let _ = app.emit("spaces", &servers);
        spaces.last_servers = servers;
    }
    if unreads != spaces.last_unreads {
        let _ = app.emit("unreads", &unreads);
        spaces.last_unreads = unreads;
    }
    if mentions != spaces.last_mentions {
        let _ = app.emit("mentions", &mentions);
        spaces.last_mentions = mentions;
    }
}

#[tauri::command]
pub async fn list_spaces(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Vec<Server>> {
    let client = current_client(&state)?;
    SPACES.lock().await.last_servers.clear(); // make update() send it again
    update(&app, &client).await;
    Ok(SPACES.lock().await.last_servers.clone())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    id: String,
    name: String,
    topic: Option<String>,
    /// "text" or "voice".
    kind: &'static str,
    joined: bool,
    unread: u64,
    /// People in it (as the server reports; for rooms you're not in).
    members: u64,
    /// Servers to join it through (from the space).
    via: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    /// The sub-space it comes from; None for the space's own channels.
    id: Option<String>,
    name: String,
    channels: Vec<Channel>,
}

/// A space's channel list, loading it from the server (all pages) the first
/// time or when `refresh` is set.
async fn rooms_of(client: &Client, space_id: OwnedRoomId, refresh: bool) -> CmdResult<Vec<SpaceRoom>> {
    let existing = SPACES.lock().await.lists.get(&space_id).cloned();
    let list = match existing {
        Some(list) if !refresh => list,
        _ => {
            let list = Arc::new(SpaceRoomList::new(client.clone(), space_id.clone()).await);
            for _ in 0..MAX_PAGES {
                list.paginate().await.map_err(err)?;
                if list.pagination_state() == (SpaceRoomListPaginationState::Idle { end_reached: true }) {
                    break;
                }
            }
            SPACES.lock().await.lists.insert(space_id, list.clone());
            list
        }
    };
    Ok(list.rooms().await)
}

fn is_space(room: &SpaceRoom) -> bool {
    matches!(room.room_type, Some(RoomType::Space))
}

fn channel(client: &Client, room: &SpaceRoom) -> Channel {
    let joined_room = client.get_room(&room.room_id).filter(|r| r.state() == RoomState::Joined);
    let voice = room.room_type.as_ref().is_some_and(|t| VOICE_TYPES.contains(&t.as_str()));
    Channel {
        id: room.room_id.to_string(),
        name: room.name.clone().unwrap_or_else(|| room.display_name.clone()),
        topic: room.topic.clone(),
        kind: if voice { "voice" } else { "text" },
        joined: joined_room.is_some(),
        unread: joined_room.as_ref().map(|r| r.num_unread_messages()).unwrap_or(0),
        members: room.num_joined_members,
        via: room.via.iter().map(|s| s.to_string()).collect(),
    }
}

/// A space's channels: its own rooms first, then one category per space
/// inside it. DMs that happen to be in a space are left out.
#[tauri::command]
pub async fn space_channels(state: State<'_, AppState>, space_id: String, refresh: bool) -> CmdResult<Vec<Category>> {
    let client = current_client(&state)?;
    let space_id = parse_room_id(&space_id)?;
    let rooms = rooms_of(&client, space_id, refresh).await?;
    let wanted = |r: &&SpaceRoom| r.is_dm != Some(true) && !matches!(r.room_type, Some(RoomType::Policy));

    let mut categories = vec![Category {
        id: None,
        name: String::new(),
        channels: rooms.iter().filter(|r| !is_space(r)).filter(wanted).map(|r| channel(&client, r)).collect(),
    }];
    for sub in rooms.iter().filter(|r| is_space(r)) {
        // A sub-space we can't read (private, not joined) just stays empty.
        let inner = rooms_of(&client, sub.room_id.clone(), refresh).await.unwrap_or_default();
        categories.push(Category {
            id: Some(sub.room_id.to_string()),
            name: sub.name.clone().unwrap_or_else(|| sub.display_name.clone()),
            channels: inner.iter().filter(|r| !is_space(r)).filter(wanted).map(|r| channel(&client, r)).collect(),
        });
    }
    Ok(categories)
}

/// Join a channel you can see in a space but aren't in yet.
#[tauri::command]
pub async fn join_channel(state: State<'_, AppState>, room_id: String, via: Vec<String>) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room_id = parse_room_id(&room_id)?;
    let via: Vec<OwnedServerName> = via.iter().filter_map(|s| OwnedServerName::try_from(s.as_str()).ok()).collect();
    let target: &RoomOrAliasId = (&*room_id).into();
    client.join_room_by_id_or_alias(target, &via).await.map_err(err)?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    user_id: String,
    name: Option<String>,
    avatar: Option<String>,
}

/// Names and avatars of people in a room (e.g. who's in a voice channel).
#[tauri::command]
pub async fn room_people(state: State<'_, AppState>, room_id: String, user_ids: Vec<String>) -> CmdResult<Vec<Person>> {
    let client = current_client(&state)?;
    let room = client.get_room(&parse_room_id(&room_id)?).ok_or("Unknown room")?;
    let mut people = Vec::new();
    for id in user_ids {
        let Ok(uid) = matrix_sdk::ruma::OwnedUserId::try_from(id.as_str()) else { continue };
        let member = room.get_member_no_sync(&uid).await.ok().flatten();
        people.push(Person {
            name: member.as_ref().and_then(|m| m.display_name().map(str::to_owned)),
            avatar: member
                .as_ref()
                .and_then(|m| m.avatar_url())
                .and_then(|mxc| media::thumbnail_url(mxc.as_str())),
            user_id: id,
        });
    }
    Ok(people)
}

// ---------------------------------------------------------- create / join

/// Room type of a voice channel (MSC3417, as Element Call and Cinny use).
const VOICE_ROOM_TYPE: &str = "org.matrix.msc3417.call";
/// The state event that says someone is in a room's call (see rtc.rs).
const CALL_MEMBER_EVENT: &str = "org.matrix.msc3401.call.member";

/// Create a server: a space with your name and icon, and a text channel
/// (#general) and a voice channel (General) in it.
///
/// Sent as raw bytes (the icon, or nothing) with headers:
///   x-name    the server's name (percent-encoded)
///   x-public  "1": anyone with the link can join; otherwise invite only
///   x-mime    the icon's type (when there is one)
///
/// The channels are open to the server's members (restricted join rule), so
/// whoever joins the server can open them; the voice channel lets members
/// join its call. Returns the new space's ID.
#[tauri::command]
pub async fn create_space(request: tauri::ipc::Request<'_>, app: AppHandle, state: State<'_, AppState>) -> CmdResult<String> {
    use matrix_sdk::ruma::{
        api::client::room::{create_room::v3::{CreationContent, Request as CreateRoom, RoomPreset}, Visibility},
        events::{
            room::{avatar::RoomAvatarEventContent, encryption::RoomEncryptionEventContent, join_rules::RoomJoinRulesEventContent},
            space::{child::SpaceChildEventContent, parent::SpaceParentEventContent},
            InitialStateEvent,
        },
        room::{AllowRule, JoinRule},
        serde::Raw,
    };

    let tauri::ipc::InvokeBody::Raw(icon) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let name = percent_encoding::percent_decode_str(&header("x-name").unwrap_or_default()).decode_utf8_lossy().trim().to_owned();
    if name.is_empty() {
        return Err("Give your server a name".into());
    }
    let public = header("x-public").as_deref() == Some("1");

    let client = current_client(&state)?;
    let server = client.user_id().ok_or("Not logged in")?.server_name().to_owned();

    // The icon first, so the space has it from the start.
    let avatar = if icon.is_empty() {
        None
    } else {
        let mime: mime::Mime = header("x-mime").ok_or("missing header x-mime")?.parse().map_err(err)?;
        if mime.type_() != mime::IMAGE {
            return Err("The icon must be an image".into());
        }
        Some(client.media().upload(&mime, icon.clone(), None).await.map_err(err)?.content_uri)
    };

    // The space.
    let mut creation = CreationContent::new();
    creation.room_type = Some(RoomType::Space);
    let mut req = CreateRoom::new();
    req.name = Some(name.clone());
    req.creation_content = Some(Raw::new(&creation).map_err(err)?);
    req.preset = Some(if public { RoomPreset::PublicChat } else { RoomPreset::PrivateChat });
    req.visibility = Visibility::Private; // not listed in the server's directory
    if let Some(url) = &avatar {
        let mut content = RoomAvatarEventContent::new();
        content.url = Some(url.clone());
        req.initial_state.push(InitialStateEvent::with_empty_state_key(content).to_raw_any());
    }
    let space = client.create_room(req).await.map_err(err)?;
    let space_id = space.room_id().to_owned();

    // Its channels: members of the space can join them.
    for (channel_name, voice) in [("general", false), ("General", true)] {
        let mut req = CreateRoom::new();
        req.name = Some(channel_name.to_owned());
        req.preset = Some(RoomPreset::PrivateChat);
        req.initial_state.push(
            InitialStateEvent::with_empty_state_key(RoomJoinRulesEventContent::new(JoinRule::Restricted(
                matrix_sdk::ruma::room::Restricted::new(vec![AllowRule::room_membership(space_id.clone())]),
            )))
            .to_raw_any(),
        );
        let mut parent = SpaceParentEventContent::new(vec![server.clone()]);
        parent.canonical = true;
        req.initial_state.push(InitialStateEvent::new(space_id.clone(), parent).to_raw_any());
        req.initial_state.push(InitialStateEvent::with_empty_state_key(RoomEncryptionEventContent::with_recommended_defaults()).to_raw_any());
        if voice {
            let mut creation = CreationContent::new();
            creation.room_type = Some(RoomType::from(VOICE_ROOM_TYPE));
            req.creation_content = Some(Raw::new(&creation).map_err(err)?);
            // Anyone in it may say they're in its call.
            let levels = serde_json::json!({ "events": { CALL_MEMBER_EVENT: 0 } });
            req.power_level_content_override = Some(Raw::from_json_string(levels.to_string()).map_err(err)?);
        }
        let room = client.create_room(req).await.map_err(err)?;
        space
            .send_state_event_for_key(room.room_id(), SpaceChildEventContent::new(vec![server.clone()]))
            .await
            .map_err(err)?;
    }

    update(&app, &client).await;
    Ok(space_id.to_string())
}

/// What joining a server found.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Joined {
    id: String,
    /// It's a space (a server). Links can point at ordinary rooms too.
    is_space: bool,
}

/// Join a server from an invite link (https://matrix.to/#/..., matrix:...),
/// an address (#name:server) or an ID (!id:server).
#[tauri::command]
pub async fn join_space(app: AppHandle, state: State<'_, AppState>, link: String) -> CmdResult<Joined> {
    use matrix_sdk::ruma::{MatrixToUri, MatrixUri, OwnedRoomOrAliasId, matrix_uri::MatrixId};

    let link = link.trim();
    let (target, via): (OwnedRoomOrAliasId, Vec<OwnedServerName>) = if link.contains("matrix.to/") {
        let uri = MatrixToUri::parse(link).map_err(|_| "That link doesn't look right")?;
        (target_of(uri.id())?, uri.via().to_vec())
    } else if link.starts_with("matrix:") {
        let uri = MatrixUri::parse(link).map_err(|_| "That link doesn't look right")?;
        (target_of(uri.id())?, uri.via().to_vec())
    } else {
        let id = OwnedRoomOrAliasId::try_from(link).map_err(|_| "Paste an invite link, or an address like #name:server")?;
        // A bare ID needs a server to go through: try the one in the ID.
        let via = id.server_name().map(|s| vec![s.to_owned()]).unwrap_or_default();
        (id, via)
    };

    fn target_of(id: &MatrixId) -> CmdResult<OwnedRoomOrAliasId> {
        match id {
            MatrixId::Room(id) => Ok(id.clone().into()),
            MatrixId::RoomAlias(alias) => Ok(alias.clone().into()),
            _ => Err("That link isn't to a server".into()),
        }
    }

    let client = current_client(&state)?;
    let room = client.join_room_by_id_or_alias(&target, &via).await.map_err(err)?;
    update(&app, &client).await;
    Ok(Joined { id: room.room_id().to_string(), is_space: room.is_space() })
}

/// Leave a server: every channel of it you're in (sub-spaces too), then the
/// space itself. A channel that won't let go is skipped, not fatal.
#[tauri::command]
pub async fn leave_server(app: AppHandle, state: State<'_, AppState>, server_id: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    let space_id = parse_room_id(&server_id)?;
    let filters = service(&client).await.space_filters().await;
    let mut rooms: BTreeSet<OwnedRoomId> = BTreeSet::new();
    if let Some(top) = filters.iter().find(|f| f.space_room.room_id == space_id) {
        rooms.extend(top.descendants.iter().cloned());
        for f in filters.iter().filter(|f| top.descendants.contains(&f.space_room.room_id)) {
            rooms.extend(f.descendants.iter().cloned());
        }
    }
    rooms.remove(&space_id);
    for id in rooms {
        if let Some(room) = client.get_room(&id).filter(|r| r.state() == RoomState::Joined) {
            if let Err(e) = room.leave().await {
                eprintln!("leaving {id}: {e:#}");
            }
        }
    }
    let space = client.get_room(&space_id).ok_or("You're not in that server")?;
    space.leave().await.map_err(err)?;
    update(&app, &client).await;
    Ok(())
}

/// "Delete" a server you own. Matrix can't delete a room, so this shuts it
/// down for good instead: every channel (and the space itself) becomes
/// invite-only and leaves the room directory, everyone else is removed, the
/// channels are unlinked from the space, and then you leave. Nobody is left
/// who could let anyone back in. The history stays on the servers that had it.
#[tauri::command]
pub async fn delete_server(app: AppHandle, state: State<'_, AppState>, server_id: String) -> CmdResult<()> {
    use matrix_sdk::ruma::{
        api::client::{room::Visibility, state::send_state_event},
        events::{room::join_rules::JoinRule, AnyStateEventContent, StateEventType},
        serde::Raw,
    };
    use matrix_sdk::RoomMemberships;

    let client = current_client(&state)?;
    let me = client.user_id().ok_or("Not logged in")?.to_owned();
    let space_id = parse_room_id(&server_id)?;
    let space = client.get_room(&space_id).ok_or("You're not in that server")?;
    if !can_delete(&space, &me).await {
        return Err("Only the server's owner can delete it".into());
    }

    // Every room under it you're in: its channels and sub-spaces, deepest last.
    let filters = service(&client).await.space_filters().await;
    let mut rooms: Vec<OwnedRoomId> = Vec::new();
    if let Some(top) = filters.iter().find(|f| f.space_room.room_id == space_id) {
        rooms.extend(top.descendants.iter().cloned());
        for f in filters.iter().filter(|f| top.descendants.contains(&f.space_room.room_id)) {
            rooms.extend(f.descendants.iter().cloned());
        }
    }
    rooms.sort();
    rooms.dedup();
    rooms.retain(|id| *id != space_id);

    let shut = |room: matrix_sdk::Room| {
        let me = me.clone();
        async move {
            let id = room.room_id().to_owned();
            let privacy = room.privacy_settings();
            if let Err(e) = privacy.update_join_rule(JoinRule::Invite).await {
                eprintln!("delete server: {id} invite-only: {e:#}");
            }
            let _ = privacy.update_room_visibility(Visibility::Private).await;
            let _ = privacy.update_canonical_alias(None, vec![]).await;
            // End any call in it: everyone's call membership off (they're about
            // to be removed and couldn't clear their own), so nobody shows as
            // still in it. Their apps hang up as they're removed.
            if let Ok(events) = room.get_state_events(StateEventType::from(super::rtc::MEMBER_EVENT)).await {
                for raw in events {
                    let matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState::Sync(raw) = raw else { continue };
                    let live = raw
                        .get_field::<serde_json::Map<String, serde_json::Value>>("content")
                        .ok()
                        .flatten()
                        .is_some_and(|c| !c.is_empty());
                    let Ok(Some(key)) = raw.get_field::<String>("state_key") else { continue };
                    if live {
                        let _ = room.send_state_event_raw(super::rtc::MEMBER_EVENT, &key, serde_json::json!({})).await;
                    }
                }
            }
            match room.members(RoomMemberships::JOIN | RoomMemberships::INVITE).await {
                Ok(members) => {
                    for m in members.iter().filter(|m| m.user_id() != me) {
                        if let Err(e) = room.kick_user(m.user_id(), Some("This server was deleted")).await {
                            eprintln!("delete server: removing {} from {id}: {e:#}", m.user_id());
                        }
                    }
                }
                Err(e) => eprintln!("delete server: members of {id}: {e:#}"),
            }
        }
    };

    // Channels first: shut each, unlink it from whichever space lists it, then leave.
    let parents: Vec<OwnedRoomId> = std::iter::once(space_id.clone())
        .chain(filters.iter().filter(|f| rooms.contains(&f.space_room.room_id)).map(|f| f.space_room.room_id.clone()))
        .collect();
    for id in rooms.iter().rev() {
        let Some(room) = client.get_room(id).filter(|r| r.state() == RoomState::Joined) else { continue };
        shut(room).await;
    }
    for parent in &parents {
        for child in &rooms {
            let body = Raw::<AnyStateEventContent>::from_json(serde_json::value::to_raw_value(&serde_json::json!({})).unwrap());
            let req = send_state_event::v3::Request::new_raw(parent.clone(), StateEventType::SpaceChild, child.to_string(), body);
            let _ = client.send(req).await; // only the links that exist matter
        }
    }
    for id in rooms.iter().rev() {
        if let Some(room) = client.get_room(id).filter(|r| r.state() == RoomState::Joined) {
            let _ = room.leave().await;
        }
    }
    // Then the server itself.
    shut(space.clone()).await;
    space.leave().await.map_err(err)?;
    update(&app, &client).await;
    Ok(())
}

/// Whether you can delete the server: remove people, lock it and unlink
/// its channels (what its owner / an admin can do).
pub async fn can_delete(room: &matrix_sdk::Room, me: &matrix_sdk::ruma::UserId) -> bool {
    use matrix_sdk::ruma::events::StateEventType;
    room.power_levels().await.is_ok_and(|p| {
        p.user_can_kick(me)
            && p.user_can_send_state(me, StateEventType::RoomJoinRules)
            && p.user_can_send_state(me, StateEventType::SpaceChild)
            && p.user_can_send_state(me, StateEventType::RoomPowerLevels)
    })
}
