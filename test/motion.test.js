import test from 'node:test'
import assert from 'node:assert/strict'
import {createRace} from '../sim.js'
import {getTrack} from '../tracks.js'
import {fields,validFrame,predictor,guestMotion,replayState} from '../motion.js'
import {validPilot} from '../pilotname.js'

const track=getTrack('oval'), config={model:'wltoys',esp:.35}
test('network · discard invalid state before overwriting timing or drawing',()=>{
  const race=createRace(track,[config,config],1)
  const cars=race.cars.map(c=>[fields.map(k=>c[k]),[],false,false,false,false,false,false,false,
    null,c.wheels.map(()=>[0,0,0,0,0,0])])
  const frame={time:1,cd:0,cars}
  assert.equal(validFrame(frame,race),true)
  for(const corrupt of [
    a=>a[0][0]=Infinity,a=>a[0][9]=1e30,a=>a[0][1]=null,a=>a[1]=[.5],
    a=>a[10][0][1]=NaN,a=>a[9]=['x'],a=>a[7]={},a=>a[5]=true
  ]){
    const copy=structuredClone(frame)
    corrupt(copy.cars[1])
    assert.equal(validFrame(copy,race),false)
  }
  assert.equal(validFrame({...frame,time:{toString:0}},race),false)
  cars[1][0][18]=cars[1][0][19]=.98
  cars[1][1]=[.98]
  cars[1][5]=true
  assert.equal(validFrame(frame,race),true)
})

test('network · local preview responds to steering, never awards laps or drains batteries',()=>{
  const race=createRace(track,[config],1), car=race.cars[0]
  const preview=predictor(track,car.config)
  preview.input(40,{steer:0,throttle:1})
  preview.input(80,{steer:.6,throttle:1})
  const x=car.x
  preview.reset(car,100,40,0,0)
  preview.draw(car,112)
  assert.ok(car.x>x && car.steer>.01)
  assert.equal(car.laps.length,0)
  assert.equal(car.soc,1)
  assert.equal(car.damage,0)
  assert.equal(race.time,0)
  preview.draw(car,500)
  const last=car.x
  preview.draw(car,5000)
  assert.equal(car.x,last)
  car.repair=3
  preview.reset(car,200,160,0,0)
  car.x=x
  preview.draw(car,250)
  assert.equal(car.x,x)
})

test('network · public names require a pseudonym and reject contacts',()=>{
  for(const name of ['Лис','Мария 12','Ника_2','Пилот 501']) assert.ok(validPilot(name))
  for(const name of ['  ','a   b','Почта@mail.ru','тел 1234567','8 999 0000000','<b>','123',null,'\u202eПилот']){
    assert.equal(validPilot(name),false)
  }
})

function packet(race,time,ack,drive) {
  const cars=race.cars.map(c=>[fields.map(k=>c[k]),c.laps,c.flipped,c.offTrack,c.broken,
    c.finished,c.gearBroken,c.inPit,c.empty,null,c.wheels.map(()=>[0,0,0,0,0,0])])
  return {time,cd:0,cars,ack,drive}
}

test('network · presentation follows host time through bursts at 30, 60 and 120 Hz',()=>{
  for(const fps of [30,60,120]){
    const race=createRace(track,[config,config],3)
    const motion=guestMotion(race,1,true)
    const c=race.cars[0]
    c.speed=c.vx=2
    let next=0,previous
    const delays=[15,17,110,28,23,32,75,13,15,30]
    for(let frame=0;frame<fps*3;frame++){
      const now=frame*1000/fps
      while(next*40+delays[next%delays.length]<=now){
        const t=next++*.04
        c.x=2*t
        motion.frame(packet(race,t),now)
      }
      const scene=motion.draw(now)
      if(now>400){
        const step=scene.cars[0].x-previous
        assert.ok(Math.abs(step*fps-2)<.28,'burst at '+fps+' Hz: '+step*fps)
      }
      previous=scene.cars[0].x
    }
  }
})

test('network · guest preview leaves authoritative pose, wheel angles, battery and timing untouched',()=>{
  const race=createRace(track,[config,config],3)
  const motion=guestMotion(race,1,true)
  const c=race.cars[1], drive=replayState(c,5)
  const original=JSON.stringify(race)
  motion.input(960,{steer:.9,throttle:.65,brake:0})
  motion.frame(packet(race,1,[0,960],[null,drive]),1000)
  const view=motion.draw(1016).cars[1]
  assert.notEqual(view.x,c.x)
  assert.ok(view.wheels[0].angle>0)
  assert.equal(JSON.stringify(race),original)
  const lastX=motion.draw(1180).cars[1].x
  assert.equal(motion.draw(1580).cars[1].x,lastX)
  motion.clear()
  assert.equal(motion.draw(1600),race)
  motion.frame(packet(race,2),1610)
  assert.equal(motion.draw(1620).cars[1].steer,0)
})

test('network · no blending through a reset, a pit stop or a finished race',()=>{
  const race=createRace(track,[config,config],1)
  const motion=guestMotion(race,1,true)
  const c=race.cars[1]
  for(const [i,event] of [{},{resets:1},{inPit:true,repair:9},{inPit:false,repair:0},
    {finished:true,finishTime:1.16,laps:[1.16]}].entries()){
    Object.assign(c,event)
    c.x+=.1
    motion.frame(packet(race,1+i*.04),i*40)
    const pose=motion.draw(i*40)
    assert.equal(pose.cars[1].x,c.x)
  }
})
