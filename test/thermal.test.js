import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRace, stepRace, recover, pit } from '../sim.js'
import { initBattery, stepBattery, ratedSpeed } from '../battery.js'
import { getTrack } from '../tracks.js'

// A straight long enough for a complete discharge at full throttle.
const runway = {
  length: 50000, width: 2,
  sample(s) { return {x:s > 25000 ? s - 50000 : s, z:0, s, yaw:0, k:0} },
  nearest(x,z) { return {x, z:0, d:z, s:x < 0 ? x + 50000 : x, yaw:0, k:0} },
}
const full = [Object.freeze({throttle:1})]
const build = config => createRace(runway, [{model:'wltoys', ...config}], 0)

test('WLtoys loses thrust gradually after five to ten minutes, before the pack cuts out', () => {
  const race = build({})
  const [c] = race.cars
  const reference = {config:{model:'wltoys', power:1, motor:1}}
  initBattery(reference)
  assert.equal(c.motorTemp, 22)
  assert.equal(c.thermal, 1)
  let onset = 0, fade = 0, referenceStop = 0
  for (let i = 1; i <= 1500 * 120 && !c.empty; i++) {
    if (!reference.empty) {
      reference.u = ratedSpeed(reference.config) * reference.battery.factor
      stepBattery(reference, full[0], 1/120)
      if (reference.empty) referenceStop = i / 120
    }
    const old = c.thermal
    stepRace(race, full)
    // When the pack cuts out the heat source vanishes but cooling is still continuous.
    assert.ok(Math.abs(old - c.thermal) < (c.empty ? .00012 : .00003))
    if (!onset && c.thermal < 1) onset = i / 120
    if (!fade && c.thermal < .95) {
      fade = i / 120
      assert.ok(c.soc > .4)
    }
    if (i === 600 * 120) {
      assert.ok(c.thermal < .9 && c.thermal > .65)
      assert.ok(c.speed < .9 * ratedSpeed(c.config) * c.battery.factor)
    }
  }
  assert.ok(onset > 300 && onset < fade && fade < 600)
  assert.ok(c.empty && referenceStop > fade && race.time > referenceStop)
  assert.ok(race.time < 20 * 60)
})

test('lifting, recovery and service cool the motor over time, without an instant reset', () => {
  const race = build({topKmh:18})
  const [c] = race.cars
  stepRace(race, full, 600)
  const temp = c.motorTemp, factor = c.thermal
  assert.ok(temp > 80 && factor < .9)
  recover(race,c)
  assert.equal(c.motorTemp, temp)
  stepRace(race, [], 1)
  assert.ok(c.motorTemp < temp && c.thermal < 1 && c.thermal > factor)
  assert.ok(pit(race,c))
  stepRace(race, [], c.repair + .1)
  assert.ok(c.soc > .99 && !c.inPit && c.thermal < 1)
  stepRace(race, [], 25)
  assert.ok(c.motorTemp < 80 && c.motorTemp > 60)
  assert.equal(c.thermal, 1)
  stepRace(race, full, 5)
  assert.ok(c.speed * 3.6 > 17)
})

test('limited throttle, regular lifting and a 1S LDRC heat up without thermal derating', () => {
  for (const [config, secondsOn] of [[{power:.79, motor:1.4},10], [{model:'ldrc'},10], [{},7]]) {
    const race = build(config)
    const [c] = race.cars
    for (let i = 0; i < 100 && !c.empty; i++) {
      stepRace(race, full, secondsOn)
      assert.equal(c.thermal, 1)
      if (secondsOn < 10) stepRace(race, [], 10 - secondsOn)
    }
    assert.ok(c.motorTemp > 40)
  }
})

test('a WLtoys driver lifting for the club bends can train on one pack without heat fade', () => {
  const race = createRace(getTrack('virage'), [{model:'wltoys', ai:3, topKmh:18, grip:1.35}], 0)
  const [c] = race.cars
  for (let i = 0; i < 600; i++) {
    stepRace(race, [], 1)
    assert.equal(c.thermal, 1)
    assert.ok(!c.empty && !c.inPit)
  }
  assert.ok(c.laps.length > 40 && c.motorTemp > 30)
})
