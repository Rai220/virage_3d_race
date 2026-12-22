import {makeKit} from './kit.js'
import {icon} from './icons.js'
const {sin,cos,PI,min,max}=Math
const $=id=>document.getElementById(id)
const clamp=(v,a,b)=>max(a,min(b,v))
const ease=u=>u*u*(3-2*u)
const tags=['Шасси','Аккумулятор','Мотор','Шестерни','Кардан','Оси','Кулаки','Колёса','Подвеска','Тяги','Серво','Электроника','Кузов']
const ldrcPhoto='https://www.daddydrones.in/image/catalog/1%20HIGH%20SPEED%20CAR/LDRC2801/DESCRIPTION/'
const hitec='https://hitecrcd.co.jp/images/products/wltoys/rally/img_'
function descriptions(wl){
  return [
    ['Шасси',wl?'Алюминиевая нижняя дека соединяет подвески и несёт мотор. Сверху раму усиливает распорка. Видны винты и стойки крепления кузова.':'Основа машины — пластиковая ванна. На ней закреплены оси, рулевой узел и мотор. Снизу есть лючок для батареи.','Снимите кузов. Поверните модель и посмотрите на неё снизу.'],
    ['Аккумулятор '+(wl?'2S':'1S'),wl?'Две ячейки соединены последовательно. Номинально это 7,4 В, после зарядки до 8,4 В. Ёмкость пакета 400 мА·ч.':'Одна цилиндрическая ячейка спрятана в нижнем отсеке. Номинально 3,7 В, после зарядки до 4,2 В. Ёмкость 500 мА·ч.','В заезде дайте газ и отпустите. Под нагрузкой напряжение падает, а затем частично восстанавливается.'],
    ['Коллекторный мотор',wl?'Мотор 130 стоит вдоль шасси справа. Вал с маленькой шестернёй смотрит к задней оси. Чем быстрее крутится вал, тем чаще вращаются колёса.':'Мотор 130 стоит поперёк машины перед задней осью. Он превращает энергию аккумулятора во вращение вала.','Добавьте газ. Следите за маленькой шестернёй на конце вала.'],
    ['Редуктор','Маленькая ведущая шестерня крутит большую ведомую. Большая вращается медленнее, но даёт больше момента. После сильных ударов зубья изнашиваются, привод трещит и пропускает обороты.','Сравните, сколько оборотов делают соседние шестерни. Вращение замедлено для показа.'],
    ['Центральный вал','Вал идёт вдоль шасси. Он передаёт вращение между редукторами. На концах конические шестерни поворачивают поток мощности на 90° к колёсам.','Найдите оба конца вала. Проследите путь от мотора до передней оси.'],
    [wl?'Два дифференциала':'Жёсткие оси',wl?'Дифференциал даёт наружному колесу пройти больший путь в повороте. Внутреннее колесо вращается медленнее. У K989 по одному такому узлу спереди и сзади.':'Дифференциалов нет. Левое и правое колёса на оси крутятся одинаково. В повороте они проходят разный путь, поэтому шинам приходится скользить.','Выверните руль и прибавьте газ. Сравните скорость колёс на двух моделях.'],
    ['Поворотные кулаки','Кулак удерживает ступицу. При движении тяги он поворачивается вместе с колесом. Шарнир привода позволяет передавать тягу даже при повёрнутом колесе. От удара кулак гнётся, и колесо подтормаживает.','Поверните руль. Следите за передним колесом и концом его полуоси.'],
    ['Колёса и шины','Резина держится за дорожку. Когда вы одновременно разгоняетесь и круто поворачиваете, сцепления может не хватить. Машина соскользнёт наружу.','В разделе «Углы колёс» сравните схождение сверху и развал спереди.'],
    ['Независимая подвеска','Рычаги направляют колесо. При наезде на бугор колесо поднимается, пружина сжимается. Остальные колёса могут продолжать касаться дорожки.','Поднимите правое переднее колесо. Посмотрите, как меняется длина пружины.'],
    ['Рулевые тяги',wl?'Короткая тяга передаёт движение от качалки на поперечную тягу. Та ведёт оба кулака. Штатные тяги фиксированной длины. Для изменения геометрии применяют сменные детали. Погнутая тяга уводит машину в сторону.':'Поперечная тяга с пазом перемещается от качалки серво и поворачивает оба кулака. У штатной детали нет резьбовых муфт для регулировки схождения. Погнутая тяга уводит машину в сторону.','Двигайте руль влево и вправо. Тяга сдвигается поперёк шасси.'],
    ['Сервопривод','Серво получает команду от приёмника и поворачивает короткий рычаг — качалку. Она тянет рулевой механизм.',wl?'Найдите белую качалку на корпусе серво справа от кардана.':'Положение серво под передним кожухом показано условно. Поверните руль и проследите движение качалки.'],
    ['Приёмник и регулятор','По антенне приходят команды пульта. Приёмник передаёт положение руля на серво. Регулятор управляет мощностью мотора и направлением вращения. Рядом закреплена метка для считывателя на арке. Её неяркий красный диод светит вверх через лобовое стекло.','Найдите антенну, силовые провода и красный диод метки. На машине электроника может быть объединена на одной плате.'],
    ['Кузов',wl?'Лёгкая оболочка крепится к стойкам. Под ней находятся батарея, электроника и привод. При ударе кузов может слететь.':'Кузов закреплён на шасси. На этой версии есть задние защёлки и винт. Оболочка защищает узлы и может слететь при ударе.','Нажмите «Без кузова», затем «По деталям». Сравните с фотографией настоящей модели.']
  ]
}

// Each moving part has one immutable vertex buffer and its own rigid transform.
function bench(cv){
  const gl=cv.getContext('webgl',{alpha:true,antialias:true,powerPreference:'low-power'})
  if(!gl)return null
  const program=gl.createProgram()
  const vs=`
  attribute vec3 position,normal,paint;
  attribute float metal;
  uniform mat3 model,cam;
  uniform vec3 pos;
  uniform vec2 size;
  varying vec3 color;
  varying vec3 n;
  varying float gloss;
  void main(){
    vec3 p=cam*(model*position+pos);
    gl_Position=vec4(p.xy*size,-p.z/620.,1.);
    n=cam*model*normal;
    color=paint;
    gloss=metal;
  }`
  const fs=`
  precision mediump float;
  varying vec3 color;
  varying vec3 n;
  varying float gloss;
  uniform float focus,alpha;
  void main(){
    vec3 N=normalize(n);
    if(N.z<0.)N=-N;
    vec3 l=normalize(vec3(-.5,.9,.63));
    float light=.54+.58*max(0.,dot(N,l))+.21*max(0.,dot(N,vec3(.8,.25,.5)));
    float rim=pow(max(0.,1.-abs(N.z)),2.);
    float spec=pow(max(0.,dot(N,normalize(l+vec3(0.,0.,1.)))),23.);
    vec3 c=color*light + (.055+gloss*.37)*spec + (.11+gloss*.18)*rim*vec3(.68,.83,1.);
    if(gloss>1.5)c=color;
    c=c*(1.+min(0.,focus)*.22)+max(0.,focus)*vec3(.09,.055,.01)*(1.+rim);
    gl_FragColor=vec4(c,alpha);
  }`
  for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src);gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader);gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const attrs=['position','normal','paint','metal'].map(n=>gl.getAttribLocation(program,n))
  attrs.forEach(i=>gl.enableVertexAttribArray(i))
  const u=Object.fromEntries('model cam pos size focus alpha'.split(' ').map(k=>[k,gl.getUniformLocation(program,k)]))
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(0,0,0,0)
  let parts=[]
  function load(objects){
    for(const p of parts)gl.deleteBuffer(p.buffer)
    parts=objects
    for(const p of parts){
      p.buffer=gl.createBuffer();p.count=p.vertices.length/10
      gl.bindBuffer(gl.ARRAY_BUFFER,p.buffer)
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(p.vertices),gl.STATIC_DRAW)
      delete p.vertices
    }
  }
  const unit=[1,0,0,0,1,0,0,0,1]
  function render(s,cam,zoom,y){
    gl.viewport(0,0,cv.width,cv.height)
    gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT)
    gl.uniformMatrix3fv(u.cam,false,cam)
    gl.uniform2f(u.size,2*zoom/cv.clientWidth,2*zoom/cv.clientHeight)
    for(const p of parts){
      const cover=p.id===12
      if(cover&&s.lift>=1)continue
      const [delta,matrix]=p.pose?p.pose(s):[[0,0,0],unit]
      const pos=p.center.map((v,j)=>v+p.explode[j]*(cover?s.lift:s.spread)+delta[j]-(j===1?y:0))
      gl.uniform3fv(u.pos,pos)
      gl.uniformMatrix3fv(u.model,false,matrix)
      gl.uniform1f(u.focus,s.id===0||s.id===12||s.id<0?0:p.id===s.id?1:-1)
      gl.uniform1f(u.alpha,cover?min(1,2*(1-s.lift)):1)
      gl.bindBuffer(gl.ARRAY_BUFFER,p.buffer)
      attrs.forEach((a,i)=>gl.vertexAttribPointer(a,i===3?1:3,gl.FLOAT,false,40,i*12))
      gl.drawArrays(gl.TRIANGLES,0,p.count)
    }
  }
  return {load,render}
}
function view(y,p){
  return [cos(y),-sin(y)*sin(p),sin(y)*cos(p),0,cos(p),sin(p),-sin(y),-cos(y)*sin(p),cos(y)*cos(p)]
}
const guideViews=[[.5,.81],[-.74,.84],[-.38,.68],[-.92,.69],[-.04,1.08],[-.92,.69],[.99,.49],[.57,.52],[.44,.42],[.28,1.24],[.68,.81],[.21,.96],[.58,.41]]
const pad=n=>String(n).padStart(2,'0')
let stage,lab,stop
export function workshop(model){
  if(!lab){
    lab=document.createElement('dialog')
    lab.id='workshop'
    lab.innerHTML=`
    <div class="workHead">
      <button id="exitLab">${icon('left')}<span>В гараж</span></button>
      <h2>Устройство машины</h2>
      <div class="seg"><button data-wmodel="ldrc">LDRC</button><button data-wmodel="wltoys">WLtoys</button></div>
    </div>
    <div class="workBody">
      <section class="workDisplay">
        <div class="bench">
          <div class="workInfo"><b id="kitName"></b><span>1:28 · Учебная схема</span></div>
          <canvas id="bench"></canvas>
          <svg id="axes" aria-hidden="true"><path stroke="#dae8f4" stroke-width="1.4" stroke-dasharray="6 5" opacity=".7" fill="none"/><path stroke="#ffca16" stroke-width="2" fill="none"/></svg>
          <div id="pins"></div>
          <div class="workViews"><button title="Приблизить" id="zoomIn">+</button><button title="Отдалить" id="zoomOut">−</button><button title="Исходный ракурс" id="frontView">${icon('reset')}</button><button title="Показать или скрыть номера" id="marks">№</button></div>
          <p class="dragTip">Потяните, чтобы повернуть · Колесо мыши для масштаба</p>
          <div id="photoView" hidden><img id="realPhoto" alt="Фото узла модели" referrerpolicy="no-referrer"><span id="photoState"></span><a target="_blank" rel="noopener noreferrer" id="photoSource">Открыть оригинал ↗</a><button id="exitPhoto">${icon('x')} К модели</button></div>
        </div>
        <div class="workTools">
          <div class="seg"><button data-stage="0">В сборе</button><button data-stage="1">Без кузова</button><button data-stage="2">По деталям</button></div>
          <button id="teach">▶ Автопоказ</button>
        </div>
        <div class="workInputs" id="workInputs"></div>
      </section>
      <aside class="lesson">
        <div class="seg lessonTabs"><button id="partsTab">Узлы машины</button><button id="angleTab">Углы колёс</button></div>
        <div id="lessonCopy"></div>
        <div class="lessonLinks"><button id="viewSource">${icon('camera')} Фото детали</button><a id="partLinks" target="_blank" rel="noopener noreferrer">Каталог и фото ↗</a></div>
        <div id="workParts"></div>
      </aside>
    </div>`
    document.body.append(lab)
    lab.onclose=()=>stop?.()
    $('exitLab').onclick=()=>lab.close()
    stage=bench($('bench'))
  }
  stop?.()
  if(!lab.open)lab.showModal()
  const cv=$('bench'),pins=$('pins')
  const s={id:-1,steer:0,differential:0,spin:0,bump:0,camber:0,toe:0,lift:0,spread:0}
  let wl=model==='wltoys',kit,parts,order,labels,alive=true,showPins=true,angle=false,mode=2
  let yaw=.54,pitch=.68,ty=yaw,tp=pitch,zoom=1,desired=1
  let playing=false,step=0,elapsed=0,last=performance.now(),frame,dirty=true,drag=null
  let gas=0,steer=0,bump=0,camber=0,toe=0
  const resize=()=>{
    const ratio=min(devicePixelRatio,1.65,1600/max(1,cv.clientWidth))
    cv.width=Math.round(cv.clientWidth*ratio);cv.height=Math.round(cv.clientHeight*ratio);dirty=true
  }
  const ro=new ResizeObserver(resize)
  ro.observe(cv)
  stop=()=>{alive=false;ro.disconnect();cancelAnimationFrame(frame);stage?.load([])}
  const buttons=q=>[...lab.querySelectorAll(q)]
  function active(selector,test){
    for(const b of buttons(selector)){
      const value=test(b)
      b.classList.toggle('selected',value)
      b.setAttribute('aria-pressed',String(value))
    }
  }
  function setup(w){
    wl=w;parts=descriptions(wl)
    order=[0,1,2,3,4,5,6,7,...wl?[8]:[],9,10,11,12]
    labels=[...tags]
    if(wl)labels[5]='Дифференциалы'
    $('kitName').textContent=wl?'WLtoys K989':'LDRC LD2801'
    $('partLinks').href='https://github.com/Rai220/virage_3d_race/blob/main/'+(wl?'WLTOYS':'LDRC')+'.md'
    kit=makeKit(wl);stage?.load(kit.parts)
    active('[data-wmodel]',b=>(b.dataset.wmodel==='wltoys')===wl)
    pins.replaceChildren()
    for(const pin of kit.pins){
      const b=pin.node=document.createElement('button')
      b.textContent=order.indexOf(pin.id)+1;b.title=parts[pin.id][0]
      b.dataset.part=pin.id;b.setAttribute('aria-label',b.title)
      pin.lead=document.createElement('i')
      pins.append(pin.lead,b);b.onclick=()=>pick(pin.id)
    }
    $('workParts').innerHTML=order.map((k,i)=>'<button data-part="'+k+'"><b>'+pad(i+1)+'</b>'+labels[k]+'</button>').join('')
    for(const b of buttons('#workParts button'))b.onclick=()=>pick(+b.dataset.part)
    s.spread=s.lift=gas=steer=bump=s.spin=s.differential=0;ty=.39;tp=.62;desired=1
    showParts();choose(0,false);setMode(2)
    if(!stage){
      $('photoState').textContent='Для вращения модели нужен WebGL. Доступны описания и фото деталей.'
      $('photoView').hidden=false
    }
  }
  function setMode(n){
    mode=n;dirty=true
    active('[data-stage]',b=>+b.dataset.stage===n)
    if(!!n&&s.id===12)choose(0,false)
    if(!n&&s.id!==12)choose(12,false)
  }
  function choose(id,turn=true){
    s.id=id;dirty=true
    if(turn)lab.querySelector('.lesson').scrollTop=0
    const [title,copy,hint]=parts[id]
    $('lessonCopy').innerHTML=`<div class="lessonIndex">${pad(order.indexOf(id)+1)} / ${pad(order.length)}</div>
      <h3>${title}</h3><p>${copy}</p><p class="tip">${hint}</p>`
    if(turn){[ty,tp]=guideViews[id];desired=1}
    active('[data-part]',b=>+b.dataset.part===id)
    $('photoView').hidden=true
    if(!stage)photo()
  }
  function pick(id){
    auto(false)
    lab.scrollTop=0
    if(angle)showParts()
    if(id===12||!mode)setMode(id===12?0:2)
    choose(id)
  }
  function slider(id,title,span,value,unit='',minVal=-span){
    return `<label><span>${title} <output id="${id}Val">${value}${unit}</output></span>
      <input aria-label="${title}" id="${id}" min="${minVal}" max="${span}" value="${value}" type="range"></label>`
  }
  function wire(name,suffix,cb){
    $(name).oninput=()=>{
      auto(false);dirty=true
      $(name+'Val').value=$(name).value+suffix
      cb(+$(name).value)
    }
  }
  function showParts(){
    angle=false;camber=toe=0
    $('workParts').hidden=false
    $('partsTab').classList.add('selected');$('angleTab').classList.remove('selected')
    $('workInputs').innerHTML=slider('benchSteer','Руль',26,steer,'°')+slider('benchGas','Газ',100,gas,'%',0)+
      (wl?slider('benchBump','Ход колеса',5,bump,' мм',0):'')
    wire('benchSteer','°',v=>steer=v)
    wire('benchGas','%',v=>gas=v)
    if(wl)wire('benchBump',' мм',v=>bump=v)
    $('viewSource').lastChild.textContent=' Фото детали'
  }
  function showAngles(){
    lab.scrollTop=0;lab.querySelector('.lesson').scrollTop=0;auto(false);setMode(1);dirty=true
    angle=true;steer=gas=bump=0
    s.id=7
    $('partsTab').classList.remove('selected');$('angleTab').classList.add('selected')
    $('workParts').hidden=true
    $('photoView').hidden=true
    $('lessonCopy').innerHTML=`<div class="lessonIndex">Геометрия · учебный стенд</div>
      <h3>Настройка колёс</h3>
      <p><b>Схождение</b> видно сверху. Плюс сближает передние кромки колёс, минус разводит их.</p>
      <p><b>Развал</b> виден спереди. При отрицательном угле верх колеса наклонён к центру машины.</p>
      <p><b>Триммер</b> немного поворачивает оба колеса в одну сторону. Так добиваются прямого хода при отпущенном руле.</p>
      <p class="tip">${wl?'У K989 штатные тяги фиксированной длины. Схождение меняют подбором тяг, развал — длиной верхних рычагов. Для плавной регулировки нужны тюнинговые детали.':'У LD2801 цельная тяга. Триммером можно выставить прямой ход. Здесь углы меняются для наглядности. Штатных винтов развала и схождения нет.'}</p>
      <div class="angleViews"><button id="plan">Сверху</button><button id="nose">Спереди</button><button id="straight">Сброс</button></div>`
    $('workInputs').innerHTML=slider('benchToe','Схождение',8,toe,'°')+slider('benchCamber','Развал',10,camber,'°')+slider('benchTrim','Триммер',8,steer,'°')
    $('viewSource').lastChild.textContent=' Фото шасси'
    $('plan').onclick=()=>{ty=0;tp=PI/2;desired=1.18;dirty=true}
    $('nose').onclick=()=>{ty=PI/2;tp=.04;desired=1.47;dirty=true}
    $('straight').onclick=()=>{toe=camber=0;showAngles()}
    wire('benchToe','°',v=>{toe=v;$('plan').click()})
    wire('benchCamber','°',v=>{camber=v;$('nose').click()})
    wire('benchTrim','°',v=>{steer=v;$('plan').click()})
    $('plan').click()
  }
  function auto(on){
    playing=on;elapsed=0
    $('teach').textContent=on?'Ⅱ Остановить':'▶ Автопоказ'
    if(on){
      if(angle)showParts()
      step=0;setMode(0);choose(12)
    }
    dirty=true
  }
  function photo(){
    auto(false);lab.scrollTop=0
    const id=angle?0:s.id
    const url=wl?hitec+pad([7,11,12,12,15,15,10,10,10,10,7,14,1][id])+'.jpg':
      ldrcPhoto+(['EE','EE','EE','EE','EE','DD','DD','DD','EE','DD','EE','EE','JJ'][id])+'.jpg'
    const real=wl?wlPartPhotos[id]||url:ldPartPhotos[id]||url
    $('photoView').hidden=false
    $('photoState').textContent='Открываю фото…'
    const img=$('realPhoto')
    img.hidden=true
    img.onload=()=>{img.hidden=false;$('photoState').textContent=''}
    img.onerror=()=>{$('photoState').textContent='Фото не загрузилось. Откройте каталог по ссылке.'}
    img.src=$('photoSource').href=real
  }
  $('viewSource').onclick=photo
  $('exitPhoto').onclick=()=>{$('photoView').hidden=true}
  $('teach').onclick=()=>auto(!playing)
  $('partsTab').onclick=()=>{auto(false);showParts();choose(0);setMode(2)}
  $('angleTab').onclick=showAngles
  for(const b of buttons('[data-stage]'))b.onclick=()=>{auto(false);if(angle){showParts();choose(0)}setMode(+b.dataset.stage);desired=1}
  for(const b of buttons('[data-wmodel]'))b.onclick=()=>{auto(false);setup(b.dataset.wmodel==='wltoys')}
  $('frontView').onclick=()=>{ty=.39;tp=.62;desired=1;dirty=true}
  $('marks').onclick=()=>{showPins=!showPins;dirty=true}
  const zoomBy=f=>{desired=clamp(desired*f,.52,2.8);dirty=true}
  $('zoomIn').onclick=()=>zoomBy(1.2);$('zoomOut').onclick=()=>zoomBy(1/1.2)
  cv.onwheel=e=>{e.preventDefault();zoomBy(Math.exp(clamp(-e.deltaY*.002,-.3,.3)))}
  cv.onpointerdown=e=>{auto(false);drag=[e.clientX,e.clientY,yaw,pitch];cv.setPointerCapture(e.pointerId)}
  cv.onpointermove=e=>{
    if(!drag)return
    ty=drag[2]-(e.clientX-drag[0])*.009
    tp=clamp(drag[3]+(e.clientY-drag[1])*.009,-1.57,PI/2)
    dirty=true
  }
  cv.onlostpointercapture=()=>{drag=null}
  function frameAt(now){
    if(!alive)return
    frame=requestAnimationFrame(frameAt)
    const dt=clamp((now-last)/1000,.001,.07)
    last=now
    if(playing){
      elapsed+=dt
      const queue=[12,0,1,11,10,9,6,2,3,4,5,7,...wl?[8]:[]]
      if(elapsed>5.4){
        elapsed=0;step++
        if(step>=queue.length){auto(false);showParts();choose(0);setMode(1)}
        else{choose(queue[step]);setMode(step===1?1:2)}
      }
      const v=sin(elapsed*2)
      steer=Math.round(([6,9,10,5].includes(s.id)?21:4)*v)
      gas=[2,3,4,5,7].includes(s.id)?55:0
      bump=s.id===8?Math.round(2.5*(v+1)):0
      for(const [id,val,label] of [['benchSteer',steer,'°'],['benchGas',gas,'%'],['benchBump',bump,' мм']]){
        if($(id)){$(id).value=val;$(id+'Val').value=val+label}
      }
      dirty=true
    }
    if(!dirty&&!gas)return
    dirty=false
    function toward(x,target,rate=7){
      if(Math.abs(target-x)<.001)return target
      dirty=true
      return x+(target-x)*(1-Math.exp(-dt*rate))
    }
    const coverGoal=mode>0?1:0
    // The shell clears the chassis before the hardware fans out.
    s.lift=toward(s.lift,coverGoal||s.spread>.09?1:0,4.8)
    s.spread=toward(s.spread,mode===2&&s.lift>.73?1:0,4)
    s.spin+=dt*gas*.031
    s.differential+=dt*gas*.031*s.steer*.5
    s.steer=toward(s.steer,steer*PI/180,14)
    s.toe=toward(s.toe,toe*PI/180,13)
    s.camber=toward(s.camber,camber*PI/180,13)
    s.bump=toward(s.bump,bump,14)
    yaw=toward(yaw,ty);pitch=toward(pitch,tp);zoom=toward(zoom,desired)
    const cam=view(yaw,pitch)
    const h=cv.clientHeight,w=cv.clientWidth
    const width=199+43*s.spread
    const height=129+s.spread*45
    const scale=min(w/width,h/height)*zoom
    const cy=21+s.spread*8
    stage?.render(s,cam,scale,cy)
    const planar=Math.abs(pitch-PI/2)<.12
    const front=Math.abs(pitch-.04)<.12&&Math.abs(yaw-PI/2)<.12
    $('axes').style.display=angle&&(planar||front)?'block':'none'
    if(angle&&(planar||front)){
      let ref='',actual=''
      const pt=(x,y,z)=>{
        const pixel=j=>scale*(x*cam[j]+(y-cy)*cam[3+j]+z*cam[6+j])
        return (w/2+pixel(0))+','+(h/2-pixel(1))
      }
      for(const side of [-1,1]){
        const x=wl?49:51.2,z=side*36,a=s.steer-side*s.toe,r=s.camber*side
        const baseline=t=>planar?pt(x+t,13,z):pt(x,13+t,z)
        const line=t=>planar?pt(x+t*cos(a),13,z+t*sin(a)):pt(x,13+t*cos(r),z+t*sin(r))
        const len=planar?28:26
        ref+='M'+baseline(-len)+' L'+baseline(len)
        actual+='M'+line(-len)+' L'+line(len)
      }
      $('axes').firstChild.setAttribute('d',ref)
      $('axes').lastChild.setAttribute('d',actual)
    }
    const occupied=[]
    for(const p of kit.pins){
      p.node.hidden=angle||!showPins||!stage||(!mode?p.id!==12:p.id===12)||Math.abs(s.spread-(mode===2?1:0))>.27
      p.lead.hidden=p.node.hidden
      if(p.node.hidden)continue
      const pts=p.point.map((v,i)=>v+p.dir[i]*s.spread-(i===1?cy:0))
      const project=j=>scale*(pts[0]*cam[j]+pts[1]*cam[3+j]+pts[2]*cam[6+j])
      const ax=w/2+project(0),ay=h/2-project(1)
      if(ax<0||ax>w||ay<0||ay>h){p.node.hidden=p.lead.hidden=true;continue}
      const dx=ax-w/2,dy=ay-h/2
      const theta=Math.atan2(dy,dx)
      let x,y
      for(let i=0;i<26;i++){
        const a=theta+Math.ceil(i/2)*(i%2?-1:1)*.55
        const len=(i<12?1:1.65)*(w<560?28:44)
        x=clamp(ax+len*cos(a),16,w-16);y=clamp(ay+len*sin(a),17,h-26)
        if(!occupied.some(q=>Math.hypot(q[0]-x,q[1]-y)<27))break
      }
      occupied.push([x,y])
      p.node.style.transform='translate('+Math.round(x-12)+'px,'+Math.round(y-12)+'px)'
      p.lead.style.width=Math.hypot(x-ax,y-ay)+'px'
      p.lead.style.transform='translate('+ax+'px,'+ay+'px) rotate('+Math.atan2(y-ay,x-ax)+'rad)'
      p.lead.classList.toggle('selected',s.id===p.id)
    }
  }
  setup(model==='wltoys');resize();frame=requestAnimationFrame(frameAt)
}
const ldPartPhotos={
  "1": "https://www.ld-rc.com/1780-large_default/ldrc-ld2801-rc-car-parts-37v-500mah-ph20-battery-2801-001.jpg",
  "2": "https://www.ld-rc.com/1343-large_default/ldrc-ld2801-high-speed-rc-car-parts-original-motor-2801-039.jpg",
  "3": "https://www.ld-rc.com/1319-large_default/ldrc-ld2801-high-speed-rc-car-parts-whole-car-gear-2801-027.jpg",
  "4": "https://www.ld-rc.com/1779-large_default/ldrc-ld2801-high-speed-rc-car-parts-transmission-shaft-2801-043.jpg",
  "5": "https://www.ld-rc.com/1345-large_default/ldrc-ld2801-high-speed-rc-car-parts-rear-hexagonal-shaft-2801-040.jpg",
  "6": "https://www.ld-rc.com/1778-large_default/ldrc-ld2801-high-speed-rc-car-parts-steering-cup-2801-042.jpg",
  "9": "https://www.ld-rc.com/2078-large_default/ldrc-ld2801-rc-car-parts-servo-linkage.jpg",
  "10": "https://www.ld-rc.com/1786-large_default/ldrc-ld2801-rc-car-parts-43g-steering-servo-2801-021.jpg",
  "11": "https://www.ld-rc.com/1775-large_default/ldrc-ld2801-high-speed-rc-car-parts-servo-circuit-board-2801-030.jpg",
  "12": "https://www.ld-rc.com/1773-large_default/ldrc-ld2801-high-speed-rc-car-parts-body-assembly-2801-028.jpg"
}

const wlPartPhotos={
  "5": "https://hobbykoo.com/wp-content/uploads/2022/06/K989-26-Differentiel-Wltoys-2-pcs.jpg",
  "6": "https://hobbykoo.com/wp-content/uploads/2022/06/K989-3420JEU20DE20PIVOTS20DE20DIRECTION20AVANT.jpg",
  "9": "https://hobbykoo.com/wp-content/uploads/2022/06/K989-4120BIELLETTE20DE20DIRECTION.jpg",
  "10": "https://hobbykoo.com/wp-content/uploads/2023/05/K989-5820Servo20de20direction20320fils205g.jpg"
}
