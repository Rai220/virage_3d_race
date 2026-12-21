// Public entry point. No static files, credentials or client-submitted scores.
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {createRelay} from './relay.mjs'
import {createLeaderboard} from './leaderboard.mjs'

export async function createService({origins, dir, trustProxy = false}) {
  const board = createLeaderboard({dir})
  await board.ready
  if (dir) await board.probe()
  const handler = async (req, res) => {
    const origin = req.headers.origin
    res.setHeader('Vary', 'Origin')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const reply = (code, data) => {
      if (data) res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.writeHead(code).end(data && JSON.stringify(data))
    }
    if (origin && !origins.includes(origin)) return reply(403)
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
    if (req.method !== 'GET') return reply(405)
    if (req.url === '/health') return reply(200, {ok:true})
    if (!req.url.startsWith('/api/records?') || req.url.length > 200) return reply(404)
    const q = new URLSearchParams(req.url.slice(req.url.indexOf('?')+1))
    try {
      const rows = await board.read({track:q.get('track'),scale:Number(q.get('scale')),model:q.get('model')})
      return rows ? reply(200, rows) : reply(400)
    } catch {
      console.error('Leaderboard unavailable')
      return reply(503)
    }
  }
  const server = createRelay({publicMode:true, handler, origins, board, trustProxy})
  return {server,board}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const origins = (process.env.ORIGINS || '').split(',').filter(Boolean)
  const dir = process.env.RECORDS_DIR
  if (!dir || !origins.length) throw Error('Set RECORDS_DIR and ORIGINS')
  const {server,board} = await createService({origins,dir,trustProxy:process.env.TRUST_PROXY === '1'})
  server.listen(Number(process.env.PORT || 8080), process.env.HOST || '0.0.0.0', () => {
    console.log('Ready on port', server.address().port)
  })
  async function stop() {
    server.close()
    try { await board.flush(); process.exit(0) }
    catch { console.error('Unable to flush scores on shutdown'); process.exit(1) }
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
