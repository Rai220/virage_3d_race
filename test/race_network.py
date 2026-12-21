"""End-to-end race on a private, ephemeral relay.

Run with Python 3.10+, Playwright and Chromium installed:
    python test/race_network.py

After checking real keyboard input, virtual Gamepad axes drive the oval via
each client's normal input path. The physics, race clock, checkpoints,
network events, standings and persistence are untouched.
"""

import os
from pathlib import Path
from subprocess import PIPE, Popen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

# Append the probe to the in-browser module only. No debug API in the shipped game.
PROBE = """
window.probe = {
  get race(){return race}, get player(){return player}, get network(){return network},
  get guest(){return guest}, get inputs(){return inputs}, get countdown(){return countdown},
  get peers(){return lobby.net.peers}, get ids(){return ids},
  get renderer(){return limited ? "canvas" : "webgl"},
  auto: false
};
const joystick = {id:"Test controller",mapping:"standard",index:0,connected:true,
  axes:[0,0],buttons:Array.from({length:17},()=>({value:0}))};
const rawStick = v=>Math.sign(v)*(.07+.93*Math.min(1,Math.abs(v)));
Object.defineProperty(navigator,'getGamepads',{value:()=>{
  joystick.axes[0]=joystick.buttons[7].value=0;
  if(window.probe.auto && race && countdown<=0 && !race.cars[player].finished) {
    const c = race.cars[player], target = race.track.sample(c.s + .48);
    const dx=target.x-c.x, dz=target.z-c.z, b=specs[c.config.model];
    const curvature = 2*(dz*Math.cos(c.yaw)-dx*Math.sin(c.yaw))/Math.max(.01,dx*dx+dz*dz);
    const speed = player ? 1.48 : 1.16;
    joystick.axes[0]=rawStick(Math.atan(b.wheelbase*curvature*1.12)/b.steer);
    joystick.buttons[7].value=rawStick(Math.max(0,speed/b.maxSpeed+.035+.1*(speed-c.speed)));
  }
  return [joystick];
}});
"""


def instrument(route):
    source = route.fetch()
    route.fulfill(response=source, body=source.text() + "\n" + PROBE)


def prepare_guest(page):
    """Save a distinct WLtoys profile but enter from the other class."""
    page.locator('[data-car="wltoys"]').click()
    page.locator("#tune").click()
    page.locator('[data-drive="fwd"]').click()
    page.locator("#frontDiff").uncheck()
    page.locator("#topKmh").select_option("18")
    page.locator("#done").click()
    page.locator('[data-car="ldrc"]').click()
    assert page.locator("#model").inner_text() == "LDRC"


def open_pilot(browser, url, name, guest, errors):
    page = browser.new_page(viewport={"width": 900, "height": 670})
    page.set_default_timeout(8000)
    page.on("pageerror", lambda exc: errors.append((name, str(exc))))
    page.route("**/main.js", instrument)
    page.goto(url)
    page.wait_for_function("!!window.probe")
    page.locator('[data-action="sound"]').click()
    if guest:
        prepare_guest(page)
    else:
        page.locator('[data-car="wltoys"]').click()
        page.locator("#track").click()
        page.locator('[data-track="oval"]').click()
        while int(page.locator("#laps").inner_text()) > 1:
            page.locator('[data-step="laps"][data-inc="-1"]').click()
    page.locator('[data-mode="net"]').click()
    page.locator("#start").click()
    page.locator(".vl-name").fill(name)
    return page


def launch(host, guest, guest_esp=0):
    for page in (host, guest):
        page.wait_for_function("document.querySelectorAll('.vl-list li').length===2")
        assert "WLtoys" in page.locator(".vl-class").inner_text()
    host.locator(".vl-launch").click()
    for index, page in enumerate([host, guest]):
        page.wait_for_function("probe.network && probe.race && !document.getElementById('game').hidden")
        assert page.evaluate("probe.player") == index
        assert page.evaluate("probe.guest") == bool(index)
        assert page.evaluate("probe.race.track.id") == "oval"
        assert page.evaluate("probe.race.laps") == 1
        cars = page.evaluate("probe.race.cars.map(c=>c.config)")
        assert [c["name"] for c in cars] == ["Тренер", "Дима"], cars
        assert [c["model"] for c in cars] == ["wltoys", "wltoys"], cars
        assert [c["drive"] for c in cars] == ["awd", "fwd"], cars
        assert [c["frontDiff"] for c in cars] == [True, False], cars
        assert [c["topKmh"] for c in cars] == [16.5, 18], cars
        assert [c["esp"] for c in cars] == [0, guest_esp], cars
        assert not any(c["ai"] for c in cars)
    assert host.evaluate("probe.ids") == guest.evaluate("probe.ids")


def standings(page):
    page.wait_for_function(
        "document.querySelectorAll('#standings tr').length===2 && "
        "[...document.querySelectorAll('#standings tr')].every(r=>!r.lastChild.textContent.includes('кр.'))",
        timeout=30000,
    )
    # Read visible cells one by one. A background page may omit tab separators in innerText.
    rows = page.locator("#standings tr").evaluate_all(
        "rs=>rs.map(r=>[...r.cells].map(c=>c.textContent).join(' | '))"
    )
    assert "Дима" in rows[0] and "Тренер" in rows[1], rows
    assert page.evaluate("probe.race.cars.every(c=>c.finished && c.laps.length===1 && c.laps[0]>4)")
    assert page.evaluate("JSON.parse(localStorage.getItem('virage28.v1records')).length") == 1
    return rows


def join_room(host, guest):
    host.locator(".vl-create").click()
    code = host.locator(".vl-code").input_value()
    guest.locator(".vl-enter input").fill(code)
    guest.locator(".vl-join").click()
    guest.wait_for_function("document.querySelectorAll('.vl-list li').length===2")
    assert "Первый старт" in guest.locator(".vl-route").inner_text()
    return code


def scenario(browser, url):
    errors = []
    host = open_pilot(browser, url, "Тренер", False, errors)
    guest = open_pilot(browser, url, "Дима", True, errors)
    code = join_room(host, guest)
    launch(host, guest)
    guest.keyboard.down("d")
    host.wait_for_function("probe.inputs[1].steer > .12")
    guest.keyboard.up("d")
    host.wait_for_function("probe.inputs[1].steer === 0 && probe.race.time > 0")
    guest.keyboard.down("w")
    host.wait_for_function("probe.inputs[1].throttle>.1 && probe.race.cars[1].speed>.2")
    guest.wait_for_function("probe.race.cars[1].speed>.2 && probe.race.cars[1].progress>0")
    guest.keyboard.up("w")
    assert host.evaluate("probe.race.cars[0].speed") == 0
    # The host sends real wheel data, including load, suspension and spin.
    guest.wait_for_function("""probe.race.cars[1].wheels.every(w =>
        w.load > 0 && w.spin > 0 && Number.isFinite(w.travel))""")
    print("Guest keyboard steering and throttle reached host; motion replicated",
          [p.evaluate("probe.renderer") for p in [host, guest]], flush=True)
    for page in [guest, host]:
        page.evaluate("probe.auto=true")
    for heat in range(2):
        a, b = standings(host), standings(guest)
        assert a == b, (a, b)
        assert host.locator("#heading").inner_text() == "2 место"
        assert guest.locator("#heading").inner_text() == "1 место"
        print("Heat", heat + 1, a, flush=True)
        host.locator("#again").click()
        for page in [host, guest]:
            assert page.locator(".vl-code").input_value() == code
            page.wait_for_function("document.querySelectorAll('.vl-list li').length===2")
        launch(host, guest)

    # Guest disappears during a third start. Host remains in the same race.
    guest.close()
    host.wait_for_function("probe.peers.length===0 && probe.race.cars[1].config.ai===1")
    assert host.evaluate("probe.network")
    host.locator('[data-action="pause"]').click()
    host.locator("#leave").click()
    host.locator("#menu").wait_for(state="visible")
    assert not host.evaluate("probe.network")
    print("Guest disconnect handed the car to a bot; host exited cleanly")

    # The host tab closes unexpectedly while a guest is viewing the in-game menu.
    host.locator("#start").click()
    guest = open_pilot(browser, url, "Дима", True, errors)
    join_room(host, guest)
    launch(host, guest)
    guest.locator('[data-action="pause"]').click()
    guest.locator("#resume").wait_for(state="visible")
    host.close()
    guest.locator("#menu").wait_for(state="visible")
    assert not guest.evaluate("probe.network || probe.race || document.querySelector('#modal').open")
    assert "Ведущий" in guest.locator("#toast").inner_text()
    guest.close()
    assert not errors, errors
    print("Host disconnect returned guest to main menu, no page errors")


def main():
    with Popen(
        ["node", "relay.mjs"], cwd=ROOT, stdout=PIPE, text=True,
        env={**os.environ, "HOST": "127.0.0.1", "PORT": "0"},
    ) as relay:
        try:
            relay.stdout.readline()
            url = relay.stdout.readline().strip()
            assert url.startswith("http://127.0.0.1:"), url
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(headless=True)
                try:
                    scenario(browser, url)
                finally:
                    browser.close()
        finally:
            relay.terminate()


if __name__ == "__main__":
    main()
