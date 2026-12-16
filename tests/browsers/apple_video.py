"""Real Safari (macOS, or the iPhone simulator) plays the site's public videos.

    python3 tests/browsers/apple_video.py mac|ios [https://taxacq.com]

Opens the page twice, so the second visit runs under the service worker, then
opens the intro player and loads every public video. No sign-in, no writes.
"""
import json, sys, time
from selenium import webdriver
from selenium.webdriver.safari.options import Options

KIND = sys.argv[1]
BASE = (sys.argv[2] if len(sys.argv) > 2 else "https://taxacq.com").rstrip("/")
FILES = [f"/media/{n}{l}.mp4" for n in ("intro", "ledger-available", "ledger-auctions", "ledger-liens", "not-offered") for l in ("", ".es")]
PLAY = """
const done = arguments[arguments.length - 1], v = document.createElement('video');
v.muted = true; v.playsInline = true; v.controls = true; v.preload = 'auto'; v.src = arguments[0];
let over = false;
const end = why => { if (over) return; over = true;
  const r = { why, error: v.error && (v.error.code + ' ' + v.error.message), ready: v.readyState, network: v.networkState, t: v.currentTime, sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller) };
  v.remove(); done(r); };
v.addEventListener('error', () => end('error'));
v.addEventListener('timeupdate', () => { if (v.currentTime > 0.5) end('playing'); });
setTimeout(() => end('timeout'), 25000);
document.body.append(v);
const p = v.play(); if (p) p.catch(e => { if (!v.error) v.dataset.refused = e.name; });
"""
o = Options()
if KIND == "ios":
    o.set_capability("platformName", "iOS")
    o.set_capability("safari:useSimulator", True)
    o.set_capability("safari:deviceType", "iPhone")
for attempt in range(6):   # the simulator is sometimes not ready for Safari yet
    try:
        d = webdriver.Safari(options=o)
        break
    except Exception as e:
        print("session", attempt, str(e)[:160], flush=True)
        if attempt == 5:
            raise
        time.sleep(30)
d.set_script_timeout(60)
bad = 0
try:
    print(json.dumps({k: v for k, v in d.capabilities.items() if "ersion" in k or "platform" in k}))
    for visit in (1, 2):
        d.get(BASE + "/")
        time.sleep(8)
        if visit == 1:  # only a signed-in visitor gets the worker; ask for it here, so visit 2 runs under it
            print("worker", d.execute_async_script("const done=arguments[arguments.length-1]; setTimeout(()=>done('slow'),45000); navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(()=>setTimeout(()=>done('ready'),4000)).catch(e=>done(String(e)))"))
        print("visit", visit, "boot errors", d.execute_script("return JSON.stringify(window.__tdwBootErrors||[])"))
        for f in FILES:
            r = d.execute_async_script(PLAY, f)
            bad += r["why"] != "playing"
            print(visit, f, json.dumps(r), flush=True)
    # What a visitor does: tap the card, and the video moves in the same window.
    # A real press (WebDriver click), because a script's click does not count as one.
    d.get(BASE + "/"); time.sleep(6)
    d.find_element("id", "introVideoCard").click()
    for wait in (4, 8, 10):
        time.sleep(wait)
        tap = json.loads(d.execute_script("""const v = document.getElementById('introVideo');
          return JSON.stringify({open: document.getElementById('introPlayer').open, src: (v.currentSrc||'').slice(0, 60), error: v.error && (v.error.code + ' ' + v.error.message), t: v.currentTime, paused: v.paused, ready: v.readyState, note: (document.querySelector('.intro-player-failed')||{}).innerText||null})"""))
        print("tap", json.dumps(tap), flush=True)
    print("intro player", json.dumps(tap))
    bad += bool(tap.get("error") or tap.get("note") or not tap.get("t"))
    # The player's backup: a copy the page fetched itself.
    copy = d.execute_async_script("""
      const done = arguments[arguments.length-1]; const v = document.createElement('video'); v.muted = true; v.playsInline = true; document.body.append(v);
      fetch('/media/not-offered.mp4').then(r => r.arrayBuffer()).then(b => { v.src = URL.createObjectURL(new Blob([b], {type: 'video/mp4'})); v.play().catch(() => {}); })
        .then(() => setTimeout(() => done({t: v.currentTime, error: v.error && v.error.code}), 6000)).catch(e => done({error: String(e)}));""")
    print("fetched copy", json.dumps(copy))
    bad += bool(copy.get("error") or not copy.get("t"))
finally:
    d.quit()
print("failed", bad)
sys.exit(1 if bad else 0)
