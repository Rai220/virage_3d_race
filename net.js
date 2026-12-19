// A host has up to five guests. Guests can only talk to the host.
// All three transports use the same JSON game messages.
const HOST = 'host'
const FULL = 'В комнате уже шесть пилотов.'
const LOCKED = 'Заезд уже идёт. Войдите после финиша.'
const ENDED = 'Ведущий закрыл комнату.'
const DISCONNECTED = 'Связь потеряна. Подключитесь снова.'
const MAX = 32768

function random() {
  return crypto.getRandomValues(new Uint32Array(1))[0]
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
  let channel, heartbeat, lastHost, pendingJoin
  const calls = new Map()

  function status(text) {
    events.onStatus?.(text)
  }

  function add(peer, stream) {
    if (peers.has(peer)) return
    if (locked && id === HOST) {
      if (mode === 'ws') channel.send(JSON.stringify({t: 'refuse', id: peer}))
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
    channel?.close()
    channel = undefined
    clearInterval(heartbeat)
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

  function begin(kind, hosting) {
    if (active) throw Error('Сначала выйдите из комнаты.')
    if (!['ws', 'local', 'rtc'].includes(kind)) throw Error('Неизвестный способ подключения.')
    mode = kind
    active = {}
    id = hosting ? HOST : ''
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

  function webSocket(room, address) {
    let url
    try { url = new URL(address || defaultRelay()) } catch {}
    if (!['ws:', 'wss:'].includes(url?.protocol) || url.hash) throw Error('Проверьте адрес сервера. Он должен начинаться с ws:// или wss://.')
    if (globalThis.location?.protocol === 'https:' && url.protocol !== 'wss:') {
      throw Error('Для страницы HTTPS нужен адрес wss://. В клубе откройте игру по адресу локального сервера.')
    }
    if (url.pathname === '/') url.pathname = '/ws'
    const ws = channel = new WebSocket(url)
    const error = 'Нет связи с сервером. Проверьте его адрес и сеть.'
    ws.onopen = () => ws.send(JSON.stringify(room ? {t: 'join', code: room} : {t: 'host'}))
    ws.onclose = () => { if (channel === ws) close(pendingJoin ? error : DISCONNECTED) }
    ws.onmessage = e => {
      if (channel !== ws || typeof e.data !== 'string' || e.data.length > MAX) return
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (!m) return
      if (m.t === 'error') return close(String(m.reason || DISCONNECTED))
      if (m.t === 'welcome' && pendingJoin) {
        id = m.id
        code = m.code
        connected()
      } else if (m.t === 'join' && id === HOST) add(m.id)
      else if (m.t === 'leave') remove(m.id)
      else if (m.t === 'data') receive(m.id, m.data)
    }
    status('Подключение к серверу…')
    return waiting(8000, error)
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
    heartbeat = setInterval(() => {
      bc.postMessage({t: 'alive', from: id})
      const expired = Date.now() - 15000
      if (id !== HOST && lastHost < expired) close(DISCONNECTED)
      else if (id === HOST) {
        for (const [key, value] of peers) if (value.seen < expired) remove(key)
      }
    }, 2000)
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

  async function connect(kind, hosting, room, url) {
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
      return webSocket(number, url)
    } catch (err) {
      if (active === attempt) close()
      throw err
    }
  }

  function setLocked(value) {
    if (id !== HOST || !active) return
    locked = !!value
    if (mode === 'ws' && channel.readyState === 1) channel.send(JSON.stringify({t: 'lock', locked}))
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
    const text = JSON.stringify(mode === 'ws' ? {t: 'data', data, to} : data)
    if (text.length > (MAX - 128) / 3 && new TextEncoder().encode(text).length > MAX - 128) return false
    if (mode === 'ws') {
      if (channel.readyState !== 1 || channel.bufferedAmount > 256 * 1024) return false
      channel.send(text)
    } else {
      for (const [key, {stream}] of peers) {
        if ((!to || to === key) && stream.readyState === 'open' && stream.bufferedAmount < 256 * 1024) stream.send(text)
      }
    }
    return true
  }

  return {
    host: (kind, url) => connect(kind, true, '', url),
    join: (kind, room, url) => connect(kind, false, room, url),
    invite, cancelInvite, accept, send, setLocked, close: () => close(),
    get id() { return id },
    get code() { return code },
    get peers() { return Array.from(peers.keys()) }
  }
}
