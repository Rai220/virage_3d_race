"""ESP32 Classic -> Web Serial -> race, using the firmware's binary packet encoder.

Run with Node, C++17, Python 3.10+, Playwright and Chromium installed:
    python3 test/bridge.py
No hardware, persistent browser profile, production server or external requests.
"""
import json
import os
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

# Asymmetric endpoints, inverted steering and non-zero trims force real calibration.
PULSES = {
    'rest': (1530, 1470), 'left': (1970, 1470), 'right': (1080, 1470),
    'forward': (1530, 2020), 'reverse': (1530, 1070),
    'check': (1750, 1745), 'drive': (1450, 1745), 'lost': (0, 1470),
}
ENCODER = r"""
#include "pulses.h"
#include <cstdio>
int main() {
    unsigned x, y;
    while (std::scanf("%u %u", &x, &y) == 2) {
        uint8_t frame[32];
        writeIBus(frame, x, y);
        for (unsigned char b : frame) std::printf("%02x", unsigned(b));
        std::puts("");
    }
}
"""


def packets():
    """Compile only the host-compatible encoder. This never opens a real port."""
    with tempfile.TemporaryDirectory() as tmp:
        binary = Path(tmp) / 'packets'
        subprocess.run([os.getenv('CXX', 'c++'), '-std=c++17', '-I', str(ROOT/'receiver/VirageRC'),
                        '-x', 'c++', '-', '-o', str(binary)], input=ENCODER, text=True, check=True)
        lines = subprocess.check_output([str(binary)], text=True,
            input=''.join(f'{x} {y}\n' for x, y in PULSES.values())).splitlines()
    frames = {key: list(bytes.fromhex(line)) for key, line in zip(PULSES, lines, strict=True)}
    assert all(len(frame) == 32 for frame in frames.values())
    return frames


# Only the transport is virtual. The serial decoder, UI, race loop and physics
# are loaded from the game. Split frames to avoid relying on a USB read boundary.
SERIAL = """
(() => {
  const frames = FRAMES
  let controller, timer
  const tx = window.tx = {sample:null, requests:0, closed:0, sent:0}
  function emit() {
    if (!tx.sample) return
    const packet = Uint8Array.from(frames[tx.sample])
    controller.enqueue(packet.slice(0,7))
    controller.enqueue(packet.slice(7))
    tx.sent++
  }
  const port = {
    async open(options) {
      tx.options = options
      this.readable = new ReadableStream({
        start(c) { controller=c; timer=setInterval(emit,8) },
        cancel() { clearInterval(timer) }
      })
    },
    async close() { clearInterval(timer); tx.closed++ }
  }
  Object.defineProperty(navigator,'serial',{value:{
    async requestPort() {tx.requests++; return port}
  }})
  Object.defineProperty(navigator,'getGamepads',{value:()=>[]})
})()
"""
# Read-only instrumentation, local to this browser. Do not call pad.read() or
# pad.status() in test code: polling the device would alter the neutral interlock.
PROBE = """
window.probe = () => {
  const c = race?.cars[player]
  return {time:race?.time, countdown, speed:c?.speed, yaw:c?.yaw, x:c?.x,
    servo:c?.steer, damage:c?.damage, resets:c?.resets, armed:pad.armed,
    input:lastInput, valid:serial.decoder.valid, source:pad.index}
}
"""


def check(page, url):
    errors = []
    page.set_default_timeout(6500)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script(SERIAL.replace('FRAMES', json.dumps(packets())))
    page.route('**/main.js', lambda route: route.fulfill(content_type='text/javascript',
        body=route.fetch().text() + '\n' + PROBE))
    page.goto(url)
    js = page.evaluate
    wait = page.wait_for_function
    click = page.click

    def sample(name):
        js('name => {tx.sample = name}', name)

    click('button.usb')
    click('#receiver summary')
    assert js('tx.requests') == 0
    click('#serialOpen')
    wait("document.querySelector('#serialState').textContent.includes('115200')")
    assert js('tx.requests') == 1
    assert js('tx.options') == dict(baudRate=115200, dataBits=8, stopBits=1, parity='none', flowControl='none')
    sample('check')
    wait("document.querySelector('#serialValue').textContent.includes('1745')")
    channel_text = ' '.join(page.inner_text('#serialValue').split())
    assert 'CH1 1750 мкс' in channel_text and 'CH2 1745 мкс' in channel_text, channel_text
    wait("document.querySelector('.pad-ui select').value === '99'")
    assert 'ESP32' in page.inner_text('.pad-ui option:checked')
    assert page.locator('.pad-axes output').count() == 14
    assert page.locator('dialog').evaluate('d => d.scrollWidth <= d.clientWidth')

    sample('rest')
    wait("document.querySelector('#serialValue').textContent.includes('1470')")
    click('.pad-go')
    click('.pad-go')
    for direction in ('left','right','forward','reverse'):
        page.wait_for_selector('.pad-go:disabled')
        sample(direction)
        page.wait_for_selector('.pad-go:enabled')
        sample('rest')
        wait("document.querySelectorAll('.pad-axes output')[0].textContent === '4%' && "
             "document.querySelectorAll('.pad-axes output')[1].textContent === '-4%'")
        click('.pad-go')
    click('.pad-finish')
    sample('check')
    wait("document.querySelector('.pad-meters output').textContent === '-46%'")
    assert page.locator('.pad-meters output').all_text_contents() == ['-46%', '46%', '0%']
    sample('rest')
    wait("[...document.querySelectorAll('.pad-meters output')].every(el=>el.textContent==='0%')")
    click('#done')

    click('[data-mode=solo]')
    click('#track')
    click('[data-track=arena]')
    click('#start')
    wait("probe().time > 0 && probe().armed",timeout=16000)
    assert js('probe().source') == 99
    start = js('probe()')
    sample('drive')
    wait("probe().speed > .45 && probe().yaw > .01")
    moving = js('probe()')
    assert moving['x'] > start['x'] and moving['servo'] > 0
    assert abs(moving['input']['throttle'] - (.5-.07)/.93) < 1e-5
    assert abs(moving['input']['steer'] - (80/450-.07)/.93) < 1e-5

    # Invalid CH1 is the firmware's own loss indicator. Also test a silent USB
    # transport. A moving car should coast, but neither command may stay latched.
    for loss in ('lost', None):
        sample(loss)
        wait("!probe().armed && probe().source == null && !probe().input.throttle && !probe().input.steer")
        sample('forward')
        wait("probe().valid > 4 && probe().source === 99")
        held = js('probe()')
        wait(f"probe().time > {held['time']} + .15")
        blocked = js('probe()')
        assert not blocked['armed'] and blocked['input']['throttle'] == 0
        assert blocked['speed'] <= held['speed'] + .01
        sample('rest')
        wait("probe().armed && !probe().input.throttle")
        sample('check')
        wait("probe().input.throttle > .45 && probe().input.steer < -.45 && probe().speed > .25")
        print('Recovered after', loss or 'USB silence', 'through neutral')

    sample('rest')
    assert js('probe().damage === 0 && probe().resets === 0')
    click('[data-action=pause]')
    click('#pauseUSB')
    page.wait_for_selector('.pad-clear')
    assert js("document.querySelector('#receiver').open")
    click('#serialOpen')
    wait("tx.closed === 1 && !document.querySelector('#serialValue').textContent")
    page.wait_for_selector('.pad-clear', state='hidden')
    assert js('tx.requests === 1 && !probe().armed')
    assert not errors, errors
    print('ESP32 Classic OK', channel_text, 'speed', round(moving['speed'],3), 'm/s,',
          'steering', round(moving['input']['steer'],3), 'gas', round(moving['input']['throttle'],3))


if __name__ == '__main__':
    with subprocess.Popen(['node','relay.mjs'], cwd=ROOT, stdout=subprocess.PIPE, text=True,
                          env={**os.environ,'HOST':'127.0.0.1','PORT':'0'}) as srv:
        try:
            srv.stdout.readline()
            url = srv.stdout.readline().strip()
            assert url.startswith('http://127.0.0.1:'), url
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(headless=True)
                check(browser.new_page(viewport={'width':960,'height':640}), url)
                browser.close()
        finally:
            srv.terminate()
