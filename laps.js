// Coaching is entirely observational. It never changes forces, official timing or collisions.
export class LapCoach {
  constructor() {
    this.sectors=[]
    this.motorTemps=[]
    this.stripeTime=null
    this.start()
    this.best=Infinity
    this.frames=[]
  }
  start() {
    this.splits=[]
    this.path=[]
    this.cursor=0
    this.lastTime=0
    this.distance=0
  }
  observe(race,car) {
    const n=this.sectors.length, length=race.track.length
    const finished=car.laps.length>n
    const elapsed=finished?car.laps[n]:race.time-car.lapStart
    const s=car.progress-length*n
    // A reference lap from the club is a flying lap. Match the first
    // crossing even if the trainee waits on the grid after the signal.
    if(n===0&&this.stripeTime===null&&s>=0){
      const fraction=s===this.distance?1:-this.distance/(s-this.distance)
      this.stripeTime=this.lastTime+(elapsed-this.lastTime)*fraction
    }
    for(let i=this.splits.length+1;i<=2&&s>=length*i/3;i++){
      const fraction=(length*i/3-this.distance)/(s-this.distance)
      this.splits.push(this.lastTime+(elapsed-this.lastTime)*fraction)
    }
    this.distance=s
    this.lastTime=elapsed
    if(this.path.length<3600 && (!this.path.length||elapsed-this.path[this.path.length-1].t>=.04||finished)){
      this.path.push({t:elapsed,x:car.x,z:car.z,yaw:car.yaw,y:car.y,roll:car.roll,pitch:car.pitch})
    }
    if(!finished)return
    const [a,b]=this.splits
    this.sectors.push([a,b-a,elapsed-b])
    this.motorTemps.push(car.motorTemp)
    if(elapsed<this.best && this.path.length<3600){
      this.best=elapsed
      this.frames=this.path
    }
    this.start()
  }
  ghost(t) {
    const frames=this.frames
    if(frames.length<2||t>=this.best)return null
    while(this.cursor<frames.length-2&&t>frames[this.cursor+1].t)this.cursor++
    const a=frames[this.cursor],b=frames[this.cursor+1]
    const mix=Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t||1)))
    const angle=b.yaw-a.yaw
    const c={yaw:a.yaw+Math.atan2(Math.sin(angle),Math.cos(angle))*mix}
    for(const key of ['x','z','y','roll','pitch'])c[key]=a[key]+(b[key]-a[key])*mix
    return c
  }
}
