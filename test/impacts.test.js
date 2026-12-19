import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carContact, railContact } from '../impacts.js'
import { specs } from '../sim.js'

const { ldrc, wltoys } = specs
const { sin, cos, abs, hypot, PI } = Math
const car = (args={}) => ({x:0, z:0, y:0, vx:0, vz:0, yaw:0, yawRate:0, offTrack:false, ...args})
const inertia = b => b.mass * (b.length**2 + b.width**2) / 12
const kinetic = (c,b) => .5 * (b.mass * (c.vx**2 + c.vz**2) + inertia(b) * c.yawRate**2)
const near = (a,b,tol=1e-9) => assert.ok(abs(a-b)<=tol, `${a} differs from ${b}`)

test('bumper to bumper: restitution, no spin and no impulse when separating', () => {
  const a=car({vx:2}), b=car({x:ldrc.length-.001})
  const j=carContact(a,ldrc,b,ldrc)
  near(j, ldrc.mass*(2-a.vx))
  near(a.vx+b.vx, 2)
  near(b.vx-a.vx, .23*2)
  near(a.yawRate, 0)
  near(b.yawRate, 0)
  near(b.x-a.x, ldrc.length)
  b.x-=.0001
  const speed=[a.vx,b.vx]
  assert.equal(carContact(a,ldrc,b,ldrc), 0)
  assert.deepEqual([a.vx,b.vx], speed)
  near(b.x-a.x, ldrc.length)
})

test('a tiny heading error must not turn a centred bumper hit into a corner impact', () => {
  for (const yaw of [-1e-5,1e-5]) {
    const a=car({vx:2}), b=car({x:ldrc.length-.001,yaw})
    carContact(a,ldrc,b,ldrc)
    assert.ok(b.vx > a.vx, 'bumpers still closing')
    assert.ok(abs(a.yawRate)<.1 && abs(b.yawRate)<.1, 'unexpected spin on a centred hit')
  }
})

test('rounded corners miss across a diagonal gap and separate radially on contact', () => {
  // At both poses the rectangular bounding boxes overlap on both axes.
  const radius=.010
  const diagonal=gap => car({x:ldrc.length-2*radius+gap,z:ldrc.width-2*radius+gap})
  const a=car({vx:2}), miss=diagonal(.016)
  const before=[{...a},{...miss}]
  assert.equal(carContact(a,ldrc,miss,ldrc),0)
  assert.deepEqual([a,miss],before)
  const b=diagonal(.013)
  assert.ok(carContact(a,ldrc,b,ldrc)>0)
  assert.ok(b.vx>0 && b.vz>0)
  near(a.x,a.z)
  const gapX=b.x-a.x-(ldrc.length-2*radius), gapZ=b.z-a.z-(ldrc.width-2*radius)
  near(hypot(gapX,gapZ),2*radius)
  const airborne=car({x:.1,y:.09})
  assert.equal(carContact(a,ldrc,airborne,ldrc),0)
  assert.equal(airborne.vx,0)
})

test('oblique impacts conserve momentum, dissipate energy and are independent of pair order', () => {
  // Angular momentum is evaluated at the positions where the impulse was
  // applied, before the separate overlap correction translates the centres.
  const moment=(c,b,p) => inertia(b)*c.yawRate+b.mass*(p.x*c.vz-p.z*c.vx)
  let impacts=0
  for(let i=0;i<96;i++){
    const angle=i*PI/48
    const p=car({yaw:angle*.87, vx:2.5*cos(angle), vz:2.5*sin(angle), yawRate:7*sin(3*angle)})
    const q=car({x:.114*cos(angle), z:.114*sin(angle), yaw:angle*1.61,
      vx:-.7*cos(angle+.3),vz:-.7*sin(angle+.3),yawRate:-4*cos(2*angle)})
    const a={...p}, b={...q}, reverseA={...p}, reverseB={...q}
    const j=carContact(a,ldrc,b,wltoys)
    near(j,carContact(reverseB,wltoys,reverseA,ldrc))
    assert.ok(j>=0)
    if(j>0)impacts++
    for(const k of ['x','z','vx','vz','yawRate']){
      near(a[k],reverseA[k])
      near(b[k],reverseB[k])
      if(k!=='yawRate')near(ldrc.mass*a[k]+wltoys.mass*b[k],ldrc.mass*p[k]+wltoys.mass*q[k])
    }
    near(moment(a,ldrc,p)+moment(b,wltoys,q),moment(p,ldrc,p)+moment(q,wltoys,q))
    assert.ok(kinetic(a,ldrc)+kinetic(b,wltoys) <= kinetic(p,ldrc)+kinetic(q,wltoys)+1e-10)
  }
  assert.ok(impacts>=60, 'expected a range of genuine oblique contacts')
})

test('a glancing strike keeps forward momentum and slides along either rail at any track angle', () => {
  for(const side of [-1,1]) for(const yaw of [0,.6,PI/2,PI]){
    const d=side*.4592, nx=-sin(yaw)*side, nz=cos(yaw)*side
    const c=car({yaw, x:nx*abs(d), z:nz*abs(d), vx:2*cos(yaw)+.25*nx, vz:2*sin(yaw)+.25*nz})
    const before=kinetic(c,ldrc)
    assert.ok(railContact(c,ldrc,{yaw,d},1)>0)
    const along=c.vx*cos(yaw)+c.vz*sin(yaw)
    assert.ok(along>1.7 && along<2)
    assert.ok(c.vx*nx+c.vz*nz < 0)
    assert.ok(kinetic(c,ldrc)<before && !c.offTrack)
    near(c.d, side*(.5-ldrc.width/2))
    near(c.x*nx+c.z*nz, abs(c.d))
  }
})

test('friction may not drive the impacted corner back into the rail', () => {
  for(const side of [-1,1]){
    const c=car({z:side*.421,yaw:side*.65,vz:side*1.5})
    const initial=kinetic(c,ldrc)
    assert.ok(railContact(c,ldrc,{yaw:0,d:c.z},1)>0)
    assert.ok(!c.offTrack && kinetic(c,ldrc)<initial)
    // Velocity of the actual corner includes chassis yaw around the centre.
    const x=(ldrc.length/2-.010)*cos(.65)-(ldrc.width/2-.010)*sin(.65)
    const inward=side*(c.vz+x*c.yawRate)
    assert.ok(inward<=1e-8, `corner still closing at ${inward} m/s`)
  }
})

test('rail vault transfers energy into vertical motion and rotation without creating energy', () => {
  for(const b of [ldrc,wltoys]) for(const side of [-1,1]){
    const c=car({z:side*.42,yaw:side*PI/2,vx:.8,vz:side*3})
    const before=kinetic(c,b)
    assert.ok(railContact(c,b,{yaw:0,d:c.z},1)>0)
    assert.ok(c.offTrack && c.vy>0 && c.vx>0 && side*c.vz>0)
    const roll=b.mass*(b.width**2+b.height**2)/12
    const pitch=b.mass*(b.length**2+b.height**2)/12
    const other=.5*(b.mass*c.vy**2+roll*c.rollRate**2+pitch*c.pitchRate**2)+b.mass*9.81*c.y
    assert.ok(kinetic(c,b)+other<before)
  }
})

test('the same physical rail gives the same roll whichever way the track is drawn', () => {
  const a=car({z:.46,vz:2.6}), b={...a}
  railContact(a,ldrc,{yaw:0,d:a.z},1)
  // Reverse only the parameterization. The wall and both world velocities are unchanged.
  railContact(b,ldrc,{yaw:PI,d:-b.z},1)
  assert.ok(a.offTrack && b.offTrack && abs(a.rollRate)>0)
  for(const key of ['vx','vy','vz','yawRate','pitchRate','rollRate'])near(a[key],b[key])
})

test('the compression patch cannot turn a sub-millimetre corner miss into an impact', () => {
  const a=car({vx:2}), b=car({x:.16954439896293763,z:.06188853676037011,yaw:.7})
  const start=[{...a},{...b}]
  assert.equal(carContact(a,ldrc,b,ldrc),0)
  assert.deepEqual([a,b],start)
})
