// Metres on the floor. Each vertex is [x, z, radius of the centreline].
// The timing loop lies at the first point, on a straight. Positive yaw turns right.
const layouts = [
  // Viewed from the drivers' side (+Z). The painted stripe, not the timing
  // bridge on the opposite straight, is s=0 for comparing laps to the footage.
  {id:'virage', name:'Клуб «Вираж»', width:.83, level:'Клубная', note:'По видео клуба · 9 × 6 плиток',
    nodes:[[3.20,2.5],[4,2.5,.50],[4,.5,.50],[.5,.5,.50],[.5,2.5,.50],[1.5,2.5,.50],[1.5,1.5,.50],[2.5,1.5,.50],[2.5,2.5,.50]]},
  {id:'hall', name:'Большой зал', width:.84, level:'Средняя', note:'Две шпильки и скоростной внешний сектор',
    nodes:[[2,0],[4.4,0,.52],[4.4,3,.53],[0,3,.50],[0,2,.47],[3.32,2,.48],[3.32,1,.46],[0,1,.47],[0,0,.48]]},
  {id:'oval', name:'Первый старт', width:1, level:'Лёгкая',note:'Широкий овал для отработки руля и газа',
    nodes:[[2,0],[4.2,0,.96],[4.2,2,.96],[0,2,.96],[0,0,.96]]},
  {id:'sprint', name:'Спринт', width:.82,level:'Средняя', note:'Длинная прямая и торможение перед шпилькой',
    nodes:[[2,0],[6.6,0,.88],[5.1,2,.75],[3.65,2,.53],[2.55,1.15,.65],[1.4,3,.63],[0,3,.64],[0,0,.75]]},
  {id:'snake',name:'Серпантин',width:.77,level:'Сложная',note:'Связки поворотов с перекладкой руля',
    nodes:[[2.8,0],[6,0,.55],[6,3.7,.52],[5,3.7,.46],[5,1,.46],[4,1,.46],[4,3,.58],[2,3,.55],[2,1,.46],[1,1,.46],[1,3.7,.47],[0,3.7,.52],[0,0,.63]]},
  // Approximate reconstruction from the organizer's 29 Nov 2026 photo album. See SPRINT.md.
  {id:'arena',name:'Спринт Арена',width:1.37,level:'Спортивная',note:'Чемпионат России 2026 • схема по фото',
    nodes:[[4,0],[13.4,0,1.07],[13.4,5.38,.91],[9.5,5.38,.76],[9.5,3.85,.76],[11.8,3.85,.78],[11.8,1.85,.87],
      [7.7,1.85,.89],[7.7,5.38,.94],[3.1,5.38,.8],[3.1,3.77,.8],[5.9,3.77,.76],[5.9,2.1,.81],[0,2.1,.85],[0,0,.91]]}
]
const {sin,cos,atan2,hypot,abs,round,floor}=Math
const wrap=(s,l)=>s-l*floor(s/l)
// Surveyed rail centre lines. Both outlines run clockwise, so the usable
// track is inside the outer boundary and outside the infield. Each pair
// of back-to-back rails ends in a round cap. The bends on the outside of
// the course are much tighter than a fixed-width offset of a racing line.
const outlines=[
  [[.05,.05,.45],[4.45,.05,.45],[4.45,2.95,.45],[2.05,2.95,.45],
   [2.05,1.95,.05],[1.95,1.95,.05],[1.95,2.95,.45],[.05,2.95,.45]],
  [[.95,.95,.05],[3.55,.95,.05],[3.55,2.05,.05],[2.95,2.05,.05],
   [2.95,1.05,.45],[1.05,1.05,.45],[1.05,2.05,.05],[.95,2.05,.05]]
]

function clubGeometry(scale){
  const half=.035*scale
  const rails=outlines.map(nodes=>buildTrack({id:'rail',width:0,nodes},scale))
  const bounds={minX:0,minZ:0,maxX:4.5*scale,maxZ:3*scale}
  // Index short rail segments once. A nearby straight or a hairpin on a
  // different branch must never become a shortcut for the lap counter.
  const bin=.25*scale, buckets=new Map(), key=(i,j)=>i+64*j
  for(const rail of rails){
    const points=rail.points
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length],dx=b.x-a.x,dz=b.z-a.z
      const seg={x:a.x,z:a.z,dx,dz,inv:1/(dx*dx+dz*dz)}
      const margin=half+.155
      for(let x=floor((Math.min(a.x,b.x)-margin)/bin);x<=floor((Math.max(a.x,b.x)+margin)/bin);x++){
        for(let z=floor((Math.min(a.z,b.z)-margin)/bin);z<=floor((Math.max(a.z,b.z)+margin)/bin);z++){
          const k=key(x,z)
          if(!buckets.has(k))buckets.set(k,[])
          buckets.get(k).push(seg)
        }
      }
    }
  }
  function boundary(x,z){
    const list=buckets.get(key(floor(x/bin),floor(z/bin)))
    if(!list)return null
    let min=(.155+half)**2,nx=0,nz=0
    for(const a of list){
      const t=Math.max(0,Math.min(1,((x-a.x)*a.dx+(z-a.z)*a.dz)*a.inv))
      const dx=a.x+a.dx*t-x,dz=a.z+a.dz*t-z
      const d=dx*dx+dz*dz
      if(d<min){min=d;nx=dx;nz=dz}
    }
    if(!nx&&!nz)return null
    const dist=Math.sqrt(min)
    return {nx:nx/dist,nz:nz/dist,clearance:dist-half}
  }
  return {rails,half,bounds,boundary,gate:{x:2.25*scale,z:.5*scale},version:'club9x6'}
}

export function buildTrack(data,scale=1) {
  const nodes=data.nodes.map(([x,z,r=0])=>[x*scale,z*scale,r*scale])
  const n=nodes.length, width=data.width*scale
  const bends=nodes.map(([x,z,r],i)=>{
    const [x0,z0]=nodes[(i+n-1)%n], [x1,z1]=nodes[(i+1)%n]
    const yaw=atan2(z-z0,x-x0), next=atan2(z1-z,x1-x)
    const angle=atan2(sin(next-yaw),cos(next-yaw))
    const d=r*Math.tan(abs(angle)/2)
    return {x:x-d*cos(yaw),z:z-d*sin(yaw),exitX:x+d*cos(next),exitZ:z+d*sin(next),yaw,r,angle}
  })
  const sections=[]
  let length=0
  for(let i=0;i<n;i++) {
    const a=bends[i],b=bends[(i+1)%n]
    const dx=b.x-a.exitX,dz=b.z-a.exitZ
    if(dx*cos(b.yaw)+dz*sin(b.yaw)<-1e-6) throw Error('Перекрытие дуг '+data.id+' '+i)
    sections.push({x:a.exitX,z:a.exitZ,yaw:b.yaw,k:0,s:length})
    length+=hypot(dx,dz)
    if(b.r){
      sections.push({x:b.x,z:b.z,yaw:b.yaw,k:Math.sign(b.angle)/b.r,s:length})
      length+=b.r*abs(b.angle)
    }
  }
  const size=Math.ceil(length/(data.id==='rail' ? .015*scale : .036)), ds=length/size
  function sample(s) {
    s=wrap(s,length)
    let i=sections.length-1
    while(i>0 && sections[i].s>s) i--
    const a=sections[i], t=s-a.s,k=a.k,yaw=a.yaw+k*t
    return {s,k,yaw,x:a.x+(k?(sin(yaw)-sin(a.yaw))/k:t*cos(yaw)),z:a.z+(k?(cos(a.yaw)-cos(yaw))/k:t*sin(yaw))}
  }
  const points=Array.from({length:size},(_,i)=>sample(i*ds))
  const bounds={minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity}
  for(const p of points){
    bounds.minX=Math.min(bounds.minX,p.x-width/2); bounds.maxX=Math.max(bounds.maxX,p.x+width/2)
    bounds.minZ=Math.min(bounds.minZ,p.z-width/2); bounds.maxZ=Math.max(bounds.maxZ,p.z+width/2)
  }
  // A local projection is essential for narrow parallel lanes next to each other.
  function nearest(x,z,hintS){
    let best=Infinity, ix=0
    const local=Number.isFinite(hintS)
    const start=local?round(wrap(hintS,length)/ds)+size-9:0
    for(let j=start,end=local?start+19:size;j<end;j++){
      const i=j%size,p=points[i],dx=x-p.x,dz=z-p.z
      const dd=dx*dx+dz*dz
      if(dd<best){ best=dd;ix=i }
    }
    const p=points[ix], t=(x-p.x)*cos(p.yaw)+(z-p.z)*sin(p.yaw)
    const proj=sample(p.s+Math.max(-ds,Math.min(ds,t)))
    proj.d=(z-proj.z)*cos(proj.yaw)-(x-proj.x)*sin(proj.yaw)
    return proj
  }
  const track={...data,scale,width,length,bounds,points,sample,nearest,turns:n-1}
  if(data.id==='virage')Object.assign(track,clubGeometry(scale))
  return track
}
export const tracks=layouts.map(l=>buildTrack(l))
export function getTrack(id,scale=1){
  const t=tracks.find(t=>t.id===id)||tracks[0]
  return scale===1?t:buildTrack(t,scale)
}
