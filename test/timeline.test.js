// Commands of a guest at the host: played in time, never lost, never early.
import test from 'node:test'
import assert from 'node:assert/strict'
import {commandTimeline} from '../timeline.js'

const STEP=1000/120

// One guest sends its pedals every 16 ms. `delay(t)` gives the trip of the
// packet sent at t. The stream is reliable: a late packet holds up the rest.
function play({pedals=()=>({}),delay=()=>20,until=3000,frozen=[0,0],clock=t=>t+91234.7}){
  const line=commandTimeline(), wire=[], out=[]
  let due=0, sent=0, step=0
  for(let t=0;t<until;t++){
    for(;sent<=t;sent+=16){
      const trip=delay(sent)
      if(trip===Infinity)continue // the device is off
      due=Math.max(due,sent+trip)
      wire.push({due,at:clock(sent),command:{steer:0,throttle:.5,brake:0,...pedals(sent)}})
    }
    // A frozen tab runs neither its physics nor its network events.
    if(t>=frozen[0]&&t<frozen[1])continue
    const late=t===frozen[1]&&t>0
    while(wire[0]?.due<=t){const m=wire.shift();line.push(m.command,m.at,t,!late)}
    if(late)line.excuse(frozen[1]-frozen[0])
    for(;step<=t;step+=STEP){
      const command=line.play(step), {ack,age}=line.progress(step)
      out.push({t:step,...command,guest:ack+age,now:clock(step)})
    }
  }
  return {line,out}
}
const lasted=(out,test)=>out.filter(test).length*STEP

test('timeline · a tap lasts as long at the host as on the guest device, on any network',()=>{
  const pedals=t=>({steer:t>=2000&&t<2100?1:0})
  let seed=7
  const noise=()=>(seed=seed*48271%2147483647)/2147483647
  for(const [name,delay] of [['even',()=>20],['jitter',()=>20+noise()*35],['far',()=>150+noise()*12]]){
    const {out}=play({pedals,delay})
    const time=lasted(out,c=>c.steer===1)
    assert.ok(Math.abs(time-100)<=20,name+': '+time)
  }
})

test('timeline · a turn sent during a network stall is shortened but not lost',()=>{
  // The old host kept only the last command of a bunch: a car went straight.
  const pedals=t=>({steer:t>=2000&&t<2100?1:0})
  for(const stall of [60,100,140]){
    const {out}=play({pedals,delay:t=>20+(t>=2000&&t<2000+stall?2000+stall-t:0)})
    const time=lasted(out,c=>c.steer===1)
    assert.ok(time>=40&&time<=110,stall+' ms stall: '+time)
    // The bunch must not leave a permanent delay.
    const fresh=out.filter(c=>c.t>2400)
    assert.ok(fresh.every(c=>c.now-c.guest<90),'delay after the stall')
  }
})

test('timeline · silence stops the car, a freeze of the host tab does not',()=>{
  const silent=play({delay:t=>t<1500?20:Infinity}).out
  const last=silent.findLast(c=>!c.brake)
  assert.ok(last.t>1900&&last.t<2050,'stopped at '+last.t)
  assert.equal(silent.at(-1).brake,1)
  assert.equal(silent.at(-1).throttle,undefined)
  for(const freeze of [300,600,1100]){
    const {out}=play({frozen:[1500,1500+freeze]})
    assert.ok(out.filter(c=>c.t>100).every(c=>c.throttle===.5&&!c.brake),'braked after '+freeze)
  }
})

test('timeline · after a freeze gives packets time to arrive, but only once',()=>{
  const line=commandTimeline()
  line.push({steer:0,throttle:.5,brake:0},5000,1000)
  assert.equal(line.play(1010).throttle,.5)
  line.excuse(700)
  assert.equal(line.play(1700).throttle,.5)
  line.excuse(700)
  assert.equal(line.play(1000+480+700+1).brake,1)
})

test('timeline · reports exactly the guest time it has simulated, never the future',()=>{
  let seed=3
  const noise=()=>(seed=seed*48271%2147483647)/2147483647
  const {out}=play({delay:()=>15+noise()*60})
  let previous=-Infinity
  for(const c of out.filter(c=>c.t>200)){
    assert.ok(c.guest<=c.now,'ahead of the guest clock')
    assert.ok(c.guest>=previous,'went back')
    assert.ok(c.now-c.guest<140,'too far behind: '+(c.now-c.guest))
    previous=c.guest
  }
})

test('timeline · survives a device whose clock stopped during its sleep',()=>{
  // Awake for a second, asleep for three, and the clock has not noticed.
  const clock=t=>5000+(t<1000?t:t<4000?1000:t-3000)
  const {out}=play({until:5500,clock,delay:t=>t>=1000&&t<4000?Infinity:20})
  assert.ok(out.filter(c=>c.t>2000&&c.t<4000).every(c=>c.brake===1))
  for(const c of out.filter(c=>c.t>4100)){
    assert.equal(c.throttle,.5)
    assert.ok(c.guest<=c.now&&c.now-c.guest<60,'lost the clock by '+(c.now-c.guest))
  }
})

test('timeline · buttons act once and at once, even from an overtaken packet',()=>{
  const line=commandTimeline()
  line.push({steer:0,throttle:1,brake:0},1000,500)
  assert.equal(line.play(501).reset,false)
  line.push({steer:0,throttle:1,brake:0},1040,540)
  line.push({steer:0,throttle:1,brake:0,reset:true,pit:true},1020,541)
  const first=line.play(542), second=line.play(550)
  assert.deepEqual([first.reset,first.pit],[true,true])
  assert.deepEqual([second.reset,second.pit],[false,false])
})

test('timeline · an older game without a clock is followed command by command',()=>{
  const line=commandTimeline()
  assert.equal(line.heard,0)
  assert.equal(line.play(100).brake,1)
  line.push({steer:.4,throttle:1,brake:0},undefined,110)
  assert.equal(line.heard,110)
  assert.equal(line.play(111).steer,.4)
  assert.deepEqual(line.progress(120),{ack:0,age:10})
  line.push({steer:-.2,throttle:1,brake:0},undefined,130)
  assert.equal(line.play(131).steer,-.2)
  assert.equal(line.play(131+481).brake,1)
})
