"""Exercise the two lesson rigs and wheel alignment in a real browser without remote media."""
from pathlib import Path
from os import environ
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]


def check(page,url):
    errors=[]
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(7000)
    page.goto(url)
    page.click('header nav #explore')
    page.wait_for_selector('#pins button:visible')
    for model,expected in [('ldrc',12),('wltoys',13)]:
        page.click('[data-wmodel="'+model+'"]')
        assert page.locator('#workParts button').count()==expected
        page.wait_for_selector('#pins button:visible')
        page.click('#workParts [data-part="3"]')
        assert 'Редуктор' in page.inner_text('#lessonCopy')
        page.locator('#benchGas').fill('55')
        page.locator('#benchSteer').fill('16')
        if model=='wltoys':
            page.locator('#benchBump').fill('4')
        page.click('#angleTab')
        page.locator('#benchToe').fill('6')
        page.wait_for_function("""()=>{
          const a=document.getElementById('axes')
          return a.style.display==='block' && a.firstChild.getAttribute('d')!==a.lastChild.getAttribute('d')
        }""")
        page.locator('#benchCamber').fill('-8')
        page.wait_for_function("document.querySelector('#axes').style.display==='block' && document.querySelector('#benchCamberVal').value==='-8°'")
        page.click('#partsTab')
        page.click('#teach')
        assert 'Кузов' in page.inner_text('#lessonCopy')
        page.click('#teach')
        page.click('[data-stage="1"]')
        page.wait_for_selector('#pins button:visible')
        assert page.evaluate("document.querySelector('#workshop').scrollWidth<=document.querySelector('#workshop').clientWidth")
    page.keyboard.press('Escape')
    page.wait_for_selector('#workshop',state='hidden')
    assert not errors,errors
    print('Workshop OK',page.viewport_size)


if __name__=='__main__':
    with Popen(['node','relay.mjs'], cwd=ROOT, env={**environ,'HOST':'127.0.0.1','PORT':'0'},stdout=PIPE,text=True) as srv:
        try:
            srv.stdout.readline()
            url=srv.stdout.readline().strip()
            with sync_playwright() as p:
                browser=p.chromium.launch(args=['--enable-unsafe-swiftshader'])
                for w,h in [(1366,768),(390,844)]:
                    page=browser.new_page(viewport={'width':w,'height':h})
                    check(page,url)
                    page.close()
                browser.close()
        finally:
            srv.terminate()
