// Read-only WebHID fallback for conventional USB sticks, gamepads and RC wheels.
// The browser supplies a parsed HID descriptor. Report IDs are separate from event.data.
const filters = [
  {usagePage:1, usage:4}, {usagePage:1, usage:5}, {usagePage:1, usage:8},
  {usagePage:2, usage:2}
]
const suitable = c => filters.some(f => f.usagePage === c.usagePage && f.usage === c.usage)
const hex = n => n.toString(16).padStart(4,'0')
const unsupported = () => new Error('Не нашёл две оси руля и газа. Выберите на пульте режим USB Joystick или используйте адаптер.')

// Only our ESP32-S3 firmware reserves the high button bit for invalid PWM.
// Some OS mappings can truncate or rearrange the buttons of a generic pad.
export const isPWM = p => /\bVirage RC PWM\b/i.test(p?.id)
export function pwmFault(p) {
  if (!isPWM(p)) return ''
  const marker = p.buttons[31]
  if (!marker) return 'missing'
  return marker.pressed || marker.value >= .5 ? 'lost' : ''
}

function usageAt(item, i) {
  // The high 16 bits of each WebHID usage are the usage page.
  if (item.isRange) return Math.min(item.usageMaximum, item.usageMinimum + i)
  const list = item.usages
  return list?.[Math.min(i,list.length - 1)] || 0
}

function compile(report) {
  let offset = 0
  const fields = []
  for (const item of report.items) {
    const {reportSize:bits, reportCount:count, logicalMinimum:min, logicalMaximum:max} = item
    if (!Number.isInteger(bits) || bits <= 0 || !Number.isInteger(count) || count < 1 ||
        count > 4096 || bits * count + offset > 65536) throw unsupported()
    if (!item.isConstant && !item.isArray && item.isAbsolute !== false && bits <= 32) {
      for (let n = 0; n < count; n++) {
        const usage = usageAt(item,n), page = usage >>> 16, code = usage & 0xffff
        const axis = (page === 1 && code >= 0x30 && code <= 0x38) ||
          (page === 2 && [0xba,0xbb,0xc4,0xc5,0xc6,0xc8].includes(code))
        const button = page === 9 && code > 0
        if (!axis && !button) continue
        if (!Number.isInteger(min) || !Number.isInteger(max) || max <= min) continue
        fields.push({axis, bits, min, max, offset:offset + n*bits})
      }
    }
    // Include constant padding and unsupported fields in the cursor.
    offset += bits * count
  }
  return {fields, bytes:Math.ceil(offset / 8)}
}

// WebHID puts each input item in every ancestor's report. Decode only the
// outermost report for an ID. A child may repeat just its own slice at offset 0.
export function hidLayout(collections) {
  const reports = new Map()
  const collect = (c, ancestors = new Set()) => {
    const inherited = new Set(ancestors)
    for (const report of c.inputReports || []) {
      const id = report.reportId ?? 0
      if (ancestors.has(id)) continue
      inherited.add(id)
      const layout = compile(report)
      if (!layout.fields.length) continue
      if (reports.has(id) && JSON.stringify(reports.get(id)) !== JSON.stringify(layout)) throw unsupported()
      reports.set(id,layout)
    }
    for (const child of c.children || []) collect(child,inherited)
  }
  for (const c of collections) if (suitable(c)) collect(c)
  let axes = 0, buttons = 0
  for (const report of reports.values()) {
    for (const f of report.fields) f.index = f.axis ? axes++ : buttons++
    report.axes = report.fields.some(f => f.axis)
  }
  if (axes < 2 || axes > 32 || buttons > 128) throw unsupported()
  return {reports, axes, buttons}
}

// Little-endian, including signed, non-byte-aligned 10-, 11- and 12-bit channels.
function fieldValue(data, field) {
  const {offset,bits,min,max} = field
  const start = offset >> 3, shift = offset & 7
  let value = 0
  for (let i = Math.ceil((shift + bits)/8)-1; i >= 0; i--) value = value*256 + data.getUint8(start+i)
  value = Math.floor(value / (2 ** shift)) % (2 ** bits)
  if (min < 0 && value >= 2 ** (bits-1)) value -= 2 ** bits
  if (value < min || value > max) return NaN
  return (value-min) / (max-min)
}

export class HIDStick {
  constructor(onLoss = () => {}) {
    this.pad = null
    this.onLoss = onLoss
    this.ticket = 0
    this.disconnect = e => {
      if (e.device === this.device) this.close('Пульт отсоединён. Подключите кабель и выберите USB HID ещё раз.')
    }
    this.input = e => {
      if (!this.pad || e.device !== this.device) return
      const report = this.layout.reports.get(e.reportId)
      if (!report) return
      if (e.data.byteLength < report.bytes) return this._badPacket()
      for (const f of report.fields) {
        const v = fieldValue(e.data,f)
        if (!Number.isFinite(v)) return this._badPacket()
        if (f.axis) this.pad.axes[f.index] = 2*v-1
        else this.pad.buttons[f.index].value = v
      }
      this.waiting.delete(e.reportId)
      this.pad.signal = this.waiting.size === 0
      if (pwmFault(this.pad)) this.onLoss()
      if (this.pad.signal) this.message = ''
    }
  }

  _badPacket() {
    this.onLoss()
    this.message = 'Нет корректных данных USB HID. Проверьте режим пульта.'
    this.pad.signal = false
    this.pad.axes.fill(0)
    for (const b of this.pad.buttons) b.value = 0
    this.waiting = new Set([...this.layout.reports].filter(([,r]) => r.axes).map(([id]) => id))
  }

  async open() {
    if (this.pad || this.busy) return
    const ticket = ++this.ticket
    this.busy = true
    this.message = ''
    try {
      const devices = await navigator.hid.requestDevice({filters})
      if (ticket !== this.ticket || !devices.length) return
      const d = devices.find(d => d.collections.some(suitable))
      if (!d) throw unsupported()
      const layout = hidLayout(d.collections)
      if (d.opened) throw new Error('Пульт уже занят. Закройте другие окна тренажёра.')
      await d.open()
      if (ticket !== this.ticket) {
        await d.close()
        return
      }
      this.device = d
      this.layout = layout
      const id = hex(d.vendorId) + ':' + hex(d.productId)
      this.pad = {
        id:(d.productName || 'Пульт')+' · '+id, mapping:'hid', index:98,
        connected:true, signal:false, axes:Array(layout.axes).fill(0),
        buttons:Array.from({length:layout.buttons},()=>({value:0}))
      }
      this.waiting = new Set([...layout.reports].filter(([,r]) => r.axes).map(([id]) => id))
      navigator.hid.addEventListener('disconnect',this.disconnect)
      d.addEventListener('inputreport',this.input)
      return this.pad
    } catch (e) {
      if (ticket === this.ticket && e.name !== 'NotFoundError') {
        this.message = e.name === 'Error' ? e.message :
          'Не удалось открыть USB HID. Проверьте разрешение браузера и закройте другие программы, использующие пульт.'
      }
    } finally {
      if (ticket === this.ticket) this.busy = false
    }
  }

  matches(id) {
    const d = this.device
    if (!d) return false
    const pair = id.match(/Vendor:\s*([a-f\d]{4})\s+Product:\s*([a-f\d]{4})/i) ||
      id.match(/^([a-f\d]{4})[-:]([a-f\d]{4})/i)
    if (pair) return parseInt(pair[1],16) === d.vendorId && parseInt(pair[2],16) === d.productId
    return d.productName && id.trim().toLowerCase() === d.productName.trim().toLowerCase()
  }

  close(message = '') {
    ++this.ticket
    this.busy = false
    this.message = message
    const d = this.device
    if (!d) return
    this.onLoss()
    this.pad.connected = false
    this.pad = this.device = null
    d.removeEventListener('inputreport',this.input)
    navigator.hid.removeEventListener('disconnect',this.disconnect)
    if (d.opened) d.close().catch(()=>{})
  }
}
