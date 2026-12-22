import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRace, pit, recover, specs, stepRace } from '../sim.js'
import { tracks, getTrack } from '../tracks.js'

// A flat dyno lane, with enough run-up to measure terminal speed from position.
const straight = {
  length: 200, width: 1,
  sample(s) { return { s, x: s > 100 ? s - 200 : s, z: 0, k: 0, yaw: 0 } },
  nearest(x, z) { return { s: x < 0 ? x + 200 : x, x, z: 0, k: 0, d: z, yaw: 0 } },
}
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + ' differs from ' + b)

test('full throttle converges on stock speed, a proportional signal limits speed, then brake and reverse', () => {
  for (const model of ['ldrc', 'wltoys']) {
    const race = createRace(straight, [{ model }])
    const [c] = race.cars
    stepRace(race, [{ throttle: 1 }], 5)
    near(c.speed, specs[model].maxSpeed, .015)
    stepRace(race, [{ brake: 1 }], 1.2)
    near(c.speed, 0)
    stepRace(race, [{ throttle: .5 }], 3)
    assert.ok(c.u > .4 * specs[model].maxSpeed && c.u < .51 * specs[model].maxSpeed)
    stepRace(race, [{ throttle: -1 }], 2)
    assert.ok(c.u < -.25 * specs[model].maxSpeed)
    near(c.d, 0)
  }
})

test('club and straight speed limits hold, including boosted motors and stale saved setups', () => {
  for (const [model, topKmh, expected] of [
    ['ldrc', undefined, 11], ['ldrc', 25, 11], ['ldrc', 30, 11], ['wltoys', undefined, 16.5],
    ['wltoys', 15, 15], ['wltoys', 18, 18], ['wltoys', 25, 25], ['wltoys', 30, 18],
    ['wltoys', 24.99, 18], ['wltoys', 35, 18],
  ]) {
    for (const motor of [1, 1.4]) {
      const race = createRace(straight, [{model, motor, topKmh}])
      const c = race.cars[0], controls = [{throttle: 1}]
      let peak = 0, x7
      for (let i=1; i<=960; i++) {
        stepRace(race, controls)
        peak = Math.max(peak, c.speed)
        if(i===120 && model==='ldrc' && motor===1)assert.ok(c.x+.1<1.4)
        if(i===840)x7=c.x
      }
      assert.ok(peak*3.6 <= expected + 1e-6)
      near((c.x-x7)*3.6, expected, .025)
    }
  }
})

test('K989 launch is traction limited, the straight preset needs room to build speed', () => {
  for (const topKmh of [16.5, 25]) {
    const race = createRace(straight, [{ model:'wltoys', topKmh }])
    const [c] = race.cars
    const full = [{throttle:1}]
    stepRace(race, full, .5)
    assert.ok(c.speed * 3.6 > 11 && c.speed * 3.6 < 15)
    assert.ok(c.x + .1 > .95 && c.x + .1 < 1.2)
    stepRace(race, full, .5)
    const v = c.speed * 3.6
    assert.ok(topKmh === 25 ? v > 20 && v < 22 : v > 15 && v < 16)
  }
})

test('K989 open diffs give a tighter low-speed circle than spools on the same tires', () => {
  function radius(frontDiff, rearDiff) {
    const r = createRace({...straight, width:5}, [{model:'wltoys', frontDiff, rearDiff}])
    stepRace(r, [{throttle:.25, steer:1}], 3)
    const [c] = r.cars
    assert.ok(c.damage === 0 && c.speed > .8)
    return c.speed / c.yawRate
  }
  const open = radius(true,true), locked = radius(false,false)
  assert.ok(open > .24 && open < .27)
  for (const one of [radius(false,true),radius(true,false)]) {
    assert.ok(open < one && one < locked)
  }
})

test('K989 gyro countersteers through the servo, reducing the same yaw disturbance in both directions', () => {
  const controls = Object.freeze({ throttle: 3 / specs.wltoys.maxSpeed })
  function upset(esp, side) {
    const race = createRace({...straight, width:10}, [{model:'wltoys', esp}])
    const [c] = race.cars
    c.vx = c.speed = c.u = 3
    c.yaw = side * .2
    c.yawRate = side * 3.6
    let peak = 0
    for (let tick = 0; tick < 60; tick++) {
      const before = c.steer
      stepRace(race, [controls])
      peak = Math.max(peak, side * c.yaw)
      assert.ok(Math.abs(c.steer - before) <= specs.wltoys.servo / 120 + 1e-8)
      if (tick === 0) assert.ok(esp ? side * c.steer < 0 : c.steer === 0)
    }
    assert.ok(Math.abs(c.yawRate) < .01 && !c.damage)
    return peak
  }
  for (const side of [-1, 1]) {
    const stock = upset(0, side), medium = upset(.35, side), high = upset(1, side)
    assert.ok(medium < stock * .7 && high < medium * .8)
    near(stock, upset(undefined, side))
  }
})

test('gyro is optional, ignores invalid values and never steers a stationary or reversing car', () => {
  for (const [model,esp,expected] of [
    ['ldrc', 1, 0], ['wltoys', NaN, 0], ['wltoys', '1', 0],
    ['wltoys', -1, 0], ['wltoys', 2, 1], ['wltoys', .35, .35],
  ]) {
    const race = createRace(straight, [{model,esp}])
    const [c] = race.cars
    assert.equal(c.config.esp,expected)
    for (const vx of [0, -1]) {
      c.yawRate = 3
      c.vx = vx
      stepRace(race)
      near(c.steer, 0)
    }
  }
})

test('servo rate, driven axles, tire grip, differential and power changes affect trajectories', () => {
  function turn(cfg) {
    const race = createRace(straight, [{ model: 'wltoys', ...cfg }])
    const [c] = race.cars
    stepRace(race, [{ throttle: .4 }], .5)
    stepRace(race, [{ throttle: .3, steer: .22 }], .25)
    return c
  }
  const open = turn({})
  const locked = turn({ frontDiff: false, rearDiff: false })
  assert.ok(open.yawRate > 1.1 * locked.yawRate)
  assert.ok(turn({ drive: 'rwd' }).yawRate < turn({ drive: 'fwd' }).yawRate)
  assert.ok(turn({ power: .6 }).speed < open.speed)
  assert.ok(turn({ motor: .6 }).speed < open.speed)
  const ldrc = turn({ model: 'ldrc', frontDiff: true, rearDiff: true })
  assert.equal(ldrc.config.frontDiff, false)
  assert.equal(ldrc.config.rearDiff, false)
  const race = createRace(straight, [{ model: 'wltoys', grip: .6 }])
  const [c] = race.cars
  stepRace(race, [{ throttle: 1, steer: 1 }])
  assert.ok(c.steer > 0 && c.steer < specs.wltoys.steer)
  assert.ok(c.speed <= .6 * specs.wltoys.mu * 9.81 / 120 + 1e-6)
})

test('minor rail contact bounces, major impact launches and the marshal does not repair a car', () => {
  for (const speed of [1.5, 2.5, 5]) {
    const race = createRace(straight, [{ model: 'wltoys' }])
    const [c] = race.cars
    c.yaw = Math.PI / 2
    c.vz = speed
    c.z = .415
    const progress = c.progress
    stepRace(race)
    assert.ok(c.damage > 0)
    if (speed < 1.8) {
      assert.ok(c.vz < 0 && !c.offTrack && c.y === 0)
      continue
    }
    assert.ok(c.offTrack && c.y > 0)
    stepRace(race, [], .8)
    assert.ok(c.flipped && c.y === 0 && !c.broken)
    // At walking pace the shell stays on, at 18 km/h it flies off.
    const elapsed = race.time, damage = c.damage, shell = c.shell, harm = structuredClone(c.harm)
    assert.equal(!!shell, speed === 5)
    assert.ok(!shell || (shell.stopped && shell.y === 0))
    recover(race, c)
    near(c.progress, progress)
    near(race.time, elapsed)
    near(c.speed + c.y + c.roll + c.pitch, 0)
    near(c.damage, damage)
    assert.equal(c.shell, shell)
    assert.deepEqual(c.harm, harm)
    assert.ok(!c.offTrack && !c.flipped && c.repair > 0)
    stepRace(race, [{ throttle: 1 }], .25)
    near(c.progress, progress)
  }
})

test('at a matched entry speed LDRC slides on both axles and can trip when grip returns', () => {
  function corner(model, speed) {
    const race = createRace({ ...straight, width: 10 }, [{ model }])
    const [c] = race.cars
    c.vx = c.speed = c.u = speed
    stepRace(race, [{ throttle: speed / specs[model].maxSpeed, steer: .7 }], .4)
    const skid = Math.min(c.frontSkid, c.rearSkid)
    const lateral = Math.abs(c.vz * Math.cos(c.yaw) - c.vx * Math.sin(c.yaw))
    stepRace(race, [], .35)
    return { skid, lateral, flipped: c.flipped }
  }
  const rigid = corner('ldrc', 11 / 3.6), sprung = corner('wltoys', 11 / 3.6)
  assert.ok(corner('ldrc', 10 / 3.6).skid > .5)
  assert.ok(rigid.skid > .5 && rigid.lateral > 2 * sprung.lateral)
  assert.ok(rigid.flipped && !sprung.flipped)
  assert.ok(!corner('ldrc', 1.2).flipped)
})

function hit(race, speed) {
  const [c] = race.cars
  c.yaw = Math.PI / 2
  c.vz = speed
  c.z = .415
  stepRace(race, [], .7)
}

test('head-on crashes knock off the shell, then strip the gears, and only service helps a broken car', () => {
  const race = createRace(straight, [{ model: 'ldrc' }])
  const [c] = race.cars
  assert.equal(pit(race, c), false)
  assert.ok(!c.repair && !c.resets)
  let bare = 0
  for (let i = 1; !c.gearBroken; i++) {
    assert.ok(i < 60 && !c.broken)
    hit(race, 3.05)
    if (c.shell) bare ||= i
    if (!c.gearBroken) stepRace(race, [{ reset: true }], .75)
    if (bare) assert.ok(c.shell && c.shell.stopped)
    else assert.ok(!c.gearBroken)
  }
  assert.ok(bare > 1)
  c.harm.bent[0] = c.damage = 1
  c.broken = true
  stepRace(race, [{ reset: true }], .75)
  const progress = c.progress, elapsed = race.time
  stepRace(race, [{ throttle: 1, steer: 1 }], 1)
  near(c.progress, progress)
  near(c.speed, 0)
  stepRace(race, [{ pit: true }], 10)
  assert.ok(c.inPit && c.broken && c.repair > 5)
  stepRace(race, [{ pit: true }], 6.1)
  near(race.time - elapsed, 17.1)
  near(c.progress, progress)
  assert.ok(!c.shell && !c.gearBroken && !c.broken && !c.inPit && !c.damage)
  assert.ok(c.soc > .999 && !c.empty)
  stepRace(race, [{ throttle: 1 }], .5)
  assert.ok(c.speed > 1)
})

test('stripped gears still allow a slow staggered finish and a pit stop can replace a depleted battery', () => {
  const race = createRace(straight, [{ model: 'ldrc' }], 1)
  const [c] = race.cars
  c.harm.gears = 1
  hit(race, 1.5)
  recover(race, c)
  assert.ok(c.gearBroken && !c.broken)
  c.progress = straight.length - 1
  let peak = 0
  for (let i = 0; i < 120 * 6 && !c.finished; i++) {
    stepRace(race, [{ throttle: 1 }])
    peak = Math.max(peak, c.speed)
  }
  assert.ok(c.finished && peak > .2 && peak < .9)
  const fresh = createRace(straight, [{ model: 'wltoys', charge: .2 }])
  assert.ok(pit(fresh, fresh.cars[0]))
  stepRace(fresh, [], 9.1)
  assert.ok(fresh.cars[0].soc > .999)
})

test('impulse transfers momentum to a parked car', () => {
  const race = createRace(straight, [{}, {}])
  const [a, b] = race.cars
  a.z = b.z = 0
  b.x = a.x - .17
  b.vx = 2
  stepRace(race)
  assert.ok(a.vx > b.vx && b.vx > 0)
  near(a.vx + b.vx, 2, .05)
  assert.ok(a.impact > 0 && b.impact > 0)
})

test('collision stress test: externally imposed overspeed cannot tunnel through the other car', () => {
  const cfg = { model: 'wltoys', motor: 1.4 }
  const race = createRace(straight, [cfg, cfg])
  const [a, b] = race.cars
  a.x = 0
  b.x = .18
  a.z = b.z = 0
  a.vx = 11.66
  b.vx = -11.66
  b.yaw = Math.PI
  stepRace(race, [{ throttle: 1 }, { throttle: 1 }])
  assert.ok(a.x < b.x && a.vx < 0 && b.vx > 0)
  assert.ok(a.broken && b.broken)
})

test('backing over the line, crossing it again and holding reset never grants a lap', () => {
  const race = createRace(getTrack('virage'), [{}], 1)
  const [c] = race.cars
  stepRace(race, [{ throttle: 1 }], .25)
  assert.ok(c.progress > 0)
  stepRace(race, [{ throttle: -1 }], .65)
  assert.ok(c.progress < 0)
  stepRace(race, [{ throttle: 1 }], .6)
  assert.ok(c.progress > 0)
  stepRace(race, [{ reset: true }], 2)
  assert.equal(c.resets, 1)
  assert.ok(!c.finished && c.laps.length === 0)
})

test('both models and all three levels complete every layout without assistance and in order of skill', () => {
  for (const t of tracks) for (const model of ['ldrc', 'wltoys']) {
    let previous = Infinity
    for (const ai of [1, 2, 3]) {
      const race = createRace(t, [{ model, ai }], 2)
      const [c] = race.cars
      for (let i = 0; !c.finished && i < 120 * 100; i++) stepRace(race)
      const context = [t.id, model, ai].join(' ')
      assert.equal(c.laps.length, 2, context)
      assert.equal(c.resets, 0, context)
      assert.ok(c.finishTime <= race.time && c.finishTime > race.time - 1 / 120, context)
      near(c.laps[0] + c.laps[1], c.finishTime)
      near(c.progress, 2 * t.length)
      assert.ok(c.laps[1] < previous, context)
      previous = c.laps[1]
    }
  }
})

test('a six-car grid can pass a stationary human and finish a race on the narrow club layout', () => {
  const configs = Array.from({ length: 6 }, (_, index) => ({
    model: index % 2 ? 'wltoys' : 'ldrc',
    ai: index ? 1 + index % 3 : 0,
  }))
  const race = createRace(getTrack('virage'), configs, 3)
  stepRace(race, [], 55)
  assert.ok(!race.cars[0].finished)
  assert.ok(race.cars.slice(1).every(c => c.finished && c.laps.length === 3))
})

test('a nose strike pitches over the bumper, unloads all tires and settles without repeat damage', () => {
  const race=createRace(straight,[{model:'wltoys'}])
  const c=race.cars[0]
  c.z=.416
  c.yaw=Math.PI/2
  c.vz=2.5
  stepRace(race,[],.05)
  assert.ok(c.offTrack && c.y>0 && c.pitch>0)
  assert.ok(c.wheels.every(w=>!w.load && !w.fx && !w.fy && !w.skid))
  stepRace(race,[],.8)
  assert.ok(c.flipped && c.y===0 && c.air===null)
  assert.ok(Math.sin(c.yaw)<-.9, 'a nose-first half turn reverses the heading')
  const damage=c.damage
  stepRace(race,[],1)
  near(c.damage,damage)
  recover(race,c)
  assert.ok(c.wheels.every(w=>w.spin===0 && w.travel===0))
})

test('track seams affect the wheel that crosses first, without frame-rate-dependent noise', () => {
  for(const model of ['ldrc','wltoys']){
    const r=createRace(getTrack('virage'),[{model}])
    const c=r.cars[0],b=specs[model]
    const start=r.track.sample(0)
    // The next seam ahead, half a metre apart. The lap begins towards -X.
    c.x=Math.floor(start.x*2)/2+b.wheelbase/2
    c.s=start.x-c.x
    c.progress=c.s
    stepRace(r)
    near(c.wheels[0].height,.0005)
    near(c.wheels[1].height,.0005)
    near(c.wheels[2].height,0)
    assert.ok(c.pitch>0 && c.heave>0)
  }
})
