"""Two isolated browser profiles, local public-mode relay, no public submissions."""

import os
from contextlib import contextmanager
from subprocess import PIPE, Popen
from tempfile import TemporaryDirectory

import race_network as race
from playwright.sync_api import sync_playwright


@contextmanager
def node(script, **kwargs):
    env = dict(os.environ, HOST="127.0.0.1", PORT="0", **kwargs)
    with Popen(["node", script], cwd=race.ROOT, env=env, stdout=PIPE, text=True) as p:
        try:
            line = p.stdout.readline()
            assert line, script
            yield (
                p.stdout.readline().strip()
                if script == "relay.mjs"
                else "http://127.0.0.1:" + line.strip().split()[-1]
            )
        finally:
            p.terminate()
            p.wait(timeout=10)


def exercise(browser, url, service):
    online = (race.ROOT / "online.js").read_text()
    online = (
        "export const onlineBase = '"
        + service
        + "'\n"
        + online[online.index("export const onlineSocket") :]
    )
    original = browser.new_page

    def new_page(**kwargs):
        p = original(**kwargs)
        p.route(
            "**/online.js",
            lambda r: r.fulfill(content_type="text/javascript", body=online),
        )
        p.add_init_script("""window.WebSocket=class TestWS extends WebSocket {
          constructor(...args) { super(...args); window.sock=this; }
        }""")
        return p

    browser.new_page = new_page
    errors = []
    host = race.open_pilot(browser, url, "Тренер", False, errors)
    host.locator(".vl-create").click()
    code = host.locator(".vl-code").input_value()
    host.wait_for_function(
        "document.querySelector('.vl-ping').textContent.includes('мс')"
    )
    assert (
        host.locator('.vl-share [aria-label="Ссылка на комнату"]').input_value()
        == url + "#room=" + code
    )
    guest = new_page(viewport={"width": 900, "height": 670})
    guest.on("pageerror", lambda e: errors.append(str(e)))
    guest.route("**/main.js", race.instrument)
    guest.goto(url + "#room=" + code)
    assert guest.locator(".vl-enter input").input_value() == code
    guest.locator(".vl-garage").click()
    race.prepare_guest(guest)
    garage = guest.evaluate("JSON.parse(localStorage.getItem('virage28.v1settings'))")
    guest.locator("#nickname").fill("Дима")
    guest.locator("#start").click()
    assert guest.locator(".vl-name").input_value() == "Дима"
    assert guest.locator(".vl-enter input").input_value() == code
    guest.locator(".vl-join").click()
    host.wait_for_function("document.querySelectorAll('.vl-list li').length===2")
    # Tuning in the room should use this pilot's saved WLtoys, not the
    # previously selected LDRC or the host's standard WLtoys.
    guest.locator(".vl-tune").click()
    host.wait_for_function("document.querySelector('.vl-launch').disabled")
    assert guest.locator("#topKmh").input_value() == "18"
    assert not guest.locator("#frontDiff").is_checked()
    guest.locator("#esp").focus()
    guest.keyboard.press("ArrowRight")
    guest.locator("#done").click()
    host.wait_for_function("!document.querySelector('.vl-launch').disabled")
    race.launch(host, guest, guest_esp=0.05)
    for p in (guest, host):
        p.evaluate("window.old=sock; sock.close()")
        p.wait_for_function(
            "window.old!==sock && sock.readyState===1 && document.querySelector('#linkState').hidden"
        )
        assert p.evaluate("probe.network")
        assert p.evaluate("probe.race.cars.map(c=>c.config.model)") == ["wltoys"] * 2
        assert p.evaluate("probe.race.cars.map(c=>c.config.esp)") == [0, 0.05]
    # Start the slower pilot later so the winner has time to watch the finish.
    guest.evaluate("probe.auto=true")
    host.wait_for_function("probe.race.time > 1.6", timeout=15000)
    host.evaluate("probe.auto=true")
    guest.locator("#spectator").wait_for(state="visible", timeout=20000)
    assert not guest.locator("#modal").is_visible()
    assert "Тренер" in guest.locator("#watchName").inner_text()
    assert "1" in guest.locator("#watchPlace").inner_text()
    assert guest.evaluate("probe.race.cars[1].finished && !probe.race.cars[0].finished")
    before = guest.evaluate(
        "([probe.race.time, probe.race.cars[0].x, probe.race.cars[0].z])"
    )
    guest.wait_for_function(
        """([t,x,z]) => {
          const other = probe.race.cars[0]
          return !other.finished && probe.race.time > t + .25 &&
                 Math.hypot(other.x-x, other.z-z) > .05
        }""",
        arg=before,
        timeout=5000,
    )
    assert guest.locator("#spectator").is_visible()
    assert not guest.locator("#modal").is_visible()
    # No click or keypress should be needed to get the final results.
    guest.locator("#modal #standings").wait_for(state="visible", timeout=15000)
    assert not guest.locator("#spectator").is_visible()
    assert guest.evaluate("probe.race.cars.every(c=>c.finished)")
    a, b = race.standings(host), race.standings(guest)
    print("Reconnected, same finish:", a, b, flush=True)
    assert a == b
    host.locator("#again").click()
    guest.wait_for_function("!probe.network")
    assert guest.locator(".vl-code").input_value() == code
    for p in (host, guest):
        p.locator("#back").click()
        assert "Первый старт" in p.locator("#trackName").inner_text()
        assert p.locator("#model").inner_text() == "WLtoys"
        p.locator(".rank-refresh").click()
        p.wait_for_function(
            "document.querySelectorAll('#rankings tbody tr').length === 2", timeout=7000
        )
        for period in ("week", "month", "all"):
            p.locator("[data-period=" + period + "]").click()
            assert p.locator("#rankings tbody td:nth-child(2)").all_text_contents() == [
                "Дима",
                "Тренер",
            ]
        p.reload()
        p.wait_for_selector("#rankings td")
        print(p.locator("#rankings tbody").inner_text(), flush=True)
        if p == guest:
            saved = p.evaluate(
                "JSON.parse(localStorage.getItem('virage28.v1settings'))"
            )
            assert saved["ldrc"] == garage["ldrc"]
            assert saved["clubPower"] == garage["clubPower"]
            assert saved["wltoys"] == {**garage["wltoys"], "esp": 0.05}
        assert p.locator("#nickname").input_value() == (
            "Тренер" if p == host else "Дима"
        )
        p.close()
    assert not errors, errors


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, node("relay.mjs") as url, sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True, args=["--enable-unsafe-swiftshader"]
        )
        try:
            with node(
                "server.mjs", ORIGINS=url.rstrip("/"), RECORDS_DIR=tmp
            ) as service:
                exercise(browser, url, service)
            with node(
                "server.mjs", ORIGINS=url.rstrip("/"), RECORDS_DIR=tmp
            ) as service:
                import json
                from urllib.request import urlopen

                for model in ("ldrc", "wltoys"):
                    result = json.load(
                        urlopen(
                            service + "/api/records?track=oval&scale=1&model=" + model
                        )
                    )
                    assert result["week"] == result["month"] == result["all"]
                    expected = ["Дима", "Тренер"] if model == "wltoys" else []
                    assert [row["name"] for row in result["all"]] == expected
                print("Restart restored both WLtoys records and no LDRC records.")
        finally:
            browser.close()
