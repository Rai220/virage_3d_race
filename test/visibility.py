"""Pixel coverage of the car in the driver's view. Run with Playwright and Chrome.

The test injects object IDs only in a private tab. For each sampled pose it
compares the chassis + shell alone with the exact same pixels in the full scene.
The ground marker, shadow and HUD are excluded from the vehicle mask.
"""

from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

# IDs on red, no transforms replaced. Save the four view vectors and lens
# in order to read just the projected vehicle's bounding rectangle.
HELPERS = """
  const idLoc=gl.getUniformLocation(program,'testID'), view={}
  gl.disable(gl.DITHER)
  gl.clearColor(0,0,0,1)
  for(const method of ['uniform3f','uniform2f']){
    const native=gl[method].bind(gl)
    gl[method]=(loc,...data)=>{
      for(const k of ['eye','forward','up','right','lens'])if(loc===u[k])view[k]=data
      return native(loc,...data)
    }
  }
  let own=null
  function testID(m){
    return m===own.shell||m===own.chassis?1:people.includes(m)?2:m===gate?3:
      m===stage?4:models.some(b=>b.shell===m||b.chassis===m)?5:
      m===marker?6:radio.includes(m)?7:8
  }
  function reference(c,index) {
    own=models[index]
    const {eye,forward,up,right,lens}=view, W=canvas.width,H=canvas.height
    const dot=v=>(c.x-eye[0])*v[0]+(c.y+.03-eye[1])*v[1]+(c.z-eye[2])*v[2]
    const d=dot(forward)
    const x=W*.5*(1+dot(right)*lens[0]/d), y=H*.5*(1+dot(up)*lens[1]/d)
    const r=Math.ceil(.19*H*.5*lens[1]/Math.max(d-.12,.01))+4
    const l=Math.max(0,Math.floor(x-r)), b=Math.max(0,Math.floor(y-r))
    const w=Math.max(0,Math.min(W,Math.ceil(x+r))-l), h=Math.max(0,Math.min(H,Math.ceil(y+r))-b)
    const read=()=>{
      const p=new Uint8Array(w*h*4)
      if(w&&h)gl.readPixels(l,b,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p)
      return p
    }
    gl.enable(gl.SCISSOR_TEST);gl.scissor(l,b,w,h)
    gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT)
    poseWheels(c)
    draw(own.chassis,c.x,c.y+c.heave,c.z,c.yaw,c.pitch,c.roll,.029)
    draw(own.shell,c.x,c.y+c.heave,c.z,c.yaw,c.pitch,c.roll,.029)
    const mask=read()
    gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT)
    return ()=>{
      const final=read(), hits=Array(9).fill(0)
      let total=0
      for(let i=0;i<mask.length;i+=4)if(Math.round(mask[i]/32)===1){
        hits[Math.round(final[i]/32)]++
        total++
      }
      gl.disable(gl.SCISSOR_TEST)
      const err=gl.getError()
      if(err)throw Error('GL error '+err)
      return {total,hits,pct:total?100*hits[1]/total:0,pixel:[Math.round(x),Math.round(H-y)],eye}
    }
  }
"""


def instrument(src):
    def sub(s, find, repl):
        assert s.count(find) == 1, find
        return s.replace(find, repl)

    src = sub(src, "antialias:true", "antialias:false")
    src = sub(
        src,
        "uniform sampler2D atlas;",
        "uniform float testID; uniform sampler2D atlas;",
    )
    pos = src.index("\n}", src.index("gl_FragColor="))
    src = (
        src[:pos]
        + "\n  if(testID>0.)gl_FragColor=vec4(testID/8.,0.,0.,1.);"
        + src[pos:]
    )
    src = sub(src, "  function draw(m,", HELPERS + "  function draw(m,")
    src = sub(
        src,
        "    gl.drawArrays(",
        "    gl.uniform1f(idLoc,testID(m))\n    gl.drawArrays(",
    )
    src = sub(
        src,
        "    draw(stage)",
        "    if(window.probeSkip)return\n    const finishProbe=reference(c,index)\n    draw(stage)",
    )
    src = sub(
        src,
        "\n  }\n  return {setup,render}",
        "\n    return finishProbe()\n  }\n  return {setup,render}",
    )
    return src


# Move on the physical centre line with a fixed heading tangent. Sample at
# equal arc lengths, internally advancing camera smoothing at ~60 Hz.
RUN = """async cfg=>{
 const {createRace}=await import('./sim.js'),{tracks}=await import('./tracks.js')
 const {createRenderer}=await import('./render.js')
 const canvas=document.querySelector('canvas')
 canvas.width=cfg.width;canvas.height=cfg.height
 const renderer=createRenderer(canvas)
 const gl=canvas.getContext('webgl'), ext=gl.getExtension('WEBGL_debug_renderer_info')
 if(!renderer)throw Error('WebGL unavailable')
 const gpu=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)
 window.runCase=(name,count)=>{
   const t=tracks.find(t=>t.id===name)
   const r=createRace(t,Array.from({length:count},(_,i)=>({model:'ldrc',color:i?'#3381ef':'#ffcc22'})))
   renderer.setup(r)
   const samples=[], v=cfg.speed, dt=t.length/(cfg.n*v)
   const sub=Math.max(1,Math.ceil(60*dt))
   const step=dt/sub
   for(let k=-Math.ceil(.7/step);k<cfg.n*sub;k++){
     const s=t.length*k/(cfg.n*sub)
     r.time=s/v
     for(const c of r.cars){
       const a=t.sample(s+t.length*c.index/count)
       const d=c.index?0:cfg.offset*t.width/2
       const vel=v
       Object.assign(c,{x:a.x-Math.sin(a.yaw)*d,z:a.z+Math.cos(a.yaw)*d,s:a.s,d,
         yaw:a.yaw,speed:vel,vx:vel*Math.cos(a.yaw),vz:vel*Math.sin(a.yaw)})
     }
     window.probeSkip=k<0||k%sub!==0
     const result=renderer.render(r,0,4,true,step,null,{steer:0,throttle:.65},true)
     if(!window.probeSkip) samples.push({...result,s,x:r.cars[0].x,z:r.cars[0].z})
   }
   return samples
 }
 return gpu
}"""


def check(page):
    code = instrument((ROOT / "render.js").read_text())

    def serve(route):
        path = route.request.url.split("http://127.0.0.1/")[-1]
        if not path:
            route.fulfill(
                content_type="text/html", body="<!doctype html><canvas></canvas>"
            )
        elif path == "render.js":
            route.fulfill(content_type="text/javascript", body=code)
        elif path in (
            "sim.js",
            "impacts.js",
            "damage.js",
            "dynamics.js",
            "hall.js",
            "club.js",
            "effects.js",
            "tracks.js",
            "pilot.js",
            "sight.js",
            "battery.js",
            "assets/club.webp",
        ):
            route.fulfill(path=ROOT / path)
        else:
            route.abort()

    page.route("**/*", serve)
    page.goto("http://127.0.0.1/")
    for offset in (0, -0.7, 0.7):
        # Rotate through the same physical path at 2.2 m/s, advancing the
        # camera at >=60 Hz. Only the 360 observation frames are drawn.
        config = dict(width=960, height=540, speed=2.2, n=360, offset=offset)
        page.evaluate(RUN, config)
        for name in ("virage", "hall", "oval", "sprint", "snake", "arena"):
            for count in (4, 6):
                rows = page.evaluate("([t,n])=>runCase(t,n)", [name, count])
                assert len(rows) == config["n"]
                worst = min(rows, key=lambda r: r["pct"])
                print(name, count, offset, "minimum visible %.1f%%" % worst["pct"])
                assert worst["pct"] > 0, worst
                # A physical timing bridge can briefly pass over the roof.
                for row in rows:
                    assert row["hits"][2] + row["hits"][7] < row["total"] / 2, row


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, channel="chrome")
        try:
            check(browser.new_page())
        finally:
            browser.close()
