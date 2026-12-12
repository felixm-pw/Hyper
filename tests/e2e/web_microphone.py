"""Run against npm run dev:web. Chromium supplies synthetic audio, no hardware needed."""
import shutil
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                 args=["--use-fake-device-for-media-stream"])
    page = browser.new_page(permissions=["microphone"])
    page.set_default_timeout(8000)
    # LiveKit defines connect on each instance. Stub only that SFU boundary.
    def stub_connection(route):
        response = route.fetch()
        source = response.text()
        assert "await room.connect(" in source
        route.fulfill(response=response, body=source.replace("await room.connect(", "await window.connectStub.call(room,"))
    page.route("**/features/calls/call.ts*", stub_connection)
    page.goto("http://localhost:1421/")
    page.wait_for_selector(".login-card")
    page.evaluate("""async () => {
        const load = name => import(performance.getEntriesByType('resource')
          .find(e => new URL(e.name).pathname === '/src/'+name+'.ts').name);
        const calls = await load('features/calls/call');
        const {api} = await load('platform/web/index');
        const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.log = [];
        window.mode = 'allow';
        navigator.mediaDevices.getUserMedia = async constraints => {
            log.push(['mic',navigator.userActivation.isActive,!!constraints.audio,!!constraints.video]);
            if (mode==='deny') throw new DOMException('Denied','NotAllowedError');
            const stream = await get(constraints);
            window.raw = stream.getAudioTracks()[0];
            if (mode==='wait') await new Promise(resolve => window.finish=resolve);
            return stream;
        };
        window.connectStub = async function(){
            this.localParticipant.publishTrack = async (track,opts) => {
                window.published = track;
                log.push(["publish",track.kind,track.readyState,track.enabled,opts.source]);
            };
        };
        calls.onCallError(message=>log.push(['error',message]));
        api.callLeave = async () => {};
        api.callJoin = async (id,ring) => {
            log.push(['join',ring,raw.readyState]);
            if (mode==='publish') return {key:btoa('a'.repeat(32)),identity:'@test:example.test:TEST',keys:[]};
            throw Error('Simulated connection failure');
        };
        for(const [label,fn] of Object.entries({
            voice:()=>calls.joinVoice('!voice'), direct:()=>calls.startCall('!dm'),
            cancel:()=>calls.hangUp()
        })){
            const button=document.createElement('button');
            button.id=label;
            button.textContent=label;
            button.onclick=fn;
            document.body.prepend(button);
            button.style='position:fixed;top:0;z-index:99999;left:'+({voice:0,direct:120,cancel:240}[label])+'px';
        }
    }""")
    for button in ("voice", "direct"):
        page.evaluate("log.length=0")
        page.click("#"+button)
        page.wait_for_function("log.length>=3 && raw.readyState==='ended'")
        assert page.evaluate("log.slice(0,2)") == [
            ["mic", True, True, False], ["join", button == "direct", "live"]]
    page.evaluate("log.length=0;mode='deny'")
    page.click("#direct")
    page.wait_for_function("log.length>=2")
    assert page.evaluate("log.length===2 && log[1][1].includes('Microphone blocked')")
    page.evaluate("log.length=0;mode='wait'")
    page.click("#voice")
    page.wait_for_function("!!window.finish")
    page.click("#cancel")
    page.evaluate("finish()")
    page.wait_for_function("raw.readyState==='ended'")
    assert page.evaluate("log.length===1")
    page.evaluate("log.length=0;mode='publish'")
    page.click("#voice")
    page.wait_for_function("log.length>=3")
    assert page.evaluate("log[2]") == ["publish", "audio", "live", True, "microphone"], page.evaluate("log")
    page.click("#cancel")
    page.wait_for_function("raw.readyState==='ended' && published.readyState==='ended'")
    print("Live microphone track reached publishTrack and stopped on hangup")
    print("Voice and DM mic capture, denial, failed connection and cancellation passed")
    browser.close()
