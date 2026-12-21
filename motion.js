// Wire values are untrusted, even in a private room. Validate the whole frame
// before advancing the race clock or mutating any cars.
import {createRace, stepRace} from './sim.js'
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

// A guest advances a single disposable copy of its own car. Only its drawn
// pose is used. Timing, damage, recovery, battery and results stay on the host.
// Acknowledgements echo the guest's own monotonic clock, no clock sync needed.
export function predictor(track,config) {
  const preview=createRace(track,[config],0), car=preview.cars[0]
  const queue=[], commands=[{}]
  let cursor=0, stop=0, live=false, lead=0
  function input(at,control){
    queue.push({at,steer:control.steer,throttle:control.throttle,brake:control.brake})
    if(queue.length>16)queue.shift()
  }
  function reset(c,at,ack,cd,time){
    live=false
    if(cd||c.finished||c.flipped||c.repair||c.broken||c.offTrack||c.y||c.empty||
       !Number.isFinite(ack)||ack>at||at-ack>450)return
    for(const k of fields)car[k]=c[k]
    car.laps.length=0
    car.progress=c.s
    car.lapStart=time
    preview.time=time
    car.air=car.shell=null
    car.gearBroken=c.gearBroken
    car.offTrack=car.flipped=car.broken=car.empty=false
    car.duty=car.drift=car.pitchRate=car.rollRate=car.heaveRate=car.ax=car.az=0
    car.battery.polarization=car.battery.lowTime=0
    for(let j=0;j<4;j++)car.wheels[j].treadSpeed=c.u
    // The last echo includes a variable wait for the next snapshot.
    // Smooth it and bound extrapolation on a slow or lossy connection.
    const sample=Math.min(92,Math.max(0,at-ack-12))
    lead=lead ? .75*lead+.25*sample : sample
    cursor=at-lead
    stop=at+68
    live=true
  }
  function draw(c,now){
    if(!live||!queue.length)return
    const end=Math.min(now,stop)
    while(queue.length>1&&queue[1].at<=cursor)queue.shift()
    while(cursor<end){
      const next=Math.min(end,queue[1]?.at??end)
      commands[0]=queue[0]
      stepRace(preview,commands,(next-cursor)*.001)
      cursor=next
      if(queue.length>1&&queue[1].at<=cursor)queue.shift()
    }
    if(car.offTrack||car.y||car.broken||car.flipped)return
    c.x=car.x;c.z=car.z;c.yaw=car.yaw;c.steer=car.steer
    for(let j=0;j<2;j++)c.wheels[j].angle=car.wheels[j].angle
  }
  return {input,reset,draw}
}
