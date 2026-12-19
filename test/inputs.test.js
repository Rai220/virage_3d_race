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
