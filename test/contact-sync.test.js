// Reproduce a mobile guest seeing a rear-end impact on an apparently empty
// straight. Both drivers are moving, and the guest is alternately in front
// and behind. The only source of collision data is the real 120 Hz host.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRace, specs, stepRace} from '../sim.js'
import {fields, guestMotion, replayState, validFrame} from '../motion.js'

const road={
  length:30,width:1,
  sample(s){return {s,x:s,z:0,yaw:0,k:0}},
  nearest(x,z){return {s:x,x,z:0,yaw:0,d:z}}
}
const length=specs.wltoys.length
const configs=[{model:'wltoys'},{model:'wltoys'}]
const delays=[25,31,114,18,28,36,28,89,25,25]
// A 24 Hz packet can arrive with the bumpers already 13 mm apart and
// 66 mm down the road. Find a single rendered pose meeting both tolerances.
const maxGap=30, maxError=80 // mm

function snapshot(host,ack){
  const cars=host.cars.map(c=>[
    fields.map(k=>Math.round(c[k]*1e5)/1e5),c.laps.slice(),c.flipped,c.offTrack,c.broken,
    c.finished,c.gearBroken,c.inPit,c.empty,null,
    c.wheels.map(w=>[0,0,Math.round(w.omega*10),0,0,0])
  ])
  return {time:host.time,cd:0,cars,ack:[0,ack],drive:[null,replayState(host.cars[1],0)]}
}

function receive(guest,motion,{data,at}){
  assert.ok(validFrame(data,guest))
  guest.time=data.time
  data.cars.forEach((row,i)=>{
    const car=guest.cars[i]
    fields.forEach((k,j)=>car[k]=row[0][j])
    car.wheels.forEach((w,j)=>w.omega=row[10][j][2]/10)
  })
  motion.frame(data,at)
}

function drive(front,phase){
  const rear=1-front
  const host=createRace(road,configs,3), guest=createRace(road,configs,3)
  const motion=guestMotion(guest,1,true)
  const commands=host.cars.map((c,i)=>{
    const x=i===front?2.7:1
    Object.assign(c,{x,z:0,s:x,progress:x})
    return {steer:0,brake:0,throttle:i===front ? .27 : .76}
  })
  const pending=[], seen=[]
  // Send state at 24 Hz and render at 60 Hz. Inputs take four host ticks
  // to arrive. Start with both drivers holding a steady pedal position.
  // Cycle the return delays through all phases. Delayed packets hold up
  // subsequent packets on a WebSocket, so some frames arrive as a batch.
  let due=0, hit, ack, lastSent,confirmed
  for(let i=0;i<190;i++){
    const now=500+i*1000/120
    if(i%5===0){lastSent=now;motion.input(now,commands[1])}
    if(i%5===4)ack=lastSent
    stepRace(host,commands)
    if(!hit&&host.cars[front].impact>0){
      hit={at:now,x:host.cars[front].x-length/2}
      assert.ok(Math.abs(host.cars[front].x-host.cars[rear].x-length)<1e-6)
      assert.ok(host.cars[front].vx>host.cars[rear].vx)
    }
    if(i%5===4){
      const delay=delays[(Math.floor(i/5)+phase)%delays.length]
      due=Math.max(due,now+delay)
      pending.push({at:due,data:snapshot(host,ack)})
    }
    while(pending.length&&pending[0].at<=now)receive(guest,motion,pending.shift())
    if(i%2===0&&guest.time>0){
      if(guest.cars[front].impact>0)confirmed??=seen.length
      const view=motion.draw(now).cars, a=view[front],b=view[rear]
      seen.push({now,front:a.x,rear:b.x,gap:a.x-b.x-length,
        dv:a.vx-b.vx,x:(a.x+b.x)/2})
    }
  }
  assert.ok(hit)
  assert.ok(confirmed>0)
  // The player may see the contact slightly before authoritative feedback,
  // or a couple of frames later. Check the actual rendered positions rather
  // than assuming that the first packet with an impact is the contact pose.
  const frames=seen.slice(confirmed-12,confirmed+8)
  const contact=seen.slice(confirmed-10,confirmed+3)
  const error=f=>Math.max(Math.abs(f.gap)/maxGap,Math.abs(f.x-hit.x)/maxError)
  const closest=contact.reduce((a,b)=>error(a)<error(b)?a:b)
  const steps=frames.slice(1).flatMap((f,i)=>[f.front-frames[i].front,f.rear-frames[i].rear])
  const mm=x=>Math.round(x*1000)
  if(process.env.TRACE==="frames")console.table(frames.map(f=>({
    delta:Math.round(f.now-hit.at),x:mm(f.x),gap:mm(f.gap),dv:f.dv.toFixed(2)
  })))
  return {
    phase, arrivalGap:mm(seen[confirmed].gap), gap:mm(closest.gap), xError:mm(closest.x-hit.x),
    minGap:mm(Math.min(...frames.map(f=>f.gap))),minStep:mm(Math.min(...steps)),maxStep:mm(Math.max(...steps)),
    rebound:mm(Math.max(...frames.slice(frames.indexOf(closest)+1).map(f=>f.gap-closest.gap)))
  }
}

for(const front of [1,0])test('guest '+(front?'leading':'following')+' through a rear-end impact',()=>{
  const runs=delays.map((_,i)=>drive(front,i))
  if(process.env.TRACE)console.table(runs)
  for(const r of runs){
    const details=JSON.stringify(r)
    // Cars are 165 mm long. At 3.4 m/s they can move up to 57 mm per
    // frame. Allow for projection corrections, but never swap their order.
    assert.ok(Math.abs(r.gap)<=maxGap,'impact in empty space: '+details)
    assert.ok(Math.abs(r.xError)<=maxError,'wrong collision point: '+details)
    assert.ok(r.minGap>=-15,'overlap or order inversion: '+details)
    assert.ok(r.maxStep<=75&&r.minStep>=-10,'visible teleport: '+details)
  }
})
