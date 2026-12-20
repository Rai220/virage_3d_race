// Canvas 2D for devices without WebGL. Paint the course only on setup or line changes.
import {specs} from './sim.js'

// Club track is defined by its two actual boundaries. Both shapes are baked
// once, leaving only the cars to be drawn on the frame loop.
function clubSurface(m,t) {
  const s=t.scale, half=t.half
  const path=rail=>{
    m.beginPath()
    for (const p of rail.points) m.lineTo(p.x,p.z)
    m.closePath()
  }
  const fill=(color,x,z,w,h)=>{
    m.fillStyle=color
    m.fillRect(x*s,z*s,w*s,h*s)
  }
  const dot=(color,x,z,r)=>{
    m.fillStyle=color
    m.beginPath()
    m.arc(x,z,r*s,0,Math.PI*2)
    m.fill()
  }
  const stroke=(color,w)=>{
    m.strokeStyle=color
    m.lineWidth=w
    m.stroke()
  }
  const [outer,inner]=t.rails
  path(outer)
  m.save()
  m.clip()
  // Nine by six foam tiles. Leave the joins subtle at both camera scales.
  for (let i=0; i<9; i++) for (let j=0; j<6; j++) {
    const k=Math.round(3*Math.sin(i*3+j*5))
    fill('rgb('+(77+k)+','+(73+k)+','+(69+k)+')',i*.5,j*.5,.502,.502)
    fill('#00000028',i*.5,j*.5,.003,.5)
    fill('#00000028',i*.5,j*.5,.5,.003)
  }
  m.restore()
  path(inner)
  m.fillStyle='#aaa49b'
  m.fill()
  // Small static noise tile. No downloads or per-frame random calls.
  const grain=document.createElement('canvas')
  grain.width=grain.height=96
  const ctx=grain.getContext('2d'), image=ctx.createImageData(96,96)
  let seed=123
  for(let i=0;i<image.data.length;i+=4){
    seed=seed*16807%2147483647
    image.data[i]=image.data[i+1]=image.data[i+2]=seed%256
    image.data[i+3]=17
  }
  ctx.putImageData(image,0,0)
  m.save()
  m.setTransform(1,0,0,1,0,0)
  m.fillStyle=m.createPattern(grain,'repeat')
  m.fillRect(0,0,m.canvas.width,m.canvas.height)
  m.restore()

  // Desaturated parked shells have no marker or race number.
  const paint=['#d99c49','#4f7cb0','#dee3dc','#a4779e','#bed950','#e0794b',
               '#d5d2ca','#80b8ce','#a095b3','#698c70','#a2afcc','#56575b']
  paint.forEach((color,i)=>{
    const j=i%2
    m.save()
    m.translate((3.135+.227*j)*s,(1.205+.142*Math.floor(i/2)+.054*j)*s)
    m.rotate(.36)
    fill('#363335a0',-.082,-.039,.168,.085)
    fill(color,-.08,-.037,.16,.074)
    fill('#293440',-.049,-.03,.086,.06)
    fill(color,-.032,-.025,.046,.05)
    fill('#25252a',-.079,-.039,.012,.078)
    m.restore()
  })
  for(let k=0;k<6;k++){
    const x=(1.08+(k%3)*.061)*s,z=(1.09+Math.floor(k/3)*.057)*s
    dot('#26262c',x,z,.023)
    dot(k<3?'#3495bc':'#5b5c62',x,z,.014)
    dot('#19191c',x,z,.007)
  }
  for(const rail of t.rails){
    path(rail)
    stroke('#14131660',2*half+.026*s)
    stroke('#8b8785',2*half)
    stroke('#e0deda',2*half-.007*s)
    // Colour curves only, including the little rounded tips of the dividers.
    const points=rail.points
    m.beginPath()
    for(let i=0;i<points.length;i++){
      const p=points[i], q=points[(i+1)%points.length]
      if(!p.k)continue
      if(!i||!points[i-1].k)m.moveTo(p.x,p.z)
      m.lineTo(q.x,q.z)
    }
    stroke('#fa3958',2*half-.007*s)
    let prev=null
    for(const p of points){
      const u=(Math.abs(Math.cos(p.yaw))>.8?p.x:p.z)/s
      if(!p.k&&Math.abs(u-.125-Math.round((u-.125)*4)/4)>.008)continue
      if(prev&&Math.hypot(prev.x-p.x,prev.z-p.z)<(Math.abs(p.k)*s>4?.105:.195)*s)continue
      dot('#37353a',p.x,p.z,.015)
      m.beginPath()
      m.moveTo(p.x-.009*s,p.z-.006*s)
      m.lineTo(p.x+.009*s,p.z+.006*s)
      stroke('#141419',.003*s)
      prev=p
    }
  }
  // The gantry is on the far straight, across from the painted start stripe.
  // Draw it into the underlay to keep every car visible during a crossing.
  const {x,z}=t.gate
  m.save()
  m.translate(x,z)
  fill('#10101442',-.011,-.448,.081,.91)
  fill('#17171b',-.032,-.45,.064,.90)
  for(const k of [-1,1]){
    fill('#121119',-.069,k*.45-.035,.138,.07)
    fill('#bc3337',-.047,k*.45-.019,.094,.038)
  }
  for(let i=0;i<36;i++)fill('#ebeae5',i%2?-.029:-.015,-.444+i*.0246,.014,.0246)
  m.restore()
}

export function createFallback(canvas) {
  const g = canvas.getContext('2d', {alpha:false})
  const map = document.createElement('canvas')
  let yaw, guide, left, top, width, depth

  function bake(t, line) {
    const b = t.bounds, w = t.width
    left = b.minX - .08
    top = b.minZ - .08
    width = b.maxX - left + .08
    depth = b.maxZ - top + .08
    const scale = Math.min(510, 1800 / Math.max(width, depth))
    map.width = Math.ceil(width * scale)
    map.height = Math.ceil(depth * scale)
    const m = map.getContext('2d')
    m.scale(map.width / width, map.height / depth)
    m.translate(-left, -top)
    m.lineJoin = 'round'
    function stroke(color, size) {
      m.strokeStyle = color
      m.lineWidth = size
      m.stroke()
    }
    if(t.rails){
      m.fillStyle='#88857e'
      m.fillRect(left,top,width,depth)
      clubSurface(m,t)
    }else{
      m.beginPath()
      for (const p of t.points) m.lineTo(p.x, p.z)
      m.closePath()
      stroke('#111720', w + .079)
      stroke('#eaeef4', w + .064)
      m.setLineDash([.19, .19])
      stroke('#e73845', w + .064)
      m.setLineDash([])
      stroke('#242833', w)
      stroke('#bcc4cc', w - .018)
      stroke('#3c424c', w - .028)
      stroke('#484e58', w - .082)
    }
    const start = t.points[0], size = w / 16
    for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
      m.fillStyle = (i+j)%2 ? '#f8f9fa' : '#191f27'
      m.fillRect(start.x + (j-1)*size, start.z + (i-8)*size, size+.001, size+.001)
    }
    if (line) for (let s = .14; s < t.length-.08; s += .205) {
      const p = t.sample(s)
      m.save()
      m.translate(p.x, p.z)
      m.rotate(p.yaw)
      m.beginPath()
      m.moveTo(-.018,-.024)
      m.lineTo(.018,0)
      m.lineTo(-.018,.024)
      stroke('#ffdc57',.01)
      m.restore()
    }
    guide = line
  }

  function car(c, local, zoom) {
    const b = specs[c.config.model]
    g.save()
    g.translate(c.x,c.z)
    g.rotate(c.yaw)
    const scale = Math.max(.001, Math.min(.00165,.13 / zoom))
    g.scale(scale*b.length/.166, scale*b.width/.08)
    function rect(color,x,z,w,h) {
      g.fillStyle = color
      g.fillRect(x,z,w,h)
    }
    rect(c.y>.02?'#11161f66':'#11161fcc',-82,-35,168,84)
    if (c.wheels && !c.empty && !c.flipped && !c.shell && !c.y) {
      for(const side of [-1,1]){
        const glow=g.createLinearGradient(78,0,190,0)
        glow.addColorStop(0,'#e0f6ff44')
        glow.addColorStop(1,'#e0f6ff00')
        g.fillStyle=glow
        g.beginPath()
        g.moveTo(74,side*19);g.lineTo(74,side*29)
        g.lineTo(190,side*62);g.lineTo(190,side*5);g.fill()
        if (c.braking>.1 || c.reverse)
          rect(c.reverse?'#e9f7ff7f':'#ff473675',-107,side*24-9,30,18)
      }
    }
    g.scale(1+c.y, (1+c.y)*Math.max(.32,Math.abs(Math.cos(c.roll))))
    if(c.wheels)for(const [i,w] of c.wheels.entries()){
      g.save()
      g.translate((i<2?1:-1)*b.wheelbase*500,(i%2?1:-1)*37)
      g.rotate(w.angle)
      rect('#0c1017',-13,-6,26,12)
      rect('#626977',-9+Math.sin(w.spin)*5,-5,2,10)
      g.restore()
    }
    g.beginPath()
    g.moveTo(-79,-32)
    g.lineTo(-66,-40)
    g.lineTo(57,-40)
    g.lineTo(82,-30)
    g.lineTo(82,30)
    g.lineTo(57,40)
    g.lineTo(-66,40)
    g.lineTo(-79,32)
    g.closePath()
    g.strokeStyle = local ? '#fff' : '#101723'
    g.lineWidth = local ? 7 : 4
    g.stroke()
    g.fillStyle = c.flipped ? '#171d24' : c.config.color
    g.fill()
    const dark = '#142130'
    rect(dark,-62,-30,27,60)
    rect(dark,7,-33,32,66)
    rect('#455874',30,-27,5,54)
    rect(dark,-79,-39,9,78)
    for (const k of [-1,1]) {
      rect(dark,-37,k*30-4,50,8)
      rect('#fff',71,k*21-8,9,16)
      rect(c.reverse?'#efffff':c.braking>.1?'#ff4845':'#a42236',-74,k*27-8,10,16)
    }
    if (c.shell) {
      rect('#19212c',-72,-34,144,68)
      rect('#9aa2ae',-30,-25,40,18)
      rect(c.config.color,-21,3,56,21)
      g.restore()
      return
    }
    if (c.flipped) {
      rect('#6f7883',-42,-24,84,48)
      rect(dark,-36,-14,72,28)
      g.restore()
      return
    }
    rect('white',-31,-17,34,34)
    g.translate(-14,0)
    g.rotate(Math.PI/2)
    g.fillStyle = dark
    g.textAlign = 'center'
    g.font = 'bold 23px Arial'
    g.fillText(['28','07','42','31','53','16'][c.index]||'28',0,8)
    g.restore()
  }

  function setup(race) {
    guide = yaw = null
  }

  function render(race,index,cam,showLine,dt,ghost) {
    const c = race.cars[index], w = canvas.width, h = canvas.height
    if (!w || !h) return
    if (guide === null || guide !== showLine) bake(race.track,showLine)
    g.fillStyle = race.track.rails ? '#363534' : '#232b35'
    g.fillRect(0,0,w,h)
    g.save()
    let zoom
    if (!cam) {
      if (yaw === null || c.repair) yaw = c.yaw
      const a = c.yaw - yaw
      yaw += Math.atan2(Math.sin(a),Math.cos(a))*(1-Math.exp(-dt*13))
      zoom = Math.min(w/1.18, h/(1.52+Math.min(.65,c.speed*.16)))
      g.translate(w*.5,h*.66)
      g.scale(zoom,zoom)
      g.rotate(-Math.PI/2-yaw)
      g.translate(-c.x,-c.z)
    } else {
      yaw = null
      zoom = Math.min(w*.9/width,h*.76/depth)
      g.translate(w*.5,h*.52)
      g.scale(zoom,zoom)
      g.translate(-left-width/2,-top-depth/2)
    }
    const range = Math.max(w,h)/zoom + 1
    const x = Math.round(cam ? left+width/2 : c.x), z = Math.round(cam ? top+depth/2 : c.z)
    g.beginPath()
    for (let i = -Math.ceil(range); i <= range; i += .5) {
      g.moveTo(x+i,z-range); g.lineTo(x+i,z+range)
      g.moveTo(x-range,z+i); g.lineTo(x+range,z+i)
    }
    g.strokeStyle = race.track.rails ? '#41403e' : '#2d3743'
    g.lineWidth = 1/zoom
    g.stroke()
    g.drawImage(map,left,top,width,depth)
    for(const b of race.cars)if(b.shell)car({...b.shell,config:b.config},false,zoom)
    race.cars.forEach((b,i)=>{if (index!==i) car(b,false,zoom)})
    if (ghost) {
      g.globalAlpha = .38
      car({...ghost, config:{...c.config, color:'#76e5fe'}},false,zoom)
      g.globalAlpha = 1
    }
    car(c,true,zoom)
    g.restore()
  }
  return {setup,render}
}
