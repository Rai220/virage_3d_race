// The game loop of the host and its guests, straight from main.js, in virtual
// time: start lights, stalls of a tab, and the way from a pedal to the wheels.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pack,unpack} from '../damage.js'
import {createRace,stepRace} from '../sim.js'
import {fields,guestMotion,replayState,validFrame} from '../motion.js'
import {commandTimeline} from '../timeline.js'
import {getTrack,tracks} from '../tracks.js'

const main=readFileSync(new URL('../main.js',import.meta.url),'utf8')
const source=['snapshot','receive','finishCount','tick','requestPitStop'].map(name=>{
  const from=main.indexOf('\nfunction '+name+'(')
  assert.ok(from>0,'No function '+name+' in main.js')
  return main.slice(from,main.indexOf('\n}\n',from)+3)
}).join('\n')+['const underway=','function reset()'].map(start=>{
  const from=main.indexOf('\n'+start)
  assert.ok(from>0,'No '+start+' in main.js')
  return main.slice(from,main.indexOf('\n',from+1)+1)
}).join('')
const library={createRace,stepRace,fields,guestMotion,replayState,validFrame,getTrack,tracks,pack,unpack}

function page({player,ids,clock,send,read,track,painted=true}) {
  const settle=fn=>{settle.now();fn()}
  return new Function(...Object.keys(library),'commandTimeline','performance','page',`
    const value=(x,min,max,fallback=min)=>Number.isFinite(x)?Math.max(min,Math.min(max,x)):fallback
    const {player,ids}=page, network=ids.length>1, guest=player>0
    const race=createRace(page.track,page.configs,3)
    let paused=false,ended=false,watching=-1,linkPaused=false,screen='',dirty=false
    let requestReset=false,requestPit=false,usedHelp=false,lastCommand=null
    let accum=0,countdown=3,lastSent=0,clock=performance.now(),stamp=clock,settling=0
    let waiting=network,patience=10,painted=page.painted,launched=clock,heardAt=clock
    let lastInput={steer:0,brake:0,throttle:0},inputs=race.cars.map(()=>({}))
    const remote=race.cars.map(commandTimeline)
    const opt={assist:false},coach={observe(){}},document={hidden:false},toast=()=>{}
    const lobby={net:{id:ids[player],send:page.send}}
    const feedback=guest?guestMotion(race,player,true):null
    const driving=()=>true, readInput=dt=>({...page.read(),reset:requestReset,pit:requestPit})
    const settle=fn=>page.settle(fn)
    ${source}
    return {tick,receive,race,reset,requestPitStop,remote,draw:()=>feedback.draw(performance.now()),
      get countdown(){return countdown},get waiting(){return waiting},get pressed(){return requestReset||requestPit},
      settle:page.settle,paint(){painted=true},leave(i){race.cars[i].config.ai=1}}
  `)(...Object.values(library),commandTimeline,clock,{player,ids,track,send,read,painted,
    configs:ids.map(()=>({model:'wltoys'})),settle})
}

// An endless empty car park.
const square={
  length:90,width:80,
  sample(s){return {s,x:s,z:0,yaw:0,k:0}},
  nearest(x,z){return {s:x,x,z:0,yaw:0,d:z}}
}

// A host and its guests, each with a clock of its own. Every page calls tick
// each 16 ms unless its tab is frozen at the moment.
function heat({guests=1,delay=20,pedals=()=>({steer:0,throttle:0,brake:0}),frozen=()=>false,ready=()=>0,onTick,track=getTrack('arena')}={}) {
  let now=0
  const ids=['host',...Array.from({length:guests},(_,i)=>'p'+(i+1))], wires=[]
  const post=(to,from,data)=>wires.push({at:now+delay,to,from,data:JSON.parse(JSON.stringify(data))})
  const pages=ids.map((id,player)=>page({
    player,ids,track,painted:!player,clock:{now:()=>now+7000*(player+1)},
    send(data){
      for(let i=player?0:1;i<(player?1:ids.length);i++)post(i,id,data)
      return true
    },
    read:()=>player?pedals(now,player):{steer:0,throttle:0,brake:0}
  }))
  function run(until){
    for(;now<until;now++){
      pages.forEach((p,i)=>{
        if(frozen(now,i)){p.overdue=true;return}
        if(!p.painted&&i&&now>=ready(i)){p.painted=true;p.paint()}
        const packets=()=>{
          for(let n=0;n<wires.length;)if(wires[n].to===i&&wires[n].at<=now){const [m]=wires.splice(n,1);p.receive(m.from,m.data)}else n++
        }
        // After a freeze the overdue timer comes before the waiting packets.
        if(p.overdue||now%16===i%16){p.overdue=false;p.settle.now=packets;p.tick(now+7000*(i+1))}
        packets()
      })
      onTick?.(now,pages)
    }
  }
  return {pages,run,get now(){return now}}
}

test('host · the lights wait until every pilot sees the track',()=>{
  let started
  const slow=[0,0,400,2600]
  const {pages,run}=heat({guests:3,ready:i=>slow[i],onTick(now,[host]){if(host.countdown<3)started??=now}})
  run(2500)
  assert.equal(pages[0].countdown,3)
  assert.ok(pages.every(p=>p.waiting),'guests know that the host is waiting')
  run(6500)
  assert.ok(started>=2600&&started<2720,'started at '+started)
  assert.ok(pages.every(p=>!p.waiting))
  // The whole countdown is seen by everyone, and the clocks agree.
  assert.ok(pages[0].race.time>.7&&pages[0].race.time<.95,'race time '+pages[0].race.time)
  for(const p of pages.slice(1))assert.ok(pages[0].race.time-p.race.time<.08)
})

test('host · nobody can hold the start for ever, and a bot is not awaited',()=>{
  let started
  const watch=(now,[host])=>{if(host.countdown<3)started??=now}
  heat({guests:2,ready:i=>i===2?Infinity:0,onTick:watch}).run(10300)
  assert.ok(started>9900&&started<10200,'gave up at '+started)
  started=undefined
  const {pages,run}=heat({guests:2,ready:i=>i===2?Infinity:0,onTick:watch})
  run(1000)
  pages[0].leave(2)
  run(1200)
  assert.ok(started<1040,'after leaving: '+started)
})

test('host · its own first frame may take a second without eating the countdown',()=>{
  const {pages,run}=heat({frozen:(now,i)=>i===0&&now>10&&now<1100})
  run(1200)
  assert.ok(pages[0].countdown>2.85,'countdown '+pages[0].countdown)
})

for(const freeze of [300,600,1000])test('host · a '+freeze+' ms stall of the host tab does not brake its guests',()=>{
  const {pages,run}=heat({
    pedals:()=>({steer:0,throttle:.45,brake:0}),
    frozen:(now,i)=>i===0&&now>=4500&&now<4500+freeze
  })
  run(4500)
  const car=pages[0].race.cars[1], before=car.speed
  assert.ok(before>1.5,'not moving yet: '+before)
  let slowest=before
  for(let t=4501;t<4500+freeze+400;t++){run(t);slowest=Math.min(slowest,car.speed)}
  assert.ok(slowest>before-.05,'braked from '+before.toFixed(2)+' to '+slowest.toFixed(2))
})

test('host · a turn made while the host tab was frozen is not lost',()=>{
  const turn=frozen=>{
    const {pages,run}=heat({
      pedals:t=>({steer:t>=4700&&t<4850?.8:0,throttle:.35,brake:0}),frozen,track:square
    })
    run(5600)
    return pages[0].race.cars[1].yaw
  }
  const usual=turn(()=>false), late=turn((now,i)=>i===0&&now>=4600&&now<5200)
  assert.ok(Math.abs(usual)>.15,'no turn at all: '+usual)
  assert.ok(Math.abs(late-usual)<.02,'turned by '+late.toFixed(2)+' instead of '+usual.toFixed(2))
})

test('host · a guest that has really gone silent is stopped within half a second',()=>{
  const {pages,run}=heat({
    pedals:()=>({steer:0,throttle:.45,brake:0}),
    frozen:(now,i)=>i===1&&now>=4500
  })
  run(4900)
  const car=pages[0].race.cars[1]
  assert.ok(car.speed>1.5)
  run(5700)
  assert.ok(car.speed<.1,'still at '+car.speed)
})

test('host · recovery and pit buttons do nothing during the start lights',()=>{
  const {pages,run}=heat()
  const press=()=>pages.forEach(p=>{p.race.cars[1].damage=p.race.cars[0].damage=.5;p.reset();p.requestPitStop()})
  run(1500)
  assert.ok(pages[0].countdown>1)
  press()
  assert.ok(pages.every(p=>!p.pressed),'pressed during the lights')
  // Even a request from an older game must not turn into a penalty.
  pages[0].receive('p1',{t:'input',s:0,g:0,b:0,r:true,p:true,n:8500})
  run(3600)
  assert.ok(pages[0].race.time>.3)
  for(const car of pages[0].race.cars){
    assert.equal(car.resets,0)
    assert.equal(car.repair,0)
  }
  // After the lights they work as usual.
  pages[1].reset()
  run(3700)
  assert.equal(pages[0].race.cars[1].resets,1)
  assert.ok(pages[0].race.cars[1].repair>0)
})

// Weave in circles with a changing throttle and no contacts. Compare what the
// guest saw with what the host simulated for the same pedals, `late` ms before.
function weave(delay,harm={}){
  const pedals=t=>({steer:.5+.4*Math.sin(t/260),throttle:.3+.12*Math.sin(t/410),brake:0})
  const seen=[], real=[]
  let last
  const {pages,run}=heat({delay,pedals,track:square,onTick(now,[host,guest]){
    const time=host.race.time
    if(time!==last){
      last=time
      const {ack,age}=host.remote[1].progress(now+7000), car=host.race.cars[1]
      real.push({at:ack+age,x:car.x,z:car.z,hit:car.impact>0})
    }
    if(now>5000&&now<8000&&now%16===1){
      const {x,z}=guest.view().cars[1]
      seen.push({at:now+14000,x,z})
    }
  }})
  const {draw}=pages[1]
  pages[1].view=()=>draw()
  // The parked host stays out of the way.
  pages[0].race.cars[0].z-=9
  Object.assign(pages[0].race.cars[1].harm,harm)
  run(8400+delay)
  assert.ok(!real.some(r=>r.hit),'touched a wall')
  assert.ok(pages[0].race.cars[1].speed>.8,'too slow to judge')
  assert.ok(seen.length>150)
  return function error(late=0){
    const errors=seen.map(s=>{
      const i=real.findIndex(r=>r.at>=s.at-late), a=real[i-1], b=real[i]
      const u=(s.at-late-a.at)/(b.at-a.at||1)
      return 1000*Math.hypot(a.x+(b.x-a.x)*u-s.x,a.z+(b.z-a.z)*u-s.z)
    }).sort((a,b)=>a-b)
    return errors[Math.floor(errors.length*.95)]
  }
}

test('guest · sees the own car exactly where the host will have it, at any distance',()=>{
  for(const delay of [5,40,90,130]){
    const typical=weave(delay)()
    if(process.env.TRACE)console.log(delay+' ms one way, 95% within '+typical.toFixed(1)+' mm')
    assert.ok(typical<6,delay+' ms one way: '+typical.toFixed(1)+' mm')
  }
})

test('guest · a damaged car goes where the host will have it too',()=>{
  const harm={toe:[.03,.05,0,.01],bent:[0,.5,0,.2],gears:.7}
  const typical=weave(90,harm)()
  if(process.env.TRACE)console.log('damaged, 95% within '+typical.toFixed(1)+' mm')
  assert.ok(typical<8,typical.toFixed(1)+' mm')
})

test('guest · learns the damage of every car part by part, and trusts only sane numbers',()=>{
  const sent=[]
  const {pages:[host,guest],run}=heat({onTick:(now,[,p])=>{
    if(now%1000===0)sent.push(p.race.cars.map(c=>pack(c.harm)))
  }})
  run(4000)
  assert.deepEqual(sent.at(-1),[0,0])
  Object.assign(host.race.cars[0].harm,{dents:[.5,0,0,.25],clips:.4})
  Object.assign(host.race.cars[1].harm,{toe:[.01,.02,0,0],gears:.35})
  run(4200)
  assert.deepEqual(guest.race.cars.map(c=>pack(c.harm)),host.race.cars.map(c=>pack(c.harm)))
  // An older host sends no parts, a broken one nonsense. The race goes on.
  const state=JSON.parse(JSON.stringify({t:'state',time:guest.race.time,cd:0,cars:guest.race.cars.map(c=>[
    fields.map(k=>c[k]),c.laps,c.flipped,c.offTrack,c.broken,c.finished,c.gearBroken,c.inPit,c.empty,null,
    c.wheels.map(()=>[0,0,0,0,0,0])])}))
  guest.receive('host',{...state,harm:[[1,2,3],'all of it']})
  assert.equal(guest.race.cars[0].harm.clips,.4,'nonsense must not replace the last good state')
  guest.receive('host',{...state,harm:'?'})
  guest.receive('host',state)
  assert.ok(guest.race.cars.every(c=>pack(c.harm)===0))
})

test('guest · a very long way to the host never switches the prediction off',()=>{
  for(const delay of [170,230,300]){
    const error=weave(delay)
    let late=0
    for(let t=5;t<=800;t+=5)if(error(t)<error(late))late=t
    if(process.env.TRACE)console.log(delay+' ms one way, shown '+late+' ms late, 95% within '+error(late).toFixed(1)+' mm')
    // About 300 ms of the round trip stay hidden, the rest cannot be.
    assert.ok(late<2*delay-300+70,delay+' ms one way: shown '+late+' ms late')
    assert.ok(error(late)<12,delay+' ms one way: '+error(late).toFixed(1)+' mm')
  }
})
