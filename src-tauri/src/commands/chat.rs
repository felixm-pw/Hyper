use crate::matrix::{emoji, timeline};
use crate::{current_client, err, parse_room_id, AppState, CmdResult, OpenRoom};
use futures_util::{pin_mut, StreamExt};
use matrix_sdk::ruma::events::room::message::RoomMessageEventContent;
use matrix_sdk_ui::{
    eyeball_im::VectorDiff, timeline::RoomExt, timeline::Timeline,
    timeline::TimelineReadReceiptTracking,
};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

// --------------------------------------------------------------- timeline

// Reserve on the UI thread before dispatching async work. Worker scheduling
// and the time it takes to build a timeline must not determine which room wins.
#[tauri::command]
pub(crate) fn reserve_room(state: State<'_, AppState>) -> u64 {
    state
        .room_generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        + 1
}

#[tauri::command]
pub(crate) async fn close_room(state: State<'_, AppState>, generation: u64) -> CmdResult<()> {
    let mut slot = state.open_room.lock().await;
    if state
        .room_generation
        .load(std::sync::atomic::Ordering::SeqCst)
        == generation
    {
        if let Some(open) = slot.take() {
            open.task.abort();
            open.typing.abort();
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_room(
    app: AppHandle,
    state: State<'_, AppState>,
    room_id: String,
    updates: tauri::ipc::Channel<timeline::Patch>,
    generation: u64,
) -> CmdResult<()> {
    use std::sync::atomic::Ordering::SeqCst;
    let latest = state.room_generation.clone();
    if latest.load(SeqCst) != generation {
        return Ok(());
    }
    let client = current_client(&state)?;
    let room_id = parse_room_id(&room_id)?;
    let room = client.get_room(&room_id).ok_or("Unknown room")?;
    // Receipts are tracked on messages only (not on hidden events like
    // member changes), so "seen" always lands on something you can see.
    let timeline = Arc::new(
        room.timeline_builder()
            .track_read_marker_and_receipts(TimelineReadReceiptTracking::MessageLikeEvents)
            .build()
            .await
            .map_err(err)?,
    );
    let me = client.user_id().map(|u| u.to_owned());

    let (initial, stream) = timeline.subscribe().await;
    let media = state.media.clone();
    let mut slot = state.open_room.lock().await;
    if state.room_generation.load(SeqCst) != generation {
        return Ok(());
    }
    let tl = timeline.clone();
    let task = tauri::async_runtime::spawn(async move {
        let mut items = initial;
        let mut previous = Vec::new();
        // Replies whose original isn't loaded: fetch it, once each.
        let mut asked = std::collections::HashSet::new();
        let mut fetch_originals = |missing: Vec<matrix_sdk::ruma::OwnedEventId>| {
            for id in missing {
                if asked.insert(id.clone()) {
                    let tl = tl.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = tl.fetch_details_for_event(&id).await;
                    });
                }
            }
        };
        fetch_originals(timeline::emit(
            &updates,
            &mut previous,
            &items,
            &media,
            me.as_deref(),
        ));
        let refilling = Arc::new(std::sync::atomic::AtomicBool::new(false));
        pin_mut!(stream);
        while let Some(diffs) = stream.next().await {
            let before = items.len();
            let mut reset = false;
            for diff in diffs {
                reset |= matches!(diff, VectorDiff::Clear | VectorDiff::Reset { .. });
                diff.apply(&mut items);
            }
            fetch_originals(timeline::emit(
                &updates,
                &mut previous,
                &items,
                &media,
                me.as_deref(),
            ));

            // The SDK drops what it had loaded when a sync arrives with a gap
            // (e.g. after a burst of activity or a big upload): the chat would
            // suddenly show only the newest message. Load history back in.
            if (reset || items.len() + 5 < before) && before > items.len() {
                refill(tl.clone(), before, refilling.clone());
            }
        }
    });

    let typing = tauri::async_runtime::spawn(follow_typing(app.clone(), room.clone()));

    let previous = slot.replace(OpenRoom {
        room_id,
        timeline: timeline.clone(),
        task,
        typing,
    });
    drop(slot);
    if let Some(previous) = previous {
        previous.task.abort();
        previous.typing.abort();
    }

    // First batch before returning, so the chat opens with something on
    // screen; then keep going in the background until there's a good amount
    // of history. Pagination counts events, and many (reactions, edits,
    // member changes) don't show as messages, so one batch is often thin.
    let at_start = timeline
        .paginate_backwards(INITIAL_BATCH)
        .await
        .map_err(err)?;
    if !at_start && latest.load(SeqCst) == generation {
        tauri::async_runtime::spawn(async move {
            for _ in 0..PREFILL_ROUNDS {
                if latest.load(SeqCst) != generation
                    || timeline.items().await.len() >= PREFILL_ITEMS
                {
                    break;
                }
                match timeline.paginate_backwards(PAGE).await {
                    Ok(false) => {}
                    Ok(true) => break, // start of the room
                    Err(e) => {
                        eprintln!("[timeline] prefill stopped: {e}");
                        break;
                    }
                }
            }
        });
    }
    Ok(())
}

/// "x is typing": the open room's typing list (not including you) as display
/// names, emitted as "typing" { room, names } whenever it changes.
async fn follow_typing(app: AppHandle, room: matrix_sdk::Room) {
    let (_guard, mut rx) = room.subscribe_to_typing_notifications();
    let rid = room.room_id().to_string();
    let _ = app.emit(
        "typing",
        serde_json::json!({ "room": rid, "names": Vec::<String>::new() }),
    );
    loop {
        let users = match rx.recv().await {
            Ok(users) => users,
            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
            Err(_) => return,
        };
        let mut names = Vec::with_capacity(users.len());
        for user in &users {
            let name = match room.get_member_no_sync(user).await {
                Ok(Some(m)) => m.name().to_owned(),
                _ => user.localpart().to_owned(),
            };
            names.push(name);
        }
        let _ = app.emit("typing", serde_json::json!({ "room": rid, "names": names }));
    }
}

/// Tell the room you are (or stopped) typing. The SDK only sends a request
/// when the state changes or the server's timeout is close to running out.
#[tauri::command]
pub(crate) async fn send_typing(
    state: State<'_, AppState>,
    room_id: String,
    typing: bool,
) -> CmdResult<()> {
    let client = current_client(&state)?;
    let room = client
        .get_room(&parse_room_id(&room_id)?)
        .ok_or("Unknown room")?;
    room.typing_notice(typing).await.map_err(err)
}

/// You've seen the newest message in the open chat: move your read receipt
/// there (public, or private so only your own devices know) and the fully-read
/// marker, which clears the unread count in other clients. The SDK skips the
/// request when nothing would change.
#[tauri::command]
pub(crate) async fn mark_read(
    state: State<'_, AppState>,
    room_id: String,
    public: bool,
) -> CmdResult<()> {
    use matrix_sdk::ruma::api::client::receipt::create_receipt::v3::ReceiptType;
    let timeline = open_timeline(&state, &room_id).await?;
    let kind = if public {
        ReceiptType::Read
    } else {
        ReceiptType::ReadPrivate
    };
    timeline.mark_as_read(kind).await.map_err(err)?;
    timeline
        .mark_as_read(ReceiptType::FullyRead)
        .await
        .map_err(err)?;
    Ok(())
}

/// Deletes (redacts) one of your messages, for everyone. `target` is an
/// item's `target` ("e:<event id>" or "t:<transaction id>"); a message still
/// being sent is just cancelled.
#[tauri::command]
pub(crate) async fn delete_message(
    state: State<'_, AppState>,
    room_id: String,
    target: String,
) -> CmdResult<()> {
    let id = parse_target(&target)?;
    let timeline = open_timeline(&state, &room_id).await?;
    timeline.redact(&id, None).await.map_err(err)?;
    Ok(())
}

/// Replaces the text of one of your messages (an `m.replace` edit). A
/// message still being sent is changed before it goes out.
#[tauri::command]
pub(crate) async fn edit_message(
    state: State<'_, AppState>,
    room_id: String,
    target: String,
    text: String,
    html: Option<String>,
    caption: Option<bool>,
) -> CmdResult<()> {
    use matrix_sdk::{room::edit::EditedContent, ruma::events::room::message::MessageType};
    let id = parse_target(&target)?;
    let timeline = open_timeline(&state, &room_id).await?;
    let content = text_content(&state, text, html);
    // A picture/video/file: only its caption (the text under it) changes.
    let edited = if caption == Some(true) {
        let MessageType::Text(t) = content.msgtype else {
            return Err("Not text".into());
        };
        EditedContent::MediaCaption {
            caption: Some(t.body),
            formatted_caption: t.formatted,
            mentions: None,
        }
    } else {
        EditedContent::RoomMessage(content.into())
    };
    timeline.edit(&id, edited).await.map_err(err)?;
    Ok(())
}

/// React to a message, or take your reaction away if it's already there.
/// `key`: an emoji, or a custom emoji's mxc:// URI (then `shortcode`, its
/// name, goes along as Cinny and others expect, for clients that show names).
#[tauri::command]
pub(crate) async fn toggle_reaction(
    state: State<'_, AppState>,
    room_id: String,
    target: String,
    key: String,
    shortcode: Option<String>,
) -> CmdResult<()> {
    let id = parse_target(&target)?;
    let timeline = open_timeline(&state, &room_id).await?;
    let extra = shortcode.map(|s| {
        let mut m = serde_json::Map::new();
        m.insert("shortcode".into(), serde_json::Value::String(s));
        m
    });
    timeline
        .toggle_reaction_with_extra_content(&id, &key, extra)
        .await
        .map_err(err)?;
    Ok(())
}

/// Reply to a message (`target`: its "e:<event id>").
#[tauri::command]
pub(crate) async fn send_reply(
    state: State<'_, AppState>,
    room_id: String,
    target: String,
    text: String,
    html: Option<String>,
) -> CmdResult<()> {
    use matrix_sdk_ui::timeline::TimelineEventItemId;
    let TimelineEventItemId::EventId(event_id) = parse_target(&target)? else {
        return Err("That message hasn't been sent yet".into());
    };
    let timeline = open_timeline(&state, &room_id).await?;
    let content = text_content(&state, text, html);
    timeline
        .send_reply(content.into(), event_id)
        .await
        .map_err(err)?;
    Ok(())
}

/// An item's `target` ("e:<event id>" or "t:<transaction id>").
fn parse_target(target: &str) -> CmdResult<matrix_sdk_ui::timeline::TimelineEventItemId> {
    use matrix_sdk::ruma::{OwnedEventId, OwnedTransactionId};
    use matrix_sdk_ui::timeline::TimelineEventItemId;
    match target.split_once(':') {
        Some(("e", id)) => Ok(TimelineEventItemId::EventId(
            OwnedEventId::try_from(id).map_err(err)?,
        )),
        Some(("t", id)) => Ok(TimelineEventItemId::TransactionId(
            OwnedTransactionId::from(id),
        )),
        _ => Err(format!("bad message id {target}")),
    }
}

/// A text message. `html`: its formatted copy if it has markdown (made by
/// utils/markdown.ts); without one, custom emoji still go into the HTML.
fn text_content(state: &AppState, text: String, html: Option<String>) -> RoomMessageEventContent {
    let html = html.or_else(|| {
        let emojis = state.emojis.lock().unwrap();
        emoji::render_html(&text, &emojis)
    });
    match html {
        Some(html) => RoomMessageEventContent::text_html(text, html),
        None => RoomMessageEventContent::text_plain(text),
    }
}

/// Events in the first batch when a chat opens.
const INITIAL_BATCH: u16 = 50;
/// Events per page after that (prefill and scrolling up).
const PAGE: u16 = 80;
/// Opening a chat keeps loading until it holds about this many items...
const PREFILL_ITEMS: usize = 150;
/// ...or after this many extra pages.
const PREFILL_ROUNDS: usize = 4;

/// Paginate back until the timeline holds about `target` items again (or the
/// start of the room). One refill at a time per open room.
fn refill(timeline: Arc<Timeline>, target: usize, busy: Arc<std::sync::atomic::AtomicBool>) {
    use std::sync::atomic::Ordering;
    if busy.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        eprintln!(
            "[timeline] history was dropped by the SDK; loading it back (target {target} items)"
        );
        for _ in 0..5 {
            if timeline.items().await.len() >= target {
                break;
            }
            match timeline.paginate_backwards(40).await {
                Ok(true) => break, // reached the start of the room
                Ok(false) => {}
                Err(e) => {
                    eprintln!("[timeline] refill failed: {e}");
                    break;
                }
            }
        }
        busy.store(false, Ordering::SeqCst);
    });
}

async fn open_timeline(state: &AppState, room_id: &str) -> CmdResult<Arc<Timeline>> {
    let room_id = parse_room_id(room_id)?;
    let open = state.open_room.lock().await;
    match open.as_ref() {
        Some(o) if o.room_id == room_id => Ok(o.timeline.clone()),
        _ => Err("Room is not open".into()),
    }
}

/// Returns true when the start of the room has been reached.
#[tauri::command]
pub(crate) async fn load_older(state: State<'_, AppState>, room_id: String) -> CmdResult<bool> {
    let timeline = open_timeline(&state, &room_id).await?;
    timeline.paginate_backwards(PAGE).await.map_err(err)
}

#[tauri::command]
pub(crate) async fn send_text(
    state: State<'_, AppState>,
    room_id: String,
    text: String,
    html: Option<String>,
) -> CmdResult<()> {
    let timeline = open_timeline(&state, &room_id).await?;
    let content = text_content(&state, text, html);
    timeline.send(content.into()).await.map_err(err)?;
    Ok(())
}

/// A /roll or /flip: a text message with its result as data too (games.ts).
#[tauri::command]
pub(crate) async fn send_game(
    state: State<'_, AppState>,
    room_id: String,
    body: String,
    game: serde_json::Value,
    reply_to: Option<String>,
) -> CmdResult<()> {
    use matrix_sdk_ui::timeline::TimelineEventItemId;
    let room = current_client(&state)?
        .get_room(&parse_room_id(&room_id)?)
        .ok_or("Unknown chat")?;
    let mut content = serde_json::json!({ "msgtype": "m.text", "body": body, timeline::GAME_FIELD: game });
    if let Some(target) = reply_to {
        let TimelineEventItemId::EventId(id) = parse_target(&target)? else {
            return Err("Wait for the original message to send before replying.".into());
        };
        content["m.relates_to"] = serde_json::json!({ "m.in_reply_to": { "event_id": id } });
    }
    room.send_raw("m.room.message", content).await.map_err(err)?;
    Ok(())
}

/// Raw-bytes upload (images, voice notes). Metadata comes in headers so the
/// body doesn't need to be JSON-encoded:
///   x-room-id, x-file-name (URI-encoded), x-mime
#[tauri::command]
pub(crate) async fn send_attachment(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> CmdResult<()> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |name: &str| -> CmdResult<String> {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
            .ok_or_else(|| format!("missing header {name}"))
    };
    let room_id = parse_room_id(&header("x-room-id")?)?;
    let file_name = percent_encoding::percent_decode_str(&header("x-file-name")?)
        .decode_utf8_lossy()
        .into_owned();
    let mime: mime::Mime = header("x-mime")?.parse().map_err(err)?;
    let data = data.clone();
    // Optional: text sent with it (one message, the text as its caption), the
    // message it replies to, and a picture's size.
    let caption = header("x-caption")
        .ok()
        .map(|c| {
            percent_encoding::percent_decode_str(&c)
                .decode_utf8_lossy()
                .into_owned()
        })
        .filter(|c| !c.trim().is_empty());
    let reply = header("x-reply").ok();
    let size = |name: &str| {
        header(name)
            .ok()
            .and_then(|v| v.parse::<u32>().ok())
            .map(Into::into)
    };
    let (width, height) = (size("x-width"), size("x-height"));

    let mut config = matrix_sdk_ui::timeline::AttachmentConfig::default();
    if let Some(text) = caption {
        use matrix_sdk::ruma::events::room::message::MessageType;
        if let MessageType::Text(t) = text_content(&state, text, None).msgtype {
            config.caption = Some(t);
        }
    }
    if let Some(target) = reply {
        use matrix_sdk_ui::timeline::TimelineEventItemId;
        if let TimelineEventItemId::EventId(event_id) = parse_target(&target)? {
            config.in_reply_to = Some(event_id);
        }
    }
    if let Ok(raw) = header("x-voice") {
        use matrix_sdk::attachment::{AttachmentInfo, BaseAudioInfo};
        #[derive(serde::Deserialize)]
        struct Voice {
            duration: u64,
            waveform: Vec<f32>,
        }
        let voice: Voice = serde_json::from_str(&raw).map_err(err)?;
        config.info = Some(AttachmentInfo::Voice(BaseAudioInfo {
            duration: Some(std::time::Duration::from_millis(voice.duration)),
            waveform: Some(voice.waveform),
            size: data.len().try_into().ok(),
        }));
    } else if width.is_some() && height.is_some() {
        use matrix_sdk::attachment::{AttachmentInfo, BaseImageInfo, BaseVideoInfo};
        if mime.type_() == mime::VIDEO {
            config.info = Some(AttachmentInfo::Video(BaseVideoInfo {
                width,
                height,
                ..Default::default()
            }));
        } else if mime.type_() == mime::IMAGE {
            config.info = Some(AttachmentInfo::Image(BaseImageInfo {
                width,
                height,
                ..Default::default()
            }));
        }
    }

    // Through the timeline's send queue: it shows in the chat straight away
    // (from the local copy) while it uploads, then becomes the sent message.
    // The SDK encrypts the file first when the room is encrypted.
    let timeline = open_timeline(&state, room_id.as_str()).await?;
    timeline
        .send_attachment(
            matrix_sdk_ui::timeline::AttachmentSource::Data {
                bytes: data,
                filename: file_name,
            },
            mime,
            config,
        )
        .use_send_queue()
        .await
        .map_err(err)?;
    Ok(())
}
