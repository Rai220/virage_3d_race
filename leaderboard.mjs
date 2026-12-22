// One Node process, one private mounted directory. No public score submission API.
// The relay witnesses starts, controls, movement and crossings. Hosts still simulate
// physics, so these checks are for friendly races rather than cheat-proof adjudication.
import {createHash, randomBytes} from 'node:crypto'
import {open, readFile, readdir, unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tracks} from './tracks.js'
import {validPilot} from './pilotname.js'
import {sameClass} from './raceclass.js'

const LIMIT = 10
const digest = data => createHash('sha256').update(data).digest('hex')
const models = new Set(['ldrc', 'wltoys'])
const courses = new Map(tracks.map(t => [t.id, t]))
// Laps begin under the reader gantry. A page opened before the club line moved
// there still counts from a stripe on the opposite straight. Both are full laps.
const stripe = courses.get('virage').nearest(3.2, 2.5).s
const origins = track => track === 'virage' ? [0, stripe] : [0]

function course(track, scale) {
  return courses.has(track) && Number.isFinite(scale) && (track === 'virage'
    ? scale >= .95 && scale <= 1.50 && Math.round(scale * 100) / 100 === scale
    : scale === 1)
}

// In Moscow a new calendar day starts at 21:00 UTC. Monday is the start of week.
function periods(at) {
  const day = new Date(at + 3 * 3600000)
  const month = day.toISOString().slice(0, 7)
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
  return {all:'all', week:day.toISOString().slice(0, 10), month}
}

function bucket(track, scale, model, period) {
  return [track, scale, model, period].join('/')
}

function compare(a, b) {
  return a.ms - b.ms || a.at - b.at
}

function supported(name) {
  return typeof name === 'string' && name.length <= 32 && validPilot(name)
}

function checkRows(rows) {
  if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw Error('Invalid records data')
  for (const [key, entries] of Object.entries(rows)) {
    const [track, scale, model, period] = key.split('/')
    if (!course(track, Number(scale)) || !models.has(model) ||
        bucket(track, Number(scale), model, period) !== key ||
        !Array.isArray(entries) || !entries.length || entries.length > LIMIT ||
        new Set(entries.map(e => e.id)).size !== entries.length) throw Error('Invalid records category')
    for (const [i, row] of entries.entries()) {
      if (!/^[0-9a-f]{32}$/.test(row.id) || !supported(row.name) ||
          !Number.isSafeInteger(row.ms) || row.ms < 1 || !Number.isSafeInteger(row.at) ||
          !Object.values(periods(row.at)).includes(period) || (i && compare(entries[i-1], row) > 0)) {
        throw Error('Invalid record')
      }
    }
  }
  return rows
}

class WriterConflict extends Error {}

// Mounted object storage may not provide atomic rename. Write a fresh object,
// fsync and re-read it, then keep three previous revisions for manual recovery.
function snapshots(dir) {
  async function list() {
    const names = (await readdir(dir)).filter(f => f.startsWith('scores-')).sort()
    if (names.some(n => !/^scores-\d{12}-[a-f0-9]{64}\.json$/.test(n)) ||
        new Set(names.map(n => n.slice(7, 19))).size !== names.length) {
      throw new WriterConflict('Unexpected or concurrent records writers')
    }
    return names
  }
  async function write(file, bytes) {
    const path = join(dir, file)
    const handle = await open(path, 'w', 0o600)
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally { await handle.close() }
    if (!(await readFile(path)).equals(bytes)) throw Error('Records readback failed')
  }

  let head
  return {
    async load() {
      head = (await list()).at(-1)
      if (!head) return {}
      const bytes = await readFile(join(dir, head))
      if (digest(bytes) !== head.slice(20, 84)) throw Error('Damaged records snapshot')
      const data = JSON.parse(bytes)
      if (data.version !== 1) throw Error('Unsupported records version')
      return checkRows(data.rows)
    },
    async probe() {
      const name = 'probe-' + randomBytes(12).toString('hex')
      try { await write(name, randomBytes(32)) }
      finally { await unlink(join(dir, name)).catch(e => { if (e.code !== 'ENOENT') throw e }) }
    },
    async save(rows) {
      const bytes = Buffer.from(JSON.stringify({version:1, rows}))
      const revision = head ? Number(head.slice(7, 19)) + 1 : 1
      const file = 'scores-' + String(revision).padStart(12, '0') + '-' + digest(bytes) + '.json'
      // A retry can see the object it has just tried to write. Never advance
      // over an unverified revision, nor replace another writer's object.
      const names = await list()
      const before = names.filter(f => f !== file)
      if (before.at(-1) !== head) throw new WriterConflict('Records changed under current writer')
      // After a timeout the object can already be durable. Avoid rewriting it:
      // several S3 filesystem implementations cannot overwrite an existing file.
      if (!names.includes(file)) await write(file, bytes)
      else if (!(await readFile(join(dir, file))).equals(bytes)) {
        // A previous write was interrupted. The file name includes the whole
        // pending object's digest, and no later revision has been observed.
        await unlink(join(dir, file))
        await write(file, bytes)
      }
      if ((await list()).at(-1) !== file) throw new WriterConflict('Records publication conflict')
      head = file
      for (const old of before.slice(0, -3)) {
        try { await unlink(join(dir, old)) }
        catch (err) { if (err.code !== 'ENOENT') console.warn('Old records snapshot retained') }
      }
    }
  }
}

function identity(client, name) {
  if (!supported(name) || typeof client?.pilotKey !== 'string' ||
      !/^[a-f0-9]{32}$/.test(client.pilotKey)) return null
  // The browser generates a key per driver. Never persist or publish that key.
  return digest(client.pilotKey).slice(0, 32)
}

function start(room, data, configs, at) {
  const {ids, track, scale, laps} = data
  if (!Array.isArray(ids) || !Array.isArray(data.configs) || ids.length !== data.configs.length ||
      ids[0] !== 'host' || ids.length < 2 || ids.length > 6 || new Set(ids).size !== ids.length ||
      !ids.slice(1).every(id => room.guests.has(id)) || !course(track, scale) ||
      !Number.isInteger(laps) || laps < 1 || laps > 30 || !sameClass(data.configs) ||
      (room.model && room.model !== data.configs[0].model)) return null
  const lanes = ids.map((id, i) => {
    const client = i ? room.guests.get(id) : room.host
    const car = data.configs[i]
    if (!car || !models.has(car.model) || car.ai) return null
    const pilot = identity(client, car.name)
    if (!pilot) return null
    // The host may not register another driver's time under a name/model
    // different from that submitted directly by the guest before launch.
    const offered = configs.get(id)
    if (i && (offered?.name !== car.name || offered?.model !== car.model)) return null
    return {id, pilot, name:car.name, model:car.model, count:0, masks:origins(track).map(() => 0),
      samples:0, resets:0, clock:0, input:-Infinity, drove:!i, dirty:false}
  })
  return {track, scale, length:courses.get(track).length * scale, laps, ids, lanes, at, time:0,
    peerAt:-Infinity}
}

// Layout matches main.js snapshot(): fields, laps, flipped, offTrack, broken,
// finished, gearBroken, inPit, empty, shell, wheels. Recheck the physical path
// from the existing state packets, with no extra polling or browser work.
function inspect(race, lane, car, time) {
  if (!Array.isArray(car) || !Array.isArray(car[0]) || !Array.isArray(car[1]) ||
      typeof car[2] !== 'boolean' || typeof car[3] !== 'boolean' ||
      typeof car[4] !== 'boolean' || typeof car[7] !== 'boolean') return false
  const [v, laps] = car
  const x=v[0], z=v[1], progress=v[13], repair=v[16], stamp=v[18], resets=v[20]
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(progress) ||
      !Number.isFinite(stamp) || !Number.isFinite(repair) || !Number.isSafeInteger(resets) ||
      resets < lane.resets || laps.length < lane.count || laps.length > lane.count + 1 ||
      laps.length > race.laps || progress > race.length * (laps.length + 1) + .01) return false
  const {length, scale} = race
  const dt = time - race.time
  const vmax = lane.model === 'wltoys' ? 7.0 : 3.4
  // Inner bends can advance the centreline projection much faster than the
  // actual car. Constrain physical travel and allow for bumps, respawns and jitter.
  if (dt > 1.5 || car[2] || car[3] || car[4] || car[7] || repair > 0 || resets !== lane.resets ||
      (lane.samples && Math.hypot(x-lane.x, z-lane.z) > dt * vmax * 1.4 + .20)) lane.dirty = true
  lane.resets = resets
  lane.x = x
  lane.z = z
  const advance = progress / length - lane.count
  if (advance >= 0 && advance < 1) {
    const sector = 1 << Math.floor(advance * 4)
    const t = courses.get(race.track)
    origins(race.track).forEach((origin, i) => {
      if (lane.masks[i] & sector) return
      const p = t.sample(origin + progress / scale)
      if (Math.hypot(x/scale-p.x, z/scale-p.z) < t.width * .75 + .10) lane.masks[i] |= sector
    })
  }
  lane.samples++
  if (laps.length === lane.count) return stamp === lane.clock
  const lap = laps[lane.count]
  if (!Number.isFinite(lap) || lap < length / (vmax * 1.3) ||
      Math.abs(lane.clock + lap - stamp) > .001 || stamp < race.time - .002 ||
      stamp > time + .002 || progress < length * laps.length - .01) return false
  const valid = !lane.dirty && lane.masks.includes(15) && lane.samples >= 6
  lane.count++
  lane.clock = stamp
  lane.masks.fill(0)
  lane.samples = 0
  lane.dirty = false
  return valid ? Math.round(lap * 1000) : true
}

export function createLeaderboard({dir, now = Date.now} = {}) {
  const store = dir ? snapshots(dir) : null
  const rooms = new WeakMap()
  let rows = {}, loaded = !store, dirty = false, pending, saving, timer, conflict, backoff = 500
  const ready = store ? store.load().then(data => { rows = data; loaded = true }) : Promise.resolve()

  function schedule(delay) {
    if (!store || timer || saving || conflict) return
    timer = setTimeout(() => {
      timer = null
      flush().catch(() => console.error(conflict ? 'Records writer conflict' : 'Cannot persist records, retry scheduled'))
    }, delay)
    timer.unref()
  }

  async function drain() {
    while (pending || dirty) {
      if (!pending) {
        const current = Object.values(periods(now()))
        pending = {}
        for (const [key, entries] of Object.entries(rows)) {
          if (current.includes(key.split('/')[3])) pending[key] = entries
          else delete rows[key]
        }
        dirty = false
      }
      // Buckets are immutable. New arrivals during S3 I/O get another revision.
      await store.save(pending)
      pending = null
      backoff = 500
    }
  }

  async function flush() {
    await ready
    if (!store) return
    if (conflict) throw conflict
    if (!saving && (dirty || pending)) {
      clearTimeout(timer)
      timer = null
      saving = drain().catch(err => {
        if (err instanceof WriterConflict) conflict = err
        throw err
      }).finally(() => {
        saving = null
        if (pending || dirty) {
          schedule(backoff)
          backoff = Math.min(10000, backoff * 2)
        }
      })
    }
    return saving
  }

  function record(race, lane, ms, at) {
    const row = {id:lane.pilot, name:lane.name, ms, at}
    for (const period of Object.values(periods(at))) {
      const key = bucket(race.track, race.scale, lane.model, period)
      const list = rows[key] || []
      if (list.some(e => e.id === row.id && e.ms <= ms) ||
          list.length >= LIMIT && compare(row, list.at(-1)) >= 0) continue
      rows[key] = [...list.filter(e => e.id !== row.id), row].sort(compare).slice(0, LIMIT)
      dirty = true
    }
    if (dirty) schedule(120)
  }

  function observe(room, client, data) {
    if (!loaded || conflict || !data || typeof data !== 'object') return
    if (!rooms.has(room)) rooms.set(room, {configs:new Map()})
    const state = rooms.get(room)
    const {race} = state
    if (client !== room.host) {
      if (data.t === 'config' && data.car && room.guests.get(client.id) === client) {
        const {name, model} = data.car
        if (supported(name) && models.has(model)) state.configs.set(client.id, {name, model})
        else state.configs.delete(client.id)
      }
      if (race && data.t === 'input' && Number.isFinite(data.g) && Math.abs(data.g) <= 1 &&
          race.ids.includes(client.id) && room.guests.get(client.id) === client) {
        race.peerAt = now()
        const lane = race.lanes[race.ids.indexOf(client.id)]
        if (lane) {
          lane.input = race.peerAt
          if (data.g > .01) lane.drove = true
        }
      }
      return
    }
    if (data.t === 'start') {
      state.race = start(room, data, state.configs, now())
      return
    }
    if (data.t === 'end') state.race = null
    if (!race || data.t !== 'state') return
    const at = now()
    const {time, cars} = data
    if (!Number.isFinite(time) || time < race.time || time > (at-race.at)/1000 + .5 ||
        !Array.isArray(cars) || cars.length !== race.lanes.length) {
      state.race = null
      return
    }
    if (time === race.time) return
    for (let i = 0; i < cars.length; i++) {
      const lane = race.lanes[i]
      if (!lane || lane.count === race.laps) continue
      const result = inspect(race, lane, cars[i], time)
      if (result === false) race.lanes[i] = null
      else if (typeof result === 'number' && lane.drove &&
               at - (i ? lane.input : race.peerAt) < 2000 && race.ids.some(id => room.guests.has(id))) {
        record(race, lane, result, at)
      }
    }
    race.time = time
  }

  function drop(room, id) {
    const state = rooms.get(room)
    if (!state) return
    state.configs.delete(id)
    const i = state.race?.ids.indexOf(id)
    if (i >= 0) state.race.lanes[i] = null
  }

  async function read({track, scale, model}) {
    if (!course(track, scale) || !models.has(model)) return null
    await flush()
    const result = {track, scale, model}
    for (const [key, period] of Object.entries(periods(now()))) {
      result[key] = (rows[bucket(track, scale, model, period)] || []).map(({name, ms, at}) => ({name, ms, at}))
    }
    return result
  }

  return {ready, observe, drop, read, flush, probe:async () => { await ready; await store?.probe() }}
}
