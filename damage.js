// Crash damage of a 1:28 car, part by part. Where a blow lands, which way it
// pushes and how fast it was decide what suffers. The limits and rates are
// training estimates, see DAMAGE.md. SI units, wheel order FL, FR, RL, RR.
const {abs,floor,max,min,hypot,round,sin}=Math
const clamp=(v,a,b)=>max(a,min(b,v))
// Twice the energy per kilogram that is left above the elastic range of a part.
const over=(v,limit)=>max(0,v*v-limit*limit)
const add=(list,i,amount)=>{list[i]=min(1,list[i]+amount)}

// toe    steering error of each wheel, rad, positive to the right
// bent   knuckle or hub of each wheel, 1 is broken
// dents  corners of the shell
// clips  how loose the shell sits on its mounts, 1 is off
// gears  worn teeth of the reduction gear, 1 is stripped
export const intact=()=>({toe:[0,0,0,0],bent:[0,0,0,0],dents:[0,0,0,0],clips:0,gears:0})
const TOE=.14

function twist(h,i,angle){
  h.toe[i]=clamp(h.toe[i]+angle,-TOE,TOE)
  // The steering rod drags the other front wheel along.
  if(i<2)h.toe[1-i]=clamp(h.toe[1-i]+angle*.5,-TOE,TOE)
}

// A blow at the point x, z of the car that pushes it along the unit vector
// fx, fz. `drive` is how hard the motor turns the wheels at that moment.
// Without its shell the chassis takes the blow directly.
export function strike(h,b,{speed,x,z,fx,fz,drive=0,bare=false}){
  const front=clamp(.5+x/b.length,0,1),right=clamp(.5+z/b.width,0,1)
  if(!bare){
    const crush=.11*over(speed,.9)
    for(let k=0;k<4;k++)add(h.dents,k,crush*(k<2?front:1-front)*(k%2?right:1-right))
    h.clips=min(1,h.clips+.075*over(speed,1.4))
  }
  // A rigid chassis has no springs to soften the blow for the arms and the gears.
  const open=bare?1.3:1,firm=b.suspension?1:.85
  // The nose stops at once while the motor still pushes the wheels on.
  h.gears=min(1,h.gears+open*.03*over(speed,1.6*firm)*abs(fx)*(.35+.65*clamp(drive,0,1)))
  for(let i=0;i<4;i++){
    const dx=x-(i<2?.5:-.5)*b.wheelbase,dz=z-(i%2?.5:-.5)*b.track
    // Front knuckles turn on thin pins, the rear hubs are stiffer.
    const share=open*(i<2?1:.7)*clamp(1.25-hypot(dx,dz)/.045,0,1)
    if(!share)continue
    add(h.bent,i,share*.055*over(speed,1.7*firm))
    twist(h,i,share*.008*over(speed,1.4*firm)*clamp((dx*fz-dz*fx)/.012,-1,1))
  }
}

// Coming down after a jump, at `speed`. The lowest wheels take the load. On
// the roof it is the shell that suffers.
export function landing(h,b,{speed,roll,pitch,upturned,bare=false}){
  if(upturned){
    if(bare)return
    for(let k=0;k<4;k++)add(h.dents,k,.06*over(speed,.7))
    h.clips=min(1,h.clips+.12*over(speed,.7))
    return
  }
  for(let i=0;i<4;i++){
    const side=i%2?1:-1,low=clamp(.25+.75*(side*sin(roll)-(i<2?1:-1)*sin(pitch)),0,1)
    add(h.bent,i,low*.04*over(speed,1.2))
    twist(h,i,low*.003*over(speed,1.2)*side)
  }
}

// Chipped teeth climb over each other under load and keep wearing down.
export function grind(h,load,dt){
  if(h.gears<=.2)return false
  h.gears=min(1,h.gears+.1*(h.gears-.2)*load*load*dt)
  return true
}

// 0 while the teeth still mesh, 1 when the drive only catches now and then.
export const gearSlip=c=>c.gearBroken?1:clamp((c.harm.gears-.3)/.7,0,1)
// Where the front wheels point when the driver holds the wheel straight.
export const pull=h=>(h.toe[0]+h.toe[1])/2
export const shellLoose=(h,speed)=>h.clips+.12*speed>=1
// How far a shell with loose mounts has shifted, positive to the right. It
// slips away from the side that took the blows.
export function askew(c){
  const {clips,dents}=c.harm
  return c.shell||clips<=.3?0:(clips-.3)*(dents[1]+dents[3]>dents[0]+dents[2]?-1:1)
}
export const wheelBroken=h=>h.bent.some(v=>v>=1)

// One figure for the whole car. Several small faults never add up to a wreck.
export function overall(h,bare=false){
  if(wheelBroken(h))return 1
  const [a,b,c,d]=h.dents,rest=[
    .2*(a+b+c+d)/4, bare?.2:.12*h.clips, .3*max(...h.toe.map(abs))/TOE,
    .55*max(...h.bent), .5*h.gears
  ].reduce((left,part)=>left*(1-part),1)
  return 1-rest
}

// A mechanic changes the battery in 9 s and spends up to 7 s more on the parts.
export function repairTime(h,bare=false){
  let work=0
  if(max(...h.toe.map(abs))>.004)work+=1.5
  for(const v of h.bent)if(v>.1)work+=v<1?1.5:3
  if(h.gears>.1)work+=2.5
  if(bare||h.clips>.3)work+=1
  return 9+min(7,work)
}

// Share of the usual pace a car keeps while it can drive. Fitted to laps of
// damaged bots on the club track, the oval and the arena.
export function pace(c){
  const {toe,bent}=c.harm
  return (1-.17*gearSlip(c))*(1-.1*(bent[0]+bent[1]+bent[2]+bent[3]))*(1-.35*abs(toe[0]-toe[1]))
}

// What the driver should know about the car: its worst fault and what to do.
// Level 0 is only a matter of looks, 3 is a failed part.
const sides=[['левый','левая'],['правый','правая']]
export function diagnose(c){
  const h=c.harm,worst=max(...h.bent),i=h.bent.indexOf(worst),dent=max(...h.dents)
  const part=n=>i<2?n+' '+sides[i%2][0]+' кулак':n+'а '+sides[i%2][1]+' ступица'
  const turn=pull(h),slip=gearSlip(c),list=[]
  const add=(level,text,advice='')=>list.push({level,text,advice})
  if(c.broken)add(3,worst<1?'Машина сломана':part('Сломан'))
  if(slip===1)add(3,'Сорваны шестерни','Можно доехать медленно')
  else if(slip>.12)add(2,'Шестерни проскакивают','Прибавляйте газ мягче')
  if(abs(turn)>.009)add(abs(turn)>.03?2:1,'Погнута тяга, тянет '+(turn>0?'вправо':'влево'),'Подруливайте '+(turn>0?'влево':'вправо'))
  if(worst>.2&&worst<1)add(worst>.5?2:1,part('Погнут'),'Колесо подтормаживает')
  if(c.shell)add(2,'Слетел кузов','Детали остались без защиты')
  else if(h.clips>.5)add(1,'Кузов еле держится','Ещё удар, и он слетит')
  if(abs(h.toe[0]-h.toe[1])>.02)add(1,'Сбито схождение','Машина рыскает')
  if(dent>.03&&!c.shell)add(dent>.5?1:0,dent>.5?'Помят кузов':'Царапины на кузове')
  return list.sort((a,b)=>b.level-a.level)[0]||null
}

// Compact integers for the guests of a room. Values from the network are
// checked before use, 0 stands for an intact car. Wear is rounded down, so
// that a part never arrives broken before it is.
const scale=[1e4,1e4,1e4,1e4,1e3,1e3,1e3,1e3,100,100,100,100,100,1e3]
export function pack(h){
  const row=[...h.toe,...h.bent,...h.dents,h.clips,h.gears].map((v,i)=>i<4?round(v*scale[i]):floor(v*scale[i]))
  return row.some(Boolean)?row:0
}
export function unpack(row){
  if(row===0)return intact()
  if(!Array.isArray(row)||row.length!==scale.length||
    !row.every((n,i)=>Number.isSafeInteger(n)&&(i<4?abs(n)<=TOE*1e4:n>=0&&n<=scale[i])))return null
  const v=row.map((n,i)=>n/scale[i])
  return {toe:v.slice(0,4),bent:v.slice(4,8),dents:v.slice(8,12),clips:v[12],gears:v[13]}
}
export function copy(to,from){
  for(const k of ['toe','bent','dents'])for(let i=0;i<4;i++)to[k][i]=from[k][i]
  to.clips=from.clips
  to.gears=from.gears
}
