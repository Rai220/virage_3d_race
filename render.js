// A tiny WebGL 1 renderer. Static geometry is baked once per track. All quantities in metres.
import {specs} from './sim.js'
import {transmitter,pilotSleeve,neighbour} from './pilot.js'
const {cos,sin,PI,min,max}=Math
const vs=`
attribute vec3 p; attribute vec4 tint; attribute vec2 uv;
uniform vec3 eye,forward,right,up,pos,X,Y,Z;
uniform vec2 lens; uniform float overview;
varying vec4 col; varying vec2 tex; varying float dist;
void main() {
  vec3 w=pos+X*p.x+Y*p.y+Z*p.z;
  vec3 v=w-eye;
  float d=dot(v,forward);
  gl_Position=vec4(dot(v,right)*lens.x,dot(v,up)*lens.y,d*1.0004-mix(.012,.28,overview),d);
  col=tint; tex=uv; dist=d*(1.-overview);
  if(tint.a>.5 && tint.a<1.5) {
    // Pools of light from fluorescent fixtures in the club hall.
    col.rgb*=.94+.085*cos(w.x*3.5+w.z*1.6)+.07*cos(w.z*5.8-w.x*1.7);
  }
}`
const fs=`
precision mediump float;
varying vec4 col; varying vec2 tex; varying float dist;
uniform sampler2D atlas; uniform float ghost;
void main(){
  vec3 c=col.rgb;
  float a=1.;
  if(col.a<-.5){
    float r=length(max(abs(tex-.5)-vec2(.27,.22),vec2(0.)));
    a=.77*(1.-smoothstep(0.,.23,r));
  }else if(col.a>1.5){
    c*=texture2D(atlas,tex).rgb;
  }else if(col.a>.5){
    vec2 tile=fract(tex);
    float grain=texture2D(atlas,vec2(tile.x*.49+.005,tile.y*.49+.505)).r;
    float seam=min(min(tile.x,1.-tile.x),min(tile.y,1.-tile.y));
    c*=.69+.63*grain-.13*(1.-smoothstep(.0,.003,seam))*max(0.,1.-dist*.45);
  }
  if(ghost>.5){c=vec3(.40,.90,1.)*.7+.3*c;a=.20;}
  gl_FragColor=vec4(mix(c,vec3(.60,.67,.77),smoothstep(2.5,16.,dist)*.48),a);
}`
const rgb=n=>[(n>>16&255)/255,(n>>8&255)/255,(n&255)/255]
const V=[[0,0],[1,0],[1,1],[0,1]]
class Mesh{
  buf=[]
  quad(a,b,c,d,color,light=1,type=0,uv=V){
    const [r,g,h]=rgb(color),points=[a,b,c,d]
    for(const i of [0,1,2,0,2,3]){
      const p=points[i], k=light*(p[3]??1)
      this.buf.push(p[0],p[1],p[2],r*k,g*k,h*k,type,...uv[i])
    }
  }
  box(x,y,z,w,h,l,color){
    const a=x-w/2,b=x+w/2,c=z-l/2,d=z+l/2,e=y+h
    const p=[a,y,c],q=[b,y,c],r=[b,y,d],s=[a,y,d],P=[a,e,c],Q=[b,e,c],R=[b,e,d],S=[a,e,d]
    this.quad(P,Q,R,S,color)
    this.quad(p,q,Q,P,color,.76);this.quad(s,r,R,S,color,.92)
    this.quad(p,s,S,P,color,.85);this.quad(q,r,R,Q,color,.7)
    this.quad(p,q,r,s,color,.45)
  }
  label(a,b,c,d,u,v,w,h){
    this.quad(a,b,c,d,0xffffff,1,2,[[u,v],[u+w,v],[u+w,v+h],[u,v+h]].map(q=>q.map(x=>x/512)))
  }
  dot(x,y,z,r,c,n=8){
    const p=[x,y,z]
    for(let i=0;i<n;i++){
      const a=i*PI*2/n,b=(i+1)*PI*2/n
      this.quad(p,[x+r*cos(a),y,z+r*sin(a)],[x+r*cos(b),y,z+r*sin(b)],p,c)
    }
  }
}
function makeAtlas(gl){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#121824';ctx.fillRect(0,0,512,512)
  ctx.textAlign='center'
  ctx.fillStyle='#ffcc21';ctx.font='italic 82px Russo,Arial';ctx.fillText('ВИРАЖ',256,94)
  ctx.fillStyle='#eaeaea';ctx.font='italic 61px Russo,Arial';ctx.fillText('RC  RACING',256,216)
  const noise=ctx.createImageData(256,256)
  let seed=123
  for(let i=0;i<noise.data.length;i+=4){
    seed=seed*16807%2147483647
    noise.data.set([55+seed%144,0,0,255],i)
  }
  ctx.putImageData(noise,0,256)
  ctx.fillStyle='white';ctx.fillRect(256,256,128,128)
  ctx.fillStyle='black';ctx.font='italic 83px Russo,Arial';ctx.fillText('28',320,350)
  ctx.fillStyle='#eef1f7';ctx.fillRect(256,384,256,128)
  ctx.fillStyle='#161920';ctx.font='italic 47px Russo,Arial'
  const numbers=['07','42','31','53','16']
  numbers.forEach((text,i)=>ctx.fillText(text,298+84*(i%3),433+64*Math.floor(i/3)))
  const texture=gl.createTexture()
  function upload(){
    gl.bindTexture(gl.TEXTURE_2D,texture)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,canvas)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
  }
  upload()
  const logo=new Image()
  logo.onload=()=>{ctx.drawImage(logo,384,256,128,128);upload()}
  logo.src=new URL('assets/club.webp',import.meta.url)
}
const lateral=(p,d,y=0,a=1)=>[p.x-sin(p.yaw)*d,y,p.z+cos(p.yaw)*d,a]
function road(t){
  const m=new Mesh(), line=new Mesh(), gate=new Mesh(), w=t.width/2, points=t.points
  const {minX,maxX,minZ,maxZ}=t.bounds
  const X=(minX+maxX)/2,Z=(minZ+maxZ)/2
  const W=maxX-minX+2,H=maxZ-minZ+2
  for(let x=0;x<W;x+=.28)for(let z=0;z<H;z+=.28){
    function floor(u,v){
      const shade=min(1,.52+min(u,W-u,v,H-v)*1.25)
      return [X-W/2+u,-.004,Z-H/2+v,shade]
    }
    const pts=[floor(x,z),floor(x+.28,z),floor(x+.28,z+.28),floor(x,z+.28)]
    m.quad(...pts,0x5e6671,1,1,pts.map(p=>[p[0]*1.6,p[2]*1.6]))
  }
  for(let i=0;i<points.length;i++){
    const p=points[i],q=points[(i+1)%points.length]
    function ribbon(a,b,h,j,col,k=1,l=1,mat=0){
      const corners=[lateral(p,a,h,k),lateral(q,a,h,k),lateral(q,b,j,l),lateral(p,b,j,l)]
      m.quad(...corners,col,1,mat,mat?corners.map(v=>[v[0]*2,v[2]*2]):V)
    }
    for(const side of [-1,1]){
      const edge=w*side
      ribbon(0,edge*.85,0,0,0x484d55,1.09,.99,1)
      ribbon(edge*.85,edge,0,0,0x484d55,.99,.63,1)
      ribbon(edge-side*.016,edge-side*.012,.0006,.0006,0xcaced3)
      const red=Math.floor(p.s/.20)%2===0, rail=red?0xed3740:0xe2e5ed
      ribbon(edge,edge,-.003,.024,rail,.50,.83)
      ribbon(edge,edge+side*.003,.024,.027,rail,.93,1.12)
      ribbon(edge+side*.003,edge+side*.034,.027,.027,rail)
      ribbon(edge+side*.034,edge+side*.034,.027,-.004,rail,.67,.55)
      if(!p.k || Math.abs(1/p.k)>w+.10)
        ribbon(edge+side*.034,edge+side*.084,-.0036,-.0036,0x5e6671,.48,1,1)
      if(i%6===1){
        const [x,y,z]=lateral(p,edge+side*.019,.0271)
        m.dot(x,y,z,.0075,0x404653)
      }
    }
  }
  for(let s=.16;s<t.length-.09;s+=.205){
    const p=t.sample(s),b=t.sample(s+.039)
    for(const k of [-1,1])line.quad(lateral(p,.022*k,.001),lateral(b,0,.001),lateral(t.sample(s+.028),0,.001),lateral(t.sample(s-.011),.022*k,.001),0xf7d557)
  }
  const sx=t.points[0].x
  for(let i=0;i<16;i++)for(let j=0;j<2;j++)m.box(sx+(j-.5)*w/8,0,(i-7.5)*w/8,w/8,.0008,w/8,(i+j)%2?0x1d222a:0xffffff)
  for(const k of [-1,1]){
    for(let j=0;j<3;j++){
      const x=sx-.1-.265*j-(k===1?.055:0),z=min(.125,w*.42)*k
      m.box(x+.09,0,z,.006,.0007,.119,0xd3d7dc)
      for(let side of [-1,1])m.box(x+.067,0,z+.057*side,.05,.0007,.005,0xd3d7dc)
    }
    const z=(w+.018)*k
    for(const d of [-1,1])gate.box(sx+.012*d,.027,z,.007,.213,.016,0x171a20)
    for(let i=0;i<6;i++)gate.box(sx,.033+i*.036,z,.031,.005,.023,0x323742)
  }
  gate.box(sx,.227,0,.04,.075,2*w+.065,0x11161e)
  for(const f of [-1,1]){
    const x=sx+.0201*f
    gate.label([x,.301,.109*f],[x,.301,-.109*f],[x,.246,-.109*f],[x,.246,.109*f],0,0,512,125)
    for(let i=0;i<2;i++)for(let j=0;j<2*Math.floor(w/.011);j++)
      if((i+j)%2)gate.box(x,.227+i*.009,-w+(j+.5)*.011,.0004,.009,.011,0xffffff)
  }
  // Club hall: coloured wall panels, windows, banners, lighting and tyre stacks.
  for(let i=0;i<4;i++){
    const c=cos(PI/2*i),s=sin(PI/2*i),len=(i%2?maxZ-minZ:maxX-minX)+2.2
    const depth=(i%2?maxX-minX:maxZ-minZ)/2+1
    const p=(x,y,z)=>[X+x*c-(z-depth)*s,y,Z+(z-depth)*c+x*s]
    const block=(x,y,z,w,h,d,col)=>m.box(...p(x,y,z),i%2?d:w,h,i%2?w:d,col)
    block(0,-.2,0,len,2.98,.1,0xd7dce1)
    block(0,0,.055,len,.41,.014,0x273342)
    block(0,.41,.055,len,.035,.014,0xf9bf29)
    for(let j=-2;j<3;j++){
      const x=j*len/5
      block(x,.025,.07,len*.198,.32,.025,0x181c24)
      const tag=(j%2===0?0:130)
      m.label(p(x-.46,.31,.084),p(x+.46,.31,.084),p(x+.46,.075,.084),p(x-.46,.075,.084),0,tag,512,121)
      block(x-len/10,0,.08,.09,2.8,.1,0x8794a5)
      if((j+i)%3){
        block(x,.87,.06,len*.17,1.26,.03,0x344252)
        for(let k of [-1,1])block(x+k*len*.041,.92,.08,len*.077,1.16,.03,0xd6f0ff)
        block(x,1.6,.1,len*.17,.04,.03,0x798b9e)
      }else{
        m.label(p(x-.43,1.8,.061),p(x+.43,1.8,.061),p(x+.43,.94,.061),p(x-.43,.94,.061),385,257,126,126)
      }
    }
    for(let j=-3;j<=3;j++){
      const x=.12*j
      block(x,.54,.06,.12,.12,.01,j%2?0x191e29:0xffffff)
      block(x,.66,.06,.12,.12,.01,j%2?0xffffff:0x191e29)
    }
    for(let j=-2;j<=2;j++)for(let l=0;l<3;l++){
      const [x,y,z]=p(-len/2+1.45+j*.075,.02*l,.85)
      if(!l)m.dot(x,-.003,z,.044,0x333a44,12)
      m.dot(x,y+.02,z,.035,0x242933,12)
      m.dot(x,y+.0203,z,.017,0x0d0d13,12)
      for(let a=0;a<12;a++){
        const v=(i,h)=>[x+.035*cos(i*PI/6),y+h,z+.035*sin(i*PI/6)]
        m.quad(v(a,0),v(a+1,0),v(a+1,.019),v(a,.019),j%2&&l===1?0xd9352a:0x242832,.9+.2*sin(a*PI/6))
      }
    }
  }
  return [m,line,gate]
}
export function body(c,index){
  const m=new Mesh(),paint=parseInt(c.color.slice(1),16), blue=c.model==='wltoys'
  const scale=specs[c.model].length/.168
  const glass=0x172436,trim=0x10131a
  // Longitudinal cross sections of the shell in mm. Belt line, roof and glass.
  const rings=[
    [-82,32,25,28,29],[-73,39,31,34,34],[-54,40,32,55,29],[-45,39,32,57,28],
    [-9,39,32,57,28],[0,39,32,55,29],[36,40,32,34,34],[65,40,28,32,35],[82,34,22,25,30]]
  const vertex=(x,y,z)=>[x*.001*scale,y*.001,z*.001]
  for(const side of [-1,1]){
    function slice([x,w,y,h,r]){
      return [vertex(x,6,0),vertex(x,6,(w-3)*side),vertex(x,12,w*side),vertex(x,y,w*side),vertex(x,h,r*side),vertex(x,h+1,0)]
    }
    for(let i=0;i<rings.length-1;i++){
      const a=slice(rings[i]),b=slice(rings[i+1])
      for(let j=0;j<5;j++){
        const window=j===3&&i>=1&&i<=5
        const front=j===4&&(i===1||i===5)
        const shade=[.38,.68,.84,.95,1.07][j]
        const tint=window||front?glass:j<2?trim:paint
        const edge=window||front ? 1.67 : 1.06
        m.quad([...a[j],.84],[...b[j],.89],[...b[j+1],edge],[...a[j+1],edge],tint,shade)
      }
      if(i===0||i===rings.length-2){
        const v=i===0?a:b
        for(let j=1;j<5;j++)m.quad(v[0],v[j],v[j+1],v[j+1],j===1?trim:paint,.85)
      }
    }
    const box=(x,y,z,w,h,l,col)=>m.box(x*.001*scale,y*.001,z*.001*side,w*.001,h*.001,l*.001,col)
    box(-82.4,18,22,2,11,17,0x151822);box(-83.5,20,22,1,8,16,0x930f20)
    box(-84,24,22,1,3,15,0xff2e38);box(-84,21,20,1,1.5,10,0xffca9d)
    box(-82.7,10,26,1,2,9,0xff5647)
    box(-81,5,29,5,3,9,trim)
    box(-79,13,33,6,15,2,trim)
    box(-76,13,34,2,15,1,0xf33936)
    box(-50,56,7,4,1,2,trim)
    box(-28,57,20,33,1.1,3,trim)
    box(82,17,24,2,6,15,0xedfcff)
    box(-67,37,22,6,20,3,trim)
    box(-70,54,38,22,9,2,trim)
    box(-70,61,38,18,1,2,paint)
    box(-70,59,28,19,1,3,paint)
    box(23,32,40,10,6,8,trim)
    box(-16,32,34,5,22,2,trim)
    box(-77,6,20,14,5,6,0x4c525a)
    const decal=(x,y,z)=>vertex(x,y,z*side)
    m.quad(decal(-50,28,40.2),decal(15,12,40.2),decal(-17,12,40.2),decal(-58,26,40.2),trim)
    m.quad(decal(37,35,18),decal(72,30,11),decal(63,33,6),decal(37,35,9),trim)
    m.quad(vertex(-60,47,side*30),vertex(-61,46,side*30),vertex(-61,46,0),vertex(-60,47,0),0x364359)
  }
  m.box(-.07,.0555,0,.020,.004,.078,trim)
  m.box(-.082*scale,.012,0,.002,.009,.029,trim)
  m.box(-.0828*scale,.023,0,.001,.004,.025,trim)
  m.box(-.0834*scale,.0235,0,.001,.002,.005,0xc3c9d3)
  m.box(-.082*scale,.004,0,.003,.005,.068,trim)
  m.box(-.039*scale,.058,-.013,.002,.014,.001,trim)
  m.box(-.072*scale,.0595,0,.002,.0005,.076,0x465162)
  m.box(.082*scale,.008,0,.003,.014,.031,trim)
  m.box(-.083*scale,.014,0,.001,.002,.022,0xaeb6be)
  if(blue)m.box(-.006,.058,0,.014,.003,.023,0x101f37)
  const region=index?[257+84*((index-1)%3),385+64*Math.floor((index-1)/3),82,62]:[257,257,126,126]
  m.label(vertex(-13,58.6,-13),vertex(-13,58.6,13),vertex(-39,58.6,13),vertex(-39,58.6,-13),...region)
  const shell=new Mesh(),chassis=new Mesh()
  shell.buf=m.buf
  m.buf=[]
  for(const side of [-1,1]){
    for(const end of [-1,1]){
      const x=end*specs[c.model].wheelbase/2
      function circle(t,r,z){return [x+r*sin(t*PI/8),.013+r*cos(t*PI/8),z*side]}
      for(let i=0;i<16;i++){
        const a=circle(i,.013,.042),b=circle(i+1,.013,.042)
        m.quad(a,b,circle(i+1,.013,.031),circle(i,.013,.031),trim)
        m.quad(a,b,circle(i+1,.009,.042),circle(i,.009,.042),0x17191f)
        m.quad(circle(i,.009,.042),circle(i+1,.009,.042),circle(0,0,.042),circle(0,0,.042),i%2?0x181e23:blue?0xefefef:0x505360)
      }
    }
  }
  chassis.box(0,.004,0,.147,.005,.058,0x181d25)
  chassis.box(.011,.009,-.016,.077,.014,.022,0x262931)
  chassis.box(.011,.023,-.016,.055,.001,.018,paint)
  chassis.box(-.017,.009,.008,.033,.018,.025,0x9babbc)
  chassis.box(.042,.009,.009,.027,.01,.024,0x227862)
  chassis.box(0,.013,0,.106,.004,.005,0xdfdbcc)
  for(let k of [-1,1]){
    chassis.box(.051*k,.010,0,.012,.007,.074,0x272632)
    chassis.box(.074*k,.006,0,.009,.006,.074,0x171925)
    chassis.box(.052*k,.012,0,.017,.012,.015,0x363f4e)
    for(let f of [-1,1])chassis.box(.05*k,.014,.019*f,.004,.016,.004,0x1c1d21)
  }
  chassis.buf.push(...m.buf)
  return {shell,chassis}
}
function shadow(){
  const m=new Mesh()
  m.quad([-.115,0,-.065],[.115,0,-.065],[.115,0,.065],[-.115,0,.065],0x030508,1,-1)
  return m
}
export function createRenderer(canvas){
  const gl=canvas.getContext('webgl',{antialias:true,alpha:false,powerPreference:'low-power'})
  if(!gl)return null
  const program=gl.createProgram()
  for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src);gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader);gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  makeAtlas(gl)
  const u=Object.fromEntries('eye forward right up lens pos X Y Z overview ghost'.split(' ').map(s=>[s,gl.getUniformLocation(program,s)]))
  const attrs=['p','tint','uv'].map(s=>gl.getAttribLocation(program,s))
  attrs.forEach(i=>gl.enableVertexAttribArray(i))
  gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL)
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(.65,.70,.76,1)
  const buffers=[]
  let stage,guide,gate,shade,models,track,yaw,oldCam,marker
  let radio,people,pan,look,zoom
  function bake(m){
    const b=gl.createBuffer()
    buffers.push(b);gl.bindBuffer(gl.ARRAY_BUFFER,b)
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(m.buf),gl.STATIC_DRAW)
    return {b,count:m.buf.length/9}
  }
  function draw(m,x=0,y=0,z=0,heading=0,pitch=0,roll=0,h=0,count=m.count){
    const c=cos(heading),s=sin(heading),p=cos(pitch),q=sin(pitch),r=cos(roll),t=sin(roll)
    const i=-q*r*c-s*t,j=p*r,k=-q*r*s+c*t
    gl.uniform3f(u.pos,x-i*h,y+(1-j)*h,z-k*h)
    gl.uniform3f(u.X,c*p,q,s*p)
    gl.uniform3f(u.Y,i,j,k)
    gl.uniform3f(u.Z,c*q*t-s*r,-p*t,s*q*t+c*r)
    gl.bindBuffer(gl.ARRAY_BUFFER,m.b)
    gl.vertexAttribPointer(attrs[0],3,gl.FLOAT,false,36,0)
    gl.vertexAttribPointer(attrs[1],4,gl.FLOAT,false,36,12)
    gl.vertexAttribPointer(attrs[2],2,gl.FLOAT,false,36,28)
    gl.drawArrays(gl.TRIANGLES,0,count)
  }
  function setup(race){
    buffers.forEach(b=>gl.deleteBuffer(b));buffers.length=0
    track=race.track
    ;[stage,guide,gate]=road(track).map(bake)
    shade=bake(shadow())
    models=race.cars.map((c,i)=>{
      const {shell,chassis}=body(c.config,i)
      return {shell:bake(shell),chassis:bake(chassis)}
    })
    radio=[...transmitter(Mesh),pilotSleeve(Mesh)].map(bake)
    people=[bake(neighbour(Mesh,-1)),bake(neighbour(Mesh,1))]
    const ring=new Mesh()
    for(let i=0;i<28;i++){
      const v=(a,r)=>[cos(a*PI/14)*r,0,sin(a*PI/14)*r]
      ring.quad(v(i,.107),v(i,.119),v(i+1,.119),v(i+1,.107),0xffd928)
    }
    ring.quad([.10,0,-.05],[.17,0,0],[.1,0,.05],[.1,0,.05],0xffd928)
    marker=bake(ring)
    oldCam=-1
  }
  function hands(aspect,input){
    // 3D arms have their own focal length, so looking across the hall never scales the radio.
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.uniform1f(u.overview,0)
    gl.uniform3f(u.eye,0,0,0)
    gl.uniform3f(u.forward,0,0,-1)
    gl.uniform3f(u.right,1,0,0);gl.uniform3f(u.up,0,1,0)
    const lens=Math.min(2.24,aspect*2.9)
    gl.uniform2f(u.lens,lens/aspect,lens)
    const steer=input.steer||0,gas=input.throttle||0
    const x=.021,y=-.329/lens,z=-.514
    const turn=-steer*.69
    draw(radio[0],x,y,z)
    draw(radio[1],x,y,z,0,turn)
    draw(radio[2],x+gas*.009,y-gas*.002,z)
    const a=turn*.54
    draw(radio[3],x+.037*(cos(turn)-cos(a)),y+.037*(sin(turn)-sin(a)),z,0,a)
    draw(radio[4],x,y,z,0,0,0,0,Math.round(6*Math.abs(gas))*36)
    draw(radio[5],x,y+.104*sin(a),z)
  }
  function render(race,index,cam,showLine,dt,ghost,input={},crowd=true){
    const c=race.cars[index],aspect=canvas.width/canvas.height
    if(cam===1&&(c.flipped||c.y>.035||c.offTrack))cam=0
    const switched=cam!==oldCam
    if(cam!==oldCam||c.repair>0)yaw=c.yaw
    oldCam=cam
    const angle=c.yaw-yaw
    yaw+=Math.atan2(sin(angle),cos(angle))*(cam===1?1:1-Math.exp(-dt*16))
    let heading=yaw, tilt=-.52,fov=.56,back=.36,height=.265
    let x=c.x,z=c.z
    if(cam===1){tilt=-.095;back=-.013;height=.047;fov=.70}
    if(cam===2||cam===3){
      const {minX,maxX,minZ,maxZ}=track.bounds
      const w=maxX-minX,d=maxZ-minZ
      x=(minX+maxX)/2;z=(minZ+maxZ)/2
      heading=-PI/2;tilt=cam===2?-1.13:-PI/2
      fov=.40
      const distance=max(w/aspect,d)*1.20/(2*fov)+cos(tilt)*d*.51
      height=-sin(tilt)*distance;back=cos(tilt)*distance
    }
    if(cam===0){
      height+=min(.17,c.y)+min(.08,c.speed*.02)
      fov+=min(.09,c.speed*.02)
    }
    const b=track.bounds,stationX=(b.minX+b.maxX)/2,stationZ=b.maxZ+.77
    if(cam===4){
      // The pilot stays at the same point beside the course. Only the gaze moves.
      x=stationX;z=stationZ;height=1.5;back=0
      const dx=c.x-x+c.vx*.085,dz=c.z-z+c.vz*.085
      const range=Math.hypot(dx,dz)
      const wide=track.length>30
      const yawGoal=-PI/2+Math.atan2(dx,Math.max(.08,-dz))*(wide?.96:.79)
      const tiltGoal=-Math.atan2(1.5,range)-.052
      const lensGoal=(wide?max(.245,min(.51,.23+1.04/range)):.50)/min(1,aspect**.52)
      const f=switched?1:1-Math.exp(-dt*9)
      pan=switched?yawGoal:pan+(yawGoal-pan)*f
      look=switched?tiltGoal:look+(tiltGoal-look)*f
      zoom=switched?lensGoal:zoom+(lensGoal-zoom)*f
      heading=pan;tilt=look;fov=zoom
    }
    const co=cos(heading),si=sin(heading),cp=cos(tilt),sp=sin(tilt)
    gl.uniform1f(u.overview,cam>=2?1:0)
    gl.uniform3f(u.eye,x-co*back,height,z-si*back)
    gl.uniform3f(u.forward,co*cp,sp,si*cp)
    gl.uniform3f(u.right,-si,0,co);gl.uniform3f(u.up,-sp*co,cp,-sp*si)
    if(aspect<1&&cam<2)fov/=Math.sqrt(aspect)
    gl.uniform2f(u.lens,1/(fov*aspect),1/fov)
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT)
    draw(stage)
    if(showLine)draw(guide)
    const delta=c.x-track.points[0].x
    // Keep the bridge out of the chase camera as the driver passes underneath.
    if(cam!==0||Math.abs(delta)>.43||Math.abs(c.z)>.45)draw(gate)
    gl.enable(gl.BLEND);gl.depthMask(false)
    for(const car of race.cars)draw(shade,car.x,.0015,car.z,car.yaw)
    if(ghost){
      gl.uniform1f(u.ghost,1)
      draw(models[index].shell,ghost.x,ghost.y,ghost.z,ghost.yaw,ghost.pitch,ghost.roll,.029)
      gl.uniform1f(u.ghost,0)
    }
    gl.depthMask(true);gl.disable(gl.BLEND)
    if(cam>=2&&(cam!==4||showLine))draw(marker,c.x,.004,c.z,c.yaw)
    for(let i=0;i<race.cars.length;i++){
      const b=race.cars[i]
      if(i!==index||cam!==1){
        draw(models[i].chassis,b.x,b.y,b.z,b.yaw,b.pitch,b.roll,b.shell?.015:.029)
      }
      if(b.shell||i!==index||cam!==1){
        const s=b.shell||b
        draw(models[i].shell,s.x,s.y,s.z,s.yaw,s.pitch,s.roll,.029)
      }
    }
    if(cam===4){
      if(crowd)for(let i=0;i<race.cars.length-1;i++){
        const side=i%2?1:-1, slot=Math.floor(i/2)
        const lean=.039*sin(race.time*1.7+i)+side*max(0,side*(heading+PI/2)-.28)*.18
        draw(people[i%2],stationX+side*(.67+slot*.53)+lean,0,stationZ-.095-.045*cos(race.time*1.8+i),-side*(.29+slot*.09),lean*.65)
      }
      hands(aspect,input)
    }
  }
  return {setup,render}
}
