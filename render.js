import {buildClub,readers} from './club.js'
import {clubHall,movingHall,clubCeiling,clubWalls} from './hall.js'
import {createEffects} from './effects.js'
// A tiny WebGL 1 renderer. Static geometry is baked once per track. All quantities in metres.
import {PilotView} from './sight.js'
import {askew} from './damage.js'
import {specs} from './sim.js'
import {transmitter,neighbour} from './pilot.js'
const {cos,sin,PI,min,max}=Math
// Red lamp of the lap timing tag, under the windscreen.
const TAG=[.012,.029,0]
const vs=`
attribute vec3 p; attribute vec4 tint; attribute vec2 uv;
uniform vec3 eye,forward,right,up,pos,X,Y,Z;
uniform vec2 lens,sticks;
uniform float overview;
uniform vec4 axle[4],travel,lean,dent;
uniform vec2 signalState;
varying vec4 col; varying vec2 tex; varying float dist; varying vec3 lamp;
void main() {
  vec3 local=p;
  // One batch for all wheel assemblies. Turn about the kingpin (+Y),
  // roll about the local axle (+Z), then move with the suspension.
  if(tint.a>=5. && tint.a<9.){
    vec4 a; float dy,tip;
    if(tint.a<5.5){a=axle[0];dy=travel.x;tip=lean.x;}
    else if(tint.a<6.5){a=axle[1];dy=travel.y;tip=lean.y;}
    else if(tint.a<7.5){a=axle[2];dy=travel.z;tip=lean.z;}
    else {a=axle[3];dy=travel.w;tip=lean.w;}
    vec3 hub=vec3(uv.x,.0125,uv.y);
    local-=hub;
    local.xy=mat2(a.y,-a.x,a.x,a.y)*local.xy;
    local.xz=mat2(a.w,a.z,-a.z,a.w)*local.xz;
    // A bent knuckle lets the wheel lean about the length of the car.
    local.yz=mat2(cos(tip),sin(tip),-sin(tip),cos(tip))*local.yz;
    local+=hub;local.y+=dy;
  }else if(tint.a==3.){
    // Wheel and finger motion around the right-facing local X axis.
    float a=sticks.x*uv.x;
    local.yz=mat2(cos(a),sin(a),-sin(a),cos(a))*local.yz;
    local.z+=sticks.y*uv.y;
  }
  // Crushed corners of a shell: front left, front right, rear left, rear right.
  // The field is bilinear, so lights and labels stay on the surface under them.
  vec2 end=clamp((vec2(p.x,-p.x)-.030)/.052,0.,1.),flank=clamp(.5+vec2(-p.z,p.z)/.08,0.,1.);
  float crush=dot(dent,vec4(end.x*flank,end.y*flank));
  local-=vec3(sign(p.x)*.013,.0045,p.z*.17)*crush;
  vec3 w=pos+X*local.x+Y*local.y+Z*local.z;
  vec3 v=w-eye;
  float d=dot(v,forward);
  gl_Position=vec4(dot(v,right)*lens.x,dot(v,up)*lens.y,d*1.0004-mix(.012,.28,overview),d);
  col=tint; tex=uv; dist=d*(1.-overview); lamp=vec3(9.);
  if(tint.a>2.5)col.a=0.;
  if(tint.a==4. || tint.a==9.){
    // Project overhead luminaires onto the shell and tinted glazing.
    vec3 n=X*uv.x+Y*sqrt(max(0.,1.-dot(uv,uv)))+Z*uv.y;
    // For the scratches on a crushed corner.
    lamp=vec3(p.x*5.,(p.y+p.z)*30.,crush);
    vec3 r=reflect(normalize(v),n);
    tex=(w.xz+r.xz*1.72/(.42+abs(r.y)))*vec2(.51,.64);
    col.a=tint.a==4.?3.:4.;
    col.rgb*=.91+.11*cos(w.x*3.5+w.z*1.6)+.06*cos(w.z*5.8-w.x*1.7);
    if(tint.a==9.){
      // The lamp of the timing tag stands on the chassis. Find in centimetres how
      // far from it the eye looks through this pane, and how close the cabin is.
      // From the drivers' stand the lamp still covers about a pixel.
      vec3 bulb=vec3(${TAG.map(x=>x.toFixed(4))}),b=pos+X*bulb.x+Y*bulb.y+Z*bulb.z-eye;
      vec3 q=normalize(vec3(dot(v,X),dot(v,Y),dot(v,Z)));
      vec2 seen=vec2(dot(v,right),dot(v,up))*dot(b,forward)/d;
      lamp.xy=100.*(seen-vec2(dot(b,right),dot(b,up)))*min(1.,lens.y/d);
      lamp.z=100.*length(local-bulb+.045*q);
      if(uv.x<-.3){
        // The roof hides it from behind. There is only its light on the motor casing.
        vec2 top=local.xz+q.xz*(.027-local.y)/min(q.y,-.02);
        lamp=vec3(100.*(top.x+.036)*.3,100.*top.y,-.7*lamp.z);
      }
    }
  }else if(tint.a==13.){
    // Timing loop: red countdown, green start, then a short amber pulse on a lap.
    float on=step(uv.x,signalState.x);
    col.rgb=mix(vec3(.13,.15,.18),signalState.y>1.5?vec3(1.,.62,.04):
      (signalState.y>.5?vec3(.07,1.,.33):vec3(1.,.06,.04)),on);
  }
  if(tint.a==14.)col.a=5.;
  if((tint.a>.5 && tint.a<1.5)||tint.a==14.) {
    // Pools of light from fluorescent fixtures in the club hall.
    col.rgb*=.94+.085*cos(w.x*3.5+w.z*1.6)+.07*cos(w.z*5.8-w.x*1.7);
  }
}`
const fs=`
precision mediump float;
varying vec4 col; varying vec2 tex; varying float dist; varying vec3 lamp;
uniform sampler2D atlas; uniform float ghost,tag;
uniform float lift;
void main(){
  vec3 c=col.rgb;
  float a=1.;
  if(col.a<-.5){
    float r=length(max(abs(tex-.5)-vec2(.27,.22),vec2(0.)));
    a=.77*(1.-smoothstep(0.,.23+lift*.18,r))*(1.-lift*.76);
  }else if(col.a>4.5){
    // Offset the two seam directions into interlocking tabs on the foam mats.
    vec2 grid=abs(fract(tex.yx*5.)-.5);
    vec2 tabs=(1.-smoothstep(vec2(.161),vec2(.20),grid))*.032;
    vec2 cuts=abs(fract(tex+tabs+.5)-.5);
    float line=1.-smoothstep(.0009,.0032,min(cuts.x,cuts.y));
    vec2 grainUV=fract(tex*.67);
    float fibre=texture2D(atlas,vec2(grainUV.x*.48+.01,grainUV.y*.175+.82)).r;
    c*=(.84+.30*fibre-.44*line*clamp(1.15-dist*.3,.3,1.));
  }else if(col.a>2.5){
    vec2 band=abs(fract(tex)-.5);
    float light=(1.-smoothstep(.08,.24,band.x))*(1.-smoothstep(.026,.106,band.y));
    float glass=step(3.5,col.a);
    float strength=.5+.5*cos(tex.y*6.28);
    float worn=(1.-glass)*lamp.z;
    if(worn>.01){
      // Crumpled plastic breaks the reflections up, scratches show it bare.
      vec2 rub=fract(lamp.xy),fold=fract(lamp.xy*vec2(1.7,.23));
      float grit=texture2D(atlas,vec2(rub.x*.48+.01,rub.y*.175+.82)).r;
      float rough=texture2D(atlas,vec2(fold.x*.48+.01,fold.y*.175+.82)).r;
      float bare=smoothstep(1.04-.62*worn,1.16-.62*worn,grit+.5*rough);
      c=mix(c*(1.-.35*worn*rough),vec3(.36,.36,.37)+.2*c,bare*.9);
      light*=1.-worn*rough;strength*=1.-worn*rough;
    }
    c+=vec3(.81,.91,1.)*(light*(.16+.25*glass)+(.034+.078*glass)*strength);
    // A small dim lamp, its glare in the tinted glass and a trace of red on the cabin.
    float r=dot(lamp.xy,lamp.xy);
    c+=vec3(1.,.09,.05)*(glass*tag*(.75*exp(-r*14.)*step(0.,lamp.z)+.30/(1.+r*3.)+.36/(1.+lamp.z*lamp.z*.2)));
  }else if(col.a>1.5){
    c*=texture2D(atlas,tex).rgb;
  }else if(col.a>.5){
    vec2 tile=fract(tex);
    float grain=texture2D(atlas,vec2(tile.x*.49+.005,tile.y*.175+.82)).r;
    float seam=min(min(tile.x,1.-tile.x),min(tile.y,1.-tile.y));
    c*=.73+.53*grain-.13*(1.-smoothstep(.0,.003,seam))*max(0.,1.-dist*.45);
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
  // Normal X and Z fit in unused UV slots on painted and glass faces.
  enamel(a,b,c,d,color,shade,glass=false){
    const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2]
    const ex=d[0]-a[0],ey=d[1]-a[1],ez=d[2]-a[2]
    const nx=dy*ez-dz*ey,ny=dz*ex-dx*ez,nz=dx*ey-dy*ex
    const len=Math.hypot(nx,ny,nz)||1
    const norm=[nx*(ny<0?-1:1)/len,nz*(ny<0?-1:1)/len]
    this.quad(a,b,c,d,color,shade,glass?9:4,[norm,norm,norm,norm])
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
  ctx.fillStyle='#101012';ctx.fillRect(0,256,256,64)
  ctx.font='italic 24px Russo, Arial';ctx.textAlign='right';ctx.fillStyle='#efefea'
  ctx.fillText('DRIVE',85,296,78)
  ctx.textAlign='left';ctx.fillStyle='#e03833'
  ctx.fillText('INTERACTIVE',86,296,162)
  ctx.fillStyle='#f4f2ed';ctx.fillRect(0,320,152,98)
  ctx.strokeStyle=ctx.fillStyle='#101f3c';ctx.lineWidth=3
  for(const a of [.40,Math.PI+.40]){
    ctx.beginPath();ctx.arc(76,369,43,a,a+1.89);ctx.stroke()
  }
  ctx.font='bold italic 40px Georgia, serif';ctx.textAlign='center'
  ctx.fillText('Вираж',76,382,142)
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
  const m=new Mesh(), line=new Mesh(), gate=new Mesh(), w=t.width/2
  // Share one quad along each straight piece of rail. Keep all changes in
  // curvature and colour. A chord deviates by at most about 0.7 mm on a bend.
  const points=[]
  for(let j=0;j<t.points.length;j++){
    const p=t.points[j],prev=points[points.length-1],next=t.points[(j+1)%t.points.length]
    if(!prev||p.k!==prev.k||p.k!==next.k||Math.floor(p.s/.20)!==Math.floor(prev.s/.20)||
       (p.s-prev.s)**2*Math.abs(p.k)>.0056)points.push(p)
  }
  const {minX,maxX,minZ,maxZ}=t.bounds
  const X=(minX+maxX)/2,Z=(minZ+maxZ)/2
  const W=maxX-minX+2,H=maxZ-minZ+2
  for(let x=0;x<W;x+=.28)for(let z=0;z<H;z+=.28){
    function floor(u,v){
      const shade=min(1,.52+min(u,W-u,v,H-v)*1.25)
      return [X-W/2+u,-.004,Z-H/2+v,shade]
    }
    const pts=[floor(x,z),floor(x+.28,z),floor(x+.28,z+.28),floor(x,z+.28)]
    m.quad(...pts,t.rails?0x88857e:0x5e6671,1,1,pts.map(p=>[p[0]*1.6,p[2]*1.6]))
  }
  for(let s=.16;s<t.length-.09;s+=.205){
    const p=t.sample(s),b=t.sample(s+.039)
    for(const k of [-1,1])line.quad(lateral(p,.022*k,.001),lateral(b,0,.001),lateral(t.sample(s+.028),0,.001),lateral(t.sample(s-.011),.022*k,.001),0xf7d557)
  }
  if(t.rails){
    buildClub(m,gate,t)
    return [m,line,gate]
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
      ribbon(edge-side*.027,edge,0,.0035,0x6d7176,.86,.5)
      ribbon(edge-side*.016,edge-side*.012,.0017,.0022,0xcaced3)
      const red=Math.floor(p.s/.20)%2===0, rail=red?0xed3740:0xe2e5ed
      ribbon(edge,edge,-.003,.024,rail,.50,.83)
      ribbon(edge,edge+side*.003,.024,.027,rail,.93,1.12)
      ribbon(edge+side*.003,edge+side*.034,.027,.027,rail)
      ribbon(edge+side*.034,edge+side*.034,.027,-.004,rail,.67,.55)
      if(!p.k || Math.abs(1/p.k)>w+.10)
        ribbon(edge+side*.034,edge+side*.084,-.0036,-.0036,0x5e6671,.48,1,1)
      if(Math.floor(p.s/.20)!==Math.floor(q.s/.20)){
        const [x,y,z]=lateral(p,edge+side*.019,.0271)
        m.dot(x,y,z,.0075,0x404653)
      }
    }
  }
  const sx=t.gate.x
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
  readers(gate,sx,.227,0,w)
  for(const f of [-1,1]){
    const x=sx+.0201*f
    gate.label([x,.301,.109*f],[x,.301,-.109*f],[x,.246,-.109*f],[x,.246,.109*f],0,0,512,125)
    for(let i=0;i<2;i++)for(let j=0;j<2*Math.floor(w/.011);j++)
      if((i+j)%2)gate.box(x,.227+i*.009,-w+(j+.5)*.011,.0004,.009,.011,0xffffff)
  }
  // LEDs face both sides of the timing gantry. The top repeaters are
  // visible to a driver standing alongside the straight.
  for(let i=0;i<3;i++){
    const z=(i-1)*.064
    const uv=Array(4).fill([i+1,0])
    gate.box(sx,.302,z,.035,.006,.049,0x161b24)
    gate.quad([sx-.014,.3082,z-.019],[sx+.014,.3082,z-.019],[sx+.014,.3082,z+.019],[sx-.014,.3082,z+.019],0xffffff,1,13,uv)
    for(const f of [-1,1]){
      const x=sx+.0203*f
      gate.quad([x,.251,z-.019],[x,.251,z+.019],[x,.260,z+.019],[x,.260,z-.019],0xffffff,1,13,uv)
    }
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
// Intersect the longitudinal slices of the body with each wheel arch. This
// leaves clearance to see the side of a steered tyre through the fender.
function wheelArch(m,a,b,side,base,paint){
  const x0=a[3][0],x1=b[3][0],centre=(x0+x1>0?1:-1)*base*.5
  const arc=.015
  const cut=[x0]
  for(let i=0;i<=10;i++){
    const t=centre-arc*cos(i*PI/10)
    if(t>x0&&t<x1)cut.push(t)
  }
  cut.push(x1)
  function section(x,inArch){
    const t=(x-x0)/(x1-x0),z=a[3][2]+(b[3][2]-a[3][2])*t
    const top=a[3][1]+(b[3][1]-a[3][1])*t
    const bottom=inArch?.0125+Math.sqrt(max(0,arc*arc-(x-centre)**2)):.006
    return [[x,bottom,z,.54],[x,min(top,bottom+.0016),z+side*.0006,.87],[x,top,z,1.05]]
  }
  for(let i=1;i<cut.length;i++){
    const hole=Math.abs((cut[i]+cut[i-1])*.5-centre)<arc
    const v=section(cut[i-1],hole),w=section(cut[i],hole)
    m.quad(v[0],w[0],w[1],v[1],0x191d23)
    m.enamel(v[1],w[1],w[2],v[2],paint,.88)
    if(hole){
      m.quad(v[0],w[0],[w[0][0],w[0][1],side*.026],[v[0][0],v[0][1],side*.026],0x171a23)
    }else{
      m.quad(v[0],w[0],[w[0][0],.006,0],[v[0][0],.006,0],0x151920)
    }
  }
}

// One draw call per chassis. Material tags 5–8 index the four contact patches.
function wheels(m,spec,white){
  const n=20,R=spec.radius,metal=white?0xe5edf5:0x9199a8
  for(let w=0;w<4;w++){
    const side=w%2?1:-1,x=(w<2?1:-1)*spec.wheelbase/2,z=side*spec.track/2
    const uv=Array(4).fill([x,z])
    const at=(i,r,d)=>[x+r*sin(i*2*PI/n),.0125+r*cos(i*2*PI/n),z+side*d]
    for(let i=0;i<n;i++){
      const band=(a,b,c,d,color)=>m.quad(at(i,a,b),at(i+1,a,b),at(i+1,c,d),at(i,c,d),color,1,w+5,uv)
      band(R,-.005,R,.005,i%2?0x161922:0x191c23)
      band(R,.005,R-.0009,.0057,0x262933)
      band(R-.0009,.0057,.009,.0057,i===2?0xd2b74c:0x12161d)
      band(.009,.0057,.008,.0057,metal)
      band(.008,.0057,.002,.0057,i%4===0?metal:0x22242d)
      band(.002,.0057,0,.006,0x8e969e)
      band(R,-.005,0,-.005,0x1e2129)
    }
  }
}

export function body(c,index){
  const m=new Mesh(),paint=parseInt(c.color.slice(1),16), blue=c.model==='wltoys'
  const scale=specs[c.model].length/.168
  const glass=0x122031,trim=0x10131a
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
      wheelArch(m,a,b,side,specs[c.model].wheelbase,paint)
      for(let j=3;j<5;j++){
        const window=j===3&&i>=1&&i<=5
        const front=j===4&&(i===1||i===5)
        const shade=[.38,.68,.84,.95,1.07][j]
        const tint=window||front?glass:j<2?trim:paint
        const edge=window||front ? 1.67 : 1.06
        m.enamel([...a[j],.84],[...b[j],.89],[...b[j+1],edge],[...a[j+1],edge],tint,shade,window||front)
      }
      if(i===0||i===rings.length-2){
        const v=i===0?a:b
        for(let j=1;j<5;j++)m.quad(v[0],v[j],v[j+1],v[j+1],j===1?trim:paint,.85)
      }
    }
    const box=(x,y,z,w,h,l,col)=>m.box(x*.001*scale,y*.001,z*.001*side,w*.001,h*.001,l*.001,col)
    box(-81,5,29,5,3,9,trim)
    box(-50,56,7,4,1,2,trim)
    box(-28,57,20,33,1.1,3,trim)
    box(-67,37,22,6,20,3,trim)
    box(-70,54,38,22,9,2,trim)
    box(-70,61,38,18,1,2,paint)
    box(-70,59,28,19,1,3,paint)
    box(23,32,40,10,6,8,trim)
    box(-16,32,34,5,22,2,trim)
    box(-77,6,20,14,5,6,0x4c525a)
    const decal=(x,y,z)=>vertex(x,y,z*side)
    m.quad(decal(-35,29,39.8),decal(26,12,40.1),decal(3,12,40.1),decal(-34,23,39.8),trim)
    m.quad(decal(-34,18,39.9),decal(6,10,40.1),decal(-9,10,40.1),decal(-34,16,39.9),0xe6eaf2)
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
  for(const side of [-1,1]){
    const z=.0403*side
    m.label([-.005*side,.029,z],[.013*side,.029,z],[.013*side,.012,z],[-.005*side,.012,z],...region)
  }
  const shell=new Mesh(),chassis=new Mesh()
  shell.buf=m.buf
  m.buf=[]
  wheels(m,specs[c.model],blue)
  chassis.box(0,.004,0,.147,.005,.058,0x181d25)
  chassis.box(.011,.009,-.016,.077,.014,.022,0x262931)
  chassis.box(.011,.023,-.016,.055,.001,.018,paint)
  chassis.box(-.017,.009,.008,.033,.018,.025,0x9babbc)
  chassis.box(.042,.009,.009,.027,.01,.024,0x227862)
  chassis.box(0,.013,0,.106,.004,.005,0xdfdbcc)
  chassis.box(TAG[0],.0235,0,.017,.0035,.011,0x14171d)
  chassis.box(TAG[0],.027,0,.0038,.0025,.0038,0xff3626)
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
  const u=Object.fromEntries('eye forward right up lens pos X Y Z overview ghost sticks travel axle[0] signalState lift tag lean dent'.split(' ').map(s=>[s,gl.getUniformLocation(program,s)]))
  const attrs=['p','tint','uv'].map(s=>gl.getAttribLocation(program,s))
  attrs.forEach(i=>gl.enableVertexAttribArray(i))
  gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL)
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(.65,.70,.76,1)
  const raceBuffers=[]
  let stage,guide,gate,shade,models,track,yaw,oldCam,oldIndex,marker
  const pilotView=new PilotView()
  const effects=createEffects(gl,program,attrs)
  const sceneView={eye:[0,0,0],forward:[0,0,0],up:[0,0,0],right:[0,0,0],lens:[0,0],overview:0,buffer:null}
  let hallSet,hallMov,hallCeiling,clubRoom
  let radio=[],people=[]
  const pilotMeshes=[]
  const spin=new Float32Array(16),stroke=new Float32Array(4),tilt=new Float32Array(4)
  function poseWheels(car){
    for(let i=0;i<4;i++){
      const w=car.wheels[i],bent=car.harm.bent[i],side=i%2?1:-1
      // A bent axle wobbles once per turn. A broken knuckle folds under the car.
      const wobble=bent<1?.10*bent:0,angle=w.angle+wobble*cos(w.spin)+(bent<1?0:.42*side)
      spin[i*4]=sin(w.spin);spin[i*4+1]=cos(w.spin)
      spin[i*4+2]=sin(angle);spin[i*4+3]=cos(angle)
      stroke[i]=w.travel
      tilt[i]=wobble*sin(w.spin)-side*(bent<1?.24*bent:.62)
    }
    gl.uniform4fv(u['axle[0]'],spin);gl.uniform4fv(u.travel,stroke);gl.uniform4fv(u.lean,tilt)
  }
  function bake(m,persistent=false){
    const b=gl.createBuffer()
    if(!persistent)raceBuffers.push(b)
    gl.bindBuffer(gl.ARRAY_BUFFER,b)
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
    sceneView.buffer=m.b
    gl.bindBuffer(gl.ARRAY_BUFFER,m.b)
    gl.vertexAttribPointer(attrs[0],3,gl.FLOAT,false,36,0)
    gl.vertexAttribPointer(attrs[1],4,gl.FLOAT,false,36,12)
    gl.vertexAttribPointer(attrs[2],2,gl.FLOAT,false,36,28)
    gl.drawArrays(gl.TRIANGLES,0,count)
  }
  function setup(race){
    raceBuffers.forEach(b=>gl.deleteBuffer(b));raceBuffers.length=0
    track=race.track
    ;[stage,guide,gate]=road(track).map(m=>bake(m))
    hallSet=bake(clubHall(Mesh,track))
    clubRoom=track.rails?bake(clubWalls(Mesh,track)):null
    hallCeiling=bake(clubCeiling(Mesh,track))
    hallMov=movingHall(Mesh,track).map(p=>({...p,mesh:bake(p.mesh)}))
    effects.reset()
    shade=bake(shadow())
    models=race.cars.map((c,i)=>{
      const {shell,chassis}=body(c.config,i)
      return {shell:bake(shell),chassis:bake(chassis)}
    })
    const ring=new Mesh()
    for(let i=0;i<28;i++){
      const v=(a,r)=>[cos(a*PI/14)*r,0,sin(a*PI/14)*r]
      ring.quad(v(i,.107),v(i,.119),v(i+1,.119),v(i+1,.107),0xffd928)
    }
    ring.quad([.10,0,-.05],[.17,0,0],[.1,0,.05],[.1,0,.05],0xffd928)
    marker=bake(ring)
    oldCam=-1
  }
  function hands(aspect,input,t){
    // 3D arms have their own focal length, so looking across the hall never scales the radio.
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.uniform1f(u.overview,0)
    gl.uniform3f(u.eye,0,0,0)
    gl.uniform3f(u.forward,0,0,-1)
    gl.uniform3f(u.right,1,0,0);gl.uniform3f(u.up,0,1,0)
    const lens=Math.min(2.24,aspect*2.9)
    gl.uniform2f(u.lens,lens/aspect,lens)
    const steer=input.steer||0,gas=input.throttle||0
    const x=.027+.0018*sin(t*1.5),y=-(.298+pilotView.lean*.104)/lens+.002*cos(t*1.5),z=-.53
    const turnIn=.24+.01*sin(t*1.4),tilt=.25+.01*cos(t*1.5)
    gl.uniform2f(u.sticks,-steer*.63,gas*.009)
    draw(radio[0],x,y,z,turnIn,0,tilt)
    draw(radio[1],x,y,z,turnIn,0,tilt,0,Math.round(9*Math.abs(gas))*36)
  }
  function render(race,index,cam,showLine,dt,ghost,input={},crowd=true,countdown=0,low=false){
    const c=race.cars[index],aspect=canvas.width/canvas.height
    if(cam===1&&(c.flipped||c.y>0||c.offTrack))cam=0
    const switched=cam!==oldCam||oldIndex!==index
    if(switched||c.repair>0)yaw=c.yaw
    oldIndex=index
    oldCam=cam
    const angle=c.yaw-yaw
    yaw+=Math.atan2(sin(angle),cos(angle))*(cam===1?1:1-Math.exp(-dt*16))
    let heading=yaw, tilt=-.52,fov=.56,back=.36,height=.265
    let x=c.x,z=c.z
    if(cam===1){
      tilt=-.095+c.pitch*.48;back=-.013;height=.047+c.heave;fov=.70
    }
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
    if(cam===4){
      // Reuse the same two batches throughout a session. In fast mode use
      // fewer triangles on small rounded parts without losing articulation.
      if(!pilotMeshes[+low])pilotMeshes[+low]={
        radio:transmitter(Mesh,low).map(m=>bake(m,true)),
        people:[bake(neighbour(Mesh,-1,low),true),bake(neighbour(Mesh,1,low),true)]
      }
      radio=pilotMeshes[+low].radio;people=pilotMeshes[+low].people
      pilotView.update(race,c,aspect,crowd,dt,switched)
      x=pilotView.x;z=pilotView.z;height=pilotView.y;back=0
      heading=pilotView.heading;tilt=pilotView.tilt;fov=pilotView.fov
    }
    const co=cos(heading),si=sin(heading),cp=cos(tilt),sp=sin(tilt)
    if(aspect<1&&cam<2)fov/=Math.sqrt(aspect)
    const bank=cam===1?c.roll*.43:0,ca=cos(bank),sa=sin(bank)
    const {eye,forward,right,up,lens}=sceneView
    sceneView.overview=cam>=2?1:0
    eye[0]=x-co*back;eye[1]=height;eye[2]=z-si*back
    forward[0]=co*cp;forward[1]=sp;forward[2]=si*cp
    right[0]=-si*ca+sp*co*sa;right[1]=-cp*sa;right[2]=co*ca+sp*si*sa
    up[0]=-sp*co*ca-si*sa;up[1]=cp*ca;up[2]=-sp*si*ca+co*sa
    lens[0]=1/(fov*aspect);lens[1]=1/fov
    gl.uniform1f(u.overview,sceneView.overview)
    gl.uniform3f(u.eye,...eye);gl.uniform3f(u.forward,...forward)
    gl.uniform3f(u.right,...right);gl.uniform3f(u.up,...up)
    gl.uniform2f(u.lens,...lens)
    if(clubRoom)gl.clearColor(.225,.215,.205,1)
    else gl.clearColor(.65,.70,.76,1)
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT)
    draw(stage)
    if(clubRoom&&(cam<2||cam===4))draw(clubRoom)
    if(!low){
      draw(hallSet)
      if(cam<2||cam===4)draw(hallCeiling)
      for(const prop of hallMov)draw(prop.mesh,...prop.pose(race.time))
    }
    if(showLine)draw(guide)
    const lapBlink=c.laps.length&&race.time-c.lapStart<.45
    if(countdown>0)gl.uniform2f(u.signalState,4-Math.ceil(countdown),0)
    else gl.uniform2f(u.signalState,race.time<1||lapBlink?3:0,lapBlink?2:1)
    // Keep the beam out of the chase camera just as it goes underneath.
    const beam=(track.gate.x-eye[0])*co+(track.gate.z-eye[2])*si
    if(cam!==0||beam<0||beam>.24||Math.abs(c.z-track.gate.z)>track.width*.5+.1)draw(gate)
    gl.enable(gl.BLEND);gl.depthMask(false)
    for(const car of race.cars){
      gl.uniform1f(u.lift,min(1,car.y*6))
      draw(shade,car.x,.0015,car.z,car.yaw)
      if(car.shell){
        gl.uniform1f(u.lift,min(1,car.shell.y*6))
        draw(shade,car.shell.x,.0014,car.shell.z,car.shell.yaw)
      }
    }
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
        poseWheels(b)
        draw(models[i].chassis,b.x,b.y+b.heave,b.z,b.yaw,b.pitch,b.roll,b.shell?.015:.029)
      }
      if(b.shell||i!==index||cam!==1){
        // A shell with loose mounts sits askew and rattles on the move.
        const s=b.shell||b,skew=askew(b),rattle=skew*min(1,b.speed)*sin(race.time*61+i)
        gl.uniform1f(u.tag,b.shell?0:1)
        gl.uniform4fv(u.dent,b.harm.dents)
        draw(models[i].shell,s.x,s.y+(s.heave||0),s.z,
          s.yaw+.13*skew+.012*rattle,s.pitch,s.roll+.10*skew+.02*rattle,.029)
        gl.uniform4f(u.dent,0,0,0,0)
      }
    }
    if(!low)effects.render(race,dt,cam,sceneView)
    if(cam===4){
      for(let i=0;i<pilotView.people.length;i++){
        const p=pilotView.people[i]
        draw(people[i%2],p.x,0,p.z,p.yaw,p.pitch)
      }
      hands(aspect,input,race.time-countdown)
    }
  }
  return {setup,render}
}
