import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {every, after} from '../ticker.js'

// A minimal worker that runs the real source on ordinary timers.
function install(t, options={}) {
  const real=globalThis.Worker, sources=new Map(), made=[]
  const {createObjectURL,revokeObjectURL}=URL
  let count=0
  URL.createObjectURL=blob=>{const url='blob:test/'+ ++count;sources.set(url,blob.text());return url}
  URL.revokeObjectURL=url=>sources.delete(url)
  globalThis.Worker=class {
    constructor(url){
      if(options.forbidden)throw Error('Refused')
      made.push(this)
      this.timers=[]
      this.posted=0
      const inbox=[]
      this.deliver=e=>inbox.push(e)
      if(options.blocked){setTimeout(()=>this.onerror?.({}),5);return}
      sources.get(url).then(code=>{
        if(this.dead)return
        const setInterval=(f,ms)=>this.timers.push(globalThis.setInterval(f,ms))
        const postMessage=data=>{this.posted++;setImmediate(()=>this.onmessage?.({data}))}
        this.deliver=new Function('setInterval','postMessage','let onmessage;'+code+';return onmessage')(setInterval,postMessage)
        for(const e of inbox)this.deliver(e)
      })
    }
    postMessage(data){this.deliver({data})}
    terminate(){this.dead=true;this.timers.forEach(clearInterval)}
  }
  t.after(()=>{globalThis.Worker=real;Object.assign(URL,{createObjectURL,revokeObjectURL})})
  return {made,sources}
}

test('ticker · without workers it is an ordinary timer, and it stops',async()=>{
  let n=0
  const stop=every(5,()=>n++)
  await wait(60)
  assert.ok(n>=3)
  stop()
  const last=n
  await wait(25)
  assert.equal(n,last)
})

test('ticker · keeps time in a worker, one tick waiting at most, and leaves nothing behind',async t=>{
  const {made,sources}=install(t)
  let n=0
  const stop=every(5,()=>n++)
  await wait(80)
  assert.ok(n>=4,'ticks: '+n)
  assert.equal(made.length,1)
  // Block this thread. The worker may not fill the queue meanwhile.
  const before=made[0].posted
  made[0].onmessage=null
  await wait(60)
  assert.ok(made[0].posted-before<=1)
  stop()
  assert.ok(made[0].dead)
  assert.equal(sources.size,0)
})

for(const problem of ['forbidden','blocked'])test('ticker · falls back when workers are '+problem,async t=>{
  install(t,{[problem]:true})
  let n=0
  const stop=every(5,()=>n++)
  await wait(80)
  stop()
  assert.ok(n>=3)
  const last=n
  await wait(20)
  assert.equal(n,last)
})

test('ticker · a delayed call happens once and can be cancelled',async t=>{
  install(t)
  let done=0,cancelled=0
  after(10,()=>done++)
  after(10,()=>cancelled++)()
  await wait(70)
  assert.equal(done,1)
  assert.equal(cancelled,0)
})
