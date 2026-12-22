// Wire values are untrusted, even in a private room. Validate the whole frame
// before advancing the race clock or mutating any cars.
import {carContact} from './impacts.js'
import {copy} from './damage.js'
import {createRace, stepRace, specs} from './sim.js'
export const fields='x z yaw steer y roll pitch speed u vx vz yawRate s progress impact skid repair damage lapStart finishTime resets voltage current soc gearPhase heave braking motorTemp thermal'.split(' ')

const finite = n => Number.isFinite(n) && Math.abs(n) <= 1e6
const wheel = w => Array.isArray(w) && w.length === 6 && w.every(Number.isSafeInteger) &&
  Math.abs(w[0]) <= 16000 && Math.abs(w[1]) <= 1e11 && Math.abs(w[2]) <= 1e5 &&
  Math.abs(w[3]) <= 1e6 && Math.abs(w[4]) <= 100 && Math.abs(w[5]) <= 1e5

export function validFrame(data,race) {
  const {cars,time,cd}=data
  if(!Number.isFinite(time)||time<race.time||time>86400||!Number.isFinite(cd)||cd<0||cd>3||
    !Array.isArray(cars)||cars.length!==race.cars.length)return false
  for(let i=0;i<cars.length;i++){
    const a=cars[i], prior=race.cars[i].laps
    if(!Array.isArray(a)||a.length!==11)return false
    const [v,laps]=a
    if(!Array.isArray(v)||v.length!==fields.length||!v.every(finite)||
      Math.abs(v[0])>100||Math.abs(v[1])>100||Math.abs(v[9])>100||Math.abs(v[10])>100||
      v[7]<0||v[7]>100||v[23]<0||v[23]>1||v[18]<0||v[18]>time+.001||v[19]<0||v[19]>time+.001||
      !Array.isArray(laps)||laps.length>race.laps||laps.length<prior.length||
      a[5] !== (laps.length===race.laps)||!Array.isArray(a[10])||a[10].length!==4||!a[10].every(wheel))return false
    for(let j=2;j<=8;j++)if(typeof a[j]!=='boolean')return false
    if(a[9]!==null&&(!Array.isArray(a[9])||a[9].length!==6||!a[9].every(finite)))return false
    let total=0
    for(let j=0;j<laps.length;j++){
      if(!Number.isFinite(laps[j])||laps[j]<=0||(j<prior.length&&prior[j]!==laps[j]))return false
      total+=laps[j]
    }
    if(Math.abs(total-v[18])>.001)return false
  }
  return true
}

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const angle=a=>Math.atan2(Math.sin(a),Math.cos(a))
// A disabled car is still a solid obstacle until it leaves the track.
const solid=c=>!c.finished&&!c.repair&&!c.inPit&&!c.offTrack&&!c.flipped&&!c.y
const moving=c=>solid(c)&&!c.broken&&!c.empty

// Optional extra state for replaying the guest's steering and throttle. Keep
// the original snapshot layout intact for older browsers and the scorekeeper.
const dynamics=['duty','drift','ax','az','heaveRate','pitchRate','rollRate']
export function replayState(c,age) {
  const row=dynamics.map(k=>Math.round(c[k]*1000))
  row.push(Math.round(c.battery.polarization*1000),Math.round(clamp(age,0,480)))
  return row
}
function usable(row){
  return Array.isArray(row)&&row.length===9&&row.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1000000)
}
// The guest's own clock at the moment captured by a snapshot. The host has
// simulated every command sent before it and none of the later ones.
const heard=(ack,row)=>ack+(usable(row)?clamp(row[8],0,480):0)
// The replay is right while the host keeps hearing this guest. A long way to
// the host does not matter, but an old command still in force there does.
const fresh=(ack,row,at)=>Number.isFinite(ack)&&ack>0&&ack<=at&&
  (usable(row)?row[8]<=350&&at-ack<=900:at-ack<=450)

// Follow the present arc for a moment.
function coast(out,c,age){
  const turn=clamp(c.yawRate*age,-1.2,1.2)
  const co=Math.cos(turn*.5),si=Math.sin(turn*.5)
  out.x=c.x+age*(c.vx*co-c.vz*si)
  out.z=c.z+age*(c.vx*si+c.vz*co)
  out.yaw=c.yaw+turn
  out.vx=c.vx;out.vz=c.vz;out.yawRate=c.yawRate
}
// The same in small steps, with the velocity turning along.
function glide(p,dt,accel=0){
  const speed=Math.hypot(p.vx,p.vz), k=speed>.05?Math.max(0,1+accel*dt/speed):1
  const turn=p.yawRate*dt,co=k*Math.cos(turn),si=k*Math.sin(turn)
  const vx=co*p.vx-si*p.vz,vz=si*p.vx+co*p.vz
  p.x+=(p.vx+vx)*dt*.5;p.z+=(p.vz+vz)*dt*.5;p.yaw+=turn
  p.vx=vx;p.vz=vz
}
function place(p,c){
  p.x=c.x;p.z=c.z;p.yaw=c.yaw;p.vx=c.vx;p.vz=c.vz;p.yawRate=c.yawRate
}

// Replay on the host's own 1/120 s grid. The same commands then give the same
// trajectory to the millimetre, whatever the refresh rate of this display.
const TICK=1/120, STEP=1000*TICK
// Commands replayed at most, and the longest round trip hidden completely.
// Beyond it the driver's car is shown with the remaining delay.
const REPLAY=500, LEAD=300

// Only one car runs speculative physics. Time, collisions, laps and telemetry
// received from the host are never overwritten by the presentation layer.
export function predictor(track,config,beside) {
  const preview=createRace(track,[config],0), car=preview.cars[0]
  const queue=[], commands=[{}]
  const radius=specs[car.config.model].radius
  let cursor=0, stop=0, live=false, index=0, rest=0
  function input(at,control){
    queue.push({at,steer:control.steer,throttle:control.throttle,brake:control.brake})
    if(queue.length>64){queue.shift();index=Math.max(0,index-1)}
  }
  function clear(){
    live=false
    queue.length=index=0
  }
  function reset(c,at,ack,cd,time,start=ack,extra){
    live=false
    if(cd||!moving(c)||!fresh(ack,extra,at))return
    for(const k of fields)car[k]=c[k]
    car.laps.length=0
    car.progress=c.s
    car.lapStart=time
    preview.time=time
    car.air=car.shell=null
    car.gearBroken=c.gearBroken
    copy(car.harm,c.harm)
    car.offTrack=car.flipped=car.broken=car.empty=false
    const drive=usable(extra)?extra:null
    for(let i=0;i<dynamics.length;i++)car[dynamics[i]]=drive?drive[i]*.001:0
    car.battery.polarization=drive?drive[7]*.001:0
    car.battery.lowTime=0
    for(let j=0;j<4;j++)car.wheels[j].treadSpeed=c.wheels[j].omega*radius
    // Retain past inputs until the host acknowledges them. A late snapshot
    // may require replaying commands already used by an earlier preview.
    cursor=Math.min(start,at)
    stop=at+180
    index=0
    while(index+1<queue.length&&queue[index+1].at<=Math.max(ack,cursor))index++
    live=true
  }
  function draw(c,now){
    if(!live||!queue.length)return false
    const end=Math.min(now,stop)
    cursor=Math.max(cursor,end-REPLAY)
    while(cursor+STEP<=end){
      cursor+=STEP
      // The host rounds a command to its nearest step in the same way.
      while(index+1<queue.length&&queue[index+1].at<=cursor+STEP/2)index++
      commands[0]=queue[index]
      stepRace(preview,commands,TICK)
      beside?.(car,TICK)
    }
    if(!moving(car))return false
    rest=Math.max(0,end-cursor)*.001
    coast(c,car,rest)
    c.steer=car.steer
    for(let j=0;j<2;j++)c.wheels[j].angle=car.wheels[j].angle
    return true
  }
  return {input,reset,draw,clear,get rest(){return rest}}
}

// Interpolate between two host timestamps. If the next packet is late,
// continue a short arc with the last measured turn rate and speed.
function sample(out,c,a,b,part,age){
  if(a&&a[0][20]===c.resets&&!a[2]&&!a[3]&&!a[7]&&!a[0][16]){
    const p=a[0], q=b[0]
    out.x=p[0]+(q[0]-p[0])*part
    out.z=p[1]+(q[1]-p[1])*part
    out.yaw=p[2]+angle(q[2]-p[2])*part
    out.vx=p[9]+(q[9]-p[9])*part
    out.vz=p[10]+(q[10]-p[10])*part
    out.yawRate=p[11]+(q[11]-p[11])*part
  }else coast(out,c,age)
}

// A late input ACK can disable physics replay while positions still arrive.
// Don't extrapolate the driver's car through a rail in that interval. Stop
// at the last clear point and let the next host packet decide the outcome.
function coastToRail(out,c,track,age){
  const steps=clamp(Math.ceil(c.speed*age/.03),1,48)
  const body=specs[c.config.model]
  let hint=c.s
  for(let i=1;i<=steps;i++){
    coast(out,c,age*i/steps)
    let distance,heading
    if(track.boundary){
      const wall=track.boundary(out.x,out.z)
      if(!wall)continue
      distance=wall.clearance
      heading=Math.atan2(-wall.nx,wall.nz)
    }else{
      const p=track.nearest(out.x,out.z,hint)
      hint=p.s
      distance=track.width/2-Math.abs(p.d)
      heading=p.yaw
    }
    const turn=out.yaw-heading
    const extent=.01+Math.abs(Math.sin(turn))*(body.length/2-.01)+Math.abs(Math.cos(turn))*(body.width/2-.01)
    if(distance<extent){
      coast(out,c,age*(i-1)/steps)
      out.vx=out.vz=out.yawRate=0
      break
    }
  }
}

// Advance the last visible pose by the distance travelled during this frame.
// Ease out only the residual position error, not the driver's motion. A plain
// low-pass on x/z would make the steering feel late even on a perfect link.
function reconcile(out,prev,dt,snap,close){
  if(!snap&&prev.valid){
    const keep=Math.exp(-dt/(close ? .013 : .052))
    const x=prev.x+(prev.vx+out.vx)*dt*.5,z=prev.z+(prev.vz+out.vz)*dt*.5
    const dx=out.x-x,dz=out.z-z
    // Losing an input confirmation must never look like a collision. Cap
    // ordinary correction speed, but allow a real impulse or reset through.
    const bound=out.impact>0?1:dt*(.35+.32*out.speed)/Math.max(.0001,Math.hypot(dx,dz))
    const correction=Math.min(1-keep,bound)
    out.x=x+dx*correction
    out.z=z+dz*correction
    out.yaw+=angle(prev.yaw+(prev.rate+out.yawRate)*dt*.5-out.yaw)*keep
  }
  prev.x=out.x;prev.z=out.z;prev.yaw=out.yaw
  prev.vx=out.vx;prev.vz=out.vz;prev.rate=out.yawRate
  prev.valid=solid(out);prev.resets=out.resets
}

// How soon two trajectories meet, 0 for never and 1 for right now. Parallel
// lanes that cannot touch don't count.
function proximity(a,b){
  if(!solid(a)||!solid(b))return 0
  const x=b.x-a.x,z=b.z-a.z,u=b.vx-a.vx,v=b.vz-a.vz
  const t=clamp(-(x*u+z*v)/Math.max(.0001,u*u+v*v),0,.45)
  const d=Math.hypot(x+u*t,z+v*t)
  // Once alongside, maintain the shared time even as relative speed
  // crosses zero or changes sign on rebound.
  return Math.max(clamp((.37-Math.hypot(x,z))/.15,0,1),
    clamp((.32-d)/.11,0,1)*clamp((.45-t)/.26,0,1))
}

// During a short gap in the stream, keep moving bodies from passing
// through each other. Use the same rounded bumpers as the host, on temporary
// poses only. This never applies damage or changes actual pilot controls.
function coastTogether(cars,poses,age){
  const n=cars.length
  let maxSpeed=0
  for(let i=0;i<n;i++){
    place(poses[i],cars[i])
    maxSpeed=Math.max(maxSpeed,cars[i].speed)
  }
  const count=clamp(Math.ceil(age*maxSpeed/.025),1,42), dt=age/count
  for(let step=0;step<count;step++){
    for(let i=0;i<n;i++){
      const p=poses[i]
      if(!solid(p))continue
      glide(p,dt)
      for(let j=0;j<i;j++){
        const other=poses[j]
        if(solid(other))carContact(p,specs[p.config.model],other,specs[other.config.model])
      }
    }
  }
}

// The host clock advances in 1/120 s steps. Estimate the offset using the
// least delayed packets and let it drift slowly. Bursts never restart time.
// That clock can also stop: at the lights until every pilot is there, or when
// the host reconnects. Then all recent packets are late, and they are right.
//
// The driver's car is always shown where its latest commands have brought it.
// Distant rivals are a moment old, which is the smoothest. A rival within
// reach is projected to the driver's own time, together with its bumpers.
// The host will decide a contact between exactly these two positions.
export function guestMotion(race,player,predict,delay=predict?24:8){
  const mine=race.cars[player]
  const history=[], prev=race.cars.map(()=>({valid:false}))
  const projected=race.cars.map(c=>Object.create(c)), ahead=race.cars.map(c=>Object.create(c))
  const reach=race.cars.map(()=>0), glimpse={}
  const own=predict?predictor(race.track,mine.config,beside):null
  const view=Object.create(race)
  view.cars=race.cars.map(c=>{
    const pose=Object.create(c)
    pose.wheels=c.wheels.map(w=>Object.create(w))
    return pose
  })
  let offset,inputOffset,lastDraw,latest,pending=false
  const recent=[]
  function clear(){
    history.length=recent.length=0
    latest=offset=inputOffset=lastDraw=undefined
    reach.fill(0)
    own?.clear()
    for(const p of prev)p.valid=false
  }
  // Move the rivals along with each step of the driver's replay.
  function beside(car,dt){
    for(let i=0;i<ahead.length;i++){
      const rival=ahead[i],body=specs[rival.config.model]
      if(i===player||!solid(rival))continue
      glide(rival,dt,rival.accel)
      if(carContact(rival,body,car,specs[car.config.model])>0)rival.accel=0
      for(let j=0;j<i;j++){
        const other=ahead[j]
        if(j!==player&&solid(other))carContact(rival,body,other,specs[other.config.model])
      }
    }
  }
  function frame(data,at){
    const stamp=(data.time-data.cd)*1000
    if(latest&&(at-latest.at>450||stamp-latest.stamp>450))clear()
    const elapsed=latest?Math.max(0,stamp-latest.stamp):0
    const sampleOffset=stamp-at
    if(latest?.data.wait){
      recent.length=0
      offset=inputOffset=undefined
    }
    recent.push(sampleOffset)
    if(recent.length>40)recent.shift()
    const excess=recent.length<40?0:offset-Math.max(...recent)
    offset=offset===undefined?sampleOffset:Math.max(offset-Math.max(elapsed*.003,excess*.1),sampleOffset)
    const ack=data.ack?.[player], drive=data.drive?.[player]
    if(own&&fresh(ack,drive,at)){
      const estimate=stamp-heard(ack,drive)
      inputOffset=inputOffset===undefined?estimate:Math.min(inputOffset+elapsed*.004,estimate)
    }
    latest={data,at,stamp,ack,drive}
    history.push(latest)
    if(history.length>5)history.shift()
    pending=true
  }
  // Start a new projection from the newest complete state only, when several
  // packets arrive together.
  function restart(){
    const {data,at,stamp,ack,drive}=latest, before=history.at(-2)
    own.reset(mine,at,ack,data.cd,data.time,heard(ack,drive),drive)
    for(let i=0;i<ahead.length;i++){
      const c=race.cars[i],old=before?.data.cars[i][0]
      place(ahead[i],c)
      // A rival usually keeps braking or accelerating for a while.
      ahead[i].accel=old&&stamp>before.stamp&&old[20]===c.resets&&!c.impact
        ?.6*clamp((c.speed-old[7])*1000/(stamp-before.stamp),-8,5):0
    }
  }
  function draw(now){
    if(!latest)return race
    const {at,stamp,data}=latest
    const dt=(now-lastDraw)*.001
    const gap=!(dt>0&&dt<.15)
    lastDraw=now
    if(pending&&own)restart()
    pending=false
    const trip=Math.max(0,(inputOffset??offset)-offset), lead=Math.min(trip,LEAD)
    const target=now+offset-delay
    let a,b,part=0
    for(const entry of history){
      if(entry.stamp<=target)a=entry
      else {b=entry;break}
    }
    if(a&&b)part=(target-a.stamp)/(b.stamp-a.stamp)
    const age=clamp((target-stamp)*.001,0,.14)
    const stale=now-at>180
    const me=view.cars[player]
    const running=!stale&&!data.cd&&solid(mine)
    const led=running&&!!own?.draw(me,now-trip+lead)
    let close=false
    for(let i=0;i<race.cars.length&&!close;i++){
      for(let j=0;j<i&&!close;j++)close=proximity(race.cars[i],race.cars[j])>0
    }
    const together=close&&age>0&&!stale
    if(together)coastTogether(race.cars,projected,age)
    let touching=false
    for(let n=1;n<=view.cars.length;n++){
      const i=(player+n)%view.cars.length // the driver's own car comes last
      const c=race.cars[i],out=view.cars[i],old=prev[i]
      const discontinuity=gap||old.resets!==c.resets||data.cd>0||!solid(c)
      if(i!==player||!led)out.steer=c.steer
      for(let j=0;j<4;j++){
        const w=out.wheels[j],source=c.wheels[j]
        w.spin=source.spin+age*source.omega
        if(i!==player||!led||j>1)w.angle=source.angle
      }
      if(stale&&old.valid)continue
      if(!solid(c)||data.cd>0){
        place(out,c)
        reach[i]=0
      }else if(i===player&&own){
        // If ACKs stall, project velocity on the SAME clock. Falling back
        // to the delayed spectator clock used to throw the guest backwards.
        if(!led)coastToRail(out,c,race.track,clamp((now+offset+lead-stamp)*.001,0,.18))
      }else{
        const pose=projected[i],rival=ahead[i]
        if(!together)sample(pose,c,a&&b?a.data.cars[i]:null,b?.data.cars[i],part,age)
        place(out,pose)
        // Shift smoothly well before the cars meet. Nobody notices a rival
        // gaining a car length, unlike the same step of one's own car.
        const goal=led?Math.max(clamp((1.3-Math.hypot(rival.x-me.x,rival.z-me.z))/.8,0,1),proximity(rival,me)):0
        const mix=reach[i]=!led?0:gap?goal:reach[i]+clamp(goal-reach[i],-2.5*dt,5*dt)
        if(mix>0){
          coast(glimpse,rival,own.rest)
          out.x+=mix*(glimpse.x-out.x);out.z+=mix*(glimpse.z-out.z)
          out.vx+=mix*(glimpse.vx-out.vx);out.vz+=mix*(glimpse.vz-out.vz)
          out.yaw+=mix*angle(glimpse.yaw-out.yaw)
          out.yawRate+=mix*(glimpse.yawRate-out.yawRate)
          touching||=mix>.9&&proximity(rival,me)>.9
        }
      }
      reconcile(out,old,dt,discontinuity,i===player?touching:reach[i]>.9&&touching)
    }
    return view
  }
  return {input:own?.input,frame,draw,clear}
}
