// One measured lap of the black LDRC at the club, from gantry to gantry.
// Uniform cubic B-spline in millimetres, smoothed from 231 of 240 video
// frames. The short occlusion under the bridge is interpolated.
// The lap was filmed between two crossings of a stripe on the near straight,
// 125 mm apart. Its ends are joined there within half a second to close the loop.
// Heading is the tangent to the fitted path. No audio or video is stored.
export const clubTime = 7.994
const points = [
  3008,2383, 3200,2464, 3372,2471, 3484,2394, 3612,2271, 3756,2121,
  3873,1944, 3964,1765, 4041,1569, 4083,1356, 4069,1157, 4039,965,
  4008,742, 3904,545, 3723,421, 3525,347, 3310,294, 3085,259,
  2850,241, 2606,236, 2363,235, 2104,227, 1855,248, 1649,338,
  1476,475, 1299,622, 1095,749, 862,843, 661,973, 569,1157,
  546,1363, 519,1589, 501,1827, 546,2059, 674,2243, 860,2329,
  1049,2302, 1193,2186, 1316,2020, 1454,1842, 1617,1676, 1822,1557,
  2050,1520, 2278,1562, 2474,1675, 2616,1857, 2718,2063, 2828,2227,
]
// The car passes under the gantry between two knots.
const first = 19, under = .4355
const turns = 2 * Math.PI
const unwrap = (angle, previous) => angle + turns * Math.round((previous - angle) / turns)
function coefficients(i) {
  const [a, b, c, d] = [0, 2, 4, 6].map(k => points[(i+k) % points.length])
  return [a + 4*b + c, 3*(c-a), 3*(a-2*b+c), d-a + 3*(b-c)]
}
const count = points.length / 2, segments = []
for (let k = first; k <= first + count; k++) {
  const x = coefficients(2*k), z = coefficients(2*k+1)
  const yaw = unwrap(Math.atan2(z[1], x[1]), segments[segments.length - 1]?.yaw || 0)
  segments.push({ x, z, yaw })
}
const position = (q, t) => (q[0] + t * (q[1] + t * (q[2] + t * q[3]))) / 6000
const slope = (q, t) => q[1] + t * (2*q[2] + 3*t*q[3])

export function clubGhost(elapsed) {
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= clubTime) return null
  const time = under + elapsed / clubTime * count
  const i = Math.min(Math.floor(time), count), t = time - i
  const { x, z, yaw } = segments[i]
  return {
    x: position(x,t), y: 0, z: position(z,t), pitch: 0, roll: 0,
    yaw: unwrap(Math.atan2(slope(z,t), slope(x,t)), yaw)
  }
}
