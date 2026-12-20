// Unit = one metre. All props stay beyond the course, facing inwards.
// Visitors are represented only by live drivers in the driver camera.
const {sin,cos,PI}=Math
const steel=0x8998a7, charcoal=0x202733, ink=0x141924, white=0xe6ecf2
const amber=0xf5b62b, red=0xd2413d, blue=0x2268bb, graphite=0x384459

function positions({bounds:{minX:a,maxX:b,minZ:z,maxZ:e}}){
  const x=(a+b)*.5, span=Math.min(1.65,Math.max(1.178,(b-a)*.34))
  const benches=[x-span,x+span]
  return {benches,fan:[benches[1]+.41,1.025,z-.53],a,b,z,e}
}

// Elliptical sections with a baked overhead light.
function loft(m,sections,color,n=8){
  let last
  for(const [x,y,z,w,d] of sections){
    const row=[]
    for(let i=0;i<n;i++){
      const a=i*2*PI/n
      row.push([x+w*cos(a),y,z+d*sin(a),.86+.12*sin(a)-.1*cos(a)])
    }
    if(last)for(let i=0;i<n;i++){
      const j=(i+1)%n
      m.quad(last[i],last[j],row[j],row[i],color,w===0?1.18:1)
    }
    last=row
  }
}
function segment(m,a,b,r,s,color){
  const [x,y,z]=b.map((v,i)=>v-a[i]),h=Math.hypot(x,z)||.0001,L=Math.hypot(x,y,z)
  const point=(v,i,R)=>{
    const c=cos(i*PI/3),t=sin(i*PI/3)
    return [v[0]+R*(c*z/h-t*x*y/(h*L)),v[1]+R*t*h/L,v[2]-R*(c*x/h+t*z*y/(h*L)),.84+.16*t]
  }
  for(let i=0;i<6;i++)m.quad(point(a,i,r),point(b,i,s),point(b,i+1,s),point(a,i+1,r),color)
}

// Match the carpet's UVs. Shade is baked into the vertices, including
// contact under each foot, so no transparency pass or texture is needed.
function footShade(m,x,z,w,d,sx,sz,color=0x5e6671,wallDistance=.4){
  const soft=a=>Math.min(1,Math.max(0,a))
  const vertex=(i,j)=>{
    const u=w*(i/6-1),v=d*(j/5-1)
    const fade=soft(1-(u/w)**4)*soft(1-(v/d)**4)
    const near=((Math.abs(u)-sx)/(.20*w))**2+((Math.abs(v)-sz)/(.35*d))**2
    const dim=1-fade*(.41+.66*Math.exp(-near))
    const depth=soft(.52+1.25*(wallDistance+(sx<.25?-u:v)))
    return [x+u,-.002,z+v,Math.max(.18,dim)*depth]
  }
  for(let i=0;i<12;i++)for(let j=0;j<10;j++){
    const points=[vertex(i,j),vertex(i+1,j),vertex(i+1,j+1),vertex(i,j+1)]
    m.quad(...points,color,1,1,points.map(p=>[p[0]*1.6,p[2]*1.6]))
  }
}
function mini(m,x,y,z,color){
  const b=(u,h,v,w,d,l,c)=>m.box(x+u,y+h,z+v,w,d,l,c)
  b(0,.0004,0,.164,.001,.082,0x171918)
  b(0,.006,0,.169,.026,.077,color)
  b(-.009,.031,0,.089,.021,.063,ink)
  b(-.014,.051,0,.077,.005,.067,color)
  b(-.072,.033,0,.009,.023,.042,ink)
  b(-.072,.055,0,.022,.004,.083,color)
  b(.032,.011,.039,.045,.012,.002,white)
  for(const u of [-.05,.05])for(const j of [-1,1]){
    const wheel=(a,r)=>[x+u+r*sin(a),y+.013+r*cos(a),z+j*.043]
    for(let i=0;i<8;i++){
      const a=i*PI/4,t=a+PI/4
      m.quad(wheel(a,.014),wheel(t,.014),wheel(t,.008),wheel(a,.008),ink)
      m.quad(wheel(a,.008),wheel(t,.008),wheel(0,0),wheel(0,0),steel)
    }
  }
}
function bench(m,x,z,accent,service){
  const b=(u,h,v,w,d,l,c)=>m.box(x+u,h,z+v,w,d,l,c)
  footShade(m,x,z,.70,.32,.57,.185)
  for(const i of [-1,1]){
    for(const k of [-1,1])b(i*.57,0,k*.185,.043,.75,.042,graphite)
    b(i*.57,.092,0,.042,.04,.41,steel)
  }
  b(0,.722,0,1.24,.047,.47,0xb39271)
  b(0,.716,.235,1.24,.05,.01,0xedd6a5)
  b(0,.098,0,1.12,.026,.375,graphite)
  for(let i=0;i<2;i++){
    const u=-.262+i*.52
    b(u,.125,0,.49,.193,.328,i?0x344458:ink)
    b(u,.307,0,.504,.027,.342,0x657588)
    b(u,.212,.165,.148,.035,.004,steel)
    b(u,.25,.17,.113,.018,.004,ink)
  }
  // Fabric front panel hangs below the worktop, leaving storage visible.
  b(0,.355,.207,1.13,.365,.019,ink)
  b(0,.361,.218,1.134,.017,.004,accent)
  b(-.54,.378,.219,.038,.329,.004,accent)
  const p=(u,h)=>[x+u,h,z+.22]
  m.label(p(-.405,.644),p(.405,.644),p(.405,.433),p(-.405,.433),0,service?136:4,512,110)

  b(-.067,.77,.061,.613,.007,.277,graphite)
  mini(m,x-.047,.777,z+.101,accent)
  // Parallel handles on a tool rack and a turnable bench light.
  if(service){
    // Lap timing laptop. A few bright rows and a progress bar read from the track.
    b(-.387,.77,.001,.322,.015,.221,steel)
    b(-.387,.785,-.008,.293,.002,.137,ink)
    b(-.387,.785,-.111,.322,.208,.013,ink)
    b(-.387,.797,-.103,.297,.182,.004,0x214871)
    for(let i=0;i<4;i++){
      const len=[.165,.137,.184,.118][i]
      b(-.508,.813+i*.034,-.099,.019,.019,.003,white)
      b(-.479+len/2,.819+i*.034,-.099,len,.011,.003,i===3?amber:0x7fcfec)
    }
    b(-.387,.955,-.1,.298,.023,.003,0x6ebff2)
    b(-.14,.77,-.167,.074,.063,.072,red)
    b(-.14,.833,-.167,.078,.009,.076,ink)
  }else{
    b(-.462,.77,.014,.195,.056,.142,ink)
    for(let i=0;i<5;i++){
      const u=-.526+i*.032
      b(u,.826,.04,.008,.058,.008,steel)
      b(u,.881,.04,.021,.07+i%2*.021,.021,i%2?red:amber)
    }
    b(-.445,.77,-.161,.135,.024,.072,charcoal)
    b(-.445,.79,-.161,.019,.315,.018,steel)
    b(-.301,1.091,-.161,.31,.016,.016,steel)
    b(-.156,1.073,-.067,.075,.048,.24,graphite)
    b(-.156,1.064,-.067,.066,.012,.228,0xfff8d8)
    // Low case for the spares, brass latches and a folding handle.
    b(.402,.77,-.02,.33,.155,.199,red)
    b(.402,.88,-.02,.34,.014,.207,ink)
    for(const u of [.302,.502])b(u,.862,.083,.029,.056,.011,steel)
    b(.402,.921,-.02,.116,.027,.02,ink)
  }
}
function cage(m,[x,y,z]){
  m.box(x,.77,z,.211,.026,.142,graphite)
  m.box(x,.795,z-.026,.052,.212,.045,steel)
  const at=(a,r,d)=>[x+cos(a)*r,y+sin(a)*r,z+d]
  for(let j=0;j<24;j++){
    const a=j*PI/12,b=a+PI/12
    m.quad(at(a,.163,-.042),at(b,.163,-.042),at(b,.163,.035),at(a,.163,.035),steel,.88+.12*sin(a))
    m.quad(at(a,.163,.036),at(b,.163,.036),at(b,.15,.036),at(a,.15,.036),charcoal)
    if(j%3===0)m.quad(at(a,.153,.035),at(a+.035,.153,.035),at(a+.17,.024,.035),at(a,.024,.035),steel)
  }
  m.box(x,y-.022,z+.029,.045,.045,.017,ink)
}
function rotor(m){
  for(let i=0;i<5;i++){
    const a=i*2*PI/5
    const p=(t,r)=>[cos(a+t)*r,sin(a+t)*r,0]
    m.quad(p(0,.01),p(.08,.125),p(.38,.142),p(.67,.027),i?blue:0x73aee0)
  }
}
function trolley(m,x,z){
  const b=(u,h,v,w,d,l,c)=>m.box(x+u,h,z+v,w,d,l,c)
  footShade(m,x,z,.265,.389,.137,.23)
  for(const j of [-1,1])for(const k of [-1,1])b(j*.137,0,k*.23,.05,.078,.065,ink)
  b(0,.067,0,.374,.49,.574,red)
  for(let i=0;i<4;i++){
    b(-.192,.20+i*.092,0,.012,.011,.528,ink)
    b(-.204,.222+i*.092,0,.014,.018,.345,steel)
  }
  b(0,.551,0,.404,.041,.594,charcoal)
  b(.131,.592,0,.023,.063,.575,red)
  mini(m,x,.592,z-.124,amber)
  mini(m,x,.592,z+.066,blue)
  for(const k of [-1,1])b(k*.139,.577,.282,.019,.165,.02,steel)
  b(0,.739,.282,.316,.025,.028,ink)
}

export function clubHall(Mesh,track){
  const m=new Mesh()
  if(track.id==='virage')return virageRoom(m,track)
  const {benches,fan,a,b,z,e}=positions(track)
  bench(m,benches[0],z-.601,amber,false)
  bench(m,benches[1],z-.601,blue,true)
  cage(m,fan)
  trolley(m,b+.60,(e+z)/2)

  // Bunting sits high on the wall, clear of the timing arch and driving lines.
  const len=b-a+1.52, count=Math.max(13,Math.round(len/.323))
  const point=(u,h=0)=>[a-.76+len*u,2.21-.31*sin(PI*u)-h,z-.78]
  for(let i=0;i<count;i++){
    const l=i/count,r=(i+1)/count
    m.quad(point(l),point(r),point(r,.009),point(l,.009),graphite)
    const v=point((i+.5)/count,.23)
    m.quad(point(l+.08/count,.01),point(r-.08/count,.01),v,v,[amber,white,blue,red][i%4])
  }
  return m
}

export function movingHall(Mesh,track){
  if(track.id==='virage')return []
  const {fan}=positions(track), spinner=new Mesh()
  rotor(spinner)
  return [{mesh:spinner,pose:time=>[...fan,0,time*9,0]}]
}

// Omit this mesh for cameras above the roof (overhead and grandstand).
export function clubCeiling(Mesh,track){
  const m=new Mesh(),{minX,maxX,minZ,maxZ}=track.bounds
  const a=minX-1,b=maxX+1,c=minZ-1,d=maxZ+1
  const nx=Math.ceil((b-a)/2.2),nz=Math.ceil((d-c)/2.45)
  m.quad([a,2.75,c],[b,2.75,c],[b,2.75,d],[a,2.75,d],0x9eaaba)
  for(let i=0;i<nx;i++){
    const x=a+(b-a)*(i+.5)/nx
    m.box(x,2.711,(d+c)/2,.035,.04,d-c,0x8e9baa)
    for(let j=0;j<nz;j++){
      const z=c+(d-c)*(j+.5)/nz
      m.box(x,2.672,z,.956,.046,.354,0x697988)
      m.quad([x-.466,2.67,z-.165],[x+.466,2.67,z-.165],[x+.466,2.67,z+.165],[x-.466,2.67,z+.165],0xe2e9f2)
      for(const k of [-1,1]){
        const l=z+.076*k
        m.quad([x-.44,2.669,l-.063],[x+.44,2.669,l-.063],[x+.44,2.669,l+.063],[x-.44,2.669,l+.063],0xfffffa)
      }
    }
  }
  for(let j=1;j<nz;j++)m.box((a+b)/2,2.716,c+(d-c)*j/nz,b-a,.035,.045,0x8d9bad)
  return m
}

// Club layout. A pilot faces -Z. The model rack is on the right (+X),
// the white block wall is opposite the drivers and the doorway behind them.
// Keep enclosure separate so the two overhead cameras can see over it.
function roomBounds(track){
  const {minX,maxX,minZ,maxZ}=track.bounds
  const length=maxX-minX,depth=maxZ-minZ
  return {
    left:minX-.67,right:maxX+.965,far:minZ-.41,near:maxZ+.97,
    doorX:maxX-Math.min(.78,length*.23),doorHalf:Math.min(.87,length*.27),
    shelf:minZ+depth*.56, bridge:minZ+Math.min(1.27,depth*.42),
  }
}
const concrete=0xeee9df, trim=0x898885, darkWall=0x383638, carpet=0x88857e
function outlet(m,x,z,side){
  for(const j of [-1,1]){
    m.box(x+j*.011,0,z,.014,.257,.016,ink)
    m.box(x+j*.038,.24,z+.01*side,.071,.073,.05,0xdddcd5)
    m.box(x+j*.038,.25,z+.038*side,.05,.05,.01,0x888985)
  }
}
export function clubWalls(Mesh,track){
  const m=new Mesh()
  if(track.id!=='virage')return m
  const {left:a,right:b,far:z,near:e,doorX:x,doorHalf:h,shelf}=roomBounds(track)
  const width=b-a,depth=e-z
  const end=b-.83
  const back=(x1,x2,y1,y2,col,offset=0)=>m.quad(
    [x1,y1,z+offset,.82],[x2,y1,z+offset,.79],[x2,y2,z+offset,1],[x1,y2,z+offset,.99],col)
  // Painted concrete joints. Warm, low-contrast divisions stay behind the racing surface.
  back(a,b,-.02,2.78,darkWall)
  back(a+.19,end,-.01,2.78,concrete,.004)
  for(let i=0;i<13;i++){
    const y=.17+i*.21
    back(a+.19,end,y,y+.005,0xd8d4cb,.006)
    for(let u=a+.26+i%2*.295;u<end-.04;u+=.59)back(u,u+.003,y,y+.21,0xe0dccf,.006)
  }
  m.box((a+b)/2,-.006,z+.017,width,.077,.021,trim)
  outlet(m,end+.30,z+.027,1)
  m.box(end+.49,-.006,z+.084,.197,2.8,.16,darkWall)
  // Dark side walls and recessed navy storage area.
  for(const k of [-1,1]){
    const side=k<0?a:b
    m.quad([side,-.02,z,.69],[side,-.02,e,.79],[side,2.78,e,1],[side,2.78,z,.95],darkWall)
    m.box(side-k*.014,-.006,(e+z)/2,.027,.076,depth,trim)
  }
  const storageEnd=shelf+.51
  const folds=24
  for(let i=0;i<folds;i++){
    const v=z+.2+(storageEnd-z-.2)*i/folds,w=z+.2+(storageEnd-z-.2)*(i+1)/folds
    m.quad([b-.036,0,v,.68],[b-.036,0,w,.64],[b-.036,2.74,w,1],[b-.036,2.74,v,.96],i%2?0x13182b:0x171e33)
  }
  // Opening and jambs, with a shallow lit strip of corridor instead of a flat black rectangle.
  const doorL=x-h,doorR=x+h
  for(const [l,r] of [[a,doorL],[doorR,b]]){
    m.box((l+r)/2,-.02,e,r-l,2.8,.059,darkWall)
    m.box((l+r)/2,-.006,e-.04,r-l,.076,.026,trim)
  }
  m.box(x,2.14,e,2*h,.64,.059,darkWall)
  m.box(x,-.012,e+.215,2*h,.009,.65,0xd2cfc5)
  m.box(x,0,e+.515,2*h,2.18,.045,0xc2c9d3)
  m.box(x+.08,0,e+.48,h*.91,2.08,.05,0x1a3962)
  for(const u of [doorL,doorR]){
    m.box(u,0,e+.203,.045,2.14,.604,0xb9b9b8)
    m.box(u,0,e-.038,.037,2.154,.037,0x6f7275)
  }
  m.box(x,2.12,e-.038,2*h+.035,.037,.036,0x777b7e)
  outlet(m,doorL-.49,e-.052,-1)
  // Small power box at the room's left edge, visible on the approach to the arch.
  m.box(a+.021,.243,z+.71,.042,.076,.14,0xe1ded3)
  m.box(a+.014,0,z+.71,.024,.245,.023,ink)
  return m
}

function pole(m,x,z,dx,dz,height){
  // Striped practice poles leaning against the back of the storage recess.
  for(let i=0;i<11;i++){
    const point=j=>[x+dx*j/11,.104+height*j/11,z+dz*j/11]
    segment(m,point(i),point(i+1),.013,.013,i%2?white:0xd63326)
  }
}
function cone(m,x,z){
  const orange=0xf24114
  m.box(x,-.003,z,.205,.016,.205,orange)
  const part=(low,high,r,s,color)=>loft(m,[[x,low,z,r,r],[x,high,z,s,s]],color,12)
  part(.012,.135,.091,.055,orange)
  part(.135,.186,.055,.04,white)
  part(.186,.259,.04,.018,orange)
}
function extinguisher(m,x,z){
  loft(m,[[x,0,z,.064,.064],[x,.032,z,.073,.073],[x,.374,z,.073,.073],
    [x,.408,z,.036,.036],[x,.415,z,.011,.011]],0xc72a24,12)
  m.box(x,.404,z,.055,.04,.045,ink)
  m.box(x,.439,z-.026,.028,.017,.15,red)
  segment(m,[x-.02,.424,z-.02],[x-.077,.409,z-.044],.008,.009,ink)
  segment(m,[x-.077,.409,z-.044],[x-.084,.204,z-.044],.009,.01,ink)
}
// The narrow grass-covered bridge is a stored obstacle, outside the circuit.
function grassBridge(m,x,z){
  const top=.237, half=.321, edge=.957, w=.124
  footShade(m,x,z,.185,.966,.112,.276,carpet,.798)
  for(const [a,b,h,k] of [[-edge,-half,.006,top],[-half,half,top,top],[half,edge,top,.006]]){
    const p=(v,y,d)=>[x+d,y,z+v]
    m.quad(p(a,h,-w),p(a,h,w),p(b,k,w),p(b,k,-w),0x639327,1,1,
      [[0,0],[.5,0],[.5,1],[0,1]])
    m.quad(p(a,h-.014,-w),p(a,h-.014,w),p(b,k-.014,w),p(b,k-.014,-w),0x323332)
    for(const side of [-1,1]){
      const d=w*side
      m.quad(p(a,h,d),p(b,k,d),p(b,k-.014,d),p(a,h-.014,d),0xd6d9d3)
      if(h!==k)segment(m,p(a,h-.011,d*.96),p(b,k-.011,d*.96),.011,.011,0xaeaead)
    }
  }
  m.box(x+w,top,z,.013,.019,2*half,0x20a7bd)
  for(const j of [-1,1]){
    const u=z+j*.273
    m.box(x,0,u,2*w+.034,.013,.056,0xd9ad24)
    for(const side of [-1,1])for(let i=0;i<7;i++){
      m.box(x+side*.106,.013+i*.03,u,.017,.03,.017,i%2?white:0xd82e25)
    }
  }
  const y=top-.049
  m.box(x-w-.005,y,z,.014,.052,2*half,0xffc136)
  for(let i=0;i<6;i++){
    const u=z-half+.012+i*.104
    const at=(d,h)=>[x-w-.013,y+h,u+d]
    m.quad(at(0,0),at(.048,0),at(.083,.052),at(.035,.052),0x141313)
  }
}

// The larger models sit nose-out on the steel rack, behind the 1:28 course.
function displayCar(m,x,y,z,color,truck=false,sideView=false){
  const point=(a,b,c)=>sideView?[x+c,y+b,z-a]:[x+a,y+b,z+c]
  const r=truck?.042:.029, h=truck?.102:.069, w=.083
  const profile=[[-.17,h-.016,.075],[-.14,h,.083],[-.088,h+.004,w],
    [-.032,h+.054,.065],[.071,h+.052,.066],[.133,h,w],[.166,h-.002,.08]]
  // Compact body with a raked screen and contrasting roof.
  for(let i=0;i<profile.length-1;i++){
    const [a,b,c]=profile[i],[d,e,f]=profile[i+1]
    const glass=i===2||i===4
    m.quad(point(a,b,-c),point(a,b,c),point(d,e,f),point(d,e,-f),glass?0x293749:color,i===0?.73:1)
    for(const j of [-1,1]){
      const p=point(a,b,c*j),q=point(d,e,f*j)
      const s=point(a,Math.min(h,b),w*j),t=point(d,Math.min(h,e),w*j)
      if(i>=2&&i<=4)m.quad(p,q,t,s,0x182332,.86)
      m.quad(s,t,point(d,r*.54,w*j),point(a,r*.54,w*j),color,j<0?.74:.82)
    }
  }
  const bumper=(x,w,b,c,hue)=>m.quad(point(x,b,-w),point(x,b,w),point(x,c,w),point(x,c,-w),hue)
  bumper(-.17,.082,r*.54,h-.016,color)
  bumper(.166,.081,r*.54,h-.003,color)
  bumper(-.171,.049,r*.54+.004,h-.021,0x151923)
  bumper(-.172,.018,r*.54+.007,r*.54+.016,0xcbd2d4)
  for(const s of [-1,1]){
    m.quad(point(-.172,h-.035,.047*s),point(-.172,h-.035,.079*s),
      point(-.172,h-.019,.075*s),point(-.172,h-.019,.039*s),0xf5eed8)
    m.quad(point(-.141,h+.001,.053*s),point(-.141,h+.001,.032*s),
      point(-.088,h+.005,.019*s),point(-.088,h+.005,.036*s),truck?ink:white)
    for(const j of [-1,1]){
      const a=j*.103
      const ring=(i,R,t=.012)=>point(a+R*cos(i*PI/4),r+R*sin(i*PI/4),s*(w+t))
      for(let i=0;i<8;i++){
        m.quad(ring(i,r),ring(i+1,r),ring(i+1,r,-.018),ring(i,r,-.018),0x171921,.8+.2*sin(i*PI/4))
        if(!(i%2)){
          m.quad(ring(i,r),ring(i+1,r),ring(i+2,r),ring(i,0),0x13141a)
          m.quad(ring(i,r*.47,.013),ring(i+1,r*.47,.013),ring(i+2,r*.47,.013),ring(i,0,.013),truck?0xb23320:steel)
        }
      }
    }
  }
  if(!truck)m.box(...point(.143,h-.001,0),.024,.008,.17,graphite)
}

function rack(m,x,z){
  const frame=0xd8d6cb
  const box=(u,v,w,a,b,c,col)=>m.box(x+u,v,z+w,a,b,c,col)
  footShade(m,x,z,.229,.534,.182,.47,carpet,.303)
  for(const i of [-1,1])for(const j of [-1,1]){
    box(i*.185,-.004,j*.466,.028,1.876,.027,frame)
    if(i<0)for(let k=0;k<30;k++){
      const y=.022+.061*k
      m.quad([x-.201,y,z+j*.466-.004],[x-.201,y,z+j*.466+.004],
        [x-.201,y+.011,z+j*.466+.004],[x-.201,y+.011,z+j*.466-.004],0x4d545d)
    }
  }
  box(.176,.028,0,.022,1.8,.916,0x111426)
  const rows=[[0x1c242a,0x317ccd,0xdc4027,0x292f37],
    [0xe4ae32,0xc6372b,0x241e2b,white],[0xf6b635,white,0xfdb12e,0x277caa]]
  for(let k=0;k<7;k++){
    const y=.035+k*.294
    box(0,y,0,.388,.022,.93,frame)
    if(k<3)for(let j=0;j<4;j++)displayCar(m,x-.006,y+.022,z+(j-1.5)*.218,rows[k][j],k===2)
    if(k===3||k===4)for(let j=0;j<3;j++){
      const p=(j-1)*.288
      box(0,y+.022,p,.308,.15,.262,j===1?0x4f6277:0x272d38)
      box(0,y+.164,p,.323,.025,.27,0x75818f)
      box(-.155,y+.097,p,.004,.035,.112,0xe1e1da)
    }
    if(k===5)for(let j=0;j<4;j++){
      const p=(j-1.5)*.205
      box(-.028,y+.022,p,.284,.138,.174,0x202734)
      box(-.17,y+.13,p,.011,.017,.173,j===1?amber:red)
    }
  }
}

function virageRoom(m,track){
  const {maxX:b,minZ:z,maxZ:e,minX:a}=track.bounds
  const {shelf,bridge,left,far}=roomBounds(track)
  rack(m,b+.697,shelf)
  grassBridge(m,b+.202,bridge)
  displayCar(m,b+.208,0,bridge,0xd33a1c,true,true)
  cone(m,b+.502,z+.117)
  pole(m,b+.502,z+.117,.16,-.17,1.486)
  cone(m,b+.688,z+.59)
  pole(m,b+.688,z+.59,.035,-.389,1.106)
  extinguisher(m,b+.734,z+.293)
  for(const dx of [0,.09,.181])segment(m,[b+.437+dx,0,z+.366],[b+.824,1.19,z+.412],.017,.013,ink)
  // Stacked storage tubs and the wall cabinet at the doorway end.
  const tubs=shelf+.615
  for(let i=0;i<3;i++){
    m.box(b+.634,i*.154,tubs,.293,.131,.25,i===1?0x688b77:0x8b9396)
    m.box(b+.634,i*.154+.126,tubs,.307,.027,.263,0xc3c6bf)
  }
  m.box(b+.791,.315,tubs+.265,.305,.887,.30,0xd2cebd)
  m.box(b+.63,.323,tubs+.265,.019,.873,.283,0xe0dccc)
  m.box(b+.615,.76,tubs+.356,.012,.05,.011,0x697078)
  // Low white practice frame and loose foam markers in the opposite corner.
  const f=left+.367
  for(const k of [-1,1]){
    m.box(f,0,e-.57+k*.268,.302,.02,.022,white)
    m.box(f,.015,e-.57+k*.268,.021,.449,.021,white)
  }
  m.box(f,.459,e-.57,.021,.021,.554,white)
  for(let i=0;i<5;i++){
    const start=[a-.275-.046*i,.024,e-.932-.127*i]
    const finish=[a-.345-.036*i,.023,e-1.47-.083*i]
    segment(m,start,finish,.027,.027,i===1||i===4?0x2d59bc:0xe4433c)
  }
  // Short segmented spare barriers placed against the white wall.
  const n=Math.floor((b-a)*.68/.067)
  for(let j=0;j<n;j++)m.box(a+.067*j,.002,far+.054,.067,.033,.036,j%2?0xd6403c:white)
  return m
}
