"""Check animation work in the development playground with npm run dev running."""
import shutil
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://localhost:1420/#playground")
    page.wait_for_selector(".fx-input textarea")
    # Measure at creation, before the browser can retire a short animation.
    page.evaluate("""() => {
      window.peak = 0;
      const layer = document.querySelector('.fx-layer');
      new MutationObserver(() => {
        window.peak = Math.max(window.peak, layer.querySelectorAll('.fx-ghost').length);
      }).observe(layer, { childList: true });
    }""")
    box = page.locator(".fx-input textarea").first
    for key, limit in [("Backspace", 80), ("Enter", 160)]:
        box.fill("abc" * 60)
        page.evaluate("window.peak = 0")
        if key == "Backspace":
            box.press("Control+a")
        box.press(key)
        page.wait_for_function("window.peak > 0", timeout=3000)
        page.wait_for_function("!document.querySelector('.fx-ghost')", timeout=3000)
        peak = page.evaluate("window.peak")
        assert peak <= limit, (key, peak)
        print(f"{key} animated {peak} copies and removed them all")
    assert not errors, errors
    browser.close()
