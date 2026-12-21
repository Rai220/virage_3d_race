"""Check both production renderers on a static mixed grid, with no GPU required."""

from online import node
from playwright.sync_api import sync_playwright

CHECK = """async webgl => {
  const {createRace}=await import('./sim.js')
  const {getTrack}=await import('./tracks.js')
  const canvas=document.createElement('canvas')
  canvas.width=640
  canvas.height=480
  const renderer=webgl ? (await import('./render.js')).createRenderer(canvas)
                       : (await import('./fallback.js')).createFallback(canvas)
  const race=createRace(getTrack('oval'),[
    {model:'ldrc',color:'#ffbc08'}, {model:'wltoys',color:'#378afe',ai:1}
  ])
  race.time=4
  // Look at one rear and one nose, including the surrounding floor.
  race.cars.forEach((c,i)=>Object.assign(c,{x:1.2, z:i ? .095 : -.095, yaw:i ? Math.PI : 0}))
  renderer.setup(race)
  function frame(camera=0,countdown=0){
    renderer.render(race,0,camera,false,1/60,null,{},false,countdown)
    return canvas.toDataURL()
  }
  const base=frame()
  for(const [braking,reverse,empty] of [[1,false,false],[0,true,false],[0,false,true]]){
    for(const c of race.cars) Object.assign(c,{braking,reverse,empty})
    if(frame()!==base) throw Error('Drive state changed car lighting')
  }
  if(webgl && frame(3,1)===frame(3,0)) throw Error('Missing start lights')
  if(webgl && canvas.getContext('webgl').getError()) throw Error('WebGL error')
  // Also guard against an empty canvas or an unchanging frame.
  race.cars[1].z+=.1
  return frame()!==base
}"""


if __name__ == "__main__":
    with node("relay.mjs") as url, sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True, args=["--enable-unsafe-swiftshader"]
        )
        try:
            page = browser.new_page()
            page.goto(url)
            for webgl in (True, False):
                assert page.evaluate(CHECK, webgl)
                print("WebGL" if webgl else "Canvas 2D", "unlit race cars OK")
        finally:
            browser.close()
