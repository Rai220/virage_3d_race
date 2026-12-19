// Canvas 2D for devices without WebGL. Paint the course only on setup or line changes.
import {specs} from './sim.js'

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
    m.beginPath()
    for (const p of t.points) m.lineTo(p.x, p.z)
    m.closePath()
    function stroke(color, size) {
      m.strokeStyle = color
      m.lineWidth = size
      m.stroke()
    }
    stroke('#111720', w + .079)
    stroke('#eaeef4', w + .064)
    m.setLineDash([.19, .19])
    stroke('#e73845', w + .064)
    m.setLineDash([])
    stroke('#242833', w)
    stroke('#bcc4cc', w - .018)
    stroke('#3c424c', w - .028)
    stroke('#484e58', w - .082)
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
    g.fillStyle = '#232b35'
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
    g.strokeStyle = '#2d3743'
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
