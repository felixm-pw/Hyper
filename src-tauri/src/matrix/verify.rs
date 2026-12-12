//! Device verification by emoji (SAS) with your other devices: answering a
//! request from another client (Cinny's "Verify" button), or sending one
//! ("Verify with another device" here, which pops up in Cinny).
//!
//! Flow:  request arrives -> UI shows "Accept?" -> accept -> emoji SAS starts
//! (whichever side starts it) -> both sides show the same 7 emoji -> user
//! confirms -> done. After a successful self-verification the SDK also asks
//! our other devices for the cross-signing and key-backup secrets, so old
//! messages can then be decrypted without typing the Security Key.
//!
//! UI event "verification": { stage, device?, emojis?, reason? } where stage is
//! requested | sent | waiting | emojis | confirmed | done | cancelled

use std::time::Duration;

use futures_util::{pin_mut, StreamExt};
use matrix_sdk::{
    encryption::verification::{
        SasState, SasVerification, Verification, VerificationRequest, VerificationRequestState,
    },
    event_handler::Ctx,
    ruma::events::key::verification::request::ToDeviceKeyVerificationRequestEvent,
    Client,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::AppState;

#[derive(Serialize, Clone, Default)]
pub struct VerificationEvent {
    stage: &'static str,
    device: Option<String>,
    emojis: Vec<EmojiInfo>,
    reason: Option<String>,
}

#[derive(Serialize, Clone)]
struct EmojiInfo {
    symbol: String,
    description: String,
}

fn emit(app: &AppHandle, event: VerificationEvent) {
    let _ = app.emit("verification", event);
}

fn stage(stage: &'static str) -> VerificationEvent {
    VerificationEvent { stage, ..Default::default() }
}

/// Listen for incoming verification requests (to-device; that's what
/// clients use to verify your own devices).
pub fn register(client: &Client, app: AppHandle) {
    client.add_event_handler_context(app);
    client.add_event_handler(
        |ev: ToDeviceKeyVerificationRequestEvent, client: Client, Ctx(app): Ctx<AppHandle>| async move {
            let Some(request) = client
                .encryption()
                .get_verification_request(&ev.sender, &ev.content.transaction_id)
                .await
            else {
                return;
            };
            // Only our own devices for now: that's the "Verify device" flow.
            if !request.is_self_verification() {
                return;
            }
            let device = match request.state() {
                VerificationRequestState::Requested { other_device_data, .. } => Some(
                    other_device_data
                        .display_name()
                        .map(str::to_owned)
                        .unwrap_or_else(|| other_device_data.device_id().to_string()),
                ),
                _ => None,
            };

            let state = app.state::<AppState>();
            if let Some(old) = state.verification.lock().await.replace(request.clone()) {
                let _ = old.cancel().await; // only one at a time
            }
            *state.sas.lock().await = None;

            emit(&app, VerificationEvent { stage: "requested", device, ..Default::default() });
            tauri::async_runtime::spawn(follow_request(app.clone(), request));
        },
    );
}

async fn follow_request(app: AppHandle, request: VerificationRequest) {
    let changes = request.changes();
    pin_mut!(changes);
    while let Some(state) = changes.next().await {
        eprintln!("[verify] request {} -> {}", request.flow_id(), request_state_name(&state));
        match state {
            VerificationRequestState::Ready { .. } if request.we_started() => {
                // We asked and the other device accepted: we start the emoji step.
                emit(&app, stage("waiting"));
                match request.start_sas().await {
                    Ok(Some(_)) => {}
                    Ok(None) => eprintln!("[verify] start_sas: not possible in current state"),
                    Err(e) => eprintln!("[verify] start_sas failed: {e}"),
                }
            }
            VerificationRequestState::Ready { .. } => {
                emit(&app, stage("waiting"));
                // The requesting client (Cinny, Element…) normally starts the
                // emoji step itself right after we accept. Starting it from
                // both sides at once can deadlock, so only step in if nothing
                // has arrived after a generous wait.
                let request = request.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(8)).await;
                    if matches!(request.state(), VerificationRequestState::Ready { .. }) {
                        eprintln!("[verify] other side didn't start emoji step; starting it ourselves");
                        match request.start_sas().await {
                            Ok(Some(_)) => {}
                            Ok(None) => eprintln!("[verify] start_sas: not possible in current state"),
                            Err(e) => eprintln!("[verify] start_sas failed: {e}"),
                        }
                    }
                });
            }
            VerificationRequestState::Transitioned { verification } => {
                if let Verification::SasV1(sas) = verification {
                    *app.state::<AppState>().sas.lock().await = Some(sas.clone());
                    follow_sas(&app, sas).await;
                } else {
                    let _ = request.cancel().await;
                    emit(&app, VerificationEvent {
                        stage: "cancelled",
                        reason: Some("Only emoji verification is supported".into()),
                        ..Default::default()
                    });
                }
                return;
            }
            VerificationRequestState::Done => {
                emit(&app, stage("done"));
                return;
            }
            VerificationRequestState::Cancelled(info) => {
                emit(&app, VerificationEvent {
                    stage: "cancelled",
                    reason: Some(info.reason().to_owned()),
                    ..Default::default()
                });
                return;
            }
            _ => {}
        }
    }
}

async fn follow_sas(app: &AppHandle, sas: SasVerification) {
    let other = sas.other_device();
    eprintln!(
        "[verify] emoji verification with {} ({}), its ed25519 key as we know it: {:?}",
        other.device_id(),
        other.display_name().unwrap_or("no name"),
        other.ed25519_key().map(|k| k.to_base64()),
    );
    let changes = sas.changes();
    pin_mut!(changes);
    // The state may already have moved before we subscribed.
    let mut current = Some(sas.state());
    loop {
        let Some(state) = current.take() else {
            match changes.next().await {
                Some(s) => {
                    current = Some(s);
                    continue;
                }
                None => return,
            }
        };
        eprintln!("[verify] sas (we_started={}) -> {}", sas.we_started(), sas_state_name(&state));
        match state {
            SasState::Started { .. } if !sas.we_started() => {
                if let Err(e) = sas.accept().await {
                    eprintln!("[verify] accepting emoji verification failed: {e}");
                }
            }
            SasState::KeysExchanged { .. } => {
                let emojis = sas
                    .emoji()
                    .map(|list| {
                        list.iter()
                            .map(|e| EmojiInfo {
                                symbol: e.symbol.to_owned(),
                                description: e.description.to_owned(),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                emit(app, VerificationEvent { stage: "emojis", emojis, ..Default::default() });
            }
            SasState::Confirmed => emit(app, stage("confirmed")),
            SasState::Done { .. } => {
                emit(app, stage("done"));
                return;
            }
            SasState::Cancelled(info) => {
                emit(app, VerificationEvent {
                    stage: "cancelled",
                    reason: Some(info.reason().to_owned()),
                    ..Default::default()
                });
                return;
            }
            _ => {}
        }
    }
}

fn request_state_name(s: &VerificationRequestState) -> String {
    match s {
        VerificationRequestState::Created { .. } => "Created".into(),
        VerificationRequestState::Requested { .. } => "Requested".into(),
        VerificationRequestState::Ready { their_methods, our_methods, .. } => {
            format!("Ready (theirs: {their_methods:?}, ours: {our_methods:?})")
        }
        VerificationRequestState::Transitioned { .. } => "Transitioned".into(),
        VerificationRequestState::Done => "Done".into(),
        VerificationRequestState::Cancelled(info) => format!("Cancelled ({})", info.reason()),
    }
}

fn sas_state_name(s: &SasState) -> String {
    match s {
        SasState::Created { .. } => "Created".into(),
        SasState::Started { .. } => "Started".into(),
        SasState::Accepted { accepted_protocols } => format!(
            "Accepted (key agreement {:?}, hash {:?}, mac {:?})",
            accepted_protocols.key_agreement_protocol, accepted_protocols.hash, accepted_protocols.message_auth_code
        ),
        SasState::KeysExchanged { .. } => "KeysExchanged".into(),
        SasState::Confirmed => "Confirmed".into(),
        SasState::Done { .. } => "Done".into(),
        SasState::Cancelled(info) => format!(
            "Cancelled ({}; code {}; by {})",
            info.reason(),
            info.cancel_code(),
            if info.cancelled_by_us() { "us" } else { "the other device" }
        ),
    }
}

/// Diagnostic: does the server publish the same identity keys for this device
/// as the ones in our local store? If not (the store was reset or rolled back
/// while the device ID stayed the same), other clients check our emoji
/// verification against the server's keys and cancel it at the very end, and
/// key uploads fail with "One time key ... already exists".
pub async fn check_own_device_keys(client: &Client) {
    use matrix_sdk::ruma::api::client::keys::get_keys;
    let (Some(user), Some(device)) = (client.user_id(), client.device_id()) else { return };
    let local_ed = client.encryption().ed25519_key().await;
    let local_curve = client.encryption().curve25519_key().await.map(|k| k.to_base64());

    let mut request = get_keys::v3::Request::new();
    request.device_keys.insert(user.to_owned(), vec![device.to_owned()]);
    let response = match client.send(request).await {
        Ok(r) => r,
        Err(e) => return eprintln!("[crypto] couldn't fetch this device's keys from the server: {e}"),
    };
    let Some(raw) = response.device_keys.get(user).and_then(|d| d.get(device)) else {
        return eprintln!("[crypto] the server has no keys for this device ({device})");
    };
    let Ok(keys) = raw.deserialize() else {
        return eprintln!("[crypto] couldn't read the server's keys for this device");
    };
    let server_key = |algo: &str| {
        keys.keys.iter().find(|(id, _)| id.as_str() == format!("{algo}:{device}")).map(|(_, k)| k.clone())
    };
    let (server_ed, server_curve) = (server_key("ed25519"), server_key("curve25519"));
    if server_ed == local_ed && server_curve == local_curve {
        eprintln!("[crypto] device {device}: local identity keys match the server");
    } else {
        eprintln!(
            "[crypto] device {device}: LOCAL KEYS DON'T MATCH THE SERVER (local ed25519 {local_ed:?}, server {server_ed:?}; \
             local curve25519 {local_curve:?}, server {server_curve:?}). Verification from other clients will fail: \
             sign out and back in to get a fresh device."
        );
    }

    // Cross-signing: our emoji-verification MAC also covers our master key
    // when we trust our own identity, so a master key that differs from the
    // one other clients know makes them reject the verification at the end.
    let server_master = response
        .master_keys
        .get(user)
        .and_then(|raw| raw.get_field::<serde_json::Value>("keys").ok().flatten())
        .map(|keys| keys.to_string());
    let status = client.encryption().cross_signing_status().await;
    let identity = client.encryption().get_user_identity(user).await.ok().flatten();
    eprintln!(
        "[crypto] cross-signing: server master {}; local view master {:?}, trusted locally={}; private keys here: {}",
        server_master.as_deref().unwrap_or("none"),
        identity.as_ref().and_then(|i| i.master_key().get_first_key().map(|k| k.to_base64())),
        identity.as_ref().is_some_and(|i| i.is_verified()),
        status.map_or("unknown".into(), |s| format!(
            "master={}, self_signing={}, user_signing={}",
            s.has_master, s.has_self_signing, s.has_user_signing
        )),
    );
}

// --------------------------------------------------------------- commands

/// Ask your other signed-in devices to verify this one. They show a popup
/// (Cinny: "Verification request"); accepting there starts the emoji step.
#[tauri::command]
pub async fn verification_start(app: AppHandle, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let client = crate::current_client(&state)?;
    let user = client.user_id().ok_or("Not logged in")?.to_owned();
    let identity = client
        .encryption()
        .get_user_identity(&user)
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Your account has no cross-signing set up yet. Set up encryption in Cinny first.")?;
    // Log which of your devices the request can reach, to diagnose "nothing
    // popped up" (a device we don't know about never gets the request).
    match client.encryption().get_user_devices(&user).await {
        Ok(devices) => {
            let own = client.device_id().map(|d| d.to_owned());
            for d in devices.devices() {
                if Some(d.device_id()) == own.as_deref() {
                    continue;
                }
                eprintln!(
                    "[verify] own device {} ({}): verified={}, deleted={}",
                    d.device_id(),
                    d.display_name().unwrap_or("no name"),
                    d.is_verified(),
                    d.is_deleted(),
                );
            }
        }
        Err(e) => eprintln!("[verify] couldn't list own devices: {e}"),
    }
    let request = identity.request_verification().await.map_err(|e| {
        eprintln!("[verify] sending request failed: {e}");
        e.to_string()
    })?;
    eprintln!("[verify] request {} sent to own devices", request.flow_id());
    if let Some(old) = state.verification.lock().await.replace(request.clone()) {
        let _ = old.cancel().await; // only one at a time
    }
    *state.sas.lock().await = None;
    emit(&app, stage("sent"));
    tauri::async_runtime::spawn(follow_request(app, request));
    Ok(())
}

#[tauri::command]
pub async fn verification_accept(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let request = state.verification.lock().await.clone().ok_or("No verification request")?;
    request.accept().await.map_err(|e| e.to_string())
}

/// The emoji match.
#[tauri::command]
pub async fn verification_confirm(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let sas = state.sas.lock().await.clone().ok_or("No emoji verification in progress")?;
    sas.confirm().await.map_err(|e| e.to_string())
}

/// The emoji don't match: abort, something is wrong.
#[tauri::command]
pub async fn verification_mismatch(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let sas = state.sas.lock().await.clone().ok_or("No emoji verification in progress")?;
    sas.mismatch().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn verification_cancel(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let sas = state.sas.lock().await.take();
    if let Some(sas) = sas {
        let _ = sas.cancel().await;
    }
    let request = state.verification.lock().await.take();
    if let Some(request) = request {
        let _ = request.cancel().await;
    }
    Ok(())
}
