import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRace, stepRace, pit, recover} from '../sim.js'
import {getTrack} from '../tracks.js'
import {initBattery, stepBattery, packs} from '../battery.js'

const car = (model, charge) => {
  const c = {config:{model, charge}, u:0, steer:0, damage:0}
  initBattery(c)
  return c
}
const gas = {throttle:1}
const dt = 1/120

for (const [model, pack] of Object.entries(packs)) {
  test(model+' · cold start, current, charge conservation and relaxation', () => {
    const c = car(model)
    const start = c.voltage
    assert.equal(c.soc,1)
    assert.equal(start, 4.2*pack.cells)
    assert.equal(c.current,0)
    stepBattery(c, gas, dt)
    const sag = c.voltage
    assert.ok(c.current > 3 && c.current <= pack.peak)
    assert.ok(sag < start - .2 && c.battery.factor < 1)
    let total = c.current * dt
    for (let i=0; i<360; i++) {
      stepBattery(c,gas,dt)
      total += c.current*dt
    }
    assert.ok(Math.abs(1-total/(pack.capacity*3600)-c.soc) < 1e-11)
    const loaded = c.voltage, remaining = c.soc
    assert.ok(loaded < sag - .04)
    stepBattery(c,{},dt)
    const released = c.voltage
    assert.ok(released > loaded && released < start)
    for (let i=0; i<600; i++) stepBattery(c,{},dt)
    assert.ok(c.voltage > released + .04 && c.voltage < start)
    assert.ok(c.soc < remaining && !c.empty)
    assert.equal(c.current,pack.idle)
  })

  test(model+' · speed, reverse, steering, throttle limit and brake change battery current', () => {
    function amps(input,u=0,power=1) {
      const c = car(model,.7)
      c.u=u
      c.config.power=power
      stepBattery(c,input,dt)
      return c.current
    }
    assert.ok(amps(gas) > amps(gas,pack.speed))
    assert.ok(amps(gas) > amps(gas,0,.5))
    assert.ok(amps({throttle:-1}) > amps({}))
    assert.ok(amps({steer:1}) > amps({}))
    assert.equal(amps({throttle:1,brake:1}),pack.idle)
    const c = car(model,.15)
    stepBattery(c,gas,dt)
    assert.ok(c.battery.factor > .65 && c.battery.factor < .9)
    assert.equal(car(model,-1).soc,.15)
    assert.equal(car(model,100).soc,1)
  })

  test(model+' · a sustained low-voltage cutoff latches until a fresh pack is installed', () => {
    const c = car(model,.15)
    for (let i=0; i<120*120 && !c.empty; i++) stepBattery(c,gas,dt)
    assert.ok(c.empty && c.soc>0 && c.soc<.15)
    assert.ok(c.battery.lowTime>=.3)
    const remaining=c.soc, voltage=c.voltage
    for (let i=0; i<120*8; i++) stepBattery(c,gas,dt)
    assert.ok(c.empty && c.voltage > voltage)
    assert.equal(c.current,0)
    assert.equal(c.battery.factor,0)
    assert.equal(c.soc,remaining)
    initBattery(c,1)
    assert.ok(!c.empty && c.soc===1 && c.battery.factor===1)
    assert.equal(c.battery.polarization,0)
  })

  test(model+' · estimated runtime at sustained top speed, in simulation seconds', () => {
    const c=car(model)
    let ticks=0
    for (; ticks<120*3600 && !c.empty; ticks++) {
      c.u=pack.speed*c.battery.factor
      stepBattery(c,gas,dt)
    }
    const minutes=ticks/120/60
    assert.ok(c.empty)
    const [min,max]=model==='ldrc'?[20,30]:[13,20]
    assert.ok(minutes>=min && minutes<=max,minutes.toFixed(2))
  })

  test(model+' · weak pack slows acceleration, marshal preserves charge and pit replaces it', () => {
    const track = getTrack('arena')
    const full = createRace(track,[{model}]), low = createRace(track,[{model,charge:.15}])
    for (const race of [full,low]) stepRace(race,[gas],.6)
    const c = low.cars[0]
    assert.ok(c.speed > 0 && c.speed < full.cars[0].speed * .96)
    const charge = c.soc
    recover(low,c)
    assert.equal(c.soc,charge)
    stepRace(low,[],1)
    assert.ok(pit(low,c))
    assert.ok(c.inPit && c.soc < .15)
    stepRace(low,[],c.repair+.02)
    assert.ok(!c.inPit && !c.empty && c.soc > .999)
  })
}

test('wheelspin changes motor current even at equal chassis velocity',()=>{
  const bus=()=>createRace(getTrack('virage'),[{model:'wltoys',drive:'rwd'}]).cars[0]
  const still=bus(), spinning=bus(), coasting=bus()
  spinning.wheels[2].treadSpeed=spinning.wheels[3].treadSpeed=3
  coasting.wheels[0].treadSpeed=coasting.wheels[1].treadSpeed=3
  for(const c of [still,spinning,coasting])stepBattery(c,gas,dt)
  assert.ok(spinning.current < still.current)
  assert.equal(coasting.current,still.current)
})
