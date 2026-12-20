import test from 'node:test'
import assert from 'node:assert/strict'
import {Controls} from '../inputs.js'

Object.defineProperty(globalThis, 'navigator', {value:{}, configurable:true})
Object.defineProperty(globalThis, 'localStorage', {value:null, writable:true, configurable:true})

function pad(index, mapping = 'standard') {
  return {
    id:'RC ' + index, index, mapping, connected:true,
    axes:[0,0,0,0], buttons:Array.from({length:16}, () => ({value:0}))
  }
}
const rest = {steer:0,throttle:0,brake:0}
const empty = () => new Controls()

test('Gamepad · standard B requests the pits once per press, never on rearming', () => {
  const p = pad(0)
  navigator.getGamepads = () => [p]
  let calls = 0
  const c = new Controls({onPit:()=>calls++})
  c.read()
  p.buttons[1].value = 1
  c.read()
  c.read()
  assert.equal(calls,1)
  c.clear()
  c.read()
  c.read()
  assert.equal(calls,1)
  p.buttons[1].value = 0
  c.read()
  p.buttons[1].value = 1
  c.read()
  assert.equal(calls,2)
})

test('Gamepad · keep a legacy B assignment and activate a separately calibrated pit button', () => {
  const p = pad(0)
  const key = JSON.stringify([p.id,p.mapping,p.axes.length,p.buttons.length])
  const bindings = [['a0',0,-1],['a0',0,1],['b7',0,1],['b6',0,1],null,['b1',0,1],null,null]
  navigator.getGamepads = () => [p]
  globalThis.localStorage = {getItem:()=>JSON.stringify({profiles:{[key]:{bindings}}})}
  const calls = []
  const callbacks = {onCamera:()=>calls.push('camera'),onPit:()=>calls.push('pit')}
  const legacy = new Controls(callbacks)
  legacy.read()
  assert.ok(legacy.status().calibrated)
  p.buttons[1].value = 1
  legacy.read()
  assert.deepEqual(calls,['camera'])
  p.buttons[1].value = 0
  bindings.push(['b5',0,1])
  const updated = new Controls(callbacks)
  updated.read()
  p.buttons[5].value = 1
  updated.read()
  updated.read()
  assert.deepEqual(calls,['camera','pit'])
  delete globalThis.localStorage
})

test('Gamepad · neutral arming, analog triggers and single events', () => {
  const p = pad(1)
  navigator.getGamepads = () => [null, p]
  const count = [0,0,0]
  const c = new Controls({onCamera:()=>count[0]++,onReset:()=>count[1]++,onPause:()=>count[2]++})
  assert.equal(c.device(), p.id)
  p.buttons[7].value = 1
  assert.deepEqual(c.read(), rest)
  p.buttons[7].value = 0
  assert.deepEqual(c.read(), rest)
  p.axes[0] = -.535
  p.buttons[7].value = .535
  p.buttons[0].value = 1
  p.buttons[3].value = p.buttons[2].value = p.buttons[9].value = 1
  const v = c.read()
  assert.ok(Math.abs(v.steer + .5) < 1e-6)
  assert.ok(Math.abs(v.throttle - .5) < 1e-6)
  assert.equal(v.brake,1)
  c.read()
  assert.deepEqual(count,[1,1,1])
  c.clear()
  assert.deepEqual(c.read(),rest)
  p.buttons[0].value = p.buttons[7].value = 0
  c.read()
  c.read()
  assert.deepEqual(count,[1,1,1])
  p.buttons[9].value = 0
  c.read()
  p.buttons[9].value = 1
  c.read()
  assert.deepEqual(count,[1,1,2])
  p.connected = false
  assert.equal(c.device(),'')
  assert.deepEqual(c.read(),rest)
})

test('Gamepad · inverted shared axis and asymmetric travel from saved profile', () => {
  const p = pad(0,'')
  p.axes = [.1,.2,1]
  const key = JSON.stringify([p.id,p.mapping,3,16])
  const profile = {dead:.1,bindings:[['a0',.1,1],['a0',.1,-.5],['a1',.2,-.9],['a1',.2,.7],['a2',1,-1],null,null,null]}
  navigator.getGamepads = () => [p,pad(1)]
  globalThis.localStorage = {getItem:()=>JSON.stringify({preferred:key,profiles:{[key]:profile}})}
  const c = empty()
  assert.deepEqual(c.read(),rest)
  p.axes = [.09,.24,.91]
  assert.deepEqual(c.read(),rest)
  p.axes = [.55,-.35,0]
  const v = c.read()
  assert.ok(Math.abs(v.steer + 4/9) < 1e-6)
  assert.ok(Math.abs(v.throttle - 4/9) < 1e-6)
  assert.ok(Math.abs(v.brake - 4/9) < 1e-6)
  p.axes = [-1,1,1]
  assert.deepEqual(c.read(), {steer:1,throttle:-1,brake:0})
  p.connected = false
  assert.deepEqual(c.read(),rest)
  assert.equal(c.device(),'')
  delete globalThis.localStorage
})

test('Gamepad · no permissions or unknown hardware', () => {
  navigator.getGamepads = () => {throw Error('Permissions Policy')}
  const c = empty()
  assert.deepEqual(c.read(), rest)
  const p = pad(0,'')
  p.axes[0] = 1
  navigator.getGamepads = () => [p]
  assert.equal(c.device(),p.id)
  assert.deepEqual(c.read(),rest)
  assert.deepEqual(c.read(),rest)
})

test('USB Serial · wait for a valid packet, prefer it, and require neutral after signal loss', () => {
  const gamepad = pad(0), tx = {...pad(99,''),axes:[0,0],buttons:[]}
  const key = JSON.stringify([tx.id,'',2,0])
  const profile = {dead:.1,bindings:[['a0',0,-1],['a0',0,1],['a1',0,1],['a1',0,-1],null,null,null,null]}
  navigator.getGamepads = () => [gamepad]
  globalThis.localStorage = {getItem:()=>JSON.stringify({profiles:{[key]:profile}}),setItem(){}}
  let serial = null
  const c = new Controls({external:()=>serial})
  assert.equal(c.status().source,'gamepad')
  c.selectExternal()
  assert.equal(c.status().connected,false)
  serial = tx
  assert.deepEqual(c.status(),{source:'serial',name:tx.id,connected:true,ready:true,calibrated:true,armed:false})
  assert.deepEqual(c.read(),rest)
  tx.axes[1] = 1
  assert.equal(c.read().throttle,1)
  serial = null
  assert.deepEqual(c.read(),rest)
  assert.equal(c.status().connected,false)
  serial = tx
  assert.deepEqual(c.read(),rest)
  tx.axes[1] = 0
  c.read()
  assert.equal(c.status().armed,true)
  tx.axes[1] = -1
  assert.equal(c.read().throttle,-1)
  c.selectExternal(false)
  assert.deepEqual(c.read(),rest)
  delete globalThis.localStorage
})

test('Virage RC PWM · gamepad loss flag overrides off-centre trim and requires neutral after recovery', () => {
  const p = pad(0,'')
  p.id = 'Virage RC PWM (Vendor: 303a Product: 1001)'
  p.buttons = Array.from({length:32},()=>({value:0}))
  p.axes = [0,-.25]
  const key = JSON.stringify([p.id,'',2,32])
  const bindings = [['a0',0,-1],['a0',0,1],['a1',-.25,1],['a1',-.25,-1],null,null,null,null]
  globalThis.localStorage = {getItem:()=>JSON.stringify({profiles:{[key]:{bindings}}})}
  navigator.getGamepads = () => [p]
  const c = empty()
  c.read()
  p.axes[1] = 1
  assert.equal(c.read().throttle,1)
  p.buttons[31].value = 1
  p.axes[1] = 0
  assert.deepEqual(c.read(),rest)
  assert.ok(c.status().connected && !c.status().armed && !c.status().ready)
  p.buttons[31].value = 0
  p.axes[1] = 1
  assert.deepEqual(c.read(),rest)
  assert.deepEqual(c.read(),rest)
  p.axes[1] = -.25
  assert.deepEqual(c.read(),rest)
  p.axes[1] = 1
  assert.equal(c.read().throttle,1)
  p.buttons.length = 16
  p.mapping = 'standard'
  assert.equal(c.status().ready,false)
  p.id = 'Another brand'
  assert.equal(c.status().ready,true)
  delete globalThis.localStorage
})
