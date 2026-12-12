//! OAuth 2.0 login (Matrix "next-gen auth" / MAS), used by matrix.org.
//!
//! Flow (RFC 8252, native app): bind a loopback port, dynamically register
//! Hyper with the homeserver's auth service using that redirect URI, open
//! the system browser, wait for the redirect, then hand the query to the SDK.

use std::time::Duration;

use anyhow::{anyhow, Context};
use matrix_sdk::{
    authentication::oauth::registration::{ApplicationType, ClientMetadata, Localized, OAuthGrantType},
    ruma::serde::Raw,
    utils::UrlOrQuery,
    Client,
};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use url::Url;

/// Shown on the consent screen. Must be an https URL.
/// TODO: replace with your real project page (e.g. your GitHub repo).
const CLIENT_URI: &str = "https://example.org/hyper";

const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

fn client_metadata(redirect: &Url) -> anyhow::Result<Raw<ClientMetadata>> {
    let mut metadata = ClientMetadata::new(
        ApplicationType::Native,
        vec![
            OAuthGrantType::AuthorizationCode { redirect_uris: vec![redirect.clone()] },
            OAuthGrantType::DeviceCode,
        ],
        Localized::new(Url::parse(CLIENT_URI)?, []),
    );
    metadata.client_name = Some(Localized::new("Hyper".to_owned(), []));
    Ok(Raw::new(&metadata)?)
}

pub async fn login(app: &AppHandle, client: &Client) -> anyhow::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let redirect = Url::parse(&format!("http://127.0.0.1:{port}/"))?;

    let oauth = client.oauth();
    let auth = oauth
        .login(redirect.clone(), None, Some(client_metadata(&redirect)?.into()), None)
        .build()
        .await
        .context("this server doesn't support OAuth login; use password instead")?;

    app.opener()
        .open_url(auth.url.as_str(), None::<&str>)
        .map_err(|e| anyhow!("couldn't open browser: {e}"))?;

    let query = tokio::time::timeout(LOGIN_TIMEOUT, wait_for_redirect(listener))
        .await
        .map_err(|_| anyhow!("timed out waiting for browser sign-in"))??;

    oauth.finish_login(UrlOrQuery::Query(query)).await?;
    Ok(())
}

/// Minimal one-shot HTTP server: returns the query string of the first
/// request that has one, and replies with a "you can close this tab" page.
async fn wait_for_redirect(listener: TcpListener) -> anyhow::Result<String> {
    loop {
        let (mut sock, _) = listener.accept().await?;
        let mut buf = vec![0u8; 16 * 1024];
        let n = sock.read(&mut buf).await?;
        let request = String::from_utf8_lossy(&buf[..n]);
        let target = request
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .unwrap_or("");

        if let Some((_, query)) = target.split_once('?') {
            let body = "<!doctype html><html><body style=\"font-family:system-ui;padding:3em\">\
                <h2>Signed in to Hyper</h2><p>You can close this tab now.</p></body></html>";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
            return Ok(query.to_owned());
        }
        // favicon.ico and friends
        let _ = sock
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
    }
}
