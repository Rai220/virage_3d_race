// SI units. Wheel order FL, FR, RL, RR. +x forward, +z right, clockwise yaw.
// fx, fy and slipAngle are expressed in each steered tire's rolling/lateral frame.
import {gearSlip} from './damage.js'
const G = 9.81
const { abs, sign, min, max, sin, cos, atan, tan, sqrt } = Math
const clamp = (v, lo, hi) => min(hi, max(lo, v))
const limit = (v, bound) => clamp(v, -bound, bound)

export function newWheels() {
  return Array.from({ length: 4 }, () => ({
    angle: 0, spin: 0, omega: 0, load: 0, height: 0, travel: 0, skid: 0,
    fx: 0, fy: 0, slipAngle: 0, slipRatio: 0,
    x: 0, z: 0, cos: 1, sin: 0, along: 0, across: 0, cap: 0, stiffness: 0,
    driveForce: 0, treadSpeed: 0, axleK: 0, axleCap: 0, axleSpeed: 0,
  }))
}

// Decompose the four road samples into heave, pitch, roll and diagonal twist.
// The rigid model has only tire / chassis flex. Independent springs allow
// greater articulation and transfer cornering loads less abruptly.
function suspension(c, b, dt) {
  const w = c.wheels
  const fl = w[0].height, fr = w[1].height, rl = w[2].height, rr = w[3].height
  const avg = (fl + fr + rl + rr) * .25
  const pitch = (fl + fr - rl - rr) / (2 * b.wheelbase)
  const roll = (fl + rl - fr - rr) / (2 * b.track)
  const warp = (fl + rr - fr - rl) * .25
  const sprung = b.suspension
  const pitchGain = sprung ? .005 : .002
  const rollGain = sprung ? .008 : .003
  const vertical = (avg - c.heave) * (sprung ? 2500 : 8100) - (sprung ? 70 : 133) * c.heaveRate
  c.heaveRate += vertical * dt
  c.heave += c.heaveRate * dt
  c.rollRate += ((roll - c.az * rollGain - c.roll) * (sprung ? 1600 : 6400) -
    (sprung ? 56 : 117) * c.rollRate) * dt
  c.pitchRate += ((pitch + c.ax * pitchGain - c.pitch) * (sprung ? 2000 : 7200) -
    (sprung ? 65 : 125) * c.pitchRate) * dt
  c.roll += c.rollRate * dt
  c.pitch += c.pitchRate * dt

  const ax = .55 * c.ax + .45 * (c.pitch - pitch) / pitchGain
  const az = .55 * c.az - .45 * (c.roll - roll) / rollGain
  const front = clamp(.5 - ax * b.cg / (G * b.wheelbase), .1, .9)
  const left = clamp(.5 + az * b.cg / (G * b.track), .02, .98)
  const diagonal = warp * (sprung ? 44 : 125)
  let sum = 0
  for (let i = 0; i < 4; i++) {
    const tire = w[i]
    tire.x = (i < 2 ? .5 : -.5) * b.wheelbase
    tire.z = (i % 2 ? .5 : -.5) * b.track
    tire.travel = limit(tire.height - c.heave - tire.x * c.pitch + tire.z * c.roll, sprung ? .005 : .0018)
    tire.load = max(0, (i < 2 ? front : 1 - front) * (i % 2 ? 1 - left : left)
      + (i === 0 || i === 3 ? diagonal : -diagonal))
    sum += tire.load
  }
  const weight = b.mass * clamp(G + vertical, 0, 2.5 * G)
  for (let i = 0; i < 4; i++) w[i].load *= weight / sum
}

// Quasi-static tire compliance. A locked axle imposes a common tread speed.
// An open diff imposes equal torque, so its usable force is set by the
// lighter wheel. The carrier speed is the mean of the two wheel speeds.
// Solve these constraints algebraically to avoid a stiff wheel-inertia ODE.
function axle(left, right, open) {
  const l = left.stiffness, r = right.stiffness
  const share = l / max(1e-8, l + r)
  left.axleK = open ? 4 * share * r : l + r
  left.axleCap = open ? 2 * min(left.cap, right.cap) : left.cap + right.cap
  left.axleSpeed = open ? (left.along + right.along) * .5 : share * left.along + (1 - share) * right.along
}

// Split the force between two contacts sharing an angular velocity.
// If one tire saturates the remainder is carried by the other.
function split(force, kl, kr, vl, vr, capL, capR) {
  const f = (force + kr * (vr - vl)) * kl / max(1e-8, kl + kr)
  return clamp(f, max(-capL, force - capR), min(capL, force + capR))
}

function transmit(l, r, torque, driven, open, shaft) {
  if (!driven) {
    l.driveForce = r.driveForce = 0
    l.treadSpeed = l.along
    r.treadSpeed = r.along
  } else if (open) {
    l.driveForce = r.driveForce = torque * .5
    // Both wheels can spin under excess torque. Bias that spin towards the
    // unloaded tire while preserving the exact mean speed of the differential.
    const vl = l.along + l.driveForce / max(.001, l.stiffness)
    const vr = r.along + r.driveForce / max(.001, r.stiffness)
    const bias = limit(3 * (r.load - l.load) / max(.001, l.load + r.load), 1)
    const delta = (vl - vr) * .5 + bias * (shaft - (vl + vr) * .5)
    l.treadSpeed = shaft + delta
    r.treadSpeed = shaft - delta
  } else {
    l.driveForce = split(torque, l.stiffness, r.stiffness, l.along, r.along, l.cap, r.cap)
    r.driveForce = torque - l.driveForce
    l.treadSpeed = r.treadSpeed = shaft
  }
}

function transmission(c, request, freeSpeed) {
  const { drive, frontDiff, rearDiff } = c.config
  const w = c.wheels, f = w[0], r = w[2]
  axle(f, w[1], frontDiff)
  axle(r, w[3], rearDiff)
  const front = drive !== 'rwd', rear = drive !== 'fwd'
  const cap = (front ? f.axleCap : 0) + (rear ? r.axleCap : 0)
  const force = limit(request, cap)
  const ff = !front ? 0 : !rear ? force : split(force, f.axleK, r.axleK, f.axleSpeed, r.axleSpeed,
    f.axleCap, r.axleCap)
  const fr = force - ff
  const carrier = !front || (rear && abs(ff) >= f.axleCap - 1e-7) ? r : f
  const speed = carrier.axleSpeed + (carrier === f ? ff : fr) / max(.001, carrier.axleK)
  const spin = clamp((abs(request) - cap) / max(.01, abs(request)), 0, 1)
  const shaft = speed + spin * (freeSpeed - speed)
  transmit(f, w[1], ff, front, frontDiff, shaft)
  transmit(r, w[3], fr, rear, rearDiff, shaft)
}

// Optional steering gyro. Only oppose rotation in excess of the driver's
// intended turn, never add steering to compensate for understeer. The
// correction goes through the servo and tires like the driver's command.
function gyro(c, b, steer, u) {
  if (!c.config.esp || u <= .45) return steer
  const desired = min(abs(tan(steer)) * u / b.wheelbase, b.mu * c.config.grip * G / u)
  const excess = max(0, abs(c.yawRate) - (steer * c.yawRate > 0 ? desired : 0) - .15)
  const gain = c.config.esp * min(1, (u - .45) / .8)
  return limit(steer - sign(c.yawRate) * gain * min(.34, .065 * excess), b.steer)
}

export function driveWheels(c, input, dt, b, maxSpeed) {
  const cfg = c.config, w = c.wheels, {toe, bent} = c.harm
  const co = cos(c.yaw), si = sin(c.yaw)
  const u = c.vx * co + c.vz * si, v = c.vz * co - c.vx * si
  const gas = limit(input.throttle || 0, 1)
  const braking = clamp(input.brake || 0, 0, 1)
  const steer = gyro(c, b, limit(input.steer || 0, 1) * b.steer, u) * (1 - .18 * max(bent[0], bent[1]))
  c.steer += limit(steer - c.steer, b.servo * dt)

  // Brush motor: first-order ESC response and back EMF. Brake overrides drive.
  const target = gas * cfg.power * (gas < 0 ? .44 : 1)
  c.duty += (target - c.duty) * (1 - Math.exp(-dt / (abs(target) > abs(c.duty) ? .009 : .005)))
  const pwm = abs(c.duty) < 1e-5 ? 0 : c.duty
  const rolling = .38 + .035 * abs(u)
  // Worn teeth skip under load, now and then at first and all the time in the
  // end. Gentle throttle keeps them meshed for longer.
  const slip = gearSlip(c), load = min(1, abs(pwm - u / max(.05, maxSpeed)))
  const skip = c.gearBroken ? 1 : slip * (.3 + .7 * load)
  if (slip) c.gearPhase = (c.gearPhase + (5 + 11 * abs(pwm)) * dt) % 1
  const teeth = c.gearPhase < .45 * skip ? 1 - .96 * skip : 1 - .63 * skip
  const acceleration = b.accel * cfg.motor * c.battery.factor * teeth
  const motor = acceleration * (pwm - u / max(.05, maxSpeed)) + rolling * pwm
  // The K989's 2S motor pulls much harder from rest, but lifting the
  // throttle allows the shaft to coast. Active braking stays separate.
  const drag = pwm === 0 ? b.coast : b.lift
  const thrust = pwm * u < 0 ? sign(pwm) * b.accel * abs(gas)
    : motor * u < 0 ? motor * drag : motor
  suspension(c, b, dt)

  const peak = b.mu * cfg.grip * G
  const tangent = tan(c.steer)
  const demand = abs(tangent) * u * u / (peak * b.wheelbase)
  const overload = clamp((demand - 1) * .72, 0, 1) * abs(pwm) * (1 - braking)
  c.drift += (overload - c.drift) * min(1, dt * (overload > c.drift ? 19 : 9))
  const mu = b.mu * cfg.grip * (1 - c.drift * (b.suspension ? .075 : .31))
  const nominalLoad = .25 * b.mass * G
  // On the K989's rubber tires an overloaded contact gains less grip per
  // newton. The resultant cornering force acts slightly aft of the hub,
  // adding a self-aligning moment even with the optional gyro disabled.
  const trail = b.trail * sign(u)
  for (let i = 0; i < 4; i++) {
    const t = w[i]
    // Ackermann geometry about the rear axle. The inside wheel turns more.
    // A crash can leave any wheel pointing slightly aside.
    t.angle = (i < 2 ? atan(tangent / (1 - tangent * t.z / b.wheelbase)) : 0) + toe[i]
    t.cos = cos(t.angle)
    t.sin = sin(t.angle)
    const forward = u - t.z * c.yawRate, lateral = v + t.x * c.yawRate
    t.along = forward * t.cos + lateral * t.sin
    t.across = lateral * t.cos - forward * t.sin
    // Less grip on a driven rigid rear axle during a sustained power slide.
    const loss = i >= 2 && cfg.drive !== 'fwd' && !cfg.rearDiff && !b.suspension ? .27 * c.drift : 0
    const compression = b.loadLoss * clamp(t.load / nominalLoad - 1, 0, 1)
    t.cap = t.load * mu * (1 - loss - compression) * (1 - .2 * bent[i])
    t.stiffness = 3 * t.cap / max(.8, abs(t.along))
  }
  // The ESC also brakes through the motor shaft. The coasting axle of a 2WD
  // model only sees tire and bearing drag. Do not brake through zero speed.
  const drags = rolling * (1 + 2 * (bent[0] + bent[1] + bent[2] + bent[3]))
  const brake = sign(u) * min(max(0, abs(u) / dt - drags), 11 * braking)
  transmission(c, b.mass * (thrust * (1 - braking) - brake), pwm * maxSpeed * (1 - braking))

  let fx = 0, fz = 0, moment = 0
  for (let i = 0; i < 4; i++) {
    const t = w[i]
    // A bent axle rubs and holds its corner of the car back.
    const stop = sign(t.along) * min(abs(t.along) / dt, rolling * (1 + 8 * bent[i])) * t.load / G
    t.fx = limit(t.driveForce - stop, t.cap)
    // Combined slip, with a smooth drop from peak grip to sliding friction.
    const available = sqrt(max(0, t.cap * t.cap - t.fx * t.fx))
    const ratio = t.across / max(abs(t.along), .76 * cfg.grip)
    t.slipAngle = atan(ratio)
    const slide = max(0, abs(ratio) - .14)
    t.fy = -limit(8.8 * ratio * t.cap, available) / (1 + min(.28, slide * .4))
    const x = t.fx * t.cos - t.fy * t.sin, z = t.fy * t.cos + t.fx * t.sin
    fx += x
    fz += z
    moment += t.x * z - t.z * x - trail * t.fy

    t.omega = t.treadSpeed / b.radius
    t.spin += t.omega * dt
    t.slipRatio = (t.treadSpeed - t.along) / max(.8, abs(t.along))
    t.skid = t.load > .001 ? clamp(max(slide * 3, (abs(t.slipRatio) - .28) * 3), 0, 1) : 0
  }
  c.frontSkid = max(w[0].skid, w[1].skid)
  c.rearSkid = max(w[2].skid, w[3].skid)
  c.skid = max(c.frontSkid, c.rearSkid)
  c.vx += (fx * co - fz * si) / b.mass * dt
  c.vz += (fx * si + fz * co) / b.mass * dt
  c.yawRate += moment * dt * 12 / (b.mass * (b.length ** 2 + b.width ** 2))
  c.ax += (fx / b.mass - c.ax) * min(1, dt * 24)
  c.az += (fz / b.mass - c.az) * min(1, dt * 24)

  // Compare lateral kinetic energy with the potential energy of lifting the CG
  // over the outer wheels when the tires catch after a broadside slide.
  const lift = Math.hypot(b.track / 2, b.cg) - b.cg
  if (v * v * (b.suspension ? .07 : .49) > 2 * G * lift &&
      c.drift > .26 && overload < .12 && -sign(v) * fz > peak * b.mass * .46) {
    c.y = .001
    c.vy = .9
    c.rollRate = sign(v) * 17
    c.pitchRate = 0
    c.vx *= .26
    c.vz *= .26
    c.yawRate *= .4
  }
}
