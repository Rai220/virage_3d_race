"""Optional headless Playwright check: real frame loop + simulated standard HID signals."""
from pathlib import Path
from os import environ
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
# Read the pose for a steering controller. The controller can only send stick and trigger signals.
PILOT = """
window.state=()=>race && race.cars[0]
window.drive = false
const virtual = {id:"Test transmitter", mapping:"standard",connected:true,index:0,axes:[0,0],
 buttons:Array.from({length:17},()=>({value:0}))}
Object.defineProperty(navigator,'getGamepads',{value:()=>{
  const c=window.state()
  if(window.drive && c && !c.finished && countdown<=0) {
    const p=race.track.sample(c.s+.265)
    const dx=p.x-c.x,dz=p.z-c.z
    const lateral=dz*Math.cos(c.yaw)-dx*Math.sin(c.yaw)
    const steer=Math.atan(.22*lateral/(dx*dx+dz*dz))/.48
    virtual.axes[0]=Math.sign(steer)*(.07+.93*Math.min(1,Math.abs(steer)))
    virtual.buttons[7].value=.70
  }else{
    virtual.axes[0]=0
    virtual.buttons[7].value=0
  }
  return [virtual]
}})
"""
def test(page, url):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route('**/main.js', lambda route: route.fulfill(
        content_type="text/javascript", body=(ROOT/'main.js').read_text() + PILOT))
    page.goto(url)
    page.click('[data-mode="solo"]')
    page.select_option('#soloGhost','club')
    page.click('[data-step="laps"][data-inc="-1"]')
    page.click('#start')
    page.evaluate('window.drive=true')
    page.keyboard.press('t')
    page.wait_for_selector('#axleChart:visible')
    page.wait_for_function('state().speed > .5 && state().wheels.every(w=>w.spin>0)')
    page.keyboard.press('t')
    page.wait_for_selector('#axleChart', state='hidden')
    page.wait_for_selector('#standings', timeout=41000)
    result = page.evaluate('state()')
    print("Lap", result['laps'], "recoveries", result['resets'], "damage", result['damage'])
    assert result["finished"] and len(result["laps"])==2 and not result['resets']
    assert result["damage"] < .05
    page.click('#content summary')
    with page.expect_download() as download:
        page.click('#export')
    rows=Path(download.value.path()).read_text(encoding='utf-8-sig').splitlines()
    assert len(rows)==3
    temp = rows[0].split(';').index('Мотор на отсечке, °C')
    readings = [float(row.split(';')[temp].replace(',','.')) for row in rows[1:]]
    assert 22 < readings[0] < readings[1] < 80
    for row in rows[1:]:
        parts=[float(x.replace(',','.')) for x in row.split(';')[-4:]]
        assert abs(sum(parts[:3])-parts[3])<.003, parts
    page.click('#leave')
    page.reload()
    page.click('[data-action=records]')
    assert 'LDRC' in page.inner_text('#content')
    assert not errors, errors


if __name__ == '__main__':
    with Popen(['node','relay.mjs'], cwd=ROOT, env={**environ,'HOST':'127.0.0.1','PORT':'0'},
               stdout=PIPE, text=True) as srv:
        try:
            srv.stdout.readline()
            url=srv.stdout.readline().strip()
            with sync_playwright() as playwright:
                browser=playwright.chromium.launch(args=['--enable-unsafe-swiftshader'])
                test(browser.new_page(viewport={"width":960,"height":580}),url)
                browser.close()
        finally:
            srv.terminate()
