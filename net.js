// A host has up to five guests. Guests can only talk to the host.
// All three transports use the same JSON game messages.
import {every, after} from './ticker.js'

const HOST = 'host'
const FULL = 'В комнате уже шесть пилотов.'
const LOCKED = 'Заезд уже идёт. Войдите после финиша.'
const ENDED = 'Ведущий закрыл комнату.'
const DISCONNECTED = 'Связь потеряна. Подключитесь снова.'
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

export function defaultRelay() {
  return location.protocol === 'https:' ? 'wss://' + location.host + '/ws' : 'ws://' + location.host + '/ws'
}

export function createNet(events = {}) {
  const peers = new Map()
  let id = '', code = '', mode = '', active = false, locked = false
  let channel, link, heartbeat, lastHost, pendingJoin
  const calls = new Map()

  function status(text) {
    events.onStatus?.(text)
  }

  function add(peer, stream) {
    if (peers.has(peer)) return
    if (locked && id === HOST) {
      if (link?.ready) channel.send(JSON.stringify({t: 'refuse', id: peer}))
      return
    }
    peers.set(peer, {stream, seen: Date.now()})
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
    if (!active) return
    active = false
    locked = false
    if (channel && mode === 'local') channel.postMessage({t: 'bye', from: id})
    link?.stop()
    link = undefined
    channel?.close()
    channel = undefined
    heartbeat?.()
    heartbeat = undefined
    globalThis.removeEventListener?.('pagehide', exitPage)
    globalThis.removeEventListener?.('freeze', exitPage, true)
    for (const call of calls.values()) call.stop()
    calls.clear()
    peers.clear()
    id = code = mode = ''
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
    if (e.persisted || e.type === 'freeze') link?.pause()
    else close()
  }

  function begin(kind, hosting) {
    if (active) throw Error('Сначала выйдите из комнаты.')
    if (!['ws', 'online', 'local', 'rtc'].includes(kind)) throw Error('Неизвестный способ подключения.')
    mode = kind
    active = {}
    id = hosting ? HOST : ''
    globalThis.addEventListener?.('pagehide', exitPage)
    globalThis.addEventListener?.('freeze', exitPage, true)
  }

  function waiting(ms, message) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(message), ms)
      pendingJoin = {
        resolve(value) { clearTimeout(timer); resolve(value) },
        reject(err) { clearTimeout(timer); reject(err) }
      }
    })
  }

  function connected() {
    const pending = pendingJoin
    pendingJoin = null
    if (id === HOST) status('Комната открыта')
    else {
      status('В комнате')
      add(HOST)
    }
    pending?.resolve(id === HOST ? code : id)
  }

  function webSocket(room, address, name) {
    let url
    try { url = new URL(address || defaultRelay()) } catch {}
    if (!['ws:', 'wss:'].includes(url?.protocol) || url.hash || url.username || url.password) {
      throw Error('Проверьте адрес сервера. Он должен начинаться с ws:// или wss://.')
    }
    if (globalThis.location?.protocol === 'https:' && url.protocol !== 'wss:') {
      throw Error('Для страницы HTTPS нужен адрес wss://. В клубе откройте игру по адресу локального сервера.')
    }
    if (url.pathname === '/') url.pathname = '/ws'
    const online = mode === 'online'
    const error = 'Нет связи с сервером. Проверьте его адрес и сеть.'
    // Ask for a seat that outlives the connection. An older club server
    // ignores the request, and then the room ends with the connection.
    const hello = room ? {t: 'join', code: room, resume: true} : {t: 'host', resume: true}
    if (online) {
      hello.online = true
      hello.pilotKey = pilotKey(name)
    }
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
      ws?.close()
      handshake?.()
      heartbeat?.()
      if (!token && (!online || failures >= 3)) return close(pendingJoin ? error : DISCONNECTED)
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
      if (online && !m.token) return close('Обновите сервер игры.')
      if (m.token) {
        lastTest = Date.now()
        heartbeat = every(2000, testConnection)
      }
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
      if (m.token && channel === ws) session.ask()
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

    status(online ? 'Открываем сервер. Первый запуск может занять несколько секунд…' : 'Подключение к серверу…')
    open()
    return waiting(online ? 25000 : 8000, error)
  }

  // BroadcastChannel doesn't announce a closed tab or a crashed renderer.
  function local(room) {
    if (typeof BroadcastChannel === 'undefined') throw Error('Этот браузер не поддерживает связь вкладок.')
    code = room || String(100000 + random() % 900000)
    if (room) id = 'p' + random().toString(36)
    const bc = channel = new BroadcastChannel('virage-1-' + code)
    lastHost = Date.now()
    bc.onmessage = e => {
      const m = e.data
      if (bc !== channel || !m || (m.to && m.to !== id)) return
      if (id === HOST) {
        if (m.t === 'hello') {
          const reason = locked ? LOCKED : peers.size >= 5 ? FULL : ''
          bc.postMessage({t: reason ? 'error' : 'welcome', reason, from: HOST, to: m.from})
          if (!reason) add(m.from)
          return
        }
        if (!peers.has(m.from)) return
        peers.get(m.from).seen = Date.now()
      } else {
        if (m.from !== HOST) return
        lastHost = Date.now()
        if (pendingJoin && m.t === 'error') return close(m.reason)
        if (pendingJoin && m.t === 'welcome') return connected()
      }
      if (m.t === 'bye') remove(m.from)
      if (m.t === 'data') receive(m.from, m.data)
    }
    let last = Date.now()
    heartbeat = every(2000, () => {
      bc.postMessage({t: 'alive', from: id})
      const now = Date.now(), asleep = now - last > 5000, expired = now - 15000
      last = now
      if (asleep) return
      if (id !== HOST && lastHost < expired) close(DISCONNECTED)
      else if (id === HOST) {
        for (const [key, value] of peers) if (value.seen < expired) remove(key)
      }
    })
    if (room) {
      bc.postMessage({t: 'hello', from: id})
      return waiting(3500, 'Комната не найдена. Откройте игру в том же браузере и проверьте код.')
    }
    status('Комната открыта')
    return code
  }

  // Manual, single-use offers. No external signalling, STUN or TURN service.
  function unpack(text, type) {
    try {
      if (typeof text !== 'string' || text.length > MAX) throw Error()
      const msg = JSON.parse(atob(text.replace(/\s+/g, '')))
      if (msg.type !== type || !/^p[a-z0-9]{1,14}$/.test(msg.key) || typeof msg.sdp !== 'string') throw Error()
      return msg
    } catch {
      throw Error(type === 'offer' ? 'Скопируйте приглашение ведущего целиком.' : 'Скопируйте ответ пилота целиком.')
    }
  }

  function rtcCall(key, hosting) {
    const pc = new RTCPeerConnection({iceServers: []})
    const peer = hosting ? key : HOST
    const timeout = setTimeout(() => stop('Время подключения истекло. Создайте новое приглашение.'), 180000)
    function stop(reason) {
      if (calls.get(key)?.pc !== pc) return
      calls.delete(key)
      clearTimeout(timeout)
      pc.close()
      if (active && reason) {
        if (!hosting) close(reason)
        else if (peers.has(peer)) remove(peer)
        else status(reason)
      }
    }

    function bind(dc) {
      dc.onopen = () => {
        if (calls.get(key)?.pc !== pc) return
        clearTimeout(timeout)
        status('Пилот подключён')
        add(peer, dc)
      }
      dc.onclose = () => stop(hosting ? DISCONNECTED : ENDED)
      dc.onmessage = e => {
        if (calls.get(key)?.pc !== pc || typeof e.data !== 'string' || e.data.length > MAX) return
        let data
        try { data = JSON.parse(e.data) } catch { return }
        receive(peer, data)
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') stop('Прямая связь недоступна. Попробуйте подключение через сервер.')
    }
    if (hosting) bind(pc.createDataChannel('virage'))
    else pc.ondatachannel = e => bind(e.channel)
    const call = {pc, stop}
    calls.set(key, call)
    return call
  }

  async function description(key, pc, desc) {
    await pc.setLocalDescription(desc)
    if (pc.iceGatheringState !== 'complete') {
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(timer)
          pc.onicegatheringstatechange = null
          resolve()
        }
        const timer = setTimeout(done, 4000)
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') done()
        }
      })
    }
    if (calls.get(key)?.pc !== pc) throw Error('Подключение отменено.')
    return btoa(JSON.stringify({key, type: desc.type, sdp: pc.localDescription.sdp}))
  }

  async function invite() {
    if (id !== HOST || mode !== 'rtc') throw Error('Сначала откройте комнату прямой связи.')
    if (locked) throw Error(LOCKED)
    if (peers.size >= 5) throw Error(FULL)
    if (calls.size >= 5) throw Error('Уже выдано пять приглашений. Неиспользованные истекут через три минуты.')
    const key = 'p' + random().toString(36) + random().toString(36)
    const call = rtcCall(key, true)
    try {
      return await description(key, call.pc, await call.pc.createOffer())
    } catch (err) {
      call.stop()
      throw err
    }
  }

  function cancelInvite(text) {
    const {key} = unpack(text, 'offer')
    if (id === HOST && !peers.has(key)) calls.get(key)?.stop()
  }

  async function answer(text) {
    const offer = unpack(text, 'offer')
    id = offer.key
    const {pc} = rtcCall(id, false)
    await pc.setRemoteDescription(offer)
    const result = await description(id, pc, await pc.createAnswer())
    status('Передайте ответ ведущему')
    return result
  }

  async function accept(text) {
    const reply = unpack(text, 'answer')
    const pc = calls.get(reply.key)?.pc
    if (id !== HOST || !pc || pc.signalingState !== 'have-local-offer') {
      throw Error('Ответ относится к другому или уже использованному приглашению.')
    }
    await pc.setRemoteDescription(reply)
    status('Соединяемся с пилотом…')
    return reply.key
  }

  async function connect(kind, hosting, room, url, name) {
    begin(kind, hosting)
    const attempt = active
    try {
      if (kind === 'rtc') {
        if (typeof RTCPeerConnection === 'undefined') throw Error('Этот браузер не поддерживает WebRTC.')
        if (hosting) {
          status('Создайте приглашение для пилота')
          return ''
        }
        return await answer(room)
      }
      const number = hosting ? '' : roomNumber(room)
      if (kind === 'local') return local(number)
      return webSocket(number, url, name)
    } catch (err) {
      if (active === attempt) close()
      throw err
    }
  }

  function setLocked(value) {
    if (id !== HOST || !active) return
    locked = !!value
    if (link?.ready && channel.readyState === 1) channel.send(JSON.stringify({t: 'lock', locked}))
    if (locked) {
      for (const [key, call] of calls) if (!peers.has(key)) call.stop()
    }
  }

  function send(data, to) {
    if (!active || !peers.size || (to && !peers.has(to))) return false
    if (mode === 'local') {
      channel.postMessage({t: 'data', data, from: id, to: to || (id === HOST ? '' : HOST)})
      return true
    }
    if (link && !to) {
      if (id === HOST) {
        if (data?.t === 'start') {
          link.start = data
          link.round = random().toString(36) + random().toString(36)
          link.unconfirmed = Infinity
        } else if (data?.t === 'end') link.start = null
        else if (data?.t === 'roster') link.roster = data
      } else if (data?.t === 'config') link.config = data
    }
    if (link && !link.ready) return false
    const round = data?.t === 'start' ? link?.round : undefined
    const text = JSON.stringify(link ? {t: 'data', data, to, round} : data)
    if (text.length > (MAX - 128) / 3 && new TextEncoder().encode(text).length > MAX - 128) return false
    // Positions and pedals lose their value within moments. Queue a few at
    // most on a slow link. Everything else has to arrive.
    const live = data?.t === 'state' || data?.t === 'input'
    const crowded = stream => live && stream.bufferedAmount > Math.max(1024, 4 * text.length)
    if (link) {
      if (channel.readyState !== 1 || crowded(channel)) return false
      channel.send(text)
      if (link.unconfirmed === Infinity && data?.t === 'start') link.ask()
      return true
    }
    let sent = false
    for (const [key, {stream}] of peers) {
      if ((to && to !== key) || stream.readyState !== 'open' || crowded(stream)) continue
      stream.send(text)
      sent = true
    }
    return sent
  }

  return {
    host: (kind, url, name) => connect(kind, true, '', url, name),
    join: (kind, room, url, name) => connect(kind, false, room, url, name),
    invite, cancelInvite, accept, send, setLocked, close: () => close(),
    get id() { return id },
    get ping() { return link?.ping ?? null },
    get online() { return mode === 'online' },
    get reconnecting() { return !!link?.reconnecting },
    get code() { return code },
    get peers() { return Array.from(peers.keys()) }
  }
}
