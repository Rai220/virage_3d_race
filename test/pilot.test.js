import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PilotView} from '../sight.js'
import {tracks,getTrack} from '../tracks.js'
import {createRace} from '../sim.js'

test('pilot leans past a neighbour, holds the clear view, then eases back',()=>{
  const t=getTrack('oval')
  const r=createRace(t,[{},{},{},{}]),car=r.cars[0]
  const eye=new PilotView(),dt=1/60
  const advance=(n,crowd=true)=>{
    for(let i=0;i<n;i++){
      const before=eye.lean
      eye.update(r,car,16/9,crowd,dt,false)
      assert.ok(Math.abs(eye.lean-before)<.05)
      r.time+=dt
    }
  }
  eye.update(r,car,16/9,true,dt,true)
  assert.equal(eye.lean,0)
  const home=eye.z
  const point=t.sample(.35*t.length)
  car.x=point.x;car.z=point.z
  advance(30,false)
  assert.equal(eye.lean,0)
  const pose={...car}
  advance(1)
  assert.ok(eye.lean>0&&eye.lean<.05)
  advance(30)
  assert.ok(eye.z<home-.20)
  assert.deepEqual(car,pose)
  const forward=eye.z
  car.x=t.sample(0).x;car.z=0
  advance(5)
  assert.ok(Math.abs(eye.z-forward)<.025)
  advance(100)
  assert.ok(Math.abs(eye.z-home)<.001)
  assert.equal(eye.y,1.5)
  car.x=point.x;car.z=point.z
  eye.update(r,car,16/9,true,dt,true)
  assert.ok(eye.lean>.2)
  eye.update(r,car,16/9,false,dt,true)
  assert.equal(eye.lean,0)
})

test('pilot view tracks a fast car above the radio on all circuits in both orientations',()=>{
  for(const t of tracks)for(const aspect of [16/9,390/844]){
    const r=createRace(t,Array.from({length:6},()=>({})))
    const c=r.cars[0],eye=new PilotView(),v=5,dt=1/30
    for(let i=0;i*dt*v<t.length;i++){
      const p=t.sample(i*dt*v)
      Object.assign(c,{x:p.x,z:p.z,vx:v*Math.cos(p.yaw),vz:v*Math.sin(p.yaw)})
      r.time=i*dt
      eye.update(r,c,aspect,true,dt,!i)
      const dx=c.x-eye.x,dz=c.z-eye.z,h=.03-eye.y
      const along=dx*Math.cos(eye.heading)+dz*Math.sin(eye.heading)
      const depth=along*Math.cos(eye.tilt)+h*Math.sin(eye.tilt)
      const x=(dz*Math.cos(eye.heading)-dx*Math.sin(eye.heading))/(depth*eye.fov*aspect)
      const y=(h*Math.cos(eye.tilt)-along*Math.sin(eye.tilt))/(depth*eye.fov)
      assert.ok(depth>0&&Math.abs(x)<.79&&y>-.18&&y<.5,t.id+' at '+p.s)
      assert.ok(eye.lean>=0&&eye.lean<=.611)
    }
  }
})
