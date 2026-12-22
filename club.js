// Coordinates in the surveyed floor grid, +X right and +Z towards the drivers.
// Rendering and collision queries use the very same two rail contours.
const {sin,cos,PI,abs,min,max}=Math
const pink=0xfa3958,grey=0xe0deda,ink=0x19191d
const edge=(p,d,h,k=1)=>[p.x-sin(p.yaw)*d,h,p.z+cos(p.yaw)*d,k]

function fastener(m,x,z,h,r){
  m.dot(x,h,z,r,0x343238,12)
  const a=.6,ox=r*.75*cos(a),oz=r*.75*sin(a)
  m.quad([x-ox,h+.0004,z-oz],[x+ox,h+.0004,z+oz],
    [x+ox-.002,h+.0004,z+oz+.003],[x-ox-.002,h+.0004,z-oz+.003],0x14141a)
}
function railMesh(m,rail,t){
  const half=t.half,h=.028,s=t.scale
  const points=rail.points.filter((p,i,a)=>p.k||i===0||a[i-1].k||a[(i+1)%a.length].k||i%9===0)
  for(let i=0;i<points.length;i++){
    const p=points[i],q=points[(i+1)%points.length]
    const railColor=p.k?pink:grey
    const band=(d,e,y,v,col,k=1,l=k)=>m.quad(edge(p,d,y,k),edge(q,d,y,k),edge(q,e,v,l),edge(p,e,v,l),col)
    for(const a of [-1,1]){
      const lip=half*a
      band(lip,lip-a*.003,0,h-.002,railColor,.41,.83)
      band(lip-a*.003,lip-a*.005,h-.002,h,railColor,1.03,1.12)
      // Dark contact strip with a shallow approach bevel on the racing side.
      if(!p.k||abs(1/p.k)>.18*s)band(lip,lip+a*.025,.0035,.0002,0x48433e,.47,1.06)
    }
    band(-half+.005,half-.005,h,h,railColor)
    if(!p.k){
      const u=abs(cos(p.yaw))>.8?'x':'z'
      const a=p[u]/s,b=q[u]/s
      const at=Math.ceil(min(a,b)*2)*.5
      if(at<max(a,b)&&a!==b){
        const pos=rail.sample(p.s+abs(a-at)*s)
        const pos2=rail.sample(pos.s+.002)
        m.quad(edge(pos,-half,h+.0002),edge(pos,half,h+.0002),edge(pos2,half,h+.0002),edge(pos2,-half,h+.0002),0x777579)
      }
    }
  }
  // Place fasteners a quarter tile in from square tile seams.
  let prev=null
  for(const p of rail.points){
    const u=(abs(cos(p.yaw))>.8?p.x:p.z)/s
    if(!p.k&&abs(u-.125-Math.round((u-.125)*4)/4)>.008)continue
    if(prev&&Math.hypot(prev.x-p.x,prev.z-p.z)<(abs(p.k)*s>4?.105:.195)*s)continue
    fastener(m,p.x,p.z,h+.00035,.016*s)
    prev=p
  }
}

// Transponder receivers under the beam, looking straight down at the line.
export function readers(m,x,y,z,w){
  for(const k of [-1,0,1]){
    m.box(x,y-.007,z+k*w*.58,.026,.007,.058,0x2c3038)
    m.box(x,y-.010,z+k*w*.58,.013,.003,.013,0x8f1b22)
  }
}

function bridge(m,t){
  const {x,z}=t.gate,s=t.scale
  const black=0x151418,frame=0x29282c
  const w=.45*s,H=.505
  for(const k of [-1,1]){
    const a=z+w*k
    m.box(x,.028,a,.14,.008,.069,black)
    for(const j of [-1,1])for(const f of [-1,1])
      m.box(x+.029*j,.033,a+.028*f,.008,H,.008,frame)
    for(let i=0;i<8;i++){
      const y=.036+i*.06
      for(const u of [-1,1]){
        for(const f of [-1,1]){
          const a1=[x+u*.033,y,a+f*.031],a2=[x+u*.033,y+.06,a-f*.031]
          m.quad(a1,a2,[a2[0],a2[1]+.01,a2[2]],[a1[0],a1[1]+.01,a1[2]],black)
          const b1=[x+u*.03,y,a+f*.031],b2=[x-u*.03,y+.06,a+f*.031]
          m.quad(b1,b2,[b2[0],b2[1]+.009,b2[2]],[b1[0],b1[1]+.009,b1[2]],black)
        }
      }
    }
    for(const y of [.245,.474]){
      m.box(x,y,a,.075,.033,.068,0xb5232b)
      m.box(x,y+.012,a,.076,.005,.069,0xe4e1dc)
    }
  }
  m.box(x,H-.046,z,.055,.111,2*w+.063,black)
  readers(m,x,H-.046,z,w)
  for(const side of [-1,1]){
    const a=x+side*.028
    const banner=(width,top,bot,u,v,W,D,offset=0)=>m.label(
      [a,top,z+offset+width*side],[a,top,z+offset-width*side],
      [a,bot,z+offset-width*side],[a,bot,z+offset+width*side],u,v,W,D)
    banner(.322*s,H+.062,H-.012,1,257,253,59)
    m.box(x,H+.065,z,.054,.173,.262,black)
    banner(.119,H+.227,H+.074,1,321,150,95)
    for(let j=0;j<2;j++)for(let i=0;i<52;i++){
      if((i+j)%2)m.box(a,H-.043+j*.016,z+(i-25.5)*(2*w/52),.001,.016,2*w/52,0xf4f4eb)
    }
  }
  for(let i=0;i<3;i++){
    const b=z+.175*s+.057*i
    const uv=Array(4).fill([i+1,0])
    m.quad([x-.02,H+.066,b-.018],[x+.02,H+.066,b-.018],[x+.02,H+.066,b+.018],[x-.02,H+.066,b+.018],0xffffff,1,13,uv)
  }
}

function paddock(m,t){
  const s=t.scale
  function tile(x,z,X,Z,col){
    const pts=[[x,.0003,z],[X,.0003,z],[X,.0003,Z],[x,.0003,Z]].map(([u,h,v])=>[u*s,h,v*s])
    m.quad(...pts,col,1,1,pts.map(v=>[v[0]*4,v[2]*4]))
  }
  tile(2.95,1,3.55,2.05,0xb0aaa1)
  tile(.95,.95,3.55,1.05,0x9c9892)
  tile(.95,1,1.05,2.05,0x999790)
  tile(1.95,1.95,2.05,3,0x999790)
  for(const [x,z,dx,dz] of [[1.5,1.5,-1,-1],[2.5,1.5,1,-1],[1.5,2.5,1,1],[2.5,2.5,-1,1]]){
    for(let i=0;i<14;i++){
      const lip=j=>[(x+dx*.45*cos(PI*j/28))*s,.00039,(z+dz*.45*sin(PI*j/28))*s]
      const p=[(x+dx*.45)*s,.00039,(z+dz*.45)*s]
      m.quad(p,lip(i),lip(i+1),p,0x989691)
    }
  }
  // Spare wheels in the triangular space and the little row of parked cars.
  for(let k=0;k<6;k++){
    const x=(1.08+(k%3)*.061)*s,z=(1.09+Math.floor(k/3)*.057)*s
    const R=.022*s,h=k<3?.013:.036
    m.dot(x,h,z,R,ink,14)
    m.dot(x,h+.0002,z,R*.77,k<3?0x2586af:0x4c4c51,12)
    m.dot(x,h+.0005,z,R*.32,ink,9)
    for(let i=0;i<12;i++){
      const v=(j,y)=>[x+R*cos(j*PI/6),y,z+R*sin(j*PI/6)]
      m.quad(v(i,0),v(i+1,0),v(i+1,h),v(i,h),0x242224)
    }
  }
  const paints=[0xf7aa30,0x1c80c5,0xcee5f1,0x855791,0xd7ea48,0xff6222,0xf2f1ef,0x74c2d9,0xa684ce,0x579052,0xbac5de,0x353039]
  paints.forEach((color,i)=>{
    const x=(3.135+.227*(i%2))*s,z=(1.205+.142*Math.floor(i/2)+.054*(i%2))*s
    const a=.36,co=cos(a),si=sin(a)
    const v=(u,h,w)=>[x+(co*u-si*w)*s,h,z+(si*u+co*w)*s]
    const rect=(x,y,z,W,H,L,c)=>{
      const corners=h=>[v(x-W/2,h,z-L/2),v(x+W/2,h,z-L/2),v(x+W/2,h,z+L/2),v(x-W/2,h,z+L/2)]
      const b=corners(y),p=corners(y+H)
      m.quad(...p,c)
      for(let j=0;j<4;j++){const k=(j+1)%4;m.quad(b[j],b[k],p[k],p[j],c,.76)}
    }
    rect(0,.001,0,.172,.004,.084,0x514e4b)
    rect(0,.006,0,.16,.024,.075,color)
    rect(-.007,.030,0,.085,.018,.062,0x222a35)
    rect(-.009,.048,0,.047,.004,.059,color)
    rect(-.073,.037,0,.015,.004,.073,ink)
    for(const k of [-1,1]){
      rect(.08,.016,.023*k,.003,.008,.019,0xf3f0db)
      for(const a of [-1,1])rect(.049*a,.003,.037*k,.022,.018,.009,0x252326)
    }
  })
}
export function buildClub(m,gate,t){
  const s=t.scale
  for(let i=0;i<9;i++)for(let j=0;j<6;j++){
    const p=(x,z)=>[(i+x)*s*.5,0,(j+z)*s*.5]
    const a=[p(0,0),p(1,0),p(1,1),p(0,1)]
    m.quad(...a,0x4d4945,.97+.045*sin(3*i+5*j),14,a.map(([x,y,z])=>[x*2/s,z*2/s]))
  }
  paddock(m,t)
  for(const rail of t.rails)railMesh(m,rail,t)
  for(let i=0;i<16;i++)for(let k=0;k<2;k++){
    const z=t.gate.z+t.width*((i+.5)/16-.5)
    m.box(t.gate.x+(k-.5)*t.width/16,0,z,t.width/16,.001,t.width/16,(i+k)%2?0xe6e4db:0x303036)
  }
  bridge(gate,t)
}
