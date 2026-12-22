// One local motor, not a mix of remote cars. No samples or worklet downloads.
import {askew, gearSlip} from './damage.js'
let ctx, out, noise, engine
const pulses = new Set()
const volume = .27
const unit = n => Math.min(1, Math.max(0, n || 0))

// Called synchronously from a user gesture (also after mobile audio interruptions).
export function unlock() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext
  if (!Audio) return
  try {
    if (!ctx || ctx.state === 'closed') {
      ctx = new Audio()
      engine = null
      pulses.clear()
      out = ctx.createGain()
      out.gain.value = volume
      out.connect(ctx.destination)
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const samples = noise.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {})
  } catch {
    // Audio may be disallowed by the browser. Driving still works.
    ctx = null
  }
}

function voice(type, loop = false) {
  const gain = ctx.createGain()
  gain.gain.value = 0
  gain.connect(out)
  let source, frequency
  if (type === 'noise') {
    source = ctx.createBufferSource()
    source.buffer = noise
    source.loop = loop
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = .9
    frequency = filter.frequency
    source.connect(filter)
    filter.connect(gain)
  } else {
    source = ctx.createOscillator()
    source.type = type
    frequency = source.frequency
    source.connect(gain)
  }
  return { source, frequency, level: gain.gain }
}

function pulse(type, hz, endHz, level, start, duration) {
  const v = voice(type)
  v.frequency.setValueAtTime(hz, start)
  v.frequency.exponentialRampToValueAtTime(endHz, start + duration)
  v.level.setValueAtTime(0, start)
  v.level.linearRampToValueAtTime(level, start + .005)
  if (hz === endHz) v.level.setValueAtTime(level, start + .6 * duration)
  v.level.exponentialRampToValueAtTime(.0001, start + duration)
  pulses.add(v)
  v.source.onended = () => pulses.delete(v)
  v.source.start(start)
  v.source.stop(start + duration)
}

const cues = {
  count:  [[590, 0, .115]],
  start:  [[990, 0, .34]],
  lap:    [[784, 0, .09], [988, .092, .14]],
  finish: [[659, 0, .15], [784, .15, .15], [988, .3, .15], [1319, .45, .32]],
}

export function beep(type) {
  if (!ctx || !cues[type]) return
  const now = ctx.currentTime
  for (const [hz, delay, length] of cues[type]) {
    pulse('sine', hz, hz, type === 'lap' ? .15 : .25, now + delay, length)
  }
}

function tune(v, hz, level, now) {
  v.frequency.setTargetAtTime(hz, now, .026)
  v.level.setTargetAtTime(level, now, .021)
}

export function updateSound(car, input, isOn) {
  if (!ctx) return
  const now = ctx.currentTime
  if (!car || !isOn) {
    for (const v of pulses) {
      v.level.cancelScheduledValues(now)
      v.level.setTargetAtTime(0, now, .006)
      v.source.stop(now + .04)
    }
    pulses.clear()
    if (engine) {
      for (const v of engine.voices) {
        v.level.setTargetAtTime(0, now, .008)
        v.source.stop(now + .06)
      }
      engine = null
    }
    return
  }
  if (!engine) {
    const voices = [voice('triangle'), voice('sine'), voice('sine'), voice('noise', true), voice('triangle')]
    for (const v of voices) v.source.start()
    engine = { voices, next: 0, tap: 0, impact: 0, steer: car.steer, last: now }
  }

  const impact = unit(car.impact)
  if (impact > engine.impact + .09) {
    pulse('noise', 2100, 360, .72 * impact, now, .17)
    pulse('sine', 285, 82, .41 * impact, now, .14)
  }
  engine.impact = impact
  // Worn teeth repeatedly catch and release under motor load.
  const worn = gearSlip(car)
  if (worn > .05 && !car.broken && !car.empty && !car.repair && Math.abs(input.throttle)>.06 &&
      (engine.phase==null||car.gearPhase<engine.phase)){
    const force=worn*(.25+.75*Math.abs(input.throttle))
    pulse('noise',4100,1600,.54*force,now,.029)
    pulse('triangle',860,235,.20*force,now+.004,.021)
  }
  engine.phase=worn>.05?car.gearPhase:null
  // A shell with loose mounts taps on the chassis.
  const loose=Math.abs(askew(car))
  if(loose&&car.speed>.4&&!car.y&&now>engine.tap){
    engine.tap=now+.06+.12*Math.random()
    pulse('noise',3400,1500,.16*loose*unit(car.speed/2),now,.022)
  }
  if (now < engine.next) return
  engine.next = now + .022
  const [shaft, brushes, gears, tires, servo] = engine.voices
  const servoSpeed = unit(Math.abs(car.steer-engine.steer) / (8*Math.max(.008,now-engine.last)))
  engine.steer=car.steer
  engine.last=now
  const speed = Math.max(0, car.speed || 0)
  const rolling = unit(speed / 1.3)
  const motorCurrent = Math.max(0,car.current-.09)
  const load = unit(motorCurrent / (car.config.model==='ldrc'?3.5:6.5))
  const slip = unit(car.skid)
  const spinning = car.empty || car.broken || car.flipped || car.finished || car.repair ? 0 : unit(rolling * .6 + load)
  // Wheel spin changes pitch even when chassis speed stays nearly constant.
  const k=car.config.drive==='rwd'?2:0
  const wheelRate=Math.abs(car.wheels[k].omega+car.wheels[k+1].omega)*.5
  const driveRatio=car.config.model==='ldrc'?6.5:5.34
  const hz = Math.max(48, wheelRate*driveRatio/(2*Math.PI)+load*29)
  const running=!(car.empty||car.broken||car.repair||car.flipped||car.finished)
  tune(servo,625+450*servoSpeed,running ? .036*servoSpeed : 0,now)
  tune(shaft, hz, .08 * spinning, now)
  tune(brushes, hz * 3, (.044 + .036 * load) * spinning, now)
  tune(gears, Math.min(3700, hz * 11), (.016 + .01 * load) * spinning, now)
  const vibration = unit(Math.abs(car.heave || 0)*1700)
  tune(tires, 360 + 160 * speed + 1250 * slip, car.y > 0 ? 0 : rolling * (.12 + .08*vibration + .36*slip), now)
}
