//! Session persistence.
//!
//! Access/refresh tokens and the sqlite store passphrase live in the OS
//! keychain via `keyring` (Credential Manager, macOS Keychain, or Secret
//! Service on Linux), never in plain files. The sqlite store itself (room
//! state, E2EE keys, media cache) lives in the app data folder, encrypted
//! with that passphrase.

use anyhow::{anyhow, Context};
use matrix_sdk::{
    authentication::{matrix::MatrixSession, oauth::OAuthSession, AuthSession},
    encryption::{BackupDownloadStrategy, EncryptionSettings},
    Client,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const SERVICE: &str = "HyperChat";

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum StoredSession {
    /// Classic password login (e.g. monero.social).
    Matrix { homeserver: String, session: MatrixSession },
    /// OAuth 2.0 / MAS login (e.g. matrix.org).
    OAuth { homeserver: String, session: OAuthSession },
}

impl StoredSession {
    pub fn homeserver(&self) -> &str {
        match self {
            Self::Matrix { homeserver, .. } | Self::OAuth { homeserver, .. } => homeserver,
        }
    }
}

fn entry(name: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, name)
}

pub fn load() -> Option<StoredSession> {
    let json = entry("session").ok()?.get_password().ok()?;
    serde_json::from_str(&json).ok()
}

pub fn save(client: &Client) -> anyhow::Result<()> {
    let homeserver = client.homeserver().to_string();
    let stored = match client.session() {
        Some(AuthSession::Matrix(session)) => StoredSession::Matrix { homeserver, session },
        Some(AuthSession::OAuth(session)) => StoredSession::OAuth { homeserver, session: *session },
        _ => return Err(anyhow!("client has no session to save")),
    };
    entry("session")?.set_password(&serde_json::to_string(&stored)?)?;
    Ok(())
}

pub fn clear() {
    if let Ok(e) = entry("session") {
        let _ = e.delete_credential();
    }
}

/// Passphrase for the encrypted sqlite store; generated once per install.
fn store_passphrase() -> anyhow::Result<String> {
    let e = entry("store-passphrase")?;
    match e.get_password() {
        Ok(p) => Ok(p),
        Err(keyring::Error::NoEntry) => {
            let mut bytes = [0u8; 32];
            getrandom::fill(&mut bytes).map_err(|e| anyhow!("rng: {e}"))?;
            let p: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
            e.set_password(&p)?;
            Ok(p)
        }
        Err(err) => Err(err.into()),
    }
}

pub fn store_dir(app: &AppHandle) -> anyhow::Result<std::path::PathBuf> {
    Ok(app.path().app_data_dir().context("no app data dir")?.join("store"))
}

/// Build a client backed by the encrypted sqlite store.
/// `fresh` wipes any previous store first (new login = new device).
pub async fn build_client(app: &AppHandle, homeserver: &str, fresh: bool) -> anyhow::Result<Client> {
    let dir = store_dir(app)?;
    if fresh && dir.exists() {
        std::fs::remove_dir_all(&dir).context("failed to clear old store")?;
    }
    let passphrase = store_passphrase()?;
    let client = Client::builder()
        .server_name_or_homeserver_url(homeserver.trim())
        .sqlite_store(&dir, Some(&passphrase))
        .handle_refresh_tokens()
        .with_encryption_settings(EncryptionSettings {
            auto_enable_cross_signing: true,
            // The SDK default is Manual: it never fetches old room keys from
            // the server-side key backup, so history stays undecryptable on a
            // new device. Fetch a message's key from the backup when it fails
            // to decrypt (needs the recovery key to have been entered once).
            backup_download_strategy: BackupDownloadStrategy::AfterDecryptionFailure,
            auto_enable_backups: true,
        })
        .build()
        .await?;
    Ok(client)
}
