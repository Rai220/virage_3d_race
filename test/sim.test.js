import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRace, recover, specs, stepRace } from '../sim.js'
import { tracks, getTrack } from '../tracks.js'

// A flat dyno lane, with enough run-up for the 30 km/h car.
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

test('minor rail contact bounces, hard contact launches and damages, marshal preserves progress', () => {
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
    assert.ok(c.flipped && c.y === 0)
    assert.equal(c.broken, speed === 5)
    const elapsed = race.time
    recover(race, c)
    near(c.progress, progress)
    near(race.time, elapsed)
    near(c.speed + c.y + c.roll + c.pitch + c.damage, 0)
    assert.ok(!c.broken && !c.offTrack && !c.flipped && c.repair > 0)
    stepRace(race, [{ throttle: 1 }], .25)
    near(c.progress, progress)
  }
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

test('two tuned WLtoys cannot pass through each other in a single tick at closing speed over 80 km/h', () => {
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
