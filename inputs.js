import {HIDStick,pwmFault,isPWM} from './hid.js'

// A binding is [source, rest, end]. Recording both ends independently also
// handles off-centre transmitters, inverted pedals and a shared gas/brake axis.
const STORE = 'virage.controls.v1'
const MIN_TRAVEL = .08
const source = p => !p ? '' : p.index === 99 ? 'serial' : p.index === 98 ? 'hid' : 'gamepad'
const hasSignal = p => p && p.signal !== false && !pwmFault(p)
const titles = {serial:'USB Serial', hid:'USB HID', gamepad:'Джойстик'}
const steps = [
  'Отпустите руль, педали и кнопки.',
  'Поверните руль до конца влево.',
  'Поверните руль до конца вправо.',
  'Дайте полный газ.',
  'Включите задний ход до упора. На пульте толкните курок от себя.',
  'Нажмите отдельный тормоз или пропустите шаг.',
  'Нажмите кнопку смены камеры.',
  'Нажмите кнопку возврата на трассу.',
  'Нажмите кнопку паузы.',
  'Нажмите кнопку ремонта в боксах или пропустите шаг.'
]
const labels = ['Влево', 'Вправо', 'Газ', 'Назад', 'Тормоз', 'Камера', 'Возврат', 'Пауза', 'Боксы']
const standard = [['a0',0,-1], ['a0',0,1], ['b7',0,1], ['b6',0,1], ['b0',0,1],
  ['b3',0,1], ['b2',0,1], ['b9',0,1], ['b1',0,1]]
const blank = () => ({steer:0, throttle:0, brake:0})
const identity = p => JSON.stringify([p.id, p.mapping, p.axes.length, p.buttons.length])
const nameOf = k => (k[0] === 'a' ? 'Ось ' : 'Кнопка ') + (+k.slice(1) + 1)
const describe = b => !b ? '—' : nameOf(b[0]) + (b[0][0] === 'b' ? '' : b[2] > b[1] ? ' +' : ' −')
const raw = (p,k) => k[0] === 'a' ? p.axes[k.slice(1)] : p.buttons[k.slice(1)]?.value

function snapshot(p) {
  const values = {}
  p.axes.forEach((v,i) => {values['a'+i] = v})
  p.buttons.forEach((b,i) => {values['b'+i] = b.value})
  return values
}

function valid(p, b) {
  return Array.isArray(b) && typeof b[0] === 'string' && /^[ab]\d+$/.test(b[0]) && Number.isFinite(raw(p,b[0])) &&
    Number.isFinite(b[1]) && Number.isFinite(b[2]) && Math.abs(b[2] - b[1]) >= MIN_TRAVEL
}

function amount(p, b, dead) {
  if (!b) return 0
  const fraction = (raw(p,b[0]) - b[1]) / (b[2] - b[1])
  return Math.max(0, Math.min(1, (fraction - dead) / (1 - dead))) || 0
}

function sample(p, bindings, dead) {
  const n = i => amount(p, bindings[i], dead)
  return {steer:n(1)-n(0), throttle:n(2)-n(3), brake:n(4)}
}

export class Controls {
  constructor({onCamera, onReset, onPause, onPit, external} = {}) {
    this.actions = [onCamera, onReset, onPause, onPit]
    this.external = external
    this.hid = new HIDStick(() => {
      if (this.index === 98) this.clear()
    })
    this.profiles = {}
    try {
      const saved = JSON.parse(localStorage.getItem(STORE))
      if (saved?.profiles && typeof saved.profiles === 'object') {
        this.profiles = saved.profiles
        this.preferred = saved.preferred
      }
    } catch {}
    this.clear()
  }

  _save() {
    try {
      localStorage.setItem(STORE, JSON.stringify({preferred:this.preferred, profiles:this.profiles}))
      return true
    } catch { return false }
  }

  _choose(p) {
    this.clear()
    this.wizard = null
    this.index = p?.index
    this.key = p && identity(p)
    const profile = p && this.profiles[this.key]
    this.dead = profile?.dead >= 0 && profile.dead <= .3 ? Number(profile.dead) : .07
    const b = profile?.bindings
    // Legacy calibrations predate the pit action. Never repurpose an existing channel.
    const saved = Array.isArray(b) && b.length === 8 ? [...b,null] : b
    this.bindings = Array.isArray(saved) && saved.length === labels.length &&
      saved.every((v,i) => (!v && i >= 4) || valid(p,v))
      ? saved : p?.mapping === 'standard' && !isPWM(p) ? standard : null
  }

  _pads() {
    let pads
    try {
      this.blocked = !navigator.getGamepads
      pads = navigator.getGamepads?.() || []
    } catch {
      this.blocked = true
      pads = []
    }
    const serial = this.external?.()
    if (this.hid.device?.opened === false) this.hid.close('Пульт отключён.')
    if (!this.hid.pad && !serial) return pads
    // Keep browser indices stable. A device can appear through both APIs.
    const result = Array.from(pads)
    if (this.hid.pad) {
      const same = result.findIndex(p => p && this.hid.matches(p.id))
      if (same !== -1) result[same] = null
      result[98] = this.hid.pad
    }
    if (serial?.connected) result[99] = serial
    return result
  }

  _select(p) {
    this.waitingExternal = false
    this.preferred = p ? identity(p) : 'off'
    this._choose(p)
    this._save()
    this.list = null
  }

  // Serial may still be synchronizing on its first valid receiver packet.
  selectExternal(enabled = true) {
    if (!enabled) {
      if (this.waitingExternal || this.index === 99) this._select(null)
      return
    }
    this.waitingExternal = true
    this._choose(null)
    this._current(this._pads())
  }

  _current(pads) {
    if (this.waitingExternal) {
      if (pads[99]) this._select(pads[99])
      return pads[99]
    }
    const p = pads[this.index]
    if (p && p.connected !== false && identity(p) === this.key) {
      if (!hasSignal(p)) this.clear()
      return p
    }
    if (this.key) this._choose(null)
    if (this.preferred === 'off') return null
    for (const pad of pads) {
      if (pad && pad.connected !== false && (!this.preferred || identity(pad) === this.preferred)) {
        this._choose(pad)
        return pad
      }
    }
    return null
  }

  device() { return this._current(this._pads())?.id || '' }

  status() {
    const p = this._current(this._pads())
    const ready = !!this.bindings && !!hasSignal(p)
    return {name:p?.id || '',source:source(p),connected:!!p,ready,
      calibrated:!!p && !!this.bindings && this.bindings !== standard,
      armed:ready && this.armed}
  }

  clear() {
    // A held trigger or pause button must not re-activate across a restart.
    this.armed = false
    this.previous = 0
  }

  read() {
    const p = this._current(this._pads())
    if (this.ui || !this.bindings || !hasSignal(p)) {
      this.clear()
      return blank()
    }
    const value = sample(p, this.bindings, this.dead)
    let pressed = 0
    for (let i = 0; i < this.actions.length; i++)
      if (amount(p, this.bindings[i+5], this.dead) >= .5) pressed |= 1 << i
    const rising = pressed & ~this.previous
    this.previous = pressed
    if (!this.armed) {
      this.armed = !value.throttle && !value.brake
      return blank()
    }
    for (let i = 0; i < this.actions.length; i++) if (rising & (1 << i)) this.actions[i]?.()
    return this.armed ? value : blank()
  }

  panel(div) {
    this.unmount()
    div.innerHTML = `<section class="pad-ui">
      <label>Пульт или геймпад<select aria-label="Пульт или геймпад"></select></label>
      <p class="pad-note" role="status"></p>
      <div class="pad-work"></div>
      <details class="pad-signals" hidden>
        <summary>Сигналы пульта</summary>
        <div class="pad-axes"></div><div class="pad-buttons"></div>
      </details>
      <div class="pad-usb">
        <button type="button" class="pad-hid">Подключить USB HID</button>
        <details><summary>Пульт не виден?</summary>
          <ol>
            <li>Возьмите кабель с передачей данных. На пульте выберите USB Joystick или Simulator.</li>
            <li>Покрутите руль и нажмите кнопку. Если пульт появился в списке, выберите его.</li>
            <li>Список пуст? В Chrome или Edge на компьютере нажмите «Подключить USB HID» и выберите джойстик.</li>
          </ol>
          <p>Пульт с разъёмом только для зарядки не передаёт команды по USB. Для него нужен совместимый адаптер.</p>
        </details>
      </div>
      <p class="pad-warning" role="status"></p>
    </section>`
    this.ui = div.querySelector('.pad-ui')
    const root = this.ui, select = root.querySelector('select')
    const hid = root.querySelector('.pad-hid')
    const warning = root.querySelector('.pad-warning')
    select.onchange = () => this._select(this._pads()[select.value])
    hid.disabled = !navigator.hid?.requestDevice
    hid.onclick = async () => {
      if (this.hid.pad) {
        const selected = this.index === 98
        this.hid.close()
        if (selected) {
          this.preferred = undefined
          this._choose(null)
          this._save()
        }
      } else {
        hid.disabled = true
        const pad = await this.hid.open()
        if (root !== this.ui) return
        if (pad?.connected) this._select(pad)
        hid.disabled = false
      }
      this.list = null
    }
    const tick = () => {
      const pads = this._pads(), p = this._current(pads)
      const list = Array.from(pads).filter(d => d && d.connected !== false)
      const key = JSON.stringify([this.blocked, p?.index, p?.signal, p && pwmFault(p), this.waitingExternal, this.hid.message,
        list.map(d => [d.index,identity(d)])])
      if (key !== this.list) {
        this.list = key
        select.options.length = 0
        select.add(new Option(list.length ? 'Выключен' : 'Нет подключённых устройств', 'off'))
        for (const d of list) {
          const number = source(d) === 'gamepad' ? ' '+(d.index+1) : ''
          select.add(new Option(titles[source(d)]+number+' · '+d.id, d.index))
        }
        select.value = p?.index ?? 'off'
        select.disabled = !list.length
        hid.textContent = this.hid.pad ? 'Отключить USB HID' : 'Подключить USB HID'
        warning.textContent = this.hid.message || (!navigator.hid?.requestDevice && !p
          ? 'Здесь нет WebHID. Для прямого подключения откройте игру по HTTPS в Chrome или Edge на компьютере.' : '')
        const rawPanel = root.querySelector('.pad-signals')
        rawPanel.hidden = !hasSignal(p)
        if (!rawPanel.hidden) {
          rawPanel.open = !this.bindings || !!this.wizard
          rawPanel.querySelector('summary').textContent =
            'Сигналы пульта · осей '+p.axes.length+', кнопок '+p.buttons.length
          const axes = root.querySelector('.pad-axes')
          axes.innerHTML = Array.from(p.axes,(_,i) =>
            `<div><span>${i+1}</span><div class="pad-rail pad-signed"><i></i></div><output></output></div>`).join('')
        }
        this._show(p)
      }
      if (hasSignal(p)) this._refresh(p)
      this.frame = requestAnimationFrame(tick)
    }
    tick()
  }

  unmount() {
    if (this.ui) {
      if (this.hid.busy) this.hid.close()
      cancelAnimationFrame(this.frame)
      this.ui.remove()
      this.ui = this.wizard = this.list = null
    }
    this.clear()
  }

  _show(p, message) {
    const work = this.ui.querySelector('.pad-work')
    const note = this.ui.querySelector('.pad-note')
    work.innerHTML = ''
    if (!p) {
      note.textContent = this.waitingExternal ? 'Жду сигнал от приёмника…' : this.blocked
        ? 'Игра не видит пульт. Откройте сайт по HTTPS или на localhost и разрешите доступ к геймпадам.'
        : this.ui.querySelector('select').disabled
          ? 'Пульт уже включён? Попробуйте USB HID.'
          : 'Выберите пульт в списке, чтобы проверить сигналы.'
      return
    }
    if (!hasSignal(p)) {
      this.wizard = null
      note.textContent = pwmFault(p) === 'missing'
        ? 'Браузер скрыл контрольную кнопку № 32. Попробуйте подключить плату через USB HID.'
        : pwmFault(p) === 'lost'
          ? 'Плата подключена, но нет сигнала от приёмника. Проверьте пульт и каналы CH1 и CH2.'
          : 'Пульт подключён. Жду сигнал. Поверните руль и нажмите курок.'
      return
    }
    const w = this.wizard
    const setup = this.bindings && this.bindings !== standard
    note.textContent = message || (w ? 'После каждого движения верните управление в центр.'
      : setup ? 'Для этого устройства сохранена калибровка. Проверьте отклик.'
      : this.bindings ? 'Левый стик — руль, RT — газ, LT — задний ход, B — ремонт в боксах.'
      : 'Покрутите руль и нажмите курок. Индикаторы двигаются? Начните калибровку.')
    const button = (text,role='') => `<button type="button" class="pad-${role}">${text}</button>`
    if (w) {
      const index = w.rest ? w.bindings.length + 1 : 0
      work.innerHTML = `<div class="pad-step">
        <span>Шаг ${w.pitOnly ? (index ? 2 : 1) : index+1} из ${w.pitOnly ? 2 : steps.length}</span><strong>${steps[index]}</strong>
        <output aria-live="polite"></output>
      </div>
      <div class="pad-actions">
        ${button('Отмена','cancel')}
        ${index ? button('Назад','back') : ''}
        ${index >= 5 ? button('Пропустить','skip') : ''}
        ${button(index === labels.length ? 'Сохранить' : index ? 'Запомнить' : 'Запомнить центр','go')}
      </div>`
      if (index === 5) work.insertAdjacentHTML('beforeend',
        '<button type="button" class="pad-finish">Сохранить только руль и газ</button>')
      work.querySelector('.pad-cancel').onclick = () => {this.wizard = null; this._show(p)}
      const next = action => {
        const now = this._current(this._pads())
        if (!hasSignal(now) || this.wizard !== w) return
        if (action === 'back') {
          if (w.bindings.length && !w.pitOnly) w.bindings.pop()
          else w.rest = null
        } else if (action === 'finish') w.bindings.push(...Array(labels.length-w.bindings.length).fill(null))
        else if (!index) w.rest = snapshot(now)
        else w.bindings.push(action === 'skip' ? null : w.peak)
        w.peak = null
        if (w.bindings.length === labels.length) {
          this.profiles[this.key] = {bindings:w.bindings, dead:this.dead}
          this.preferred = this.key
          this._choose(now)
          this.ui.querySelector('.pad-signals').open = false
          this._show(now, this._save() ? 'Готово! Проверьте руль, газ и кнопки.' : 'Настройки действуют до закрытия страницы.')
        } else {
          this._show(now)
          this._refresh(now)
        }
      }
      if (index) work.querySelector('.pad-back').onclick = () => next('back')
      if (index >= 5) work.querySelector('.pad-skip').onclick = () => next('skip')
      if (index === 5) work.querySelector('.pad-finish').onclick = () => next('finish')
      work.querySelector('.pad-go').onclick = () => next('go')
      return
    }
    const meters = `<div class="pad-meters">${['Руль','Газ','Тормоз'].map((label,i) =>
      `<div><span>${label}</span><div class="pad-rail${i < 2 ? ' pad-signed' : ''}"><i></i></div><output>0%</output></div>`).join('')}</div>
      <label class="pad-dead">Мёртвая зона<input type="range" min="0" max="30" step="1" value="${Math.round(this.dead*100)}"><output>${Math.round(this.dead*100)}%</output></label>
      <div class="pad-bindings">${this.bindings ? labels.map((s,i) =>
        `<span>${s} <b>${describe(this.bindings[i])}</b></span>`).join('') : ''}</div>`
    work.innerHTML = `${this.bindings ? meters : ''}
      <div class="pad-actions">${setup ? button('Сбросить','clear') : ''}${this.bindings ? button('Кнопка боксов','pit') : ''}${button('Калибровка','go')}</div>`
    if (this.bindings) work.querySelector('input').oninput = e => {
      this.dead = e.target.value / 100
      work.querySelector('.pad-dead output').textContent = e.target.value + '%'
      this.profiles[this.key] = {...this.profiles[this.key], dead:this.dead}
      if (!this._save()) note.textContent = 'Настройки действуют до закрытия страницы.'
    }
    if (setup) work.querySelector('.pad-clear').onclick = () => {
      delete this.profiles[this.key]
      this._save()
      this._choose(p)
      this._show(p)
    }
    const calibrate = pitOnly => {
      this.wizard = {rest:null, pitOnly, bindings:pitOnly ? this.bindings.slice(0,-1) : []}
      this.ui.querySelector('.pad-signals').open = true
      this._show(p)
      this._refresh(p)
    }
    work.querySelector('.pad-go').onclick = () => calibrate(false)
    if (this.bindings) work.querySelector('.pad-pit').onclick = () => calibrate(true)
  }

  _refresh(p) {
    const w = this.wizard, ui = this.ui
    if (ui.querySelector('.pad-signals').open) {
      ui.querySelectorAll('.pad-axes > div').forEach((row,i) => meter(row,p.axes[i],true))
      const active = []
      p.buttons.forEach((b,i) => {
        if (b.value > .01) active.push((i+1)+' ('+Math.round(100*b.value)+'%)')
      })
      const txt = !p.buttons.length ? '' : active.length ? 'Нажаты · '+active.join(', ') : 'Кнопки отпущены'
      const buttons = ui.querySelector('.pad-buttons')
      if (buttons.textContent !== txt) buttons.textContent = txt
    }
    if (w) {
      const out = ui.querySelector('.pad-step output')
      const go = ui.querySelector('.pad-go')
      if (!w.rest) {
        if (!out.textContent) out.textContent = 'Это положение станет нейтральным.'
        return
      }
      // Latch the largest excursion so the child can let go to click Next.
      const index = w.bindings.length
      let best = MIN_TRAVEL, source
      for (const k in w.rest) {
        const change = Math.abs(raw(p,k) - w.rest[k])
        if (change > best) { best = change; source = k }
      }
      let warning = ''
      if (source) {
        const b = [source, w.rest[source], raw(p,source)]
        const taken = w.bindings.findIndex((v,i) => v && v[0] === source &&
          !(index < 4 && index % 2 && i === index-1 && (v[2]-v[1])*(b[2]-b[1]) < 0))
        if (taken >= 0) warning = 'Уже занято · ' + labels[taken]
        else if (!w.peak || best > Math.abs(w.peak[2]-w.peak[1])) w.peak = b
      }
      const b = w.peak
      const text = b ? nameOf(b[0]) + ' · ' + Math.round(100*b[1]) + '% → ' + Math.round(100*b[2]) + '%'
        : warning || 'Жду движения…'
      if (out.textContent !== text) out.textContent = text
      go.disabled = !b
      return
    }
    const v = this.bindings ? sample(p,this.bindings,this.dead) : blank()
    ui.querySelectorAll('.pad-meters > div').forEach((row, i) =>
      meter(row,[v.steer,v.throttle,v.brake][i], i < 2))
    ui.querySelectorAll('.pad-bindings span').forEach((el,i) =>
      el.classList.toggle('pad-active', amount(p,this.bindings[i],this.dead) > .1))
  }
}

function meter(row, v, signed) {
  const value = Math.round(v * 100)
  const bar = row.querySelector('i'), out = row.querySelector('output')
  if (out.textContent === value+'%') return
  bar.style.left = (signed ? 50 + Math.min(value,0)/2 : 0) + '%'
  bar.style.width = (signed ? Math.abs(value)/2 : value) + '%'
  out.textContent = value+'%'
}
