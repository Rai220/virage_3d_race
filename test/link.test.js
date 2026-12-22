// How the pages judge and restore a connection. The clock, the timers and
// the server are played by the test.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createNet} from '../net.js'

function setup(t) {
  const sockets=[], timers=new Set()
  let time=1e12
  t.mock.method(Date,'now',()=>time)
  t.mock.method(globalThis,'setInterval',(fn,ms)=>{const timer={fn,ms};timers.add(timer);return timer})
  t.mock.method(globalThis,'clearInterval',timer=>{timers.delete(timer)})
  const real=globalThis.WebSocket
  t.after(()=>{globalThis.WebSocket=real})
  globalThis.WebSocket=class {
    readyState=0;bufferedAmount=0;sent=[]
    constructor(){sockets.push(this)}
    send(text){this.sent.push(JSON.parse(text))}
    close(){this.readyState=3}
    open(){this.readyState=1;this.onopen()}
    receive(m){this.onmessage({data:JSON.stringify(m)})}
    drop(){this.readyState=3;this.onclose()}
    take(type){return this.sent.filter(m=>m.t===type)}
  }
  // Timers of a given length become due once, however long the tab has slept.
  const wake=(ms,due)=>{time+=ms;for(const timer of [...timers])if(due(timer.ms)&&timers.has(timer))timer.fn()}
  return {sockets,
    beat:ms=>wake(ms,length=>length===2000),
    retry:()=>wake(300,length=>length<500),
    pass:ms=>{time+=ms},
    pong(socket){socket.receive({t:'pong',n:socket.take('ping').at(-1).n})}
  }
}

async function room(env) {
  const links=[], closed=[], messages=[]
  const net=createNet({onLink:up=>links.push(up),onClose:reason=>closed.push(reason),
    onMessage:(id,data)=>messages.push(data)})
  const opened=net.host('ws://relay.test/ws','Ястреб')
  const socket=env.sockets.at(-1)
  socket.open()
  socket.receive({t:'welcome',id:'host',code:'123456',token:'secret',present:[],away:[]})
  assert.equal(await opened,'123456')
  return {net,socket,links,closed,messages}
}

test('online · a hidden tab does not mistake its own sleep for a lost connection',async t=>{
  const env=setup(t), {net,socket,links}=await room(env)
  env.pong(socket)
  // Browsers wake a hidden tab once a minute.
  for(let minute=0;minute<5;minute++){
    env.beat(60000)
    env.pass(40)
    env.pong(socket)
  }
  assert.equal(env.sockets.length,1)
  assert.equal(socket.take('ping').length,6)
  assert.deepEqual(links,[])
  // A server that stops answering is still noticed, and the seat restored.
  for(let i=0;i<4;i++)env.beat(2000)
  assert.deepEqual(links,[false])
  assert.equal(net.reconnecting,true)
  env.retry()
  assert.equal(env.sockets.length,2)
  const next=env.sockets[1]
  next.open()
  assert.deepEqual(next.sent,[{t:'resume',code:'123456',id:'host',token:'secret'}])
  next.receive({t:'welcome',id:'host',code:'123456',token:'secret',present:[],away:[]})
  assert.deepEqual(links,[false,true])
  net.close()
})

for(const confirmed of [true,false])test('online · a start '+(confirmed?'known to the server is repeated only to the pilots':'lost with the connection is repeated for everyone'),async t=>{
  const env=setup(t), {net,socket}=await room(env)
  env.pong(socket)
  socket.receive({t:'join',id:'p1'})
  const start={t:'start',ids:['host','p1'],configs:[{model:'ldrc'},{model:'ldrc'}]}
  assert.equal(net.send(start),true)
  const {round}=socket.take('data').at(-1)
  assert.ok(round)
  if(confirmed)env.pong(socket)
  socket.drop()
  env.retry()
  const next=env.sockets[1]
  next.open()
  next.receive({t:'welcome',id:'host',code:'123456',token:'secret',present:['p1'],away:[]})
  const copies=next.take('data')
  assert.ok(copies.every(m=>m.round===round),'the same round, or the pilots would start twice')
  assert.deepEqual(copies.map(m=>m.to),confirmed?['p1']:[undefined,'p1'])
  net.close()
})

test('online · a crowded connection drops stale positions but not the events of the race',async t=>{
  const env=setup(t), {net,socket}=await room(env)
  socket.receive({t:'join',id:'p1'})
  const state={t:'state',cars:'x'.repeat(2000)}
  assert.equal(net.send(state),true)
  socket.bufferedAmount=6000
  assert.equal(net.send(state),true)
  socket.bufferedAmount=9000
  assert.equal(net.send(state),false)
  assert.equal(net.send({t:'end'}),true)
  assert.equal(socket.take('data').length,3)
  net.close()
})
