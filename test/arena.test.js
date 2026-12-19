import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRace, stepRace } from '../sim.js'
import { getTrack } from '../tracks.js'

// Regression against the training target, not an independent accuracy test.
// SPRINT.md lists the source laps and a separate check against qualifying.
for (const [model, motor, target] of [['ldrc',1.1,17.256], ['wltoys',1,12.532]]) {
  test('Sprint Arena · ' + model + ' sport pace over three flying laps', () => {
    const race = createRace(getTrack('arena'), [{model, drive:'awd', ai:3, power:1, motor, grip:1.35, topKmh:model==='wltoys'?18:11}], 4)
    const [car] = race.cars
    for (let i = 0; !car.finished && i < 120 * 100; i++) stepRace(race)
    assert.equal(car.laps.length, 4)
    assert.equal(car.damage, 0)
    assert.equal(car.resets, 0)
    const median = car.laps.slice(1).sort((a,b) => a-b)[1]
    console.log(model, 'median', median.toFixed(3), 's')
    assert.ok(Math.abs(median / target - 1) < .03)
  })
}
