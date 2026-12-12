use crate::{current_client, err, AppState, CmdResult};
use tauri::State;

// ------------------------------------------------------------- encryption

/// Unlock secret storage with the recovery key (Cinny/Element "Security Key").
/// This gives the device the key-backup key, so old room keys can be fetched.
#[tauri::command]
pub(crate) async fn recover(state: State<'_, AppState>, recovery_key: String) -> CmdResult<()> {
    let client = current_client(&state)?;
    client
        .encryption()
        .recovery()
        .recover(recovery_key.trim())
        .await
        .map_err(err)?;

    // Don't wait for each message to fail again: pull every key for the open
    // room now. The timeline re-decrypts as the keys arrive.
    let open_room = state
        .open_room
        .lock()
        .await
        .as_ref()
        .map(|o| o.room_id.clone());
    if let Some(room_id) = open_room {
        if let Err(e) = client
            .encryption()
            .backups()
            .download_room_keys_for_room(&room_id)
            .await
        {
            eprintln!("backup download for {room_id} failed: {e}");
        }
    }
    Ok(())
}

/// Set up key backup and a Security Key on an account that has none (recovery
/// state Disabled): your message keys are backed up, encrypted with a new
/// Security Key, which is returned to show you once. Cross-signing comes first
/// if the account has none (the secret store keeps its keys).
///
/// Making cross-signing keys can need you to prove it's you: `password` for
/// password accounts; matrix.org-style accounts approve it on their account
/// page instead, so this fails with "APPROVE <url>" for the app to open, and
/// is called again once you have.
#[tauri::command]
pub(crate) async fn recovery_enable(
    state: State<'_, AppState>,
    password: Option<String>,
) -> CmdResult<String> {
    use matrix_sdk::encryption::recovery::RecoveryError;
    use matrix_sdk::ruma::api::client::uiaa::{AuthData, Password};
    let client = current_client(&state)?;
    let encryption = client.encryption();

    if let Err(e) = encryption.bootstrap_cross_signing_if_needed(None).await {
        let Some(uiaa) = e.as_uiaa_response() else {
            return Err(err(e));
        };
        // the account page (OAuth accounts): approve there, then try again
        let params: serde_json::Value = uiaa
            .params
            .as_ref()
            .and_then(|p| serde_json::from_str(p.get()).ok())
            .unwrap_or_default();
        let url = ["m.oauth", "org.matrix.cross_signing_reset"]
            .iter()
            .find_map(|k| {
                params
                    .get(k)
                    .and_then(|v| v.get("url"))
                    .and_then(|u| u.as_str())
            });
        if let Some(url) = url {
            return Err(format!("APPROVE {url}"));
        }
        let wants_password = uiaa
            .flows
            .iter()
            .any(|f| f.stages.iter().any(|s| s.as_str() == "m.login.password"));
        match password.filter(|p| !p.is_empty()) {
            Some(pw) if wants_password => {
                let user = client.user_id().ok_or("Not signed in")?.to_owned();
                let mut auth = Password::new(user.into(), pw);
                auth.session = uiaa.session.clone();
                encryption
                    .bootstrap_cross_signing_if_needed(Some(AuthData::Password(auth)))
                    .await
                    .map_err(|e| {
                        if e.as_uiaa_response().is_some() {
                            "That password didn't work".to_owned()
                        } else {
                            err(e)
                        }
                    })?;
            }
            _ if wants_password => return Err("PASSWORD".into()),
            _ => return Err("Your server wants a kind of sign-in check Hyper can't do yet".into()),
        }
    }

    encryption.recovery().enable().wait_for_backups_to_upload().await.map_err(|e| match e {
        RecoveryError::BackupExistsOnServer => {
            "This account already has a key backup. Unlock it with your Security Key, or make a new key in Settings → Security.".to_owned()
        }
        e => err(e),
    })
}

/// A new Security Key for an account whose backup this device can read
/// (recovery state Enabled): the old key stops working. Shown once.
#[tauri::command]
pub(crate) async fn recovery_reset_key(state: State<'_, AppState>) -> CmdResult<String> {
    let client = current_client(&state)?;
    client
        .encryption()
        .recovery()
        .reset_key()
        .await
        .map_err(err)
}

#[tauri::command]
pub(crate) async fn recovery_state(state: State<'_, AppState>) -> CmdResult<String> {
    let client = current_client(&state)?;
    Ok(format!("{:?}", client.encryption().recovery().state()))
}
