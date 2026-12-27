//! Turning SDK timeline items into a small, UI-friendly shape.

use std::sync::Arc;

use matrix_sdk::ruma::{
    events::room::{
        message::{FormattedBody, MessageFormat, MessageType},
        MediaSource,
    },
    OwnedEventId, UserId,
};
use matrix_sdk_ui::timeline::{
    EmbeddedEvent, EventTimelineItem, MsgLikeKind, TimelineDetails, TimelineEventItemId, TimelineItem,
};
use serde::Serialize;
use tauri::ipc::Channel;

use super::html;
use crate::media::{self, MediaRegistry};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    id: String,
    /// What to pass to `delete_message`: "e:<event id>", or "t:<transaction
    /// id>" for a message of ours that hasn't reached the server yet.
    target: String,
    /// Ours and not already deleted.
    deletable: bool,
    /// Ours, and a text/emote message (what `edit_message` can change).
    editable: bool,
    /// Has been edited since it was sent.
    edited: bool,
    sender: String,
    sender_name: Option<String>,
    /// Thumbnail URL of the sender's avatar (for their name colour).
    sender_avatar: Option<String>,
    own: bool,
    ts: u64,
    /// text | emote | notice | image | sticker | audio | video | file | utd |
    /// deleted | other
    kind: &'static str,
    body: String,
    /// Sanitised HTML (custom emoji etc.), when the message has formatting.
    html: Option<String>,
    media_url: Option<String>,
    mime: Option<String>,
    /// A file's size in bytes, when the sender gave it.
    size: Option<u64>,
    /// Others whose read receipt sits on this message (they've read up to
    /// here). Not you, and not the sender of this message.
    read_by: Vec<String>,
    /// Can be replied to (on the server already, and a message or sticker).
    replyable: bool,
    /// A picture/video/file sent with text: the text, shown under it (its
    /// formatted version, if any, is in `html`).
    caption: Option<String>,
    /// A picture or video's size in pixels, so its space is kept while it loads.
    width: Option<u64>,
    height: Option<u64>,
    /// Reactions, in the order they were first added.
    reactions: Vec<Reaction>,
    /// The message this one replies to.
    reply_to: Option<ReplyTo>,
    /// A /roll or /flip, as the sender wrote it (the frontend checks it).
    game: Option<serde_json::Value>,
}

/// Extra field on a /roll or /flip message. Also in games.ts.
pub const GAME_FIELD: &str = "io.hyper.game";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reaction {
    /// What was reacted with: an emoji, or an mxc:// URI (a custom emoji).
    key: String,
    /// The custom emoji's picture, for an mxc key.
    url: Option<String>,
    count: usize,
    /// You're one of them (pressing it again takes yours away).
    mine: bool,
    /// Who reacted (user IDs).
    senders: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyTo {
    /// The replied-to message's "e:<event id>" (to find it in the chat).
    target: String,
    /// Unknown while it's being fetched.
    sender: Option<String>,
    sender_name: Option<String>,
    /// A one-line preview ("Photo" for a picture etc.); None while fetching.
    body: Option<String>,
    /// Its kind ("text", "image", "deleted"…), as Item.kind.
    kind: Option<&'static str>,
}

#[derive(Serialize)]
pub struct Patch {
    start: usize,
    remove: usize,
    items: Vec<Item>,
}

// SDK timeline entries are immutable. Reuse the unchanged ends even when a
// page was prepended. Each fresh channel starts with an empty receiver.
fn unchanged<T>(old: &[Arc<T>], new: &[Arc<T>]) -> (usize, usize) {
    let start = old.iter().zip(new).take_while(|(a, b)| Arc::ptr_eq(a, b)).count();
    let tail = old[start..].iter().rev().zip(new[start..].iter().rev())
        .take_while(|(a, b)| Arc::ptr_eq(a, b)).count();
    (start, tail)
}

pub fn emit<'a>(
    channel: &Channel<Patch>,
    previous: &mut Vec<Arc<TimelineItem>>,
    items: impl IntoIterator<Item = &'a Arc<TimelineItem>>,
    media: &MediaRegistry,
    own_user: Option<&UserId>,
) -> Vec<OwnedEventId> {
    // Match map's filters so offsets count visible events only.
    let next: Vec<_> = items.into_iter()
        .filter(|i| i.as_event().is_some_and(|e| e.content().as_msglike().is_some()))
        .cloned().collect();
    let (start, tail) = unchanged(previous, &next);
    let remove = previous.len() - start - tail;
    if remove == 0 && start + tail == next.len() && !previous.is_empty() {
        return Vec::new();
    }
    let items = &next[start..next.len() - tail];
    let mut missing = Vec::new();
    let items: Vec<Item> = items
        .into_iter()
        .filter_map(|i| {
            let ev = i.as_event()?;
            if let Some(reply) = ev.content().as_msglike().and_then(|m| m.in_reply_to.as_ref()) {
                if matches!(reply.event, TimelineDetails::Unavailable) {
                    missing.extend(ev.event_id().map(|id| id.to_owned()));
                }
            }
            map(i, media, own_user)
        })
        .collect();
    if channel.send(Patch { start, remove, items }).is_ok() {
        *previous = next;
    }
    missing
}

fn reactions(ev: &EventTimelineItem, own_user: Option<&UserId>) -> Vec<Reaction> {
    ev.reactions()
        .iter()
        .filter(|(_, by)| !by.is_empty())
        .map(|(key, by)| Reaction {
            key: key.clone(),
            url: key.starts_with("mxc://").then(|| media::plain_url(key)).flatten(),
            count: by.len(),
            mine: own_user.is_some_and(|me| by.contains_key(me)),
            senders: by.keys().map(|u| u.to_string()).collect(),
        })
        .collect()
}

/// A short, one-line description of a replied-to message.
fn preview(event: &EmbeddedEvent) -> (String, &'static str) {
    let Some(msglike) = event.content.as_msglike() else { return ("A message".into(), "other") };
    match &msglike.kind {
        MsgLikeKind::Message(msg) => match msg.msgtype() {
            MessageType::Text(_) => (first_line(msg.body()), "text"),
            MessageType::Emote(_) => (first_line(msg.body()), "emote"),
            MessageType::Notice(_) => (first_line(msg.body()), "notice"),
            MessageType::Image(c) => (c.caption().map(first_line).unwrap_or_else(|| "Photo".into()), "image"),
            MessageType::Video(c) => (c.caption().map(first_line).unwrap_or_else(|| "Video".into()), "video"),
            MessageType::Audio(_) => ("Voice note".into(), "audio"),
            MessageType::File(c) => (c.filename().to_owned(), "file"),
            _ => (first_line(msg.body()), "other"),
        },
        MsgLikeKind::Sticker(_) => ("Sticker".into(), "sticker"),
        MsgLikeKind::Redacted => ("Message deleted".into(), "deleted"),
        MsgLikeKind::UnableToDecrypt(_) => ("Encrypted message".into(), "utd"),
        _ => ("A message".into(), "other"),
    }
}

fn first_line(body: &str) -> String {
    // A reply's own body may quote what it replied to ("> <@a:b> hi"): skip that.
    let line = body.lines().find(|l| !l.starts_with('>') && !l.trim().is_empty()).unwrap_or("");
    let mut out: String = line.chars().take(140).collect();
    if line.chars().count() > 140 {
        out.push('…');
    }
    out
}

fn map(item: &TimelineItem, media: &MediaRegistry, own_user: Option<&UserId>) -> Option<Item> {
    let ev = item.as_event()?;
    let (sender_name, sender_avatar) = match ev.sender_profile() {
        TimelineDetails::Ready(profile) => (
            profile.display_name.clone(),
            profile.avatar_url.as_ref().and_then(|mxc| media::thumbnail_url(mxc.as_str())),
        ),
        _ => (None, None),
    };
    let mut out = Item {
        id: format!("{:?}", item.unique_id()),
        target: match ev.identifier() {
            TimelineEventItemId::EventId(id) => format!("e:{id}"),
            TimelineEventItemId::TransactionId(id) => format!("t:{id}"),
        },
        deletable: ev.is_own(),
        editable: false,
        edited: false,
        sender: ev.sender().to_string(),
        sender_name,
        sender_avatar,
        own: ev.is_own(),
        ts: u64::from(ev.timestamp().0),
        kind: "other",
        body: String::new(),
        html: None,
        media_url: None,
        mime: None,
        size: None,
        read_by: ev
            .read_receipts()
            .keys()
            .filter(|u| *u != ev.sender() && !own_user.is_some_and(|me| *u == me))
            .map(|u| u.to_string())
            .collect(),
        replyable: ev.event_id().is_some(),
        caption: None,
        width: None,
        height: None,
        reactions: reactions(ev, own_user),
        reply_to: None,
        game: None,
    };

    // State events, membership changes etc. are hidden for now.
    let msglike = ev.content().as_msglike()?;
    out.reply_to = msglike.in_reply_to.as_ref().map(|r| {
        let mut reply = ReplyTo {
            target: format!("e:{}", r.event_id),
            sender: None,
            sender_name: None,
            body: None,
            kind: None,
        };
        if let TimelineDetails::Ready(event) = &r.event {
            let (body, kind) = preview(event);
            reply.sender = Some(event.sender.to_string());
            reply.sender_name = match &event.sender_profile {
                TimelineDetails::Ready(p) => p.display_name.clone(),
                _ => None,
            };
            reply.body = Some(body);
            reply.kind = Some(kind);
        }
        reply
    });
    let msg = match &msglike.kind {
        MsgLikeKind::Message(msg) => msg,
        MsgLikeKind::UnableToDecrypt(_) => {
            // The SDK retries automatically once the key arrives (from the
            // sender, or from key backup after the recovery key is entered).
            out.kind = "utd";
            out.replyable = false;
            out.body = "Waiting for the key to decrypt this message…".into();
            return Some(out);
        }
        MsgLikeKind::Redacted => {
            out.kind = "deleted";
            out.deletable = false;
            out.replyable = false;
            out.body = "Message deleted".into();
            return Some(out);
        }
        MsgLikeKind::Sticker(sticker) => {
            // Cinny sends pack images with the "sticker" usage as m.sticker.
            let content = sticker.content();
            out.kind = "sticker";
            out.body = content.body.clone();
            out.mime = content.info.mimetype.clone();
            out.media_url = media.url_for(&MediaSource::from(content.source.clone()), out.mime.as_deref());
            return Some(out);
        }
        _ => {
            out.kind = "notice";
            out.body = "Unsupported message type".into();
            return Some(out);
        }
    };

    out.body = msg.body().to_owned();
    out.edited = msg.is_edited();
    match msg.msgtype() {
        MessageType::Text(c) => {
            out.kind = "text";
            out.html = sanitized(&c.formatted);
            out.editable = ev.is_editable();
            // Read from the original: a roll stays as it fell, whatever edits say.
            if let Some((game, body)) = ev.original_json().and_then(|raw| game(raw.json().get())) {
                out.game = Some(game);
                out.body = body;
                out.html = None;
                out.edited = false;
                out.editable = false;
            }
        }
        MessageType::Emote(c) => {
            out.kind = "emote";
            out.html = sanitized(&c.formatted);
            out.editable = ev.is_editable();
        }
        MessageType::Notice(c) => {
            out.kind = "notice";
            out.html = sanitized(&c.formatted);
        }
        MessageType::Image(c) => {
            out.kind = "image";
            out.mime = c.info.as_ref().and_then(|i| i.mimetype.clone());
            out.media_url = media.url_for(&c.source, out.mime.as_deref());
            out.width = c.info.as_ref().and_then(|i| i.width).map(u64::from);
            out.height = c.info.as_ref().and_then(|i| i.height).map(u64::from);
            out.body = c.filename().to_owned();
            out.caption = c.caption().map(str::to_owned);
            out.html = out.caption.as_ref().and_then(|_| sanitized(&c.formatted));
            // Its caption can be edited (a picture without one can't, for now).
            out.editable = out.caption.is_some() && ev.is_editable();
        }
        MessageType::Audio(c) => {
            out.kind = "audio";
            out.mime = c.info.as_ref().and_then(|i| i.mimetype.clone());
            out.media_url = media.url_for(&c.source, out.mime.as_deref());
            out.body = c.filename().to_owned();
            out.caption = c.caption().map(str::to_owned);
            out.html = out.caption.as_ref().and_then(|_| sanitized(&c.formatted));
            // Its caption can be edited (a picture without one can't, for now).
            out.editable = out.caption.is_some() && ev.is_editable();
        }
        MessageType::Video(c) => {
            out.kind = "video";
            out.mime = c.info.as_ref().and_then(|i| i.mimetype.clone());
            out.media_url = media.url_for(&c.source, out.mime.as_deref());
            out.width = c.info.as_ref().and_then(|i| i.width).map(u64::from);
            out.height = c.info.as_ref().and_then(|i| i.height).map(u64::from);
            out.body = c.filename().to_owned();
            out.caption = c.caption().map(str::to_owned);
            out.html = out.caption.as_ref().and_then(|_| sanitized(&c.formatted));
            // Its caption can be edited (a picture without one can't, for now).
            out.editable = out.caption.is_some() && ev.is_editable();
        }
        MessageType::File(c) => {
            out.kind = "file";
            out.mime = c.info.as_ref().and_then(|i| i.mimetype.clone());
            out.size = c.info.as_ref().and_then(|i| i.size).map(u64::from);
            out.media_url = media.url_for(&c.source, out.mime.as_deref());
            out.body = c.filename().to_owned();
            out.caption = c.caption().map(str::to_owned);
            out.html = out.caption.as_ref().and_then(|_| sanitized(&c.formatted));
            // Its caption can be edited (a picture without one can't, for now).
            out.editable = out.caption.is_some() && ev.is_editable();
        }
        _ => {}
    }
    Some(out)
}

/// The game data and text of a /roll or /flip message, from its JSON.
fn game(event: &str) -> Option<(serde_json::Value, String)> {
    if !event.contains(GAME_FIELD) {
        return None; // nearly every message: don't parse it again
    }
    let mut event: serde_json::Value = serde_json::from_str(event).ok()?;
    let content = event.get_mut("content")?;
    let game = content.get_mut(GAME_FIELD)?.take();
    let body = content.get("body")?.as_str()?.to_owned();
    game.is_object().then_some((game, body))
}

#[test]
fn reads_games() {
    let event = r#"{"content":{"msgtype":"m.text","body":"rolled 4","io.hyper.game":{"type":"roll","result":4}}}"#;
    let (data, body) = game(event).unwrap();
    assert_eq!((data["result"].as_u64(), body.as_str()), (Some(4), "rolled 4"));
    assert!(game(r#"{"content":{"body":"io.hyper.game"}}"#).is_none());
    assert!(game(r#"{"content":{"body":"x","io.hyper.game":7}}"#).is_none());
}

fn sanitized(formatted: &Option<FormattedBody>) -> Option<String> {
    formatted
        .as_ref()
        .filter(|f| f.format == MessageFormat::Html)
        .map(|f| html::sanitize(&f.body))
}

#[test]
fn patch_boundaries() {
    let a = Arc::new(1);
    let b = Arc::new(2);
    let c = Arc::new(3);
    let old = [a.clone(), b.clone(), c.clone()];
    assert_eq!(unchanged(&old, &old), (3, 0));
    assert_eq!(unchanged(&old, &old[1..]), (0, 2));
    assert_eq!(unchanged(&old[1..], &old), (0, 2));
    assert_eq!(unchanged(&old, &[a, Arc::new(2), c]), (1, 1));
    assert_eq!(unchanged(&old, &[]), (0, 0));
}
