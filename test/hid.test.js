import test from 'node:test'
import assert from 'node:assert/strict'
import { HIDStick, hidLayout } from '../hid.js'

const item = (usages, size, min, max) => ({
  usages, reportSize:size, reportCount:usages.length,
  logicalMinimum:min, logicalMaximum:max, isAbsolute:true
})
const report = (reportId,...items) => ({reportId,items})
const stick = (...inputReports) => ({usagePage:1,usage:4,inputReports})
const xy = item([0x10030,0x10031], 8, 0, 255)
const padding = n => ({reportCount:1,reportSize:n,isConstant:true})
const keys = {isRange:true, usageMinimum:0x90001,usageMaximum:0x90003,
  reportCount:3,reportSize:1,logicalMinimum:0,logicalMaximum:1}

const send = (d, type, detail) => d.dispatchEvent(Object.assign(new Event(type),detail))
const device = (collections,id=0x1234) => Object.assign(new EventTarget(),{
  collections,productName:'RC USB',vendorId:id,productId:0x00ab,
  async open(){this.opened=true},async close(){this.opened=false},
  input(reportId,...bytes){
    const bytesWithOffset = Uint8Array.from([255,...bytes,255])
    send(this,'inputreport',{device:this, reportId, data:new DataView(bytesWithOffset.buffer,1,bytes.length)})
  }
})
function choose(d){
  const hid = Object.assign(new EventTarget(),{
    async requestDevice({filters}){
      assert.ok(filters.some(f => f.usagePage === 1 && f.usage === 4))
      assert.ok(filters.every(f => f.usagePage && f.usage && !(f.usagePage === 1 && [2,6].includes(f.usage))))
      return [d]
    }
  })
  Object.defineProperty(globalThis,'navigator',{value:{hid},configurable:true})
  return new HIDStick()
}

test('WebHID · signed 12-bit fields at arbitrary bit offsets, range buttons, padding and duplicate nested layout',async ()=>{
  const axes = item([0x10030,0x10031],12,-2048,2047)
  const r = report(5,keys,padding(2),axes,padding(3))
  const d = device([{...stick(r),children:[stick(r),stick(report(5,axes))]}])
  const c = choose(d)
  const p = await c.open()
  assert.equal(p.axes.length,2)
  assert.equal(p.signal,false)
  assert.ok(c.matches('RC USB (Vendor: 1234 Product: 00ab)'))
  assert.ok(c.matches('1234-00ab-RC USB'))
  assert.ok(!c.matches('1234-00ac-RC USB'))
  d.input(2,0,0,0,0)
  assert.equal(p.signal,false)
  const word = 0b101 + (2048<<5) + (2047<<17)
  d.input(5,word,word>>8,word>>16,word>>24)
  assert.equal(p.signal,true)
  assert.deepEqual(p.axes,[-1,1])
  assert.deepEqual(p.buttons.map(b=>b.value),[1,0,1])
  d.input(5,0)
  assert.equal(p.signal,false)
  assert.deepEqual(p.axes,[0,0])
  d.input(5,0,0,0,0)
  assert.equal(p.signal,true)
  send(navigator.hid,'disconnect',{device:d})
  assert.equal(c.pad,null)
  assert.equal(p.connected,false)
  assert.equal(d.opened,false)
})

test('WebHID · multiple reports, racing usages, range axes, ignored relative movement', async ()=>{
  const relative = {...xy,isAbsolute:false}
  const steering = item([0x200c8,0x200c4],16,1000,2000)
  const d = device([{usagePage:2,usage:2,inputReports:[
    report(0,relative,steering), report(2,{...xy,usages:undefined,isRange:true,usageMinimum:0x10032,usageMaximum:0x10033}),
    report(3,keys)
  ]}])
  const c = choose(d), p = await c.open()
  d.input(0,255,255,220,5,208,7)
  assert.equal(p.signal,false)
  d.input(2,0,255)
  assert.equal(p.signal,true)
  assert.deepEqual(p.axes,[0,1,-1,1])
  d.input(3,2)
  assert.deepEqual(p.buttons.map(b=>b.value),[0,1,0])
  d.input(0,0,0,0,0,0,0)
  assert.equal(p.signal,false)
  assert.deepEqual(p.axes,[0,0,0,0])
  c.close()
  assert.equal(c.device,null)
})

test('WebHID · rejects unrelated, incomplete, ambiguous and oversized devices before opening',async ()=>{
  const r = report(0,xy)
  for (const collections of [[{...stick(r),usage:6}], [stick(report(0,keys))],
    [stick(r,report(0,xy,keys))], [stick(report(0,{...xy,reportCount:5000}))]]) {
    assert.throws(()=>hidLayout(collections))
    const d = device(collections)
    const c = choose(d)
    await c.open()
    assert.ok(!d.opened && !c.pad && c.message)
  }
})

test('WebHID · cancelled request must not attach a stale controller',async ()=>{
  const d = device([stick(report(0,xy))])
  const c = choose(d)
  const request = c.open()
  c.close()
  await request
  assert.equal(c.pad,null)
  assert.ok(!d.opened && !c.busy)
})

// ESP32-S3 USBHIDGamepad: 6 signed axes, 1 hat byte then 32 button bits.
test('Virage RC PWM · WebHID inhibits throttle on invalid PWM, including between animation frames',async ()=>{
  const axes = item([0x10030,0x10031,0x10032,0x10035,0x10033,0x10034],8,-127,127)
  const hat = item([0x10039],8,1,8)
  const buttons = {...keys,reportCount:32,usageMaximum:0x90020}
  const d = device([{...stick(report(4,axes,hat,buttons)),usage:5}])
  d.productName = 'Virage RC PWM'
  choose(d)
  const {Controls} = await import('../inputs.js')
  const key = JSON.stringify(['Virage RC PWM · 1234:00ab','hid',6,32])
  const bindings = [['a0',0,-1],['a0',0,1],['a1',0,1],['a1',0,-1],null,null,null,null]
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>JSON.stringify({profiles:{[key]:{bindings}}})},configurable:true})
  const c = new Controls()
  await c.hid.open()
  assert.equal(c.status().ready,false)
  const sendPWM = (gas,lost=false) => d.input(4,0,gas,0,0,0,0,0,0,0,0,lost?128:0)
  sendPWM(0)
  assert.equal(c.read().throttle,0)
  assert.ok(c.status().ready && c.status().armed)
  sendPWM(127)
  assert.equal(c.read().throttle,1)
  sendPWM(0,true)
  assert.ok(c.status().connected && !c.status().ready)
  assert.equal(c.read().throttle,0)
  sendPWM(127)
  assert.equal(c.read().throttle,0)
  sendPWM(0)
  c.read()
  sendPWM(127)
  assert.equal(c.read().throttle,1)
  sendPWM(0,true)
  sendPWM(127)
  assert.equal(c.read().throttle,0)
  c.hid.close()
  delete globalThis.localStorage
})
