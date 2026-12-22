import {test} from 'node:test'
import assert from 'node:assert/strict'
import {copy,diagnose,gearSlip,grind,intact,landing,overall,pack,pull,repairTime,strike,unpack,wheelBroken} from '../damage.js'
import {createRace,recover,specs,stepRace} from '../sim.js'
import {getTrack} from '../tracks.js'

const {PI,sin,cos,abs,max}=Math
const {ldrc,wltoys}=specs
const near=(a,b,tol=1e-9)=>assert.ok(abs(a-b)<=tol,`${a} differs from ${b}`)
const sum=list=>list.reduce((a,b)=>a+b,0)
const lane=(width=1)=>({length:200,width,
  sample(s){return {s,x:s>100?s-200:s,z:0,k:0,yaw:0}},
  nearest(x,z){return {s:x<0?x+200:x,x,z:0,k:0,d:z,yaw:0}}})
const blow=(args,b=wltoys,h=intact())=>{strike(h,b,{x:.082,z:.035,fx:-1,fz:0,drive:0,...args});return h}
const car=(harm,flags={})=>({harm:{...intact(),...harm},shell:null,gearBroken:false,broken:false,...flags})

// Into the rail at a speed and an angle, then wait until the car lies still.
function crash(race,speed,yaw){
  const [c]=race.cars,b=specs[c.config.model],side=Math.sign(sin(yaw))
  const reach=abs(sin(yaw))*(b.length/2-.01)+abs(cos(yaw))*(b.width/2-.01)+.01
  recover(race,c)
  Object.assign(c,{repair:0,yaw,z:side*(.49-reach),d:side*(.49-reach),vx:speed*cos(yaw),vz:speed*sin(yaw),speed,u:speed,duty:1})
  stepRace(race,[{throttle:1}],.05)
  stepRace(race,[],.85)
  return c
}

test('a touch leaves no trace, and a harder blow never does less harm',()=>{
  assert.deepEqual(blow({speed:.85}),intact())
  let last=0
  for(let speed=1;speed<=5.5;speed+=.25){
    const now=overall(blow({speed}))
    assert.ok(now>last,speed+' m/s')
    last=now
  }
  assert.ok(last<1,'even 20 km/h must not write the car off at once')
})

test('the struck corner suffers: shell, knuckle and steering rod',()=>{
  const h=blow({speed:4,z:.035,fx:-.87,fz:-.5})
  assert.ok(h.dents[1]>.3&&h.dents[1]>5*max(h.dents[0],h.dents[2],h.dents[3]),h.dents.join())
  assert.ok(h.bent[1]>0&&!h.bent[0]&&!h.bent[2]&&!h.bent[3],h.bent.join())
  // Pushed back and to the left at the nose, the wheels now point to the left.
  assert.ok(h.toe[1]<h.toe[0]&&h.toe[0]<0&&!h.toe[2]&&!h.toe[3],h.toe.join())
  const mirror=blow({speed:4,z:-.035,fx:-.87,fz:.5})
  for(const [i,j] of [[0,1],[1,0],[2,3],[3,2]]){
    near(mirror.dents[i],h.dents[j]);near(mirror.bent[i],h.bent[j]);near(mirror.toe[i],-h.toe[j])
  }
})

test('a blow to the tail leaves the steering alone, one on a wheel is the worst for its hub',()=>{
  const tail=blow({speed:4,x:-.082,fx:1})
  assert.ok(!tail.toe[0]&&!tail.toe[1]&&!tail.bent[0]&&!tail.bent[1])
  assert.ok(tail.dents[3]>.3&&tail.dents[1]<.01&&tail.bent[3]>0)
  const hub=blow({speed:3,x:.049,z:.04,fx:0,fz:-1}),nose=blow({speed:3,x:.082,z:0})
  assert.ok(hub.bent[1]>4*nose.bent[1])
  assert.equal(hub.gears,0,'a push from the side does not load the gears')
})

test('gears suffer under throttle, a rigid chassis sooner than a sprung one, bare parts the most',()=>{
  const idle=blow({speed:3}),pulling=blow({speed:3,drive:1})
  assert.ok(pulling.gears>2*idle.gears&&idle.gears>0)
  const rigid=blow({speed:2.2},ldrc),sprung=blow({speed:2.2},wltoys)
  assert.ok(rigid.bent[1]>sprung.bent[1]&&abs(rigid.toe[1])>=abs(sprung.toe[1]))
  const bare=blow({speed:3,bare:true})
  assert.ok(bare.bent[1]>idle.bent[1]&&bare.gears>idle.gears)
  assert.ok(!sum(bare.dents)&&!bare.clips,'there is no shell to damage')
})

test('a landing loads the lowest wheels, or the shell when the car comes down on its roof',()=>{
  const flat={speed:2.4,roll:0,pitch:0,upturned:false},h=intact()
  landing(h,wltoys,flat)
  assert.ok(h.bent.every(v=>v>0&&v===h.bent[0])&&!sum(h.dents))
  const side=intact()
  landing(side,wltoys,{...flat,roll:.6})
  assert.ok(side.bent[1]>h.bent[1]&&side.bent[0]<h.bent[0],'right side down')
  const nose=intact()
  landing(nose,wltoys,{...flat,pitch:-.6})
  assert.ok(nose.bent[0]>h.bent[0]&&nose.bent[2]<h.bent[2],'nose down')
  const roof=intact()
  landing(roof,wltoys,{...flat,upturned:true})
  assert.ok(!sum(roof.bent)&&roof.dents.every(v=>v>0)&&roof.clips>0)
})

test('only a broken wheel is a total loss, everything else adds up below it',()=>{
  assert.equal(overall(intact()),0)
  const worst={toe:[.14,-.14,.14,.14],bent:[.99,.99,.99,.99],dents:[1,1,1,1],clips:1,gears:1}
  assert.ok(overall(worst,true)<1&&!wheelBroken(worst))
  assert.equal(overall({...intact(),bent:[0,0,1,0]}),1)
  assert.equal(repairTime(intact()),9)
  assert.equal(repairTime({...worst,bent:[1,1,1,1]},true),16)
  assert.ok(repairTime({...intact(),gears:.5})>9)
})

test('chipped teeth keep wearing under load, sound ones do not',()=>{
  const sound={...intact(),gears:.2},worn={...intact(),gears:.6}
  assert.equal(grind(sound,1,10),false)
  assert.equal(sound.gears,.2)
  assert.equal(grind(worn,1,5),true)
  assert.ok(worn.gears>.7)
  assert.equal(gearSlip(car({gears:.3})),0)
  assert.ok(gearSlip(car({gears:.6}))>.4)
  assert.equal(gearSlip(car({gears:.1},{gearBroken:true})),1)
})

test('the driver learns the worst fault and which way the car pulls',()=>{
  assert.equal(diagnose(car({})),null)
  assert.equal(diagnose(car({dents:[.1,0,0,0]})).level,0)
  assert.match(diagnose(car({toe:[.02,.03,0,0]})).text,/вправо/)
  assert.match(diagnose(car({toe:[.02,.03,0,0]})).advice,/влево/)
  assert.match(diagnose(car({toe:[-.03,-.02,0,0]})).text,/влево/)
  assert.match(diagnose(car({bent:[0,0,0,.4]})).text,/правая ступица/)
  assert.match(diagnose(car({bent:[1,0,0,0]},{broken:true})).text,/Сломан левый кулак/)
  assert.match(diagnose(car({gears:.7,toe:[.02,.03,0,0]})).text,/проскакивают/)
  assert.match(diagnose(car({gears:1},{gearBroken:true})).text,/Сорваны/)
  assert.match(diagnose(car({clips:.8})).text,/держится/)
  assert.match(diagnose(car({clips:1},{shell:{}})).text,/Слетел кузов/)
  // A host with the previous version sends only the flags.
  for(const flags of [{broken:true},{gearBroken:true},{shell:{}}])assert.ok(diagnose(car({},flags)).text)
})

test('the parts travel as small integers, and nonsense from the network is refused',()=>{
  assert.equal(pack(intact()),0)
  assert.deepEqual(unpack(0),intact())
  const h=blow({speed:4.4,fx:-.87,fz:-.5,drive:.7}),row=JSON.parse(JSON.stringify(pack(h))),back=unpack(row)
  for(const k of ['toe','bent','dents'])for(let i=0;i<4;i++)near(back[k][i],h[k][i],k==='dents'?.01:.001)
  near(back.clips,h.clips,.01);near(back.gears,h.gears,.001)
  // A wheel that has not broken yet must not arrive broken.
  assert.ok(!wheelBroken(unpack(pack({...intact(),bent:[.9999,0,0,0]}))))
  assert.ok(wheelBroken(unpack(pack({...intact(),bent:[1,0,0,0]}))))
  for(const bad of [null,1,'x',[],row.slice(1),[...row,0],row.with(0,2000),row.with(5,-1),row.with(6,1001),row.with(9,.5),row.with(12,NaN),row.with(13,'3')])
    assert.equal(unpack(bad),null,JSON.stringify(bad))
  const own=intact(),{toe}=own
  copy(own,h)
  assert.deepEqual(own,h)
  assert.ok(own.toe===toe&&own.toe!==h.toe,'the guest replays damage on a copy')
})

test('harm depends on the crash, not on the side or on the phase of a time step',()=>{
  const hit=(yaw,gap)=>{
    const race=createRace(lane(),[{model:'wltoys'}]),[c]=race.cars
    const reach=abs(sin(yaw))*.0725+abs(cos(yaw))*.03+.01,side=Math.sign(yaw)
    Object.assign(c,{yaw,z:side*(.499-reach-gap),vx:4.4*cos(yaw),vz:4.4*sin(yaw),speed:4.4,u:4.4,duty:1})
    while(!c.impact)stepRace(race,[{throttle:1}])
    return pack(c.harm)
  }
  const first=hit(PI/3,0)
  for(let gap=.004;gap<.036;gap+=.004)hit(PI/3,gap).forEach((v,i)=>near(v,first[i],1))
  const [fl,fr,rl,rr,...rest]=hit(-PI/3,0),swap=r=>[r[1],r[0],r[3],r[2]]
  assert.deepEqual([-fr,-fl,-rr,-rl].map(v=>v||0),first.slice(0,4))
  assert.deepEqual([...swap(rest),...swap(rest.slice(4)),...rest.slice(8)],first.slice(4))
})

test('repeated crashes on one corner wear a car out part by part, long before it fails',()=>{
  for(const model of ['ldrc','wltoys']){
    const race=createRace(lane(),[{model}]),[c]=race.cars,order=[]
    const note=(name,happened)=>happened&&!order.includes(name)&&order.push(name)
    let before=0,blows=0
    while(!c.gearBroken&&!c.broken){
      crash(race,specs[model].maxSpeed,PI/3)
      assert.ok(++blows<40&&c.damage>before,'crash '+blows)
      before=c.damage
      note('pull',abs(pull(c.harm))>.009);note('shell',c.shell);note('slip',gearSlip(c)>.1);note('failed',c.gearBroken||c.broken)
    }
    assert.ok(blows>3,model+' lasted for '+blows)
    assert.deepEqual([order.slice(0,2).sort().join(),...order.slice(2)],['pull,shell','slip','failed'])
  }
})

test('a bent steering rod pulls the car aside, and the driver can hold it',()=>{
  for(const model of ['ldrc','wltoys']){
    const run=(toe,steer)=>{
      const race=createRace(lane(20),[{model}]),[c]=race.cars
      c.harm.toe=toe
      const x=c.x
      while(c.x-x<2)stepRace(race,[{throttle:.4,steer}])
      return c.z
    }
    near(run([0,0,0,0],0),0,1e-6)
    assert.ok(run([.02,.03,0,0],0)>.15,'to the right')
    assert.ok(run([-.03,-.02,0,0],0)<-.15,'to the left')
    assert.ok(abs(run([.02,.03,0,0],-.025/specs[model].steer))<.02,'held straight')
  }
})

test('a bent hub rubs, slows the car down and turns it to its side',()=>{
  const run=(bent,time=2)=>{
    const race=createRace(lane(20),[{model:'ldrc'}]),[c]=race.cars
    c.harm.bent=bent
    stepRace(race,[{throttle:1}],time)
    return c
  }
  const sound=run([0,0,0,0]),bent=run([0,.7,0,0])
  assert.ok(bent.speed<.97*sound.speed,bent.speed+' of '+sound.speed)
  assert.ok(bent.z>.02&&run([.7,0,0,0]).z<-.02)
  // Brakes and drag together never push the car backwards.
  const race=createRace(lane(20),[{model:'ldrc'}]),[c]=race.cars
  c.harm.bent=[.9,.9,.9,.9]
  stepRace(race,[{throttle:1}],1)
  for(let i=0;i<240;i++){
    stepRace(race,[{brake:1}])
    assert.ok(c.u>-1e-6)
  }
  near(c.speed,0,1e-6)
})

test('worn teeth skip under full throttle more than under a gentle one and strip in the end',()=>{
  const reach=(gears,throttle)=>{
    const race=createRace(lane(),[{model:'wltoys'}]),[c]=race.cars
    c.harm.gears=gears
    stepRace(race,[{throttle}],.35)
    return c.speed
  }
  const hard=reach(.7,1)/reach(0,1),soft=reach(.7,.3)/reach(0,.3)
  assert.ok(hard<.85&&soft>hard,hard+' and '+soft)
  const race=createRace(lane(),[{model:'wltoys'}]),[c]=race.cars
  c.harm.gears=.99
  c.damage=overall(c.harm)
  stepRace(race,[{throttle:1}],1)
  assert.ok(c.gearBroken&&!c.broken&&c.damage>.45)
})

test('a broken wheel stops the car on that corner until the pit stop renews everything',()=>{
  const race=createRace(lane(),[{model:'wltoys'}]),[c]=race.cars
  crash(race,4.58,PI/3)
  c.harm.bent[1]=.999
  crash(race,4.58,PI/3)
  assert.ok(c.broken&&c.damage===1)
  recover(race,c)
  const {progress}=c
  stepRace(race,[{throttle:1,steer:1}],2)
  near(c.progress,progress)
  assert.ok(c.speed===0&&c.roll>.05&&c.pitch<-.03,'leans on the front right corner')
  stepRace(race,[{pit:true}])
  assert.ok(c.inPit&&c.repair>12&&c.repair<=16)
  stepRace(race,[],16.1)
  assert.deepEqual(c.harm,intact())
  assert.ok(!c.broken&&!c.gearBroken&&!c.shell&&!c.damage&&!c.inPit)
  stepRace(race,[{throttle:1}],.5)
  assert.ok(c.speed>1)
})

test('a bot holds a pulled car on the track and repairs it only when that saves time',()=>{
  const start=(harm,laps)=>{
    const race=createRace(getTrack('arena'),[{model:'ldrc',ai:3}],laps),[c]=race.cars
    stepRace(race,[],2)
    Object.assign(c.harm,harm)
    c.damage=overall(c.harm)
    stepRace(race,[],1)
    return {race,c}
  }
  const {race,c}=start({toe:[.05,.09,0,0]},1)
  while(!c.finished&&race.time<60)stepRace(race)
  assert.ok(c.finished&&!c.resets&&!c.impact)
  assert.ok(start({bent:[0,.8,0,0]},6).c.inPit,'six slow laps ahead')
  assert.ok(!start({bent:[0,.8,0,0]},1).c.inPit,'the finish is near')
})
