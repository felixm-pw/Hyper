"""Sticker fixtures for web_smoke.py. No third-party network or real pack keys."""
import io
import zipfile
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect

pack_id = "ab" * 16
key = "12" * 32
share = f"https://signal.art/addstickers/#pack_id={pack_id}&pack_key={key}"
image = Path("app-icon.png").read_bytes()
account = {"images":{"Wave":{"url":"mxc://example.test/original","usage":["emoticon"]}}, "other":"preserve"}
uploads = []
headers = {"Access-Control-Allow-Origin":"*"}
github_requests = []


def seal(data):
    from cryptography.hazmat.primitives import hashes, hmac, padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    material = HKDF(hashes.SHA256(), 64, bytes(32), b"Sticker Pack").derive(bytes.fromhex(key))
    iv = bytes(range(16))
    pad = padding.PKCS7(128).padder()
    cipher = Cipher(algorithms.AES(material[:32]), modes.CBC(iv)).encryptor()
    body = iv + cipher.update(pad.update(data) + pad.finalize()) + cipher.finalize()
    mac = hmac.HMAC(material[32:], hashes.SHA256())
    mac.update(body)
    return body + mac.finalize()


def mock(route):
    req = route.request
    url = urlparse(req.url)
    if url.hostname == "example.test":
        if url.path.endswith("/im.ponies.user_emotes"):
            if req.method == "PUT":
                account.update(req.post_data_json)
            return route.fulfill(json=account,headers=headers)
        if url.path.endswith("/upload") and "/media/" in url.path:
            uploads.append(req.post_data_buffer)
            return route.fulfill(json={"content_uri":f"mxc://example.test/new{len(uploads)}"},headers=headers)
        if "/media/download/" in url.path and url.path.split("/")[-1] in ("original","new1"):
            return route.fulfill(body=image,content_type="image/png",headers=headers)
        return False
    assert "authorization" not in req.headers and key not in req.url
    if url.hostname == "api.signalstickers.org":
        return route.fulfill(json=[{"meta":{"id":pack_id,"key":key}}],headers=headers)
    if url.hostname == "api.github.com":
        return route.fulfill(json=[{"type":"file","name":"笑.png","size":len(image)}],headers=headers)
    if url.hostname == "raw.githubusercontent.com":
        github_requests.append(url.path)
        if len(github_requests) == 1:
            return route.fulfill(status=503,headers=headers)
        return route.fulfill(body=image,headers=headers)
    if url.hostname == "cdn-ca.signal.org":
        return route.fulfill(status=404,headers=headers)
    if url.hostname == "cdn.signal.org":
        # Pack.title = Test, Pack.stickers = [{id: 7}]
        if url.path.endswith("manifest.proto"):
            return route.fulfill(body=seal(b'\x0a\x04Test\x22\x02\x08\x07'),headers=headers)
        assert url.path.endswith("/full/7")
        return route.fulfill(body=seal(image),headers=headers)
    return False


def exercise(page, encrypted):
    page.locator('[title="Settings"]').first.click()
    page.get_by_text("Emoji & Stickers", exact=True).first.click()
    page.get_by_role("button", name="Stickers", exact=True).click()
    editor = page.locator(".sticker-import")
    def loaded(selector):
        page.wait_for_function("s => document.querySelector(s)?.naturalWidth > 0", arg=selector, timeout=5000)
    def close():
        editor.get_by_label("Close preview").click()
    def preview(url):
        editor.get_by_label("Sticker pack link").fill(url)
        editor.get_by_role("button", name="Preview", exact=True).click()
    preview(share.replace(key, "00" * 32))
    editor.get_by_text("verification failed", exact=False).wait_for(timeout=5000)
    preview(share)
    editor.get_by_title("Test_8").wait_for(timeout=5000)
    close()
    editor.get_by_text("Preview WeChat defaults").click()
    editor.get_by_title("笑").wait_for(timeout=5000)
    close()
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("folder/Wave.png", image)
        archive.writestr("bad.png", b"not an image")
        archive.writestr("hidden.svg", b"<svg/>")
    editor.locator('input[type=file]').set_input_files({"name":"WeChat.zip", "mimeType":"application/zip","buffer":buffer.getvalue()})
    editor.get_by_title("Wave").wait_for(timeout=5000)
    assert not uploads
    editor.get_by_text("None", exact=True).click()
    expect(editor.get_by_text("Import selected (0)")).to_be_disabled()
    editor.get_by_text("All", exact=True).click()
    editor.get_by_text("Import selected (1)").click()
    editor.get_by_text("Imported 1 sticker.").wait_for(timeout=8000)
    loaded(".sticker-library img")
    assert uploads == [image]
    assert account["other"] == "preserve" and account["images"]["Wave"]["usage"] == ["emoticon"]
    assert account["images"]["Wave_2"]["usage"] == ["sticker"]
    preview(f"https://signalstickers.org/pack/{pack_id}")
    editor.get_by_title("Test_8").wait_for()
    editor.get_by_text("Import selected (1)").click()
    editor.get_by_text("Imported 1 sticker.").wait_for()
    assert len(uploads) == 1
    assert account["images"]["Test_8"]["net.hyperchat.source"].startswith("signal:" + pack_id + ":")
    preview(share)
    expect(editor.get_by_title("Test_8")).to_be_disabled()
    close()
    page.locator('[title="Close settings (Esc)"]').first.click()
    account["images"]["Legacy"] = {"usage":["sticker"], "url":"mxc://example.test/original"}
    account["images"]["Happy_Duck_1"] = {"usage":["sticker"], "url":"mxc://example.test/original",
        "net.hyperchat.source":"sticker:" + "f"*64}
    account["images"]["Happy_Duck_2"] = {"usage":["sticker"], "url":"mxc://example.test/original",
        "net.hyperchat.source":"sticker:" + "e"*64}
    draft = page.locator("textarea").first
    draft.fill("keep this draft")
    page.locator('[title="Emoji"]').first.click()
    expect(page.locator('.reaction-pick img[alt="Wave_2"]')).to_have_count(0)
    page.locator(".composer-picker").get_by_text("Stickers", exact=True).click()
    assert account["images"]["Wave_2"]["net.hyperchat.sticker_pack"] == "WeChat"
    expect(page.get_by_label("Send sticker Wave_2")).to_have_count(0)
    page.get_by_label("Open pack Happy Duck").click()
    expect(page.get_by_label("Send sticker Happy_Duck_1")).to_be_visible()
    page.get_by_label("Back to packs").click()
    page.get_by_label("Open pack Test").click()
    expect(page.get_by_label("Send sticker Test_8")).to_be_visible()
    page.get_by_label("Back to packs").click()
    page.get_by_label("Open pack My stickers").click()
    expect(page.get_by_label("Send sticker Legacy")).to_be_visible()
    expect(page.get_by_label("Send sticker Wave_2")).to_have_count(0)
    page.get_by_label("Back to packs").click()
    page.get_by_label("Open pack WeChat").click()
    expect(page.get_by_label("Send sticker Legacy")).to_have_count(0)
    page.get_by_label("Back to packs").click()
    page.get_by_label("Open pack WeChat").click()
    page.get_by_label("Find a sticker").fill("wave")
    loaded(".sticker-grid img")
    event_type = "m.room.encrypted" if encrypted else "m.sticker"
    with page.expect_request(f"**/send/{event_type}/**",timeout=6000) as outgoing:
        page.get_by_label("Send sticker Wave_2").click()
    message = outgoing.value.post_data_json
    assert len(uploads) == 1
    if encrypted:
        assert "ciphertext" in message and "Wave_2" not in str(message)
    else:
        assert message["url"] == "mxc://example.test/new1" and message["body"] == "Wave_2"
        assert message["info"]["mimetype"] == "image/png"
    expect(draft).to_have_value("keep this draft")
    draft.fill("")
    page.locator('[title="Settings"]').first.click()
    page.get_by_text("Emoji & Stickers", exact=True).first.click()
    page.get_by_role("button", name="Stickers", exact=True).click()
    library = page.locator(".sticker-library")
    expect(library.locator(".pack-covers button")).to_have_count(4)
    expect(library.locator(".emoji-tile")).to_have_count(0)
    library.get_by_label("Edit pack Happy Duck").click()
    expect(library.locator(".emoji-tile")).to_have_count(2)
    library.get_by_text("All packs", exact=False).click()
    library.get_by_label("Edit pack WeChat").click()
    library.get_by_text("Wave_2", exact=True).click()
    library.locator("input").fill("笑")
    library.locator("input").press("Enter")
    library.get_by_text("笑", exact=True).wait_for()
    assert account["images"]["笑"]["usage"] == ["sticker"]
    library.get_by_label("Remove :笑:").click()
    library.get_by_label("Click again to remove :笑:").click()
    expect(library.locator(".pack-covers button")).to_have_count(3)
    library.get_by_label("Edit pack Happy Duck").click()
    delete = library.get_by_label("Delete pack Happy Duck")
    delete.click()
    library.get_by_text("Cancel", exact=True).click()
    expect(library.locator(".emoji-tile")).to_have_count(2)
    delete.click()
    library.get_by_text("Confirm deletion").click()
    expect(library.locator("img")).to_have_count(2)
    assert not any(k.startswith("Happy_Duck") for k in account["images"])
    assert "Legacy" in account["images"] and "Test_8" in account["images"]
    assert "笑" not in account["images"] and "Wave" in account["images"]
    page.locator('[title="Close settings (Esc)"]').first.click()
    print("Signal, WeChat, ZIP, deduplication, picker, sticker send, rename and remove passed")
