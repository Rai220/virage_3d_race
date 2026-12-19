// Original low-poly RC transmitters, drivers and articulated hands. Units are metres.
// The foreground is a second perspective pass. It shares no depth with the track.
const {PI,sin,cos,hypot}=Math
const TAU=2*PI
const add=(a,b,t=1)=>[a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t]
const unit=a=>a.map(x=>x/(hypot(...a)||1))
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const plasticGray=0x222833, rubber=0x161a21, carbon=0x303641, edge=0x4c5663, metal=0xb5c0c7, yellow=0xffc21a

function tube(m,a,b,ra,rb,color,n=10){
  if(m.lite)n=Math.min(7,n)
  const d=unit(add(b,a,-1))
  const u=unit(cross(d,Math.abs(d[1])>.95?[1,0,0]:[0,1,0]))
  const v=cross(d,u)
  const point=(p,r,i)=>{
    const angle=TAU*i/n
    const dir=add(u.map(x=>x*cos(angle)),v,sin(angle))
    return [...add(p,dir,r),.84+.14*dir[1]+.10*dir[2]-.08*dir[0]]
  }
  for(let i=0;i<n;i++){
    const A=point(a,ra,i),B=point(b,rb,i),C=point(b,rb,i+1),D=point(a,ra,i+1)
    m.quad(A,B,C,D,color)
    m.quad(C,B,b,b,color,1.03)
    m.quad(a,A,D,a,color,.78)
  }
}

function oval(m,x,y,z,rx,ry,rz,color,n=12,lat=7){
  if(m.lite){n=7;lat=4}
  const point=(i,j)=>{
    const a=i*TAU/n,b=(j/lat-.5)*PI
    const X=cos(a)*cos(b),Z=sin(a)*cos(b),Y=sin(b)
    return [x+X*rx,y+Y*ry,z+Z*rz,.88+.11*Z+.21*Y-.07*X]
  }
  for(let i=0;i<n;i++)for(let j=0;j<lat;j++)
    m.quad(point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1),color)
}
function rounded(m,x,y,z,w,h,d,bevel,col){
  function ring(f,b){
    const a=w/2-b,c=h/2-b,k=bevel-b*.36
    return [[-a+k,-c],[a-k,-c],[a,-c+k],[a,c-k],[a-k,c],[-a+k,c],[-a,c-k],[-a,-c+k]].map(([u,v])=>[x+u,y+v,f+z])
  }
  const r=ring(-d/2,0),q=ring(d/2-bevel*.5,0),s=ring(d/2,bevel*.6)
  for(let i=0;i<8;i++){
    const j=(i+1)%8
    const shade=[.5,.62,.77,.91,1.2,1.1,.8,.64][i]
    m.quad(r[i],q[i],q[j],r[j],col,shade)
    m.quad(q[i],s[i],s[j],q[j],col,.37+shade*.73)
    m.quad(s[i],s[j],[x,y,z+d/2],[x,y,z+d/2],col,.95)
  }
}
// Foreground model in millimetres. The origin is the wheel hub. +X points
// to the driver's right, +Y up, -Z toward the car. Per-vertex joint weights
// let the fingertips follow the foam rim without rotating the whole sleeve.
const unitX=[1,0,0]
const minus=(a,b)=>add(a,b,-1)
const mix=(a,b,t)=>add(a,minus(b,a),t)
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const skin=0xeba381
const cloth=0x253551, cuff=0x1a263c
function catmull(pts,k,t){
  const p=pts[k-1]||pts[k],a=pts[k],b=pts[k+1],q=pts[k+2]||b
  return a.map((v,i)=>v+.5*t*(b[i]-p[i]+t*(2*p[i]-5*v+4*b[i]-q[i]+t*(3*(v-b[i])+q[i]-p[i]))))
}
function face(m,a,b,c,d,col){
  m.quad(a,b,c,d,col,1,3,[[a[4],a[5]],[b[4],b[5]],[c[4],c[5]],[d[4],d[5]]])
}
function band(m,lo,hi,col){
  for(let i=0;i<lo.length;i++){
    const j=(i+1)%lo.length
    face(m,lo[i],hi[i],hi[j],lo[j],col)
  }
}
function point(p,brightness,wheel=0,gas=0){
  return [p[0],p[1],p[2],brightness,wheel,gas]
}

// A continuous elliptical loft with a transported section frame. Each row is
// centre, two radii, wheel weight, trigger weight and local ambient light.
function loft(m,rows,across,col,n=16,steps=3){
  if(m.lite){n=Math.min(n,8);steps=1}
  const surface=[]
  let last,u=across
  for(let i=0;i<(rows.length-1)*steps+1;i++){
    const k=Math.min(rows.length-2,Math.floor(i/steps)),t=i/steps-k
    const a=catmull(rows,k,t)
    const tangent=unit(minus(catmull(rows,k,t+.02),catmull(rows,k,t-.02)))
    u=unit(add(u,tangent,-dot(tangent,u)))
    const v=cross(tangent,u)
    const ring=[]
    for(let j=0;j<n;j++){
      const c=cos(TAU*j/n),s=sin(TAU*j/n)
      const p=add(add(a,u,c*a[3]),v,s*a[4])
      const norm=unit(add(u.map(x=>x*c/Math.max(.1,a[3])),v,s/Math.max(.1,a[4])))
      let lit=.78+.255*norm[1]+.166*norm[2]-.094*norm[0]
      if(col===skin){
        // Occlusion from the transmitter housing above the left hand,
        // contact with the foam and the hollows between fingers.
        const wheelGap=hypot(Math.max(0,p[0]-11),Math.max(0,hypot(p[1],p[2])-28))
        const under=Math.min(1,Math.max(0,(-p[1]-6)/51))
        const around=Math.min(1,Math.max(0,(p[0]+110)/30))
        if(p[0]<-20)lit*=(1-.33*(1-under)*around)
        else lit*=1-.36*Math.exp(-wheelGap*.135)
        lit+=.067*Math.pow(Math.max(0,norm[1]*.61+norm[2]*.79),12)
      }
      ring.push(point(p,lit*(a[7]??1),a[5],a[6]))
    }
    if(last)band(m,last,ring,Array.isArray(col)?col[Math.floor((i-1)/steps)]:col)
    surface.push(ring)
    last=ring
  }
  return surface
}

// Follow the surface of the distal phalanx, including its taper at the tip.
// Rings are sampled from the finger itself, so the nail does not clip on bends.
function fingertip(m,surface,start,tip,side){
  const n=surface[0].length
  const at=(i,j)=>surface[i][(j+n)%n]
  const centre=surface[start].reduce((p,v)=>add(p,v,1/n),[0,0,0])
  const outward=unit(side)
  let angle=0
  for(let i=1;i<n;i++)if(dot(outward,at(start,i))>dot(outward,at(start,angle)))angle=i
  const root=start-1.72,end=tip-3.6
  function sample(v,t){
    const j=Math.floor(t),i=Math.floor(v)
    const sampleRing=k=>mix(at(k,j),at(k,j+1),t-j)
    const p=mix(sampleRing(i),sampleRing(i+1),v-i)
    const offset=unit(add(minus(p,centre),outward,7))
    return point(add(p,offset,.34),surface[i][j%n][3]*1.05,surface[tip][0][4],surface[tip][0][5])
  }
  let old
  for(let k=0;k<=10;k++){
    const r=k/10
    const width=.107*n*(.91+.09*sin(PI*r))
    const row=[]
    for(let j=0;j<=8;j++){
      const lateral=j/4-1
      const v=root+(end-root)*r+lateral*lateral*(.74-1.45*r)
      row.push(sample(v,n+angle+width*lateral))
    }
    if(old)for(let j=0;j<8;j++){
      const col=k===10?0xffd7bb:k===1||!j||j===7?0xe39b7c:0xf3ad91
      face(m,old[j],row[j],row[j+1],old[j+1],col)
    }
    old=row
  }
}
function digit(m,path,radius,side,nail=true){
  const length=path.length,last=path[length-1]
  const f=unit(minus(last,path[length-2]))
  const rows=[]
  function section(p,r,a=1){
    rows.push([p[0],p[1],p[2],r,r*.91,p[3],p[4],a])
  }
  const base=radius*.79
  // The first ring is inside the palm. Creases lie just beyond each
  // knuckle and gradually fade as the finger straightens.
  const root=add(path[0],unit(minus(path[0],path[1])),.72*radius)
  section([...root,path[0][3],path[0][4]],radius*.48,.82)
  for(let i=0;i<length;i++){
    const p=path[i],r=radius*(1-.20*i/(length-1))
    if(i>0&&i<length-1){
      section([...mix(p,path[i-1],.31),p[3],p[4]],r,1)
      section(p,r*1.045,1.04)
      section([...mix(p,path[i+1],.18),p[3],p[4]],r*.969,.9)
      section([...mix(p,path[i+1],.31),p[3],p[4]],r*.98,.985)
    }else section(p,r,i===0?.94:1)
  }
  const start=(rows.length-1)*2
  for(const t of [.42,.76,.94,.99,1]){
    section([...add(last,f,base*t),last[3],last[4]],base*Math.sqrt(1-t*t),1.03-t*.14)
  }
  const rings=loft(m,rows,unit(cross(unit(minus(path[1],path[0])),side)),skin,16,2)
  if(nail&&!m.lite)fingertip(m,rings,start,rings.length-1,side)
}

// One continuous cuff per arm. The seam and stripe share their edge vertices.
function jacket(m,rows,across){
  loft(m,rows,across,[cloth,cloth,yellow,cuff,cuff,cuff,cuff],22,2)
}

// The right wrist stays anchored. Rotation tapers out from the contact
// patches on the thumb, index and middle finger across the metacarpals.
function rightHand(m){
  const across=[-.60,1,.17]
  jacket(m,[[194,-116,112,48,45,0,0,.80],[150,-86,82,43,38,0,0,1],
    [133,-74,72,41,35,0,0,1],[128,-70,69,41,35,0,0,1],
    [119,-62,64,40,34,0,0,.85],[114,-58,61,40,34,0,0,1.15],
    [112,-56,60,37,31,0,0,.84],[113,-57,60,25,21,0,0,.51]],across)
  loft(m,[
    [127,-69,75,29,25,0,0,.68],[106,-49,56,27,22,0,0,.79],
    [95,-40,46,27,21,.04,0,.95],[82,-32,34,31,24,.14,0,1],
    [69,-24,17,36,24,.29,0,1.04],[58,-17,0,37,22,.49,0,1],
    [49,-13,-12,35,19,.63,0,.99],[44,-12,-17,28,12,.70,0,.94],
    [42,-12,-20,19,6,.73,0,.84],[42,-12,-22,0,0,.73,0,.79]
  ],across,skin,22)
  // Thumb saddle, MCP, IP and pad on the near edge of the rim.
  digit(m,[[78,-28,28,.19,0],[56,-23,28,.39,0],[35,-15,32,.68,0],
    [18,-8,34,.93,0],[4,-3,34,1,0]],14,[.12,.23,1])
  digit(m,[[57,2,5,.52,0],[41,15,-4,.68,0],[28,22,-15,.88,0],
    [13,25,-22,1,0],[1,23,-18,1,0]],10.1,[.18,1,.12])
  digit(m,[[55,-6,-5,.55,0],[39,2,-18,.74,0],[28,6,-30,.86,0],
    [12,3,-37,.97,0],[1,0,-34,1,0]],9.5,[0,.6,-1])
  digit(m,[[58,-19,-10,.48,0],[47,-15,-25,.63,0],[29,-12,-32,.77,0],
    [18,-15,-28,.82,0],[16,-22,-21,.89,0]],8.8,[.5,.6,-1],false)
  digit(m,[[66,-33,-7,.36,0],[52,-31,-19,.48,0],[39,-30,-23,.62,0],
    [30,-32,-16,.71,0],[30,-34,-8,.73,0]],7.8,[.8,.1,-1],false)
}
function leftHand(m){
  const across=[.24,1,.10]
  jacket(m,[[-194,-109,112,55,48,0,0,.83],[-148,-87,92,45,39,0,0,1],
    [-132,-75,83,43,36,0,0,1],[-127,-72,80,43,36,0,0,1],
    [-115,-64,74,40,34,0,0,.83],[-111,-60,72,39,33,0,0,1.12],
    [-109,-59,70,36,32,0,0,.78],[-111,-60,72,25,21,0,0,.52]],across)
  loft(m,[[-120,-68,80,28,24,0,0,.6],[-101,-55,66,27,23,0,0,.81],
    [-90,-51,56,32,24,0,0,1],[-81,-47,42,37,22,0,0,.99],
    [-76,-48,25,34,19,0,0,.89],[-69,-49,11,29,14,0,0,.87],
    [-64,-52,9,20,6,0,0,.8],[-64,-52,8,0,0,0,0,.77]],across,skin,20)
  // Thumb against back of grip. Three fingers wrap around its front.
  digit(m,[[-85,-49,43,0,0],[-80,-31,45,0,0],[-75,-18,44,0,0],
    [-76,-12,31,0,0],[-76,-13,15,0,0]],13.5,[-.9,.4,.2],false)
  for(let i=0;i<3;i++){
    const y=-51-15*i,z=7+7*i
    digit(m,[[-76,y+3,z+16,0,0],[-66,y+1,z-2,0,0],[-47,y,z-6,0,0],
      [-32,y,z,0,0],[-27,y+1,z+18,0,0],[-36+i,y+2+1.5*i,z+34-1.6*i,0,0]],10.3-i*.59,[1,.25,.43])
  }
  // Index finger in the trigger guard. Its base stays in the palm.
  digit(m,[[-79,-25,24,0,0],[-70,-27,-1,0,.2],[-59,-30,-18,0,.65],
    [-41,-32,-17,0,.94],[-32,-34,-10,0,1]],9.35,[.7,.5,-.3])
}
function radioWheel(m){
  const n=56
  const rim=(i,r,x,br=1)=>{
    const a=TAU*i/n
    return point([x,r*cos(a),r*sin(a)],br*(.84+.17*cos(a)+.09*sin(a)),1)
  }
  for(let i=0;i<n;i++){
    const strip=i===0||i===n-1
    const ring=(r,x,R,X,col,k=1)=>face(m,rim(i,r,x,k),rim(i+1,r,x,k),rim(i+1,R,X,k),rim(i,R,X,k),col)
    ring(0,-11,26,-11,plasticGray)
    ring(26,-11,28,-9,strip?yellow:edge)
    ring(28,-9,28,9,strip?yellow:rubber,i%2?.94:1.32)
    ring(28,9,26,11,strip?yellow:edge)
    ring(26,11,20,11,strip?yellow:carbon)
    ring(20,11,18,11,metal)
    ring(18,11,17,6,edge)
    ring(17,6,0,6,0x090d13)
    if(i%8===0){
      face(m,rim(i-2,6,10),rim(i,6,10),rim(i+2,18,9),rim(i,18,9),metal)
      face(m,rim(i-1,6,10.3),rim(i,6,10.3),rim(i+2,18,9.3),rim(i+1,18,9.3),edge)
    }
    ring(7,7,7,11,carbon);ring(7,11,4,11,edge)
    ring(4,11,3,12,yellow);ring(3,12,0,12,rubber)
  }
}
function transmitterBody(m,screen,bar){
  // Pistol grip slopes down and back toward the left wrist.
  loft(m,[[-48,-134,56,21,23,0,0,.64],[-48,-98,43,17,19,0,0,.94],
    [-48,-62,29,16,17,0,0,1],[-48,-25,19,17,21,0,0,.85],[-48,1,18,22,28,0,0,.63]],
    unitX,rubber)
  for(let i=0;i<6;i++){
    const y=-47-i*8
    rounded(m,-48,y,41+i*3,21,3,2,.8,plasticGray)
  }
  rounded(m,-48,-131,23,68,28,122,6,carbon)
  rounded(m,-48,-141,23,69,9,123,3,rubber)
  // Moulded shell. Sections run nose to tail in the Z direction.
  const profile=[[-76,8,25,9],[-68,9,28,19],[-32,10,29,22],[7,13,29,26],
    [24,19,32,29],[62,12,36,16],[73,12,35,11]]
  let prev
  for(const [z,y,w,h] of profile){
    const k=Math.min(h*.52,6)
    const ring=[[-w+k,-h],[-w,-h+k],[-w,h-k],[-w+k,h],[w-k,h],[w,h-k],[w,-h+k],[w-k,-h]]
      .map(([a,b])=>[-44+a,y+b,z])
    for(let j=0;j<8;j++){
      const i=(j+1)%8
      if(prev)m.quad(prev[j],ring[j],ring[i],prev[i],j===7?rubber:carbon,[.7,.83,1.36,1.14,1.43,.87,.68,.68][j])
      if(z===73||z===-76)m.quad(ring[j],ring[i],[-44,y,z],[-44,y,z],plasticGray)
    }
    prev=ring
  }
  rounded(m,-44,11,72,59,17,5,3,0x15191e)
  rounded(m,-44,19,74,57,2,2,1,yellow)
  for(let j=0;j<5;j++)m.box(-44,4+2.3*j,75,34,.9,1.1,carbon)
  for(const k of [-1,1]){
    const x=-44+k*25
    tube(m,[x,11,74],[x,11,75.5],2.2,2.2,edge,12)
    m.box(x,10.6,75.6,2.7,.8,.4,rubber)
  }
  // The operator looks down onto a slanted display, never into the wheel hub.
  rounded(screen,0,0,0,75,49,7,5,plasticGray)
  rounded(screen,0,1,3,69,41,3,3,edge)
  rounded(screen,0,1,4.5,66,38,1.5,2,0x101821)
  rounded(screen,-5,1,5.1,48,30,.8,1,0x8cbab2)
  for(let i=0;i<9;i++){
    screen.box(-25+i*3,-9,5.7,2,11+i*.92,.25,0x729b95)
    bar.box(-25+i*3,-9,6,2,11+i*.92,.23,0x153d41)
  }
  screen.box(10,4,5.8,9,7,.3,0x204549)
  screen.box(10,5,6,7,5,.3,0xa3eacb)
  screen.box(15,6,6,1.4,3,.3,0x204549)
  for(let j=0;j<3;j++)screen.box(10,-3-3*j,6,10-j*2,1.5,.3,0x274247)
  for(let j=0;j<3;j++){
    tube(screen,[26,11-j*10,5],[26,11-j*10,6.5],3,2.75,edge,14)
    tube(screen,[26,11-j*10,6.5],[26,11-j*10,7],2,2,j?plasticGray:0x63ed95,14)
  }
  for(const obj of [screen,bar]){
    for(let j=0;j<obj.buf.length;j+=9){
      const y=obj.buf[j+1],z=obj.buf[j+2]
      obj.buf[j]-=44
      obj.buf[j+1]=36+y*.57+z*.82
      obj.buf[j+2]=46-y*.82+z*.57
    }
  }
  for(const k of [-1,1]){
    const x=-44+15*k
    tube(m,[x,32,-12],[x,43,-12],8,7,rubber,16)
    tube(m,[x,43,-12],[x,45,-12],7,6,edge,16)
    m.box(x,45,-9,1.5,.4,5.4,yellow)
    tube(m,[x,30,-34],[x,34,-34],4,4,rubber)
    tube(m,[x,34,-34],[x,35,-34],2.6,2.6,metal)
  }
  tube(m,[-45,25,-58],[-45,41,-64],8,6,plasticGray)
  tube(m,[-45,40,-64],[-45,83,-82],4.5,3.3,rubber)
  oval(m,-45,83,-82,3.3,3,3.3,rubber)
  tube(m,[-20,0,0],[-10,0,0],27,24,edge,36)
  tube(m,[-11,0,0],[-8,0,0],23,23,rubber,36)
  // Trigger guard and moving trigger, in front of the grip.
  tube(m,[-47,-9,-32],[-47,-43,-28],3,3,rubber)
  tube(m,[-47,-43,-28],[-47,-50,14],3,3,rubber)
  loft(m,[[-47,-9,-2,6,2,0,0,1],[-47,-26,-6,6,2,0,.7,1],
    [-47,-33,-7,6,2,0,1,1],[-47,-40,-4,6,2,0,1,1]],unitX,yellow,10)
}
export function transmitter(Mesh,lite=false){
  const model=new Mesh(),screen=new Mesh(),meter=new Mesh()
  model.lite=screen.lite=lite
  transmitterBody(model,screen,meter)
  radioWheel(model)
  leftHand(model)
  rightHand(model)
  model.buf.push(...screen.buf)
  for(const obj of [model,meter]){
    for(let i=0;i<obj.buf.length;i+=9){
      obj.buf[i]*=.001;obj.buf[i+1]*=.001;obj.buf[i+2]*=.001
    }
  }
  return [model,meter]
}

// Local coordinates: a driver faces -Z and holds a radio in front of their chest.
export function neighbour(Mesh,side,lite=false){
  const m=new Mesh(),s=side
  m.lite=lite
  const shirt=s<0?0x2264a2:0xaa3935,arm=s<0?0x194774:0x74212d
  const hair=s<0?0x412822:0x2b2324,tone=s<0?0xca895d:0xe6a979
  for(const k of [-1,1]){
    tube(m,[k*.115,.07,0],[k*.087,.8,.01],.055,.088,0x222936,10)
    oval(m,k*.115,.054,-.055,.068,.054,.13,0x171c24)
  }
  tube(m,[0,.74,0],[0,1.23,-.03],.153,.191,shirt,14)
  tube(m,[0,1.17,-.03],[0,1.30,-.045],.181,.128,shirt,14)
  tube(m,[0,1.25,-.07],[0,1.41,-.105],.068,.061,tone)
  oval(m,0,1.455,-.122,.099,.132,.107,tone,14)
  oval(m,0,1.493,-.086,.106,.116,.098,hair,14)
  oval(m,0,1.54,-.127,.114,.085,.12,arm,16)
  oval(m,0,1.516,-.233,.102,.014,.092,shirt)
  oval(m,0,1.437,-.226,.024,.025,.025,tone)
  for(const k of [-1,1]){
    oval(m,k*.097,1.455,-.108,.017,.034,.022,tone)
    oval(m,k*.068,1.465,-.206,.008,.009,.009,hair)
    const shoulder=[k*.164,1.219,-.06],elbow=[k*.203,.999,-.148],wrist=[k*.077,1.03,-.395]
    oval(m,...shoulder,.085,.079,.082,arm)
    tube(m,shoulder,elbow,.081,.062,arm)
    tube(m,elbow,wrist,.063,.041,arm)
    tube(m,add(elbow,add(wrist,elbow,-1),.7),wrist,.052,.04,shirt)
    tube(m,add(elbow,add(wrist,elbow,-1),.81),add(elbow,add(wrist,elbow,-1),.86),.055,.05,0xedeef0)
    oval(m,...elbow,.064,.063,.065,arm)
    oval(m,...wrist,.041,.04,.052,tone)
  }
  m.box(-.02,.94,-.416,.06,.15,.055,rubber)
  rounded(m,0,1.1,-.42,.14,.077,.084,.011,carbon)
  tube(m,[0,1.13,-.47],[0,1.27,-.51],.006,.005,rubber)
  tube(m,[.062,1.09,-.43],[.082,1.09,-.43],.04,.04,rubber,16)
  tube(m,[.082,1.09,-.43],[.083,1.09,-.43],.028,.028,metal,16)
  tube(m,[.083,1.09,-.43],[.084,1.09,-.43],.024,.024,rubber,16)
  for(let i=0;i<6;i++){
    const a=i*PI/3
    tube(m,[.085,1.09,-.43],[.085,1.09+.027*cos(a),-.43+.027*sin(a)],.004,.002,metal,6)
  }
  m.box(0,1.063,-.377,.106,.004,.002,yellow)
  rounded(m,0,1.099,-.378,.094,.046,.005,.003,rubber)
  m.box(-.01,1.084,-.375,.061,.03,.003,0x77a6a5)
  for(let i=0;i<4;i++)m.box(-.033+i*.008,1.088,-.373,.005,.006+i*.004,.002,0x252d31)
  for(let i=0;i<3;i++)m.box(.033,1.086+i*.011,-.373,.008,.004,.003,i?metal:0x2ff170)
  for(let k of [-1,1]){
    tube(m,[.04*k,1.13,-.4],[.04*k,1.148,-.4],.009,.009,rubber)
    oval(m,.072*k,1.055,-.406,.04,.029,.05,tone)
    for(let i=0;i<3;i++)tube(m,[k*.076,1.035-i*.012,-.378],[k*.049,1.045-i*.012,-.389],.008,.007,tone)
  }
  return m
}
