"""Exercise the post-finish controls locally on a mobile browser with four cars."""

import race_network
from online import node
from playwright.sync_api import sync_playwright


def exercise(browser, url):
    errors = []
    p = browser.new_page(
        viewport={"width": 844, "height": 390}, is_mobile=True, has_touch=True
    )
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.route("**/main.js", race_network.instrument)
    p.goto(url)
    p.click("[data-action=sound]")
    p.click("[data-mode=bots]")
    p.click("#start")
    p.wait_for_function("probe.race.time>1")

    # Place a selected car just before the last timing loop. The running
    # simulation still drives the crossing, recording, finish UI and camera.
    def finish(i):
        p.evaluate(
            """i=>{
          const r=probe.race, c=r.cars[i]
          c.laps=Array.from({length:r.laps-1},()=>.1)
          c.lapStart=c.laps.length*.1
          c.progress=r.track.length*r.laps-.001
          const t=r.track.sample(r.track.length-.001)
          Object.assign(c,{x:t.x,z:t.z,s:t.s,yaw:t.yaw,vx:Math.cos(t.yaw),vz:Math.sin(t.yaw)})
        }""",
            i,
        )
        p.wait_for_function("i=>probe.race.cars[i].finished", arg=i)

    finish(0)
    p.wait_for_selector("#spectator")
    assert p.locator("#touch").is_hidden()
    assert p.locator("#pitButton").is_hidden()
    assert p.locator("#modal").is_hidden()

    def name():
        return p.inner_text("#watchName")

    first = name()
    p.tap("#watchNext")
    assert name() != first
    p.keyboard.press("ArrowLeft")
    assert name() == first
    p.tap("#watchResults")
    p.wait_for_selector("#standings")
    p.tap("#watchAgain")
    p.wait_for_selector("#spectator")
    watching = p.evaluate("document.getElementById('watchName').textContent")
    i = p.evaluate("name=>probe.race.cars.findIndex(c=>c.config.name===name)", watching)
    finish(i)
    p.wait_for_function(
        "name=>document.getElementById('watchName').textContent!==name", arg=watching
    )
    for i in p.evaluate("probe.race.cars.filter(c=>!c.finished).map(c=>c.index)"):
        finish(i)
    p.wait_for_selector("#standings")
    assert not p.locator("#watchAgain").count()
    assert not p.locator("#spectator").is_visible()
    assert (
        len(p.evaluate("JSON.parse(localStorage.getItem('virage28.v1records'))")) == 1
    )
    p.click("#again")
    p.wait_for_selector("#gasPad")
    assert not p.locator("#spectator").is_visible()
    assert not errors, errors
    print("Spectator, touch and keyboard switching, results and next heat OK")
    p.close()


if __name__ == "__main__":
    with node("relay.mjs") as url, sync_playwright() as pw:
        b = pw.chromium.launch(headless=True, args=["--disable-webgl"])
        try:
            exercise(b, url)
        finally:
            b.close()
