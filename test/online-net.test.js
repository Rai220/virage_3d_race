import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {request} from 'node:http'
import {setTimeout as wait} from 'node:timers/promises'
import {createNet, pilotKey} from '../net.js'
import {createRelay} from '../relay.mjs'

const origin = 'https://club.example'

async function until(predicate) {
  const end = Date.now() + 4000
  while (!predicate()) {
    assert.ok(Date.now() < end, 'Timed out: ' + predicate)
    await wait(10)
  }
}

async function fixture(t, options = {}) {
  const sockets = []
  const relay = createRelay({origins:[origin], ...options})
  // The Node 22 client does not send a browser Origin by default.
  relay.prependListener('upgrade', (req, socket) => {
    if (!req.headers['x-check-origin']) req.headers.origin = origin
    sockets.push(socket)
  })
  relay.listen(0, '127.0.0.1')
  await once(relay, 'listening')
  t.after(() => {
    relay.close()
    for (const socket of sockets) socket.destroy()
  })
  const addr = '127.0.0.1:' + relay.address().port
  return {sockets, addr, relay, url:'ws://' + addr + '/ws'}
}

function pilot(t) {
  const links = [], peerLinks = [], left = [], messages = [], closed = []
  const net = createNet({
    onLink: connected => links.push(connected),
    onPeerLink: (id, up) => peerLinks.push([id, up]),
    onLeave: id => left.push(id),
    onMessage: (id, data) => messages.push(data),
    onClose: reason => closed.push(reason)
  })
  t.after(() => net.close())
  return {links, peerLinks, left, messages, closed, net}
}

function lineup(id, model='ldrc') {
  return [{id:'host', car:{name:'Ястреб',model,drive:'awd',power:1}},
    {id, car:{name:'Лис',model,drive:'rwd',power:.65}}]
}

function start(pilots, heat=1) {
  return {t:'start', heat, track:'oval', scale:1, laps:3,
    ids:pilots.map(p=>p.id), configs:pilots.map(p=>p.car)}
}

test('online · guest and host cuts, room lock, round replay, private pilot IDs, both return', async t => {
  const observe = [], drops = []
  const board = {
    observe: (room, seat, data) => observe.push([seat.id, seat.pilotKey, data.t]),
    drop: (room, id) => drops.push(id)
  }
  const {url, sockets} = await fixture(t, {board})
  const host = pilot(t), guest = pilot(t)
  const code = await host.net.host(url, 'Ястреб')
  const id = await guest.net.join(code, url, 'Лис')
  const pilots = lineup(id)
  guest.net.send({t:'config', car:pilots[1].car})
  await until(() => host.net.ping !== null && guest.net.ping !== null && observe.length)
  assert.deepEqual(host.net.peers, [id])
  assert.deepEqual(observe[0], [id, pilotKey('Лис'), 'config'])
  assert.deepEqual(host.messages, [{t:'config',car:pilots[1].car}])

  sockets[1].destroy()
  await until(() => host.peerLinks.length && guest.net.reconnecting)
  host.net.send(start(pilots))
  host.net.setLocked(true)
  await until(() => guest.messages.some(m => m.t === 'start'))
  assert.deepEqual(guest.links, [false,true])
  assert.deepEqual(host.peerLinks, [[id,false],[id,true]])
  assert.equal(guest.net.id, id)
  assert.deepEqual(host.left, [])
  guest.net.send({t:'input', g:.42})
  await until(() => host.messages.some(m => m.g === .42))
  assert.deepEqual(observe.at(-1), [id, pilotKey('Лис'), 'input'])
  assert.deepEqual(observe.filter(a => a[2] === 'start'), [['host',pilotKey('Ястреб'),'start']])

  sockets[0].destroy()
  await until(() => host.links.length === 2 && guest.peerLinks.at(-1)?.[1])
  assert.deepEqual(host.links, [false,true])
  assert.deepEqual(guest.peerLinks.slice(-2), [['host', false], ['host', true]])
  assert.equal(host.net.code, code)
  assert.equal(host.net.id, 'host')
  const extra = pilot(t)
  await assert.rejects(extra.net.join(code, url, 'Третий'), /Заезд/)
  host.net.send({t:'state', time:1})
  await until(() => guest.messages.some(m => m.t === 'state'))
  assert.equal(guest.messages.filter(m => m.t === 'start').length, 1)
  assert.deepEqual(drops, [])

  // Lose both connections across a finish and the next start, in either return order.
  sockets[2].destroy()
  sockets[3].destroy()
  await until(() => host.net.reconnecting && guest.net.reconnecting)
  host.net.send({t:'end'})
  host.net.setLocked(false)
  host.net.send(start(pilots,2))
  host.net.setLocked(true)
  await until(() => guest.messages.some(m => m.heat === 2))
  assert.deepEqual(guest.messages.slice(-2), [{t:'end'}, start(pilots,2)])
  assert.deepEqual(host.net.peers, [id])
  guest.net.close()
  await until(() => host.left.length)
  assert.deepEqual(drops, [id])
  assert.deepEqual(host.left, [id])
})

test('online · class is pinned for the room, including targeted starts', async t => {
  const observed = []
  const board = {observe:(_r,_s,msg)=>observed.push(msg),drop(){}}
  const {url} = await fixture(t,{board})
  for (const violation of ['roster','start','switch','replay','unknown']) {
    const host = pilot(t), guest = pilot(t)
    const code = await host.net.host(url)
    const id = await guest.net.join(code,url)
    const pilots = lineup(id,'wltoys')
    const mixed = [pilots[0],lineup(id)[1]]
    // The lobby may receive a different model before it completes setup.
    guest.net.send({t:'config',car:mixed[1].car})
    await until(()=>host.messages.length)
    assert.equal(host.messages[0].car.model,'ldrc')
    host.net.send({t:'roster',pilots:pilots.slice(0,1)})
    host.net.send({t:'roster',pilots})
    host.net.send(start(pilots))
    await until(()=>guest.messages.length>=3)
    assert.deepEqual(guest.messages[2],start(pilots))
    if (violation!=='replay') {
      host.net.send({t:'end'})
      await until(()=>guest.messages.length===4)
    }
    const before = observed.length
    const count = guest.messages.length
    const rejected = violation==='roster' ? {t:'roster',pilots:mixed}
      : start(violation==='switch' ? lineup(id) : violation==='unknown' ? lineup(id,'invalid') : mixed, 2)
    host.net.send(rejected, violation==='replay' ? id : undefined)
    await until(()=>guest.closed.length && host.closed.length)
    assert.match(host.closed[0],/одного класса/)
    assert.equal(host.closed[0],guest.closed[0])
    assert.equal(guest.messages.length,count)
    assert.equal(observed.length,before)
  }
})

test('online · a closed page gives its seat back at once, a broken connection keeps it', async t => {
  const {url, sockets} = await fixture(t)
  const host = pilot(t), guest = pilot(t)
  const code = await host.net.host(url)
  const id = await guest.net.join(code, url)
  await until(() => host.net.peers.length)
  // Masked close frames as the browser sends them, without a code and with 1001.
  sockets[1].emit('data', Buffer.from([0x88,0x80,0,0,0,0]))
  await until(() => host.peerLinks.length === 2)
  assert.deepEqual(host.peerLinks, [[id,false],[id,true]])
  assert.deepEqual(host.left, [])
  sockets[2].emit('data', Buffer.from([0x88,0x82,0,0,0,0,0x03,0xe9]))
  await until(() => host.left.length)
  assert.deepEqual(host.left, [id])
  assert.equal(host.peerLinks.length, 2)
})

test('online · a page put aside by the browser comes back to its seat', async t => {
  const {url, sockets} = await fixture(t)
  const host = pilot(t), guest = pilot(t)
  const code = await host.net.host(url, 'Ястреб')
  // Only the guest's page receives the events below.
  const page = new EventTarget(), opened = [], Socket = globalThis.WebSocket
  globalThis.addEventListener = page.addEventListener.bind(page)
  globalThis.removeEventListener = page.removeEventListener.bind(page)
  globalThis.WebSocket = class extends Socket {
    constructor(address) { super(address); opened.push(this) }
  }
  t.after(() => {
    delete globalThis.addEventListener
    delete globalThis.removeEventListener
    globalThis.WebSocket = Socket
  })
  const id = await guest.net.join(code, url, 'Лис')
  await until(() => host.net.peers.length)
  // An accidental swipe back, then a tab frozen in the background.
  for (const event of [Object.assign(new Event('pagehide'), {persisted:true}), new Event('freeze')]) {
    const seen = host.peerLinks.length
    page.dispatchEvent(event)
    // The browser itself cuts what is still open, with the code of a closed page.
    if (opened.at(-1).readyState < 2) sockets.at(-1).emit('data', Buffer.from([0x88,0x82,0,0,0,0,0x03,0xe9]))
    await until(() => host.left.length || host.peerLinks.length === seen + 2)
    assert.deepEqual(host.left, [])
    assert.deepEqual(host.peerLinks.slice(seen), [[id,false],[id,true]])
    await until(() => guest.links.at(-1))
  }
  assert.equal(opened.length, 3)
  assert.deepEqual(guest.closed, [])
  page.dispatchEvent(Object.assign(new Event('pagehide'), {persisted:false}))
  await until(() => host.left.length)
  assert.deepEqual(host.left, [id])
})

test('online · a start lost with the connection still counts for the records', async t => {
  const starts = []
  const {url, sockets} = await fixture(t, {
    board:{observe:(room, seat, data) => { if (data.t === 'start') starts.push(data) }, drop() {}}
  })
  const host = pilot(t), guest = pilot(t)
  const code = await host.net.host(url)
  const id = await guest.net.join(code, url)
  await until(() => host.net.peers.length && host.net.ping !== null)
  // The packet leaves the browser but never reaches the server.
  sockets[0].removeAllListeners('data')
  host.net.send(start(lineup(id)))
  await wait(30)
  assert.deepEqual([starts.length, guest.messages.length], [0, 0])
  sockets[0].destroy()
  await until(() => host.links.length === 2 && guest.messages.length)
  await wait(50)
  assert.equal(starts.length, 1)
  assert.deepEqual(guest.messages, [start(lineup(id))])
})

test('online · a stolen room number cannot resume a seat, stale seats expire', async t => {
  const {url, sockets} = await fixture(t, {resumeMs:100})
  const host = pilot(t), guest = pilot(t)
  const code = await host.net.host(url, 'Один')
  const id = await guest.net.join(code, url, 'Два')
  const attacker = new WebSocket(url)
  await once(attacker,'open')
  attacker.send(JSON.stringify({t:'resume', code, id:'host', token:'invalid'}))
  const [reply] = await once(attacker, 'message')
  assert.equal(JSON.parse(reply.data).t, 'error')
  await until(() => host.net.peers.length)
  sockets[1].destroy()
  await until(() => guest.closed.length)
  assert.match(guest.closed[0], /закрыта/)
  assert.deepEqual(host.left, [id])
  assert.equal(host.net.code, code)
})

test('online · close cancels a pending reconnect, explicit host exit closes guests immediately', async t => {
  const {url, sockets} = await fixture(t)
  const host = pilot(t), guest = pilot(t), other = pilot(t)
  const code = await host.net.host(url)
  await guest.net.join(code, url)
  await other.net.join(code, url)
  sockets[1].destroy()
  await until(() => guest.net.reconnecting)
  guest.net.close()
  host.net.close()
  await until(() => other.closed.length)
  assert.match(other.closed[0], /Ведущий/)
  await wait(400)
  assert.equal(sockets.length, 3)
  assert.deepEqual(guest.closed, [])
})

test('online · rejects false or absent origins, hides files, integrates HTTP, caps room creation', async t => {
  assert.throws(() => createRelay(), /origins/)
  const {addr, url} = await fixture(t, {handler(req,res) {
    if (req.url === '/api/records') return res.end('[]')
    res.writeHead(404).end()
  }})
  assert.equal((await fetch('http://'+addr+'/net.js')).status, 404)
  assert.equal(await (await fetch('http://'+addr+'/api/records')).text(), '[]')
  for (const headers of [{}, {Origin:'https://other.example'}, {Origin:'http://'+addr}]) {
    const req = request('http://'+addr+'/ws', {headers:{
      Upgrade:'websocket', Connection:'Upgrade', 'Sec-WebSocket-Key':'AAAAAAAAAAAAAAAAAAAAAA==',
      'Sec-WebSocket-Version':'13', 'x-check-origin':'1', ...headers
    }})
    req.end()
    const [res] = await once(req,'response')
    assert.equal(res.statusCode,403)
    res.resume()
  }
  const player = pilot(t)
  for (let attempt=0; attempt<10; attempt++) {
    await player.net.host(url)
    player.net.close()
  }
  await assert.rejects(player.net.host(url), /минуту/)
})

test('online · six pilots, personal and common messages, a full and a locked room', async t => {
  const {url} = await fixture(t)
  const host = pilot(t), extra = pilot(t), guests = Array.from({length:5}, () => pilot(t))
  const code = await host.net.host(url)
  assert.match(code, /^\d{6}$/)
  host.net.setLocked(true)
  await assert.rejects(extra.net.join(code, url), /Заезд/)
  host.net.setLocked(false)
  for (const {net} of guests) {
    assert.equal(await net.join(code, url), net.id)
    assert.deepEqual(net.peers, ['host'])
  }
  await until(() => host.net.peers.length === 5)
  assert.deepEqual(host.net.peers, guests.map(g => g.net.id))
  await assert.rejects(extra.net.join(code, url), /шесть/)
  // Only the host hears a guest.
  guests[2].net.send({t:'input', s:-.25, g:.5})
  await until(() => host.messages.length)
  assert.deepEqual(host.messages, [{t:'input', s:-.25, g:.5}])
  const state = {t:'state', cars:Array.from({length:6}, (_, i) => [[i * .123, 4.82], []])}
  host.net.send({t:'end'}, guests[0].net.id)
  host.net.send(state)
  await until(() => guests.every(g => g.messages.at(-1)?.cars))
  assert.deepEqual(guests.map(g => g.messages.length), [2,1,1,1,1])
  assert.deepEqual(guests[4].messages, [state])
  const gone = guests[0].net.id
  guests[0].net.close()
  await until(() => host.left.length)
  assert.deepEqual(host.left, [gone])
  await extra.net.join(code, url)
  host.net.close()
  await until(() => extra.closed.length)
  assert.match(extra.closed[0], /Ведущий/)
  assert.equal(extra.net.id, '')
})

test('online · wrong codes and addresses, separate rooms, order and size of messages', async t => {
  const {url} = await fixture(t)
  const [a, b, c, d] = Array.from({length:4}, () => pilot(t))
  await assert.rejects(a.net.host('bad-url'))
  await assert.rejects(a.net.join('<code>', url), /шесть цифр/)
  await assert.rejects(a.net.join('123456', url), /не найдена/)
  const pending = a.net.join('123456', url)
  await assert.rejects(a.net.host(url), /Сначала выйдите/)
  a.net.close()
  await assert.rejects(pending, /отменено/)
  const first = await a.net.host(url), second = await b.net.host(url)
  assert.notEqual(first, second)
  await c.net.join(first, url)
  await d.net.join(second, url)
  await until(() => a.net.peers.length && b.net.peers.length)
  for (let time = 0; time < 40; time++) a.net.send({t:'state', time})
  await until(() => c.messages.length === 40)
  assert.deepEqual(c.messages.map(m => m.time), Array.from({length:40}, (_, i) => i))
  assert.deepEqual(d.messages, [])
  assert.equal(a.net.send({t:'state', text:'x'.repeat(32768)}), false)
  assert.equal(a.net.send({t:'state', text:'я'.repeat(16384)}), false)
})

test('online · a solitary forgotten room expires even with an open connection', async t => {
  const {url} = await fixture(t,{idleMs:100})
  const host = pilot(t)
  await host.net.host(url)
  await until(() => host.closed.length)
  assert.match(host.closed[0], /истёк/)
  assert.equal(host.net.id, '')
})

test('online · cold retry and six pilots exchanging input bursts and full state', async t => {
  const {url, relay, sockets} = await fixture(t)
  relay.prependOnceListener('upgrade', (_, socket) => socket.destroy())
  const host = pilot(t)
  const code = await host.net.host(url, 'Первый')
  assert.equal(sockets.length, 2)
  const guests = Array.from({length:5}, () => pilot(t))
  await Promise.all(guests.map((g, i) => g.net.join(code, url, 'Друг ' + i)))
  await until(() => host.net.peers.length === 5)
  await assert.rejects(pilot(t).net.join(code,url), /шесть/)
  const cars = Array.from({length:6}, () => [Array(29).fill(4.12345), Array(30).fill(11.157),
    false,false,false,false,false,false,false,null,Array(4).fill([140,35892,40,473,99,50])])
  for (let n = 0; n < 60; n++) {
    for (const guest of guests) guest.net.send({t:'input',n,g:.7,s:.3})
    if (n % 3 === 0) assert.ok(host.net.send({t:'state',time:n/60,cars}))
    await wait(16)
  }
  await until(() => host.messages.length === 300 && guests.every(g => g.messages.length === 20))
  for (const guest of guests) assert.deepEqual(guest.messages.at(-1).cars, cars)
})

test('online · repeated finish snapshots do not keep a forgotten room alive', async t => {
  const {url} = await fixture(t, {idleMs:150})
  const host = pilot(t), guest = pilot(t)
  const code = await host.net.host(url)
  await guest.net.join(code,url)
  await until(() => host.net.peers.length)
  const cycle = setInterval(() => {
    host.net.send({t:'state',cars:[[[],[],false,false,false,true]]})
    guest.net.send({t:'input',g:0})
  }, 20)
  t.after(() => clearInterval(cycle))
  await until(() => guest.closed.length && host.closed.length)
  assert.match(host.closed[0], /истёк/)
})

test('online · nickname profiles reuse pseudonyms, remain bounded, tolerate blocked storage', () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let saved = ''
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable:true, value:{localStorage:{getItem:()=>saved, setItem:(_, value)=>{saved=value}}}
    })
    const first = pilotKey('Лев')
    assert.match(first, /^[0-9a-f]{32}$/)
    assert.equal(first, pilotKey(' лев '))
    assert.notEqual(first, pilotKey('Тигр'))
    for (let i=0; i<30; i++) pilotKey('Кот '+i)
    assert.equal(JSON.parse(saved).length,20)
    Object.defineProperty(window, 'localStorage', {configurable:true,get(){throw Error()}})
    assert.equal(pilotKey('Тест'), pilotKey('Тест'))
  } finally {
    if (old) Object.defineProperty(globalThis, 'window', old)
    else delete globalThis.window
  }
})
