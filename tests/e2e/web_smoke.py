"""Run against npm run preview:web after npm run build:web."""
import os
import shutil
from urllib.parse import urlparse
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

# Run VERIFY_STATUS=1 with dev:web to simulate delayed SDK events on a real client.
verify_status = bool(os.getenv("VERIFY_STATUS"))
host = "http://localhost:1421/" if verify_status else "http://localhost:4173/"
me = "@alice:example.test"
rid = "!room:example.test"
encrypted=bool(os.getenv("ENCRYPTED"))
search = bool(os.getenv("SEARCH"))
links = bool(os.getenv("LINKS"))
urls = ["https://x.com/example/status/123?s=46", "https://www.instagram.com/reel/example/?igsh=abc&next=1"]
sent = []
if os.getenv("STICKERS"):
    import stickers
    if os.getenv("EMOJIS"):
        stickers.account["images"].update({"Smilers":{"url":"mxc://example.test/local"},
            "itsOK":{"url":"mxc://example.test/ok"}, "Smoge":{"url":"mxc://example.test/different"}})
voice = bool(os.getenv("VOICE"))
voice_uploads = []
emojis = bool(os.getenv("EMOJIS"))
avatars = bool(os.getenv("AVATARS"))
peer = "@bob:example.test"
downloads = []
reliability = bool(os.getenv("RELIABILITY"))
history_requests = []
pending_logout = []
pending_sync = []
def event(kind, content, state=None):
    result = dict(type=kind, event_id="$"+kind, sender=me, origin_server_ts=1700000000000, content=content)
    if state is not None:
        result["state_key"] = state
    return result

def matrix(route):
    req = route.request
    path = urlparse(req.url).path
    data = {}
    status = 200
    if os.getenv("STICKERS") and stickers.mock(route) is not False:
        return
    if voice and path.endswith("/upload") and "/media/" in path:
        voice_uploads.append((req.headers.get("content-type"), req.post_data_buffer))
        return route.fulfill(json={"content_uri":"mxc://example.test/note"},
                             headers={"Access-Control-Allow-Origin":"*"})
    if links and req.url in urls:
        return route.fulfill(content_type="text/html", body="Mock destination")
    if (avatars or emojis or reliability) and "/media/download/" in path:
        assert req.headers.get("authorization") == "Bearer fake-secret"
        downloads.append(path.split("/")[-1])
        if downloads[-1] == "photo" and downloads.count("photo") == 1:
            return route.fulfill(status=503, json={"errcode":"M_UNKNOWN"},
                                 headers={"Access-Control-Allow-Origin":"*"})
        if downloads[-1] == "updated" and downloads.count("updated") == 1:
            return route.fulfill(status=404, json={"errcode":"M_NOT_FOUND"},
                                 headers={"Access-Control-Allow-Origin":"*"})
        return route.fulfill(body=Path("app-icon.png").read_bytes(),content_type="image/png",
                             headers={"Access-Control-Allow-Origin":"*"})
    if reliability and path.endswith("/logout"):
        # A homeserver may never answer. Local cleanup must still finish.
        pending_logout.append(route)
        return
    if emojis and path.endswith("/im.ponies.user_emotes"):
        data = {"images":{"Smilers":{"url":"mxc://example.test/local"}, "itsOK":{"url":"mxc://example.test/ok"},
                          "Smoge":{"url":"mxc://example.test/different"}}}
    elif path.endswith("/login"):
        data = dict(user_id=me, access_token="fake-secret", device_id="TEST")
    elif path.endswith("/versions"):
        data = {"versions":["v1.11","v1.12"]}
    elif path.endswith("/voip/turnServer"):
        data={"uris":[],"ttl":3600}
    elif path.endswith("/sync"):
        if "since=" in req.url:
            if avatars and "since=one" in req.url and not pending_sync:
                pending_sync.append(route)
                return
            return route.abort()
        state = [event("m.room.create",{"creator":me},""),event("m.room.member",{"membership":"join"},me),
                 event("m.room.name",{"name":"Test chat"},"")]
        if encrypted:
            state.append(event("m.room.encryption",{"algorithm":"m.megolm.v1.aes-sha2"},""))
        message = event("m.room.message",{"msgtype":"m.text","body":"Hello from Matrix","format":"org.matrix.custom.html","formatted_body":"<b>untrusted</b>"})
        data = {"next_batch":"one","rooms":{"join":{rid:{"state":{"events":state},"timeline":{"events":[message],"limited":False}}}}}
        if search and not reliability:
            data["rooms"]["join"][rid]["timeline"]["events"].extend(
                dict(event("m.room.message", {"msgtype":"m.text","body":f"Later message {i}"}),
                     event_id=f"$later{i}", origin_server_ts=1700000000001+i) for i in range(60))
        if links:
            data["rooms"]["join"][rid]["timeline"]["events"].append(dict(event("m.room.message", {
                "msgtype":"m.text", "body":f"{urls[0]}\nSee ({urls[1]}). javascript:alert(1) <img src=x>",
                "format":"org.matrix.custom.html", "formatted_body":'<a href="https://wrong.invalid">fake</a>'
            }), event_id="$links"))
        if reliability:
            timeline = data["rooms"]["join"][rid]["timeline"]
            timeline["prev_batch"] = "history"
            timeline["events"].append(dict(event("m.room.message", {
                "msgtype":"m.image","body":"photo.png","url":"mxc://example.test/photo",
                "info":{"mimetype":"image/png","w":32,"h":32}}), event_id="$photo"))
        if encrypted:
            removed = dict(event("m.room.encrypted", {}), event_id="$removed", sender=peer,
                           unsigned={"redacted_because": event("m.room.redaction", {})})
            data["rooms"]["join"][rid]["timeline"]["events"].insert(0, removed)
        if avatars:
            state[1]["content"]["avatar_url"] = "mxc://example.test/alice"
            state.append(dict(event("m.room.member", {"membership":"join","avatar_url":"mxc://example.test/bob"},peer),
                              sender=peer,event_id="$bob"))
            data["account_data"] = {"events":[{"type":"m.direct","content":{peer:[rid]}}]}
        if emojis:
            uri = "mxc://example.test/remote"
            html = (f'<img data-mx-emoticon src="{uri}" alt="" title="Smoge" onerror="throw 1">'
                    '<img data-mx-emoticon src="https://external.invalid/pixel" alt=":bad:">')
            custom = dict(event("m.room.message", {"msgtype":"m.text","body":"hi :Smoge: :bad:",
                          "format":"org.matrix.custom.html","formatted_body":html}), sender=peer,event_id="$emoji")
            reaction = event("m.reaction", {"m.relates_to":{"rel_type":"m.annotation","event_id":"$emoji","key":uri}})
            plain = dict(event("m.room.message", {"msgtype":"m.text","body":"looks good :itsOK: :unknown:"}),
                         sender=peer,event_id="$plain")
            data["rooms"]["join"][rid]["timeline"]["events"].extend([custom,reaction,plain])
    elif "/send/m.room." in path or "/send/m.sticker/" in path:
        assert ("/send/m.room.encrypted/" in path)==encrypted
        sent.append(req.post_data_json)
        data = {"event_id":"$sent"}
    elif "/members" in path:
        data = {"chunk":[event("m.room.member",{"membership":"join"},me)]}
    elif "/keys/claim" in path:
        data = {"one_time_keys":{}}
    elif "/keys/upload" in path:
        data = {"one_time_key_counts":{"signed_curve25519":50}}
    elif "/keys/query" in path:
        data = {"device_keys":{}}
    elif "/profile/" in path:
        data = {"displayname":"Alice"}
    elif "/messages" in path:
        history_requests.append(path)
        if reliability and len(history_requests) == 1:
            status, data = 403, {"errcode":"M_FORBIDDEN","error":"History unavailable"}
        elif search and reliability:
            n = len(history_requests)
            old = dict(event("m.room.message", {"msgtype":"m.text","body":f"Archived conversation {n}"}),
                       event_id=f"$archived{n}", room_id=rid, origin_server_ts=1600000000000-n)
            data = {"chunk":[old]}
            if n < 5:
                data["end"] = f"page{n}"
        else:
            data = {"chunk":[]}
    elif path.endswith("/filter"):
        data = {"filter_id":"1"}
    elif "/pushrules" in path:
        data = {"global":{"override":[],"room":[],"sender":[],"content":[],"underride":[]}}
    elif "/read_markers" not in path and "/receipt/" not in path and "/typing/" not in path:
        status = 404
        data = {"errcode":"M_NOT_FOUND","error":"Not found"}
    route.fulfill(status=status,json=data,headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*"})
with sync_playwright() as pw:
    browser = pw.firefox.launch() if os.getenv("FIREFOX") else pw.chromium.launch(
        executable_path=shutil.which("chromium"),
        args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] if voice else [])
    context = browser.new_context(service_workers="block")
    context.route("https://**/*",matrix)
    csp = Path("dist-web/_headers").read_text().split("Content-Security-Policy: ")[1].splitlines()[0]
    def headers(route):
        response=route.fetch()
        route.fulfill(response=response,headers={**response.headers,"content-security-policy":csp})
    if not verify_status:
        context.route(host,headers)
    page = context.new_page()
    if emojis:
        page.add_init_script("""localStorage.setItem("hyper.favouriteReactions", JSON.stringify([
            {key:"mxc://example.test/local", shortcode:"Smilers", url:"blob:https://expired.invalid/old"},
            {key:"mxc://example.test/other", shortcode:"Other", url:"media://localhost/p/example.test/other"},
            {key:"❤️"}, {key:"👍"}
        ]))""")
    page.set_default_timeout(20000)
    failures=[]
    page.on("pageerror",lambda e: failures.append(str(e)))
    page.on("console",lambda m: failures.append(m.text[:180]) if "Content Security Policy" in m.text else None)
    page.goto(host)
    page.locator(".login-card input").first.fill("example.test")
    page.locator('form input').first.fill("alice")
    page.locator('[type=password]').fill("fake-password")
    page.locator('[type=submit]').click()
    try:
        page.get_by_text("Test chat",exact=True).first.click()
        page.get_by_text("Hello from Matrix",exact=True).first.wait_for()
        assert page.get_by_text("untrusted").count()==0
        if links:
            anchors = page.locator(".msg .body a")
            assert anchors.all_text_contents() == urls, anchors.all_text_contents()
            assert not page.locator('.msg .body img[src="x"]').count()
            for i, url in enumerate(urls):
                with context.expect_page(timeout=5000) as opened:
                    anchors.nth(i).click()
                popup = opened.value
                popup.wait_for_url(url)
                assert popup.evaluate("window.opener === null")
                popup.close()
            print("Chat links opened safely in separate tabs")
        if reliability:
            page.wait_for_function("""() => document.querySelector('img[alt="photo.png"]')?.naturalWidth > 0""",timeout=6500)
            assert downloads.count("photo") == 2, downloads
            assert len(history_requests) == 1, history_requests
            if search:
                page.locator("[data-search-toggle]").click()
                page.get_by_role("searchbox", name="Search this chat").fill("Archived")
                page.get_by_text("Search older messages", exact=True).click()
                page.locator(".search-progress.active .sync-spinner").wait_for(timeout=3000)
                expect(page.locator(".search-hit")).to_have_count(4, timeout=10000)
                for n in [5, 2]:
                    label = f"Archived conversation {n}"
                    page.locator(".search-hit").filter(has_text=label).click()
                    expect(page.locator(".msg.flash")).to_contain_text(label)
                    expect(page.locator(".search-hit[aria-current=true]")).to_contain_text(label)
                page.get_by_label("Close search").click()
                page.locator(".chat-search").wait_for(state="detached")
            else:
                page.get_by_text("Load older messages", exact=True).click()
            page.get_by_text("This is the start of your conversation.", exact=True).wait_for()
            assert len(history_requests) == (5 if search else 2), history_requests
        deleted = page.locator(".msg.deleted").get_by_text("Message deleted",exact=True)
        if encrypted:
            deleted.first.wait_for(timeout=8000)
        if search:
            toggle_search = page.get_by_role("button", name="Search messages", exact=True)
            toggle_search.click()
            panel = page.locator(".chat-search")
            field = panel.get_by_role("searchbox")
            field.fill("message deleted" if encrypted else "[.*")
            panel.get_by_text("No matches", exact=False).wait_for(timeout=3000)
            field.fill("mAtRiX")
            hit = panel.locator(".search-hit")
            assert hit.locator("mark").inner_text(timeout=3000) == "Matrix"
            hit.click()
            expect(field).to_have_value("mAtRiX")
            flash = page.locator(".msg.flash").filter(has_text="Hello from Matrix")
            flash.wait_for(timeout=3000)
            assert flash.locator(".body").evaluate("el => getComputedStyle(el).animationDuration") == "2.5s"
            assert flash.bounding_box()["x"] + flash.bounding_box()["width"] <= panel.bounding_box()["x"] + 1
            if not reliability:
                jump = page.get_by_role("button", name="Jump to latest")
                jump.click(timeout=5000)
                expect(jump).to_be_hidden()
                expect(field).to_have_value("mAtRiX")
                expect(page.locator(".timeline .msg").last).to_be_in_viewport()
            field.fill("Hello from")
            field.press("Enter")
            expect(panel.locator(".search-hit[aria-current=true]")).to_be_visible()
            page.keyboard.press("Escape")
            panel.wait_for(state="detached", timeout=3000)
            toggle_search.click()
            page.evaluate("""() => {
                const toggle = document.querySelector('[data-search-toggle]');
                toggle.click();
                toggle.click();
            }""")
            page.wait_for_timeout(500)
            assert field.is_visible()
            page.locator("[data-media-toggle]").click()
            panel.wait_for(state="detached", timeout=3000)
            page.locator("[data-media-toggle]").click()
            print("Search filtering, jump, Escape, rapid reopen and Media switch passed")
        if avatars:
            toggle = page.locator("[data-room-settings-toggle]").first
            toggle.click()
            page.wait_for_function("""() => {
                const members = [...document.querySelectorAll('.room-member .avatar img')];
                const card = document.querySelector('.room-settings-card .avatar img');
                return members.length === 2 && members.every(img => img.naturalWidth > 0)
                    && card?.naturalWidth > 0 && members.some(img => img.src === card.src)
                    && members[0].src !== members[1].src;
            }""")
            assert sorted(d for d in downloads if d in ("alice", "bob")) == ["alice", "bob"], downloads
            toggle.click()
            header = page.locator(".room-header .avatar img").first
            original = header.get_attribute("src")
            assert pending_sync
            member = dict(event("m.room.member", {"membership":"join","avatar_url":"mxc://example.test/updated"},peer),
                          sender=peer,event_id="$newAvatar")
            deletion = dict(event("m.room.redaction", {"redacts":"$m.room.message"}), redacts="$m.room.message")
            pending_sync[0].fulfill(json={"next_batch":"two","rooms":{"join":{rid:{
                "timeline":{"events":[member,deletion],"limited":False}}}}},
                headers={"Access-Control-Allow-Origin":"*"})
            deleted.nth(1 if encrypted else 0).wait_for(timeout=8000)
            assert not page.get_by_text("Hello from Matrix",exact=True).count()
            page.wait_for_function("""old => {
                const img = document.querySelector('.room-header .avatar img');
                return img?.naturalWidth > 0 && img.src !== old;
            }""",arg=original,timeout=8000)
            assert downloads.count("updated") == 2, downloads
            print("Live redaction and changed avatar after transient 404 passed")
        box=page.locator("textarea").first
        if emojis:
            page.wait_for_function("""() => {
                const img = document.querySelector('.msg .body img[alt=":Smoge:"]');
                const reaction = document.querySelector('.reaction img');
                return img?.naturalWidth > 0 && reaction?.naturalWidth > 0 && img.src === reaction.src
                    && img.src.startsWith('blob:') && !img.hasAttribute('onerror');
            }""",timeout=8000)
            page.wait_for_function("""() => document.querySelector('.msg .body img[alt=":itsOK:"]')?.naturalWidth > 0""")
            assert page.locator(".msg .body img").count() == 2
            page.locator(".msg .body").filter(has_text=":unknown:").click(button="right")
            page.wait_for_function("""() => {
                const icons = [...document.querySelectorAll('.quick-reaction img')];
                return icons.length === 2 && icons.every(img => img.src.startsWith('blob:') && img.naturalWidth > 0);
            }""", timeout=8000)
            assert downloads.count("local") == 1 and downloads.count("other") == 1, downloads
            page.keyboard.press("Escape")
            assert downloads.count("remote") == 1
        body = "hello back <3 :Smilers:" if emojis else "hello back"
        box.fill(body)
        with page.expect_request("**/send/m.room.*/**"):
            box.press("Enter")
        page.wait_for_timeout(250)
        if encrypted:
            assert sent and sent[0]["ciphertext"] and "hello back" not in str(sent)
        else:
            assert sent and sent[0]["body"]==body
            if emojis:
                assert sent[0]["format"] == "org.matrix.custom.html"
                html = sent[0]["formatted_body"]
                assert '&lt;3 <img data-mx-emoticon src="mxc://example.test/local"' in html, html
                assert "blob:" not in html
        if os.getenv("STICKERS"):
            stickers.exercise(page, encrypted)
        if voice:
            # A second click can arrive while the browser is opening the microphone.
            page.get_by_title("Record voice note").evaluate("""button => {
                const devices = navigator.mediaDevices;
                const open = devices.getUserMedia.bind(devices);
                window.voiceTracks = [];
                devices.getUserMedia = async constraints => {
                    const stream = await open(constraints);
                    window.voiceTracks.push(...stream.getAudioTracks());
                    return stream;
                };
                button.click();
                button.click();
            }""")
            page.get_by_title("Stop recording").wait_for()
            page.wait_for_timeout(1300)
            page.get_by_title("Stop recording").click()
            page.get_by_title("Discard voice note").wait_for()
            wave = page.locator(".voice-bar.review .voice-wave")
            def heights():
                return wave.evaluate("el => Array.from(el.children, bar => bar.style.height)")
            frozen = heights()
            page.wait_for_timeout(500)
            assert frozen and heights() == frozen, "Waveform changed after Stop"
            assert page.evaluate("voiceTracks.length === 1 && voiceTracks[0].readyState === 'ended'")
            page.get_by_title("Listen back").click()
            wave.locator(".played").first.wait_for(timeout=3000)
            assert heights() == frozen, "Playback changed the waveform shape"
            print("Stopped waveform, microphone release and playback progress passed")
            with page.expect_request("**/send/m.room.*/**", timeout=10000):
                page.get_by_title("Send voice note").click()
            page.get_by_title("Record voice note").wait_for()
            mime, audio = voice_uploads[-1]
            note = sent[-1]
            if encrypted:
                assert "ciphertext" in note and not audio.startswith(b"OggS")
            else:
                assert mime == "audio/ogg" and audio.startswith(b"OggS") and b"OpusHead" in audio
                assert note["msgtype"] == "m.audio" and note["body"].endswith(".ogg")
                assert note["org.matrix.msc3245.voice"] == {}
                details = note["org.matrix.msc1767.audio"]
                assert 0 < details["duration"] == note["info"]["duration"]
                assert note["info"]["mimetype"] == mime and note["info"]["size"] == len(audio)
                assert 0 < len(details["waveform"]) <= 120 and all(0 <= x <= 1024 for x in details["waveform"])
                if os.getenv("VOICE_OUTPUT"):
                    Path(os.environ["VOICE_OUTPUT"]).write_bytes(audio)
            print("Voice note upload passed")
        if os.getenv("APPEARANCE"):
            page.locator('[title="Settings"]').first.click()
            page.get_by_text("Appearance", exact=True).first.click()
            preview = page.locator(".message-preview .msg")
            preview.first.wait_for()
            assert preview.count() == 3
            def metrics(row):
                return row.evaluate("""el => {
                    const style = getComputedStyle(el);
                    return [getComputedStyle(el.querySelector('.body')).fontSize,
                            parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)];
                }""")
            assert metrics(preview.first) == ["14px", 2]
            font = page.get_by_role("slider", name="Font size")
            spacing = page.get_by_role("slider", name="Vertical spacing")
            font.press("End")
            assert metrics(preview.first) == ["22px", 2]
            spacing.press("End")
            assert metrics(preview.last) == ["22px", 16]
            page.locator('[title="Close settings (Esc)"]').first.click()
            assert metrics(page.locator(".timeline .msg").first) == ["22px", 16]
        box.fill("draft stays local")
        page.wait_for_timeout(600)
        assert "fake-secret" not in page.evaluate("JSON.stringify(localStorage)")
        page.reload()
        page.get_by_text("Test chat",exact=True).first.wait_for()
        page.get_by_text("Test chat",exact=True).first.click()
        expect(page.locator("textarea").first).to_have_value("draft stays local", timeout=20000)
        other = context.new_page()
        other.goto(host)
        other.get_by_text("Hyper is open in another tab",exact=False).first.wait_for()
        other.close()
        page.locator('[title="Settings"]').first.click()
        if os.getenv("APPEARANCE"):
            page.get_by_text("Appearance", exact=True).first.click()
            assert metrics(preview.first) == ["22px", 16]
            page.get_by_role("button", name="Reset message appearance").click()
            assert metrics(preview.first) == ["14px", 2]
            page.get_by_text("Account", exact=True).first.click()
            print("Message preview, sliders, saved chat appearance and reset passed")
        if verify_status:
            page.get_by_text("Security", exact=True).first.click()
            page.evaluate("""async () => {
                // Vite may append a hot-reload timestamp. Use the running module instance.
                window.webModule = name => import(performance.getEntriesByType("resource")
                    .find(entry => new URL(entry.name).pathname === "/src/platform/web/"+name+".ts").name);
                const {client} = await window.webModule("session");
                const c = client(), crypto = c.getCrypto();
                crypto.isSecretStorageReady = async () => false;
                c.secretStorage.getDefaultKeyId = async () => "existing-key";
                crypto.getKeyBackupInfo = async () => null;
                c.emit("crypto.keyBackupStatus", false);
            }""")
            page.get_by_text("No message backup", exact=True).wait_for()
            assert not page.get_by_text("Set up Security Key", exact=True).count()
            page.evaluate("""async () => {
                const {client} = await window.webModule("session");
                const c = client(), crypto = c.getCrypto();
                crypto.getKeyBackupInfo = async () => ({version: "1"});
                crypto.isKeyBackupTrusted = async () => ({matchesDecryptionKey:false});
                crypto.getDeviceVerificationStatus = async () => ({crossSigningVerified:false});
                c.emit("crypto.keyBackupStatus", true);
            }""")
            banner = page.get_by_text("This device isn't verified", exact=True)
            banner.wait_for()
            page.get_by_text("Not verified", exact=True).wait_for()
            page.evaluate("""async () => {
                const {client} = await window.webModule("session");
                const c = client();
                c.getCrypto().getDeviceVerificationStatus = async () => ({crossSigningVerified:true});
                const {watch} = await window.webModule("security");
                watch({otherUserId:c.getUserId(), initiatedByMe:true, phase:6, on(){}});
            }""")
            banner.wait_for(state="detached")
            page.get_by_text("Verified", exact=True).first.wait_for()
            page.get_by_text("Unlock backup", exact=True).wait_for()
            page.evaluate("""async () => {
                const {client} = await window.webModule("session");
                const c = client();
                c.getCrypto().isKeyBackupTrusted = async () => ({matchesDecryptionKey:true});
                c.emit("crypto.keyBackupDecryptionKeyCached", "1");
            }""")
            page.get_by_text("Unlock backup", exact=True).wait_for(state="detached")
            page.get_by_text("On", exact=True).first.wait_for()
            print("Verification followed by delayed backup key passed")
            page.get_by_text("Account", exact=True).first.click()
        page.get_by_text("Sign out",exact=True).first.click()
        page.locator("button.danger").filter(has_text="Sign out").first.click()
        page.wait_for_selector(".login-card")
        page.reload()
        page.wait_for_selector(".login-card")
        page.wait_for_timeout(300)
        if reliability:
            assert pending_logout
            for route in pending_logout:
                route.abort()
            remaining = page.evaluate("""async () => {
                const db = await new Promise((resolve,reject) => {
                    const req = indexedDB.open("hyper-web");
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => reject(req.error);
                });
                const keys = await new Promise((resolve,reject) => {
                    const req = db.transaction("data").objectStore("data").getAllKeys();
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => reject(req.error);
                });
                db.close();
                return keys;
            }""")
            assert remaining == [], remaining
        assert not failures,failures
        print("Browser login, WASM, sync, message, draft, session restore, tab lock, logout passed", "encrypted" if encrypted else "plain")
    except Exception:
        print(page.locator("body").inner_text()[:270], failures[:2])
        raise
    finally:
        browser.close()
