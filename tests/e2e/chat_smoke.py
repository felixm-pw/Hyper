"""Run with python tests/e2e/chat_smoke.py against npm run dev. Requires Playwright and Chromium."""
import os
import shutil
from playwright.sync_api import sync_playwright

# Set HYPER_TEST_ROWS=2000 for a larger history.
ROWS = int(os.environ.get("HYPER_TEST_ROWS", "300"))
assert ROWS >= 300

# Exercise the actual Chat component with deterministic timing and no credentials.
BRIDGE = """
const session = { userId: '@test:example.org', homeserver: 'https://example.org' };
const rooms = ['alpha','beta','gamma'].map(id => ({ id, name: id, group: true }));
let serial = 0;
const handlers = new Map();
window.streams = {};
window.drafts = {};
window.__TAURI_INTERNALS__ = {
  transformCallback(fn) { handlers.set(++serial, fn); return serial; },
  unregisterCallback(id) { handlers.delete(id); },
  async invoke(cmd, args) {
    switch(cmd) {
      case 'reserve_room': return ++serial;
      case 'restore_session': case 'my_profile': return session;
      case 'list_rooms': return rooms;
      case 'recovery_state': return 'Enabled';
      case 'load_older': return true;
      case 'load_draft': return drafts[args.roomId] ?? '';
      case 'save_draft': drafts[args.roomId] = args.text; return;
      case 'open_room': {
        const {roomId, updates} = args;
        streams[roomId] = updates;
        if (roomId === 'beta') {
          await new Promise(resolve => window.finishBeta = resolve);
          throw 'stale beta error';
        }
        const items = Array.from({length: window.rowCount}, (_, i) => ({
          id: roomId + i, sender: '@user:example.org', senderName: 'User',
          body: roomId + ' message ' + i, ts: 100000 + i, kind: 'text',
          reactions: [], seen: [], own: false
        }));
        updates.onmessage({ start: 0, remove: 0, items });
        return;
      }
      default: return [];
    }
  }
};
"""

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page()
    page.set_default_timeout(20000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script(f"window.rowCount = {ROWS};" + BRIDGE)
    page.goto("http://localhost:1420/")
    def select(room):
        page.locator(f'[data-room="{room}"]').click()
    def mounted(room):
        page.wait_for_selector(f'.room-view:not(.pane-ghost) [data-id="{room}{ROWS - 1}"]')
        page.wait_for_selector(".pane-ghost", state="detached")

    select("alpha")
    mounted("alpha")
    page.wait_for_selector(".msg.distant", state="attached")
    timeline = page.locator(".room-view:not(.pane-ghost) .timeline")
    timeline.evaluate("el => el.scrollTop = 2500")
    page.wait_for_timeout(200)
    position = timeline.evaluate("el => el.scrollTop")
    assert abs(position - 2500) < 2, position
    print("History rendered", position)
    page.locator('[aria-label^="Notifications"]').first.click()
    page.wait_for_selector(".notifications-view")
    cloned = page.locator(".pane-ghost .msg").count()
    assert 0 < cloned < 100
    print(f"Cloned {cloned} of {ROWS} messages")
    select("alpha")
    mounted("alpha")
    assert abs(timeline.evaluate("el => el.scrollTop") - position) < 2
    # A backfilled page should leave the same message at the same pixel.
    anchor = page.locator('[data-id="alpha114"]')
    top = anchor.bounding_box()["y"]
    page.evaluate("""() => streams.alpha.onmessage({start:0, remove:0, items:[
      {id:'earlier',sender:'@user:example.org',kind:'text',ts:99999,body:'earlier',reactions:[],seen:[]}
    ]})""")
    assert abs(anchor.bounding_box()["y"] - top) < 2
    print("Scroll preserved across overlay and history prepend")
    page.locator("textarea").first.fill("keep this")
    select("beta")
    select("gamma")
    mounted("gamma")
    page.evaluate("""() => {
      finishBeta();
      streams.beta.onmessage({start:0,remove:0,items:[]});
      streams.gamma.onmessage({start:10,remove:1,items:[
        {id:'gamma10', sender:'@user:example.org', kind:'text', ts:100010, body:'edited', reactions:[], seen:[]}
      ]});
    }""")
    assert "edited" in page.locator('[data-id="gamma10"]').text_content()
    assert "stale beta error" not in page.locator("body").text_content()
    assert page.evaluate("drafts.alpha") == "keep this"
    animated = page.evaluate("""async () => {
      const post = {id:'live',sender:'@user:example.org',kind:'text',ts:100000 + rowCount,body:'new',reactions:[],seen:[]};
      streams.gamma.onmessage({start:rowCount,remove:0,items:[post]});
      await Promise.resolve(); // Solid refs start animations after DOM insertion.
      return document.querySelector('[data-id="live"]').getAnimations().length;
    }""")
    assert animated > 0
    page.emulate_media(reduced_motion="reduce")
    select("alpha")
    mounted("alpha")
    assert page.locator("textarea").first.input_value() == "keep this"
    assert not errors, errors
    print("Room switching, single edit, draft and reduced motion passed")
    browser.close()
