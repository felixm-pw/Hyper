use super::directory::watch_rooms;
use crate::matrix::{listen, notify, oauth, rtc, spaces, verify};
use crate::media;
use crate::storage::{session, settings_sync};
use crate::{err, AppState, CmdResult};
use futures_util::{pin_mut, StreamExt};
use matrix_sdk::{Client, SessionChange};
use matrix_sdk_ui::sync_service::SyncService;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionInfo {
    user_id: String,
    homeserver: String,
}

// ---------------------------------------------------------------- session

#[tauri::command]
pub(crate) async fn restore_session(app: AppHandle) -> CmdResult<Option<SessionInfo>> {
    let Some(stored) = session::load() else {
        return Ok(None);
    };
    let client = session::build_client(&app, stored.homeserver(), false)
        .await
        .map_err(err)?;
    match stored {
        session::StoredSession::Matrix { session, .. } => client.restore_session(session).await,
        session::StoredSession::OAuth { session, .. } => client.restore_session(session).await,
    }
    .map_err(err)?;
    start(app, client).await.map(Some).map_err(err)
}

#[tauri::command]
pub(crate) async fn login_password(
    app: AppHandle,
    homeserver: String,
    username: String,
    password: String,
) -> CmdResult<SessionInfo> {
    let client = session::build_client(&app, &homeserver, true)
        .await
        .map_err(err)?;
    client
        .matrix_auth()
        .login_username(username.trim(), &password)
        .initial_device_display_name("Hyper (Windows)")
        .await
        .map_err(err)?;
    session::save(&client).map_err(err)?;
    start(app, client).await.map_err(err)
}

#[tauri::command]
pub(crate) async fn login_oauth(app: AppHandle, homeserver: String) -> CmdResult<SessionInfo> {
    let client = session::build_client(&app, &homeserver, true)
        .await
        .map_err(err)?;
    oauth::login(&app, &client).await.map_err(err)?;
    session::save(&client).map_err(err)?;
    start(app, client).await.map_err(err)
}

#[tauri::command]
pub(crate) async fn logout(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    state
        .room_generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    rtc::leave_active(&state).await;
    spaces::reset().await;
    if let Some(open) = state.open_room.lock().await.take() {
        open.task.abort();
        open.typing.abort();
    }
    let tasks = std::mem::take(&mut *state.tasks.lock().unwrap());
    for t in tasks {
        t.abort();
    }
    if let Some(sync) = state.sync.lock().await.take() {
        sync.stop().await;
    }
    let client = state.client.lock().unwrap().take();
    if let Some(client) = client {
        let _ = client.logout().await; // best effort: also invalidates the device server-side
    }
    media::clear_previews(&app).await;
    session::clear();
    if let Ok(dir) = session::store_dir(&app) {
        let _ = std::fs::remove_dir_all(dir);
    }
    Ok(())
}

/// Common post-login setup: remember the client, persist token refreshes,
/// start sliding sync and watch the room list.
async fn start(app: AppHandle, client: Client) -> anyhow::Result<SessionInfo> {
    let state = app.state::<AppState>();
    *state.client.lock().unwrap() = Some(client.clone());

    let mut changes = client.subscribe_to_session_changes();
    let (c, a) = (client.clone(), app.clone());
    let session_task = tauri::async_runtime::spawn(async move {
        while let Ok(change) = changes.recv().await {
            if matches!(change, SessionChange::TokensRefreshed) {
                if let Err(e) = session::save(&c) {
                    eprintln!("failed to persist refreshed tokens: {e:#}");
                }
            } else if matches!(change, SessionChange::UnknownToken { .. }) {
                let _ = a.emit("session-expired", ());
            }
        }
    });

    // Recovery state starts as Unknown and settles once the SDK has checked
    // secret storage, so the UI has to follow it rather than read it once.
    let recovery_states = client.encryption().recovery().state_stream();
    let a = app.clone();
    let recovery_task = tauri::async_runtime::spawn(async move {
        pin_mut!(recovery_states);
        while let Some(state) = recovery_states.next().await {
            let _ = a.emit("recovery-state", format!("{state:?}"));
        }
    });

    // Answer "Verify device" requests from our other clients.
    verify::register(&client, app.clone());
    // Voice calls: who's in a call where, and the media keys.
    rtc::register(&client, app.clone());
    listen::register(&client, app.clone());
    // Hyper's settings on your account: tell the front end when another device changes them.
    settings_sync::register(&client, app.clone());
    let c = client.clone();
    tauri::async_runtime::spawn(async move { verify::check_own_device_keys(&c).await });

    // No offline mode: it would also swallow crashes inside the SDK and retry
    // straight into them. Every stop surfaces as an error to supervise_sync,
    // which repairs what it can and restarts with a growing pause (this also
    // covers network outages).
    // The room list normally carries only each chat's newest event; a call
    // sends several at once (membership, key, ring), so keep a few.
    let sync = SyncService::builder(client.clone())
        .with_room_list_timeline_limit(6)
        .build()
        .await?;
    let sync_states = sync.state();
    sync.start().await;
    let rls = sync.room_list_service();
    let (c, a) = (client.clone(), app.clone());
    let rooms_task = tauri::async_runtime::spawn(async move {
        if let Err(e) = watch_rooms(a, c, rls).await {
            eprintln!("room list stopped: {e:#}");
        }
    });

    // Per-chat notification modes (mute etc.), as they change.
    let notify_task = tauri::async_runtime::spawn(notify::watch(app.clone(), client.clone()));

    *state.sync.lock().await = Some(sync);
    let supervisor =
        tauri::async_runtime::spawn(supervise_sync(app.clone(), client.clone(), sync_states));
    state.tasks.lock().unwrap().extend([
        session_task,
        recovery_task,
        rooms_task,
        supervisor,
        notify_task,
    ]);

    Ok(SessionInfo {
        user_id: client.user_id().map(|u| u.to_string()).unwrap_or_default(),
        homeserver: client.homeserver().to_string(),
    })
}

/// Keeps sync alive. When the sync service stops on an error it stays
/// stopped, and new messages silently stop arriving. So: restart it, with a
/// growing pause between attempts.
///
/// matrix-sdk 0.20's event cache can corrupt its own on-disk copy of a room
/// (seen as a panic "failed to remove an event: InvalidItemIndex", then
/// "UNIQUE constraint failed: linked_chunks" on every later sync). That
/// cache is only a local copy of history, so when the error comes from it we
/// wipe it before restarting; the open chat re-fetches recent messages.
async fn supervise_sync(
    app: AppHandle,
    client: Client,
    states: impl futures_util::Stream<Item = matrix_sdk_ui::sync_service::State>,
) {
    use matrix_sdk_ui::sync_service::State as S;
    pin_mut!(states);
    let mut failures: u32 = 0;
    while let Some(sync_state) = states.next().await {
        match sync_state {
            S::Running => {
                failures = 0;
                let _ = app.emit("sync-state", "running");
            }
            S::Offline => {
                let _ = app.emit("sync-state", "offline");
            }
            S::Error(e) => {
                failures += 1;
                let _ = app.emit("sync-state", "reconnecting");
                let detail = format!("{e:?}");
                eprintln!(
                    "[sync] stopped with an error (attempt {failures}): {}",
                    detail.chars().take(300).collect::<String>()
                );

                if detail.contains("EventCache") || detail.contains("Panic") {
                    if let Some(cache) = client.event_cache() {
                        match cache.clear_all_rooms().await {
                            Ok(()) => eprintln!("[sync] cleared the local message cache"),
                            Err(e) => eprintln!("[sync] couldn't clear the message cache: {e}"),
                        }
                    }
                }

                let pause = std::time::Duration::from_secs((1u64 << failures.min(5)).min(30));
                tokio::time::sleep(pause).await;

                let state = app.state::<AppState>();
                if let Some(sync) = state.sync.lock().await.as_ref() {
                    sync.start().await;
                } else {
                    return; // logged out
                }
                refill_open_room(&state).await;
            }
            S::Idle | S::Terminated => {}
        }
    }
}

/// After the cache was wiped, the open chat is empty: fetch recent history.
async fn refill_open_room(state: &AppState) {
    let timeline = state
        .open_room
        .lock()
        .await
        .as_ref()
        .map(|o| o.timeline.clone());
    if let Some(timeline) = timeline {
        if timeline.items().await.len() < 5 {
            let _ = timeline.paginate_backwards(40).await;
        }
    }
}
