// A room on the game server: a host and up to five guests. Guests can only
// talk to the host. Game messages are JSON.
import {every, after} from './ticker.js'

const HOST = 'host'
const ENDED = 'Ведущий закрыл комнату.'
const DISCONNECTED = 'Связь потеряна. Подключитесь снова.'
const UNREACHABLE = 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.'
const MAX = 32768

function random() {
  return crypto.getRandomValues(new Uint32Array(1))[0]
}

// Each chosen nickname has a separate random leaderboard identity on shared PCs.
// This is a public pseudonym, never the short-lived private room resume token.
let profiles = [], storageUnavailable = false
export function pilotKey(name = '') {
  const nick = String(name).trim().toLowerCase().slice(0, 16)
  const key = 'virage28.pilots'
  let storage
  try {
    if (!storageUnavailable) storage = globalThis.window?.localStorage
    const local = JSON.parse(storage?.getItem(key) || 'null')
    if (Array.isArray(local)) profiles = local.slice(0, 20).filter(p =>
      typeof p?.nick === 'string' && p.nick.length <= 16 &&
      typeof p.key === 'string' && /^[a-f0-9]{32}$/.test(p.key))
  } catch {}
  const recent = profiles.find(p => p.nick === nick)
  const value = recent?.key || Array.from(crypto.getRandomValues(new Uint8Array(16)),
    n => n.toString(16).padStart(2, '0')).join('')
  profiles = [{nick, key: value}, ...profiles.filter(p => p.nick !== nick)].slice(0, 20)
  try { storage?.setItem(key, JSON.stringify(profiles)) } catch { storageUnavailable = true }
  return value
}

function roomNumber(code) {
  const s = String(code ?? '').trim()
  if (!/^\d{6}$/.test(s)) throw Error('Введите шесть цифр кода комнаты.')
  return s
}

export function createNet(events = {}) {
  const peers = new Set()
  let id = '', code = '', locked = false
  let channel, link, heartbeat, pendingJoin

  function status(text) {
    events.onStatus?.(text)
  }

  function add(peer) {
    if (peers.has(peer)) return
    if (locked && id === HOST) {
      if (link.ready) channel.send(JSON.stringify({t: 'refuse', id: peer}))
      return
    }
    peers.add(peer)
    events.onJoin?.(peer)
  }

  function remove(peer) {
    if (!peers.delete(peer)) return
    if (peer === HOST) return close(ENDED)
    events.onLeave?.(peer)
  }

  function receive(peer, data) {
    if (peers.has(peer)) events.onMessage?.(peer, data)
  }

  function close(reason) {
    if (!link) return
    link.stop()
    link = undefined
    locked = false
    channel?.close()
    channel = undefined
    heartbeat?.()
    heartbeat = undefined
    globalThis.removeEventListener?.('pagehide', exitPage)
    globalThis.removeEventListener?.('freeze', exitPage, true)
    peers.clear()
    id = code = ''
    if (pendingJoin) {
      pendingJoin.reject(Error(reason || 'Подключение отменено.'))
      pendingJoin = null
    } else if (reason) {
      events.onClose?.(reason)
    }
  }

  // Say goodbye when the tab is closed. The others would wait for it otherwise.
  // A page that the browser puts aside may come back, for example after an
  // accidental swipe. It keeps its seat.
  function exitPage(e) {
    if (e.persisted || e.type === 'freeze') link.pause()
    else close()
  }

  function connected() {
    const pending = pendingJoin
    pendingJoin = null
    if (id === HOST) status('Комната открыта')
    else {
      status('В комнате')
      add(HOST)
    }
    pending.resolve(id === HOST ? code : id)
  }

  async function connect(hello, url, name) {
    if (link) throw Error('Сначала выйдите из комнаты.')
    if (hello.t === 'join') hello.code = roomNumber(hello.code)
    Object.assign(hello, {online: true, pilotKey: pilotKey(name)})
    let token, retry, deadline, handshake, failures = 0, lastRx = 0, lastTest = 0
    const session = link = {
      ready: false, reconnecting: false, ping: null, round: '', unconfirmed: 0,
      // The answer proves that the server has everything sent before.
      ask() {
        const n = Math.round(performance.now())
        if (session.unconfirmed) session.unconfirmed = n
        channel.send(JSON.stringify({t: 'ping', n}))
      },
      // The browser is about to cut the connection with the same code as for a
      // closed page, and the server would give the seat away. Cut it first.
      pause() {
        if (token && channel) lost(channel)
      },
      stop() {
        retry?.()
        deadline?.()
        handshake?.()
        if (channel?.readyState === 1 && session.ready) channel.send('{"t":"bye"}')
      }
    }
    id = hello.t === 'host' ? HOST : ''
    globalThis.addEventListener?.('pagehide', exitPage)
    globalThis.addEventListener?.('freeze', exitPage, true)

    function testConnection() {
      if (!session.ready || channel?.readyState !== 1) return
      // A late timer means that this tab was asleep, not that the server was
      // silent. Its answers may still be waiting. Ask again before judging.
      const now = Date.now(), asleep = now - lastTest > 5000
      lastTest = now
      if (!asleep && now - lastRx > 7000) return lost(channel)
      session.ask()
    }

    function lost(ws) {
      if (channel !== ws || link !== session) return
      session.ready = false
      channel = null
      ws.close()
      handshake?.()
      heartbeat?.()
      if (!token && failures >= 3) return close(UNREACHABLE)
      if (token && !session.reconnecting) {
        session.reconnecting = true
        session.ping = null
        deadline = after(20000, () => {
          if (link !== session) return
          status('Не удалось восстановить связь.')
          close(DISCONNECTED)
        })
        status('Связь прервалась. Подключаемся снова…')
        events.onLink?.(false)
      }
      if (link !== session) return
      retry = after(Math.min(2400, 250 * 2 ** failures++) + random() % 100, open)
    }

    function peerLink(peer, up) {
      if (!peers.has(peer)) return
      events.onPeerLink?.(peer, up)
      if (!up) return
      // Replay only durable race controls. Inputs and positions are always live.
      if (id === HOST) {
        if (session.start) send(session.start, peer)
        else {
          send({t: 'end'}, peer)
          if (session.roster) send(session.roster, peer)
        }
      } else if (session.config) send(session.config)
    }

    function welcome(ws, m) {
      handshake?.()
      failures = 0
      session.ready = true
      lastTest = Date.now()
      heartbeat = every(2000, testConnection)
      if (pendingJoin) {
        id = m.id
        code = m.code
        token = m.token
        connected()
      } else if (session.reconnecting) {
        if (m.id !== id || m.code !== code || m.token !== token) return close(DISCONNECTED)
        deadline?.()
        session.reconnecting = false
        if (id === HOST) {
          ws.send(JSON.stringify({t: 'lock', locked}))
          // The start may have been lost with the connection. Repeat it for
          // everyone, since the server counts laps only from a common start.
          // Those who already have this round will ignore the copy.
          if (session.start && session.unconfirmed) {
            ws.send(JSON.stringify({t: 'data', data: session.start, round: session.round}))
          }
        }
        // A pilot may have left or joined just as we lost the old connection.
        const current = [...m.present, ...m.away]
        for (const peer of peers.keys()) if (!current.includes(peer)) remove(peer)
        for (const peer of current) {
          if (!peers.has(peer)) add(peer)
          peerLink(peer, m.present.includes(peer))
        }
        status('Связь восстановлена')
        events.onLink?.(true)
      }
      if (channel === ws) session.ask()
    }

    function open() {
      if (link !== session) return
      const ws = channel = new WebSocket(url)
      if (token) handshake = after(5000, () => lost(ws))
      ws.onopen = () => {
        if (channel !== ws) return ws.close()
        ws.send(JSON.stringify(token ? {t: 'resume', code, id, token} : hello))
      }
      ws.onclose = () => lost(ws)
      ws.onmessage = e => {
        if (channel !== ws || typeof e.data !== 'string' || e.data.length > MAX) return
        let m
        try { m = JSON.parse(e.data) } catch { return }
        if (!m) return
        lastRx = Date.now()
        if (m.t === 'error') {
          const message = String(m.reason || DISCONNECTED)
          if (session.reconnecting) status(message)
          return close(message)
        }
        if (!session.ready) {
          if (m.t === 'welcome') welcome(ws, m)
          return
        }
        if (m.t === 'join' && id === HOST) add(m.id)
        else if (m.t === 'leave') remove(m.id)
        else if (m.t === 'link') peerLink(m.id, m.connected)
        else if (m.t === 'pong' && Number.isSafeInteger(m.n)) {
          if (m.n >= session.unconfirmed) session.unconfirmed = 0
          session.ping = Math.max(0, Math.round(performance.now()) - m.n)
          events.onPing?.(session.ping)
        } else if (m.t === 'data') {
          if (m.id === HOST) {
            if (m.data?.t === 'start' && m.round) {
              if (m.round === session.round) return
              if (session.round) receive(HOST, {t: 'end'})
              session.round = m.round
            } else if (m.data?.t === 'end') session.round = ''
          }
          receive(m.id, m.data)
        }
      }
    }

    status('Открываем сервер. Первый запуск может занять несколько секунд…')
    try { open() } catch (err) { close(); throw err }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(UNREACHABLE), 25000)
      pendingJoin = {
        resolve(value) { clearTimeout(timer); resolve(value) },
        reject(err) { clearTimeout(timer); reject(err) }
      }
    })
  }

  function setLocked(value) {
    if (id !== HOST) return
    locked = !!value
    if (link.ready && channel.readyState === 1) channel.send(JSON.stringify({t: 'lock', locked}))
  }

  function send(data, to) {
    if (!peers.size || (to && !peers.has(to))) return false
    if (!to) {
      if (id === HOST) {
        if (data?.t === 'start') {
          link.start = data
          link.round = random().toString(36) + random().toString(36)
          link.unconfirmed = Infinity
        } else if (data?.t === 'end') link.start = null
        else if (data?.t === 'roster') link.roster = data
      } else if (data?.t === 'config') link.config = data
    }
    if (!link.ready || channel.readyState !== 1) return false
    const round = data?.t === 'start' ? link.round : undefined
    const text = JSON.stringify({t: 'data', data, to, round})
    if (text.length > (MAX - 128) / 3 && new TextEncoder().encode(text).length > MAX - 128) return false
    // Positions and pedals lose their value within moments. Queue a few at
    // most on a slow link. Everything else has to arrive.
    const live = data?.t === 'state' || data?.t === 'input'
    if (live && channel.bufferedAmount > Math.max(1024, 4 * text.length)) return false
    channel.send(text)
    if (link.unconfirmed === Infinity && data?.t === 'start') link.ask()
    return true
  }

  return {
    host: (url, name) => connect({t: 'host'}, url, name),
    join: (room, url, name) => connect({t: 'join', code: room}, url, name),
    send, setLocked, close: () => close(),
    get id() { return id },
    get ping() { return link?.ping ?? null },
    get reconnecting() { return !!link?.reconnecting },
    get code() { return code },
    get peers() { return [...peers] }
  }
}
