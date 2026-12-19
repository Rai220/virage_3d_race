// Original low-poly RC transmitters, drivers and articulated hands. Units are metres.
// The foreground is a second perspective pass. It shares no depth with the track.
const {PI,sin,cos,hypot}=Math
const TAU=2*PI
const add=(a,b,t=1)=>[a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t]
const unit=a=>a.map(x=>x/(hypot(...a)||1))
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const rubber=0x161a21, carbon=0x303641, edge=0x4c5663, metal=0xb5c0c7, yellow=0xffc21a
const skin=0xd99469,nail=0xf0b596

function tube(m,a,b,ra,rb,color,n=10){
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
function finger(m,points,rad,base=skin){
  for(let j=1;j<points.length;j++){
    const r=rad*(1-.06*j)
    tube(m,points[j-1],points[j],r+.0005,r,base,8)
    oval(m,...points[j],r,r,r,base,8,5)
  }
}
function forearm(m,elbow,wrist,sleeve,accent){
  const d=add(wrist,elbow,-1)
  const a=add(elbow,d,.72),b=add(elbow,d,.77),c=add(elbow,d,.86)
  tube(m,elbow,a,.05,.041,sleeve,14)
  tube(m,a,b,.042,.042,accent,14)
  tube(m,b,c,.042,.037,carbon,14)
  tube(m,c,wrist,.03,.029,skin,14)
}

// An RC pistol grip, held in the left hand. The steering axis points at the viewer.
export function transmitter(Mesh){
  const base=new Mesh(),wheel=new Mesh(),trigger=new Mesh(),hand=new Mesh(),meter=new Mesh()
  const m=base
  forearm(m,[-.24,-.152,.055],[-.119,-.067,-.009],0x232d42,yellow)
  oval(m,-.096,-.055,-.023,.038,.044,.026,skin)
  tube(m,[-.085,-.117,-.027],[-.06,.004,-.036],.022,.018,rubber)
  tube(m,[-.091,-.116,-.027],[-.076,-.047,-.028],.023,.021,carbon)
  rounded(m,-.039,.004,-.044,.179,.065,.061,.013,carbon)
  rounded(m,-.046,.011,-.015,.139,.051,.008,.007,rubber)
  rounded(m,-.067,.038,-.05,.10,.022,.050,.009,edge)
  rounded(m,-.055,.046,-.049,.065,.004,.038,.002,rubber)
  rounded(m,-.074,.009,-.010,.056,.033,.004,.004,edge)
  rounded(m,-.074,.009,-.007,.05,.026,.002,.002,0x609291)
  // LCD, trims, power LED and a short rubber antenna.
  for(let i=0;i<6;i++)meter.box(-.093+.0047*i,.002,-.005,.003,.004+.002*i,.001,0x1e3335)
  m.box(-.059,.002,-.005,.012,.009,.001,0x1b3436)
  m.box(-.059,.004,-.004,.008,.005,.001,0xadeccd)
  for(let i=0;i<3;i++)tube(m,[-.114,.018-i*.011,-.019],[-.114,.018-i*.011,-.009],.0035,.0035,i===0?0x71ef91:edge)
  tube(m,[-.105,.042,-.050],[-.115,.066,-.055],.006,.005,rubber)
  tube(m,[-.115,.066,-.055],[-.147,.100,-.064],.004,.003,rubber)
  oval(m,-.147,.100,-.064,.003,.003,.003,rubber)
  for(let i=0;i<2;i++){
    const x=-.058+i*.027
    tube(m,[x,.048,-.038],[x,.06,-.038],.008,.008,rubber)
    tube(m,[x,.06,-.038],[x,.061,-.038],.007,.007,edge)
    m.box(x,.061,-.041,.0017,.0005,.006,yellow)
  }
  m.box(-.065,-.018,-.009,.074,.003,.002,yellow)
  for(let k=0;k<3;k++){
    const x=-.097+k*.005
    m.quad([x,-.015,-.008],[x+.003,-.015,-.008],[x+.006,-.01,-.008],[x+.003,-.01,-.008],metal)
  }
  tube(m,[-.085,-.024,-.032],[-.099,-.067,-.032],.004,.004,rubber)
  tube(m,[-.099,-.067,-.032],[-.074,-.064,-.032],.004,.004,rubber)
  for(let j=0;j<3;j++){
    const y=-.067-j*.015,x=-.094-j*.002
    finger(m,[[x-.01,y,-.032],[x,y,-.013],[x+.015,y-.002,-.004],[x+.025,y-.003,-.009]],.009-j*.00045)
  }
  finger(m,[[-.106,-.056,-.004],[-.091,-.044,.004],[-.071,-.035,.006],[-.059,-.037,.003]],.013)
  oval(m,-.062,-.033,.013,.009,.005,.002,nail,9,5)
  // Throttle finger moves separately about the trigger hinge.
  tube(trigger,[-.08,-.024,-.028],[-.092,-.054,-.028],.004,.005,yellow)
  finger(trigger,[[-.11,-.046,-.036],[-.109,-.036,-.029],[-.102,-.034,-.017],[-.092,-.042,-.009]],.009)
  tube(m,[0,0,-.036],[0,0,-.003],.044,.038,edge,28)
  tube(m,[0,0,-.004],[0,0,.003],.036,.032,rubber,28)
  // Foam tyre with chamfered shoulders, knurling, six machined spokes and index band.
  function rim(i,r,z){const a=i*TAU/48;return [r*sin(a),r*cos(a),z,.85+.17*cos(a)-.09*sin(a)]}
  for(let i=0;i<48;i++){
    const ring=(r,z,R,Z,color,k=1)=>wheel.quad(rim(i,r,z),rim(i+1,r,z),rim(i+1,R,Z),rim(i,R,Z),color,k)
    const strip=i===0||i===47
    ring(.042,-.009,.042,.009,strip?yellow:rubber,i%2?.9:1.3)
    ring(.042,.009,.039,.013,strip?yellow:0x42474c)
    ring(.039,.013,.031,.013,strip?yellow:0x22252b)
    ring(.031,.013,.028,.013,metal)
    ring(.028,.013,.026,.006,edge)
    if(i%8===0){
      wheel.quad(rim(i-2,.009,.011),rim(i,.009,.011),rim(i+2,.028,.01),rim(i,.028,.01),metal)
      wheel.quad(rim(i-1,.009,.0114),rim(i,.009,.0114),rim(i+2,.028,.0104),rim(i+1,.028,.0104),edge)
    }
  }
  tube(wheel,[0,0,.005],[0,0,.012],.012,.011,carbon,16)
  tube(wheel,[0,0,.012],[0,0,.013],.006,.006,yellow,6)
  tube(wheel,[0,0,.013],[0,0,.014],.003,.003,rubber,6)
  // Thumb and index grip the right edge, the other fingers curl behind it.
  oval(hand,.088,-.037,.003,.041,.044,.025,skin)
  for(let j=0;j<3;j++){
    const x=.067+.008*j,y=-.004-.013*j
    finger(hand,[[.091,y-.022,.004],[x,y,-.002],[x-.012,y+.006,-.019],[x-.015,y-.006,-.028]],.009)
  }
  finger(hand,[[.086,-.023,.009],[.078,.006,.009],[.062,.026,.006],[.044,.034,.006],[.031,.030,.004]],.0105)
  finger(hand,[[.09,-.048,.017],[.064,-.042,.024],[.048,-.029,.026],[.034,-.018,.020]],.013)
  oval(hand,.037,-.020,.030,.008,.007,.003,nail,9,5)
  return [m,wheel,trigger,hand,meter]
}

export function pilotSleeve(Mesh){
  const m=new Mesh()
  forearm(m,[.25,-.136,.065],[.099,-.052,.003],0x232d42,yellow)
  return m
}

// Local coordinates: a driver faces -Z and holds a radio in front of their chest.
export function neighbour(Mesh,side){
  const m=new Mesh(),s=side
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
