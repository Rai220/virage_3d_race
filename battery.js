// 1-RC pack model. Units: V, A, Ah, ohm, s, m/s. BATTERY.md lists sources,
// estimates and the distinction between remaining charge and ESC cutoff.
const knots = [0, .03, .1, .2, .35, .5, .65, .8, .9, 1]
export const packs = {
  ldrc: {
    cells: 1, capacity: .5, r0: .092, rp: .038, tau: 1.8, cutoff: 3.04,
    idle: .075, run: .98, load: 2.55, peak: 3.8, speed: 10/3.6,
    curve: [3.20, 3.40, 3.56, 3.65, 3.72, 3.79, 3.88, 4, 4.1, 4.2]
  },
  wltoys: {
    cells: 2, capacity: .4, r0: .088, rp: .042, tau: 1.4, cutoff: 3.15,
    idle: .085, run: 1.38, load: 5.25, peak: 7.2, speed: 30/3.6,
    curve: [3.30, 3.52, 3.67, 3.73, 3.79, 3.84, 3.90, 4, 4.1, 4.2]
  }
}

function openCircuit(pack, soc) {
  let i = knots.length - 2
  while (i > 0 && knots[i] > soc) i--
  const f = (soc - knots[i]) / (knots[i+1] - knots[i])
  return pack.cells * (pack.curve[i] + f * (pack.curve[i+1] - pack.curve[i]))
}

function publish(c, current, voltage) {
  c.current = current
  c.voltage = voltage
  // The advertised top speed is with a fresh, loaded pack.
  const ratio = c.empty ? 0 : Math.min(1, voltage / (4 * c.battery.pack.cells))
  c.battery.factor = c.voltageFactor = ratio
  return ratio
}

export function initBattery(c, charge = c.config.charge) {
  const pack = c.config.model === 'wltoys' ? packs.wltoys : packs.ldrc
  c.soc = Number.isFinite(charge) ? Math.max(.15, Math.min(1, charge)) : 1
  c.battery = {pack, polarization: 0, lowTime: 0, factor: 1}
  c.empty = false
  publish(c, 0, openCircuit(pack, c.soc))
}

export function stepBattery(c, input, dt) {
  const state = c.battery, p = state.pack, cfg = c.config
  const decay = 1 - Math.exp(-dt / p.tau)
  if (c.empty) {
    // The cutout stays latched even as terminal voltage recovers.
    state.polarization *= 1 - decay
    return publish(c, 0, openCircuit(p, c.soc) - state.polarization)
  }
  const gas = Math.max(-1, Math.min(1, input.throttle || 0))
  const duty = Math.abs(gas) * (cfg.power ?? 1) * (gas < 0 ? .44 : 1) *
    (1 - Math.max(0, Math.min(1, input.brake || 0)))
  const motor = cfg.motor ?? 1
  const steer = Math.min(1, Math.abs(input.steer || 0))
  const servo = .05 * steer + .12 * Math.min(1, Math.abs((input.steer || 0) - (c.steer || 0)/.46))
  const base = p.idle + servo + p.run * duty * motor

  // DC motor back EMF opposes the PWM voltage. Solve for pack current and
  // instantaneous IR drop together. No regenerative braking in this ESC model.
  const emf = Math.sign(gas) * (c.u || 0) / (p.speed * motor * (1 - .22 * (c.damage || 0)))
  const ref = 4 * p.cells
  const sag = 1 + .55 * Math.max(0, 1 - c.soc / .25)
  const resistance = p.r0 * sag
  const source = openCircuit(p, c.soc) - state.polarization
  const gain = p.load * motor * duty
  const amps = (base + gain * (duty * source / ref - emf)) / (1 + gain * duty * resistance / ref)
  const current = Math.min(p.peak, Math.max(base, amps))

  c.soc = Math.max(0, c.soc - current * dt / (3600 * p.capacity))
  state.polarization += (current * p.rp * sag - state.polarization) * decay
  const unloaded = openCircuit(p, c.soc) - state.polarization
  const voltage = unloaded - current * resistance
  state.lowTime = voltage < p.cells * p.cutoff ? state.lowTime + dt : 0
  c.empty = c.soc <= 0 || state.lowTime >= .3
  return c.empty ? publish(c, 0, unloaded) : publish(c, current, voltage)
}
