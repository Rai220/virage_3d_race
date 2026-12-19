// Unit = one metre. All props stay beyond the course, facing inwards.
// One static batch plus three rigid transforms. No per-frame mesh edits.
const {sin,cos,PI}=Math
const steel=0x8998a7, charcoal=0x202733, ink=0x141924, white=0xe6ecf2
const amber=0xf5b62b, red=0xd2413d, blue=0x2268bb, graphite=0x384459

function positions({bounds:{minX:a,maxX:b,minZ:z,maxZ:e}}){
  const x=(a+b)*.5, span=Math.min(1.65,Math.max(1.178,(b-a)*.34))
  const benches=[x-span,x+span]
  const pair=[
    {x:x-.255,z:z-.62,scale:.83,skin:0xd69872,hair:0x462d27,team:blue,cap:amber,side:1},
    {x:x+.255,z:z-.64,scale:.765,skin:0xeca983,hair:0x34272b,team:red,cap:ink,side:-1}
  ]
  return {benches,pair,fan:[benches[1]+.41,1.025,z-.53],a,b,z,e}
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
function footShade(m,x,z,w,d,sx,sz){
  const soft=a=>Math.min(1,Math.max(0,a))
  const vertex=(i,j)=>{
    const u=w*(i/6-1),v=d*(j/5-1)
    const fade=soft(1-(u/w)**4)*soft(1-(v/d)**4)
    const near=((Math.abs(u)-sx)/(.20*w))**2+((Math.abs(v)-sz)/(.35*d))**2
    const dim=1-fade*(.41+.66*Math.exp(-near))
    const depth=sz===0?1:soft(.97+1.25*(sx<.25?-u:v))
    return [x+u,-.002,z+v,Math.max(.18,dim)*depth]
  }
  for(let i=0;i<12;i++)for(let j=0;j<10;j++){
    const points=[vertex(i,j),vertex(i+1,j),vertex(i+1,j+1),vertex(i,j+1)]
    m.quad(...points,0x5e6671,1,1,points.map(p=>[p[0]*1.6,p[2]*1.6]))
  }
}
function visitor(m,{x,z,scale:k,skin,team,cap,side}){
  const p=(dx,y,dz)=>[x+dx*k,y*k,z+dz*k]
  const box=(a,b,c,w,h,d,t)=>m.box(...p(a,b,c),w*k,h*k,d*k,t)
  const band=(rows,t,n)=>loft(m,rows.map(([a,b,c,w,d])=>[...p(a,b,c),w*k,d*k]),t,n)
  footShade(m,x,z+.03,.219,.194,k*.105,0)
  for(const j of [-1,1]){
    const u=j*.105
    band([[u,.045,0,.054,.062],[u,.32,.015,.065,.07],[j*.079,.673,0,.082,.089]],graphite)
    band([[u,.003,.046,.076,.143],[u,.027,.046,.076,.143]],white,12)
    band([[u,.026,.046,.075,.143],[u,.069,.041,.072,.13],[u,.102,-.008,.055,.082],[u,.104,0,0,0]],ink)
    box(u,.076,.115,.065,.007,.018,white)
    box(u,.085,.087,.062,.008,.016,white)
    band([[u,.087,0,.059,.069],[u,.12,0,.06,.071]],charcoal)
  }
  band([[0,.576,0,.137,.09],[0,.645,0,.17,.109],[0,.675,0,.165,.113]],graphite,10)
  band([[0,.695,0,.168,.111],[0,.8,0,.155,.114],[.02*side,1.08,.04,.198,.117],[.02*side,1.14,.045,.161,.102],[0,1.18,.056,.068,.071]],team,10)
  band([[0,.635,0,.171,.114],[0,.70,0,.173,.113]],ink,10)
  band([[0,1.15,.053,.061,.056],[0,1.25,.075,.061,.059]],skin)
  band([[0,1.14,.046,.106,.088],[0,1.18,.054,.073,.072]],ink)
  m.quad(p(-.007,.69,.115),p(.007,.69,.115),p(.007,1.143,.164),p(-.007,1.143,.164),ink)
  // Small race number bib on the jacket.
  const tag=(a,b)=>p(a,b,.17+.1*a)
  m.label(tag(-.119,1.087),tag(-.028,1.087),tag(-.028,1.014),tag(-.119,1.014),side>0?257:341,385,82,62)
  for(const j of [-1,1]){
    const a=p(j*.145+.02*side,1.095,.045),b=p(j*.213,.863,.13)
    const c=p(j*.069,.89,.293),d=p(j*.106,.885,.253)
    const shoulder=j*.145+.02*side
    band([[shoulder,1.034,.045,.068,.071],[shoulder,1.091,.045,.077,.077],[shoulder,1.147,.045,.042,.043],[shoulder,1.16,.045,0,0]],team)
    band([[j*.213,.81,.13,0,0],[j*.213,.838,.13,.055,.057],[j*.213,.877,.13,.057,.058],[j*.213,.905,.13,0,0]],team)
    segment(m,a,b,.073*k,.054*k,team)
    segment(m,b,d,.058*k,.045*k,team)
    segment(m,p(j*.141,.878,.212),p(j*.126,.881,.23),.052*k,.051*k,white)
    segment(m,d,c,.047*k,.041*k,ink)
    band([[j*.065,.848,.295,.034,.044],[j*.065,.90,.30,.043,.045],[j*.065,.941,.304,0,0]],skin)
  }
  // A pistol-grip radio with its wheel and aerial.
  box(0,.836,.307,.06,.139,.071,ink)
  box(0,.923,.308,.133,.075,.099,charcoal)
  box(.068,.92,.308,.024,.064,.061,steel)
  box(-.02,.996,.333,.014,.105,.014,ink)
  box(0,.947,.358,.115,.009,.004,amber)
}

function head(m,{scale:k,skin,hair,cap}){
  const band=(rows,c)=>loft(m,rows.map(a=>a.map(v=>v*k)),c,10)
  band([[0,-.015,.023,.043,.047],[0,.022,.018,.077,.083],[0,.09,.008,.102,.106],[0,.137,0,.104,.107],[0,.21,0,.065,.061]],skin)
  band([[0,.026,-.05,.078,.061],[0,.134,-.035,.108,.097],[0,.17,-.02,.099,.097]],hair)
  for(const j of [-1,1]){
    m.box(j*.038*k,.082*k,.105*k,.014*k,.016*k,.01*k,hair)
    m.box(j*.038*k,.109*k,.104*k,.028*k,.006*k,.007*k,hair)
    m.box(j*.096*k,.062*k,0,.027*k,.047*k,.033*k,skin)
  }
  m.box(0,.059*k,.113*k,.018*k,.017*k,.012*k,skin)
  m.box(0,.032*k,.105*k,.036*k,.006*k,.004*k,0x8b4b38)
  band([[0,.137,-.01,.117,.122],[0,.198,-.009,.109,.118],[0,.236,-.019,.082,.083],[0,.252,-.013,0,0]],cap)
  band([[0,.141,.105,.113,.082],[0,.153,.105,.114,.082],[0,.153,.105,0,0]],cap)
  m.box(0,.16*k,.105*k,.049*k,.031*k,.008*k,white)
  m.box(0,.17*k,.11*k,.042*k,.012*k,.005*k,ink)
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
  const m=new Mesh(), {benches,pair,fan,a,b,z,e}=positions(track)
  bench(m,benches[0],z-.601,amber,false)
  bench(m,benches[1],z-.601,blue,true)
  for(const person of pair)visitor(m,person)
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
  const {pair,fan}=positions(track), spinner=new Mesh()
  rotor(spinner)
  const parts=[{mesh:spinner,pose:time=>[...fan,0,time*9,0]}]
  for(const person of pair){
    const mesh=new Mesh(),{x,z,scale:k,side}=person
    head(mesh,person)
    parts.push({mesh,pose:time=>[x,k*1.19,z+k*.088,-side*.32+.29*sin(time*1.62+side),0,.37+.06*cos(time*1.93+side)]})
  }
  return parts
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
