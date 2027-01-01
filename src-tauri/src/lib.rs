//! Hyper backend: all Matrix work (sync, E2EE, media, storage) happens
//! here in Rust via matrix-rust-sdk. The web view only renders state it gets
//! through commands and events.
//!
//! Events emitted to the UI:
//!   "rooms"            Vec<RoomInfo>        DM list changed
//!   "invites"          Vec<InviteInfo>      invites to chats and servers changed
//!   "spaces", "unreads"                      servers and channel unreads (spaces.rs)
//!   "session-expired"  ()                   token was revoked; log in again
//!
//! Timeline updates use a dedicated ordered channel for each open_room call.

mod commands;
mod matrix;
mod media;
mod storage;
mod system;

use commands::rooms;
use matrix::{emoji, listen, notify, rtc, spaces, verify};
use storage::settings_sync;
use system::{sounds, tray};

use matrix_sdk::{ruma::OwnedRoomId, Client};
use matrix_sdk_ui::{sync_service::SyncService, timeline::Timeline};
use std::sync::{Arc, Mutex};
use tauri::{async_runtime::JoinHandle, Manager};

#[derive(Default)]
pub struct AppState {
    client: Mutex<Option<Client>>,
    sync: tokio::sync::Mutex<Option<SyncService>>,
    tasks: Mutex<Vec<JoinHandle<()>>>,
    room_generation: Arc<std::sync::atomic::AtomicU64>,
    open_room: tokio::sync::Mutex<Option<OpenRoom>>,
    emojis: Mutex<Vec<emoji::Emoji>>,
    media: Arc<media::MediaRegistry>,
    verification:
        tokio::sync::Mutex<Option<matrix_sdk::encryption::verification::VerificationRequest>>,
    sas: tokio::sync::Mutex<Option<matrix_sdk::encryption::verification::SasVerification>>,
    /// The voice call we're in, if any (see rtc.rs).
    call: tokio::sync::Mutex<Option<rtc::ActiveCall>>,
}

struct OpenRoom {
    room_id: OwnedRoomId,
    timeline: Arc<Timeline>,
    task: JoinHandle<()>,
    typing: JoinHandle<()>,
}

type CmdResult<T> = Result<T, String>;

fn err<E: Into<anyhow::Error>>(e: E) -> String {
    format!("{:#}", e.into())
}

fn current_client(state: &AppState) -> CmdResult<Client> {
    state
        .client
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "Not logged in".to_owned())
}

fn parse_room_id(room_id: &str) -> CmdResult<OwnedRoomId> {
    OwnedRoomId::try_from(room_id).map_err(|e| e.to_string())
}

// -------------------------------------------------------------------- app

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Dev builds: show SDK warnings plus verification/encryption detail.
    // Override with e.g. RUST_LOG=matrix_sdk=debug.
    #[cfg(debug_assertions)]
    {
        let filter = tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| {
            "warn,hyper_app_lib=debug,matrix_sdk_crypto::verification=debug,matrix_sdk::encryption=info".into()
        });
        let _ = tracing_subscriber::fmt()
            .with_env_filter(filter)
            .with_ansi(false)
            .try_init();
    }

    tauri::Builder::default()
        // First: starting Hyper again while it sits in the tray brings the
        // existing window back instead of opening a second copy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app)
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            tauri::async_runtime::block_on(media::clear_previews(app.handle()));
            tray::create(app.handle())?;
            Ok(())
        })
        .on_window_event(tray::on_window_event)
        .manage(AppState::default())
        .register_asynchronous_uri_scheme_protocol("media", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_owned();
            tauri::async_runtime::spawn(async move {
                responder.respond(media::serve(&app, &path).await);
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::auth::restore_session,
            tray::set_close_to_tray,
            tray::show_window,
            rooms::latest_message,
            commands::auth::login_password,
            commands::auth::login_oauth,
            commands::auth::logout,
            commands::security::recover,
            commands::security::recovery_state,
            commands::security::list_devices,
            commands::security::rename_device,
            commands::security::delete_device,
            commands::security::recovery_enable,
            commands::security::recovery_reset_key,
            commands::directory::list_rooms,
            commands::chat::reserve_room,
            commands::chat::close_room,
            commands::chat::open_room,
            commands::drafts::load_draft,
            commands::drafts::save_draft,
            commands::chat::send_typing,
            commands::chat::mark_read,
            commands::chat::delete_message,
            commands::chat::edit_message,
            commands::directory::lookup_user,
            commands::directory::create_dm,
            commands::chat::load_older,
            commands::chat::send_text,
            commands::chat::send_game,
            commands::chat::send_attachment,
            commands::packs::list_emojis,
            commands::packs::emoji_packs,
            commands::packs::emoji_add,
            commands::packs::signal_file,
            commands::packs::upload_sticker,
            commands::packs::save_stickers,
            commands::packs::remove_custom_pack,
            commands::packs::send_sticker,
            commands::packs::emoji_rename,
            commands::packs::emoji_remove,
            commands::packs::remove_stickers,
            commands::packs::rename_sticker_pack,
            commands::packs::seventv_preview,
            commands::packs::seventv_import,
            commands::profile::my_profile,
            verify::verification_start,
            verify::verification_accept,
            verify::verification_confirm,
            verify::verification_mismatch,
            verify::verification_cancel,
            rtc::call_join,
            rtc::call_leave,
            rtc::call_set_status,
            listen::send_listen,
            spaces::list_spaces,
            spaces::space_channels,
            spaces::join_channel,
            spaces::leave_server,
            spaces::delete_server,
            media::save_media,
            media::copy_media_image,
            media::open_media,
            settings_sync::get_synced_settings,
            settings_sync::set_synced_settings,
            sounds::list_sounds,
            sounds::read_sound,
            sounds::open_sounds_folder,
            spaces::room_people,
            commands::profile::set_avatar,
            commands::profile::set_display_name,
            spaces::create_space,
            spaces::join_space,
            rooms::room_details,
            rooms::set_room_name,
            rooms::set_room_topic,
            rooms::set_room_avatar,
            rooms::invite_to_room,
            commands::directory::list_invites,
            commands::directory::accept_invite,
            commands::directory::decline_invite,
            rooms::leave_room,
            rooms::max_upload_size,
            rooms::create_test_group,
            commands::chat::toggle_reaction,
            notify::set_notify_mode,
            commands::chat::send_reply,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Hyper")
        .run(|app, event| {
            // Closing the app mid-call: tell the others we left.
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<AppState>();
                tauri::async_runtime::block_on(async {
                    media::clear_previews(app).await;
                    let _ = tokio::time::timeout(
                        std::time::Duration::from_secs(3),
                        rtc::leave_active(&state),
                    )
                    .await;
                });
            }
        });
}
