import {ratedSpeed} from './battery.js'
import {diagnose,gearSlip,pack,pull,repairTime,unpack} from './damage.js'
import {LapCoach} from './laps.js'
import {clubGhost,clubTime} from './recorded.js'
import {tracks,getTrack} from './tracks.js'
import {icons,icon} from './icons.js'
import {SerialLink} from './serial.js'
import {Controls} from './inputs.js'
import {createRecords,invitation} from './online.js'
import {sameClass} from './raceclass.js'
import {createLobby} from './lobby.js'
import {unlock,beep,updateSound} from './sound.js'
import {fields,guestMotion,replayState,validFrame} from './motion.js'
import {commandTimeline} from './timeline.js'
import {every} from './ticker.js'
import {createRace,stepRace,specs} from './sim.js'
import {createRenderer} from './render.js'
// Resolve the lightweight renderer before a pilot can join. A guest must be
// able to handle the first snapshot synchronously, even without WebGL.
import {createFallback} from './fallback.js'

const $=s=>document.getElementById(s), all=s=>[...document.querySelectorAll(s)]
function fmt(s){
  if(!(s>0))return '—'
  const ms=Math.round(s*1000),min=Math.floor(ms/60000)
  return (min?min+':':'')+((ms%60000)/1000).toFixed(3).padStart(6,'0')
}
const value=(x,min,max,fallback=min)=>Number.isFinite(x)?Math.max(min,Math.min(max,x)):fallback
const clean=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const num=n=>n.toFixed(1).replace('.',',')
const models={ldrc:'LDRC',wltoys:'WLtoys'},drives={fwd:'Передний',rwd:'Задний',awd:'Полный'}
const colors=['#ffbc08','#378afe','#fd5143','#27dcc9','#bd81ff','#ff85c4']
const cameras=['За машиной','Из салона','С трибуны','Сверху','Глазами пилота']
const storage='virage28.v1'
function load(key,init){
  try{return JSON.parse(localStorage.getItem(storage+key))??init}catch{return init}
}
function save(key,data){
  try{localStorage.setItem(storage+key,JSON.stringify(data))}catch{toast('Браузер не сохранил настройки')}
}
const stock=model=>({model,esp:0,topKmh:ratedSpeed({model})*3.6,drive:'awd',frontDiff:model==='wltoys',rearDiff:model==='wltoys',power:1,grip:1,motor:1,charge:1})
const opt={mode:'bots',model:'ldrc',level:1,track:'virage',scale:1,bots:3,laps:3,cam:4,crowd:true,
  sound:true,fps:false,loads:false,quality:'auto',line:true,assist:false,ghost:true,controller:'auto',steer:1,
  ldrc:stock('ldrc'),wltoys:stock('wltoys'),...load('settings',{})}
// Keep both tuning profiles and lap history on upgrade. Move the old chase preset to trackside once.
if(!opt.pilotView){
  opt.cam=4;opt.assist=false;opt.pilotView=true
}
for(const m of Object.keys(models))opt[m]={...stock(m),...opt[m]}
const records=load('records',[])
const rankings=createRecords($('rankings'),fmt)
const nickname=$('nickname')
nickname.value=load('nickname','')||'Пилот '+(100+Math.floor(Math.random()*900))
function setNickname(name){
  nickname.value=name
  save('nickname',name)
}
nickname.onchange=()=>setNickname(nickname.value.trim())
if(invitation()||location.hash==='#online')opt.mode='net'
// Keep an independent throttle trim on this circuit. All mechanical settings
// still belong to the car, including changes made before switching tracks.
const clubCar=(model=opt.model,track=opt.track)=>track==='virage'&&model==='ldrc'
const clubLimit=.65
opt.clubPower??=opt.ldrc.power===1?clubLimit:opt.ldrc.power
const cfg=(model=opt.model,track=opt.track)=>clubCar(model,track)?{...opt.ldrc,power:opt.clubPower}:opt[model]
function setConfig(c,track){
  if(clubCar(c.model,track)){
    opt.clubPower=c.power
    opt.ldrc={...c,power:opt.ldrc.power}
  }else opt[c.model]=c
  saveSettings()
}
const speedLabel=c=>'до '+Number((ratedSpeed(c)*3.6*c.power).toFixed(1)).toLocaleString('ru-RU')+' км/ч'
const currentTrack=()=>getTrack(opt.track,opt.track==='virage'?opt.scale:1)
const saveSettings=()=>save('settings',opt)
const sfx=t=>{if(opt.sound)beep(t)}
let toastTimer
function toast(msg){
  clearTimeout(toastTimer)
  $('toast').textContent=msg;$('toast').hidden=false
  toastTimer=setTimeout(()=>$('toast').hidden=true,2350)
}
const modal=$('modal'), content=$('content')
let screen='',race=null,paused=false,ended=false,renderer,limited=false
let player=0,network=false,guest=false,ids=[], watching=-1
const serial=new SerialLink()
let stopUsb
const pad=new Controls({external:()=>serial.pad(),onCamera:camera,onReset:reset,onPit:requestPitStop,onPause:pause})
function dialog(name,title,html){
  stopUsb?.();stopUsb=null;pad.unmount()
  screen=name
  $('heading').textContent=title
  content.innerHTML=html
  $('back').hidden=name==='results'
  if(!modal.open)modal.showModal()
  modal.scrollTop=0
}
function dismiss(){
  stopUsb?.();stopUsb=null;pad.unmount()
  screen=''
  modal.close()
}
function back(){
  if(screen==='results')return toMenu()
  if(screen==='lobby'){
    if(lobby.finishTuning())return
    lobby.close()
  }
  if(screen==='pause')return resume()
  if(paused&&race)return pauseMenu()
  dismiss();sync()
}
$('back').onclick=back
modal.oncancel=e=>{e.preventDefault();back()}
modal.onclick=e=>{
  if(e.target!==modal||screen==='results')return
  const b=modal.getBoundingClientRect()
  if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)back()
}
function list(items,key){
  const options=Object.entries(items)
  if(typeof key==='number')options.sort(([a],[b])=>Number(a)-Number(b))
  return options.map(([id,t])=>'<option value="'+id+'" '+(id==key?'selected':'')+'>'+t+'</option>').join('')
}
const row=(name,control)=>'<label class="row"><span>'+name+'</span>'+control+'</label>'
const check=(id,name,v)=>row(name,'<input id="'+id+'" type="checkbox" '+(v?'checked':'')+'>')
const select=(id,name,opts,v)=>row(name,'<select id="'+id+'">'+list(opts,v)+'</select>')
function slider(id,title,min,max,v,step=5){
  return '<label><span class="range">'+title+'<output id="'+id+'Out">'+Math.round(100*v)+'%</output></span><input type="range" id="'+id+'" value="'+Math.round(v*100)+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>'
}
function bind(ids,target=opt,changed=()=>{}){
  for(const id of ids.split(' ')){
    const el=$(id)
    el.oninput=()=>{
      const v=el.type==='checkbox'?el.checked:el.type==='range'?+el.value/100:typeof target[id]==='number'?+el.value:el.value
      if(el.type==='range')$(id+'Out').value=el.value+'%'
      target[id]=v;changed();saveSettings()
    }
  }
}
function diagram(track){
  const {minX,maxX,minZ,maxZ}=track.bounds
  const w=maxX-minX,d=maxZ-minZ,k=Math.min(136/w,88/d)
  const at=p=>[(80+(p.x-(minX+maxX)/2)*k-(p.z-(minZ+maxZ)/2)*k*.14).toFixed(1),(52+(p.z-(minZ+maxZ)/2)*k*.94).toFixed(1)]
  const path='M'+track.points.filter((_,i)=>i%2===0).map(p=>at(p).join(' ')).join('L')+'Z'
  const [x,y]=at(track.points[0])
  return `<svg viewBox="0 0 160 104" aria-hidden="true"><path d="${path}" fill="none" stroke="#090b0e" stroke-width="10"/><path d="${path}" fill="none" stroke="#ffcb25" stroke-width="5"/><g transform="translate(${x-6} ${y-6})"><rect fill="white" width="12" height="12" stroke="#111"/><path fill="#111" d="M0 0h4v4H0zM8 0h4v4H8zM4 4h4v4H4zM0 8h4v4H0zM8 8h4v4H8z"/></g></svg>`
}
function sync(){
  const c=cfg(),t=currentTrack()
  $('hero').src='assets/'+opt.model+'.webp'
  $('hero').alt=models[opt.model]+' № 28'
  $('model').textContent=models[opt.model]
  $('speedLabel').textContent=clubCar()&&c.power<1?'Газ '+Math.round(c.power*100)+'%':speedLabel(c)
  $('driveName').textContent=drives[c.drive]+' привод'
  const f=c.frontDiff&&c.drive!=='rwd',r=c.rearDiff&&c.drive!=='fwd'
  $('diffName').textContent=f&&r?'Два дифференциала':f?'Передний дифференциал':r?'Задний дифференциал':'Без дифференциалов'
  $('trackName').textContent=t.name
  $('trackInfo').textContent=num(t.length)+' м · '+t.turns+' '+(t.turns===4?'поворота':'поворотов')
  $('trackArt').innerHTML=diagram(t)
  if(!opt.laps&&opt.mode!=='solo')opt.laps=1
  $('laps').textContent=opt.laps||'∞'
  $('lapsTitle').textContent=opt.laps?'Круги':'Без лимита'
  const less=document.querySelector('[data-step="laps"][data-inc="-1"]')
  less.textContent=opt.mode==='solo'&&opt.laps===1?'∞':'−'
  less.title=less.textContent==='∞'?'Тренировка без ограничения кругов':'Меньше кругов'
  less.setAttribute('aria-label',less.title)
  $('bots').textContent=opt.bots
  $('level').value=opt.level
  $('soloLine').checked=opt.line
  const ghosts={best:'Мой лучший'}
  if(clubCar()&&t.scale===1)ghosts.club='Клуб · '+clubTime.toFixed(2).replace('.',',')+' с'
  ghosts.off='Выкл.'
  $('soloGhost').innerHTML=list(ghosts,!opt.ghost?'off':opt.videoGhost&&ghosts.club?'club':'best')
  $('soloCamera').innerHTML=list(cameras,opt.cam)
  rankings.update(opt.mode==='net'&&!race,t,opt.model)
  $('start').querySelector('strong').textContent=opt.mode==='net'?'В комнату':'На старт'
  for(const b of all('[data-if]'))b.hidden=b.dataset.if!==opt.mode
  for(const b of all('[data-mode],[data-car]')){
    const yes=b.dataset.mode?opt.mode===b.dataset.mode:opt.model===b.dataset.car
    b.classList.toggle('selected',yes);b.setAttribute('aria-pressed',yes)
  }
  for(const b of all('[data-step]')){
    const k=b.dataset.step, v=opt[k]+Number(b.dataset.inc)
    b.disabled=v<(k==='laps'&&opt.mode==='solo'?0:1)||v>(k==='bots'?5:30)
  }
  all('[data-action="sound"]').forEach(b=>{
    b.innerHTML=icon(opt.sound?'volume':'mute');b.title=opt.sound?'Выключить звук':'Включить звук'
  })
  saveSettings()
}
function switchCar(model){
  opt.model=model|| (opt.model==='ldrc'?'wltoys':'ldrc')
  sync()
}
for(const b of all('[data-car]'))b.onclick=()=>switchCar(b.dataset.car)
$('prev').onclick=$('next').onclick=()=>switchCar()
for(const b of all('[data-mode]'))b.onclick=()=>{
  opt.mode=b.dataset.mode
  sync()
  if(opt.mode==='net'&&innerWidth<=920)document.querySelector('.setup').scrollIntoView()
}
for(const b of all('[data-step]'))b.onclick=()=>{opt[b.dataset.step]+=Number(b.dataset.inc);sync()}
$('soloLine').onchange=e=>{opt.line=e.target.checked;sync()}
$('soloGhost').onchange=e=>{
  opt.ghost=e.target.value!=='off'
  if(clubCar()&&opt.scale===1)opt.videoGhost=e.target.value==='club'
  sync()
}
$('soloCamera').onchange=e=>{opt.cam=+e.target.value;sync()}
$('level').onchange=e=>{opt.level=+e.target.value;sync()}
$('home').onclick=()=>{$('start').focus()}
$('track').onclick=()=>{
  dialog('tracks','Выбор трассы',tracks.map(t=>{
    if(t.id==='virage')t=getTrack(t.id,opt.scale)
    return `<button class="trackCard ${t.id===opt.track?'selected':''}" data-track="${t.id}"><span class="mapArt">${diagram(t)}</span><span class="trackData"><strong>${t.name} · ${num(t.length)} м</strong><small>${t.note}</small></span>${icon(t.id===opt.track?'check':'right')}</button>`
  }).join(''))
  for(const btn of all('[data-track]'))btn.onclick=()=>{opt.track=btn.dataset.track;back()}
}
$('tune').onclick=()=>tuning(opt.model,opt.track)
function tuning(model,track,panel,done=back){
  const c={...cfg(model,track),model}, wl=model==='wltoys'
  const saveCar=car=>setConfig(car,track)
  const refresh=()=>tuning(model,track,panel,done)
  const title=models[model]+' · '+(wl?'K989':'LD2801')
  const html=`
    <p>Масштаб 1:28 · База ${num(specs[model].wheelbase*1000)} мм · <strong class="gold" id="speedLimit">${speedLabel(c)}</strong><br>${wl?'Коллекторный мотор · 2S · 400 мА·ч<br>Независимая подвеска':'Жёсткое шасси · 1S · 500 мА·ч'}</p>
    <div class="label">Привод</div>
    <div class="seg">${Object.entries(drives).map(([d,t])=>'<button data-drive="'+d+'" class="'+(d===c.drive?'selected':'')+'">'+t+'</button>').join('')}</div>
    <div class="settings">${wl?`<div>${check('frontDiff','Передний дифференциал',c.frontDiff)}${check('rearDiff','Задний дифференциал',c.rearDiff)}</div><p>Дифференциал позволяет колёсам вращаться с разной скоростью в повороте. Выключите для жёсткой связи колёс на оси (спул).</p>`:'<p>У LDRC нет дифференциалов. На ведущей оси оба колеса вращаются с одинаковой скоростью.</p>'}
    <hr>${wl?select('topKmh','Максимальная скорость',{'15':'15 км/ч','16.5':'16,5 км/ч','18':'18 км/ч','25':'25 км/ч'},c.topKmh):''}
    ${slider('power','Лимит газа',20,100,c.power)}
    <p>${clubCar(model,track)?'На «Вираже» 65% дают темп с видео клуба. Для 11 км/ч поставьте 100%. На других трассах лимит сохраняется отдельно.':wl?'Для клуба начните с 16,5 км/ч и 35% газа. Режим 25 км/ч подходит для длинной прямой. На полном газу мотор нагревается и теряет тягу.':'Для первых кругов попробуйте 55%. Помощь с торможением включается в настройках.'}</p>
    ${wl?slider('esp','Гироскоп ESP',0,100,c.esp)+'<p>Подруливает при заносе. В штатной настройке выключен. Для начала попробуйте 35%.</p>':''}
    ${slider('charge','Заряд на старте',15,100,c.charge)}
    <details><summary>Тонкая настройка</summary><div class="settings">${slider('grip','Сцепление шин',60,140,c.grip)}${slider('motor','Мощность мотора',60,140,c.motor)}</div></details></div>
    <div class="presets"><button id="stock">Клубные</button><button id="sport">Спортивные</button></div><button id="done" class="primary">Готово</button>`
  if(panel){
    panel.innerHTML='<h3 class="gold">'+title+'</h3>'+html
    modal.scrollTop=0
  }else dialog('tune',title,html)
  for(const b of all('[data-drive]'))b.onclick=()=>{c.drive=b.dataset.drive;saveCar(c);refresh()}
  if(wl){$('frontDiff').disabled=c.drive==='rwd';$('rearDiff').disabled=c.drive==='fwd'}
  bind('power motor grip charge'+(wl?' frontDiff rearDiff topKmh esp':''),c,()=>{
    $('speedLimit').textContent=speedLabel(c)
    saveCar(c)
  })
  $('sport').onclick=()=>{
    saveCar({...stock(model),topKmh:wl?18:specs.ldrc.maxSpeed*3.6,motor:wl?1:1.1,grip:1.35})
    refresh()
    const editor=panel||content
    editor.querySelector('details').open=true
    $('sport').scrollIntoView({block:'nearest'})
  }
  $('stock').onclick=()=>{saveCar({...stock(model),power:clubCar(model,track)?clubLimit:1});refresh()}
  $('done').onclick=done
}
function settings(){
  dialog('settings','Настройки',`
    <div class="rows">
    ${select('cam','Камера',cameras,opt.cam)}
    ${select('quality','Графика',{auto:'Авто',low:'Быстро',high:'Чётко'},opt.quality)}
    ${check('crowd','Другие пилоты у трассы',opt.crowd)}
    ${check('loads','Нагрузка на колёса · T',opt.loads)}
    ${check('fps','Показывать FPS',opt.fps)}
    ${check('sound','Звук',opt.sound)}
    ${check('line','Стрелки траектории',opt.line)}
    ${check('ghost','Показывать тень в одиночном заезде',opt.ghost)}
    ${check('assist','Торможение перед поворотом',opt.assist)}
    </div>
    <p>Помощник снижает газ перед поворотами. Руль остаётся у вас. Для тренировки как на реальном пульте выключите помощь.</p>
    ${race?'':`<hr>${slider('scale','Размер трассы «Вираж»',95,150,opt.scale)}<p id="dimensions"></p>`}
    <button id="done" class="primary">Готово</button>`)
  function dims(){
    const t=getTrack('virage',opt.scale),b=t.bounds
    if($('dimensions'))$('dimensions').textContent='По фото и видео клуба. '+(b.maxX-b.minX).toFixed(2).replace('.',',')+' × '+(b.maxZ-b.minZ).toFixed(2).replace('.',',')+' м. Ширина дорожки '+Math.round(t.width*100)+' см.'
  }
  dims()
  bind('cam quality crowd loads fps sound line ghost assist'+(race?'':' scale'),opt,()=>{
    if(opt.sound)unlock();else updateSound(null,null,false)
    dims();adaptive=1
    if(race)resize()
  })
  $('done').onclick=back
}
function usbMenu(){
  dialog('usb','Подключить пульт',`
    <p>Подключите USB-кабель с передачей данных, включите на пульте режим <b>Joystick</b> или <b>Simulator</b>. Поверните руль, нажмите кнопку и выберите устройство.</p>
    <div id="gamepadPanel"></div>
    <details id="receiver"><summary>Приёмник через ESP32 / iBUS</summary><div id="serialPanel"></div></details>
    <a class="guideLink" target="_blank" rel="noopener" href="https://github.com/Rai220/virage_3d_race/blob/main/USB.md">Как выбрать кабель и адаптер ↗</a>
    <button class="primary" id="done">Готово</button>`)
  pad.panel($('gamepadPanel'))
  stopUsb=serial.panel($('serialPanel'),enabled=>pad.selectExternal(enabled))
  $('receiver').open=!!serial.port
  $('done').onclick=()=>{
    if(pad.device()||serial.port){opt.controller='auto';saveSettings()}
    back()
  }
}
function controlMenu(){
  dialog('controls','Управление',`<button id="connection"><i></i>Подключить пульт по USB</button><div class="settings">${select('controller','Способ',{auto:'Авто',mouse:'Мышь',touch:'Экранные стики',keys:'Клавиши'},opt.controller)}
    <p>В режиме «Авто» работают клавиши, геймпад и сенсорный экран.</p>
    <p><kbd>W</kbd> <kbd>S</kbd> Газ и задний ход · <kbd>A</kbd> <kbd>D</kbd> Руль<br>Можно использовать стрелки. Нажимайте коротко для лёгкого поворота. Пробел — тормоз, Shift — половина газа.</p>
    <p><kbd>C</kbd> Камера · <kbd>R</kbd> На трассу · <kbd>B</kbd> или <kbd>Shift</kbd> + <kbd>R</kbd> Ремонт в боксах · <kbd>Esc</kbd> Пауза<br><kbd>T</kbd> Нагрузка на колёса. Красный цвет означает скольжение.</p>
    <p>Мышью зажмите левую кнопку в любом месте трассы. Смещайте от точки нажатия в стороны для руля, вверх для газа и вниз для заднего хода. На экране используйте два стика.</p>
    ${slider('steer','Максимальный поворот руля',40,100,opt.steer)}
    </div><button class="primary" id="done">Готово</button>`)
  bind('controller steer')
  $('connection').onclick=usbMenu
  $('done').onclick=back
}
function showRecords(){
  const rows=records.slice().sort((a,b)=>a.time-b.time).map(r=>`<tr><td>${clean(r.track)}${r.key?.startsWith('virage|')?' · прежняя схема':''}<br><small>${clean(r.model)} · ${clean(r.drive)} · ${clean(r.limit||'прежняя версия')}${r.help?' · помощь':''}</small></td><td>${fmt(r.time)}</td></tr>`).join('')
  dialog('records','Личные рекорды',rows?`<p>Лучшие круги на этом устройстве. Время с помощью и без неё считается раздельно.</p><table><tr><th>Трасса и машина</th><th>Круг</th></tr>${rows}</table>`:'<p>Проедьте первый полный круг. Здесь появится лучшее время для каждой трассы и машины.</p>')
}
function record(c){
  const t=race.track,limit=speedLabel(c.config),key=[t.version||t.id,t.scale,c.config.model,c.config.drive,usedHelp,c.config.topKmh,c.config.power].join('|')+(c.config.esp?'|esp'+c.config.esp:'')
  const time=c.laps[c.laps.length-1]
  const old=records.find(x=>x.key===key)
  if(old&&old.time<=time)return
  const entry={key,time,limit,track:t.name+(t.scale!==1?' '+Math.round(100*t.scale)+'%':''),model:models[c.config.model],drive:c.config.drive.toUpperCase()+(c.config.esp?' · ESP '+Math.round(c.config.esp*100)+'%':''),help:usedHelp}
  if(old)Object.assign(old,entry);else records.push(entry)
  save('records',records)
}
async function fullscreen(){
  try{
    if(document.fullscreenElement)await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }catch{toast('Полный экран недоступен в этом браузере')}
}
for(const b of all('[data-action]'))b.onclick=({usb:usbMenu,pit:requestPitStop,controls:controlMenu,settings,records:showRecords,fullscreen,pause,camera,reset,
  sound:()=>{opt.sound=!opt.sound;if(opt.sound){unlock();sfx('count')}else updateSound(null,null,false);sync()}
})[b.dataset.action]
function devices(){
  if(race)return
  const p=pad.status()
  $('usbTitle').textContent=p.ready?'Пульт готов':p.connected?'Калибровать':'Подключить пульт'
  $('padState').textContent=p.ready?'Пульт подключён':p.connected?'Нужна калибровка':serial.port?'Жду сигнал ESP32':'Пульт не подключён'
  $('padState').parentNode.classList.toggle('connected',p.ready)
  $('usbTitle').parentNode.classList.toggle('connected',p.ready)
}
icons();sync();devices()
setInterval(devices,1300)

// Inputs share the same normalized servo and ESC commands. No camera-relative steering.
const down=new Set(),analog={steer:0,throttle:0}
let keyWheel=0,keyGas=0,requestReset=false,requestPit=false,usedHelp=false
const move=(v,to,d)=>v+value(to-v,-d,d)
const driving=()=>race&&watching<0&&!ended&&!paused&&!modal.open
// During the start lights the car already stands in its place, undamaged.
const underway=()=>driving()&&!countdown
function clear(){
  down.clear();keyWheel=keyGas=analog.steer=analog.throttle=0;requestReset=false
  requestPit=false
  pointer=null
  $('clickPad').hidden=true
  pad.clear();moveSticks()
}
function requestPitStop(){
  if(!underway())return
  const c=race.cars[player]
  if(!c.damage&&!c.empty&&c.soc>=.75){toast('Ремонт и замена батареи пока не нужны');return}
  requestPit=true
}
function reset(){if(underway())requestReset=true}
function camera(){
  if(!driving()&&watching<0)return
  opt.cam=limited?(opt.cam===0?3:0):(opt.cam+1)%cameras.length
  saveSettings();toast(cameras[opt.cam])
}
function readInput(dt){
  const inp={throttle:0,steer:0,brake:0,reset:requestReset,pit:requestPit}
  if(!driving())return inp
  const a=opt.controller==='auto'?pad.read():inp
  inp.reset=requestReset
  inp.pit=requestPit
  const key=(x,y)=>Number(down.has(x)||down.has(y))
  const target=key('KeyD','ArrowRight')-key('KeyA','ArrowLeft')
  const gas=key('KeyW','ArrowUp')-key('KeyS','ArrowDown')
  keyWheel=move(keyWheel,target,dt*(target&&keyWheel*target>=0?5.3:10))
  keyGas=move(keyGas,gas,dt*(gas>0?4.5:9))
  const raw=analog.steer||a.steer||keyWheel
  inp.steer=opt.steer*raw
  inp.throttle=(analog.throttle||a.throttle||keyGas)*(down.has('ShiftLeft')||down.has('ShiftRight')?.5:1)
  inp.brake=down.has('Space')?1:a.brake
  const car=race.cars[player]
  // Optional RC training aid. Limit speed from the actual bend radius ahead, without steering.
  if(opt.assist&&inp.throttle>0&&!car.offTrack){
    const b=specs[car.config.model], vmax=ratedSpeed(car.config)*car.config.power
    const v=car.speed, g=b.mu*car.config.grip*9.81
    let limit=Math.min(2.25,vmax)
    for(let d=0;d<.34+v*.2+v*v/g;d+=.062){
      const k=Math.abs(race.track.sample(car.s+d).k)
      if(k>.02)limit=Math.min(limit,Math.sqrt(.52*g/k+Math.max(0,d-.09-v*.09)*.84*g))
    }
    inp.throttle=Math.min(inp.throttle,limit/vmax)
    inp.brake=Math.max(inp.brake,value((v-limit-.045)*1.7,0,.9))
  }
  return inp
}
const keys=['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight','Space']
window.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey||document.querySelector('dialog[open]'))return
  if(!race){
    if(e.code==='Enter'&&document.activeElement===document.body&&!e.repeat)$('start').click()
    return
  }
  if(watching>=0){
    if(keys.includes(e.code))e.preventDefault()
    if(e.repeat)return
    if(e.code==='ArrowRight'||e.code==='ArrowLeft')watch(e.code==='ArrowRight'?1:-1)
    if(e.code==='KeyC')camera()
    if(e.code==='Escape'||e.code==='KeyP')results()
    return
  }
  if(keys.includes(e.code)){e.preventDefault();down.add(e.code)}
  if(e.repeat)return
  if(e.code==='KeyC')camera()
  if(e.code==='KeyT'&&driving()){opt.loads=!opt.loads;saveSettings()}
  if(e.code==='KeyR'&&!e.shiftKey)reset()
  if(e.code==='KeyB'||(e.code==='KeyR'&&e.shiftKey)){
    e.preventDefault()
    requestPitStop()
  }
  if(e.code==='Escape'||e.code==='KeyP'){e.preventDefault();pause()}
})
window.addEventListener('keyup',e=>down.delete(e.code))
window.addEventListener('blur',()=>{if(!race)return;clear();if(!network&&driving())pause()})
document.addEventListener('visibilitychange',()=>{if(document.hidden&&race){clear();if(!network&&driving())pause()}})
function moveSticks(){
  $('turnPad').querySelector('span').style.left=(50+38*analog.steer)+'%'
  $('gasPad').querySelector('span').style.top=(50-38*analog.throttle)+'%'
  $('clickPad').firstElementChild.style.transform='translate('+analog.steer*64+'px,'+(-analog.throttle*64)+'px)'
}
for(const [id,axis] of [['turnPad','steer'],['gasPad','throttle']]){
  const node=$(id)
  let contact
  function point(e){
    if(contact!==e.pointerId||!driving())return
    const b=node.getBoundingClientRect()
    analog[axis]=value((axis==='steer'?(e.clientX-b.left)/b.width-.5:.5-(e.clientY-b.top)/b.height)/.38,-1,1)
    moveSticks()
  }
  node.onpointerdown=e=>{if(contact!=null)return;contact=e.pointerId;node.setPointerCapture(contact);point(e)}
  node.onpointermove=point
  node.onlostpointercapture=e=>{if(contact===e.pointerId){contact=null;analog[axis]=0;moveSticks()}}
}
let pointer
$('view').onpointerdown=e=>{
  if(!driving()||opt.controller!=='mouse'||e.button!==0||pointer)return
  pointer={id:e.pointerId,x:e.clientX,y:e.clientY}
  $('view').setPointerCapture(e.pointerId)
  $('clickPad').hidden=false
  $('clickPad').style.left=e.clientX+'px';$('clickPad').style.top=e.clientY+'px'
}
$('view').onpointermove=e=>{
  if(!driving()||e.pointerId!==pointer?.id)return
  analog.steer=value((e.clientX-pointer.x)/104,-1,1)
  analog.throttle=value((pointer.y-e.clientY)/104,-1,1)
  moveSticks()
}
$('view').onlostpointercapture=()=>{
  analog.steer=analog.throttle=0;pointer=null;$('clickPad').hidden=true;moveSticks()
}
let adaptive=1
function resize(){
  const cv=$('view'),w=innerWidth,h=innerHeight
  if(limited&&opt.cam!==0)opt.cam=3
  const cap=opt.quality==='high'?2160:opt.quality==='low'?860:1520*adaptive
  const ratio=Math.min(devicePixelRatio,cap/Math.max(w,h))
  cv.width=Math.round(w*ratio);cv.height=Math.round(h*ratio)
  $('touch').hidden=watching>=0||!(opt.controller==='touch'||(opt.controller==='auto'&&matchMedia('(pointer:coarse)').matches))
  $('fpsReadout').hidden=!opt.fps
}
window.addEventListener('resize',()=>{if(race)resize()})
const map=$('map').querySelector('canvas').getContext('2d')
let mapPic,mapXY
function setupMap(t){
  const b=t.bounds, w=b.maxX-b.minX,d=b.maxZ-b.minZ
  const scale=Math.min(345/w,196/d)
  mapXY=p=>[198+(p.x-(b.maxX+b.minX)/2)*scale,123+(p.z-(b.maxZ+b.minZ)/2)*scale]
  mapPic=document.createElement('canvas')
  mapPic.width=396;mapPic.height=246
  const m=mapPic.getContext('2d')
  m.beginPath()
  for(const p of t.points)m.lineTo(...mapXY(p))
  m.closePath()
  m.lineWidth=9;m.strokeStyle='#c3c9d1';m.stroke()
  const [x,y]=mapXY(t.points[0])
  m.fillStyle='#fff';m.fillRect(x-3,y-12,6,24)
}
function drawMap(scene,focus){
  map.clearRect(0,0,396,246)
  map.drawImage(mapPic,0,0)
  for(let n=1;n<=race.cars.length;n++){
    const b=scene.cars[(focus+n)%race.cars.length]
    map.save();map.translate(...mapXY(b));map.rotate(b.yaw)
    map.beginPath()
    if(b.index===focus){map.moveTo(20,0);map.lineTo(-12,13);map.lineTo(-8,0);map.lineTo(-12,-13);map.closePath()}
    else map.arc(0,0,9,0,7)
    map.strokeStyle='#15171d';map.lineWidth=5;map.stroke()
    map.fillStyle=b.config.color;map.fill()
    map.restore()
  }
}
const standings=()=>race.cars.slice().sort((a,b)=>a.finished&&b.finished?a.finishTime-b.finishTime:b.progress-a.progress)
let coach, lapsSeen=0,signal,showLapUntil=0,faultSeen='',showFaultUntil=0
// Optional teaching overlay: per-wheel percentages of the total current
// contact load. Zero load in flight. Red marks combined longitudinal/lateral slip.
const tireChart=$('axleChart').getContext('2d')
let chartStamp=-1
function wheelLoads(c){
  $('axleChart').hidden=!opt.loads
  if(!opt.loads||Math.abs(race.time-chartStamp)<.05)return
  chartStamp=race.time
  const g=tireChart, w=c.wheels
  const total=w[0].load+w[1].load+w[2].load+w[3].load
  g.setTransform(2,0,0,2,0,0)
  g.clearRect(0,0,160,138)
  g.textAlign='center'
  g.font='600 12px Golos, sans-serif'
  g.fillStyle='#c6d0dd'
  g.fillText('Нагрузка',80,18)
  g.lineWidth=3
  g.strokeStyle='#707d8c'
  g.beginPath()
  for(const y of [44,88]){g.moveTo(55,y);g.lineTo(105,y)}
  g.moveTo(80,44);g.lineTo(80,88);g.stroke()
  g.fillStyle='#e0e5ed'
  g.beginPath();g.moveTo(80,28);g.lineTo(86,36);g.lineTo(74,36);g.fill()
  const air=c.flipped||c.y>0||c.inPit
  let slipping=false
  for(let i=0;i<4;i++){
    const v=w[i],right=i%2,y=i<2?44:88
    const load=air?0:total?v.load/total:.25
    const slip=v.skid>.40&&load>0
    slipping||=slip
    const color=slip?'#ff745b':load>.36?'#ffcc21':'#79e0bc'
    g.save()
    g.translate(right?105:55,y)
    g.rotate(v.angle)
    g.fillStyle='#344050';g.fillRect(-8,-15,16,30)
    g.fillStyle=color
    const h=Math.min(26,load*52)
    g.fillRect(-6,13-h,12,h)
    g.restore()
    g.fillStyle=slip?color:'#fff'
    g.fillText(Math.round(100*load)+'%',right?135:25,y+4)
  }
  g.fillStyle=slipping?'#ff947a':'#aebfce'
  g.font='500 11px Golos, sans-serif'
  g.fillText(air?'Нет контакта':slipping?'Скольжение':'Сцепление',80,125)
}
// The car from above beside the speedometer. A worn part turns yellow, then red.
let partsDrawn
const tone=v=>v<.03?'#aebaca':`hsl(${Math.round(50-50*Math.min(1,v))} 100% 66%)`
function drawParts(c){
  const h=c.harm,key=[pack(h),!!c.shell,c.gearBroken].join()
  if(key===partsDrawn)return
  partsDrawn=key
  const svg=$('parts'),paint=(id,v,name='stroke')=>svg.querySelector(id).setAttribute(name,tone(v))
  svg.toggleAttribute('hidden',!c.damage)
  h.dents.forEach((v,i)=>paint('.corner'+i,v))
  svg.querySelector('.shell').setAttribute('opacity',c.shell?.18:1)
  svg.querySelector('.shell').setAttribute('transform',`rotate(${c.shell?0:(20*Math.max(0,h.clips-.3)).toFixed(1)} 17 26)`)
  h.bent.forEach((v,i)=>{
    paint('.wheel'+i,v,'fill')
    svg.querySelector('.wheel'+i).setAttribute('transform',`rotate(${Math.round(h.toe[i]*170)} ${i%2?30:4} ${i<2?13:40})`)
  })
  paint('.rod',Math.min(1,Math.max(Math.abs(pull(h))/.05,Math.abs(h.toe[0]-h.toe[1])/.1)))
  paint('.gear',gearSlip(c)?.25+.75*gearSlip(c):h.gears)
}
function hud(inp,scene,focus){
  const c=race.cars[focus], elapsed=race.time-c.lapStart
  wheelLoads(c)
  if(watching<0&&c.laps.length>lapsSeen){
    lapsSeen=c.laps.length;showLapUntil=race.time+1.75
    record(c)
    if(!c.finished)sfx('lap')
    usedHelp=opt.assist
  }
  const digit=waiting?'':countdown>0?Math.ceil(countdown):race.time<.65?'СТАРТ':''
  if(signal!==digit){
    if(digit!=='')sfx(digit==='СТАРТ'?'start':'count')
    signal=digit;$('count').textContent=digit
  }
  $('place').textContent=(standings().indexOf(c)+1)+' / '+race.cars.length
  $('place').hidden=race.cars.length===1
  $('lap').textContent=race.laps?Math.min(race.laps,1+c.laps.length)+' / '+race.laps:(1+c.laps.length)+' / ∞'
  $('time').textContent=elapsed>0?fmt(elapsed):'00.000'
  $('best').textContent=c.laps.length?fmt(Math.min(...c.laps)):'—'
  $('kmh').textContent=(c.u<-.08?'−':'')+(c.speed*3.6).toFixed(1)
  const fault=diagnose(c),hot=c.thermal<.995
  const trouble=c.empty&&!c.broken?'Батарея села':fault?.level>1?fault.text:''
  $('damage').textContent=trouble||(hot?'Перегрев · сбросьте газ':fault?fault.text:c.damage>.005?'Урон '+Math.round(c.damage*100)+'%':opt.assist?'Помощь в поворотах':'Ручное управление')
  drawParts(c)
  // Name a new fault for a moment and say how to drive with it.
  if(faultSeen!==(fault?.text||'')){
    faultSeen=fault?.text||''
    showFaultUntil=fault?.level?race.time+2.6:0
  }
  $('motorTemp').textContent=Math.round(c.motorTemp)+' °C'
  $('motorHeat').classList.toggle('hot',hot)
  $('motorHeat').firstElementChild.textContent=hot?'Тяга '+Math.round(c.thermal*100)+'%':'Мотор'
  $('volts').textContent=c.voltage.toFixed(2).replace('.',',')+' В'
  $('cells').textContent=c.config.model==='ldrc'?'1S':'2S'
  $('batteryData').textContent=(100*c.soc).toFixed(1).replace('.',',')+'%  ·  '+c.current.toFixed(2).replace('.',',')+' А'
  $('chargeBar').firstElementChild.style.width=100*c.soc+'%'
  $('battery').classList.toggle('depleted',c.empty||c.soc<.2||c.voltage/(c.config.model==='ldrc'?1:2)<3.42)
  $('pitButton').hidden=c.repair>0||(!c.damage&&!c.empty&&c.soc>=.75)
  $('pitButton').querySelector('span').textContent='Боксы · '+Math.round(repairTime(c.harm,!!c.shell))+' с'
  $('game').classList.toggle('pilot',opt.cam===4)
  $('damage').style.color=trouble||hot?'#ff9282':fault?.level?'#ffd166':''
  const wrong=c.speed>.35&&Math.cos(c.yaw-race.track.sample(c.s).yaw)*c.u<-.24
  const issue=c.flipped?'Переворот':c.offTrack?'Вылет':''
  if(race.time<showFaultUntil&&(issue||c.repair>0))showFaultUntil=race.time+2.6
  $('message').textContent=waiting?(performance.now()-launched>600?'Ждём пилотов…':''):watching>=0?(c.inPit?'В боксах':issue||trouble||''):c.repair>0?(c.inPit?'В боксах · ':'Возврат · ')+c.repair.toFixed(1)+' с':
    c.broken||c.empty?trouble+' · '+($('touch').hidden?'B — в боксы':'Нажмите «Боксы»'):
    issue?issue+' · '+($('touch').hidden?'Нажмите R':'Нажмите ↻'):
    race.time<showFaultUntil?fault.text+(fault.advice&&' · '+fault.advice):
    wrong?'Обратное направление':race.time<showLapUntil?'Круг '+lapsSeen+' · '+fmt(c.laps[lapsSeen-1]):''
  $('steering').style.left=50+46*inp.steer+'%'
  $('pedal').style.width=Math.max(Math.abs(inp.throttle),inp.brake)*100+'%'
  $('pedal').style.background=inp.brake||inp.throttle<0?'#ff6355':'#5ce2a3'
  $('cockpit').hidden=limited||opt.cam!==1||c.offTrack||c.flipped||c.y>0
  $('wheel').style.transform='rotate('+scene.cars[focus].steer*3.6+'rad)'
  $('map').hidden=opt.cam>=2||(opt.loads&&(!$('touch').hidden||innerHeight<550))
  if(!$('map').hidden)drawMap(scene,focus)
}
let linkPaused=false
const lobby=createLobby({
  onName:setNickname,
  profile:cfg,
  onTune:tuning,
  onGarage:back,
  onPeer(name,connected){
    if(network&&!guest&&!ended)toast(name+(connected?' снова в гонке':' теряет связь…'))
  },
  onLink(self,host){
    if(linkPaused===(self||host))return
    linkPaused=self||host
    if(!network)return
    $('linkState').hidden=!linkPaused
    $('linkState').textContent=self?'Восстанавливаем связь…':'Ждём ведущего…'
    if(!guest||!linkPaused)clock=performance.now()
    if(linkPaused){clear();feedback?.clear()}
    else {lastSent=0;heardAt=performance.now();toast('Связь восстановлена')}
  },
  onLaunch:launchRoom,onMessage:receive,
  onDisconnect(reason){if(network){toMenu();toast(reason)}},
  onLeave(id){
    if(!network||guest)return
    const n=ids.indexOf(id)
    if(n>0){
      const c=race.cars[n];c.config.ai=1
      toast(c.config.name+' вышел. За рулём бот.')
    }
  }
})
function room(){
  dialog('lobby','Сетевая игра','')
  const t=currentTrack()
  lobby.open(content,{...cfg(),name:nickname.value.trim()},t.name+' · '+num(t.length)+' м · кругов '+opt.laps,t.id)
}
function launchRoom(peers,cars){
  if(!sameClass(cars)||cars[0].model!==opt.model)return
  const data={t:'start',ids:peers,configs:cars,track:opt.track,scale:currentTrack().scale,laps:opt.laps}
  lobby.net.send(data)
  launch(data)
}
function solo(){
  const configs=[{...cfg(),name:'Вы'}]
  if(opt.mode==='bots')for(let i=0;i<opt.bots;i++){
    configs.push({...cfg(),name:['Молния','Турбо','Искра','Стрела','Ветер'][i],ai:opt.level})
  }
  launch({configs,track:opt.track,scale:currentTrack().scale,laps:opt.laps})
}
$('start').onclick=()=>{
  if(opt.sound)unlock()
  if(opt.mode==='net')room();else solo()
}
let timer,frame,clock,stamp,accum,countdown,lastInput,lastSent,fpsTime,frames,inputs,remote,paintTime
let dirty=false,feedback,lastCommand,settling=0
// The lights of a network race are held until every pilot can see the track.
let waiting=false,patience=0,painted=false,launched=0,heardAt=0
function launch(data){
  if(!Array.isArray(data.configs)||data.configs.length>6||!data.configs.length||
    !data.configs.every(c=>c&&typeof c==='object'))return
  if(opt.sound)unlock()
  if(data.ids){
    if(!sameClass(data.configs)||!Array.isArray(data.ids)||data.ids.length!==data.configs.length||data.ids[0]!=='host'||
      new Set(data.ids).size!==data.ids.length||!data.ids.includes(lobby.net.id))return
    lobby.lock()
  }
  dismiss()
  linkPaused=false;$('linkState').hidden=true
  stopWatching()
  network=!!data.ids;ids=data.ids||[];player=network?ids.indexOf(lobby.net.id):0;guest=player>0
  if(network)rankings.stale()
  const t=getTrack(data.track,value(data.scale,.95,1.50,1))
  const cars=data.configs.map((c,i)=>{
    const color=(data.configs[0].model==='wltoys'&&i<2)?colors[1-i]:colors[i]
    return {...c,name:String(c.name||'Пилот').slice(0,16),color,ai:network?0:c.ai}
  })
  const freeRun=!network&&cars.length===1&&data.laps===0
  race=createRace(t,cars,freeRun?0:value(Math.round(data.laps),1,30,3))
  $('menu').hidden=true;$('game').hidden=false
  $('game').style.setProperty('--paint',cars[player].color)
  $('toast').hidden=true
  ended=paused=false;adaptive=1
  if(!renderer){
    try{renderer=createRenderer($('view'))}catch(err){console.warn(err)}
    if(!renderer){
      // A canvas with an allocated but unusable WebGL context cannot switch to Canvas 2D.
      if(!$('view').getContext('2d')){
        const fresh=$('view').cloneNode(false)
        for(const key of ['onpointerdown','onpointermove','onlostpointercapture'])fresh[key]=$('view')[key]
        $('view').replaceWith(fresh)
      }
      limited=true;renderer=createFallback($('view'))
      toast('WebGL недоступен. Включён вид сверху.')
    }
  }
  if(limited&&opt.cam!==0)opt.cam=3
  clear();resize();renderer.setup(race);setupMap(t)
  chartStamp=-1
  coach=new LapCoach()
  lapsSeen=showLapUntil=showFaultUntil=accum=frames=lastSent=0
  countdown=3;signal=null;usedHelp=opt.assist
  inputs=cars.map(()=>({}));remote=cars.map(commandTimeline)
  feedback=guest?guestMotion(race,player,true):null
  lastCommand=null
  lastInput={steer:0,brake:0,throttle:0}
  waiting=network;patience=10;painted=false;settling=0
  clock=paintTime=stamp=fpsTime=launched=heardAt=performance.now()
  cancelAnimationFrame(frame);timer?.()
  timer=network?every(16,()=>tick(performance.now())):null
  frame=requestAnimationFrame(loop)
}
function pause(){
  if(!driving())return
  paused=true;clear();updateSound(null,null,false);pauseMenu()
}
function pauseMenu(){
  dialog('pause',network?'Меню заезда':'Пауза',`
    ${network?'<p>Сетевая гонка продолжается. Управление приостановлено.</p>':''}
    <button id="resume" class="primary">Продолжить</button>
    ${!race.laps&&race.cars[0].laps.length?'<button id="finishPractice">Завершить тренировку</button>':''}
    <button id="pauseUSB">Подключить пульт</button><button id="pcontrols">Управление</button><button id="psettings">Настройки</button>
    ${network?'':'<button id="restart">Начать заново</button>'}
    <button id="leave">Выйти в меню</button>`)
  $('pauseUSB').onclick=usbMenu;$('resume').onclick=resume;$('pcontrols').onclick=controlMenu;$('psettings').onclick=settings
  if(!network)$('restart').onclick=solo
  if($('finishPractice'))$('finishPractice').onclick=results
  $('leave').onclick=toMenu
}
function resume(){
  dismiss();clear();resize()
  if(!network)clock=performance.now()
  paintTime=performance.now();paused=false
  if(opt.sound)unlock()
}
// Watching another car changes only the camera and HUD. Input, lap coach,
// personal best and CSV always stay assigned to the local driver's seat.
function stopWatching(){
  watching=-1
  $('spectator').hidden=true
  $('game').classList.remove('watching')
}
function watch(direction=0){
  const running=standings().filter(c=>!c.finished)
  if(!running.length)return results()
  const current=running.findIndex(c=>c.index===watching)
  const target=running[current<0?0:(current+direction+running.length)%running.length]
  if(watching<0){
    dismiss();clear()
    if(!network)clock=performance.now()
    paused=ended=false
    $('spectator').hidden=false
    $('game').classList.add('watching')
    $('touch').hidden=true
    $('watchPlace').textContent='Финиш · '+(standings().indexOf(race.cars[player])+1)+'-е место'
  }
  watching=target.index
  $('game').style.setProperty('--paint',target.config.color)
  $('watchName').textContent=target.config.name
  $('watchPrev').disabled=$('watchNext').disabled=running.length===1
  $('watchResults').title='Показать результаты (Esc)'
}
$('watchPrev').onclick=()=>watch(-1)
$('watchNext').onclick=()=>watch(1)
$('watchResults').onclick=()=>results()
function results(){
  const c=race.cars[player]
  const running=c.finished&&race.cars.some(other=>!other.finished)
  if(watching<0)sfx('finish')
  stopWatching()
  ended=true;paused=false;updateSound(null,null,false)
  const rounds=c.laps.map((time,i)=>{
    const splits=coach.sectors[i]||[0,0,0]
    return '<tr><td>'+(i+1)+'</td>'+splits.map(s=>'<td>'+fmt(s)+'</td>').join('')+'<td>'+fmt(time)+'</td></tr>'
  }).join('')
  const place=standings().indexOf(c)+1
  dialog('results',race.cars.length===1?'Финиш!':place+' место',`
    <p>${race.track.name} · ${models[c.config.model]} · ${race.laps||c.laps.length} кр.</p>
    <h3 class="gold">Лучший круг · ${fmt(Math.min(...c.laps))}</h3>
    <table><thead><tr><th>Пилот</th><th>Лучший круг</th><th>Заезд</th></tr></thead><tbody id="standings"></tbody></table>
    ${running?'<button id="watchAgain" class="primary">Смотреть гонку</button>':''}
    <details><summary>Мои секторы · возвратов ${c.resets}</summary>
      <p>Трасса разделена на три равных участка. Время сектора рассчитано по положению машины.</p>
      <table class="splits"><tr><th>Круг</th><th>С1</th><th>С2</th><th>С3</th><th>Итог</th></tr>${rounds}</table>
      <button id="export">Сохранить CSV</button></details>
    ${guest?'<p>Следующий старт объявит ведущий.</p>':'<button id="again" class="primary">'+(network?'Вернуться в комнату':'Ещё заезд')+'</button>'}
    <button id="leave">Выйти в меню</button>`)
  if(running)$('watchAgain').onclick=()=>watch()
  $('export').onclick=()=>{
    const config=c.config
    const lines=['Трасса;Длина, м;Модель;Привод;Предел км/ч;Передний дифф.;Задний дифф.;Лимит газа;Мотор;Сцепление;ESP;Круг;Мотор на отсечке, °C;Сектор 1, с;Сектор 2, с;Сектор 3, с;Время, с']
    c.laps.forEach((time,i)=>{
      const fields=[race.track.name,race.track.length.toFixed(3),models[config.model],config.drive,(ratedSpeed(config)*3.6).toFixed(1),
        +config.frontDiff,+config.rearDiff,config.power,config.motor,config.grip,config.esp||0,i+1,coach.motorTemps[i]?.toFixed(1)??'',
        ...(coach.sectors[i]||[null,null,null]).map(s=>Number.isFinite(s)?s.toFixed(3):''),time.toFixed(3)]
      lines.push(fields.join(';').replaceAll('.',','))
    })
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}))
    a.download='virage-'+race.track.id+'-'+config.model+'.csv'
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
  }
  if(!guest)$('again').onclick=network?()=>{lobby.net.send({t:'end'});toMenu(true)}:solo
  $('leave').onclick=toMenu
  scoreboard()
}
let cachedScores
function scoreboard(){
  if(!$('standings'))return
  if($('watchAgain')&&race.cars.every(c=>c.finished))$('watchAgain').remove()
  const markup=standings().map((c,i)=>`<tr class="${c.index===player?'gold':''}"><td>${i+1}. ${clean(c.config.name)}</td><td>${fmt(c.laps.length?Math.min(...c.laps):0)}</td><td>${c.finished?fmt(c.finishTime):c.laps.length+' кр.'}</td></tr>`).join('')
  if(markup!==cachedScores||!$('standings').children.length){$('standings').innerHTML=markup;cachedScores=markup}
}
function toMenu(stay=false){
  stopWatching()
  timer?.();timer=null;cancelAnimationFrame(frame);clear();dismiss()
  if(guest&&race)opt.model=race.cars[player].config.model
  if(guest&&lobby.net.id&&race){
    opt.track=race.track.id
    if(opt.track==='virage')opt.scale=race.track.scale
  }
  if(network){if(stay===true)lobby.unlock();else lobby.close()}
  linkPaused=false;$('linkState').hidden=true
  network=guest=paused=ended=false;race=null;feedback=null
  updateSound(null,null,false);$('game').hidden=true;$('menu').hidden=false;sync()
  if(stay===true)room()
}

// The host simulates the entire field. Replicate only the observable state at 25 Hz.
// Clients predict the short gap between snapshots for rendering, never for timing laps.
function snapshot(now){
  const cars=race.cars.map(c=>[
    fields.map(k=>k==="lapStart"||k==="finishTime"?c[k]:Math.round(c[k]*1e5)/1e5),
    c.laps,c.flipped,c.offTrack,c.broken,c.finished,c.gearBroken,c.inPit,c.empty,
    c.shell&&[c.shell.x,c.shell.y,c.shell.z,c.shell.yaw,c.shell.pitch,c.shell.roll],
    c.wheels.map(w=>[Math.round(w.angle*1e4),Math.round(w.spin*1e3),Math.round(w.omega*10),
      Math.round(w.travel*1e5),Math.round(w.skid*100),Math.round(w.load*100)])])
  const heard=remote.map(r=>r.progress(now))
  const drive=race.cars.map((c,i)=>i?replayState(c,heard[i].age):null)
  const harm=race.cars.map(c=>pack(c.harm))
  lobby.net.send({t:'state',time:race.time,cd:countdown,wait:waiting||undefined,cars,ack:heard.map(h=>h.ack),drive,
    harm:harm.some(Boolean)?harm:undefined})
}
function receive(id,data){
  if(data.t==='start'&&!race&&screen==='lobby'){
    if(!Array.isArray(data.ids)||data.ids.length<2||data.ids.length>6||
       !data.ids.every((key,i)=>typeof key==='string'&&(i===0?key==='host':/^p[a-z0-9]{1,14}$/.test(key)))||
       !Number.isInteger(data.laps)||data.laps<1||data.laps>30||!tracks.some(t=>t.id===data.track)||
       !Number.isFinite(data.scale)||data.scale<.95||data.scale>1.50)return
    return launch(data)
  }
  if(!network||!race)return
  if(data.t==='end'&&guest)return toMenu(true)
  if(data.t==='input'&&!guest){
    const i=ids.indexOf(id)
    if(i<=0)return
    const now=performance.now()
    remote[i].push({steer:value(data.s,-1,1,0),throttle:value(data.g,-1,1,0),brake:value(data.b,0,1),
      reset:data.r,pit:data.p},data.n,now,now-clock<100)
    return
  }
  if(data.t!=='state'||!guest||!validFrame(data,race))return
  countdown=value(data.cd,0,3);race.time=data.time
  waiting=!!data.wait;heardAt=performance.now()
  for(let i=0;i<data.cars.length;i++){
    const c=race.cars[i],a=data.cars[i]
    fields.forEach((k,j)=>c[k]=a[0][j])
    c.laps=a[1];c.flipped=a[2];c.offTrack=a[3];c.broken=a[4];c.finished=a[5]
    c.gearBroken=!!a[6];c.inPit=!!a[7];c.empty=!!a[8]
    // Parts are an optional key, so that pages of both ages can race together.
    c.harm=unpack(data.harm?.[i]??0)||c.harm
    c.reverse=c.u<-.045
    for(let j=0;j<4;j++){
      const w=c.wheels[j],v=a[10][j]
      w.angle=v[0]/1e4;w.spin=v[1]/1e3;w.omega=v[2]/10
      w.travel=v[3]/1e5;w.skid=v[4]/100;w.load=v[5]/100
    }
    const p=a[9]
    c.shell=Array.isArray(p)&&p.length===6&&p.every(Number.isFinite)?
      {x:p[0],y:p[1],z:p[2],yaw:p[3],pitch:p[4],roll:p[5]}:null
  }
  if(!ended&&watching<0)coach.observe(race,race.cars[player])
  feedback.frame(data,performance.now())
  dirty=true
}
function finishCount(){
  let n=0
  for(const c of race.cars)if(c.finished)n++
  return n
}
// Run after everything that is already in the event queue. Unlike a timer,
// a message channel keeps its pace in a hidden tab.
function settle(fn){
  const channel=new MessageChannel()
  channel.port1.onmessage=()=>{channel.port1.close();fn()}
  channel.port2.postMessage(0)
}
function tick(now){
  if(!race||linkPaused||!network&&(paused||ended))return
  const dt=value((now-clock)/1000,0,network?1.2:.25)
  if(dt<.001)return
  // After a long frame the guests' packets are already waiting in the event
  // queue. Let them in before simulating the time this tab has missed.
  if(network&&!guest&&dt>.1&&settling<2){
    if(!settling){
      settling=1
      settle(()=>{settling=2;tick(performance.now());settling=0})
    }
    return
  }
  clock=now
  const idle=network&&ended&&race.cars.every(c=>c.finished)
  const send=network&&(now-lastSent>=(idle?1000:38)||requestReset||requestPit)
  if(driving()&&(!guest||send||feedback?.input)){
    lastInput=readInput(Math.min(.08,(now-stamp)*.001))
    usedHelp||=opt.assist
    stamp=now
  }else if(!driving())lastInput={steer:0,throttle:0,brake:1}
  if(guest){
    // The first command tells the host that this pilot is ready.
    if(!painted&&!document.hidden)return
    // Send changes on the next frame instead of waiting for a 25 Hz snapshot.
    const changed=feedback.input&&now-lastSent>=15&&(!lastCommand||
      lastInput.brake!==lastCommand.brake||Math.abs(lastInput.steer-lastCommand.steer)>.01||
      Math.abs(lastInput.throttle-lastCommand.throttle)>.01)
    if(send||changed){
      const {steer:s,throttle:g,brake:b,reset:r,pit:p}=lastInput
      if(lobby.net.send({t:'input',s,g,b,r,p,n:feedback.input?now:undefined})){
        feedback.input?.(now,lastInput)
        lastCommand=lastInput;lastSent=now;requestReset=requestPit=false
      }
    }
    return
  }
  if(idle){
    if(send){lastSent=now;snapshot(now)}
    return
  }
  const step=1/120
  const finishedBefore=network?finishCount():0
  if(waiting){
    // Someone who never answers can hold the others up for ten seconds.
    patience-=dt
    waiting=patience>0&&(!painted&&!document.hidden||
      remote.some((r,i)=>i>0&&!r.heard&&!race.cars[i].config.ai))
  }else accum+=dt
  inputs[0]=lastInput
  if(network&&dt>.1)for(const r of remote)r.excuse(dt*1000)
  while(accum>=step){
    accum-=step
    if(network)for(let i=1;i<inputs.length;i++)inputs[i]=remote[i].play(now-accum*1000)
    if(countdown>0){countdown=Math.max(0,countdown-step);continue}
    stepRace(race,inputs,step)
    if(!ended&&watching<0)coach.observe(race,race.cars[player])
    requestReset=requestPit=false
  }
  if(send||network&&finishCount()>finishedBefore){
    lastSent=now;snapshot(now);dirty=true
  }
}
function loop(now){
  if(!race)return
  frame=requestAnimationFrame(loop)
  const dt=value((now-paintTime)/1000,.001,.15);paintTime=now
  tick(performance.now())
  if(linkPaused)return
  if(guest&&!ended){
    // The connection works but the host's tab does not answer.
    const silent=now-heardAt>900
    if($('linkState').hidden===silent){
      $('linkState').textContent='Ждём ведущего…'
      $('linkState').hidden=!silent
    }
  }
  if(ended||paused&&!network){
    if(ended&&dirty){scoreboard();dirty=false}
    return
  }
  const scene=feedback?feedback.draw(now):race
  const c=race.cars[player]
  if(!paused){
    const recorded=opt.videoGhost&&race.track.id==='virage'&&race.track.scale===1&&c.config.model==='ldrc'
    const elapsed=race.time-(recorded&&!c.laps.length?(coach.stripeTime??Infinity):c.lapStart)
    const ghost=opt.ghost&&race.cars.length===1&&!network?(recorded?clubGhost(elapsed):coach.ghost(elapsed)):null
    const focus=watching<0?player:watching
    const car=race.cars[focus]
    const controls=watching<0?lastInput:{
      steer:car.steer/specs[car.config.model].steer,throttle:car.u/ratedSpeed(car.config),brake:car.braking
    }
    renderer.render(scene,focus,opt.cam,opt.line,dt,ghost,controls,opt.crowd,countdown,opt.quality==='low'||adaptive<.65)
    painted=true
    hud(controls,scene,focus)
    if(!countdown&&opt.sound)updateSound(car,controls,true)
  }
  if(c.finished){
    if(watching<0){
      if(lapsSeen<c.laps.length){lapsSeen=c.laps.length;record(c)}
      if(race.cars.every(other=>other.finished)){results();return}
      sfx('finish')
      watch()
    }else if(race.cars[watching].finished){
      watch()
      if(ended)return
    }else if(!$('watchNext').disabled&&finishCount()===race.cars.length-1){
      $('watchPrev').disabled=$('watchNext').disabled=true
    }
  }
  frames++
  // Tune render resolution during the start lights. A slow renderer must
  // leave the main thread available for RC input and WebSocket events.
  if(now-fpsTime>=(countdown>0?480:1200)){
    const fps=frames*1000/(now-fpsTime)
    if(opt.fps)$('fpsReadout').textContent=Math.round(fps)+' FPS'
    if(opt.quality==='auto'&&fps<43&&adaptive>.34&&!paused&&!document.hidden){
      const pixels=Math.max($('view').width,$('view').height)
      const scale=Math.max(.34,Math.min(adaptive*.89,pixels/1520*Math.sqrt(fps/52)))
      if(scale<adaptive-.025){adaptive=scale;resize()}
    }
    frames=0;fpsTime=now
  }
}

$('explore').onclick=async()=>{
  $('explore').disabled=true
  try{
    const {workshop}=await import('./workshop.js')
    workshop(opt.model)
  }catch(error){
    console.error(error)
    toast('Не удалось открыть 3D-модель. Проверьте WebGL и соединение.')
  }finally{$('explore').disabled=false}
}

// Lesson bookmarks open a panel. USB permissions always require a separate click.
if(location.hash==='#workshop')$('explore').click()
if(location.hash==='#usb')usbMenu()
if(invitation())room()
else if(location.hash==='#online'&&innerWidth<=920)document.querySelector('.setup').scrollIntoView()
document.dispatchEvent(new Event('virage-ready'))
