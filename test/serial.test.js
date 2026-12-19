import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Receiver,SerialLink} from '../serial.js'

function frame(x=1500,y=1500){
  const b=new Uint8Array(32)
  b.set([32,64])
  const d=new DataView(b.buffer)
  for(let i=0;i<14;i++)d.setUint16(2+i*2,i===0?x:i===1?y:1500,true)
  d.setUint16(30,65535-b.reduce((a,b)=>a+b),true)
  return b
}

test('iBUS handles fragmented frames, recovers after garbage and rejects a bad checksum',()=>{
  const r=new Receiver(),p=frame(800,1850)
  r.feed([1,0,32,32,64,65,7,...p.subarray(0,14)],1)
  r.feed([...p.subarray(14),...p],10)
  assert.deepEqual(r.pad(50).axes.slice(0,3),[-1,.5,0])
  const bad=frame(1500,2200);bad[30]++
  r.feed(bad,60)
  assert.equal(r.pad(63).axes[1],.5)
  assert.equal(r.pad(165),null)
  r.feed(p,170);assert.equal(r.pad(172),null)
  r.feed(p,181);assert.ok(r.pad(182))
  r.feed(frame(0,1500),188)
  assert.equal(r.pad(189),null)
})

test('Web Serial opens only on request, streams both axes, closes port and clears controls',async()=>{
  const link=new SerialLink()
  let ctl,closed=false
  const port={async open(opts){assert.equal(opts.baudRate,115200)},async close(){closed=true},
    readable:new ReadableStream({start(c){ctl=c}})}
  Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true})
  assert.equal(link.pad(),null)
  assert.ok(await link.connect())
  ctl.enqueue([...frame(),...frame(2200,1500)])
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(link.pad().axes[0],1)
  await link.disconnect()
  assert.ok(closed)
  assert.equal(link.pad(),null)
})
