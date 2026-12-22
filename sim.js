// SI units. Plan view +x,+z, clockwise yaw. Both pedals and servo take normalized RC signals.
// LD2801 / K989 dimensions, club speed limits. Tire, motor response, CG and impact coefficients
// are model parameters, not measurements of a particular chassis.
import {initBattery, stepBattery, packs, ratedSpeed} from './battery.js'
import {carContact, contact, railContact} from './impacts.js'
import {gearSlip, grind, intact, landing, overall, pace, pull, repairTime, shellLoose, strike, wheelBroken} from './damage.js'
import {newWheels, driveWheels} from './dynamics.js'

export const specs = {
  ldrc:   { length: .168, width: .082, height: .057, wheelbase: .1024, maxSpeed: packs.ldrc.speed,
            track: .070, radius: .0125, trail: 0, loadLoss: 0, coast: .32, lift: .68,
            mass: .15, mu: .88, cg: .021, accel: 3.7, steer: .48, servo: 7.5, suspension: false },
  wltoys: { length: .165, width: .080, height: .058, wheelbase: .098, maxSpeed: packs.wltoys.speed,
            track: .070, radius: .0125, trail: .002, loadLoss: .08, coast: .22, lift: .42,
            mass: .2, mu: 1.03, cg: .018, accel: 12.6, steer: .38, servo: 5.7, suspension: true },
}
const G = 9.81, TAU = 2 * Math.PI, AMBIENT = 22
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
    esp: model === 'wltoys' && Number.isFinite(cfg.esp) ? clamp(cfg.esp, 0, 1) : 0,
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
      wheels: newWheels(), duty: 0, heave: 0, heaveRate: 0, braking: 0, reverse: false,
      motorTemp: AMBIENT, thermal: 1,
      air: null, y: 0, vy: 0, roll: 0, pitch: 0, rollRate: 0, pitchRate: 0,
      impact: 0, harm: intact(), damage: 0, flipped: false, broken: false, offTrack: false,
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
  c.air = null
  c.wheels = newWheels()
  c.heave = c.heaveRate = c.duty = c.braking = 0
  c.reverse = false
  c.vx = c.vz = c.speed = c.u = c.yawRate = c.steer = c.ax = c.az = c.skid = 0
  c.y = c.vy = c.roll = c.pitch = c.rollRate = c.pitchRate = 0
  c.impact = c.drift = c.frontSkid = c.rearSkid = c.stuck = c.think = c.lane = c.d = 0
  c.flipped = c.offTrack = false
}

// The carpet consists of half-metre tiles. Sample in world coordinates so
// that the same line always excites the same wheel at any simulation rate.
function jointHeight(x) {
  const r = x * 2
  const d = Math.abs(r - Math.round(r))
  return d < .044 ? .0005 * (1 - d / .044) ** 2 : 0
}

function sampleSurface(c, track) {
  const b = body(c), p = track.sample(c.s)
  const co = Math.cos(c.yaw), si = Math.sin(c.yaw)
  const ct = Math.cos(c.yaw - p.yaw), st = Math.sin(c.yaw - p.yaw)
  const rail = track.boundary?.(c.x,c.z)
  const unit = track.rails ? track.scale : 1
  for (let i = 0; i < 4; i++) {
    const f = (i < 2 ? .5 : -.5) * b.wheelbase, r = (i % 2 ? .5 : -.5) * b.track
    const x = c.x + co*f - si*r, z = c.z + si*f + co*r
    const d = c.d + st*f + ct*r - .5*p.k*(ct*f - st*r)**2
    // A low beveled lip just inside the rail. The kerb is separate from the wall.
    const gap = track.rails ? rail ? rail.clearance-(x-c.x)*rail.nx-(z-c.z)*rail.nz : 1 : track.width/2-Math.abs(d)
    const edge = clamp(1 - gap/.027, 0, 1)
    c.wheels[i].height = jointHeight(x/unit) + jointHeight(z/unit) + .0035*edge
  }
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
  c.repair = repairTime(c.harm, !!c.shell)
  return true
}

function looseBody(s, dt) {
  if (!s || s.stopped) return
  s.x += s.vx * dt
  s.z += s.vz * dt
  s.yaw += s.spin * dt
  if (s.y > 0) {
    s.y = Math.max(0, s.y + (s.vy - .5 * G * dt) * dt)
    s.vy -= G * dt
    s.roll += s.spin * dt * 1.4
    s.pitch += s.spin * dt * .5
    if (s.y === 0) {
      s.vx *= .48
      s.vz *= .48
      s.spin *= .58
      if (s.vy < -.55) {
        s.y = .0001
        s.vy *= -.21
      }
    }
  } else {
    // A light cover skips once on the carpet, then slides and settles.
    const drag = Math.max(0, 1 - 6.6 * dt / Math.max(.001, Math.hypot(s.vx,s.vz)))
    s.vx *= drag
    s.vz *= drag
    s.spin = approach(s.spin,0,36*dt)
    s.roll = approach(s.roll,Math.round(s.roll/Math.PI)*Math.PI,13*dt)
    s.pitch = approach(s.pitch,0,13*dt)
    s.stopped = !s.spin && !s.pitch && !s.vx && !s.vz && Math.abs(Math.sin(s.roll)) < 1e-5
  }
}

// Bookkeeping after any blow: what has come off or stopped working.
function settleDamage(c, speed) {
  c.impact = Math.max(c.impact, Math.min(1, speed / 2))
  if (!c.shell && shellLoose(c.harm, speed)) {
    c.shell = { x:c.x, z:c.z, y:c.y+.018, yaw:c.yaw, roll:c.roll, pitch:c.pitch,
      vx:c.vx*.46, vz:c.vz*.46, vy:Math.min(1.8,.64+speed*.26), spin:c.yawRate < 0 ? -8 : 8 }
    c.harm.clips = 1
  }
  if (c.harm.gears >= 1) c.gearBroken = true
  if (wheelBroken(c.harm)) c.broken = true
  c.damage = overall(c.harm, !!c.shell)
}

// The point and the direction of the blow are in world axes, from the centre
// of the car. A car that goes over the rail has given only a part of its
// energy to the bumper.
function crash(c, speed, x, z, nx, nz) {
  const co = Math.cos(c.yaw), si = Math.sin(c.yaw)
  strike(c.harm, body(c), {
    speed: c.y > 0 ? .75 * speed : speed, x: co*x + si*z, z: co*z - si*x,
    fx: co*nx + si*nz, fz: co*nz - si*nx, drive: Math.abs(c.duty), bare: !!c.shell,
  })
  settleDamage(c, speed)
}

// A stripped drive skips teeth under load. It can still crawl over a nearby finish line.
function topSpeed(c) {
  const max = ratedSpeed(c.config) * c.battery.factor
  return c.gearBroken ? Math.min(.84, max * .32) : max * (1 - .3 * gearSlip(c))
}

// Integrate one rotation about the horizontal launch axis. Independent Euler
// increments can incorrectly land a car upright after an oblique half-turn.
function flight(c, dt) {
  if (!c.air) {
    const rate = Math.hypot(c.rollRate, c.pitchRate) || 1
    c.air = {rx:c.rollRate/rate, rz:c.pitchRate/rate, rate, phase:0,
      roll:c.roll, pitch:c.pitch, heading:c.yaw, settling:false}
    c.heave = c.heaveRate = 0
  }
  const a = c.air
  c.y += (c.vy - G * dt * .5) * dt
  c.vy -= G * dt
  if (a.settling) {
    c.pitch = approach(c.pitch,0,dt*12)
    c.roll = approach(c.roll,a.rest,dt*12)
    if (c.y > 0) return
    c.y = c.vy = c.rollRate = c.pitchRate = c.pitch = 0
    c.roll = a.rest
    c.air = null
    return
  }
  a.phase += a.rate * dt
  const sn = Math.sin(a.phase), cs = Math.cos(a.phase)
  const dx = cs + a.rx*a.rx*(1-cs), dz = a.rx*a.rz*(1-cs)
  c.yaw = a.heading + Math.atan2(dz, dx)
  a.heading += c.yawRate * dt
  c.pitch = a.pitch + Math.asin(clamp(a.rz*sn,-1,1))
  c.roll = a.roll + Math.atan2(a.rx*sn,cs)
  if (c.y > 0) return
  c.flipped = Math.cos(c.roll) * Math.cos(c.pitch) < 0
  a.rest = c.flipped ? Math.PI * Math.sign(c.roll || c.pitch || 1) : 0
  c.y = .0001
  landing(c.harm, body(c), {speed:-c.vy, roll:c.roll, pitch:c.pitch, upturned:c.flipped, bare:!!c.shell})
  settleDamage(c, -c.vy + (c.flipped ? .8 : 0))
  c.vy *= -(body(c).suspension && !c.flipped ? .22 : .14)
  c.vx *= .58
  c.vz *= .58
  c.yawRate *= .52
  a.settling = true
}

function freeWheels(c,dt){
  const airborne=c.y>0
  for(const w of c.wheels){
    w.skid=w.fx=w.fy=w.driveForce=0
    w.load=airborne||c.flipped?0:body(c).mass*G/4
    w.omega*=Math.exp(-(airborne?3:16)*dt)
    w.spin+=w.omega*dt
    w.travel=approach(w.travel,airborne&&body(c).suspension?-.002:0,.04*dt)
  }
  c.skid=c.frontSkid=c.rearSkid=0
}

function integrate(c, input, dt) {
  c.impact = Math.max(0, c.impact - dt * 3)
  if (c.y > 0) {flight(c,dt);freeWheels(c,dt)}
  else if (c.flipped || c.broken || c.empty || c.offTrack || c.finished) {
    const drag = Math.max(0, 1 - dt * 9 / Math.max(c.speed, .01))
    c.vx *= drag
    c.vz *= drag
    c.yawRate *= drag
    freeWheels(c,dt)
    const wreck = c.flipped ? -1 : c.harm.bent.indexOf(1)
    if (wreck >= 0) {
      // The corner without its wheel rests on the carpet.
      c.roll = approach(c.roll, wreck % 2 ? .07 : -.07, dt)
      c.pitch = approach(c.pitch, wreck < 2 ? -.045 : .045, dt)
    }
  } else {
    const max = topSpeed(c)
    driveWheels(c, input, dt, body(c), max)
    // Worn teeth go on wearing while the motor pulls.
    if (!c.gearBroken && grind(c.harm, Math.min(1, Math.abs(c.duty - c.u / max)), dt)) settleDamage(c, 0)
  }
  c.x += c.vx * dt
  c.z += c.vz * dt
  if (!c.air || c.air.settling) c.yaw += c.yawRate * dt
}

function collide(a, b) {
  const A = body(a), B = body(b)
  const impulse = carContact(a, A, b, B)
  if (impulse > 0) {
    const {ax, az, bx, bz, nx, nz} = contact
    crash(a, impulse / A.mass, ax, az, -nx, -nz)
    crash(b, impulse / B.mass, bx, bz, nx, nz)
  }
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
  let hit=0
  if(t.boundary){
    const wall=t.boundary(c.x,c.z)
    if(wall){
      // Solve against the actual barrier. Restore d in the reference-line
      // frame afterwards, for progress, steering and overtaking.
      const x=c.x,z=c.z
      hit=railContact(c,body(c),{yaw:Math.atan2(-wall.nx,wall.nz),d:t.width/2-wall.clearance},t.width)
      c.d=p.d+(c.z-z)*Math.cos(p.yaw)-(c.x-x)*Math.sin(p.yaw)
    }
  }else hit=railContact(c,body(c),p,t.width)
  if (hit > 0) crash(c, hit, contact.ax, contact.az, -contact.nx, -contact.nz)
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

// A bot stops for repairs only if limping on would cost it more time.
function needsPit(race, c) {
  if (c.broken || c.empty) return true
  const remaining = race.laps ? race.laps * race.track.length - c.progress : Infinity
  if (c.gearBroken) return remaining > 4
  const left = remaining / Math.max(.5, c.progress / race.time)
  return c.damage > .15 && left * (1 / pace(c) - 1) > repairTime(c.harm, !!c.shell) + 2
}

// Pure pursuit with a speed envelope from the curvature and the distance to each bend.
// The driver can see the course, but can only interact via the same controls as a human.
function pilot(race, c, dt) {
  const track = race.track, cfg = c.config, b = body(c)
  if (!c.y && needsPit(race, c)) {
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
  const club = track.id === 'virage' && cfg.model === 'ldrc'
  // Rear-only motor braking unloads the driven wheels. Start braking earlier
  // to avoid saturating rear grip while turning into a fast hairpin.
  const rearBrake = cfg.drive === 'rwd' && b.suspension
  const corner = grip * (arenaPro ? (rearBrake ? .74 : .86) :
    club ? [0, .235, .385, .55][level] : [0, .21, .34, .55][level])
  // At the end of a high-speed straight leave more tire force for turn-in.
  const brakingGrip = rearBrake ? .40 : clamp(.70 - .08 * (max - 5), .55, .70)
  const decel = grip * (arenaPro ? brakingGrip : [0, .24, .35, .49][level])
  let speed = arenaPro ? max * .97 : Math.min(club ? [0, 1.18, 1.6, 1.8][level] : [0, 1.18, 1.8, 3.2][level], max * .97)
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
  const look = clamp(.14 + (club ? .19 : .155 + .045 * clear) * c.speed, .18, arenaPro ? .98 : .62)
  const p = track.sample(c.s + look)
  let offset = c.lane
  // Shorter line through the club's paired hairpins, as on the recorded laps.
  if (club && near > .55) {
    const bend = signed(track.sample(p.s + .4).yaw - track.sample(p.s - .4).yaw)
    offset += .016 * level * clamp(bend, -1, 1)
  }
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
  // Hold against a bent steering rod, as a person does.
  c.command.steer = clamp((steering - pull(c.harm)) / b.steer, -1, 1)
  c.command.throttle = clamp(speed / max + error * .91 + .04, 0, 1)
  c.command.brake = clamp(-error * 1.2 - .05, 0, .85)
  return c.command
}

// First-order lumped motor temperature. Estimated loss at sustained full
// throttle: 3 W for the 2S car, 1.2 W for the 1S car. C = 10 J/K, R = 25 K/W.
// Both figures and the fade curve are simulation parameters, not sensor data.
function motorHeat(c, input, dt) {
  const {pack} = c.battery
  const gas = clamp(input.throttle || 0, -1, 1)
  const duty = c.empty ? 0 : Math.abs(gas) * c.config.power * (gas < 0 ? .44 : 1)
    * (1 - clamp(input.brake || 0, 0, 1))
  // Empirical loss curve: sustained high demand plus a copper-loss term
  // from the actual pack current. Cap the latter since the pack also powers
  // the servo and the pack model includes large transient starting currents.
  const amps = clamp((c.current - pack.idle) / (pack.run * c.config.motor), 0, 1.06 * duty)
  const watts = (pack.cells === 2 ? 3 : 1.2) * (.6 * duty ** 3 + .4 * amps ** 2)
  c.motorTemp += (AMBIENT + watts * 25 - c.motorTemp) * -Math.expm1(-dt / 250)
  const hot = pack.cells === 2 ? clamp((c.motorTemp - 80) / 12, 0, 1) : 0
  c.thermal = 1 - .4 * hot * hot * (3 - 2 * hot)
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
    c.braking = stopped ? 0 : clamp(Math.max(input.brake || 0,
      c.u * (input.throttle || 0) < -.02 ? Math.abs(input.throttle) : 0), 0, 1)
    c.reverse = !stopped && c.u < -.045
    if (!stopped && !c.y && race.track.points) sampleSurface(c, race.track)
    // Reduce the actual ESC command, leaving the driver's input unchanged.
    const effective = stopped ? neutral : c.thermal === 1 ? input
      : { throttle: (input.throttle || 0) * c.thermal, brake: input.brake, steer: input.steer }
    stepBattery(c, effective, dt)
    motorHeat(c, stopped ? neutral : input, dt)
    if (c.repair > 0) {
      c.repair = Math.max(0, c.repair - dt)
      if (c.inPit && c.repair === 0) {
        c.inPit = c.broken = c.gearBroken = false
        c.damage = c.gearPhase = 0
        c.harm = intact()
        c.shell = null
        initBattery(c, 1)
      }
      continue
    }
    integrate(c, effective, dt)
  }
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i]
    if (c.finished || c.repair || c.offTrack || c.y > 0 || c.flipped) continue
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j]
      if (!b.finished && !b.repair && !b.offTrack && !b.flipped && !b.y) collide(c, b)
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
