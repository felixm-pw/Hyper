"""Run against preview:web. Exercise the production bundle without real credentials."""
import shutil
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

issuer = "https://auth.example.test"
metadata = {
    "issuer": issuer,
    "authorization_endpoint": issuer + "/authorize",
    "token_endpoint": issuer + "/token",
    "revocation_endpoint": issuer + "/revoke",
    "registration_endpoint": issuer + "/register",
    "grant_types_supported": ["authorization_code", "refresh_token"],
    "response_modes_supported": ["query", "fragment"],
    "response_types_supported": ["code"],
    "code_challenge_methods_supported": ["S256"],
}


def check(browser, host, registration, sso, expected):
    context = browser.new_context(service_workers="block")
    registrations = []

    def handle(route):
        req = route.request
        url = urlparse(req.url)
        if url.hostname == "hyper.test":
            file = Path("dist-web") / (url.path.lstrip("/") or "index.html")
            return route.fulfill(path=file) if file.is_file() else route.abort()
        if url.hostname == "localhost":
            return route.continue_()
        headers = {"Access-Control-Allow-Origin": "*"}
        if url.path.endswith("/auth_metadata"):
            return route.fulfill(json=metadata, headers=headers)
        if url.path == "/register":
            registrations.append(req.post_data_json)
            return route.fulfill(status=registration, json={"client_id": "test"}, headers=headers)
        if url.path.endswith("/login"):
            flows = [{"type": "m.login.sso"}] if sso else []
            return route.fulfill(json={"flows": flows}, headers=headers)
        if url.path.endswith(("/redirect", "/authorize")):
            return route.fulfill(body="Provider sign-in", content_type="text/html")
        route.fulfill(json={}, headers=headers)

    context.route("**/*", handle)
    page = context.new_page()
    page.set_default_timeout(6000)
    page.goto(host)
    page.locator(".login-card input").first.fill("example.test")
    page.locator(".login-main").click()
    if expected == "https":
        page.get_by_text("needs HTTPS", exact=False).wait_for()
    else:
        page.get_by_text("Provider sign-in").wait_for()
        params = parse_qs(urlparse(page.url).query)
        if expected == "oauth":
            assert params["redirect_uri"] == [host]
            assert params["code_challenge_method"] == ["S256"]
            assert params["state"] and params["code_challenge"]
        else:
            assert params["redirectUrl"][0].startswith(host + "?state=")
    assert len(registrations) == int(host.startswith("https:"))
    print(host, expected, "passed")
    context.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    check(browser, "http://localhost:4173/", 400, True, "sso")
    check(browser, "http://localhost:4173/", 400, False, "https")
    check(browser, "https://hyper.test/", 400, True, "sso")
    check(browser, "https://hyper.test/", 201, True, "oauth")
    browser.close()
