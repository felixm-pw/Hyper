//! Custom emoji, compatible with Cinny (MSC2545 image packs).
//!
//! - `im.ponies.user_emotes`  (global account data): your personal pack
//! - `im.ponies.emote_rooms`  (global account data): room packs you enabled
//!   everywhere, as `{ "rooms": { "!room": { "<state_key>": {} } } }`
//! - `im.ponies.room_emotes`  (room state, keyed by state_key): a room's pack
//!
//! Pack content: `{ "pack": {display_name, usage}, "images": { "<shortcode>":
//! { "url": "mxc://…", "body", "usage": ["emoticon"|"sticker"] } } }`
//!
//! Outgoing messages put emoji in `formatted_body` as
//! `<img data-mx-emoticon src="mxc://…" alt=":code:" title=":code:" height="32">`
//! and leave `:code:` in the plain `body`, the same as Cinny.

use std::collections::{HashMap, HashSet};

use matrix_sdk::{
    deserialized_responses::RawAnySyncOrStrippedState,
    ruma::{
        events::{GlobalAccountDataEventType, StateEventType},
        serde::Raw,
        OwnedRoomId,
    },
    Client,
};
use serde::Serialize;
use serde_json::Value;

use crate::media;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Emoji {
    pub shortcode: String,
    pub mxc: String,
    pub url: String,
    pub pack: String,
    /// Set when it came from a Custom Pack.
    pub pack_id: Option<String>,
}

pub async fn load(client: &Client) -> Vec<Emoji> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    if let Some(content) = account_json(client, "im.ponies.user_emotes").await {
        add_pack(&content, "Personal", &mut out, &mut seen);
    }

    let Some(enabled) = account_json(client, "im.ponies.emote_rooms").await else {
        return out;
    };
    let Some(rooms) = enabled.get("rooms").and_then(Value::as_object) else {
        return out;
    };
    for (room_id, packs) in rooms {
        let Ok(room_id) = OwnedRoomId::try_from(room_id.as_str()) else { continue };
        let Some(room) = client.get_room(&room_id) else { continue };
        let Some(packs) = packs.as_object() else { continue };
        for state_key in packs.keys() {
            let event = room
                .get_state_event(StateEventType::from("im.ponies.room_emotes"), state_key)
                .await;
            if let Ok(Some(RawAnySyncOrStrippedState::Sync(raw))) = event {
                if let Ok(ev) = serde_json::from_str::<Value>(raw.json().get()) {
                    if let Some(content) = ev.get("content") {
                        let fallback = room.room_id().to_string();
                        add_pack(content, &fallback, &mut out, &mut seen);
                    }
                }
            }
        }
    }
    out
}

/// Account data, fresh from the server (so an edit made a moment ago, here or
/// in Cinny, is seen before sync echoes it), falling back to the local copy.
async fn account_json(client: &Client, event_type: &str) -> Option<Value> {
    let account = client.account();
    let ty = GlobalAccountDataEventType::from(event_type);
    let raw = match account.fetch_account_data(ty.clone()).await {
        Ok(raw) => raw,
        Err(_) => account.account_data_raw(ty).await.ok()?,
    }?;
    serde_json::from_str(raw.json().get()).ok()
}

// ------------------------------------------------------------ pack editing

const USER_PACK: &str = "im.ponies.user_emotes";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackImage {
    pub shortcode: String,
    pub mxc: String,
    pub url: String,
    /// Sticker-only images can't be typed as :code: (still kept in the pack).
    pub sticker_only: bool,
    pub sticker: bool,
    pub sticker_pack: Option<String>,
    pub emoji_pack: Option<String>,
    pub source: Option<String>,
    pub info: Option<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Packs {
    pub images: Vec<PackImage>,
}

fn pack_images(content: &Value) -> Vec<PackImage> {
    let pack_usage = content.pointer("/pack/usage").and_then(Value::as_array);
    let Some(images) = content.get("images").and_then(Value::as_object) else { return vec![] };
    let mut out: Vec<PackImage> = images
        .iter()
        .filter_map(|(code, image)| {
            let mxc = image.get("url").and_then(Value::as_str)?;
            let usage = image.get("usage").and_then(Value::as_array).or(pack_usage);
            let sticker = usage.is_some_and(|u| u.iter().any(|x| x == "sticker"));
            Some(PackImage {
                shortcode: code.clone(),
                mxc: mxc.to_owned(),
                url: media::plain_url(mxc)?,
                sticker_only: sticker && !usage.is_some_and(|u| u.iter().any(|x| x == "emoticon")),
                sticker,
                sticker_pack: image.get(STICKER_PACK).and_then(Value::as_str).map(str::to_owned),
                emoji_pack: image.get(EMOJI_PACK).and_then(Value::as_str).map(str::to_owned),
                source: image.get(SOURCE_FIELD).and_then(Value::as_str).map(str::to_owned),
                info: image.get("info").cloned(),
            })
        })
        .collect();
    out.sort_by_key(|i| i.shortcode.to_lowercase());
    out
}

/// Your personal pack.
pub async fn packs(client: &Client) -> Packs {
    let user = account_json(client, USER_PACK).await.unwrap_or(Value::Null);
    Packs { images: pack_images(&user) }
}

/// One edit at a time: each is read-modify-write of a whole account data
/// event, so two at once would lose one.
static EDITING: std::sync::LazyLock<tokio::sync::Mutex<()>> =
    std::sync::LazyLock::new(|| tokio::sync::Mutex::new(()));

/// Read an account data object fresh from the server, change it, write it
/// back. Fields we don't know about (other clients' extras) are kept.
async fn edit_account<T>(
    client: &Client,
    event_type: &str,
    change: impl FnOnce(&mut serde_json::Map<String, Value>) -> Result<T, String>,
) -> Result<T, String> {
    let _one_at_a_time = EDITING.lock().await;
    let account = client.account();
    let ty = GlobalAccountDataEventType::from(event_type);
    let current = account.fetch_account_data(ty.clone()).await.map_err(|e| e.to_string())?;
    let mut content = current
        .and_then(|raw| serde_json::from_str::<Value>(raw.json().get()).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Default::default()));
    let out = change(content.as_object_mut().expect("checked above"))?;
    let raw = Raw::from_json_string(content.to_string()).map_err(|e| e.to_string())?;
    account.set_account_data_raw(ty, raw).await.map_err(|e| e.to_string())?;
    Ok(out)
}

fn images_mut(pack: &mut serde_json::Map<String, Value>) -> &mut serde_json::Map<String, Value> {
    let images = pack.entry("images").or_insert_with(|| Value::Object(Default::default()));
    if !images.is_object() {
        *images = Value::Object(Default::default());
    }
    images.as_object_mut().expect("just made an object")
}

/// Shortcodes are typed between colons, so keep them to letters, digits, `_`,
/// `-` and `+`; anything else becomes `_`.
pub fn clean_shortcode(raw: &str) -> String {
    let s: String = raw
        .trim()
        .trim_matches(':')
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, '_' | '-' | '+') { c } else { '_' })
        .collect();
    let s = s.trim_matches('_').to_owned();
    if s.is_empty() { "emoji".into() } else { s }
}

const STICKER_PACK: &str = "net.hyperchat.sticker_pack";

pub struct NewImage {
    pub sticker_pack: Option<String>,
    /// The Custom Pack it's from, by name.
    pub emoji_pack: Option<String>,
    pub mxc: String,
    pub mime: String,
    pub size: usize,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Where it was imported from (e.g. a 7TV emote ID), so it isn't imported twice.
    pub source: Option<String>,
}

/// Field on a pack image recording where it was imported from. Other clients
/// ignore unknown fields.
pub const SOURCE_FIELD: &str = "net.hyperchat.source";
/// Display name of the Custom Pack an image was added from.
const EMOJI_PACK: &str = "net.hyperchat.emoji_pack";
/// Packs from before the name was saved with each image.
const EARLY_PACKS: [(&str, &str); 3] =
    [("wechat", "WeChat"), ("msn", "MSN Messenger"), ("yahoo", "Yahoo Messenger")];

/// The Custom Pack (id, name) an image came from, if any. The id is the part
/// of its source before the colon. Keep in step with packNames.ts.
fn custom_pack(image: &Value) -> Option<(&str, &str)> {
    let (id, _) = image[SOURCE_FIELD].as_str()?.split_once(':').filter(|(id, _)| !id.is_empty())?;
    let saved = image[EMOJI_PACK].as_str().filter(|name| !name.is_empty());
    let name = saved.or_else(|| EARLY_PACKS.iter().find(|(known, _)| *known == id).map(|(_, name)| *name))?;
    Some((id, name))
}

/// Add an uploaded image to your pack. A taken shortcode gets a number
/// (`cat`, `cat_2`, …). Returns the shortcode used.
pub async fn add(client: &Client, shortcode: &str, image: NewImage) -> Result<String, String> {
    let mut codes = add_many(client, vec![(shortcode.to_owned(), image)]).await?;
    codes.pop().ok_or_else(|| "Nothing was added".into())
}

/// Add several images in one write of the pack. Images whose source is
/// already in the pack are skipped. Returns the shortcodes added.
pub async fn add_many(client: &Client, new: Vec<(String, NewImage)>) -> Result<Vec<String>, String> {
    edit_account(client, USER_PACK, |pack| {
        let images = images_mut(pack);
        let have: HashSet<String> = images
            .values()
            .filter_map(|i| i.get(SOURCE_FIELD).and_then(Value::as_str).map(str::to_owned))
            .collect();
        let mut added = Vec::new();
        for (shortcode, image) in new {
            if image.source.as_ref().is_some_and(|s| have.contains(s)) {
                continue;
            }
            // Early Hyper imports recorded only the image digest. Reattach
            // matching media to the original Signal pack without reuploading.
            if let (Some(source), Some(name)) = (&image.source, &image.sticker_pack) {
                if let Some(rest) = source.strip_prefix("signal:") {
                    if let Some((_, digest)) = rest.split_once(':') {
                        if let Some(old) = images.values_mut().find(|entry| {
                            entry[SOURCE_FIELD].as_str() == Some(digest)
                                && entry[STICKER_PACK].is_null()
                        }) {
                            old[STICKER_PACK] = name.clone().into();
                            old[SOURCE_FIELD] = source.clone().into();
                            continue;
                        }
                    }
                }
            }
            let base = clean_shortcode(&shortcode);
            let mut code = base.clone();
            let mut n = 2;
            while images.contains_key(&code) {
                code = format!("{base}_{n}");
                n += 1;
            }
            let mut info = serde_json::json!({ "mimetype": image.mime, "size": image.size });
            if let (Some(w), Some(h)) = (image.width, image.height) {
                info["w"] = w.into();
                info["h"] = h.into();
            }
            let mut entry = serde_json::json!({ "url": image.mxc, "info": info });
            if let Some(name) = image.sticker_pack {
                entry[STICKER_PACK] = name.into();
                entry["usage"] = serde_json::json!(["sticker"]);
            } else if let Some(name) = image.emoji_pack {
                entry[EMOJI_PACK] = name.into();
                entry["usage"] = serde_json::json!(["emoticon"]);
            }
            if let Some(source) = image.source {
                entry[SOURCE_FIELD] = source.into();
            }
            images.insert(code.clone(), entry);
            added.push(code);
        }
        Ok(added)
    })
    .await
}

/// Sources (e.g. `7tv:<id>`) of everything already imported into your pack.
pub async fn imported_sources(client: &Client) -> HashSet<String> {
    let Some(pack) = account_json(client, USER_PACK).await else { return HashSet::new() };
    pack.get("images")
        .and_then(Value::as_object)
        .map(|images| {
            images
                .values()
                .filter_map(|i| i.get(SOURCE_FIELD).and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

pub async fn rename(client: &Client, from: &str, to: &str) -> Result<String, String> {
    let to = clean_shortcode(to);
    edit_account(client, USER_PACK, |pack| {
        let images = images_mut(pack);
        if from == to {
            return Ok(to);
        }
        if images.contains_key(&to) {
            return Err(format!(":{to}: is already in your pack"));
        }
        let image = images.remove(from).ok_or("That emoji is no longer in your pack")?;
        images.insert(to.clone(), image);
        Ok(to)
    })
    .await
}

pub async fn remove(client: &Client, shortcode: &str) -> Result<(), String> {
    edit_account(client, USER_PACK, |pack| {
        images_mut(pack).remove(shortcode);
        Ok(())
    })
    .await
}


fn add_pack(content: &Value, fallback: &str, out: &mut Vec<Emoji>, seen: &mut HashSet<String>) {
    let pack_name = content
        .pointer("/pack/display_name")
        .and_then(Value::as_str)
        .unwrap_or(fallback);
    let pack_usage = content.pointer("/pack/usage").and_then(Value::as_array);
    let Some(images) = content.get("images").and_then(Value::as_object) else { return };

    for (shortcode, image) in images {
        // No usage = both emoticon and sticker.
        let usage = image.get("usage").and_then(Value::as_array).or(pack_usage);
        if let Some(usage) = usage {
            if !usage.iter().any(|u| u == "emoticon") {
                continue;
            }
        }
        let Some(mxc) = image.get("url").and_then(Value::as_str) else { continue };
        let Some(url) = media::plain_url(mxc) else { continue };
        if seen.insert(shortcode.clone()) {
            let custom = custom_pack(image);
            out.push(Emoji {
                shortcode: shortcode.clone(),
                mxc: mxc.to_owned(),
                url,
                pack: custom.map_or(pack_name, |(_, name)| name).to_owned(),
                pack_id: custom.map(|(id, _)| id.to_owned()),
            });
        }
    }
}

/// Turn `hi :wave:` into Cinny-compatible HTML. Returns `None` when the text
/// contains no known emoji (then we send plain text only).
pub fn render_html(text: &str, emojis: &[Emoji]) -> Option<String> {
    let by_code: HashMap<&str, &str> =
        emojis.iter().map(|e| (e.shortcode.as_str(), e.mxc.as_str())).collect();

    let mut html = String::with_capacity(text.len() * 2);
    let mut found = false;
    let mut rest = text;
    while let Some(start) = rest.find(':') {
        html.push_str(&escape(&rest[..start]));
        let after = &rest[start + 1..];
        if let Some(end) = after.find(':') {
            let code = &after[..end];
            if let Some(mxc) = by_code.get(code) {
                let code = escape(code);
                html.push_str(&format!(
                    "<img data-mx-emoticon src=\"{}\" alt=\":{code}:\" title=\":{code}:\" height=\"32\" />",
                    escape(mxc)
                ));
                found = true;
                rest = &after[end + 1..];
                continue;
            }
        }
        html.push(':');
        rest = after;
    }
    html.push_str(&escape(rest));
    found.then_some(html)
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\n' => out.push_str("<br />"),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wave() -> Vec<Emoji> {
        vec![Emoji {
            shortcode: "wave".into(),
            mxc: "mxc://example.org/abc".into(),
            url: String::new(),
            pack: "p".into(),
            pack_id: None,
        }]
    }

    #[test]
    fn renders_known_shortcodes() {
        let html = render_html("hi :wave: <3", &wave()).unwrap();
        assert_eq!(
            html,
            "hi <img data-mx-emoticon src=\"mxc://example.org/abc\" alt=\":wave:\" title=\":wave:\" height=\"32\" /> &lt;3"
        );
    }

    #[test]
    fn tells_custom_packs_apart() {
        let image = |source: &str| serde_json::json!({ SOURCE_FIELD: source });
        assert_eq!(custom_pack(&image("msn:smile")), Some(("msn", "MSN Messenger")));
        assert_eq!(custom_pack(&image("7tv:abc")), None);
        assert_eq!(custom_pack(&image("msn")), None);
        assert_eq!(custom_pack(&serde_json::json!({})), None);
        let named = serde_json::json!({ SOURCE_FIELD: "skype:cake", EMOJI_PACK: "Skype" });
        assert_eq!(custom_pack(&named), Some(("skype", "Skype")));
    }

    #[test]
    fn only_edits_stickers_that_have_not_changed() {
        let image = serde_json::json!({ "url": "mxc://x/a", "usage": ["sticker"], STICKER_PACK: "Dogs" });
        let item = |pack: Option<&str>| StickerRef {
            shortcode: "a".into(),
            mxc: "mxc://x/a".into(),
            source: None,
            pack: pack.map(str::to_owned),
        };
        assert!(item(Some("Dogs")).check(Some(&image), None).is_ok());
        assert!(item(Some("Cats")).check(Some(&image), None).is_err());
        assert!(item(Some("Dogs")).check(None, None).is_err());
        let inherits = serde_json::json!({ "url": "mxc://x/a" });
        assert!(item(None).check(Some(&inherits), Some(&serde_json::json!(["sticker"]))).is_ok());
        assert!(item(None).check(Some(&inherits), Some(&serde_json::json!(["emoticon"]))).is_err());
    }

    #[test]
    fn plain_when_no_emoji() {
        assert!(render_html("time is 12:30:00", &wave()).is_none());
    }

    #[test]
    fn stray_colon_before_emoji() {
        let html = render_html("a: :wave:", &wave()).unwrap();
        assert!(html.starts_with("a: <img"));
    }
}

#[derive(serde::Deserialize)]
pub struct StickerRef {
    shortcode: String,
    mxc: String,
    source: Option<String>,
    pack: Option<String>,
}

impl StickerRef {
    /// How the saved image may be used, or an error if it changed since it was read.
    fn check<'a>(&self, image: Option<&'a Value>, inherited: Option<&'a Value>) -> Result<&'a Vec<Value>, String> {
        image
            .filter(|image| {
                image["url"] == self.mxc
                    && image[SOURCE_FIELD].as_str() == self.source.as_deref()
                    && image[STICKER_PACK].as_str() == self.pack.as_deref()
            })
            .and_then(|image| image.get("usage").or(inherited)?.as_array())
            .filter(|uses| uses.iter().any(|v| v == "sticker"))
            .ok_or_else(|| "Stickers changed on another device. Reopen settings and try again.".into())
    }
}

/// Move these stickers, a whole pack, under a new pack name.
pub async fn rename_sticker_pack(client: &Client, entries: Vec<StickerRef>, to: &str) -> Result<(), String> {
    let name = to.trim();
    if name.is_empty() || name.encode_utf16().count() > 64 {
        return Err("Choose a pack name of up to 64 characters.".into());
    }
    edit_account(client, USER_PACK, |pack| {
        let usage = pack.get("pack").and_then(|p| p.get("usage")).cloned();
        let images = images_mut(pack);
        for item in entries {
            item.check(images.get(&item.shortcode), usage.as_ref())?;
            images[&item.shortcode][STICKER_PACK] = name.into();
        }
        Ok(())
    }).await
}

pub async fn remove_stickers(client: &Client, entries: Vec<StickerRef>) -> Result<(), String> {
    edit_account(client, USER_PACK, |pack| {
        let usage = pack.get("pack").and_then(|p| p.get("usage")).cloned();
        let images = images_mut(pack);
        for item in entries {
            let uses = item.check(images.get(&item.shortcode), usage.as_ref())?;
            if uses.iter().any(|v| v == "emoticon") {
                images[&item.shortcode]["usage"] = serde_json::json!(["emoticon"]);
            } else {
                images.remove(&item.shortcode);
            }
        }
        Ok(())
    }).await
}

/// Remove a whole pack added from Custom Packs.
pub async fn remove_custom_pack(client: &Client, id: &str) -> Result<(), String> {
    edit_account(client, USER_PACK, |pack| {
        images_mut(pack).retain(|_, image| {
            custom_pack(image).is_none_or(|(pack, _)| pack != id)
        });
        Ok(())
    }).await
}
