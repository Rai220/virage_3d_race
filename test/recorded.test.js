import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clubGhost, clubTime } from '../recorded.js'
import { getTrack } from '../tracks.js'

test('recorded club lap starts and ends under the gantry and retains the measured line', () => {
  assert.equal(clubTime, 7.994)
  for (const t of [-1, clubTime, 12, NaN, Infinity]) assert.equal(clubGhost(t), null)
  const start = clubGhost(0), end = clubGhost(clubTime - 1e-7), {gate} = getTrack('virage')
  assert.ok(Math.abs(start.x - gate.x) < .001 && Math.abs(start.z - gate.z) < .4)
  // The next lap goes on from the same place in the same direction.
  assert.ok(Math.hypot(start.x - end.x, start.z - end.z) < 1e-5)
  assert.ok(Math.abs(Math.abs(end.yaw - start.yaw) - 2 * Math.PI) < 1e-5)
  // Sampled observations of the car center, in metres. Allow smoothing
  // and conversion of the source timestamps to the replay clock. The video
  // counts from a stripe on the near straight, crossed at frame 90.84.
  const stripe = 3.2368
  for (const [frame, x, z] of [
    [112, 3.781, 2.079], [152, 3.855, .522], [186, 2.350, .234],
    [221, .857, .848], [251, .565, 2.063], [291, 1.840, 1.565], [316, 2.726, 2.071],
  ]) {
    const p = clubGhost(((frame - 90.84) / 30 - stripe + clubTime) % clubTime)
    assert.ok(Math.hypot(p.x - x, p.z - z) < .010)
  }
})

test('recorded LDRC travels forward and clears the rails over the complete 168 × 82 mm footprint', () => {
  const track = getTrack('virage')
  let prev = clubGhost(0), length = 0
  for (let i = 1; i < clubTime * 240; i++) {
    const p = clubGhost(i / 240)
    const ds = Math.hypot(p.x - prev.x, p.z - prev.z)
    assert.ok(ds * 240 > .8 && ds * 240 < 1.65)
    assert.ok(Math.abs(p.yaw - prev.yaw) * 240 < 4)
    assert.ok(Math.cos(p.yaw - track.nearest(p.x, p.z).yaw) > .6)
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw)
    for (const x of [-.084, -.042, 0, .042, .084]) for (const z of [-.041, 0, .041]) {
      const hit = track.boundary(p.x + x*c - z*s, p.z + x*s + z*c)
      assert.ok(!hit || hit.clearance > .04)
    }
    length += ds
    prev = p
  }
  assert.ok(Math.abs(length - 10.407) < .02)
})
