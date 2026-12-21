// Only the published game talks to the public service. Local copies can point
// at their own service here without sharing rooms or scores with the club.
export const onlineBase = location.protocol === 'https:' &&
  ['krestnikov.org', 'rai220.github.io'].includes(location.hostname)
  ? 'https://virage-3d.containerapps.ru' : ''
export const onlineSocket = onlineBase && onlineBase.replace(/^http/, 'ws') + '/ws'

export function invitation() {
  return onlineSocket && /^#room=(\d{6})$/.exec(location.hash)?.[1]
}

export function createRecords(element, format) {
  const get = sel => element.querySelector(sel)
  const body = get('tbody'), status = get('.rank-note')
  const tabs = [...element.querySelectorAll('[data-period]')]
  const refresh = get('.rank-refresh')
  let key, period = 'all', result, controller, last = 0
  function draw() {
    for (const tab of tabs) tab.setAttribute('aria-pressed', tab.dataset.period === period)
    body.replaceChildren()
    get('.rank-scroll').scrollTop = 0
    if (!result) return
    const rows = result[period]
    status.textContent = rows.length ? '' : 'Пока нет рекордов. Проедьте первый чистый круг в интернете!'
    for (const [i, row] of rows.slice(0, 10).entries()) {
      const tr = body.insertRow()
      tr.insertCell().textContent = i + 1
      tr.insertCell().textContent = row.name
      tr.insertCell().textContent = format(row.ms / 1000)
    }
  }
  for (const tab of tabs) tab.onclick = () => { period = tab.dataset.period; draw() }
  async function fetchRanks() {
    if (!onlineBase || !key) return
    controller?.abort()
    const current = controller = new AbortController()
    const timer = setTimeout(() => current.abort(), 18000)
    refresh.disabled = true
    status.textContent = 'Загружаем рекорды…'
    try {
      const response = await fetch(onlineBase + '/api/records?' + key, {
        signal: current.signal, referrerPolicy:'no-referrer', credentials:'omit',
        redirect:'error', cache:'no-store'
      })
      if (!response.ok) throw Error()
      const data = await response.json()
      if (controller !== current) return
      if (!['all','week','month'].every(k => Array.isArray(data[k]) &&
        data[k].every(r => r && typeof r.name === 'string' && Number.isFinite(r.ms)))) throw Error()
      result = data
      last = Date.now()
      draw()
    } catch {
      if (controller === current) status.textContent = result
        ? 'Не удалось обновить. Показаны прошлые результаты.'
        : 'Нет связи с таблицей. Нажмите ↻, чтобы повторить.'
    } finally {
      clearTimeout(timer)
      if (controller === current) { controller = null; refresh.disabled = false }
    }
  }
  refresh.onclick = fetchRanks
  return {
    update(active, track, model) {
      if (!active || !onlineBase) {
        element.hidden = true
        controller?.abort()
        controller = key = null
        return
      }
      element.hidden = false
      const query = new URLSearchParams({track:track.id,scale:track.scale,model}).toString()
      if (key === query && (controller || Date.now() - last < 30000)) return
      key = query
      result = null
      get('.rank-track').textContent = ['Круг',track.name,track.scale === 1 ? '' : Math.round(track.scale*100)+'%',
        model === 'wltoys' ? 'WLtoys' : 'LDRC'].filter(Boolean).join(' · ')
      draw()
      fetchRanks()
    },
    stale() { controller?.abort(); controller = null; last = 0 }
  }
}
