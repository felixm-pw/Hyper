//! Voice calls over MatrixRTC, the way Element Call (and so Element X and
//! Cinny) does them today on servers like matrix.org:
//!
//!  * Media goes through a LiveKit SFU the homeserver advertises
//!    (`org.matrix.msc4143.rtc_foci` in .well-known, or the RTC transports
//!    endpoint). The web view connects to it with `livekit-client`; we fetch
//!    the LiveKit token here, from the homeserver's JWT service
//!    (`POST {livekit_service_url}/sfu/get` with a Matrix OpenID token).
//!  * Who is in the call: an `org.matrix.msc3401.call.member` state event per
//!    device (state key `_@user:server_DEVICE_m.call`); `{}` means "left".
//!  * Ringing: an `org.matrix.msc4075.rtc.notification` (and the older
//!    `org.matrix.msc4075.call.notify`) so Element X / Cinny ring.
//!  * Media is end-to-end encrypted with a random key per participant, shared
//!    as an `io.element.call.encryption_keys` room event (which is itself
//!    encrypted in an encrypted room). The web view hands the keys to
//!    LiveKit's E2EE worker; LiveKit identities are `@user:server:DEVICE`.
//!
//! UI events:
//!   "call-members"  { roomId, others, fresh }   who else is in a room's call
//!                                              (`fresh`: someone just joined;
//!                                              the UI rings for a fresh DM call)
//!   "call-key"      { roomId, identity, index, key }  a participant's media key
//!   "call-ended"    { roomId, removed, reason }  you left, were removed from
//!                                              or banned from the call's room
//!                                              (e.g. its server was deleted):
//!                                              the media server doesn't know, so
//!                                              the UI hangs up
//!
//! Hyper adds to its call membership `io.hyper.muted` / `io.hyper.deafened`
//! (so the channel list shows them to everyone, not only those in the call)
//! and `io.hyper.session` (one per join: a change with the same session is a
//! mute toggle, not someone (re)joining, so no key resend or ringing).

use std::{
    collections::HashMap,
    collections::HashSet,
    sync::{LazyLock, Mutex},
    time::Duration,
};

use matrix_sdk::{
    deserialized_responses::RawAnySyncOrStrippedState,
    event_handler::{Ctx, RawEvent},
    ruma::{
        api::client::rtc::RtcTransport,
        events::{
            call::member::CallMemberEventContent, AnySyncTimelineEvent, OriginalSyncStateEvent,
            StateEventType,
        },
        serde::{Base64, Raw},
        MilliSecondsSinceUnixEpoch, OwnedRoomId,
    },
    Client, Room,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::AppState;

pub(crate) const MEMBER_EVENT: &str = "org.matrix.msc3401.call.member";
const KEYS_EVENT: &str = "io.element.call.encryption_keys";
/// How long others' clients ring for.
const RING_FOR: Duration = Duration::from_secs(30);
/// A call membership younger than this counts as "just joined" (rings).
const FRESH: Duration = Duration::from_secs(60);

/// The call we are in.
pub struct ActiveCall {
    room_id: OwnedRoomId,
    state_key: String,
    /// Our media key (16 random bytes), as sent to the others.
    key: String,
    /// Our membership content (sent again with a new mute/deafen).
    membership: serde_json::Value,
}

/// Media keys others have sent, per room, by LiveKit identity. Kept from
/// before we join: a caller sends their key while we're still ringing.
static KEYS: LazyLock<Mutex<HashMap<OwnedRoomId, HashMap<String, Key>>>> = LazyLock::new(Default::default);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    identity: String,
    index: u32,
    key: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MembersEvent {
    room_id: String,
    /// Other people in the call (user IDs), not counting this device.
    others: Vec<String>,
    fresh: bool,
    /// Of everyone in the call, who has their mic off / is deafened (Hyper users).
    muted: Vec<String>,
    deafened: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct KeyEvent {
    room_id: String,
    #[serde(flatten)]
    key: Key,
}

/// What the web view needs to connect.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Joined {
    /// LiveKit SFU websocket URL and access token.
    url: String,
    jwt: String,
    /// Our LiveKit identity (`@user:server:DEVICE`) and media key.
    identity: String,
    key: String,
    /// Keys others in the call have already sent.
    keys: Vec<Key>,
}

fn state_key(client: &Client) -> Option<String> {
    Some(format!("_{}_{}_m.call", client.user_id()?, client.device_id()?))
}

fn now_ms() -> u64 {
    u64::from(MilliSecondsSinceUnixEpoch::now().0)
}

/// The homeserver's LiveKit JWT service.
async fn livekit_service(client: &Client) -> Result<String, String> {
    let mut transports = client.discover_rtc_transports().await.ok().flatten().unwrap_or_default();
    if transports.is_empty() {
        transports = client.well_known_rtc_transports().await.unwrap_or_default();
    }
    #[allow(deprecated)]
    transports
        .into_iter()
        .find_map(|t| match t {
            RtcTransport::LegacyLiveKit(info) => info.service_url,
            _ => None,
        })
        .ok_or_else(|| "Your homeserver doesn't offer calls (no LiveKit service advertised).".to_owned())
}

#[derive(Deserialize)]
struct SfuConfig {
    url: String,
    jwt: String,
}

/// Trade a Matrix OpenID token for a LiveKit token for this room.
async fn livekit_token(client: &Client, service: &str, room_id: &str) -> Result<SfuConfig, String> {
    let openid = client.account().request_openid_token().await.map_err(|e| format!("OpenID token: {e}"))?;
    let device = client.device_id().ok_or("No device ID")?;
    let body = json!({
        "room": room_id,
        "device_id": device,
        "openid_token": {
            "access_token": openid.access_token,
            "token_type": openid.token_type.to_string(),
            "matrix_server_name": openid.matrix_server_name,
            "expires_in": openid.expires_in.as_secs(),
        },
    });
    let response = HTTP
        .post(format!("{}/sfu/get", service.trim_end_matches('/')))
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("Couldn't reach the call service: {e}"))?;
    let status = response.status();
    let bytes = response.bytes().await.map_err(|e| format!("Call service: {e}"))?;
    if !status.is_success() {
        return Err(format!("The call service refused ({status}): {}", String::from_utf8_lossy(&bytes)));
    }
    serde_json::from_slice(&bytes).map_err(|e| format!("Call service sent something unexpected: {e}"))
}

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent(concat!("Hyper/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(20))
        .build()
        .expect("http client")
});

async fn send_key(room: &Room, client: &Client, key: &str) -> Result<(), String> {
    let content = json!({
        "keys": [{ "index": 0, "key": key }],
        "device_id": client.device_id(),
        "call_id": "",
        "sent_ts": now_ms(),
    });
    room.send_raw(KEYS_EVENT, content).await.map_err(|e| format!("Couldn't share the call key: {e}"))?;
    Ok(())
}

// --------------------------------------------------------------- commands

/// Join (or start) the call in a room. `ring`: make the others' clients ring.
#[tauri::command]
pub async fn call_join(
    state: tauri::State<'_, AppState>,
    room_id: String,
    ring: bool,
    muted: Option<bool>,
    deafened: Option<bool>,
) -> Result<Joined, String> {
    let client = crate::current_client(&state)?;
    let room_id = crate::parse_room_id(&room_id)?;
    let room = client.get_room(&room_id).ok_or("Unknown room")?;
    let user = client.user_id().ok_or("Not logged in")?.to_owned();
    let device = client.device_id().ok_or("No device ID")?.to_owned();
    let state_key = state_key(&client).ok_or("Not logged in")?;

    // Only one call at a time.
    if let Some(old) = state.call.lock().await.take() {
        leave(&client, &old).await;
    }

    let service = livekit_service(&client).await?;
    let sfu = livekit_token(&client, &service, room_id.as_str()).await?;
    eprintln!("[call] LiveKit token for {room_id} from {service}: SFU {}", sfu.url);

    let membership = json!({
        "application": "m.call",
        "call_id": "",
        "scope": "m.room",
        "device_id": device,
        "expires": 4 * 60 * 60 * 1000,
        "focus_active": { "type": "livekit", "focus_selection": "oldest_membership" },
        "foci_preferred": [{
            "type": "livekit",
            "livekit_service_url": service,
            "livekit_alias": room_id,
        }],
        "m.call.intent": "audio",
        "io.hyper.muted": muted.unwrap_or(false),
        "io.hyper.deafened": deafened.unwrap_or(false),
        "io.hyper.session": session_id()?,
    });
    let sent = room
        .send_state_event_raw(MEMBER_EVENT, &state_key, membership.clone())
        .await
        .map_err(|e| format!("Couldn't join the call: {e}"))?;

    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| format!("rng: {e}"))?;
    let key = Base64::<matrix_sdk::ruma::serde::base64::Standard, _>::new(bytes.to_vec()).encode();
    send_key(&room, &client, &key).await?;

    if ring {
        let mentions = json!({ "user_ids": [], "room": true });
        let notification = json!({
            "m.mentions": mentions,
            "notification_type": "ring",
            "sender_ts": now_ms(),
            "lifetime": RING_FOR.as_millis() as u64,
            "m.relates_to": { "rel_type": "m.reference", "event_id": sent.event_id },
            "m.call.intent": "audio",
        });
        if let Err(e) = room.send_raw("org.matrix.msc4075.rtc.notification", notification).await {
            eprintln!("[call] ring notification failed: {e}");
        }
        let notify = json!({
            "application": "m.call",
            "call_id": "",
            "m.mentions": mentions,
            "notify_type": "ring",
        });
        if let Err(e) = room.send_raw("org.matrix.msc4075.call.notify", notify).await {
            eprintln!("[call] legacy ring notification failed: {e}");
        }
    }

    let keys = KEYS.lock().unwrap().get(&room_id).map(|m| m.values().cloned().collect()).unwrap_or_default();
    *state.call.lock().await = Some(ActiveCall { room_id, state_key, key: key.clone(), membership });
    Ok(Joined { url: sfu.url, jwt: sfu.jwt, identity: format!("{user}:{device}"), key, keys })
}

fn session_id() -> Result<String, String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|e| format!("rng: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Your mic or deafen changed in the call: show it to the others.
#[tauri::command]
pub async fn call_set_status(state: tauri::State<'_, AppState>, muted: bool, deafened: bool) -> Result<(), String> {
    let client = crate::current_client(&state)?;
    let mut guard = state.call.lock().await;
    let Some(call) = guard.as_mut() else { return Ok(()) };
    if call.membership["io.hyper.muted"] == muted && call.membership["io.hyper.deafened"] == deafened {
        return Ok(());
    }
    call.membership["io.hyper.muted"] = json!(muted);
    call.membership["io.hyper.deafened"] = json!(deafened);
    let room = client.get_room(&call.room_id).ok_or("Unknown room")?;
    let (state_key, membership) = (call.state_key.clone(), call.membership.clone());
    drop(guard);
    room.send_state_event_raw(MEMBER_EVENT, &state_key, membership)
        .await
        .map_err(|e| format!("Couldn't update your call status: {e}"))?;
    Ok(())
}

/// Leave the call we're in (if any).
#[tauri::command]
pub async fn call_leave(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let client = crate::current_client(&state)?;
    if let Some(call) = state.call.lock().await.take() {
        leave(&client, &call).await;
    }
    Ok(())
}

async fn leave(client: &Client, call: &ActiveCall) {
    let Some(room) = client.get_room(&call.room_id) else { return };
    if let Err(e) = room.send_state_event_raw(MEMBER_EVENT, &call.state_key, json!({})).await {
        eprintln!("[call] leaving {} failed: {e}", call.room_id);
    }
}

/// Leave any call when the app shuts down or logs out.
pub async fn leave_active(state: &AppState) {
    let Ok(client) = crate::current_client(state) else { return };
    if let Some(call) = state.call.lock().await.take() {
        leave(&client, &call).await;
    }
}

// ----------------------------------------------------------------- events

/// Follow call memberships and media keys in all rooms.
pub fn register(client: &Client, app: AppHandle) {
    client.add_event_handler_context(app.clone());

    client.add_event_handler(
        |ev: OriginalSyncStateEvent<CallMemberEventContent>,
         raw: RawEvent,
         room: Room,
         client: Client,
         Ctx(app): Ctx<AppHandle>| async move {
            // Our own membership (this device) isn't news.
            if state_key(&client).as_deref() == Some(ev.state_key.as_ref()) {
                return;
            }
            let joined = !matches!(ev.content, CallMemberEventContent::Empty(_));
            // Same join, new mute/deafen (Hyper): not a (re)join.
            let update = {
                let v: serde_json::Value = serde_json::from_str(raw.0.get()).unwrap_or_default();
                let now = v.pointer("/content/io.hyper.session").and_then(|s| s.as_str());
                let before = v.pointer("/unsigned/prev_content/io.hyper.session").and_then(|s| s.as_str());
                now.is_some() && now == before
            };
            let age = now_ms().saturating_sub(u64::from(ev.origin_server_ts.0));
            emit_members(&app, &room, &client, joined && !update && age < FRESH.as_millis() as u64).await;

            // Someone joined the call we're in: (re)send our key, so they can hear us.
            if joined && !update {
                let state = app.state::<AppState>();
                let key = state.call.lock().await.as_ref().filter(|c| c.room_id == room.room_id()).map(|c| c.key.clone());
                if let Some(key) = key {
                    if let Err(e) = send_key(&room, &client, &key).await {
                        eprintln!("[call] {e}");
                    }
                }
            } else {
                // They left: forget their key.
                if let Some(keys) = KEYS.lock().unwrap().get_mut(room.room_id()) {
                    keys.retain(|id, _| !id.starts_with(&format!("{}:", ev.sender)));
                }
            }
        },
    );

    client.add_event_handler(
        |ev: Raw<AnySyncTimelineEvent>, room: Room, client: Client, Ctx(app): Ctx<AppHandle>| async move {
            if ev.get_field::<String>("type").ok().flatten().as_deref() != Some(KEYS_EVENT) {
                return;
            }
            #[derive(Deserialize)]
            struct KeysEvent {
                sender: String,
                content: KeysContent,
            }
            #[derive(Deserialize)]
            struct KeysContent {
                device_id: String,
                #[serde(default)]
                keys: Vec<KeyEntry>,
            }
            #[derive(Deserialize)]
            struct KeyEntry {
                index: u32,
                key: String,
            }
            let Ok(event) = ev.deserialize_as_unchecked::<KeysEvent>() else { return };
            let me = client.user_id().map(|u| u.to_string()).unwrap_or_default();
            let my_device = client.device_id().map(|d| d.to_string()).unwrap_or_default();
            if event.sender == me && event.content.device_id == my_device {
                return;
            }
            let identity = format!("{}:{}", event.sender, event.content.device_id);
            for entry in event.content.keys {
                let key = Key { identity: identity.clone(), index: entry.index, key: entry.key };
                KEYS.lock().unwrap().entry(room.room_id().to_owned()).or_default().insert(identity.clone(), key.clone());
                let _ = app.emit("call-key", KeyEvent { room_id: room.room_id().to_string(), key });
            }
        },
    );

    // Out of the call's room (left elsewhere, removed, banned, the server deleted):
    // the call is over. LiveKit doesn't know about Matrix rooms, so say so.
    client.add_event_handler(
        |ev: matrix_sdk::ruma::events::room::member::SyncRoomMemberEvent,
         room: Room,
         client: Client,
         Ctx(app): Ctx<AppHandle>| async move {
            use matrix_sdk::ruma::events::room::member::MembershipState;
            let matrix_sdk::ruma::events::room::member::SyncRoomMemberEvent::Original(ev) = ev else { return };
            if Some(ev.state_key.as_ref()) != client.user_id() {
                return;
            }
            if !matches!(ev.content.membership, MembershipState::Leave | MembershipState::Ban) {
                return;
            }
            let state = app.state::<AppState>();
            let mut call = state.call.lock().await;
            if call.as_ref().is_none_or(|c| c.room_id != room.room_id()) {
                return;
            }
            call.take();
            #[derive(Serialize, Clone)]
            #[serde(rename_all = "camelCase")]
            struct Ended {
                room_id: String,
                removed: bool,
                reason: Option<String>,
            }
            let _ = app.emit(
                "call-ended",
                Ended {
                    room_id: room.room_id().to_string(),
                    removed: ev.sender != ev.state_key,
                    reason: ev.content.reason.clone(),
                },
            );
        },
    );

    // Tidy up after a crash: a membership of ours that's still up would show
    // us "in the call" to the others for hours.
    let client = client.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let Some(key) = state_key(&client) else { return };
        for room in client.joined_rooms() {
            let Ok(Some(raw)) = room.get_state_event(StateEventType::from(MEMBER_EVENT), &key).await else {
                continue;
            };
            let has_content = match raw {
                RawAnySyncOrStrippedState::Sync(raw) => raw
                    .get_field::<serde_json::Map<String, serde_json::Value>>("content")
                    .ok()
                    .flatten()
                    .is_some_and(|c| !c.is_empty()),
                _ => false,
            };
            // Already back in this call (rejoined within the first seconds): keep it.
            let rejoined = app.state::<AppState>().call.lock().await.as_ref().is_some_and(|c| c.room_id == room.room_id());
            if has_content && !rejoined {
                eprintln!("[call] clearing our leftover call membership in {}", room.room_id());
                let _ = room.send_state_event_raw(MEMBER_EVENT, &key, json!({})).await;
            }
        }
        // Calls already going on in your chats (no ringing for these).
        for room in client.joined_rooms() {
            if room.has_active_room_call() {
                emit_members(&app, &room, &client, false).await;
            }
        }
    });
}

async fn emit_members(app: &AppHandle, room: &Room, client: &Client, fresh: bool) {
    let me = client.user_id();
    let all = room.active_room_call_participants();
    let others: Vec<String> = all.iter().filter(|u| Some(u.as_ref()) != me).map(|u| u.to_string()).collect();
    // Hyper's mute/deafen marks, from everyone's membership content.
    let (mut muted, mut deafened) = (HashSet::new(), HashSet::new());
    if let Ok(events) = room.get_state_events(StateEventType::from(MEMBER_EVENT)).await {
        for raw in events {
            let RawAnySyncOrStrippedState::Sync(raw) = raw else { continue };
            let Ok(Some(sender)) = raw.get_field::<String>("sender") else { continue };
            let Ok(Some(content)) = raw.get_field::<serde_json::Value>("content") else { continue };
            if content.get("io.hyper.muted").and_then(|v| v.as_bool()) == Some(true) {
                muted.insert(sender.clone());
            }
            if content.get("io.hyper.deafened").and_then(|v| v.as_bool()) == Some(true) {
                deafened.insert(sender);
            }
        }
    }
    let in_call = |set: HashSet<String>| set.into_iter().filter(|u| all.iter().any(|a| a.as_str() == u)).collect::<Vec<_>>();
    let _ = app.emit(
        "call-members",
        MembersEvent { room_id: room.room_id().to_string(), others, fresh, muted: in_call(muted), deafened: in_call(deafened) },
    );
}
