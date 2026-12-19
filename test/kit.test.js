import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeKit} from '../kit.js'

const neutral={spin:0,differential:0,steer:0,bump:0,toe:0,camber:0}
for(const wl of [false,true]){
  test((wl?'K989':'LD2801')+' teaching rig · complete, finite geometry, working steering and suspension',()=>{
    const {parts,pins}=makeKit(wl)
    assert.equal(pins.length,wl?13:12)
    assert.equal(parts.some(p=>p.id===8),wl)
    assert.equal(new Set(pins.map(p=>p.id)).size,pins.length)
    for(const p of parts){
      assert.ok(pins.some(pin=>pin.id===p.id))
      assert.ok(p.vertices.length>0&&p.vertices.length%30===0)
      assert.ok(p.vertices.every(Number.isFinite))
      for(const sign of [-1,1]){
        const pose={spin:2,differential:.32,steer:sign*.44,bump:5,toe:sign*.12,camber:sign*.17}
        if(p.pose)assert.ok(p.pose(pose).flat().every(Number.isFinite))
      }
    }
    const wheels=parts.filter(p=>p.id===7)
    assert.equal(wheels.length,4)
    const [left,right]=wheels.filter(w=>w.pose(neutral)[0][0]>0)
    const incoming={...neutral,toe:.1}
    assert.ok(left.pose(incoming)[1][2]>0&&right.pose(incoming)[1][2]<0)
    const camber={...neutral,camber:-.1}
    assert.ok(left.pose(camber)[1][5]>0&&right.pose(camber)[1][5]<0)
    const raised={...neutral,bump:5}
    assert.equal(left.pose(raised)[0][1],13)
    assert.equal(right.pose(raised)[0][1],wl?18:13)
    const turn={...neutral,spin:.6,differential:.2}
    assert.equal(left.pose(turn)[1][0]!==right.pose(turn)[1][0],wl)
  })
}
