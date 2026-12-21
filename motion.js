// Wire values are untrusted, even in a private room. Validate the whole frame
// before advancing the race clock or mutating any cars.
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
const moving=c=>!c.finished&&!c.repair&&!c.inPit&&!c.offTrack&&!c.flipped&&!c.broken&&!c.empty&&!c.y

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

// Only one car runs speculative physics. Time, collisions, laps and telemetry
// received from the host are never overwritten by the presentation layer.
export function predictor(track,config) {
  const preview=createRace(track,[config],0), car=preview.cars[0]
  const queue=[], commands=[{}]
  const radius=specs[car.config.model].radius
  let cursor=0, stop=0, live=false, index=0
  function input(at,control){
    queue.push({at,steer:control.steer,throttle:control.throttle,brake:control.brake})
    if(queue.length>24){queue.shift();index=Math.max(0,index-1)}
  }
  function clear(){
    live=false
    queue.length=index=0
  }
  function reset(c,at,ack,cd,time,start=ack,extra){
    live=false
    if(cd||!moving(c)||!Number.isFinite(ack)||ack>at||at-ack>450)return
    for(const k of fields)car[k]=c[k]
    car.laps.length=0
    car.progress=c.s
    car.lapStart=time
    preview.time=time
    car.air=car.shell=null
    car.gearBroken=c.gearBroken
    car.offTrack=car.flipped=car.broken=car.empty=false
    const drive=usable(extra)?extra:null
    for(let i=0;i<dynamics.length;i++)car[dynamics[i]]=drive?drive[i]*.001:0
    car.battery.polarization=drive?drive[7]*.001:0
    car.battery.lowTime=0
    for(let j=0;j<4;j++)car.wheels[j].treadSpeed=c.wheels[j].omega*radius
    // Retain past inputs until the host acknowledges them. A late snapshot
    // may require replaying commands already used by an earlier preview.
    cursor=clamp(start,at-160,at)
    stop=cursor+180
    index=0
    while(index+1<queue.length&&queue[index+1].at<=Math.max(ack,cursor))index++
    live=true
  }
  function draw(c,now){
    if(!live||!queue.length)return false
    const end=Math.min(now,stop)
    while(cursor<end){
      while(index+1<queue.length&&queue[index+1].at<=cursor)index++
      const next=Math.min(end,queue[index+1]?.at??end)
      commands[0]=queue[index]
      stepRace(preview,commands,(next-cursor)*.001)
      cursor=next
    }
    if(!moving(car))return false
    c.x=car.x;c.z=car.z;c.yaw=car.yaw;c.steer=car.steer
    c.vx=car.vx;c.vz=car.vz;c.yawRate=car.yawRate
    for(let j=0;j<2;j++)c.wheels[j].angle=car.wheels[j].angle
    return true
  }
  return {input,reset,draw,clear}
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
    return
  }
  const turn=clamp(c.yawRate*age,-1.2,1.2)
  const co=Math.cos(turn*.5),si=Math.sin(turn*.5)
  out.x=c.x+age*(c.vx*co-c.vz*si)
  out.z=c.z+age*(c.vx*si+c.vz*co)
  out.yaw=c.yaw+turn
  out.vx=c.vx;out.vz=c.vz;out.yawRate=c.yawRate
}

// Advance the last visible pose by the distance travelled during this frame.
// Ease out only the residual position error, not the driver's motion. A plain
// low-pass on x/z would make the steering feel late even on a perfect link.
function reconcile(out,prev,dt,snap){
  if(!snap&&prev.valid&&Math.hypot(out.x-prev.x,out.z-prev.z)<.34+dt*out.speed){
    const coast=Math.exp(-dt/.052)
    out.x+=(prev.x+(prev.vx+out.vx)*dt*.5-out.x)*coast
    out.z+=(prev.z+(prev.vz+out.vz)*dt*.5-out.z)*coast
    out.yaw+=angle(prev.yaw+(prev.rate+out.yawRate)*dt*.5-out.yaw)*coast
  }
  prev.x=out.x;prev.z=out.z;prev.yaw=out.yaw
  prev.vx=out.vx;prev.vz=out.vz;prev.rate=out.yawRate
  prev.valid=moving(out);prev.resets=out.resets
}

// The host clock advances in 1/120 s steps. Estimate the offset using the
// least delayed packets and let it drift slowly. Bursts never restart time.
export function guestMotion(race,player,online){
  const mine=race.cars[player]
  const own=online?predictor(race.track,mine.config):null
  const history=[], prev=race.cars.map(()=>({valid:false}))
  const view=Object.create(race)
  view.cars=race.cars.map(c=>{
    const pose=Object.create(c)
    pose.wheels=c.wheels.map(w=>Object.create(w))
    return pose
  })
  let offset,inputOffset,lastDraw,latest,pending=false
  function clear(){
    history.length=0
    latest=offset=inputOffset=lastDraw=undefined
    own?.clear()
    for(const p of prev)p.valid=false
  }
  function frame(data,at){
    const stamp=(data.time-data.cd)*1000
    if(latest&&(at-latest.at>450||stamp-latest.stamp>450))clear()
    const elapsed=latest?Math.max(0,stamp-latest.stamp):0
    const sampleOffset=stamp-at
    offset=offset===undefined?sampleOffset:Math.max(offset-elapsed*.003,sampleOffset)
    const ack=data.ack?.[player], drive=data.drive?.[player]
    if(own&&Number.isFinite(ack)&&ack>0&&at>=ack&&at-ack<=450){
      // Subtract the time the command was already held at the host. This
      // measures the outgoing path independently of return-path jitter.
      const age=usable(drive)?clamp(drive[8],0,480):0
      const estimate=stamp-ack-age
      inputOffset=inputOffset===undefined?estimate:Math.min(inputOffset+elapsed*.004,estimate)
    }
    latest={data,at,stamp,ack,drive}
    history.push(latest)
    if(history.length>5)history.shift()
    pending=true
  }
  function draw(now){
    if(!latest)return race
    const {at,stamp,ack,data,drive}=latest
    const dt=(now-lastDraw)*.001
    const gap=!(dt>0&&dt<.15)
    lastDraw=now
    // Only replay the newest complete state when several packets arrive
    // together. The extra lead of the local driver is never applied to rivals.
    const lead=clamp((inputOffset??offset)-offset,0,90)
    if(pending&&own)own.reset(mine,at,ack,data.cd,data.time,stamp-offset-lead,drive)
    pending=false
    const target=now+offset-(online?24:8)
    let a,b,part=0
    for(const entry of history){
      if(entry.stamp<=target)a=entry
      else {b=entry;break}
    }
    if(a&&b)part=(target-a.stamp)/(b.stamp-a.stamp)
    const age=clamp((target-stamp)*.001,0,.14)
    const stale=now-at>180
    for(let i=0;i<view.cars.length;i++){
      const c=race.cars[i],out=view.cars[i],old=prev[i]
      const discontinuity=gap||old.resets!==c.resets||data.cd>0||!moving(c)
      out.steer=c.steer
      for(let j=0;j<4;j++){
        const w=out.wheels[j],source=c.wheels[j]
        w.spin=source.spin+age*source.omega
        w.angle=source.angle
      }
      if(stale&&old.valid)continue
      if(!moving(c)||data.cd>0){
        out.x=c.x;out.z=c.z;out.yaw=c.yaw
        out.vx=c.vx;out.vz=c.vz;out.yawRate=c.yawRate
      }else if(i!==player||!own?.draw(out,now)){
        sample(out,c,a&&b?a.data.cars[i]:null,b?.data.cars[i],part,age)
      }
      reconcile(out,old,dt,discontinuity)
    }
    return view
  }
  return {input:own?.input,frame,draw,clear}
}
