import { test } from 'node:test'
import assert from 'node:assert/strict'
import { driveWheels } from '../dynamics.js'
import { createRace, specs } from '../sim.js'
import { tracks } from '../tracks.js'

const near = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b)
const weight = c => c.wheels.reduce((s, w) => s + w.load, 0)

// Fixed supply test rig. Bypass walls, AI, pack discharge and automatic terrain
// sampling to isolate tire dynamics on explicitly specified contact heights.
function rig(model, config = {}, hz = 120) {
  const [c] = createRace(tracks[0], [{ model, ...config }]).cars
  c.yaw = 0
  const b = specs[model]
  function run(input = {}, ticks = 1) {
    for (let i = 0; i < ticks; i++) {
      driveWheels(c, input, 1 / hz, b, b.maxSpeed)
      c.x += c.vx / hz
      c.z += c.vz / hz
      c.yaw += c.yawRate / hz
    }
  }
  return { c, b, run }
}

test('Ackermann steering shares a turning center and swaps inner wheels symmetrically', () => {
  for (const model of ['wltoys', 'ldrc']) {
    const { c, b, run } = rig(model)
    run({ steer: 1 }, 15)
    const [fl, fr, rl, rr] = c.wheels
    assert.ok(fr.angle > c.steer && c.steer > fl.angle && fl.angle > 0)
    near(b.wheelbase / Math.tan(fl.angle) - b.wheelbase / Math.tan(fr.angle), b.track)
    near(rl.angle, 0)
    near(rr.angle, 0)
    const inner = fr.angle, outer = fl.angle
    run({ steer: -1 }, 30)
    near(fl.angle, -inner)
    near(fr.angle, -outer)
    near(c.vx + c.vz, 0)
  }
})

test('open differential allows speed split at equal torque, a spool forces equal speed', () => {
  for (const open of [true, false]) {
    const { c, run } = rig('wltoys', { frontDiff: open, rearDiff: open })
    run({ throttle: .5, steer: .16 }, 160)
    const [fl, fr, rl, rr] = c.wheels
    near(fl.omega + fr.omega, rl.omega + rr.omega)
    near(fl.spin + fr.spin, rl.spin + rr.spin)
    assert.ok(fl.along > fr.along && rl.along > rr.along)
    if (open) {
      near(fl.driveForce, fr.driveForce)
      near(rl.driveForce, rr.driveForce)
      assert.ok(fl.omega > fr.omega && rl.omega > rr.omega)
    } else {
      for (const w of c.wheels) near(w.omega, fl.omega)
      assert.ok(Math.abs(fl.driveForce - fr.driveForce) > .01)
    }
  }
})

test('motor response, open axle symmetry and ESC braking through the selected drive', () => {
  for (const drive of ['awd', 'fwd', 'rwd']) {
    const { c, run } = rig('wltoys', { drive })
    run({ throttle: 1 })
    assert.ok(c.duty > 0 && c.duty < 1)
    run({ throttle: 1 }, 23)
    assert.ok(c.duty > .99)
    for (const braking of [false, true]) {
      if (braking) run({ brake: 1 }, 3)
      for (const [i, w] of c.wheels.entries()) {
        const driven = i < 2 ? drive !== 'rwd' : drive !== 'fwd'
        near(w.omega, c.wheels[i ^ 1].omega)
        if (driven) assert.ok(braking ? w.driveForce < 0 : w.driveForce > 0)
        else near(w.driveForce, 0)
      }
    }
    run({ brake: 1 }, 100)
    near(c.vx, 0)
    run({ throttle: -1 }, 50)
    assert.ok(c.vx < 0 && c.wheels.every(w => w.omega < 0))
  }
})

test('on flat ground weight moves rearward under power, forward under braking and outward in a turn', () => {
  for (const model of ['ldrc', 'wltoys']) {
    const { c, b, run } = rig(model)
    const [fl, fr, rl, rr] = c.wheels
    run()
    for (const w of c.wheels) near(w.load, b.mass * 9.81 / 4)
    run({ throttle: .9 }, 24)
    near(weight(c), b.mass * 9.81)
    assert.ok(rl.load > fl.load && c.pitch > 0)
    run({ brake: 1 }, 7)
    assert.ok(rl.load < fl.load && c.pitch < 0)
    run({ throttle: .5, steer: .16 }, 160)
    assert.ok(fl.load > fr.load && rl.load > rr.load && c.roll < 0)
    near(weight(c), b.mass * 9.81)
  }
})

test('chassis follows terrain, a single bump compresses that wheel and transient loads settle', () => {
  const { c, b, run } = rig('wltoys')
  const [fl, fr] = c.wheels
  fl.height = .0035
  run({}, 6)
  assert.ok(fl.travel > fr.travel && fl.load > fr.load && c.pitch > 0 && c.roll > 0)
  for (const w of c.wheels) w.height = .0015
  run({}, 120)
  near(c.heave, .0015)
  near(c.pitch, 0)
  near(c.roll, 0)
  for (const w of c.wheels) near(w.travel, 0)
  near(weight(c), b.mass * 9.81)
})

test('combined tire force remains inside the friction circle over seams and rapid reversals', () => {
  for (const model of ['ldrc', 'wltoys']) for (const grip of [.6, 1.4]) {
    const { c, b, run } = rig(model, { grip })
    for (let i = 0; i < 720; i++) {
      c.wheels[(i >> 3) % 4].height = i % 8 === 0 ? .0035 : 0
      run({ throttle: Math.sin(i / 22), steer: Math.sin(i / 17), brake: +(i % 51 > 45) })
      for (const w of c.wheels) {
        assert.ok(w.load >= 0 && w.skid >= 0 && w.skid <= 1)
        assert.ok(Math.hypot(w.fx, w.fy) <= w.load * b.mu * grip + 1e-9)
        assert.ok(Number.isFinite(w.spin + w.slipAngle + w.slipRatio))
      }
    }
  }
})

test('fixed 120 and 240 Hz solves agree on the same two-second corner', () => {
  for (const model of ['ldrc', 'wltoys']) {
    const [a, b] = [120, 240].map(hz => {
      const { c, run } = rig(model, {}, hz)
      run({ throttle: .58, steer: .155 }, 2 * hz)
      return c
    })
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < .035)
    near(a.yaw, b.yaw, .025)
  }
})
