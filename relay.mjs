// Shared LAN / internet relay. Node.js 22+, no packages, one process for all rooms.
import {createServer} from 'node:http'
import {createHash, randomInt, randomBytes} from 'node:crypto'
import {readFile, realpath} from 'node:fs/promises'
import {isIP} from 'node:net'
import {networkInterfaces} from 'node:os'
import {extname, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {sameClass} from './raceclass.js'

const HERE = fileURLToPath(import.meta.url)
const ROOT = await realpath(fileURLToPath(new URL('.', import.meta.url)))
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon'
}
const MAX = 32768
const HOST = 'host'
const CLASS_ERROR = 'Машины должны быть одного класса. Обновите игру на всех устройствах и создайте комнату заново.'

// A room keeps its first advertised class across heats and reconnections.
// A guest's initial config is just a proposal; the host resolves it in the lobby.
function matchesRoom(room, data) {
  let cars
  if (data.t === 'roster') {
    if (!Array.isArray(data.pilots) || data.pilots[0]?.id !== HOST || data.pilots.length > 6) return false
    cars = data.pilots.map(p => p?.car)
  } else {
    cars = data.configs
    if (!Array.isArray(cars) || cars.length < 2) return false
  }
  if (!sameClass(cars)) return false
  room.model ??= cars[0].model
  return room.model === cars[0].model
}

async function serve(req, res) {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) throw Error()
    let name = req.url.split('?')[0]
    if (name === '/') name = '/index.html'
    if (name !== '/index.html' && !/^\/(?:assets\/(?:[\w-]+\/)*)?[\w-][\w.-]*\.(?:js|css|webp|jpg|png|svg|woff2|ico)$/.test(name)) throw Error()
    const file = resolve(ROOT, '.' + name)
    if (!file.startsWith(ROOT + sep) || await realpath(file) !== file) throw Error()
    const body = await readFile(file)
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)], 'Content-Length': body.length,
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff'
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch {
    res.writeHead(404).end()
  }
}

// RFC 6455: masked text, continuations and control frames. No compression.
function wire(socket, head, onMessage, onDrop) {
  let buf = Buffer.alloc(0), parts = [], bytes = 0
  let count = 0, since = Date.now(), live = true
  function frame(op, body) {
    if (body.length > MAX || socket.destroyed || socket.writableEnded) return
    if (socket.writableLength > 128 * 1024) return socket.destroy()
    const header = body.length < 126 ? Buffer.from([128 | op, body.length])
      : Buffer.from([128 | op, 126, body.length >> 8, body.length & 255])
    socket.write(Buffer.concat([header, body]))
  }
  const peer = {
    send(msg, encoded) {
      const body = encoded || Buffer.from(JSON.stringify(msg))
      // Drop superseded positions instead of accumulating a long steering delay.
      if (msg.data?.t === 'state' && socket.writableLength > Math.max(4096, 4 * body.length)) return
      frame(1, body)
    },
    stop(reason) {
      if (peer.stopped) return
      peer.stopped = true
      if (reason) peer.send({t: 'error', reason})
      frame(8, Buffer.alloc(0))
      socket.end()
      socket.setTimeout(1000, () => socket.destroy())
    },
    ping() {
      if (!live) return socket.destroy()
      live = false
      frame(9, Buffer.alloc(0))
    }
  }
  function read(chunk) {
    if (peer.stopped) return
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    while (buf.length >= 2) {
      const fin = buf[0] & 128, op = buf[0] & 15
      let n = buf[1] & 127, header = 2
      if ((buf[0] & 112) || !(buf[1] & 128) || n === 127) return socket.destroy()
      if (n === 126) {
        if (buf.length < 4) return
        n = buf.readUInt16BE(2)
        header = 4
        if (n < 126) return socket.destroy()
      }
      if (n > MAX || (op >= 8 && (!fin || n > 125))) return socket.destroy()
      const end = header + 4 + n
      if (buf.length < end) return
      if (Date.now() - since > 1000) { since = Date.now(); count = 0 }
      if (++count > 240) return socket.destroy()
      const payload = buf.subarray(header + 4, end)
      for (let i = 0; i < n; i++) payload[i] ^= buf[header + i % 4]
      buf = buf.subarray(end)
      if (op === 8) {
        // Code 1001 means that the browser has closed the page. Nobody will
        // come back for this seat. A broken connection sends no such code.
        peer.left = n >= 2 && payload.readUInt16BE(0) === 1001
        return peer.stop()
      }
      if (op === 9) { frame(10, payload); continue }
      if (op === 10) { live = true; continue }
      if (op !== (parts.length ? 0 : 1) || bytes + n > MAX || parts.length > 64) return socket.destroy()
      parts.push(payload)
      bytes += n
      if (!fin) continue
      let msg
      try { msg = JSON.parse(Buffer.concat(parts, bytes).toString('utf8')) } catch { return socket.destroy() }
      parts = []
      const size = bytes
      bytes = 0
      if (!msg || typeof msg !== 'object') return socket.destroy()
      // A packet that cannot be forwarded must not take the other rooms down.
      try { onMessage(peer, msg, size) } catch { return socket.destroy() }
      if (peer.stopped || socket.destroyed || socket.writableEnded) return
    }
  }
  socket.on('close', () => onDrop(peer))
  socket.on('end', () => socket.end())
  socket.on('data', read)
  if (head.length) queueMicrotask(() => read(head))
  return peer
}

// Public mode is opt-in. The origin is a browser restriction, not an identity.
// The rightmost proxy hop must be appended by a trusted, non-bypassable proxy.
function clientAddress(req, trustProxy) {
  const ip = trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()
  return ip && isIP(ip) ? ip : req.socket.remoteAddress
}

export function createRelay({
  origins = [], publicMode = false, handler, board, trustProxy = false,
  resumeMs = 20000, idleMs = 10 * 60000, maxRoomMs = 3 * 3600000
} = {}) {
  if (publicMode && !origins.length) throw Error('Specify trusted origins in public mode.')
  const server = createServer(handler || (publicMode ? (_, res) => res.writeHead(404).end() : serve))
  const rooms = new Map(), clients = new Set(), limits = new Map()
  const heartbeat = setInterval(() => {
    for (const client of clients) client.ping()
    const now = Date.now()
    for (const [key, limit] of limits) if (now >= limit.until) limits.delete(key)
  }, 10000)
  heartbeat.unref()
  server.on('close', () => clearInterval(heartbeat))

  function allowed(ip, action, max) {
    if (!publicMode) return true
    const key = action + ':' + ip
    const now = Date.now()
    let bucket = limits.get(key)
    if (!bucket || now >= bucket.until) {
      if (limits.size >= 8192) return false
      limits.set(key, bucket = {count: 0, until: now + 60000})
    }
    return ++bucket.count <= max
  }

  function active(room) {
    if (publicMode) room.last = Date.now()
  }
  function expire(room) {
    const now = Date.now()
    const left = Math.min(room.until - now, room.last + idleMs - now)
    if (left <= 0) return remove(room.host, 'Срок комнаты истёк. Создайте новую.')
    room.timer = setTimeout(() => expire(room), left)
    room.timer.unref()
  }
  function attach(seat, client) {
    clearTimeout(seat.timeout)
    // A suspended mobile connection may still be half-open at the proxy.
    const previous = seat.socket
    seat.socket = client
    client.seat = seat
    previous?.stop()
    const {id, room, token} = seat
    const welcome = {t: 'welcome', id, code: room.code}
    if (token) {
      welcome.token = token
      const others = id === HOST ? Array.from(room.guests.values()) : [room.host]
      welcome.present = others.filter(p => p.socket).map(p => p.id)
      welcome.away = others.filter(p => !p.socket).map(p => p.id)
    }
    client.send(welcome)
  }
  function createSeat(room, id, msg) {
    return {
      id, room, pilotKey: msg.online ? msg.pilotKey : null,
      // Only a game that can come back with a token gets its seat kept.
      token: msg.online || msg.resume ? randomBytes(24).toString('base64url') : null,
      send(packet, encoded) { this.socket?.send(packet, encoded) }
    }
  }
  function notify(seat, connected) {
    const msg = {t: 'link', id: seat.id, connected}
    if (seat === seat.room.host) {
      for (const guest of seat.room.guests.values()) guest.send(msg)
    } else seat.room.host.send(msg)
  }
  function remove(seat, reason) {
    const {id, room} = seat
    if (seat.deleted) return
    seat.deleted = true
    clearTimeout(seat.timeout)
    seat.socket?.stop(reason)
    if (id === HOST) {
      rooms.delete(room.code)
      clearTimeout(room.timer)
      for (const guest of room.guests.values()) remove(guest, reason || 'Ведущий закрыл комнату.')
    } else {
      room.guests.delete(id)
      if (!room.host.deleted) room.host.send({t: 'leave', id})
    }
    board?.drop(room, id)
  }

  const slow = 'Слишком много попыток. Подождите минуту.'
  function handshake(client, msg) {
    clearTimeout(client.timer)
    if (msg.t === 'resume') {
      if (!allowed(client.ip, 'resume', 90)) return client.stop(slow)
      const room = rooms.get(msg.code)
      const seat = msg.id === HOST ? room?.host : room?.guests.get(msg.id)
      if (!seat?.token || seat.token !== msg.token) {
        return client.stop('Комната закрыта или сервер перезапущен. Создайте новую комнату.')
      }
      attach(seat, client)
      notify(seat, true)
      return
    }
    if ((publicMode && msg.online !== true) || (msg.online &&
        (typeof msg.pilotKey !== 'string' || !/^[a-f0-9]{32}$/.test(msg.pilotKey)))) {
      return client.stop('Обновите игру и выберите «Интернет».')
    }
    if (msg.t === 'host') {
      if (!allowed(client.ip, 'host', 10)) return client.stop(slow)
      if (rooms.size >= 40) return client.stop('Все комнаты заняты. Попробуйте позже.')
      let code
      do { code = String(randomInt(100000, 1000000)) } while (rooms.has(code))
      const room = {code, guests: new Map(), seq: 0, last: Date.now(), until: Date.now() + maxRoomMs}
      room.host = createSeat(room, HOST, msg)
      rooms.set(code, room)
      if (publicMode) expire(room)
      return attach(room.host, client)
    }
    if (!allowed(client.ip, 'join', 30)) return client.stop(slow)
    const room = rooms.get(msg.code)
    if (msg.t !== 'join' || !room) return client.stop('Комната не найдена. Проверьте код.')
    if (!room.host.socket) return client.stop('Ведущий восстанавливает связь. Попробуйте ещё раз.')
    if (room.locked) return client.stop('Заезд уже идёт. Войдите после финиша.')
    if (room.guests.size >= 5) return client.stop('В комнате уже шесть пилотов.')
    const guest = createSeat(room, 'p' + ++room.seq, msg)
    room.guests.set(guest.id, guest)
    active(room)
    attach(guest, client)
    room.host.send({t: 'join', id: guest.id})
  }

  function message(client, msg, bytes) {
    if (!client.seat) return handshake(client, msg)
    const seat = client.seat
    if (seat.socket !== client || seat.deleted) return
    const {room, id} = seat
    const hosting = seat === room.host
    if (publicMode) {
      if (Date.now() >= client.reset) {
        client.reset = Date.now() + 1000
        client.bytes = client.configs = 0
      }
      client.bytes += bytes
      if (client.bytes > (hosting ? 384 : 48) * 1024) return remove(seat, slow)
    }
    if (msg.t === 'bye') return remove(seat)
    if (msg.t === 'ping') {
      if (Number.isSafeInteger(msg.n)) client.send({t: 'pong', n: msg.n})
      return
    }
    if (hosting && msg.t === 'lock') {
      room.locked = !!msg.locked
      return
    }
    if (hosting && msg.t === 'refuse') {
      const guest = room.guests.get(msg.id)
      if (guest) remove(guest, 'Заезд уже идёт. Войдите после финиша.')
      return
    }
    if (msg.t !== 'data') return
    if (msg.data?.t === 'roster' || msg.data?.t === 'start') {
      if (!hosting) return
      // Also check targeted replays. A legacy host starts immediately, so
      // dropping this packet alone would leave the guests waiting forever.
      if (!matchesRoom(room, msg.data)) return remove(seat, CLASS_ERROR)
    }
    if (publicMode) {
      if (!hosting && (bytes > 1024 || !['config', 'input'].includes(msg.data?.t))) return
      if (!hosting && msg.data.t === 'config' && ++client.configs > 6) return remove(seat, slow)
      if (hosting && !['start', 'state', 'roster', 'end'].includes(msg.data?.t)) return
      // Clients continue sending snapshots and neutral inputs on the results screen.
      // Once all cars have finished those messages must not pay for an empty session.
      if (hosting && msg.data.t === 'state') {
        const cars = msg.data.cars
        if (Array.isArray(cars) && cars.length <= 6 && cars.every(car => car?.[5] === true)) room.finished = true
      } else if (hosting && (msg.data.t === 'start' || msg.data.t === 'end')) room.finished = false
    }
    if (!room.finished) active(room)
    if (!msg.to && board && seat.pilotKey) board.observe(room, seat, msg.data)
    const data = {t: 'data', id, data: msg.data}
    if (hosting && msg.round && typeof msg.round === 'string' && msg.round.length < 32) data.round = msg.round
    if (!hosting) room.host.send(data)
    else if (msg.to) room.guests.get(msg.to)?.send(data)
    else {
      // All guests get the same bytes, even in a six-car room.
      const encoded = Buffer.from(JSON.stringify(data))
      for (const guest of room.guests.values()) guest.send(data, encoded)
    }
  }

  function drop(client) {
    clients.delete(client)
    clearTimeout(client.timer)
    const seat = client.seat
    if (!seat || seat.deleted || seat.socket !== client) return
    seat.socket = null
    if (!seat.token || client.left) return remove(seat)
    notify(seat, false)
    seat.timeout = setTimeout(() => remove(seat), resumeMs)
    seat.timeout.unref()
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const h = req.headers
    const key = h['sec-websocket-key']
    const ip = clientAddress(req, trustProxy)
    const trusted = origins.includes(h.origin) || (!publicMode &&
      (!h.origin || h.origin === 'http://' + h.host || h.origin === 'https://' + h.host))
    if (req.method !== 'GET' || req.url !== '/ws' || h.upgrade?.toLowerCase() !== 'websocket' ||
        h['sec-websocket-version'] !== '13' || !/^[\w+/]{22}==$/.test(key || '') ||
        !trusted || clients.size >= 120 || !allowed(ip, 'open', 120)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.setNoDelay(true)
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
    const client = wire(socket, head, message, drop)
    Object.assign(client, {ip, reset: 0, bytes: 0})
    clients.add(client)
    client.timer = setTimeout(() => client.stop('Время подключения истекло.'), 10000)
  })
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === HERE) {
  const origins = (process.env.ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  const port = Number(process.env.PORT || 8080)
  const host = process.env.HOST || '0.0.0.0'
  const server = createRelay({origins})
  server.listen(port, host, () => {
    const addresses = host === '0.0.0.0'
      ? Object.values(networkInterfaces()).flat().filter(n => n.family === 'IPv4').map(n => n.address)
      : [host]
    console.log('Вираж · адреса для подключения')
    for (const address of addresses) console.log('http://' + address + ':' + server.address().port + '/')
  })
}
