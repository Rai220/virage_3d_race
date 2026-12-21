import {sameClass} from './raceclass.js'
import {ratedSpeed} from './battery.js'
import {createNet, defaultRelay} from './net.js'

import {onlineBase, onlineSocket, invitation} from './online.js'
import {validPilot} from './pilotname.js'

const modes = {
  ...(onlineBase ? {online: 'Интернет'} : {}),
  ws: 'Устройства клуба',
  local: 'Вкладки',
  rtc: 'Напрямую'
}
const HOST = 'host'
const modelName = model => model === 'wltoys' ? 'WLtoys' : 'LDRC'
const classError = 'В комнате должны быть машины одной модели. Обновите игру и войдите снова.'
const gameTypes = new Set(['start', 'state', 'input', 'end'])
const cleanName = value => typeof value === 'string'
  ? value.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16) : ''
const limit = (v, min, max) => Number.isFinite(v) ? Math.max(min, Math.min(v, max)) : 1

// Copy a known set of fields. The host decides positions, colours and who drives each car.
function configFor(c) {
  c = c || {}
  const wl = c.model === 'wltoys'
  return {
    name: cleanName(c.name) || 'Пилот',
    model: wl ? 'wltoys' : 'ldrc', topKmh:ratedSpeed(c)*3.6,
    esp: wl && Number.isFinite(c.esp) ? limit(c.esp, 0, 1) : 0,
    drive: ['fwd', 'rwd', 'awd'].includes(c.drive) ? c.drive : 'awd',
    charge: limit(c.charge,.15,1), power: limit(c.power, .2, 1), motor: limit(c.motor, .6, 1.4), grip: limit(c.grip, .6, 1.4),
    frontDiff: wl && c.frontDiff !== false, rearDiff: wl && c.rearDiff !== false, ai: 0
  }
}

export function createLobby(events) {
  let panel, me, description, homeRoute, mode, pilot, url, locked = false, generation = 0
  const roster = new Map(), away = new Set(), tuning = new Set(), incompatible = new Set()
  let roomModel, roomTrack, homeTrack, garageModel, editor
  function stopEditing(){
    editor?.remove()
    editor = null
    if(panel) panel.hidden = false
  }
  function resetRoom(){
    stopEditing()
    roster.clear()
    away.clear()
    tuning.clear()
    incompatible.clear()
    roomModel = roomTrack = null
    if(garageModel) me = configFor({...events.profile(garageModel,homeTrack), model:garageModel, name:pilot})
  }
  function personalCar(){
    return configFor({...events.profile(roomModel,roomTrack), model:roomModel, name:pilot})
  }
  function announce(){
    if(net.id === HOST){
      roster.set(HOST,me)
      refresh()
    }else net.send({t:'config',car:me,tuning:!!editor})
  }
  function finishTuning(){
    if(!editor)return false
    stopEditing()
    me = personalCar()
    tuning.delete(net.id)
    announce()
    find('.vl-tune')?.focus()
    return true
  }
  function tune(){
    if(!roomModel || locked || editor || net.reconnecting)return
    editor = document.createElement('div')
    editor.className = 'vl-settings'
    panel.after(editor)
    panel.hidden = true
    tuning.add(net.id)
    announce()
    events.onTune(roomModel,roomTrack,editor,finishTuning)
  }
  let joining = invitation() || ''
  function link(peer, connected) {
    if (locked && roster.has(peer) && peer !== HOST && connected === away.has(peer)) {
      events.onPeer?.(roster.get(peer).name, connected)
    }
    if (connected) away.delete(peer)
    else away.add(peer)
    events.onLink?.(away.has('self'), away.has(HOST))
    if (!locked) {
      refresh()
      info(away.size ? 'Восстанавливаем связь…' : 'Снова в сети')
    }
  }
  function ping(ms) {
    const label = find('.vl-ping')
    if (!label || !Number.isFinite(ms)) return
    label.textContent = Math.round(ms) + ' мс до сервера'
    label.classList.toggle('slow', ms > 100)
  }
  const find = selector => panel?.querySelector(selector)

  function info(text = '', error = false) {
    const line = find('.vl-info')
    if (!line) return
    line.textContent = text
    line.classList.toggle('vl-error', error)
  }

  const net = createNet({
    onStatus: info,
    onPing: ping,
    onLink: connected => link('self', connected),
    onPeerLink: link,
    onJoin(id) {
      if (id === HOST) {
        // The first roster supplies the class and circuit. Never send the
        // unrelated car currently selected in the guest's garage.
        room()
      } else {
        info()
        refresh()
      }
    },
    onLeave(id) {
      away.delete(id)
      roster.delete(id)
      tuning.delete(id)
      incompatible.delete(id)
      if (locked) events.onLeave?.(id)
      else refresh()
    },
    onMessage(id, data) {
      if (!data || typeof data !== 'object') return
      if (gameTypes.has(data.t)) {
        if (id === HOST ? data.t === 'input' : data.t !== 'input') return
        if (data.t === 'start') {
          if (!roomModel || !sameClass(data.configs) || data.configs[0].model !== roomModel) {
            if (!locked) info(classError,true)
            return
          }
          data = {...data, configs:data.configs.map(configFor)}
        }
        events.onMessage?.(id, data)
      } else if (!locked && data.t === 'config' && net.id === HOST) {
        if(data.car?.model !== roomModel){
          roster.delete(id)
          incompatible.add(id)
        }else{
          incompatible.delete(id)
          if(data.tuning) tuning.add(id)
          else tuning.delete(id)
          roster.set(id, configFor(data.car))
        }
        refresh()
      } else if (!locked && id === HOST && data.t === 'roster' && Array.isArray(data.pilots)) {
        const members = data.pilots
        if(members[0]?.id !== HOST || members.length > 6 || !sameClass(members.map(p=>p?.car)) ||
           (roomModel && members[0].car.model !== roomModel)){
          info(classError,true)
          return
        }
        const first = !roomModel
        if(first){
          roomModel = members[0].car.model
          roomTrack = typeof data.track === 'string' ? data.track : homeTrack
          me = personalCar()
        }
        roster.clear()
        tuning.clear()
        for (const entry of members) {
          if(typeof entry.id !== 'string') continue
          roster.set(entry.id, configFor(entry.car))
          if(entry.tuning)tuning.add(entry.id)
        }
        description = typeof data.route === 'string' ? data.route.slice(0,150) : ''
        if(first)announce()
        refresh()
      }
    },
    onClose(reason) {
      generation++
      resetRoom()
      const racing = locked
      locked = false
      if (racing) events.onDisconnect?.(reason)
      else if (panel) { setup(); info(reason, true) }
    }
  })

  // Ignore async completions if the user left the dialog during a handshake.
  async function work(button, job) {
    const attempt = generation
    button.disabled = true
    info()
    try {
      await job(() => generation === attempt)
    } catch (err) {
      if (generation === attempt) info(err.message, true)
    } finally {
      button.disabled = false
    }
  }

  function copyTo(button, element) {
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(element.value)
        info('Скопировано')
      } catch {
        element.hidden = false
        element.focus()
        element.select()
        info('Текст выделен. Нажмите «Копировать» на своём устройстве.')
      }
    }
  }

  function setup() {
    panel.innerHTML = `
      <div class="vl-modes" role="group" aria-label="Способ подключения"></div>
      <div class="vl-tip"></div>
      <label>Имя пилота<input class="vl-name" maxlength="16" autocomplete="off"></label>
      <button type="button" class="vl-garage" hidden></button>
      <div class="vl-server"></div>
      <button type="button" class="primary vl-create">Создать комнату · ${modelName(garageModel)}</button>
      <div class="vl-divider">или</div>
      <div class="vl-enter"></div>
      <div class="vl-info" role="status"></div>`
    for (const [key, label] of Object.entries(modes)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.setAttribute('aria-pressed', key === mode)
      button.onclick = () => { generation++; net.close(); mode = key; setup() }
      find('.vl-modes').append(button)
    }
    const name = find('.vl-name'), create = find('.vl-create')
    name.value = pilot
    name.oninput = () => { pilot = name.value }
    const tip = find('.vl-tip')
    if (mode === 'online') {
      tip.textContent = 'До шести пилотов. Имя видно в общих рекордах. Придумайте псевдоним без фамилии и контактов.'
    } else if (mode === 'ws') {
      const remote = location.protocol !== 'http:' && !url
      tip.textContent = remote
        ? 'В клубе откройте адрес, который даст тренер. Для игры с этой страницы укажите сервер клуба.'
        : 'Откройте игру на одном сервере клуба. Один пилот создаёт комнату, остальные вводят код.'
      find('.vl-server').innerHTML = `<details><summary>Адрес сервера</summary>
        <input type="url" aria-label="Адрес сервера" placeholder="wss://…/ws" spellcheck="false" autocomplete="off"></details>`
      find('details').open = remote
      const input = find('[type=url]')
      input.value = url ?? defaultRelay()
      if (remote) input.value = ''
      input.oninput = () => { url = input.value.trim() }
    } else if (mode === 'local') {
      tip.textContent = 'На одном компьютере откройте игру в двух вкладках одного браузера. Ведущий сообщает код.'
    } else {
      tip.textContent = 'Для одной сети Wi-Fi без сервера. Ведущий создаёт комнату и передаёт каждому пилоту отдельное приглашение.'
    }
    tip.textContent += ' При входе игра выберет модель ведущего с вашими настройками.'
    const direct = mode === 'rtc'
    find('.vl-enter').innerHTML = direct
      ? `<label>Приглашение ведущего<textarea rows="2" maxlength="32768" spellcheck="false" placeholder="Вставьте приглашение"></textarea></label>
         <button type="button" class="vl-join">Создать ответ</button>`
      : `<div class="vl-row"><input inputmode="numeric" autocomplete="off" maxlength="6" aria-label="Код комнаты" placeholder="Код из 6 цифр">
         <button type="button" class="vl-join">Войти</button></div>`
    const join = find('.vl-join'), entry = find('.vl-enter input, .vl-enter textarea')
    if (!direct) {
      name.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault()
          if (entry.value) join.click()
          else entry.focus()
        }
      }
      if (mode === 'online' && joining) {
        entry.value = joining
        const garage = find('.vl-garage')
        garage.textContent = 'В гараж'
        garage.hidden = false
        garage.onclick = () => {
          if (cleanName(name.value)) events.onName?.(cleanName(name.value))
          events.onGarage?.()
        }
        create.classList.remove('primary')
        join.classList.add('primary')
      }
      entry.oninput = () => { entry.value = entry.value.replace(/\D/g, '') }
      entry.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); join.click() } }
    }
    function go(hosting) {
      work(hosting ? create : join, async live => {
        const address = mode === 'online' ? onlineSocket : find('[type=url]')?.value.trim()
        if (mode === 'ws' && !address) throw Error('Укажите адрес сервера клуба.')
        const nickname = name.value.normalize('NFKC').trim().replace(/ +/g, ' ')
        if (mode === 'online' && !validPilot(nickname)) {
          name.focus()
          throw Error('Нужен псевдоним с буквами. До 16 символов, не больше шести цифр. Допустимы пробел, точка, дефис и подчёркивание.')
        }
        if (!cleanName(nickname)) { name.focus(); throw Error('Введите имя пилота.') }
        create.disabled = join.disabled = true
        pilot = me.name = cleanName(nickname)
        events.onName?.(pilot)
        description = hosting ? homeRoute : 'Загружаем параметры заезда…'
        try {
          if (hosting) {
            await net.host(mode, address, pilot)
            if (!live()) return
            roomModel = garageModel
            roomTrack = homeTrack
            me = personalCar()
            roster.set(HOST,me)
            room()
          } else {
            const result = await net.join(mode, entry.value.trim(), address, pilot)
            if (live() && direct && !net.peers.length) showAnswer(result)
          }
        } finally {
          create.disabled = join.disabled = false
        }
      })
    }
    create.onclick = () => go(true)
    join.onclick = () => go(false)
  }

  function leave() {
    generation++
    net.close()
    locked = false
    resetRoom()
    setup()
  }

  function showAnswer(answer) {
    panel.innerHTML = `
      <div class="vl-tip">Передайте ответ ведущему и подождите, пока он его вставит.</div>
      <textarea aria-label="Ваш ответ" rows="3" readonly></textarea>
      <button type="button" class="primary vl-copy">Скопировать ответ</button>
      <button type="button" class="vl-exit">Отмена</button>
      <div class="vl-info" role="status"></div>`
    find('textarea').value = answer
    copyTo(find('.vl-copy'), find('textarea'))
    find('.vl-exit').onclick = leave
  }

  function directInvite() {
    const div = find('.vl-share')
    div.innerHTML = '<button type="button" class="vl-offer">Пригласить пилота</button>'
    const trigger = find('.vl-offer')
    trigger.onclick = () => work(trigger, async live => {
      info('Готовим приглашение…')
      const value = await net.invite()
      if (!live() || !div.isConnected) return
      info()
      div.innerHTML = `
        <label>Приглашение на 3 минуты<textarea rows="2" readonly></textarea></label>
        <button type="button" class="vl-copy">Скопировать приглашение</button>
        <label>Ответ пилота<textarea rows="2" maxlength="32768" spellcheck="false" placeholder="Вставьте ответ"></textarea></label>
        <div class="vl-row"><button type="button" class="vl-retry">Отмена</button>
        <button type="button" class="vl-accept">Подключить пилота</button></div>`
      find('textarea').value = value
      copyTo(find('.vl-copy'), find('textarea'))
      find('.vl-retry').onclick = () => {
        net.cancelInvite(value)
        directInvite()
        info()
      }
      const accept = find('.vl-accept')
      accept.onclick = () => work(accept, async live => {
        await net.accept(find('textarea:not([readonly])').value)
        if (live()) directInvite()
      })
    })
  }

  function room() {
    const hosting = net.id === HOST
    panel.innerHTML = `
      <div class="vl-line"><strong class="vl-class gold"></strong><button class="vl-tune" type="button" hidden>Настроить машину</button></div>
      <div class="vl-route"></div>
      <div class="vl-share"></div>
      <div class="vl-line"><strong>Пилоты</strong><span class="vl-count"></span></div>
      <ol class="vl-list"></ol>
      <div class="vl-wait"></div>
      <div class="vl-row"><button type="button" class="vl-exit">Выйти</button>
        ${hosting ? '<button type="button" class="primary vl-launch">На старт</button>' : ''}</div>
      <div class="vl-info" role="status"></div>`
    find('.vl-tune').onclick = tune
    if (mode !== 'rtc') {
      find('.vl-share').innerHTML = `<div class="vl-line"><span>Код комнаты</span>
        <input class="vl-code" readonly aria-label="Код комнаты">
        <button type="button" class="vl-copy">Копировать</button></div>`
      find('.vl-code').value = net.code
      copyTo(find('.vl-copy'), find('.vl-code'))
      if (mode === 'online') {
        joining = ''
        if (invitation()) history.replaceState(null,'',location.pathname + location.search)
        const button = document.createElement('button')
        button.className = 'vl-link'
        button.textContent = 'Скопировать ссылку для друзей'
        const address = new URL(location.pathname, location.origin)
        address.hash = 'room=' + net.code
        const field = document.createElement('input')
        field.readOnly = true
        field.hidden = true
        field.setAttribute('aria-label','Ссылка на комнату')
        field.value = address.href
        find('.vl-share').append(button, field)
        copyTo(button, field)
      }
      if (mode !== 'local') {
        find('.vl-count').before(Object.assign(document.createElement('span'), {className:'vl-ping'}))
        ping(net.ping)
      }
    } else if (hosting) directInvite()
    find('.vl-exit').onclick = leave
    if (hosting) {
      find('.vl-launch').onclick = () => {
        const ids = [...roster.keys()]
        if (!canStart()) return
        events.onLaunch(ids, ids.map(id => ({...roster.get(id)})))
      }
    }
    refresh()
  }

  function canStart(){
    return !locked && !away.size && !tuning.size && !incompatible.size && roster.size >= 2 &&
      roster.size === net.peers.length + 1 && roster.get(HOST)?.model === roomModel &&
      sameClass([...roster.values()])
  }

  function refresh() {
    if (locked) return
    const hosting = net.id === HOST
    if (hosting && roster.has(HOST)) {
      net.send({t: 'roster', route: description, track:roomTrack,
        pilots: Array.from(roster, ([id, car]) => ({id, car, tuning:tuning.has(id)}))})
    }
    const list = find('.vl-list')
    if (!list) return
    find('.vl-class').textContent = roomModel ? 'Класс · ' + modelName(roomModel) : 'Подбираем машину…'
    find('.vl-tune').hidden = !roomModel
    find('.vl-route').textContent = description
    find('.vl-count').textContent = roster.size + ' / 6'
    list.replaceChildren()
    for (const [id, car] of roster) {
      const item = document.createElement('li')
      const title = document.createElement('strong')
      const model = document.createElement('span')
      title.textContent = car.name + (id === net.id ? ' · вы' : id === HOST ? ' · ведущий' : '')
      if (id === net.id) title.className = 'vl-self'
      model.textContent = car.drive.toUpperCase() + ' · ' + Number((car.topKmh*car.power).toFixed(1)).toLocaleString('ru-RU') + ' км/ч'
      if (tuning.has(id)) { model.textContent = 'Настраивает машину…'; model.className = 'waiting' }
      if (away.has(id)) { model.textContent = 'Нет связи…'; model.className = 'waiting' }
      item.append(title, model)
      list.append(item)
    }
    find('.vl-wait').textContent = incompatible.size ? 'У пилота другой класс. Попросите его обновить игру и войти снова.' :
      tuning.size ? 'Ждём завершения настройки.' :
      !hosting ? (roomModel && garageModel !== roomModel ? 'Выбрана ваша ' + modelName(roomModel) + ' для этого класса.' : 'Ведущий запустит заезд.') : roster.size < 2
      ? (mode === 'rtc' ? 'Пригласите второго пилота.' : 'Передайте код другому пилоту.') : ''
    if (hosting) {
      find('.vl-launch').disabled = !canStart()
      if (mode === 'rtc') find('.vl-share').hidden = net.peers.length >= 5
    }
  }

  return {
    net,
    finishTuning,
    open(div, myConfig, route, track) {
      panel = document.createElement('div')
      panel.className = 'vr-lobby'
      div.replaceChildren(panel)
      homeRoute = route
      homeTrack = track
      garageModel = myConfig.model
      if (!net.id) pilot = (myConfig.name || '').trim().slice(0,16)
      me = roomModel ? personalCar() : configFor(myConfig)
      me.name = pilot
      mode ||= onlineSocket ? 'online' : location.protocol !== 'http:' ? 'rtc' : 'ws'
      if (!net.id || net.id === HOST) description = route
      if (net.id === HOST) {
        roster.set(HOST, me)
        room()
      } else if (net.id) {
        announce()
        room()
      } else setup()
    },
    lock() {
      generation++
      locked = true
      stopEditing()
      tuning.clear()
      net.setLocked(true)
    },
    unlock() {
      locked = false
      net.setLocked(false)
      if (panel && net.id) room()
    },
    close() {
      generation++
      locked = false
      net.close()
      resetRoom()
      panel?.remove()
      panel = undefined
    }
  }
}
