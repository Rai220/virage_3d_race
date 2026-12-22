import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp, readdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {createLeaderboard} from '../leaderboard.mjs'
import {getTrack} from '../tracks.js'
import {createRace, stepRace} from '../sim.js'

const oval = {track:'oval', scale:1, model:'ldrc'}
const wltoys = {...oval, model:'wltoys'}
const START = Date.parse('2026-12-20T20:00:00Z')
const HOST_KEY = '1234567890abcdef'.repeat(2)
const GUEST_KEY = 'fedcba0987654321'.repeat(2)

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'virage-records-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  return dir
}

function createRoom() {
  const host = {id:'host', pilotKey:HOST_KEY}
  const friend = {id:'p1', pilotKey:GUEST_KEY}
  return {host, guests:new Map([['p1', friend]])}
}

function launch(options = {}, model = 'ldrc') {
  return {t:'start', track:'oval', scale:1, laps:1, ids:['host','p1'], configs:[
    {name:'Тигр', model, ai:0}, {name:'Искра', model, ai:0}
  ], ...options}
}

// Constant speed around the centreline. Use the same snapshot fields, units and
// lap interpolation as the browser, with an independent simulated wall clock.
function packet(track, time, durations, origin = 0) {
  const laps = []
  let stamp = 0
  for (const duration of durations) {
    if (time < stamp + duration) break
    stamp += duration
    laps.push(duration)
  }
  const done = laps.length === durations.length
  const progress = track.length * (laps.length + (done ? 0 : (time-stamp)/durations[laps.length]))
  const p = track.sample(origin + progress)
  const fields = Array(29).fill(0)
  Object.assign(fields, {0:p.x, 1:p.z, 2:p.yaw, 12:p.s, 13:progress, 18:stamp, 19:done ? stamp : 0})
  return [fields, laps, false, false, false, done, false, false, false, null,
    Array.from({length:4}, () => [0,0,0,0,0,0])]
}

function play(board, clock, {room=createRoom(), host=[7], friend=[6], start=launch({laps:host.length}),
  config=start.configs[1], mutate, wall=1, gas=.5, origin=0}={}) {
  const track = getTrack(start.track, start.scale)
  const guest = room.guests.get('p1')
  const at = clock.ms
  board.observe(room, guest, {t:'config', car:config})
  board.observe(room, room.host, start)
  const end = Math.ceil(10 * Math.max(...[host, friend].map(d => d.reduce((a,b) => a+b)))) + 1
  for (let i=1; i<=end; i++) {
    const time = i / 10
    clock.ms = at + Math.round(time * wall * 1000)
    const state = {t:'state', time, cars:[host, friend].map(d => packet(track,time,d,origin))}
    mutate?.(state, room)
    if (gas !== null) board.observe(room, guest, {t:'input', g:gas, s:0, b:0})
    board.observe(room, room.host, state)
  }
  board.observe(room, room.host, {t:'end'})
}

test('Records · mixed or switched classes invalidate the entire heat, even if confirmed', async () => {
  const clock = {ms:START}
  const board = createLeaderboard({now:()=>clock.ms})
  for (const model of ['ldrc','wltoys']) {
    const start = launch({},model)
    start.configs[1].model = model === 'ldrc' ? 'wltoys' : 'ldrc'
    play(board, clock, {start})
    const room = {...createRoom(), model}
    play(board, clock, {room, start:launch({},start.configs[1].model)})
  }
  for (const category of [oval,wltoys]) {
    assert.deepEqual(await board.read(category), {...category,all:[],week:[],month:[]})
  }
})

test('Records · same pilots can race in separate classes with individual tuning', async () => {
  const clock = {ms:START}
  const board = createLeaderboard({now:()=>clock.ms})
  play(board, clock)
  assert.deepEqual((await board.read(wltoys)).all, [])
  const start = launch({},'wltoys')
  Object.assign(start.configs[0], {topKmh:15, drive:'fwd', esp:.5})
  Object.assign(start.configs[1], {topKmh:25, drive:'awd', esp:0})
  play(board, clock, {start, host:[5], friend:[5.5]})
  for (const period of ['all','week','month']) {
    assert.deepEqual((await board.read(oval))[period].map(r=>[r.name,r.ms]), [['Искра',6000],['Тигр',7000]])
    assert.deepEqual((await board.read(wltoys))[period].map(r=>[r.name,r.ms]), [['Тигр',5000],['Искра',5500]])
  }
})

test('Records · one fastest lap per private pilot key per course, scale, model and calendar', async () => {
  const clock = {ms:START}
  const board = createLeaderboard({now:()=>clock.ms})
  play(board, clock)
  const first = [{name:'Искра', ms:6000, at:START+6000},{name:'Тигр', ms:7000, at:START+7000}]
  assert.deepEqual(await board.read(oval), {...oval, all:first, month:first, week:first})
  clock.ms = Date.parse('2026-12-20T20:59:55Z') // New Monday in Moscow during the lap.
  play(board, clock, {host:[8]})
  const monday = await board.read(oval)
  assert.deepEqual(monday.week.map(r=>r.ms), [6000,8000])
  assert.deepEqual(monday.month, first)
  play(board, clock, {host:[6.2552, 6.1014], friend:[7,8]})
  const best = await board.read(oval)
  assert.deepEqual(best.all.map(r=>r.ms), [6000,6101])
  assert.deepEqual(best.month, best.all)
  assert.deepEqual(best.week.map(r=>r.ms), [6000,6101])
  clock.ms = Date.parse('2026-12-31T20:59:52Z')
  play(board, clock, {host:[9], friend:[6]})
  const january = await board.read(oval)
  assert.deepEqual(january.month.map(r=>r.ms), [9000])
  assert.deepEqual(january.week.map(r=>r.ms), [6000,9000])
  assert.deepEqual(january.all, best.all)
  play(board, clock, {start:launch({track:'virage', scale:1.25})})
  assert.deepEqual((await board.read({...oval, track:'virage'})).all, [])
  assert.equal((await board.read({...oval, track:'virage', scale:1.25})).all.length, 2)
  for (const q of [{scale:1.25}, {track:'virage',scale:1.001}, {model:'turbo'}, {track:'__proto__'}]) {
    assert.equal(await board.read({...oval, ...q}), null)
  }
})

test('Records · the club line is under the gantry, and a page with the former stripe still counts', async () => {
  const clock = {ms:START}
  for (const scale of [1, 1.25]) {
    const track = getTrack('virage', scale), category = {...oval, track:'virage', scale}
    const stripe = track.nearest(3.2*scale, 2.5*scale).s
    for (const [origin, count] of [[0,2], [stripe,2], [stripe/2,0], [stripe+track.length/4,0]]) {
      const board = createLeaderboard({now:()=>clock.ms})
      play(board, clock, {start:launch({track:'virage', scale, laps:2}), host:[9,8], friend:[8,9], origin})
      assert.equal((await board.read(category)).all.length, count, scale + ' ' + origin)
    }
  }
  // The other layouts have never had another line.
  const board = createLeaderboard({now:()=>clock.ms})
  play(board, clock, {origin:getTrack('oval').length*.6})
  assert.deepEqual((await board.read(oval)).all, [])
})

test('Records · stable ties, top ten and no private keys in results', async () => {
  const clock = {ms:START}
  const board = createLeaderboard({now:()=>clock.ms})
  for (let i=0; i<13; i++) {
    const room = createRoom()
    room.host.pilotKey = i.toString(16).repeat(32)
    const start = launch()
    start.configs[0].name = 'Ракета ' + i
    play(board, clock, {room, start, host:[i === 12 ? 7 : 8-i/10], friend:[9]})
  }
  const top = await board.read(oval)
  assert.equal(top.all.length, 10)
  assert.deepEqual(top.all.slice(0,3).map(r=>r.name), ['Ракета 11', 'Ракета 10', 'Ракета 12'])
  assert.deepEqual(Object.keys(top.all[0]).sort(), ['at', 'ms', 'name'])
  assert.deepEqual((await board.read(wltoys)).all, [])
})

test('Records · invalid, forged, solo, disconnected and bot results do not enter the table', async () => {
  const clock = {ms:START}
  const board = createLeaderboard({now:()=>clock.ms})
  play(board, clock, {wall:0})
  play(board, clock, {host:[.5], friend:[.4]})
  play(board, clock, {gas:null})
  play(board, clock, {start:launch({ids:['host','p9']})})
  play(board, clock, {start:launch({ids:['host','host']})})
  play(board, clock, {mutate({cars}) { for (const c of cars) c[0][0]=100 }})
  play(board, clock, {mutate({cars}) { for (const c of cars) c[0][18]=0 }})
  play(board, clock, {mutate({time,cars}) { if (time===4) for (const c of cars) c[0][1]+=2 }})
  play(board, clock, {mutate({time}, room) {
    if (time===4) { room.guests.delete('p1'); board.drop(room,'p1') }
  }})
  for (const name of ['<script>', '1234567890', '8 900 123 45 67', 'А'.repeat(17), '']) {
    const start = launch()
    start.configs[0].name = name
    start.configs[1].ai = 2
    play(board, clock, {start})
  }
  assert.deepEqual((await board.read(oval)).all, [])
  assert.deepEqual((await board.read(wltoys)).all, [])
  play(board, clock, {config:{name:'Другой', model:'ldrc'}})
  play(board, clock, {config:{name:'Искра', model:'wltoys'}})
  play(board, clock, {gas:0})
  assert.deepEqual((await board.read(oval)).all.map(r=>r.name), ['Тигр'])
  assert.deepEqual((await board.read(wltoys)).all, [])
})

test('Records · pit stop, marshal, rollover or off-track only invalidates its own lap', async () => {
  for (const issue of ['pit','reset','flip','off']) {
    const clock = {ms:START}
    const board = createLeaderboard({now:()=>clock.ms})
    play(board, clock, {host:[6,8], friend:[7,9], mutate({time,cars:[car]}) {
      if (issue === 'reset' && time >= 2) car[0][20] = 1
      if (time === 2) {
        if (issue === 'flip') car[2]=true
        if (issue === 'off') car[3]=true
        if (issue === 'pit') car[7]=true
      }
    }})
    assert.deepEqual((await board.read(oval)).all.map(r=>[r.name,r.ms]), [['Искра',7000],['Тигр',8000]], issue)
  }
})

for (const model of ['ldrc','wltoys']) test('Records · full 120 Hz ' + model + ' race and low snapshot rate', async () => {
  let now = START
  const board = createLeaderboard({now:()=>now})
  const room = createRoom()
  const start = launch({laps:2},model)
  const pilot = room.guests.get('p1')
  board.observe(room, pilot, {t:'config',car:start.configs[1]})
  board.observe(room, room.host, start)
  // Automatic drivers exercise actual timing, telemetry and crossing interpolation.
  const race = createRace(getTrack('oval'), start.configs.map(c=>({...c,ai:2})), start.laps)
  for (let i=1; i<=120*40; i++) {
    stepRace(race)
    if (i%12) continue
    now = START + i*1000/120
    const cars = race.cars.map(c => {
      const v = Array(29).fill(0)
      Object.assign(v,{0:c.x,1:c.z,13:c.progress,16:c.repair,18:c.lapStart,20:c.resets})
      return [v, c.laps, c.flipped,c.offTrack,c.broken,c.finished,c.gearBroken,c.inPit,c.empty]
    })
    board.observe(room,pilot,{t:'input',g:race.cars[1].command.throttle})
    board.observe(room,room.host,{t:'state',time:race.time,cars})
    if (race.cars.every(c=>c.finished)) break
  }
  for (const car of race.cars) {
    assert.equal(car.finished, true)
    assert.equal(car.resets, 0)
    const rows = await board.read({...oval,model:car.config.model})
    assert.equal(rows.all.length, 2)
    assert.equal(rows.all.find(r=>r.name===car.config.name)?.ms, Math.round(Math.min(...car.laps)*1000))
  }
})

test('Records · cold restore, bounded storage, retries, concurrent writers and damaged data', async t => {
  const clock = {ms:START}
  const dir = await folder(t)
  const open = async () => {
    const b = createLeaderboard({dir, now:()=>clock.ms})
    await b.ready
    return b
  }
  const board = await open()
  await board.probe()
  assert.deepEqual(await readdir(dir), [])
  const stale = await open()
  for (let i=0; i<6; i++) {
    play(board, clock, {host:[8-i/10]})
    await board.flush()
  }
  const names = (await readdir(dir)).sort()
  assert.equal(names.length, 4)
  const current = join(dir, names.at(-1))
  const saved = await readFile(current, 'utf8')
  assert.equal(saved.includes(HOST_KEY) || saved.includes(GUEST_KEY), false)
  const cold = await open()
  assert.deepEqual(await cold.read(oval), await board.read(oval))
  play(stale, clock)
  await assert.rejects(stale.flush(), /writer/)
  assert.deepEqual(await readdir(dir).then(r=>r.sort()), names)
  play(cold, clock, {host:[6]})
  await rename(dir, dir+'-away')
  try { await assert.rejects(cold.flush(), /ENOENT/) }
  finally { await rename(dir+'-away', dir) }
  await cold.flush()
  assert.deepEqual((await (await open()).read(oval)).all.map(r=>r.ms), [6000,6000])
  const latest = (await readdir(dir)).sort().at(-1)
  await writeFile(join(dir, latest), 'truncated')
  await assert.rejects(open(), /Damaged/)
})

test('Records · simultaneous finishes and reads during a pending write retain both leaders', async t => {
  const dir = await folder(t)
  const clock = {ms:START}
  const board = createLeaderboard({dir, now:()=>clock.ms})
  await board.ready
  play(board, clock)
  const pending = board.flush()
  await Promise.resolve()
  const room = createRoom()
  room.host.pilotKey = '5'.repeat(32)
  const start = launch()
  start.configs[0].name = 'Комета'
  play(board, clock, {room, start, host:[6.5]})
  const [, read] = await Promise.all([pending, board.read(oval)])
  assert.deepEqual(read.all.map(r=>r.name), ['Искра','Комета','Тигр'])
  const restored = createLeaderboard({dir, now:()=>clock.ms})
  assert.deepEqual(await restored.read(oval), read)
})

test('Records · an identical retry verifies the existing object without touching its data', async t => {
  const dir = await folder(t)
  const clock = {ms:START}
  const options = {dir, now:()=>clock.ms}
  const original = createLeaderboard(options)
  const retry = createLeaderboard(options)
  await Promise.all([original.ready, retry.ready])
  play(original, clock)
  await original.flush()
  const name = join(dir, (await readdir(dir))[0])
  const saved = await stat(name, {bigint:true})
  await wait(10)
  clock.ms = START
  play(retry, clock)
  await retry.flush()
  assert.equal((await stat(name,{bigint:true})).mtimeNs, saved.mtimeNs)
  assert.equal((await readdir(dir)).length, 1)
  assert.deepEqual(await retry.read(oval), await original.read(oval))
})

test('Records · online relay announces real race data via public GET and restores after restart',
  {timeout:15000}, async t => {
    const {createService} = await import('../server.mjs')
    const dir = await folder(t)
    const origin = 'https://game.test'
    const base = async () => {
      const {server, board} = await createService({origins:[origin], dir})
      const clients = new Set()
      server.on('connection', socket => clients.add(socket))
      // Older Node 22 WebSocket lacks a way to specify the browser's Origin.
      const legacy = Number(process.versions.node.split('.')[0]) === 22
      if (legacy) server.prependListener('upgrade', req => { req.headers.origin = origin })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = '127.0.0.1:' + server.address().port
      const read = async query => {
        const result = await fetch('http://' + address + '/api/records?' + new URLSearchParams(query),
          {headers:{origin}})
        assert.equal(result.status, 200)
        assert.equal(result.headers.get('access-control-allow-origin'), origin)
        return result.json()
      }
      const close = async () => {
        if (server.listening) {
          for (const client of clients) client.destroy()
          server.close()
          await once(server, 'close')
        }
        await board.flush()
      }
      t.after(close)
      return {address, read, close, legacy}
    }
    const service = await base()
    const endpoint = 'http://' + service.address + '/api/records?'
    const published = endpoint + new URLSearchParams(oval)
    assert.equal((await fetch(published,{method:'POST', headers:{origin}})).status, 405)
    assert.equal((await fetch(published,{headers:{origin:'https://other.test'}})).status, 403)
    assert.equal((await fetch(endpoint+'track=wrong',{headers:{origin}})).status, 400)
    async function socket(msg) {
      const ws = new WebSocket('ws://'+service.address+'/ws', service.legacy ? [] : {headers:{origin}})
      t.after(()=>ws.close())
      await once(ws, 'open')
      const packet = value => ws.send(JSON.stringify(value))
      packet({...msg, online:true})
      const [event] = await once(ws, 'message')
      const {code, id, token} = JSON.parse(event.data)
      assert.ok(token && id && code)
      return {ws, code, id, send:data=>packet({t:'data',data})}
    }
    const host = await socket({t:'host', pilotKey:HOST_KEY})
    const pilot = await socket({t:'join', code:host.code, pilotKey:GUEST_KEY})
    const start = launch({ids:[host.id, pilot.id]})
    const configured = new Promise(resolve => host.ws.addEventListener('message', e => {
      if (JSON.parse(e.data).data?.t === 'config') resolve()
    }))
    pilot.send({t:'config', car:start.configs[1]})
    await configured
    host.send({t:'roster',pilots:start.ids.map((id,i)=>({id,car:start.configs[i]}))})
    host.send(start)
    const track = getTrack('oval')
    const started = Date.now()
    for (let k=1;k<=42;k++) {
      await wait(Math.max(1, started + k*100-Date.now()))
      pilot.send({t:'input',g:.7,s:.1,b:0})
      host.send({t:'state',time:k/10,cars:[packet(track,k/10,[4.1]),packet(track,k/10,[3.7])]})
    }
    const finished = new Promise(resolve => pilot.ws.addEventListener('message', e => {
      if (JSON.parse(e.data).data?.t === 'end') resolve()
    }))
    host.send({t:'end'})
    await finished
    const results = await service.read(oval)
    assert.deepEqual(results.all.map(r=>r.ms), [3700,4100])
    assert.deepEqual(results.month, results.all)
    assert.deepEqual((await service.read(wltoys)).month, [])
    const sockets = [host.ws, pilot.ws]
    await Promise.all(sockets.map(async ws => {
      const done = once(ws, 'close')
      ws.send(JSON.stringify({t:'bye'}))
      await done
    }))
    await service.close()
    const restart = await base()
    assert.deepEqual((await restart.read(oval)).all, results.all)
  })
