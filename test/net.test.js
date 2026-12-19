import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {createNet} from '../net.js'
import {createRelay} from '../relay.mjs'

async function eventually(check) {
  const deadline = Date.now() + 3000
  while (!check()) {
    assert.ok(Date.now() < deadline, 'Timeout: ' + check.toString())
    await wait(5)
  }
}

async function setup(t) {
  const relay = createRelay().listen(0, '127.0.0.1')
  await once(relay, 'listening')
  t.after(() => relay.close())
  return '127.0.0.1:' + relay.address().port
}

function client(t) {
  const messages = [], joined = [], left = [], closed = []
  const net = createNet({
    onMessage: (id, data) => messages.push({id, data}),
    onJoin: id => joined.push(id),
    onLeave: id => left.push(id),
    onClose: reason => closed.push(reason)
  })
  t.after(() => net.close())
  return {net, messages, joined, left, closed}
}

for (const kind of ['ws', 'local']) {
  test(kind + ' · six pilots, input isolation, snapshots, personal messages and disconnect', async t => {
    const url = kind === 'ws' ? 'ws://' + await setup(t) + '/ws' : undefined
    const host = client(t)
    const code = await host.net.host(kind, url)
    assert.match(code, /^\d{6}$/)
    const guests = Array.from({length: 5}, () => client(t))
    host.net.setLocked(true)
    await assert.rejects(guests[0].net.join(kind, code, url), /Заезд/)
    host.net.setLocked(false)
    for (const guest of guests) {
      const id = await guest.net.join(kind, code, url)
      assert.equal(guest.net.id, id)
      assert.deepEqual(guest.net.peers, ['host'])
      assert.deepEqual(guest.joined, ['host'])
    }
    await eventually(() => host.joined.length === 5)
    assert.equal(new Set(host.net.peers).size, 5)
    const extra = client(t)
    await assert.rejects(extra.net.join(kind, code, url), /шесть/)
    const input = {steer: -0.25, throttle: 0.5}
    guests[2].net.send(input)
    await eventually(() => host.messages.length === 1)
    assert.deepEqual(host.messages[0], {id: guests[2].net.id, data: input})
    const snapshot = {cars: Array.from({length: 6}, (_, i) => ({name: 'Машина ' + i, x: 0.123, z: 4.82, laps: []}))}
    host.net.send({color: 'green'}, guests[0].net.id)
    host.net.send(snapshot)
    await eventually(() => guests.every(g => g.messages.some(m => m.data.cars)))
    assert.deepEqual(guests[0].messages[0], {id: 'host', data: {color: 'green'}})
    for (const g of guests.slice(1)) assert.deepEqual(g.messages, [{id: 'host', data: snapshot}])
    const leftId = guests[0].net.id
    guests[0].net.close()
    await eventually(() => host.left.length === 1)
    assert.deepEqual(host.left, [leftId])
    await extra.net.join(kind, code, url)
    host.net.close()
    await eventually(() => extra.closed.length === 1)
    assert.match(extra.closed[0], /Ведущий/)
    assert.equal(extra.net.id, '')
  })
}

test('ws · invalid code, unknown room, multiple rooms and cancellation', async t => {
  const url = 'ws://' + await setup(t)
  const [a,b,c,d] = Array.from({length: 4}, () => client(t))
  await assert.rejects(a.net.host('ws', 'bad-url'), /адрес сервера/)
  await assert.rejects(a.net.join('ws', '<code>', url), /шесть цифр/)
  await assert.rejects(a.net.join('ws', '123456', url), /не найдена/)
  const pending = a.net.join('local', '123456')
  a.net.close()
  await assert.rejects(pending, /отменено/)
  const codeA = await a.net.host('ws', url)
  const codeB = await b.net.host('ws', url)
  assert.notEqual(codeA, codeB)
  await c.net.join('ws', codeA, url)
  await d.net.join('ws', codeB, url)
  await eventually(() => a.joined.length && b.joined.length)
  for (let i = 0; i < 40; i++) a.net.send({tick: i})
  await eventually(() => c.messages.length === 40)
  assert.deepEqual(c.messages.map(m => m.data.tick), Array.from({length: 40}, (_, i) => i))
  assert.deepEqual(d.messages, [])
  assert.equal(a.net.send('x'.repeat(32768)), false)
  assert.equal(a.net.send('я'.repeat(16384)), false)
})

test('relay · only game assets, no secrets or Node sources', async t => {
  const url = 'http://' + await setup(t)
  const ok = await fetch(url + '/net.js?v=1')
  assert.equal(ok.status, 200)
  assert.match(await ok.text(), /export function createNet/)
  for (const path of ['/', '/lobby.js', '/lobby.css', '/assets/v.svg']) {
    assert.equal((await fetch(url + path, {method:'HEAD'})).status, 200)
  }
  for (const path of ['/relay.mjs', '/.git/config', '/test/net.test.js', '/%2Egit/config', '/NETWORK.md', '/.env']) {
    assert.equal((await fetch(url + path)).status, 404)
  }
})
