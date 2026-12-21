import test from 'node:test'
import assert from 'node:assert/strict'
import {createRace, stepRace} from '../sim.js'
import {getTrack} from '../tracks.js'
import {fields, guestMotion, replayState, validFrame} from '../motion.js'

// A one-way stall. The car is accelerating down an empty straight while
// fresh snapshots keep arriving with the same, increasingly old input ACK.
function straight(inputTicks) {
  const config = {model:'wltoys', topKmh:25, grip:1.35, drive:'awd'}
  const make = () => createRace(getTrack('arena'), [config,config])
  const host = make(), guest = make(), motion = guestMotion(guest,1,true)
  const up = [], down = [], delay = 80
  const gas = {throttle:1, steer:0, brake:0}
  let control = {brake:1}, ack = 0, appliedAt = 0
  let oldest = 0, previous, minStep = Infinity, maxStep = 0
  for (let tick = 1; tick <= 170; tick++) {
    const now = tick * 1000 / 120
    if (tick % inputTicks === 0) {
      motion.input(now,gas)
      up.push(now)
    }
    if (now < 700 || now >= 1040) {
      while (up.length && up[0]+delay <= now) {
        ack = up.shift()
        appliedAt = now
        control = gas
      }
    }
    stepRace(host,[{},control])
    const car = host.cars[1]
    assert.ok(car.vx >= 0 && !car.y && !car.offTrack && !car.impact && !car.damage)
    assert.ok(car.x < 12 && Math.abs(car.z) < .2, 'stay on the opening straight')
    if (tick % 5 === 0) {
      const cars = host.cars.map(c=>[
        fields.map(k=>Math.round(c[k]*1e5)/1e5), [], false,false,false,false,false,false,false,null,
        c.wheels.map(w=>[0,Math.round(w.spin*1e3),Math.round(w.omega*10),0,0,0])
      ])
      const drive = [null,replayState(car,now-appliedAt)]
      down.push({due:now+delay, data:{time:host.time,cd:0,ack:[0,ack],drive,cars}})
    }
    while (down.length && down[0].due<=now) {
      const {data} = down.shift()
      assert.ok(validFrame(data,guest))
      guest.time = data.time
      data.cars.forEach((frame,i)=>{
        const c = guest.cars[i]
        fields.forEach((k,j)=>c[k]=frame[0][j])
        c.wheels.forEach((w,j)=>w.omega=frame[10][j][2]/10)
      })
      oldest = Math.max(oldest,now-data.ack[1])
      motion.frame(data,now)
    }
    if (tick % 2 === 0) {
      const {x} = motion.draw(now).cars[1]
      if (now>=700) {
        minStep = Math.min(minStep,x-previous)
        maxStep = Math.max(maxStep,x-previous)
      }
      previous = x
    }
  }
  return {oldest,minStep,maxStep}
}

for (const ticks of [2,5]) {
  test('guest · stale ACK must not throw a car backwards at '+120/ticks+' inputs/s',t=>{
    const {oldest,minStep,maxStep} = straight(ticks)
    t.diagnostic('Oldest ACK '+Math.round(oldest)+' ms, range of 60 Hz steps '+
      Math.round(minStep*1000)+' to '+Math.round(maxStep*1000)+' mm')
    assert.ok(oldest>450, 'exercise expiration and recovery of the local prediction')
    assert.ok(minStep>=0, 'visible motion reversed while host continued to accelerate')
    // At 25 km/h a single 60 Hz frame covers at most 116 mm. Allow some
    // catch-up after the stall, but never a jump of multiple car lengths.
    assert.ok(maxStep<.20, 'large forward correction after recovery')
  })
}

test('guest · expired controls cannot project the car through a straight rail',()=>{
  const track=getTrack('oval')
  const race=createRace(track,[{model:'wltoys'},{model:'wltoys'}])
  const c=race.cars[1]
  const p=track.sample(.5)
  Object.assign(c,{x:p.x,z:p.z+track.width/2-.16,s:p.s,yaw:Math.PI/2,vx:0,vz:4,speed:4})
  const motion=guestMotion(race,1,true)
  motion.frame({time:1,cd:0,ack:[0,300]},1000)
  const pose=motion.draw(1110).cars[1]
  assert.ok(pose.z>c.z&&pose.z<=p.z+track.width/2-.08)
  assert.equal(c.damage,0)
  assert.equal(c.impact,0)
})
