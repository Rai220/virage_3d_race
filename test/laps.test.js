import {test} from 'node:test'
import assert from 'node:assert/strict'
import {LapCoach} from '../laps.js'
import {createRace,stepRace} from '../sim.js'
import {tracks} from '../tracks.js'

test('sector times add up to official laps and the ghost is read-only',()=>{
  for(const t of tracks){
    const race=createRace(t,[{model:'ldrc',ai:2}],2)
    const c=race.cars[0],coach=new LapCoach()
    for(let i=0;i<15000&&!c.finished;i++){
      stepRace(race)
      coach.observe(race,c)
    }
    assert.equal(coach.sectors.length,2)
    coach.sectors.forEach((s,i)=>{
      assert.ok(s.every(x=>x>0))
      assert.ok(Math.abs(s.reduce((a,b)=>a+b)-c.laps[i])<.000001)
    })
    assert.equal(coach.best,Math.min(...c.laps))
    const pose=coach.ghost(1.5)
    assert.ok(Number.isFinite(pose.yaw)&&Number.isFinite(pose.x))
    pose.x=-1000
    assert.ok(coach.ghost(1.5).x>-1)
    assert.equal(coach.ghost(100),null)
  }
})
