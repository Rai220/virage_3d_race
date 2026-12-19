// A read-only 115200 8N1 iBUS servo stream. No DTR/RTS commands, no port writes.
// Keep packet assembly independent of the read boundaries chosen by the browser.
export class Receiver {
  constructor(){
    this.frame=new Uint8Array(32)
    this.reset()
  }
  reset(){
    this.used=this.valid=0
    this.last=-Infinity
    this.active=null
    this.channels=null
  }
  feed(bytes,now=performance.now()){
    const b=this.frame
    for(const v of bytes){
      if(!this.used&&v!==32)continue
      if(this.used===1&&v!==64){this.used=+(v===32);continue}
      b[this.used++]=v
      if(this.used!==32)continue
      let sum=65535
      for(let i=0;i<30;i++)sum-=b[i]
      if(sum!==(b[30]|b[31]<<8)){
        // Recover after a dropped byte, even with a second packet already in progress.
        let j=1
        while(j<32 && (b[j]!==32 || j<31&&b[j+1]!==64))j++
        b.copyWithin(0,j);this.used=32-j
        continue
      }
      this.used=0
      const us=Array.from({length:14},(_,k)=>b[2+k*2]|b[3+k*2]<<8)
      this.channels=us
      const ok=t=>t>=800&&t<=2200
      if(!ok(us[0])||!ok(us[1])){
        this.active=null;this.valid=0
        continue
      }
      if(now-this.last>150){this.valid=0;this.active=null}
      this.last=now
      if(++this.valid<2)continue
      this.active={id:'ESP32 / iBUS',connected:true,index:99,mapping:'',buttons:[],
        axes:us.map(t=>ok(t)?(t-1500)/700:0)}
    }
  }
  pad(now=performance.now()){
    return now-this.last>150?null:this.active
  }
}

export class SerialLink {
  constructor(){
    this.decoder=new Receiver()
    this.port=null
    this.busy=false
    this.message=''
  }
  pad(){return this.decoder.pad()}
  async connect(){
    if(this.busy||this.port)return
    this.busy=true
    this.message=''
    try{
      const port=await navigator.serial.requestPort()
      await port.open({baudRate:115200,dataBits:8,stopBits:1,parity:'none',flowControl:'none'})
      this.port=port
      this.decoder.reset()
      this.session=this.listen(port)
      return true
    }catch(e){
      this.message=e.name==='NotFoundError'?'Выбор порта отменён.':'Порт недоступен. Закройте монитор порта и повторите попытку.'
      return false
    }finally{this.busy=false}
  }
  async listen(port){
    let reader
    try{
      reader=this.reader=port.readable.getReader()
      while(this.port===port){
        const {value,done}=await reader.read()
        if(done)break
        this.decoder.feed(value)
      }
    }catch{
      this.message='Связь с приёмником прервалась.'
    }finally{
      this.decoder.reset()
      reader?.releaseLock()
      this.reader=null
      try{await port.close()}catch{}
      if(this.port===port)this.port=null
    }
  }
  async disconnect(){
    this.decoder.reset()
    try{await this.reader?.cancel()}catch{}
    await this.session
    this.message=''
  }
  panel(node,select){
    node.innerHTML=`
      <p>Обычная ESP32 с прошивкой «Вираж» или выход iBUS через USB–UART. Для ESP32-S3 в режиме джойстика используйте обычное подключение выше.</p>
      <button type="button" id="serialOpen">Выбрать USB-порт</button>
      <p id="serialState" role="status"></p><div id="serialValue"></div>
      <a href="https://github.com/Rai220/virage_3d_race/tree/main/receiver" rel="noopener" target="_blank">Схема и прошивка для ESP32 ↗</a>`
    const button=node.querySelector('button'),status=node.querySelector('#serialState'), data=node.querySelector('#serialValue')
    const supported=!!navigator.serial?.requestPort
    const refresh=()=>{
      const rx=this.decoder, valid=rx.pad()
      button.disabled=this.busy||!supported
      button.textContent=this.port?'Отключить порт':'Выбрать USB-порт'
      status.textContent=!supported?'Откройте игру по HTTPS в Chrome или Edge на компьютере.':
        this.port?(valid?'Сигнал есть. Проверьте каналы и откалибруйте пульт выше.':
        !rx.channels?'Порт открыт. Жду пакеты iBUS на 115200 бод…':'Нет сигнала. Проверьте питание, CH1 и CH2 приёмника.'):this.message
      data.textContent=valid?'CH1  '+rx.channels[0]+' мкс    ·    CH2  '+rx.channels[1]+' мкс':''
    }
    button.onclick=async ()=>{
      button.disabled=true
      if(this.port){await this.disconnect();select(false)}
      else if(await this.connect())select()
      refresh()
    }
    refresh()
    const timer=setInterval(refresh,100)
    return ()=>clearInterval(timer)
  }
}
