"""Canvas 2D smoke test with WebGL disabled. Run with Python, Playwright and Chrome."""

from os import environ
from pathlib import Path
from subprocess import PIPE, Popen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

# Convert metres to the overview camera's pixels. Measure the displayed game
# canvas rather than an isolated path helper. Ignore the HTML timing overlay.
SAMPLE = """async name => {
  const {tracks}=await import('./tracks.js')
  const t=tracks.find(t=>t.id===name), b=t.bounds
  const canvas=document.querySelector('#view'), ctx=canvas.getContext('2d')
  const w=canvas.width,h=canvas.height
  const scale=Math.min(.9*w/(b.maxX-b.minX+.16),.76*h/(b.maxZ-b.minZ+.16))
  const pixel=(x,z)=>Array.from(ctx.getImageData(
    Math.round(.5*w+scale*(x-(b.minX+b.maxX)/2)),
    Math.round(.52*h+scale*(z-(b.minZ+b.maxZ)/2)),1,1
  ).data).slice(0,3)
  if(!t.rails)return {surface:pixel(3,0)}
  return {
    straight:pixel(1.7,.05), corner:pixel(.50-.45*.6,.50-.45*.8),
    infield:pixel(3.20,1.10), surface:pixel(.5,1.6),
    gate:pixel(t.gate.x+.014,t.gate.z), post:pixel(t.gate.x,.05),
    black:pixel(3.2-.026,2.5-.389), white:pixel(3.2+.026,2.5-.389)
  }
}"""


def check(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    assert page.evaluate("document.createElement('canvas').getContext('webgl')===null")
    page.click("[data-action=sound]")
    page.click("[data-action=settings]")
    page.select_option("#quality", "high")
    page.click("#done")
    page.click("[data-mode=solo]")
    page.locator("#soloLine").uncheck()
    page.click("#start")
    page.wait_for_function("document.querySelector('#lap').textContent.includes('/')")
    data = page.evaluate(SAMPLE, "virage")
    assert min(data["straight"]) > 190, data
    assert data["corner"][0] > 210 and data["corner"][1] < 100, data
    assert min(data["infield"]) > 120 and max(data["surface"]) < 100, data
    assert max(data["gate"]) < 45 and data["post"][0] > 120, data
    assert max(data["black"]) < 50 and min(data["white"]) > 210, data
    page.keyboard.down("w")
    page.wait_for_function("+document.querySelector('#kmh').textContent > 1")
    page.keyboard.up("w")
    page.keyboard.press("c")
    page.locator("#map").wait_for(state="visible")
    page.keyboard.press("Escape")
    page.click("#leave")
    page.click("#track")
    page.click("[data-track=oval]")
    page.click("#start")
    page.keyboard.press("c")
    page.locator("#map").wait_for(state="hidden")
    oval = page.evaluate(SAMPLE, "oval")
    assert max(abs(a-b) for a, b in zip(oval["surface"], [72, 78, 88])) < 5, oval
    assert not errors, errors
    print("Canvas 2D, WebGL disabled, club and oval checks passed", data, oval)


if __name__ == "__main__":
    with Popen(["node", "relay.mjs"], cwd=ROOT, stdout=PIPE, text=True,
               env={**environ, "HOST":"127.0.0.1", "PORT":"0"}) as server:
        try:
            server.stdout.readline()
            address = server.stdout.readline().strip()
            with sync_playwright() as p:
                browser = p.chromium.launch(channel="chrome", headless=True,
                    args=["--disable-webgl", "--disable-webgl2"])
                try:
                    check(browser.new_page(viewport={"width":1280,"height":800}), address)
                finally:
                    browser.close()
        finally:
            server.terminate()
