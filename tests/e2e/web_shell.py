"""Production service worker, offline shell and audio checks against preview:web."""
import shutil
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which("chromium"))
    context=browser.new_context()
    page=context.new_page()
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    page.goto("http://localhost:4173/")
    page.wait_for_selector(".login-card",timeout=8000)
    page.wait_for_function("navigator.serviceWorker.controller || navigator.serviceWorker.getRegistration().then(r=>!!r?.active)",timeout=8000)
    page.evaluate("navigator.serviceWorker.ready")
    # Simulate a previous deployment still controlling this tab. An online
    # reload must fetch today's HTML, but offline startup still uses the shell.
    page.reload()
    page.evaluate("""async () => {
      const cache = await caches.open((await caches.keys()).find(k => k.startsWith('hyper-shell-')));
      const res = await cache.match('/');
      const html = (await res.text()).replace('<head>', '<head><meta name="previous-release">');
      if (!html.includes('previous-release')) throw Error('Missing HTML head');
      await cache.put('/', new Response(html, {headers:res.headers}));
    }""")
    page.reload()
    assert not page.locator('meta[name="previous-release"]').count(), "Online reload served the previous release"
    page.wait_for_selector(".login-card")
    context.set_offline(True)
    page.reload()
    page.wait_for_selector(".login-card",timeout=15000)
    assert page.locator('meta[name="previous-release"]').count(), "Offline reload missed cached shell"
    page.locator("input").first.click()
    count=page.evaluate("""async ()=>{
      const name=(await caches.keys()).find(k=>k.startsWith('hyper-shell-'))
      const urls=(await (await caches.open(name)).keys()).map(r=>r.url)
      if(urls.some(url=>url.includes('_matrix')||new URL(url).search))throw Error('Private cache entry')
      const ctx=new AudioContext()
      await ctx.resume()
      const sounds=urls.filter(url=>url.endsWith('.mp3'))
      for(const url of sounds){
        const data=await (await fetch(url)).arrayBuffer()
        const buffer=await ctx.decodeAudioData(data)
        if(!buffer.duration)throw Error('Empty notification sound')
      }
      return sounds.length
    }""")
    assert count>=8 and not errors,(count,errors)
    print(f"Offline startup and {count} bundled sounds passed")
    browser.close()
