// Lesson model, in mm. The +X axis is the nose. +Z is the vehicle's right side.
// Components and power paths are schematic. See the photo references in LDRC.md and WLTOYS.md.
import {body} from './render.js'
const {sin,cos,PI,hypot}=Math
const tau=PI*2
const plus=(a,b,k=1)=>[a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k]
const norm=a=>a.map(x=>x/(hypot(...a)||1))
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const X=[1,0,0],Y=[0,1,0],Z=[0,0,1],O=[0,0,0]
const plastic=0x303844,black=0x171c24,blue=0x248cf4,chrome=0xb4c4d4,gold=0xd4a664,
  white=0xe4ecf7,red=0xeb393e,orange=0xff7816,yellow=0xffc127,tyre=0x252932
const identity=[...X,...Y,...Z]
function frame(d){
  const v=norm(d),w=norm(cross(v,Math.abs(v[1])>.97?Z:Y))
  return [d,cross(w,v),w]
}
function rotate(v,yaw,roll,spin){
  const x=v[0]*cos(spin)-v[1]*sin(spin), y=v[1]*cos(spin)+v[0]*sin(spin)
  const z=v[2]*cos(roll)+y*sin(roll)
  return [x*cos(yaw)-z*sin(yaw),y*cos(roll)-v[2]*sin(roll),z*cos(yaw)+x*sin(yaw)]
}
function transform(yaw=0,roll=0,spin=0){
  return [...rotate(X,yaw,roll,spin),...rotate(Y,yaw,roll,spin),...rotate(Z,yaw,roll,spin)]
}
function mesh(id,center,explode,parts,pose){
  const obj={id,center,explode,pose,vertices:[]}
  parts.push(obj)
  function face(a,b,c,d,color,metal=0){
    const n=norm(cross(plus(b,a,-1),plus(c,a,-1)))
    const rgb=[color>>16&255,color>>8&255,color&255].map(x=>x/255)
    for(const v of d?[a,b,c,a,c,d]:[a,b,c])obj.vertices.push(...v,...n,...rgb,metal)
  }
  function box(x,y,z,w,h,d,col,met=0){
    const a=x-w/2,b=x+w/2,c=y-h/2,e=y+h/2,f=z-d/2,g=z+d/2
    const p=[a,c,f],q=[b,c,f],r=[b,c,g],s=[a,c,g],P=[a,e,f],Q=[b,e,f],R=[b,e,g],S=[a,e,g]
    for(const v of [[P,S,R,Q],[s,p,q,r],[p,P,Q,q],[s,r,R,S],[p,s,S,P],[q,Q,R,r]])face(...v,col,met)
  }
  function rod(a,b,r,col,met=0,n=12,rb=r){
    const [,u,v]=frame(plus(b,a,-1))
    function p(center,r,i){return plus(plus(center,u,r*cos(tau*i/n)),v,r*sin(tau*i/n))}
    for(let i=0;i<n;i++){
      const A=p(a,r,i),B=p(b,rb,i),C=p(b,rb,i+1),D=p(a,r,i+1)
      face(A,D,C,B,col,met)
      face(a,D,A,null,col,met);face(b,B,C,null,col,met)
    }
  }
  const disc=(z,r,depth,col,met=0,n=24)=>rod([0,0,z-depth/2],[0,0,z+depth/2],r,col,met,n)
  function gear(r,depth,count,col,z=0){
    disc(z,r*.88,depth,col,.4,count*2)
    for(let i=0;i<count;i++){
      const p=(k,R,z)=>[sin(tau*(i+k)/count)*R,cos(tau*(i+k)/count)*R,z]
      const tooth=t=>[p(-.36,r*.84,t),p(-.22,r,t),p(.22,r,t),p(.36,r*.84,t)]
      const a=tooth(z-depth/2),b=tooth(z+depth/2)
      face(...a,col,.48);face(...b,col,.48)
      for(let j=0;j<3;j++)face(a[j],b[j],b[j+1],a[j+1],col,.48)
    }
    disc(z,r*.29,depth+.6,plastic,.25)
    disc(z,r*.13,depth+1,chrome,1)
  }
  function cable(points,col,r=.65){
    for(let i=1;i<points.length;i++)rod(points[i-1],points[i],r,col,.06,7)
  }
  return {obj,box,rod,disc,gear,face,cable}
}
function between(parts,id,a,b,offset,r,col,metal=.8,spring=false){
  const g=mesh(id,O,offset,parts,s=>{
    const from=a(s),ax=frame(plus(b(s),from,-1))
    return [from,ax.flat()]
  })
  g.rod(O,X,r,col,metal)
  if(spring){
    g.rod(O,[.48,0,0],1.3,black,.4)
    const pts=[]
    for(let k=0;k<=62;k++){
      const t=k/62
      pts.push([.05+.90*t,2.25*cos(t*6.5*tau),2.25*sin(t*6.5*tau)])
    }
    // An open helical wire over the shock piston. It shortens with the spring endpoints.
    for(let k=1;k<pts.length;k++){
      const p=pts[k-1],q=pts[k]
      const A=plus(p,X,.018),B=plus(q,X,.018),C=plus(q,X,-.018),D=plus(p,X,-.018)
      g.face(A,B,C,D,white,.75)
      g.face(p,q,plus(q,Y,.38),plus(p,Y,.38),chrome,.75)
    }
    for(const t of [.04,.96])g.rod([t-.032,0,0],[t+.032,0,0],2.8,plastic)
  }
}
export function makeKit(wl){
  const parts=[],pins=[]
  const B=wl?49:51.2,accent=wl?blue:yellow,rail=wl?0xb49167:plastic
  const part=(...args)=>mesh(...args.slice(0,3),parts,args[3])
  const pin=(id,point,dir)=>pins.push({id,point,dir})
  // Chassis plate, rails, body posts and bumpers.
  const base=part(0,[0,0,0],[0,-13,0])
  base.box(0,4,0,130,wl?1.6:3,54,rail,wl?.72:.1)
  base.box(0,5,0,73,3,62,rail,.5)
  for(const s of [-1,1]){
    base.box(0,7,s*29,68,4,1.8,black)
    base.box(68*s,6,0,16,4,44,plastic)
    if(wl){
      base.box(53*s,15,0,2,7,33,black)
      for(const k of [-1,1]){
        base.rod([53*s,13,14*k],[44*s,26,14*k],1.7,plastic)
        base.rod([44*s,26,14*k],[44*s,26,0],1.6,plastic)
      }
    }
    base.box(76*s,8,0,6,7,47,black)
    if(wl&&s===1)base.rod([68,8,0],[80,8,0],6,tyre)
    for(const k of [-1,1]){
      base.box(s*48,7,k*17,23,3,6,plastic)
      for(const x of [30,58,68]){
        base.rod([s*x,6,k*18],[s*x,9,k*18],1.45,chrome,1,8)
        base.box(s*x,9.1,k*18,1.55,.2,.45,black)
      }
      if(wl){
        base.rod([s*58,8,k*14],[s*58,s>0?27:38,k*14],1.45,black)
        base.rod([s*58,18,k*14],[s*58,20,k*14],2.35,plastic)
      }
    }
    if(!wl)base.box(s*B,12,0,11,12,44,plastic)
    else base.box(s*54,12,0,14,14,13,black)
  }
  if(!wl){
    base.box(0,8,1,74,6,58,plastic)
    base.box(36,18,0,9,14,47,black)
    base.box(7,15,16,24,6,16,black);base.box(-4,21,16,4,17,17,plastic)
  }
  pin(0,[-62,9,17],[0,-13,0])

  // Side-mounted 2S pouch or cylindrical 1S with a bottom hatch.
  const batt=part(1,[0,14,-17],[16,22,-34])
  if(wl){
    batt.box(0,0,0,51,13,21,0x0585df,.35)
    batt.box(1,6.8,0,42,.8,18,0x1e344f)
    batt.box(1,7.4,0,24,.6,11,0x1b6fc0)
    for(let i=0;i<4;i++)batt.box(-8+5*i,7.9,0,3,.5,6,0x8ef4dd)
    for(const k of [-1,1])batt.box(18*k,7,0,3,1.2,22,black)
  }else{
    batt.rod([-25,0,0],[25,0,0],6.6,0x56bd83,.26,24)
    for(const k of [-1,1])batt.rod([24.8*k,0,0],[25.3*k,0,0],5,chrome,1)
    batt.box(0,6.2,0,22,1,6,0x239957)
    const cover=part(0,[0,2,-10],[0,-28,-8])
    cover.box(0,0,0,61,1.2,32,black)
    for(let i=0;i<4;i++)cover.box(18+i*2,.8,0,.8,1,9,plastic)
  }
  for(const k of [-1,1])batt.cable([[22,3,k*3],[29,7,k*3],[28,13,k*2],[19,15,7+k]],k===1?red:black,1)
  batt.box(17,15,7,7,3.5,6,red)
  pin(1,[4,20,-17],[16,22,-34])

  const motorAt=wl?[-13,16,11]:[-33,20,-3],motorDir=[-8,25,39]
  const motor=part(2,motorAt,motorDir,()=>[O,transform(wl?PI/2:0)])
  motor.disc(0,9.1,23.5,chrome,1)
  motor.disc(-12.2,8.9,2.6,plastic)
  motor.disc(12,8.1,1,gold,.9)
  motor.disc(14,1.1,7,chrome,1)
  for(const k of [-1,1]){
    motor.box(4*k,8.6,5,2.2,.55,4,black)
    motor.box(4*k,5,-14,2,1.2,3,gold,.75)
    motor.cable([[4*k,5,-14],[5*k,9,-18],[5*k,12,-14],[k*3,12,-9]],k<0?red:black,.75)
  }
  pin(2,plus(motorAt,[0,9,0]),motorDir)
  const pPos=plus(motorAt,wl?[-16,0,0]:[0,0,16])
  part(3,pPos,motorDir,s=>[O,transform(wl?PI/2:0,0,s.spin*5)]).gear(3.2,4,9,white)
  const reduction=wl?[-29,13,0]:[-42.5,17,13],reductionOffset=[-27,23,14]
  part(3,reduction,reductionOffset,s=>[O,transform(wl?PI/2:0,0,-s.spin*1.6)]).gear(7.6,3,23,wl?plastic:orange)
  pin(3,plus(reduction,[0,7,0]),reductionOffset)

  const shaft=part(4,[0,13,0],[0,12,0],s=>[O,transform(0,s.spin*2.5)])
  shaft.rod([-B+3,0,0],[B-3,0,0],1.15,chrome,1)
  for(const side of [-1,1]){
    shaft.rod([(B-8)*side,0,0],[(B-3)*side,0,0],2.5,white,.2,10,3.2)
    shaft.rod([side*32,0,0],[side*36,0,0],2.3,gold,.85)
  }
  pin(4,[0,14,0],[0,12,0])
  const rise=(s,k,t)=>wl&&k===1&&t===1?s.bump:0
  const steer=(s,k,t)=>k===1?s.steer-t*s.toe:0
  for(const k of [-1,1]){
    const diff=part(5,[k*B,13,0],[k*23,24,0],s=>[O,transform(0,0,-s.spin)])
    diff.gear(6.5,2.6,18,wl?gold:orange)
    diff.disc(0,wl?4.4:2,wl?10:7,plastic,.32)
    for(const t of [-1,1]){
      diff.disc(6*t,2.2,3,chrome,.95)
      const hubPos=s=>[k*B,13+rise(s,k,t),t*31]
      const axOrigin=()=>[k*B,13,t*6]
      between(parts,5,axOrigin,hubPos,[k*23,24,0],1.36,chrome)
      const hub=part(6,O,[k*7,3,t*11],s=>[hubPos(s),transform(steer(s,k,t),k===1?t*s.camber:0)])
      hub.disc(0,4.5,6,plastic)
      hub.rod([0,-5,0],[0,5,0],2.8,wl?black:k===1?yellow:red)
      if(k===1)hub.box(-4,1,0,9,2,2.7,orange)
      const wheel=part(7,O,[0,0,t*25],s=>{
        const a=steer(s,k,t),r=k===1?t*s.camber:0
        const wheelAngle=s.spin-(wl?t*s.differential:0)
        return [plus(hubPos(s),rotate([0,0,5*t],a,r,0)),transform(a,r,-wheelAngle)]
      })
      const radius=wl?12.5:13
      wheel.disc(0,radius,8.5,tyre,.05,36)
      for(let i=0;i<28;i++){
        const point=(angle,z,r=radius+.13)=>[r*sin(angle),r*cos(angle),z]
        const a=i*tau/28
        wheel.face(point(a-.035,-3.8),point(a+.03,-3.8),point(a+.07,3.8),point(a,3.8),black)
      }
      const rim=wl?white:0x777f88
      for(const side of [-1,1]){
        wheel.disc(4.3*side,9.5,.36,rim,.75)
        wheel.disc(4.55*side,8.25,.28,black)
        for(let j=0;j<7;j++){
          const a=j*tau/7
          wheel.rod([0,0,4.83*side],[8.5*cos(a),8.5*sin(a),4.83*side],1.03,rim,.75,6)
        }
        wheel.disc(5*side,2.9,1.7,chrome,.95,6)
        wheel.disc(6*side,1.2,.45,plastic,0,6)
      }
      if(wl){
        if(k<0){
          between(parts,9,()=>[-40,14,t*11],()=>[-41,14,t*29],[0,10,t*10],1.2,plastic,.23)
          hub.box(4,1,0,9,2,2.7,plastic)
        }
        for(const dy of [-4,4]){
          const toePoint=s=>plus(hubPos(s),rotate([0,dy,-t*2],steer(s,k,t),k===1?t*s.camber:0,0))
          for(let dx of [-5,5])between(parts,8,()=>[k*B+dx,13+dy,t*8],toePoint,[0,2,t*6],1.35,plastic,.16)
        }
        between(parts,8,s=>[k*B-3,10+rise(s,k,t),t*26],()=>[k*B-3,26,t*14],[k*4,14,t*9],.76,chrome,.8,true)
      }
    }
  }
  pin(5,[-B,18,0],[-23,24,0])
  pin(6,[B,17,30],[7,3,11])
  pin(7,[B,19,-36],[0,0,-25])
  if(wl)pin(8,[-B,24,19],[-4,14,9])

  const slide=s=>-8*sin(s.steer)
  const rack=part(9,[B-8,14,0],[17,21,0],s=>[[0,0,slide(s)],identity])
  rack.box(0,0,0,3,2.6,54,orange,.3)
  for(let t of [-1,1]){
    rack.rod([0,-1,t*26],[0,2,t*26],2.3,black)
    rack.rod([0,2,t*26],[0,3,t*26],1.2,chrome,1)
    between(parts,9,s=>[B-8,14,t*26+slide(s)],s=>plus([B,14+rise(s,1,t),31*t],rotate([-8,0,0],steer(s,1,t),0,0)),[17,21,0],1.2,orange,.45)
  }
  pin(9,[B-8,17,8],[17,21,0])
  const servoCenter=[B-23,15,wl?15:6]
  const servo=part(10,servoCenter,[11,33,11])
  servo.box(0,0,0,18,14,12,wl?0x222a34:0x4169be,.3)
  servo.box(0,1,0,23,1.6,10,black)
  servo.box(0,7,0,16,2,11,plastic)
  servo.rod([4,7,0],[4,10,0],3,gold,1)
  const horn=part(10,plus(servoCenter,[4,10,0]),[11,33,11],s=>[O,transform(-s.steer)])
  horn.box(4,0,0,12,2,3.2,white);horn.rod([0,-1,0],[0,1.3,0],2.4,chrome,1)
  between(parts,9,s=>plus(servoCenter,[4+8*cos(s.steer),10,slide(s)]),s=>[B-8,15,servoCenter[2]+slide(s)],[14,26,6],1.12,white)
  pin(10,plus(servoCenter,[0,9,0]),[11,33,11])

  const boardPos=wl?[0,28,0]:[-15,22,-19]
  const pcb=part(11,boardPos,[-3,58,-5])
  pcb.box(0,0,0,wl?39:22,1.7,wl?22:16,0x14815c)
  for(let j=0;j<2;j++){
    pcb.box(-5+j*9,2,1,6,2,6,black)
    for(let f=-2;f<=2;f++)pcb.box(-5+j*9+f,1.2,1,.52,.8,8,gold,.7)
    pcb.box(-6+j*11,2,-6,7,4,3,white)
  }
  pcb.cable([[-4,1,-4],[-13,6,-5],[-15,19,1],[-14,24,2]],black,.57)
  pcb.cable([[5,2,6],[10,4,8],[14,-1,15],[16,-10,10]],red,.83)
  if(wl){
    const lid=part(11,[0,32,0],[17,74,-8])
    lid.box(0,0,0,40,2,23,plastic)
    for(let i=0;i<6;i++)lid.box(-10+i*4,1,3,2,1.2,10,black)
    for(let k of [-1,1])lid.box(0,-2,k*11,39,4,1.3,black)
    const brace=part(0,[0,23,0],[0,5,0])
    brace.box(0,0,0,99,1.8,7,gold,.95)
    for(let k of [-1,1])brace.box(k*43,0,0,14,1.6,21,gold,.93)
  }
  // Lap timing tag of the club. Its dim red lamp shines up through the windscreen.
  const tag=part(11,wl?[12,35,0]:[12,26,-6],wl?[34,92,2]:[26,68,8])
  tag.box(0,0,0,15,3.4,10,black)
  tag.box(-3,1.8,0,6,.4,7,white)
  tag.rod([3.5,1.7,0],[3.5,3.6,0],1.5,0xff3c2c,2)
  tag.cable(wl?[[-7,0,2],[-11,-1,4],[-14,-2,6]]:[[-7,0,-1],[-11,0,-5],[-17,-3,-8]],red,.45)
  pin(11,plus(boardPos,[0,4,4]),[-3,58,-5])
  const shell=part(12,O,[0,99,0])
  const meshData=body({model:wl?'wltoys':'ldrc',color:wl?'#2374f5':'#ffc013'},0).shell.buf
  for(let i=0;i<meshData.length;i+=27){
    const point=k=>meshData.slice(i+k,i+k+3).map(a=>a*1000)
    const rgb=meshData.slice(i+3,i+6).map(a=>Math.min(255,Math.round(a*255)))
    shell.face(point(0),point(9),point(18),null,(rgb[0]<<16)+(rgb[1]<<8)+rgb[2],.5)
  }
  pin(12,[-22,58,0],[0,118,0])
  return {parts,pins}
}
