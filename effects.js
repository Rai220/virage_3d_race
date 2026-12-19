// Carpet scuffs and a few loose fibres. All coordinates are in real metres.
// Neither the simulation nor the replay stream is modified by this pass.
import {specs} from './sim.js'

const vertex = `
attribute vec3 point, ink;
uniform vec3 eye, forward, right, up;
uniform vec2 lens;
uniform float overview;
varying vec3 pigment;
void main(){
  vec3 v=point-eye;
  float d=dot(v,forward);
  gl_Position=vec4(dot(v,right)*lens.x,dot(v,up)*lens.y,d*1.0004-mix(.012,.28,overview),d);
  pigment=ink;
}`
const fragment = `
precision mediump float;
varying vec3 pigment;
void main(){
  float soft=1.-smoothstep(.12,1.,dot(pigment.yz,pigment.yz));
  vec3 rgb=pigment.x<0. ? vec3(.82,.78,.69) : vec3(.045,.050,.063);
  gl_FragColor=vec4(rgb,soft*abs(pigment.x));
}`

const MARKS=384, FIBRES=32, LIFE=1.45
const clamp=v=>Math.max(0,Math.min(v,1))
const ring=n=>Array.from({length:n},()=>({}))

export function createEffects(gl, program, attrs){
  const pass=gl.createProgram()
  for(const [kind,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(kind)
    gl.shaderSource(shader,src)
    gl.compileShader(shader)
    gl.attachShader(pass,shader)
    gl.deleteShader(shader)
  }
  gl.bindAttribLocation(pass,attrs[0],'point')
  gl.bindAttribLocation(pass,attrs[1],'ink')
  gl.linkProgram(pass)
  if(!gl.getProgramParameter(pass,gl.LINK_STATUS)){
    const message=gl.getProgramInfoLog(pass)
    gl.deleteProgram(pass)
    throw Error(message)
  }
  const vectors=['eye','forward','right','up']
  const uniform=Object.fromEntries([...vectors,'lens','overview'].map(k=>[k,gl.getUniformLocation(pass,k)]))
  const buffer=gl.createBuffer()
  const data=new Float32Array((MARKS+FIBRES)*6*6)
  const marks=ring(MARKS),dust=ring(FIBRES),history=[]
  let owner,clock,start,count,particle,alive,cursor,seed,allocated=false

  function reset(){
    owner=null
    clock=start=count=particle=alive=0
    history.length=0
    seed=149
  }
  reset()
  // Isolate cosmetic variation from all other sources of randomness.
  function random(){
    seed=seed*16807%2147483647
    return seed/2147483647
  }

  function impact(track,c,h){
    const pulse=c.impact||0, rise=pulse-h.impact
    h.impact=pulse
    if(pulse<.51 || rise<.24 || clock<h.next || c.y>.055 || c.repair) return
    // A car-to-car bump in the middle of the lane must not shed carpet.
    const edge=track.width*.5
    if(Math.abs(c.d)<edge-.104) return
    const p=track.sample(c.s), side=Math.sign(c.d)
    const nx=-Math.sin(p.yaw)*side, nz=Math.cos(p.yaw)*side
    h.next=clock+.25
    const n=2+Math.floor(3*pulse)
    for(let k=0;k<n;k++){
      const f=dust[particle]
      particle=(particle+1)%FIBRES
      alive=Math.min(FIBRES,alive+1)
      const along=(random()-.5)*.055, kick=.13+random()*.32
      f.x=p.x+nx*(edge-.006)+nz*along
      f.z=p.z+nz*(edge-.006)-nx*along
      f.vx=c.vx*.12-nx*kick+(random()-.5)*.24
      f.vz=c.vz*.12-nz*kick+(random()-.5)*.24
      f.vy=(.36+random()*.57)*pulse
      f.size=.0009+.0012*random()
      f.born=clock
    }
  }

  function tyre(prev,x,z,a){
    const dx=x-prev.x,dz=z-prev.z,dist=Math.hypot(dx,dz)
    if(prev.down && dist<.012 && a>0) return
    if(prev.down && dist>.002 && dist<.26){
      // Join adjacent segments at their original edge, even as the car rotates.
      const w=.0052/dist, u=-dz*w,v=dx*w
      const m=marks[(start+count)%MARKS]
      if(count===MARKS) start=(start+1)%MARKS
      else count++
      m.born=clock
      m.x=prev.x;m.z=prev.z;m.u=prev.u??u;m.v=prev.v??v;m.a=prev.a
      m.x2=x;m.z2=z;m.u2=u;m.v2=v;m.a2=a
      prev.u=u;prev.v=v
    }else{
      prev.u=prev.v=null
    }
    prev.a=prev.down?a:0
    prev.down=a>0
    prev.x=x;prev.z=z
  }

  function observe(track,c,i){
    const h=history[i]??={impact:0,next:0,contacts:ring(4)}
    impact(track,c,h)
    const grounded=!c.flipped && !c.offTrack && !c.repair && !c.inPit && !c.finished && c.y<.001
    const s=specs[c.config.model], co=Math.cos(c.yaw), si=Math.sin(c.yaw)
    for(let k=0;k<4;k++){
      const prev=h.contacts[k], wheel=c.wheels?.[k]
      if(!grounded || !wheel || !wheel.load || h.resets!==c.resets){
        prev.down=false
        continue
      }
      const slip=clamp((wheel.skid-.45)/.55)*clamp((c.speed-.48)/.72)
      if(!slip && !prev.down) continue
      const load=clamp(wheel.load/(s.mass*9.81*.25))
      const x=k<2?s.wheelbase*.5:-s.wheelbase*.5
      const z=k%2?s.track*.5:-s.track*.5
      tyre(prev,c.x+co*x-si*z,c.z+si*x+co*z,.35*slip*load)
    }
    h.resets=c.resets
  }

  function put(x,y,z,a,u,v){
    data[cursor++]=x;data[cursor++]=y;data[cursor++]=z
    data[cursor++]=a;data[cursor++]=u;data[cursor++]=v
  }
  function strip(m){
    const age=(clock-m.born)/LIFE
    const fade=1-age*age*(3-2*age), a=m.a*fade,b=m.a2*fade
    const y=.00038
    put(m.x-m.u,y,m.z-m.v,a,-1,0)
    put(m.x+m.u,y,m.z+m.v,a,1,0)
    put(m.x2+m.u2,y,m.z2+m.v2,b,1,0)
    put(m.x-m.u,y,m.z-m.v,a,-1,0)
    put(m.x2+m.u2,y,m.z2+m.v2,b,1,0)
    put(m.x2-m.u2,y,m.z2-m.v2,b,-1,0)
  }
  function fibre(f,view){
    const t=clock-f.born
    const y=.023+t*(f.vy-4.905*t)
    if(y<=0) return
    const travel=(1-Math.exp(-4*t))*.25
    const x=f.x+f.vx*travel,z=f.z+f.vz*travel
    const a=-.62*clamp(y/.02)*clamp(1-t/.27)
    const right=view.right,up=view.up
    for(const [u,v] of corners){
      const r=f.size*u,h=f.size*v
      put(x+right[0]*r+up[0]*h,y+right[1]*r+up[1]*h,z+right[2]*r+up[2]*h,a,u,v)
    }
  }
  const corners=[[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]

  function render(race,dt,cam,view){
    if(owner!==race){reset();owner=race}
    clock+=dt
    for(let i=0;i<race.cars.length;i++) observe(race.track,race.cars[i],i)
    while(count && clock-marks[start].born>=LIFE){start=(start+1)%MARKS;count--}
    while(alive && clock-dust[(particle+FIBRES-alive)%FIBRES].born>.27) alive--
    if(!count && !alive) return
    cursor=0
    for(let i=0;i<count;i++) strip(marks[(start+i)%MARKS])
    for(let i=1;i<=alive;i++) fibre(dust[(particle+FIBRES-i)%FIBRES],view)
    if(!cursor)return

    // Called immediately after rigid meshes. Reuse their enabled indices and
    // SRC_ALPHA blend function. No depth writes, texture changes or clears.
    const old=view.buffer||gl.getParameter(gl.ARRAY_BUFFER_BINDING)
    gl.useProgram(pass)
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
    if(!allocated){gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);allocated=true}
    gl.bufferSubData(gl.ARRAY_BUFFER,0,data.subarray(0,cursor))
    gl.vertexAttribPointer(attrs[0],3,gl.FLOAT,false,24,0)
    gl.vertexAttribPointer(attrs[1],3,gl.FLOAT,false,24,12)
    for(const k of vectors) gl.uniform3fv(uniform[k],view[k])
    gl.uniform2fv(uniform.lens,view.lens)
    gl.uniform1f(uniform.overview,view.overview)
    gl.enable(gl.BLEND)
    gl.depthMask(false)
    gl.drawArrays(gl.TRIANGLES,0,cursor/6)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER,old)
    gl.vertexAttribPointer(attrs[0],3,gl.FLOAT,false,36,0)
    gl.vertexAttribPointer(attrs[1],4,gl.FLOAT,false,36,12)
  }

  function dispose(){
    reset()
    gl.deleteBuffer(buffer)
    gl.deleteProgram(pass)
  }
  return {reset,render,dispose}
}
