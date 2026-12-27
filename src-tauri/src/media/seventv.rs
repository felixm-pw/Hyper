//! Import emotes from 7TV (https://7tv.app) into your personal emoji pack.
//!
//! Uses 7TV's public REST API (v3), which needs no account:
//!   GET https://7tv.io/v3/emotes/<id>       one emote
//!   GET https://7tv.io/v3/emote-sets/<id>   a set, emotes included
//!   GET https://7tv.io/v3/users/<id>        a user; their connections name their set
//! Images come from cdn.7tv.app. Everything 7TV-specific lives in this file.

use std::{collections::HashSet, sync::LazyLock, time::Duration};

use futures_util::{stream, StreamExt};
use matrix_sdk::Client;
use serde::{Deserialize, Serialize};

use crate::matrix::emoji;

const API: &str = "https://7tv.io/v3";
const CDN_HOST: &str = "cdn.7tv.app";
/// Uploads in flight at once: quick, without tripping the server's rate limit.
const PARALLEL: usize = 4;

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent(concat!("Hyper/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(30))
        .build()
        .expect("http client")
});

// ------------------------------------------------------------- 7TV's JSON

#[derive(Deserialize)]
struct ApiEmote {
    id: String,
    name: String,
    #[serde(default)]
    animated: bool,
    #[serde(default)]
    flags: u64,
    host: Option<ApiHost>,
    owner: Option<ApiUser>,
}

#[derive(Deserialize)]
struct ApiHost {
    url: String,
    #[serde(default)]
    files: Vec<ApiFile>,
}

#[derive(Deserialize)]
struct ApiFile {
    name: String,
    #[serde(default)]
    width: u32,
    #[serde(default)]
    height: u32,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    format: String,
}

#[derive(Deserialize)]
struct ApiSet {
    name: String,
    #[serde(default)]
    emotes: Option<Vec<ApiSetEmote>>,
    owner: Option<ApiUser>,
}

#[derive(Deserialize)]
struct ApiSetEmote {
    /// The name in this set (sets can rename emotes).
    name: String,
    #[serde(default)]
    flags: u64,
    data: Option<ApiEmote>,
}

#[derive(Deserialize)]
struct ApiUser {
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    connections: Vec<ApiConnection>,
}

#[derive(Deserialize)]
struct ApiConnection {
    #[serde(default)]
    emote_set_id: Option<String>,
}

impl ApiUser {
    fn name(&self) -> Option<String> {
        self.display_name.clone().or_else(|| self.username.clone())
    }
}

// ------------------------------------------------------------ what we show

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Emote {
    pub id: String,
    pub shortcode: String,
    pub animated: bool,
    /// 7TV "zero-width" emotes sit on top of the one before. Matrix can't do
    /// that, so they import as ordinary emoji.
    pub overlay: bool,
    /// Small picture for the preview grid.
    pub preview_url: String,
    /// The file that gets imported.
    pub file_url: String,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub size: u64,
    /// Already in your pack (imported before).
    pub already_added: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    /// "emote" | "set"
    pub kind: &'static str,
    pub title: String,
    pub by: Option<String>,
    pub emotes: Vec<Emote>,
}

enum Target {
    Emote(String),
    Set(String),
    User(String),
}

/// `https://7tv.app/emotes/<id>`, `/emote-sets/<id>`, `/users/<id>` (also
/// old.7tv.app and the 7tv.io API), or a bare emote ID.
fn parse(input: &str) -> Result<Target, String> {
    let input = input.trim();
    let valid_id = |id: &str| (10..=40).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric());
    if valid_id(input) {
        return Ok(Target::Emote(input.to_owned()));
    }
    let with_scheme = if input.contains("://") { input.to_owned() } else { format!("https://{input}") };
    let url = url::Url::parse(&with_scheme).map_err(|_| "That isn't a 7TV link.".to_owned())?;
    let host = url.host_str().unwrap_or("");
    if !(host == "7tv.app" || host.ends_with(".7tv.app") || host == "7tv.io" || host.ends_with(".7tv.io")) {
        return Err("That isn't a 7TV link. Paste a link from 7tv.app.".into());
    }
    let parts: Vec<&str> = url.path_segments().map(|s| s.filter(|p| !p.is_empty()).collect()).unwrap_or_default();
    // find "<kind>/<id>" anywhere in the path (skips /v3/ in API links)
    for pair in parts.windows(2) {
        let (kind, id) = (pair[0], pair[1]);
        if !valid_id(id) {
            continue;
        }
        match kind {
            "emotes" => return Ok(Target::Emote(id.to_owned())),
            "emote-sets" => return Ok(Target::Set(id.to_owned())),
            "users" => return Ok(Target::User(id.to_owned())),
            _ => {}
        }
    }
    Err("Paste a link to a 7TV emote, emote set or user.".into())
}

async fn get<T: for<'de> Deserialize<'de>>(path: &str, what: &str) -> Result<T, String> {
    let response = HTTP
        .get(format!("{API}/{path}"))
        .send()
        .await
        .map_err(|e| format!("Couldn't reach 7TV: {e}"))?;
    match response.status().as_u16() {
        200..=299 => {}
        404 | 400 => return Err(format!("7TV doesn't have that {what}.")),
        429 => return Err("7TV is rate limiting us. Try again in a minute.".into()),
        code => return Err(format!("7TV answered with an error ({code}).")),
    }
    let bytes = response.bytes().await.map_err(|e| format!("Couldn't read 7TV's answer: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("7TV sent something unexpected: {e}"))
}

/// The file to import: 64px (2x), which is sharp at emoji size on high-DPI
/// screens and small. Animated: WebP (GIF if there's none); static: PNG,
/// which every client shows.
fn pick_file(host: &ApiHost, animated: bool) -> Option<&ApiFile> {
    let order: &[&str] = if animated { &["WEBP", "GIF", "AVIF"] } else { &["PNG", "WEBP", "AVIF"] };
    for scale in ["2x", "1x", "3x", "4x"] {
        for format in order {
            if let Some(f) = host
                .files
                .iter()
                .find(|f| f.format.eq_ignore_ascii_case(format) && f.name.starts_with(&format!("{scale}.")))
            {
                return Some(f);
            }
        }
    }
    host.files.first()
}

fn mime_of(format: &str) -> &'static str {
    match format.to_ascii_uppercase().as_str() {
        "PNG" => "image/png",
        "GIF" => "image/gif",
        "AVIF" => "image/avif",
        _ => "image/webp",
    }
}

fn file_url(host: &ApiHost, name: &str) -> String {
    let base = if host.url.starts_with("//") { format!("https:{}", host.url) } else { host.url.clone() };
    format!("{}/{}", base.trim_end_matches('/'), name)
}

/// `name` is the name to use (a set's own name for the emote).
fn to_emote(e: &ApiEmote, name: &str, set_flags: u64, have: &HashSet<String>) -> Option<Emote> {
    let host = e.host.as_ref()?;
    let file = pick_file(host, e.animated)?;
    // static 2x WebP is the lightest preview; animated previews move, as they will in chat
    let preview = host
        .files
        .iter()
        .find(|f| f.name == "1x.webp")
        .or(Some(file))
        .map(|f| file_url(host, &f.name))?;
    Some(Emote {
        id: e.id.clone(),
        shortcode: emoji::clean_shortcode(name),
        animated: e.animated,
        // emote flag 1<<8 and set-entry flag 1<<0 both mean zero-width
        overlay: e.flags & (1 << 8) != 0 || set_flags & 1 != 0,
        preview_url: preview,
        file_url: file_url(host, &file.name),
        mime: mime_of(&file.format).into(),
        width: file.width,
        height: file.height,
        size: file.size,
        already_added: have.contains(&source_of(&e.id)),
    })
}

fn source_of(id: &str) -> String {
    format!("7tv:{id}")
}

pub async fn preview(client: &Client, link: &str) -> Result<Preview, String> {
    let target = parse(link)?;
    let have = emoji::imported_sources(client).await;
    let set_id = match target {
        Target::Emote(id) => {
            let e: ApiEmote = get(&format!("emotes/{id}"), "emote").await?;
            let emote = to_emote(&e, &e.name, 0, &have).ok_or("7TV has no image for that emote.")?;
            return Ok(Preview {
                kind: "emote",
                title: e.name.clone(),
                by: e.owner.as_ref().and_then(ApiUser::name),
                emotes: vec![emote],
            });
        }
        Target::Set(id) => id,
        Target::User(id) => {
            let user: ApiUser = get(&format!("users/{id}"), "user").await?;
            user.connections
                .iter()
                .find_map(|c| c.emote_set_id.clone())
                .ok_or("That 7TV user has no emote set.")?
        }
    };
    let set: ApiSet = get(&format!("emote-sets/{set_id}"), "emote set").await?;
    let emotes: Vec<Emote> = set
        .emotes
        .unwrap_or_default()
        .iter()
        .filter_map(|se| to_emote(se.data.as_ref()?, &se.name, se.flags, &have))
        .collect();
    if emotes.is_empty() {
        return Err("That emote set is empty.".into());
    }
    Ok(Preview { kind: "set", title: set.name, by: set.owner.as_ref().and_then(ApiUser::name), emotes })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub added: usize,
    /// Shortcodes that couldn't be downloaded or uploaded.
    pub failed: Vec<String>,
}

/// Download each emote from 7TV, upload it to your homeserver, then add them
/// all to your pack in one write. `progress(done, total)` after each upload.
pub async fn import(
    client: &Client,
    emotes: Vec<Emote>,
    progress: impl Fn(usize, usize),
) -> Result<ImportResult, String> {
    let total = emotes.len();
    let mut done = 0;
    let mut ready = Vec::new();
    let mut failed = Vec::new();

    let mut uploads = stream::iter(emotes)
        .map(|e| async move {
            let result = upload(client, &e).await;
            (e, result)
        })
        .buffered(PARALLEL); // keeps the set's order
    while let Some((e, result)) = uploads.next().await {
        done += 1;
        progress(done, total);
        match result {
            Ok(image) => ready.push((e.shortcode.clone(), image)),
            Err(err) => {
                eprintln!("[7tv] import of :{}: failed: {err}", e.shortcode);
                failed.push(e.shortcode);
            }
        }
    }
    let added = if ready.is_empty() { 0 } else { emoji::add_many(client, ready).await?.len() };
    Ok(ImportResult { added, failed })
}

async fn upload(client: &Client, e: &Emote) -> Result<emoji::NewImage, String> {
    // only ever fetch from 7TV's CDN, whatever the request said
    let url = url::Url::parse(&e.file_url).map_err(|e| e.to_string())?;
    if url.scheme() != "https" || url.host_str() != Some(CDN_HOST) {
        return Err(format!("not a 7TV image: {url}"));
    }
    let bytes = fetch(url.as_str()).await?;
    let mime: mime::Mime = e.mime.parse().map_err(|_| "bad image type".to_owned())?;
    let size = bytes.len();
    let uploaded = client.media().upload(&mime, bytes, None).await.map_err(|e| e.to_string())?;
    Ok(emoji::NewImage {
        sticker_pack: None,
        emoji_pack: None,
        mxc: uploaded.content_uri.to_string(),
        mime: e.mime.clone(),
        size,
        width: Some(e.width).filter(|w| *w > 0),
        height: Some(e.height).filter(|h| *h > 0),
        source: Some(source_of(&e.id)),
    })
}

/// Download with one retry, since a big set makes a lot of requests.
async fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let mut last = String::new();
    for attempt in 0..2 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
        match HTTP.get(url).send().await.and_then(|r| r.error_for_status()) {
            Ok(r) => match r.bytes().await {
                Ok(b) => return Ok(b.to_vec()),
                Err(e) => last = e.to_string(),
            },
            Err(e) => last = e.to_string(),
        }
    }
    Err(last)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_links() {
        assert!(matches!(parse("https://7tv.app/emotes/01F6NACCD80006SZ7ZW5FMWKWK"), Ok(Target::Emote(id)) if id == "01F6NACCD80006SZ7ZW5FMWKWK"));
        assert!(matches!(parse("7tv.app/emote-sets/01JXTWQGTAETQR303G74VQBTXJ"), Ok(Target::Set(_))));
        assert!(matches!(parse("https://old.7tv.app/users/01F6GWABR80004XXYV3V0YKDSG"), Ok(Target::User(_))));
        assert!(matches!(parse("https://7tv.io/v3/emotes/01F6NACCD80006SZ7ZW5FMWKWK"), Ok(Target::Emote(_))));
        assert!(matches!(parse("01F6NACCD80006SZ7ZW5FMWKWK"), Ok(Target::Emote(_))));
        assert!(parse("https://example.com/emotes/01F6NACCD80006SZ7ZW5FMWKWK").is_err());
        assert!(parse("https://7tv.app/").is_err());
    }
}
