// Optional club LAN server. Node.js 22+, no packages, no persistence.
import {createServer} from 'node:http'
import {createHash, randomInt} from 'node:crypto'
import {readFile, realpath} from 'node:fs/promises'
import {networkInterfaces} from 'node:os'
import {extname, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = fileURLToPath(import.meta.url)
const ROOT = await realpath(fileURLToPath(new URL('.', import.meta.url)))
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon'
}
const MAX = 32768
const HOST = 'host'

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
    if (socket.writableLength > 512 * 1024) return socket.destroy()
    const header = body.length < 126 ? Buffer.from([128 | op, body.length])
      : Buffer.from([128 | op, 126, body.length >> 8, body.length & 255])
    socket.write(Buffer.concat([header, body]))
  }
  const peer = {
    send: msg => frame(1, Buffer.from(JSON.stringify(msg))),
    stop(reason) {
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
      if (op === 8) return peer.stop()
      if (op === 9) { frame(10, payload); continue }
      if (op === 10) { live = true; continue }
      if (op !== (parts.length ? 0 : 1) || bytes + n > MAX || parts.length > 64) return socket.destroy()
      parts.push(payload)
      bytes += n
      if (!fin) continue
      let msg
      try { msg = JSON.parse(Buffer.concat(parts, bytes).toString('utf8')) } catch { return socket.destroy() }
      parts = []
      bytes = 0
      if (!msg || typeof msg !== 'object') return socket.destroy()
      // A packet that cannot be forwarded must not take the other rooms down.
      try { onMessage(peer, msg) } catch { return socket.destroy() }
      if (socket.destroyed || socket.writableEnded) return
    }
  }
  socket.on('close', () => onDrop(peer))
  socket.on('end', () => socket.end())
  socket.on('error', () => socket.destroy())
  socket.on('data', read)
  if (head.length) queueMicrotask(() => read(head))
  return peer
}

export function createRelay({origins = []} = {}) {
  const server = createServer(serve)
  const rooms = new Map(), clients = new Set()
  const heartbeat = setInterval(() => {
    for (const client of clients) client.ping()
  }, 15000)
  heartbeat.unref()
  server.on('close', () => clearInterval(heartbeat))

  function message(client, msg) {
    if (!client.room) {
      clearTimeout(client.timer)
      if (msg.t === 'host') {
        let code
        do { code = String(randomInt(100000, 1000000)) } while (rooms.has(code))
        client.room = {code, host: client, guests: new Map(), seq: 0}
        rooms.set(code, client.room)
        client.id = HOST
        return client.send({t: 'welcome', id: HOST, code})
      }
      const room = rooms.get(msg.code)
      if (msg.t !== 'join' || !room) return client.stop('Комната не найдена. Проверьте код.')
      if (room.locked) return client.stop('Заезд уже идёт. Войдите после финиша.')
      if (room.guests.size >= 5) return client.stop('В комнате уже шесть пилотов.')
      client.room = room
      client.id = 'p' + ++room.seq
      room.guests.set(client.id, client)
      client.send({t: 'welcome', id: client.id, code: room.code})
      room.host.send({t: 'join', id: client.id})
      return
    }
    const {room, id} = client
    if (client === room.host && msg.t === 'lock') {
      room.locked = !!msg.locked
      return
    }
    if (client === room.host && msg.t === 'refuse') {
      room.guests.get(msg.id)?.stop('Заезд уже идёт. Войдите после финиша.')
      return
    }
    if (msg.t !== 'data') return
    const data = {t: 'data', id, data: msg.data}
    if (client !== room.host) room.host.send(data)
    else if (msg.to) room.guests.get(msg.to)?.send(data)
    else for (const guest of room.guests.values()) guest.send(data)
  }

  function drop(client) {
    clients.delete(client)
    clearTimeout(client.timer)
    const {id, room} = client
    if (!room) return
    if (id === HOST) {
      rooms.delete(room.code)
      for (const guest of room.guests.values()) guest.stop('Ведущий закрыл комнату.')
    } else {
      room.guests.delete(id)
      room.host.send({t: 'leave', id})
    }
  }

  server.on('upgrade', (req, socket, head) => {
    const h = req.headers
    const key = h['sec-websocket-key']
    const allowed = !h.origin || h.origin === 'http://' + h.host ||
      h.origin === 'https://' + h.host || origins.includes(h.origin)
    if (req.method !== 'GET' || req.url !== '/ws' || h.upgrade?.toLowerCase() !== 'websocket' ||
        h['sec-websocket-version'] !== '13' || !/^[\w+/]{22}==$/.test(key || '') ||
        !allowed || clients.size >= 120) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.setNoDelay(true)
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
    const client = wire(socket, head, message, drop)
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
