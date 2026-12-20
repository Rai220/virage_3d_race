"""Headless calibration test using browser events and virtual devices, no USB permission needed."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HARNESS = """
<!doctype html><html lang="ru"><meta charset="utf-8">
<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="inputs.css">
<dialog id="dialog"><div class="content"><div id="host"></div></div></dialog>
<script type="module">
import {Controls} from './inputs.js'
import {Receiver} from './serial.js'
const d = window.device = Object.assign(new EventTarget(), {
  vendorId:0x1209, productId:0x2020, productName:'USB RC',
  collections:[{usagePage:1,usage:4,inputReports:[{reportId:1,items:[
    {reportCount:2,reportSize:16,logicalMinimum:1000,logicalMaximum:2000,usages:[0x10030,0x10031]},
    {reportCount:2,reportSize:1,logicalMinimum:0,logicalMaximum:1,usages:[0x90001,0x90002]}]}]}],
  open:async()=>{d.opened=true},close:async()=>{d.opened=false}
})
Object.defineProperty(navigator,'hid',{value:Object.assign(new EventTarget(),{requestDevice:async()=>[d]})})
const pad = window.pad = {id:'USB RC (Vendor: 1209 Product: 2020)',index:0,connected:true,
  axes:[0,0,0,0],buttons:Array.from({length:12},()=>({value:0})),mapping:'standard'}
Object.defineProperty(navigator,'getGamepads',{value:()=>[pad]})
window.signal=(x=1450,y=1550,key=0)=>{
  const data=new DataView(new ArrayBuffer(5))
  data.setUint16(0,x,true)
  data.setUint16(2,y,true)
  data.setUint8(4,key)
  d.dispatchEvent(Object.assign(new Event('inputreport'),{device:d,reportId:1,data}))
}
window.detach=()=>navigator.hid.dispatchEvent(Object.assign(new Event('disconnect'),{device:d}))
const rx = new Receiver()
let clock = 0
window.pulses=(steer,gas)=>{
  const packet = new Uint8Array(32)
  packet.set([32,64])
  const view = new DataView(packet.buffer)
  for(let i=0;i<14;i++) view.setUint16(2+i*2,i===0 ? steer : i===1 ? gas : 1500,true)
  view.setUint16(30,65535-packet.reduce((x,y)=>x+y),true)
  rx.feed(packet,clock+=8)
}
window.loseSignal=()=>{clock+=300}
window.pits=0
window.ctrl=new Controls({external:()=>rx.pad(clock),onPit:()=>window.pits++})
document.querySelector('dialog').showModal()
ctrl.panel(document.querySelector('#host'))
</script></html>
"""


def check(page):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def serve(route):
        path = route.request.url.split('http://127.0.0.1/')[-1]
        if path in ('inputs.js', 'hid.js', 'serial.js', 'style.css', 'inputs.css', 'assets/golos.woff2'):
            route.fulfill(path=ROOT / path)
        elif not path:
            route.fulfill(content_type="text/html", body=HARNESS)
        else:
            route.abort()

    page.route('**/*', serve)
    page.goto('http://127.0.0.1/')
    page.wait_for_selector('.pad-go')
    js = page.evaluate
    assert js("ctrl.status().source") == 'gamepad'
    js('pad.buttons[7].value=.535')
    page.wait_for_function("document.querySelectorAll('.pad-meters output')[1].textContent==='50%'")
    js('pad.buttons[7].value=0')
    page.click('.pad-hid')
    page.wait_for_function("ctrl.status().source==='hid'")
    assert not js('ctrl.status().ready')
    js('signal()')
    page.wait_for_selector('.pad-axes output')
    assert page.locator('option').count() == 2  # disabled + one RC, despite two APIs
    assert page.locator('.pad-axes output').all_text_contents() == ['-10%', '10%']
    js('signal(1450,1550,2)')
    page.wait_for_function("document.querySelector('.pad-buttons').textContent.includes('2 (100%)')")
    js('signal()')
    page.click('.pad-go')
    page.click('.pad-go')
    page.wait_for_selector('.pad-go:disabled')
    for i, value in enumerate(['1900,1550','1100,1550','1450,1050','1450,1970']):
        if i == 1:
            js('signal(1900,1550)')
            page.wait_for_function("document.querySelector('.pad-step output').textContent.includes('занято')")
            assert page.is_disabled('.pad-go')
        js(f'signal({value})')
        page.wait_for_selector('.pad-go:enabled')
        js('signal()')
        page.click('.pad-go')
    for _ in range(4):
        page.click('.pad-skip')
    assert 'боксах' in page.inner_text('.pad-step strong')
    js('signal(1450,1550,2)')
    page.wait_for_selector('.pad-go:enabled')
    js('signal()')
    page.click('.pad-go')
    page.wait_for_selector('.pad-clear')
    assert js('ctrl.status().ready && ctrl.status().calibrated')
    js("""const dead=document.querySelector('.pad-dead input');dead.value=10;
        dead.dispatchEvent(new Event('input'));signal(1675,1300)""")
    page.wait_for_function("document.querySelector('.pad-meters output').textContent==='-44%'")
    assert page.locator('.pad-meters output').all_text_contents() == ['-44%','44%','0%']
    assert js('dialog.scrollWidth<=dialog.clientWidth')
    js('ctrl.unmount(); signal(); ctrl.read(); signal(1675,1300)')
    v = js('ctrl.read()')
    assert abs(v['steer']+4/9)<1e-6 and abs(v['throttle']-4/9)<1e-6
    js('detach()')
    assert js('ctrl.read()') == {'steer':0,'throttle':0,'brake':0}
    assert not js('ctrl.status().connected || device.opened')
    page.reload()
    page.click('.pad-hid')
    page.wait_for_function("ctrl.status().source==='hid'")
    js('signal()')
    page.wait_for_selector('.pad-clear')
    assert js('ctrl.status().ready && ctrl.status().calibrated')
    assert page.input_value('.pad-dead input') == '10'
    assert 'Кнопка 2' in page.inner_text('.pad-bindings span:last-child')
    page.click('.pad-pit')
    page.click('.pad-go')
    js('signal(1450,1550,1)')
    page.wait_for_selector('.pad-go:enabled')
    js('signal()')
    page.click('.pad-go')
    assert 'Кнопка 1' in page.inner_text('.pad-bindings span:last-child')
    js('ctrl.unmount();ctrl.read();signal(1675,1300,1);ctrl.read()')
    assert js('ctrl.read()') == v
    assert js('pits') == 1
    js('signal();ctrl.panel(document.querySelector("#host"))')
    js('ctrl.selectExternal()')
    assert not js('ctrl.status().connected')
    js('pulses(1500,1850);pulses(1500,1850)')
    page.wait_for_function("document.querySelector('.pad-ui select').value==='99'")
    assert js('ctrl.status().source') == 'serial'
    assert page.locator('.pad-axes output').all_text_contents() == ['0%','50%'] + ['0%']*12
    js('pulses(1500,1500)')
    page.click('.pad-go')
    page.click('.pad-go')
    for pulse in ['1000,1500','2000,1500','1500,2000','1500,1000']:
        js(f'pulses({pulse})')
        page.wait_for_selector('.pad-go:enabled')
        js('pulses(1500,1500)')
        page.click('.pad-go')
    page.click('.pad-finish')
    assert js('ctrl.status().calibrated')
    js('ctrl.unmount(); ctrl.read(); pulses(2000,1000)')
    assert js('ctrl.read()') == {'steer':1,'throttle':-1,'brake':0}
    js('loseSignal()')
    assert js('ctrl.read()') == {'steer':0,'throttle':0,'brake':0}
    page.wait_for_selector('.pad-go',state='hidden')
    assert not js('ctrl.status().ready')
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        for width in (960, 360):
            page = browser.new_page(viewport={"width":width, "height":700})
            page.set_default_timeout(4000)
            check(page)
            page.close()
            print('USB panel OK', width)
        browser.close()
