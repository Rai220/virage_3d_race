// Driver's eye, in metres. The obstacles are conservative local-space bounds of
// the cap, torso, bent arms, radio and aerial in neighbour() in pilot.js.
// The original standing sightline determines when to sit back. Testing only the
// already improved view would cause a cycle of dipping in and out of cover.
const {min,max,cos,sin,PI,abs,atan2,hypot,exp}=Math
const boxes=[
  [-.15,.15,1.29,1.66,-.34,.05],
  [-.23,.23,.53,1.37,-.25,.18],
  [-.31,.31,.90,1.30,-.25,.05],
  [-.245,.245,.90,1.12,-.40,-.11],
  [-.15,.15,.90,1.17,-.51,-.30],
  [-.047,.047,1.08,1.31,-.54,-.45],
]
function obstructs(p,x,y,z,tx,ty,tz){
  // Invert the two rotations of the driver's mesh once per ray.
  const a=(x-p.x)*p.c+(z-p.z)*p.s, b=(tx-p.x)*p.c+(tz-p.z)*p.s
  const u=a*p.r+y*p.t,v=y*p.r-a*p.t,w=(z-p.z)*p.c-(x-p.x)*p.s
  const du=b*p.r+ty*p.t-u,dv=ty*p.r-b*p.t-v,dw=(tz-p.z)*p.c-(tx-p.x)*p.s-w
  const ix=1/(du||1e-9),iy=1/(dv||1e-9),iz=1/(dw||1e-9)
  for(const box of boxes){
    const x1=(box[0]-u)*ix,x2=(box[1]-u)*ix
    const y1=(box[2]-v)*iy,y2=(box[3]-v)*iy
    const z1=(box[4]-w)*iz,z2=(box[5]-w)*iz
    if(max(0,min(x1,x2),min(y1,y2),min(z1,z2))<=min(1,max(x1,x2),max(y1,y2),max(z1,z2)))return true
  }
  return false
}

const between=(k,lo,hi)=>max(lo,min(hi,k))
export class PilotView{
  constructor(){
    this.people=[]
    this.reach=this.hold=this.lean=this.velocity=0
  }
  update(race,car,aspect,crowd,dt,first){
    const {bounds:b,length}=race.track
    const club=race.track.id==='virage'
    const x=club?3.23*race.track.scale:(b.minX+b.maxX)*.5
    const home=b.maxZ+(club ? .65 : .77),height=1.50
    const count=crowd?race.cars.length-1:0
    let needed=0
    for(let i=0;i<count;i++){
      const p=this.people[i]??(this.people[i]={})
      const side=i%2?1:-1,slot=Math.floor(i/2)
      const phase=race.time*1.7+i
      p.x=x+side*(.67+slot*.53)+.039*sin(phase)
      p.z=home-.095-.045*cos(race.time*1.8+i)
      p.yaw=-side*(.29+slot*.09);p.pitch=.025*sin(phase)
      p.c=cos(p.yaw);p.s=sin(p.yaw);p.r=cos(p.pitch);p.t=sin(p.pitch)

      // Check a short sweep of the actual velocity, including skids. Step only
      // as far forward as needed to clear the obstacle and the width of the car.
      if((car.x-x)*side+.26*abs(car.vx)<.24+slot*.5)continue
      for(let n=0;n<4;n++){
        const lead=n*.085
        const cx=car.x+car.vx*lead,cz=car.z+car.vz*lead
        if(!obstructs(p,x,height,home,cx,car.y+.038,cz))continue
        // Walk back from the clear side. A gap between elbow and radio
        // is too small to count as a safe line of sight.
        let distance=.57
        while(distance>.09&&!obstructs(p,x,height,home-distance,cx,car.y+.038,cz))distance-=.05
        needed=max(needed,min(.61,distance+.095))
      }
    }
    this.people.length=count
    if(first){this.lean=this.reach=needed;this.hold=this.velocity=0}
    if(needed>=this.reach&&needed>0){
      this.reach=needed
      this.hold=.32
    }else{
      this.hold=max(0,this.hold-dt)
      if(!this.hold)this.reach=needed
    }
    // Critically damped head motion. Ease back more slowly once the
    // obstruction has cleared; the hold prevents a bob between neighbours.
    const rate=this.lean<this.reach?17:8
    const gap=this.lean-this.reach,coast=this.velocity+rate*gap
    const factor=exp(-dt*rate)
    this.lean=this.reach+(gap+coast*dt)*factor
    this.velocity=(this.velocity-coast*dt*rate)*factor
    if(this.lean<.0001){this.lean=0;this.velocity=0}
    this.x=x;this.z=home-this.lean;this.y=height
    const dx=car.x-x,dz=this.z-car.z
    const wide=length>30
    const distance=hypot(dx,dz)
    const azimuth=atan2(dx,max(.04,dz))
    const ahead=atan2(dx+car.vx*.075,max(.04,dz-car.vz*.075))
    const yawGoal=ahead*(wide?.96:.79)
    const tiltGoal=-atan2(height-car.y-.03,hypot(dx+car.vx*.075,dz-car.vz*.075))-.052
    const lensGoal=(wide?between(.23+1.04/max(.1,distance),.245,.51):.50)/min(1,aspect**.52)
    const f=first?1:1-exp(-dt*9)
    this.fov=first?lensGoal:this.fov+(lensGoal-this.fov)*f
    // Allow natural tracking lag, but keep the car clear of the bottom band
    // occupied by our own hands, and inside a narrow phone's horizontal FOV.
    const limit=.57*this.fov*min(1,aspect)
    const pan=first?yawGoal:this.pan+(yawGoal-this.pan)*f
    this.pan=between(pan,azimuth-limit,azimuth+limit)
    const elevation=-atan2(height-car.y-.03,max(.001,dx*sin(this.pan)+dz*cos(this.pan)))
    const tilt=first?tiltGoal:this.tilt+(tiltGoal-this.tilt)*f
    this.tilt=between(tilt,elevation-.32*this.fov,elevation+.12*this.fov)
    this.heading=this.pan-PI/2
  }
}
