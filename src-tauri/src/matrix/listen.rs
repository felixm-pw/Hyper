//! Listen Together's messages: encrypted device to device, so they never show
//! up in the chat, count as unread or set off a phone. What's in them is the
//! front end's business (src/features/listen/sync.ts).
//!
//! Event emitted to the UI: "listen" { roomId, userId, deviceId, content }

use std::collections::BTreeMap;

use matrix_sdk::{
    deserialized_responses::EncryptionInfo,
    event_handler::Ctx,
    ruma::{
        events::{room::member::MembershipState, AnyToDeviceEvent, AnyToDeviceEventContent, ToDeviceEventType},
        serde::Raw,
        to_device::DeviceIdOrAllDevices,
        OwnedDeviceId, OwnedUserId,
    },
    Client, RoomMemberships,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::{current_client, err, parse_room_id, AppState, CmdResult};

const TYPE: &str = "io.hyper.listen";
const MAX_PEOPLE: usize = 50;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    user_id: OwnedUserId,
    device_id: OwnedDeviceId,
}

/// To these devices, or to everyone in the chat.
#[tauri::command]
pub async fn send_listen(
    state: State<'_, AppState>,
    room_id: String,
    content: Value,
    to: Option<Vec<Peer>>,
) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room = client.get_room(&parse_room_id(&room_id)?).ok_or("Unknown room")?;
    let members = room.members(RoomMemberships::JOIN).await.map_err(err)?;
    if members.len() > MAX_PEOPLE {
        return Err(format!("Listen together works in chats with up to {MAX_PEOPLE} people."));
    }
    let me = client.user_id().ok_or("Not logged in")?;
    let my_device = client.device_id().ok_or("No device ID")?;

    let encryption = client.encryption();
    let tracked = encryption.tracked_users().await.map_err(err)?;
    let mut recipients: BTreeMap<OwnedUserId, Vec<DeviceIdOrAllDevices>> = BTreeMap::new();
    for member in &members {
        let user = member.user_id();
        if to.as_ref().is_some_and(|to| !to.iter().any(|p| p.user_id == user)) {
            continue;
        }
        // Not in an encrypted chat with them: nothing keeps their devices up to date.
        if to.is_none() && !tracked.contains(user) {
            let _ = encryption.request_user_identity(user).await;
        }
        let devices = encryption.get_user_devices(user).await.map_err(err)?;
        let ids: Vec<_> = devices
            .devices()
            .map(|d| d.device_id().to_owned())
            .filter(|d| !(user == me && d == my_device))
            .filter(|d| to.as_ref().is_none_or(|to| to.iter().any(|p| p.user_id == user && p.device_id == *d)))
            .map(DeviceIdOrAllDevices::DeviceId)
            .collect();
        if !ids.is_empty() {
            recipients.insert(user.to_owned(), ids);
        }
    }
    if recipients.is_empty() {
        return Ok(());
    }
    let raw = Raw::new(&json!({ "room_id": room_id, "body": content }))
        .map_err(err)?
        .cast_unchecked::<AnyToDeviceEventContent>();
    // Devices that can't be reached (long gone, say) are no reason to complain.
    client
        .send_encrypted_to_device(&ToDeviceEventType::from(TYPE), recipients, raw)
        .await
        .map_err(err)?;
    Ok(())
}

pub fn register(client: &Client, app: AppHandle) {
    client.add_event_handler_context(app);
    client.add_event_handler(
        |ev: Raw<AnyToDeviceEvent>, info: Option<EncryptionInfo>, client: Client, Ctx(app): Ctx<AppHandle>| async move {
            if ev.get_field::<String>("type").ok().flatten().as_deref() != Some(TYPE) {
                return;
            }
            // Only encrypted ones, from someone who's in that chat.
            let Some((sender, device)) = info.and_then(|i| Some((i.sender, i.sender_device?))) else { return };
            #[derive(Deserialize)]
            struct Content {
                room_id: String,
                body: Value,
            }
            let Ok(Some(content)) = ev.get_field::<Content>("content") else { return };
            let Ok(room_id) = parse_room_id(&content.room_id) else { return };
            let Some(room) = client.get_room(&room_id) else { return };
            let member = room.get_member(&sender).await.ok().flatten();
            if !member.is_some_and(|m| *m.membership() == MembershipState::Join) {
                return;
            }
            #[derive(Serialize, Clone)]
            #[serde(rename_all = "camelCase")]
            struct Listen {
                room_id: String,
                user_id: String,
                device_id: String,
                content: Value,
            }
            let _ = app.emit(
                "listen",
                Listen {
                    room_id: content.room_id,
                    user_id: sender.to_string(),
                    device_id: device.to_string(),
                    content: content.body,
                },
            );
        },
    );
}
