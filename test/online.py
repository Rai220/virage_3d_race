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
    guest.locator("[data-car=wltoys]").click()
    guest.locator("#tune").click()
    guest.locator("[data-drive=fwd]").click()
    guest.locator("#frontDiff").uncheck()
    guest.locator("#topKmh").select_option("18")
    guest.locator("#esp").focus()
    guest.keyboard.press("ArrowRight")
    guest.locator("#done").click()
    guest.locator("#nickname").fill("Дима")
    guest.locator("#start").click()
    assert guest.locator(".vl-name").input_value() == "Дима"
    guest.locator(".vl-join").click()
    host.wait_for_function("document.querySelectorAll('.vl-list li').length===2")
    race.launch(host, guest)
    for p in (host, guest):
        assert p.evaluate("probe.race.cars[1].config.esp") == 0.05
    for p in (guest, host):
        p.evaluate("window.old=sock; sock.close()")
        p.wait_for_function(
            "window.old!==sock && sock.readyState===1 && document.querySelector('#linkState').hidden"
        )
        assert p.evaluate("probe.network")
    for p in (guest, host):
        p.evaluate("probe.auto=true")
    a, b = race.standings(host), race.standings(guest)
    print("Reconnected, same finish:", a, b, flush=True)
    assert a == b
    host.locator("#again").click()
    guest.wait_for_function("!probe.network")
    assert guest.locator(".vl-code").input_value() == code
    for p in (host, guest):
        p.locator("#back").click()
        assert "Первый старт" in p.locator("#trackName").inner_text()
        p.locator(".rank-refresh").click()
        p.wait_for_function(
            "document.querySelector('#rankings td') !== null", timeout=7000
        )
        for period in ("week", "month", "all"):
            p.locator("[data-period=" + period + "]").click()
            assert ("Тренер" if p == host else "Дима") in p.locator(
                "#rankings tbody"
            ).inner_text()
        p.reload()
        p.wait_for_selector("#rankings td")
        print(p.locator("#rankings tbody").inner_text(), flush=True)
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
                    assert (
                        result["week"] == result["month"] == result["all"]
                        and len(result["all"]) == 1
                    )
                print("Restart restored both records.")
        finally:
            browser.close()
