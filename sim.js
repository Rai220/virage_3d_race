// SI units. Plan view +x,+z, clockwise yaw. Both pedals and servo take normalized RC signals.
// LD2801 / K989 dimensions, club speed limits. Tire, motor response, CG and impact coefficients
// are model parameters, not measurements of a particular chassis.
import {initBattery, stepBattery, packs, ratedSpeed} from './battery.js'

export const specs = {
  ldrc:   { length: .168, width: .082, height: .057, wheelbase: .1024, maxSpeed: packs.ldrc.speed,
            mass: .15, mu: .88, cg: .021, accel: 3.7, steer: .48, servo: 7.5, suspension: false },
  wltoys: { length: .165, width: .080, height: .058, wheelbase: .098, maxSpeed: packs.wltoys.speed,
            mass: .2, mu: 1.03, cg: .018, accel: 8.0, steer: .45, servo: 9.2, suspension: true },
}
const G = 9.81, TAU = 2 * Math.PI
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const approach = (x, goal, step) => x + clamp(goal - x, -step, step)
const wrap = (s, length) => s - Math.floor(s / length) * length
const signed = (s, length = TAU) => wrap(s + length / 2, length) - length / 2
const body = c => specs[c.config.model]

function setup(cfg) {
  const model = cfg.model === 'wltoys' ? 'wltoys' : 'ldrc'
  return {
    ...cfg,
    model, topKmh: ratedSpeed(cfg) * 3.6,
    drive: ['awd', 'fwd', 'rwd'].includes(cfg.drive) ? cfg.drive : 'awd',
    frontDiff: model === 'wltoys' && cfg.frontDiff !== false,
    rearDiff: model === 'wltoys' && cfg.rearDiff !== false,
    power: clamp(cfg.power ?? 1, .2, 1),
    motor: clamp(cfg.motor ?? 1, .6, 1.4),
    grip: clamp(cfg.grip ?? 1, .6, 1.4),
    ai: clamp(Math.round(cfg.ai || 0), 0, 3),
  }
}

export function createRace(track, configs, laps = 3) {
  const cars = configs.map((cfg, index) => {
    const progress = -.1 - Math.floor(index / 2) * .265 - (index % 2) * .055
    const s = wrap(progress, track.length)
    const d = configs.length > 1 ? (index % 2 ? 1 : -1) * Math.min(.125, track.width * .21) : 0
    const p = track.sample(s)
    return {
      index, config: setup(cfg), s, d, progress,
      x: p.x - Math.sin(p.yaw) * d, z: p.z + Math.cos(p.yaw) * d, yaw: p.yaw,
      vx: 0, vz: 0, speed: 0, u: 0, yawRate: 0, steer: 0, ax: 0, az: 0, skid: 0,
      y: 0, vy: 0, roll: 0, pitch: 0, rollRate: 0, pitchRate: 0,
      impact: 0, damage: 0, flipped: false, broken: false, offTrack: false,
      shell: null, gearBroken: false, gearPhase: 0, drift: 0, frontSkid: 0, rearSkid: 0,
      inPit: false, pitHeld: false,
      repair: 0, resets: 0, resetHeld: false,
      laps: [], lapStart: 0, finished: false, finishTime: 0,
      lane: d, stuck: 0, think: 0, command: { steer: 0, throttle: 0, brake: 0 },
    }
  })
  for (const c of cars) initBattery(c)
  return { track, cars, time: 0, laps }
}

function reposition(race, c) {
  const p = race.track.sample(c.s)
  c.x = p.x
  c.z = p.z
  c.yaw = p.yaw
  c.resets++
  c.vx = c.vz = c.speed = c.u = c.yawRate = c.steer = c.ax = c.az = c.skid = 0
  c.y = c.vy = c.roll = c.pitch = c.rollRate = c.pitchRate = 0
  c.impact = c.drift = c.frontSkid = c.rearSkid = c.stuck = c.think = c.lane = c.d = 0
  c.flipped = c.offTrack = false
}

// A marshal puts the chassis back on its wheels. Damage, charge, distance and time survive.
export function recover(race, c) {
  if (c.finished || c.repair > 0) return
  reposition(race, c)
  c.repair = .65
}

export function pit(race, c) {
  if (c.finished || c.inPit || (!c.damage && !c.empty && !(c.soc < .75))) return false
  reposition(race, c)
  c.inPit = true
  c.repair = 9 + 7 * c.damage
  return true
}

function looseBody(s, dt) {
  if (!s || s.stopped) return
  s.x += s.vx * dt
  s.z += s.vz * dt
  s.yaw += s.spin * dt
  s.vy -= G * dt
  s.y = Math.max(0, s.y + s.vy * dt)
  if (s.y > 0) {
    s.roll += s.spin * dt * 1.4
    s.pitch += dt * 4
  } else {
    s.roll = Math.round(s.roll / Math.PI) * Math.PI
    s.pitch = 0
    s.stopped = true
  }
}

function damage(c, severity) {
  c.impact = Math.max(c.impact, Math.min(1, severity / 2))
  // Accumulated impact energy above the foam bumper's useful range. These are
  // training thresholds, not measured part failure loads.
  c.damage = Math.min(1, c.damage + .135 * Math.max(0, severity - .8) ** 2)
  if (c.damage >= .27 && !c.shell) {
    c.shell = { x:c.x, z:c.z, y:c.y+.018, yaw:c.yaw, roll:c.roll, pitch:c.pitch,
      vx:c.vx*.46, vz:c.vz*.46, vy:Math.min(1.8,.64+severity*.26), spin:c.yawRate < 0 ? -8 : 8 }
  }
  if (c.damage >= .57) c.gearBroken = true
  if (c.damage >= 1) c.broken = true
}

// A stripped drive skips teeth under load. It can still crawl over a nearby finish line.
function topSpeed(c) {
  const max = ratedSpeed(c.config) * (1 - .22 * c.damage) * c.battery.factor
  return c.gearBroken ? Math.min(.84, max * .32) : max
}

// The ESC sets motor voltage. At a fixed command, back EMF reduces torque as speed rises.
function drive(c, input, dt) {
  const cfg = c.config, b = body(c)
  const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw)
  const u = c.vx * cos + c.vz * sin, v = c.vz * cos - c.vx * sin
  const gas = clamp(input.throttle || 0, -1, 1)
  const braking = clamp(input.brake || 0, 0, 1)
  const steer = clamp(input.steer || 0, -1, 1) * b.steer * (1 - .18 * c.damage)
  c.steer = approach(c.steer, steer, b.servo * dt)
  const pwm = gas * cfg.power * (gas < 0 ? .44 : 1)
  const maxSpeed = Math.max(.05, topSpeed(c))
  const rolling = .38 + .035 * Math.abs(u)
  if (c.gearBroken) c.gearPhase = (c.gearPhase + (5 + 11 * Math.abs(pwm)) * dt) % 1
  const teeth = c.gearBroken ? (c.gearPhase < .45 ? .04 : .37) : 1
  const acceleration = b.accel * cfg.motor * (1 - .22 * c.damage) * c.battery.factor * teeth
  const motor = acceleration * (pwm - u / maxSpeed) + rolling * pwm
  // Coast at neutral, stronger motor braking when the throttle is backed off or reversed.
  const thrust = pwm * u < 0 ? Math.sign(pwm) * b.accel * Math.abs(gas)
    : motor * u < 0 ? motor * (pwm === 0 ? .32 : .68) : motor
  const brake = Math.min(Math.abs(u) / dt, braking * 11 + rolling) * -Math.sign(u)
  const side = b.width * .43
  const wheel = b.wheelbase / 2
  // The suspended chassis builds load transfer more gradually. Its roll and pitch
  // springs are integrated below, separately from airborne rotation.
  const pitchLoad = b.suspension ? .55 * c.ax + .45 * c.pitch / .005 : c.ax
  const rollLoad = b.suspension ? .55 * c.az - .45 * c.roll / .008 : c.az
  const frontLoad = clamp(.5 - pitchLoad * b.cg / (G * b.wheelbase), .2, .8)
  const loadShift = clamp(Math.abs(rollLoad) * b.cg / (G * side), 0, .85)
  const split = cfg.drive === 'awd' ? .5 : cfg.drive === 'rwd' ? 0 : 1
  const peak = b.mu * cfg.grip * G
  const demand = Math.abs(Math.tan(c.steer)) * u * u / (peak * b.wheelbase)
  // On a rigid chassis at high lateral demand, both driven axles scrub simultaneously.
  // Recover grip progressively when the driver lifts or unwinds the steering.
  const overload = clamp((demand - 1) * .72, 0, 1) * Math.abs(pwm)
  c.drift += (overload - c.drift) * Math.min(1, dt * (overload > c.drift ? 19 : 9))
  const grip = peak * (1 - c.drift * (b.suspension ? .075 : .31))
  let fx = 0, fz = 0, torque = 0, slip = 0

  // Two axle contact patches in their respective wheel frames. Forces per unit mass.
  for (let front = 0; front < 2; front++) {
    const a = front ? wheel : -wheel
    const cs = front ? Math.cos(c.steer) : 1, sn = front ? Math.sin(c.steer) : 0
    const lateral = v + a * c.yawRate
    const slipV = lateral * cs - u * sn
    const speed = u * cs + lateral * sn
    const load = front ? frontLoad : 1 - frontLoad
    const fraction = front ? split : 1 - split
    const diff = !fraction || (front ? cfg.frontDiff : cfg.rearDiff)
    // During a power slide the rigid live rear axle unloads the inside wheel.
    // Without independent suspension the outside wheel cannot regain all that grip.
    const scrubLoss = !front && !diff && !b.suspension ? .27 * c.drift : 0
    const limit = grip * load * (1 - scrubLoss)
    // An open differential sends equal torque to both wheels, limited by the inside tire.
    // A spool can use both loads but resists unequal left/right rolling speeds in a turn.
    const capacity = diff ? limit * (1 - loadShift) : limit
    const requested = thrust * fraction * (1 - braking)
    const longitudinal = clamp(clamp(requested, -capacity, capacity) + load * brake, -limit, limit)
    const available = Math.sqrt(Math.max(0, limit * limit - longitudinal * longitudinal))
    const slipRatio = slipV / Math.max(Math.abs(speed), .76 * cfg.grip)
    const sideDemand = 8.8 * slipRatio * limit
    const slide = Math.max(0, Math.abs(slipRatio) - .14)
    const force = -clamp(sideDemand, -available, available) / (1 + Math.min(.28, slide * .4))
    if (!diff) {
      const scrub = clamp(c.yawRate * side * 3 / Math.max(.8, Math.abs(speed)), -.23, .23)
      torque -= scrub * available * side
    }
    const lateralForce = force * cs + longitudinal * sn
    fx += longitudinal * cs - force * sn
    fz += lateralForce
    torque += a * lateralForce
    const skid = clamp(Math.max(slide * 3, (Math.abs(requested) - capacity) / limit), 0, 1)
    if (front) c.frontSkid = skid
    else c.rearSkid = skid
    slip = Math.max(slip, skid)
  }
  c.skid = clamp(slip, 0, 1)
  c.vx += (fx * cos - fz * sin) * dt
  c.vz += (fx * sin + fz * cos) * dt
  c.yawRate += torque * dt * 12 / (b.length ** 2 + b.width ** 2)
  c.ax += (fx - c.ax) * Math.min(1, dt * 24)
  c.az += (fz - c.az) * Math.min(1, dt * 24)
  if (b.suspension) {
    c.rollRate += ((-c.az * .008 - c.roll) * 1600 - 56 * c.rollRate) * dt
    c.pitchRate += ((c.ax * .005 - c.pitch) * 2000 - 65 * c.pitchRate) * dt
    c.roll += c.rollRate * dt
    c.pitch += c.pitchRate * dt
  } else {
    c.roll = -c.az * .003
    c.pitch = c.ax * .002
  }
  // A loaded outside tire can catch when grip returns during a broadside slide.
  // Compare lateral kinetic energy to the CG lift needed to pivot over the wheel.
  const lift = Math.hypot(side, b.cg) - b.cg
  const trip = v * v * (b.suspension ? .07 : .49) > 2 * G * lift
  if (trip && c.drift > .26 && overload < .12 && -Math.sign(v) * fz > peak * .46) {
    c.y = .001
    c.vy = .9
    c.rollRate = Math.sign(v) * 17
    c.pitchRate = 0
    c.vx *= .26
    c.vz *= .26
    c.yawRate *= .4
  }
}

function flight(c, dt) {
  c.vy -= G * dt
  c.y += c.vy * dt
  c.roll += c.rollRate * dt
  c.pitch += c.pitchRate * dt
  if (c.y > 0) return
  c.y = 0
  c.flipped = Math.cos(c.roll) * Math.cos(c.pitch) < 0
  c.roll = c.flipped ? Math.PI * Math.sign(c.roll || c.pitch) : 0
  c.pitch = 0
  damage(c, -c.vy + (c.flipped ? .8 : 0))
  c.vy = c.rollRate = c.pitchRate = 0
  c.vx *= .58
  c.vz *= .58
}

function integrate(c, input, dt) {
  c.impact = Math.max(0, c.impact - dt * 3)
  if (c.y > 0) flight(c, dt)
  else if (c.flipped || c.broken || c.empty || c.offTrack || c.finished) {
    const drag = Math.max(0, 1 - dt * 9 / Math.max(c.speed, .01))
    c.vx *= drag
    c.vz *= drag
    c.yawRate *= drag
    c.skid = 0
  } else drive(c, input, dt)
  c.x += c.vx * dt
  c.z += c.vz * dt
  c.yaw += c.yawRate * dt
}

// Soft low curbs. Grazing the rail scrubs speed, hitting it hard launches the chassis.
function barrier(c, p, width) {
  const b = body(c), side = Math.sign(p.d)
  const facing = Math.sin(c.yaw - p.yaw) * side
  const reach = Math.abs(facing) * b.length / 2 + Math.abs(Math.cos(c.yaw - p.yaw)) * b.width / 2
  const overlap = Math.abs(p.d) + reach - width / 2
  if (overlap <= 0) return
  const nx = -Math.sin(p.yaw) * side, nz = Math.cos(p.yaw) * side
  const impact = c.vx * nx + c.vz * nz
  if (impact > 0) damage(c, impact)
  if (impact > (b.suspension ? 2.22 : 1.65)) {
    c.offTrack = true
    c.y = .001
    c.vy = Math.min(2.1, (b.suspension ? .46 : .57) * impact)
    c.rollRate = -side * Math.min(15, 5.9 * impact)
    c.pitchRate = clamp(-facing * impact * 1.75, -6, 6)
    c.vx *= .51
    c.vz *= .51
    c.yawRate *= .4
    return
  }
  c.x -= nx * overlap
  c.z -= nz * overlap
  c.d = p.d - side * overlap
  if (impact <= 0) return
  const scrub = 1 - Math.min(.32, .17 * impact)
  c.vx = (c.vx - 1.29 * nx * impact) * scrub
  c.vz = (c.vz - 1.29 * nz * impact) * scrub
  c.yawRate = .63 * c.yawRate - 4 * Math.sin(2 * (c.yaw - p.yaw)) * impact
}

// Three overlapping discs approximate the bumpers and sides of a 1:28 body.
// Resolve one deepest contact per pair, including angular impulse at the point of impact.
function contact(a, b) {
  if (Math.abs(a.x - b.x) > .19 || Math.abs(a.z - b.z) > .19 || Math.abs(a.y - b.y) > .048) return
  const A = body(a), B = body(b)
  const r = .5 * (A.width + B.width)
  const ax = .5 * (A.length - A.width) * Math.cos(a.yaw)
  const az = .5 * (A.length - A.width) * Math.sin(a.yaw)
  const bx = .5 * (B.length - B.width) * Math.cos(b.yaw)
  const bz = .5 * (B.length - B.width) * Math.sin(b.yaw)
  let best = r * r, iBest = 0, jBest = 0, nx = 0, nz = 0
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const x = b.x + j * bx - a.x - i * ax, z = b.z + j * bz - a.z - i * az
    const dd = x * x + z * z
    if (dd < best) { best = dd; iBest = i; jBest = j; nx = x; nz = z }
  }
  if (best >= r * r) return
  const dist = Math.sqrt(best)
  nx = dist ? nx / dist : 1
  nz = dist ? nz / dist : 0
  const invA = 1 / A.mass, invB = 1 / B.mass
  const separation = (r - dist) / (invA + invB)
  a.x -= nx * separation * invA
  a.z -= nz * separation * invA
  b.x += nx * separation * invB
  b.z += nz * separation * invB
  const armA = (ax * nz - az * nx) * iBest
  const armB = (bx * nz - bz * nx) * jBest
  const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz + armA * a.yawRate - armB * b.yawRate
  if (closing <= 0) return
  const invIA = 12 * invA / (A.length ** 2 + A.width ** 2)
  const invIB = 12 * invB / (B.length ** 2 + B.width ** 2)
  const impulse = 1.24 * closing / (invA + invB + invIA * armA * armA + invIB * armB * armB)
  a.vx -= nx * impulse * invA
  a.vz -= nz * impulse * invA
  a.yawRate -= armA * impulse * invIA
  b.vx += nx * impulse * invB
  b.vz += nz * impulse * invB
  b.yawRate += armB * impulse * invIB
  damage(a, impulse * invA)
  damage(b, impulse * invB)
}

function timing(race, c, dt) {
  const t = race.track
  const p = t.nearest(c.x, c.z, c.s)
  const delta = signed(p.s - c.s, t.length)
  // Jumping to another branch never skips the course. Reverse driving subtracts distance.
  if (Math.abs(delta) > .18 + 3 * c.speed * dt) {
    c.offTrack = true
    return
  }
  c.d = p.d
  barrier(c, p, t.width)
  if (c.offTrack) return
  c.s = p.s
  c.progress += delta
  const target = (c.laps.length + 1) * t.length
  if (c.progress >= target && delta > 0) {
    const time = race.time - dt * (c.progress - target) / delta
    c.laps.push(time - c.lapStart)
    c.lapStart = time
    if (race.laps > 0 && c.laps.length >= race.laps) {
      c.finished = true
      c.finishTime = time
      c.progress = target
    }
  }
}

// Pure pursuit with a speed envelope from the curvature and the distance to each bend.
// The driver can see the course, but can only interact via the same controls as a human.
function pilot(race, c, dt) {
  const track = race.track, cfg = c.config, b = body(c)
  const remaining = race.laps * track.length - c.progress
  if (!c.y && (c.broken || c.empty || (c.gearBroken && (!race.laps || remaining > 4)))) {
    pit(race, c)
    return c.command
  }
  const here = track.sample(c.s)
  const angle = Math.abs(signed(here.yaw - c.yaw))
  const trapped = c.offTrack || c.flipped || c.speed < .12 || angle > 1.6
  c.stuck = trapped ? c.stuck + dt : 0
  if (c.stuck > .95 && !c.y) {
    recover(race, c)
    return c.command
  }
  c.think -= dt
  if (c.think > 0) return c.command
  const level = cfg.ai
  const reaction = [0, .067, .042, .025][level]
  c.think += reaction
  const grip = b.mu * cfg.grip * G
  const max = topSpeed(c) * cfg.power
  // The wide championship circuit permits faster lines and later braking.
  // Only change the pilot's commands. The chassis has the same limits as a human's.
  const arenaPro = track.id === 'arena' && level === 3
  const corner = grip * (arenaPro ? .86 : [0, .21, .34, .55][level])
  const decel = grip * (arenaPro ? .70 : [0, .24, .35, .49][level])
  let speed = arenaPro ? max * .97 : Math.min([0, 1.18, 1.8, 3.2][level], max * .97)
  const horizon = c.speed * .22 + c.speed ** 2 / (2 * decel) + .23
  for (let ahead = 0; ahead < horizon; ahead += .105) {
    const curvature = Math.abs(track.sample(c.s + ahead).k)
    const room = Math.max(0, ahead - c.speed * (reaction + .047))
    if (curvature > .01) speed = Math.min(speed, Math.sqrt(corner / curvature + 2 * decel * room))
  }
  const laneLimit = Math.min(.17, track.width / 2 - .106)
  const side = c.index % 2 ? 1 : -1
  let lane = side * .022 + .032 * (3 - level) * Math.sin(c.s * 2 + c.index)
  let clear = arenaPro ? 1 : 0
  let near = .34 + c.speed * .25
  for (const r of race.cars) {
    if (r === c || r.finished || r.offTrack || r.repair > 0) continue
    const gap = signed(r.s - c.s, track.length)
    if (arenaPro) clear = Math.min(clear, clamp((Math.abs(gap) - .5) / 1.6, 0, 1))
    if (gap < -.16 || gap > near) continue
    near = gap
    const pass = Math.abs(c.d - r.d) > .055 ? Math.sign(c.d - r.d) : Math.abs(r.d) > .02 ? -Math.sign(r.d) : side
    lane = clamp(r.d + pass * .164, -laneLimit, laneLimit)
    if (gap > 0 && Math.abs(r.d - c.d) < .1) {
      speed = Math.min(speed, Math.max(.44, r.speed + (gap - .21) * 3))
    }
  }
  c.lane = approach(c.lane, lane, reaction * .45)
  const look = clamp(.14 + (.155 + .045 * clear) * c.speed, .18, arenaPro ? .98 : .62)
  const p = track.sample(c.s + look)
  let offset = c.lane
  if (arenaPro) {
    // Steer toward the inside of a wide turn, then unwind as the track straightens.
    // Ease off the apex line in traffic to leave room for a pass.
    const bend = signed(track.sample(p.s + .6).yaw - track.sample(p.s - .6).yaw)
    offset += clear * clamp((max - 2.7) * .08, 0, .14 * track.width) * clamp(bend, -1, 1)
  }
  const dx = p.x - Math.sin(p.yaw) * offset - c.x
  const dz = p.z + Math.cos(p.yaw) * offset - c.z
  const curvature = 2 * (dz * Math.cos(c.yaw) - dx * Math.sin(c.yaw)) / Math.max(.01, dx * dx + dz * dz)
  const spools = Number(!cfg.frontDiff && cfg.drive !== 'rwd') + Number(!cfg.rearDiff && cfg.drive !== 'fwd')
  const steering = Math.atan(curvature * b.wheelbase * (1 + .07 * spools))
  if (angle > .55) speed = Math.min(speed, .9)
  const error = speed - c.u
  c.command.steer = clamp(steering / b.steer, -1, 1)
  c.command.throttle = clamp(speed / max + error * .91 + .04, 0, 1)
  c.command.brake = clamp(-error * 1.2 - .05, 0, .85)
  return c.command
}

const neutral = {}
function tick(race, inputs, dt) {
  race.time += dt
  const cars = race.cars
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i]
    const input = c.config.ai && !c.finished && !c.repair
      ? pilot(race, c, dt) : inputs[i] || neutral
    if (input.pit && !c.pitHeld) pit(race, c)
    else if (input.reset && !c.resetHeld) recover(race, c)
    c.pitHeld = !!input.pit
    c.resetHeld = !!input.reset
    looseBody(c.shell, dt)
    const stopped = c.repair || c.offTrack || c.broken || c.flipped || c.finished
    stepBattery(c, stopped ? neutral : input, dt)
    if (c.repair > 0) {
      c.repair = Math.max(0, c.repair - dt)
      if (c.inPit && c.repair === 0) {
        c.inPit = c.broken = c.gearBroken = false
        c.damage = c.gearPhase = 0
        c.shell = null
        initBattery(c, 1)
      }
      continue
    }
    integrate(c, input, dt)
  }
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i]
    if (c.finished || c.repair || c.offTrack || c.y > 0 || c.flipped) continue
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j]
      if (!b.finished && !b.repair && !b.offTrack && !b.flipped && !b.y) contact(c, b)
    }
    timing(race, c, dt)
  }
  for (const c of cars) {
    c.speed = Math.hypot(c.vx, c.vz)
    c.u = c.vx * Math.cos(c.yaw) + c.vz * Math.sin(c.yaw)
  }
}

export function stepRace(race, inputs = [], dt = 1 / 120) {
  if (!(dt > 0 && Number.isFinite(dt))) return
  const steps = Math.ceil(dt * 120)
  const h = dt / steps
  for (let i = 0; i < steps; i++) {
    // Limit bumper motion per collision check to less than a contact disc radius.
    let parts = 1
    if (race.cars.length > 1) {
      for (const c of race.cars) {
        if (c.finished || c.offTrack || c.repair) continue
        const travel = (Math.sqrt(c.vx ** 2 + c.vz ** 2) + .084 * Math.abs(c.yawRate)) * h
        parts = Math.max(parts, Math.min(8, Math.ceil(travel / .028)))
      }
    }
    for (let j = 0; j < parts; j++) tick(race, inputs, h / parts)
  }
}
