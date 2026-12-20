"""Full club race and pit-stop controls. Run: python3 test/pit.py

Needs Node, Playwright and Chromium. Only the standard gamepad is virtual.
The test drives into the real track barrier and waits on the game's normal clock.
"""
from os import environ
from pathlib import Path
from subprocess import Popen, PIPE

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
GAMEPAD = """
const controller = {id:'Test gamepad', mapping:'standard', index:0, connected:true,
  axes:[0,0,0,0],buttons:Array.from({length:17},()=>({value:0}))}
Object.defineProperty(navigator,'getGamepads',{value:()=>[controller]})
window.pressB = pressed => {controller.buttons[1].value = Number(pressed)}
"""
# Expose a read-only snapshot to this test tab. No writes to race state, clock,
# battery, physics or input queue, including while waiting in the pits.
PROBE = """
window.pitState = () => {
  if(!race)return null
  const c = race.cars[player]
  const {damage,soc,inPit,repair,resets,progress,offTrack,broken,gearBroken,speed,y}=c
  return {track:race.track.id, length:race.track.length, time:race.time, countdown,
    damage,soc,inPit,repair,resets,progress,offTrack,broken,gearBroken,speed,y,
    lostShell:!!c.shell,armed:pad.armed}
}
"""


def check(page, url):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script(GAMEPAD)
    page.route('**/main.js', lambda route: route.fulfill(
        content_type='text/javascript', body=route.fetch().text()+'\n'+PROBE))
    page.set_default_timeout(9000)
    page.goto(url)
    wait = page.wait_for_function
    keys = page.keyboard

    def state():
        return page.evaluate('pitState()')

    page.click('[data-mode="solo"]')
    page.click('#track')
    page.click('[data-track="virage"]')
    page.click('#tune')
    page.focus('#charge')
    keys.press('Home')
    for _ in range(7):
        keys.press('ArrowRight')
    assert page.input_value('#charge') == '50'
    assert page.inner_text('#chargeOut') == '50%'
    page.click('#done')
    page.click('#start')

    for command in ('Shift+r', 'b', 'gamepad B'):
        if command != 'Shift+r':
            keys.press('Escape')
            page.click('#restart')
        wait('pitState()?.countdown > 0')
        start = state()
        assert start['track']=='virage' and 11 < start['length'] < 12
        assert start['soc']==.5 and not start['damage'] and not start['resets']
        wait('pitState().time > 0 && pitState().armed', timeout=16000)
        assert '50,0%' in page.inner_text('#batteryData')

        # Drive straight through the first bend, then let the chassis settle.
        keys.down('w')
        try:
            wait('pitState().speed > .6')
            wait('pitState().damage > .01')
        finally:
            keys.up('w')
        wait('pitState().y === 0 && pitState().speed < .05')
        hit = state()
        assert hit['damage'] > .01 and hit['soc'] < .5
        assert page.is_visible('#pitButton')

        keys.press('r')
        wait('pitState().resets === 1 && pitState().repair > 0')
        assert 'Возврат' in page.inner_text('#message')
        wait('pitState().repair === 0')
        recovered = state()
        assert not recovered['inPit'] and not recovered['offTrack']
        assert recovered['damage'] == hit['damage']
        assert 0 <= hit['soc'] - recovered['soc'] < .001
        for key in ('broken', 'gearBroken', 'lostShell'):
            assert recovered[key] == hit[key]

        if command == 'gamepad B':
            page.evaluate('pressB(true)')
        else:
            keys.press(command)
        wait('pitState().inPit && pitState().repair > 0')
        servicing = state()
        assert servicing['resets'] == 2 and servicing['damage'] == hit['damage']
        assert servicing['soc'] < .5 and 'В боксах' in page.inner_text('#message')
        assert page.is_hidden('#pitButton')
        if command == 'gamepad B':
            page.evaluate('pressB(false)')

        wait('!pitState().inPit && pitState().repair === 0', timeout=30000)
        done = state()
        assert done['time'] - servicing['time'] >= servicing['repair'] - 1e-5
        assert done['resets'] == 2 and abs(done['progress'] - recovered['progress']) < .001
        assert not any(done[k] for k in ('damage','broken','gearBroken','lostShell'))
        assert done['soc'] >= .999 and '100,0%' in page.inner_text('#batteryData')
        assert page.is_hidden('#pitButton')
        print(f"{command}: R kept {hit['damage']:.1%} damage, service restored health and charge "
              f"in {done['time'] - servicing['time']:.2f} s", flush=True)
    assert not errors, errors


if __name__ == '__main__':
    with Popen(['node', 'relay.mjs'], cwd=ROOT, env={**environ,'HOST':'127.0.0.1','PORT':'0'},
               stdout=PIPE, text=True) as srv:
        try:
            srv.stdout.readline()
            url = srv.stdout.readline().strip()
            assert url.startswith('http://127.0.0.1:'), url
            with sync_playwright() as pw:
                browser = pw.chromium.launch(headless=True)
                check(browser.new_page(viewport={'width':960,'height':640}), url)
                browser.close()
        finally:
            srv.terminate()
