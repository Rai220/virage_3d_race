import test from 'node:test'
import assert from 'node:assert/strict'
import {createRace} from '../sim.js'
import {getTrack} from '../tracks.js'
import {fields,validFrame,predictor} from '../motion.js'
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
