import { createHash, randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
import { readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const host = '127.0.0.1'
const port = Number(process.env.TRANSIT_PORT ?? 4300)
const api = process.env.KEIWALLET_API_URL || 'http://127.0.0.1:4000'
const key = process.env.KEIWALLET_PARTNER_KEY
if (!/^kw_live_[\w-]{43}$/.test(key)) throw new Error('Configure a generated Campus Transit partner key.')
const driverKey = process.env.TRANSIT_DRIVER_KEY || randomBytes(32).toString('hex')
const codeLifetime = 30000
const duration = 30 * 86400000
const price = 15000
const store = new DatabaseSync(process.env.TRANSIT_DB || fileURLToPath(new URL('./riders.sqlite', import.meta.url)))
store.exec(`CREATE TABLE IF NOT EXISTS riders (
  id TEXT PRIMARY KEY, viewer TEXT, approval TEXT, pass TEXT UNIQUE, expires INTEGER
)`)
const find = store.prepare('SELECT * FROM riders WHERE id=?')
const link = store.prepare('UPDATE riders SET viewer=?, approval=? WHERE id=? AND viewer IS ?')
const activate = store.prepare(`UPDATE riders SET pass=?, expires=?
  WHERE id=? AND viewer=? AND (expires IS NULL OR expires<=?)`)

// All tabs for a rider share the current code until it expires or is scanned.
store.exec(`CREATE TABLE IF NOT EXISTS boarding (
  rider TEXT PRIMARY KEY REFERENCES riders(id), pass TEXT NOT NULL, viewer TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE, deadline INTEGER NOT NULL
)`)
const issue = store.prepare(`INSERT INTO boarding (rider, pass, viewer, code, deadline)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(rider) DO UPDATE SET pass=excluded.pass, viewer=excluded.viewer,
    code=excluded.code, deadline=excluded.deadline
  WHERE boarding.deadline<=? OR boarding.pass<>excluded.pass OR boarding.viewer<>excluded.viewer`)
const currentCode = store.prepare('SELECT code, deadline FROM boarding WHERE rider=?')
const lookup = store.prepare(`SELECT b.viewer FROM boarding b JOIN riders r ON r.id=b.rider
  WHERE b.code=? AND b.deadline>? AND r.expires>? AND r.pass=b.pass AND r.viewer=b.viewer`)
const consume = store.prepare(`DELETE FROM boarding WHERE code=? AND deadline>? AND EXISTS (
  SELECT 1 FROM riders r WHERE r.id=boarding.rider AND r.pass=boarding.pass
  AND r.viewer=boarding.viewer AND r.expires>?)`)

async function boardingCode(user, now) {
  const deadline = Math.min(user.expires, now + codeLifetime)
  issue.run(user.id, user.pass, user.viewer, randomBytes(24).toString('base64url'), deadline, now)
  const current = currentCode.get(user.id)
  const qr = await QRCode.toDataURL(current.code, { margin: 4, width: 264 })
  return { ...current, qr }
}

async function scan(req, res) {
  if (req.headers.authorization !== 'Bearer ' + driverKey) {
    return res.writeHead(403).end(JSON.stringify({ error: 'Open the current private driver link.' }))
  }
  const code = req.headers['x-boarding-code']
  const now = Date.now()
  const entry = /^[A-Za-z0-9_-]{32}$/.test(code) && lookup.get(code, now, now)
  const decline = () => res.writeHead(409).end(JSON.stringify({ error: 'Invalid, expired or already scanned. Ask for the current QR.' }))
  if (!entry) return decline()
  const status = await partner('status', { viewerToken: entry.viewer })
  if (status.state !== 'STUDENT') {
    return res.writeHead(409).end(JSON.stringify({ error: 'Student eligibility could not be confirmed.' }))
  }
  // Recheck validity after the remote call and admit only the first concurrent scan.
  const checked = Date.now()
  if (!consume.run(code, checked, checked).changes) return decline()
  res.end(JSON.stringify({ admitted: true, checkedAt: new Date(checked).toISOString() }))
}

function rider(req, res) {
  const token = /(?:^|; *)transit_rider=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
  const digest = value => createHash('sha256').update(value).digest('hex')
  const existing = token && find.get(digest(token))
  const session = existing ? token : randomBytes(32).toString('hex')
  const id = digest(session)
  if (!existing) store.prepare('INSERT INTO riders(id) VALUES (?)').run(id)
  res.setHeader('Set-Cookie', 'transit_rider=' + session + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=5184000')
  return existing || find.get(id)
}

async function partner(path, data) {
  const response = await fetch(api + '/api/partners/' + path, {
    method: data ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!response.ok) throw new Error('Partner response ' + response.status)
  return response.json()
}

async function passState(user, action) {
  let status = user.viewer ? await partner('status', { viewerToken: user.viewer }) : { state: 'STANDARD' }
  if (action === '/verify' && status.state === 'STANDARD') {
    const challenge = await partner('requests', {})
    link.run(challenge.viewerToken, challenge.approvalUrl, user.id, user.viewer)
    user = find.get(user.id)
    status = await partner('status', { viewerToken: user.viewer })
  }
  if (status.state === 'WAITING') return { state: 'WAITING', approvalUrl: user.approval }
  const now = Date.now()
  if (status.state !== 'STUDENT') {
    return { state: user.expires > now ? 'PAUSED' : 'STANDARD', reason: status.reason }
  }
  if (action === '/activate') {
    activate.run(randomBytes(8).toString('hex').toUpperCase(), now + duration, user.id, user.viewer, now)
  }
  const current = find.get(user.id)
  if (current.viewer !== user.viewer) throw new Error('Rider connection changed')
  const checkedAt = new Date(now).toISOString()
  if (current.expires > now) {
    return { state: 'ACTIVE', boarding: await boardingCode(current, now), price, pass: current.pass, expiresAt: new Date(current.expires).toISOString(), checkedAt }
  }
  return { state: 'ELIGIBLE', price, checkedAt }
}

const assets = new Map([
  ['/qr-camera.js', ['../../frontend/public/qr-camera.js', 'text/javascript']],
  ['/suite.css', ['../../frontend/public/suite.css', 'text/css']],
  ['/', ['public/index.html', 'text/html']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/style.css', ['public/style.css', 'text/css']],
  ['/driver', ['public/driver.html', 'text/html']],
  ['/driver.js', ['public/driver.js', 'text/javascript']],
  ['/jsQR.js', ['node_modules/jsqr/dist/jsQR.js', 'text/javascript']],
])
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const authority = host + ':' + server.address().port
  if (req.headers.host !== authority) return res.writeHead(403).end()
  res.setHeader('Content-Type', 'application/json')
  try {
    if (req.method === 'GET' && assets.has(req.url)) {
      const [file, type] = assets.get(req.url)
      const contents = await readFile(new URL(file, import.meta.url))
      res.setHeader('Content-Type', type + '; charset=utf-8')
      return res.end(contents)
    }
    if (req.method === 'GET' && req.url === '/ready') return res.end(JSON.stringify(await partner('ready')))
    if (req.method !== 'POST' || !['/pass', '/verify', '/activate', '/scan'].includes(req.url)) return res.writeHead(404).end()
    if (req.headers.origin !== 'http://' + authority) return res.writeHead(403).end()
    if (req.url === '/scan') return await scan(req, res)
    const result = await passState(rider(req, res), req.url)
    res.writeHead(req.url === '/activate' && result.state !== 'ACTIVE' ? 409 : 200).end(JSON.stringify(result))
  } catch (error) {
    console.error('Transit check failed:', error.message)
    res.writeHead(503).end(JSON.stringify({ error: 'Enrollment check unavailable. Try again shortly.' }))
  }
})
server.listen(port, host, async () => {
  const origin = 'http://' + host + ':' + server.address().port
  if (!process.env.TRANSIT_DRIVER_KEY) {
    await writeFile(new URL('./.env.driver-link', import.meta.url), origin + '/driver#' + driverKey + '\n', { mode: 0o600 })
  }
  console.log('Campus Transit: ' + origin)
})
