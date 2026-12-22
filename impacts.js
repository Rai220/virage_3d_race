// Horizontal rigid-body impulses in world coordinates (SI). Positive yaw turns
// from +X toward +Z. Each chassis has four rounded corners, radius 10 mm.
const {min,max,abs,cos,sin,hypot,sign}=Math
const radius=.010
const clamp=(x,a,b)=>max(a,min(b,x))
const inertia=b=>b.mass*(b.length*b.length+b.width*b.width)/12
// The last contact, for the damage model: a point on the surface of the first
// car and of the second one, both from their centres, in world axes. The
// normal points from the first car into the second one or into the rail.
export const contact={ax:0,az:0,bx:0,bz:0,nx:0,nz:0}

// Normal points from A into B. A rail is the infinite-mass case. Solve for
// velocity at the contact point, including the tangential velocity due to yaw.
function impulse(a,A,b,B,px,pz,nx,nz,restitution,friction) {
  const ax=px-a.x,az=pz-a.z,bx=b?px-b.x:0,bz=b?pz-b.z:0
  const wa=ax*nz-az*nx,wb=bx*nz-bz*nx
  const vx=a.vx-(b?b.vx:0),vz=a.vz-(b?b.vz:0)
  const approach=vx*nx+vz*nz+wa*a.yawRate-(b?wb*b.yawRate:0)
  if(approach<=0)return 0
  const ia=1/inertia(A),ib=b?1/inertia(B):0,im=1/A.mass+(b?1/B.mass:0)
  // Normal restitution and tangential sticking are coupled by rotation.
  // Solve both directions together, then apply the Coulomb limit for sliding.
  const ta=ax*nx+az*nz,tb=bx*nx+bz*nz
  const slip=vz*nx-vx*nz+ta*a.yawRate-(b?tb*b.yawRate:0)
  const kn=im+wa*wa*ia+wb*wb*ib,kt=im+ta*ta*ia+tb*tb*ib
  const coupling=wa*ta*ia+wb*tb*ib, target=(1+restitution)*approach
  let tangent=(slip*kn-target*coupling)/(kn*kt-coupling*coupling)
  let normal=(target-coupling*tangent)/kn
  if(abs(tangent)>friction*normal){
    const ratio=sign(tangent)*friction
    normal=target/(kn+ratio*coupling)
    tangent=ratio*normal
  }
  const jx=nx*normal-nz*tangent,jz=nz*normal+nx*tangent
  a.vx-=jx/A.mass;a.vz-=jz/A.mass
  a.yawRate-=(wa*normal+ta*tangent)*ia
  if(b){
    b.vx+=jx/B.mass;b.vz+=jz/B.mass
    b.yawRate+=(wb*normal+tb*tangent)*ib
  }
  return normal
}

// Separating-axis test on the four face normals. The centres of the rounded
// corners form the inner rectangles. Clip their facing edges in the common
// tangent frame to obtain the lever arm, including overlap of parallel faces.
export function carContact(a,A,b,B){
  const dx=b.x-a.x,dz=b.z-a.z
  if(dx*dx+dz*dz>.19*.19||abs(a.y-b.y)>.048)return 0
  const ac=cos(a.yaw),as=sin(a.yaw),bc=cos(b.yaw),bs=sin(b.yaw)
  const ax=A.length*.5-radius,az=A.width*.5-radius
  const bx=B.length*.5-radius,bz=B.width*.5-radius
  let depth=Infinity,nx=0,nz=0,sideA=0
  for(let i=0;i<4;i++){
    const u=i<2?ac:bc,v=i<2?as:bs
    const x=i%2?-v:u,z=i%2?u:v
    const center=dx*x+dz*z
    const r1=ax*abs(x*ac+z*as)+az*abs(z*ac-x*as)
    const r2=bx*abs(x*bc+z*bs)+bz*abs(z*bc-x*bs)
    const amount=r1+r2+2*radius-abs(center)
    if(amount<=0)return 0
    if(amount<depth){
      const dir=center<0?-1:1
      nx=x*dir;nz=z*dir;depth=amount;sideA=r1
    }
  }
  const an=nx*ac+nz*as,at=nz*ac-nx*as,bn=nx*bc+nz*bs,bt=nz*bc-nx*bs
  const patch=(extent,angle,compression)=>abs(angle)<1e-10?extent:min(extent,compression/(2*abs(angle)))
  // The support interval of an undeformed bumper determines whether the
  // corners meet at all. Only then compute the width of the compressed patch.
  const normal=sideA+radius-depth*.5
  let px=0,pz=0
  for(let pass=0;pass<2;pass++){
    const compression=pass?min(depth,.003):0
    const af=abs(an)<abs(at)?patch(ax,an,compression):0, ar=af?0:patch(az,at,compression)
    const bf=abs(bn)<abs(bt)?patch(bx,bn,compression):0, br=bf?0:patch(bz,bt,compression)
    const ta=-sign(an)*(ax-af)*at+sign(at)*(az-ar)*an
    const tb=dz*nx-dx*nz+sign(bn)*(bx-bf)*bt-sign(bt)*(bz-br)*bn
    const spanA=af*abs(at)+ar*abs(an),spanB=bf*abs(bt)+br*abs(bn)
    const lo=max(ta-spanA,tb-spanB),hi=min(ta+spanA,tb+spanB)
    const along=(lo+hi)*.5
    px=a.x+nx*normal-nz*along
    pz=a.z+nz*normal+nx*along
    if(!pass&&lo>hi&&depth<2*radius){
      // Only two round corners can meet. A diagonal gap is not a collision.
      const t=sign(tb-ta)*(lo-hi),n=2*radius-depth,d=hypot(t,n)
      if(d>=2*radius)return 0
      depth=2*radius-d
      const x=(n*nx-t*nz)/d
      nz=(n*nz+t*nx)/d;nx=x
      break
    }
  }
  const j=impulse(a,A,b,B,px,pz,nx,nz,.23,.31)
  const wa=B.mass/(A.mass+B.mass),half=depth*.5
  contact.nx=nx;contact.nz=nz
  contact.ax=px-a.x+nx*half;contact.az=pz-a.z+nz*half
  contact.bx=px-b.x-nx*half;contact.bz=pz-b.z-nz*half
  a.x-=nx*depth*wa;a.z-=nz*depth*wa
  b.x+=nx*depth*(1-wa);b.z+=nz*depth*(1-wa)
  return j
}

// The wheel-side of each EVA rail is a short bevel. A bumper grazing the
// edge slides on the foam; a deep, fast strike can vault over it.
export function railContact(c,b,p,width){
  const side=sign(p.d),co=cos(p.yaw),si=sin(p.yaw)
  const nx=-si*side,nz=co*side
  const f=sin(c.yaw-p.yaw)*side,r=cos(c.yaw-p.yaw)*side
  const hx=b.length*.5-radius,hz=b.width*.5-radius
  const depth=abs(p.d)+abs(f)*hx+abs(r)*hz+radius-width*.5
  if(depth<=0)return 0
  // The contact patch moves from the middle of a flat bumper to its loaded corner.
  const lever=hx*clamp(f/.12,-1,1)*r-hz*clamp(r/.15,-1,1)*f
  const speed=c.vx*nx+c.vz*nz
  const closing=speed+lever*c.yawRate
  const hit=max(0,closing)/Math.sqrt(1+lever*lever*b.mass/inertia(b))
  const reach=width*.5-abs(p.d)
  contact.nx=nx;contact.nz=nz
  contact.ax=nx*(reach+depth)+nz*lever;contact.az=nz*(reach+depth)-nx*lever
  if(speed>(b.suspension?2.22:1.65)&&hit>1.4){
    c.offTrack=true
    c.y=.001
    c.vy=min(2.1,(b.suspension ? .46 : .57)*speed)
    // A blow across the sill primarily rolls the body. A nose-first
    // collision raises the front. Express the axis in the car's frame.
    const rate=min(6*speed,19/c.vy)
    c.rollRate=-r*rate
    c.pitchRate=f*rate
    // Keep momentum down the rail instead of halving all velocity components.
    const tangential=(c.vz*nx-c.vx*nz)*.78
    c.vx=nx*speed*.51-nz*tangential
    c.vz=nz*speed*.51+nx*tangential
    c.yawRate*=.4
    return hit
  }
  const px=c.x+nx*reach+nz*lever,pz=c.z+nz*reach-nx*lever
  impulse(c,b,null,null,px,pz,nx,nz,.22,.32)
  c.x-=nx*depth;c.z-=nz*depth;c.d=p.d-side*depth
  return hit
}
