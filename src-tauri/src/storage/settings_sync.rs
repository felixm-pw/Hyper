//! Hyper's settings on your account, so they follow you to every device you
//! sign in to: one private piece of global account data, "app.hyperchat.settings"
//! (only your own clients can read it; other apps ignore it). The front end
//! (settingsSync.ts) decides what goes in it and how to merge.
//!
//! Events:
//!   "settings-sync"   the content, when it changes (another device saved, or this one)

use matrix_sdk::{
    ruma::{
        events::{AnyGlobalAccountDataEvent, AnyGlobalAccountDataEventContent, GlobalAccountDataEventType},
        serde::Raw,
    },
    Client,
};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::{current_client, err, AppState, CmdResult};

const TYPE: &str = "app.hyperchat.settings";

fn event_type() -> GlobalAccountDataEventType {
    GlobalAccountDataEventType::from(TYPE)
}

/// Tell the front end whenever the settings change on the account.
pub fn register(client: &Client, app: AppHandle) {
    client.add_event_handler(move |ev: Raw<AnyGlobalAccountDataEvent>| {
        let app = app.clone();
        async move {
            if ev.get_field::<String>("type").ok().flatten().as_deref() != Some(TYPE) {
                return;
            }
            if let Ok(Some(content)) = ev.get_field::<Value>("content") {
                let _ = app.emit("settings-sync", content);
            }
        }
    });
}

/// The settings on the account (from the server: the freshest), or null if never saved.
#[tauri::command]
pub async fn get_synced_settings(state: State<'_, AppState>) -> CmdResult<Option<Value>> {
    let client = current_client(&state)?;
    let raw = match client.account().fetch_account_data(event_type()).await {
        Ok(raw) => raw,
        // offline: what the last sync stored
        Err(_) => client.account().account_data_raw(event_type()).await.map_err(err)?,
    };
    Ok(raw.and_then(|r| r.deserialize_as::<Value>().ok()))
}

/// Saves them on the account.
#[tauri::command]
pub async fn set_synced_settings(state: State<'_, AppState>, content: Value) -> CmdResult<()> {
    let client = current_client(&state)?;
    let raw: Raw<AnyGlobalAccountDataEventContent> = Raw::new(&content).map_err(err)?.cast_unchecked();
    client.account().set_account_data_raw(event_type(), raw).await.map_err(err)?;
    Ok(())
}
