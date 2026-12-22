"""Check both production renderers on a static mixed grid, with no GPU required."""

from playwright.sync_api import sync_playwright
from serve import site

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
  // Only the lap timing tag glows, dimly, under the glass. It stays on the chassis.
  const copy=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
  copy.canvas.width=640
  copy.canvas.height=480
  function lamp(){
    frame()
    copy.drawImage(canvas,0,0)
    // The floor around the two cars, inside the red kerbs.
    const {data}=copy.getImageData(...(webgl ? [220,160,300,260] : [290,280,120,70]))
    let count=0
    for(let i=0;i<data.length;i+=4)if(data[i]>120 && data[i]>1.8*Math.max(data[i+1],data[i+2]))count++
    return count
  }
  const [,facing]=race.cars, glow=lamp()
  if(glow<4 || glow>150) throw Error('Timing tag lamp covers '+glow+' pixels')
  facing.shell={x:4,y:0,z:0,yaw:0,roll:0,pitch:0}
  if(!lamp()) throw Error('The lamp has left with the shell')
  facing.shell=null
  // Also guard against an empty canvas or an unchanging frame.
  race.cars[1].z+=.1
  return frame()!==base
}"""


if __name__ == "__main__":
    with site() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True, args=["--enable-unsafe-swiftshader"]
        )
        try:
            page = browser.new_page()
            page.goto(url)
            for webgl in (True, False):
                assert page.evaluate(CHECK, webgl)
                print("WebGL" if webgl else "Canvas 2D", "race cars show the timing tag and no other lights")
        finally:
            browser.close()
