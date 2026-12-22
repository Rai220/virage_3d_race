import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRace, stepRace } from '../sim.js'
import { getTrack, tracks } from '../tracks.js'
import { LapCoach } from '../laps.js'

test('the driving surface follows the two measured rail contours, including both narrow tips', () => {
  for (const scale of [.95, 1, 1.5]) {
    const t = getTrack('virage', scale)
    assert.deepEqual(t.bounds, {minX:0, minZ:0, maxX:4.5*scale, maxZ:3*scale})
    assert.ok(Math.abs(t.length/scale - (5 + 2 * Math.PI)) < .001)
    assert.equal(t.turns, 8)
    assert.deepEqual([t.gate.x/scale, t.gate.z/scale], [2.25, .5])
    assert.equal(t.boundary(3.2*scale, 2.5*scale), null)
    // Query from the road towards the obstacles. One straight, both ends
    // of the middle straight and the caps projecting into both hairpins.
    for (const [x,z,nx,nz] of [[3.2,2.85,0,1],[.85,1.5,1,0],[3.65,1.5,-1,0],[1,2.15,0,-1],[2,1.85,0,1]]) {
      const b = t.boundary(x*scale, z*scale)
      assert.ok(b && b.nx*nx+b.nz*nz>.99, [x,z])
      assert.ok(Math.abs(b.clearance/scale-.065)<.001, b.clearance)
    }
  }
})

test('club throttle trim and the three LDRC drivers reproduce the observed range at racing speed', () => {
  const t = getTrack('virage')
  for (const [ai,seconds,turn,straight] of [[1,10.72,.94,1.12],[2,7.99,1.23,1.55],[3,6.75,1.47,1.71]]) {
    const race = createRace(t,[{model:'ldrc',power:.65,ai}],2)
    const [c] = race.cars
    const curved=[],away=[]
    for(let i=0; i<120*30 && !c.finished; i++) {
      stepRace(race)
      if(c.laps.length!==1)continue
      if(Math.abs(t.sample(c.s).k)>1.9)curved.push(c.speed)
      if(c.z<.86 && c.x<3.2 && c.x>1.7)away.push(c.speed)
    }
    const average = a => a.reduce((total,v)=>total+v,0)/a.length
    assert.ok(Math.abs(c.laps[1]-seconds)<.4, c.laps[1])
    assert.ok(Math.abs(average(curved)-turn)<.12)
    assert.ok(Math.abs(average(away)-straight)<.12)
    assert.equal(c.resets,0)
    assert.equal(c.damage,0)
  }
})

test('on every layout the lap starts and ends under the reader gantry, with room for the whole grid', () => {
  for (const t of [...tracks, getTrack('virage', .95), getTrack('virage', 1.5)]) {
    const line = t.sample(0), race = createRace(t, Array.from({length:6}, () => ({model:'ldrc', ai:2})), 1)
    assert.ok(Math.hypot(t.gate.x - line.x, t.gate.z - line.z) < 1e-9, t.id)
    const past = c => (c.x - t.gate.x) * Math.cos(line.yaw) + (c.z - t.gate.z) * Math.sin(line.yaw)
    for (const c of race.cars) {
      // Nose and all, behind the line and on the straight.
      assert.ok(past(c) < -.084 && past(c) > -.8, t.id)
      assert.equal(t.sample(c.s - .084).k, 0, t.id)
    }
    const [first] = race.cars
    while (!first.finished && race.time < 90) stepRace(race)
    assert.ok(first.finished && past(first) >= 0 && past(first) < .06, t.id + ' ' + past(first))
  }
})

test('practice can run past the finish and a late start synchronises the reference to the line', () => {
  const race=createRace(getTrack('virage'),[{model:'ldrc',power:.65}],0)
  const [c]=race.cars, coach=new LapCoach()
  for(let i=0;i<360;i++){stepRace(race);coach.observe(race,c)}
  assert.equal(coach.stripeTime,null)
  c.config.ai=2
  for(let i=0;i<120*21;i++){stepRace(race);coach.observe(race,c)}
  assert.ok(coach.stripeTime>3 && coach.stripeTime<4)
  assert.equal(c.laps.length,2)
  assert.equal(coach.motorTemps.length,2)
  assert.ok(coach.motorTemps[1]>coach.motorTemps[0] && coach.motorTemps[0]>22)
  assert.ok(!c.finished)
})
