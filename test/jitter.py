"""Render a mobile guest with bursty snapshots. Two local profiles, no public API.

Run: python test/jitter.py          (bursty)
     python test/jitter.py --steady (control)
The test delays guest-bound state only, keeping reliable WebSocket ordering.
The camera, gamepad controller, physics, packet processing and renderer are real.
"""

import argparse
import itertools
from math import hypot
from statistics import quantiles
from tempfile import TemporaryDirectory

import race_network as race
from online import node
from playwright.sync_api import sync_playwright

# A late message holds up subsequent messages before the next burst. This is a
# deterministic delay schedule rather than a trace from a particular device.
BURSTS = """
window.deliveries = []
window.draws = []
const nativeFrame = window.requestAnimationFrame.bind(window)
window.requestAnimationFrame = fn => nativeFrame(t => {
    window.frameTime = t
    fn(t)
})
window.WebSocket = class extends WebSocket {
  set onmessage(deliver) {
    const pending = []
    let seq = 0
    function flush(){
      while (pending.length){
        const wait = pending[0].due - performance.now()
        if (wait > 0) return setTimeout(flush, Math.ceil(wait))
        deliveries.push(performance.now())
        deliver(pending.shift().event)
      }
    }
    const delays = STEADY ? [0] : [19,28,105,14,14,35,23,16,82,25,24,15,46,120,13,18,30,29]
    super.onmessage = e => {
      if (JSON.parse(e.data).data?.t !== 'state') return deliver(e)
      pending.push({event:e, due:performance.now() + delays[seq++ % delays.length]})
      if (pending.length === 1) flush()
    }
  }
}
"""

# Collect the pose at the boundary of the renderer. Reading race.cars after a
# frame would conflate the simulation state and client-side presentation.
CAPTURE = """
return {setup,render:(r,...args)=>{
  window.draws.push([window.frameTime,r.time,...r.cars.map(c=>[c.x,c.z,c.speed,c.vx,c.vz])])
  return render(r,...args)
}}
"""


def instrument_renderer(route):
    source = route.fetch()
    anchor = "return {setup,render}"
    assert anchor in source.text()
    route.fulfill(response=source, body=source.text().replace(anchor, CAPTURE))


def pilot(browser, url, service, errors, mobile, steady):
    page = browser.new_page(
        viewport={"width": 844, "height": 390}
        if mobile
        else {"width": 900, "height": 670},
        device_scale_factor=2 if mobile else 1,
        is_mobile=mobile,
        has_touch=mobile,
    )
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    online = (race.ROOT / "online.js").read_text()
    online = (
        f"export const onlineBase='{service}'\n"
        + online[online.index("export const onlineSocket") :]
    )
    page.route(
        "**/online.js", lambda r: r.fulfill(content_type="text/javascript", body=online)
    )
    page.route("**/main.js", race.instrument)
    if mobile:
        page.add_init_script(BURSTS.replace("STEADY", "true" if steady else "false"))
        page.route("**/fallback.js", instrument_renderer)
    page.goto(url + "#online")
    page.click('[data-action="sound"]')
    if mobile:
        page.click("#next")
    else:
        page.click("#track")
        page.click("[data-track=oval]")
    page.click("#start")
    return page


def measure(draws, index):
    errors = []
    frozen = backwards = stalls = 0
    for a, b in itertools.pairwise(draws):
        dt = (b[0] - a[0]) / 1000
        x, z, speed, _, _ = a[index + 2]
        xx, zz, v, vx, vz = b[index + 2]
        if dt <= 0 or min(speed, v) < 0.6:
            continue
        # A step along a short arc has length close to mean speed * frame dt.
        distance = hypot(xx - x, zz - z)
        ratio = distance / (dt * (speed + v) / 2)
        errors.append(abs(1 - ratio))
        reversed_step = (xx - x) * vx + (zz - z) * vz < -0.0001
        frozen += ratio < 0.05
        backwards += reversed_step
        stalls += ratio < 0.05 or reversed_step
    assert len(errors) > 120, len(errors)
    p95 = quantiles(errors, n=100)[94]
    print(
        f"{'guest' if index else 'host'}: n={len(errors)}, p95={p95:.3f}, "
        f"frozen={frozen}, backwards={backwards}",
        flush=True,
    )
    return p95, stalls / len(errors)


def exercise(browser, url, service, steady=False):
    errors = []
    host, guest = (
        pilot(browser, url, service, errors, mobile, steady) for mobile in [False, True]
    )
    race.join_room(host, guest)
    host.click(".vl-launch")
    for page in (host, guest):
        page.wait_for_function("probe.network && probe.race")
        assert page.evaluate("probe.race.cars.every(c => c.config.model === 'ldrc')")
        page.evaluate("probe.auto=true")
    guest.wait_for_function("probe.race.time > 5.5", timeout=15000)
    for page in (host, guest):
        page.evaluate("probe.auto=false")
        page.keyboard.down("Space")
    host.wait_for_function("probe.race.cars.every(c=>c.speed<.01)")
    guest.wait_for_function("probe.race.time > 6.5")
    assert not errors, errors
    assert guest.evaluate("probe.renderer==='canvas' && navigator.maxTouchPoints > 0")
    arrivals = guest.evaluate("deliveries")
    gaps = [b - a for a, b in itertools.pairwise(arrivals)]
    if not steady:
        assert sum(g < 7 for g in gaps) > 15 and max(gaps) > 100
    frames = guest.evaluate("draws.filter(d=>d[1]>=1 && d[1]<=5.3)")
    assert len(frames) > 120, len(frames)
    print(
        f"draw rate={1000 * (len(frames) - 1) / (frames[-1][0] - frames[0][0]):.1f} Hz, "
        f"snapshots={len(arrivals)}, burst pairs={sum(g < 7 for g in gaps)}, max gap={max(gaps):.0f} ms"
    )
    motion = [measure(frames, index) for index in (0, 1)]
    actual = host.evaluate("probe.race.cars.map(c=>[c.x,c.z])")
    drawn = guest.evaluate("draws.at(-1).slice(2)")
    rest = [hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(actual, drawn)]
    print("rest error mm:", [round(m * 1000, 2) for m in rest], flush=True)
    assert max(rest) < 0.01
    assert all(p95 < 0.3 and stalls < 0.02 for p95, stalls in motion), motion


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--steady", action="store_true", help="Disable network jitter")
    args = parser.parse_args()
    with (
        TemporaryDirectory() as tmp,
        node("relay.mjs") as url,
        node("server.mjs", ORIGINS=url.rstrip("/"), RECORDS_DIR=tmp) as service,
        sync_playwright() as pw,
    ):
        browser = pw.chromium.launch(headless=True, args=["--disable-webgl"])
        try:
            exercise(browser, url, service, args.steady)
        finally:
            browser.close()
