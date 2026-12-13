import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { randomBytes, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { shows } from './public/shows.js'
import QRCode from 'qrcode'

const key = process.env.CAMPUS_MUSIC_PARTNER_KEY
if (!key || key.length < 32) throw new Error('Configure CAMPUS_MUSIC_PARTNER_KEY before starting the demo.')
const api = process.env.KEIWALLET_API_URL || 'http://127.0.0.1:4000'
const wallet = process.env.KEIWALLET_PUBLIC_URL || 'http://localhost:5173'
const port = Number(process.env.CAMPUS_MUSIC_PORT ?? 4200)
const host = '127.0.0.1'
const capacity = Number(process.env.CAMPUS_MUSIC_CAPACITY ?? 100)
if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('Concert capacity must be a positive integer.')
const doorKey = randomBytes(24).toString('hex')
const store = new DatabaseSync(process.env.CAMPUS_MUSIC_DB || fileURLToPath(new URL('../../backend/campus-music.sqlite', import.meta.url)))
store.exec("CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, viewer TEXT, link TEXT, state TEXT DEFAULT 'STANDARD')")
if (!store.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'confirmedAt')) {
  store.exec('ALTER TABLE accounts ADD COLUMN confirmedAt TEXT')
}
// Earlier reservations were all for opening night.
store.exec('BEGIN IMMEDIATE')
try {
  store.exec(`CREATE TABLE IF NOT EXISTS show_tickets (
    account_id TEXT NOT NULL REFERENCES accounts(id), show_date TEXT NOT NULL, reference TEXT NOT NULL UNIQUE,
    admission TEXT NOT NULL, price_mnt INTEGER NOT NULL, reserved_at TEXT NOT NULL,
    PRIMARY KEY (account_id, show_date)
  )`)
  if (store.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='concert_tickets'").get()) {
    store.prepare(`INSERT INTO show_tickets (account_id, show_date, reference, admission, price_mnt, reserved_at) SELECT account_id, ?, reference, admission, price_mnt, reserved_at
      FROM concert_tickets`).run(shows[0])
    store.exec('DROP TABLE concert_tickets')
  }
  if (!store.prepare('PRAGMA table_info(show_tickets)').all().some(column => column.name === 'used_at')) {
    store.exec('ALTER TABLE show_tickets ADD COLUMN used_at TEXT')
  }
  store.exec('CREATE INDEX IF NOT EXISTS tickets_by_date ON show_tickets(show_date)')
  store.exec('COMMIT')
} catch (error) {
  store.exec('ROLLBACK')
  throw error
}
const ticketFor = store.prepare('SELECT reference, used_at AS usedAt, show_date AS show, admission, price_mnt AS price, reserved_at AS reservedAt FROM show_tickets WHERE account_id=? AND show_date=?')
const bookedDates = store.prepare('SELECT show_date FROM show_tickets WHERE account_id=? ORDER BY show_date')
const doorLookup = store.prepare('SELECT show_date AS show, admission FROM show_tickets WHERE reference=?')
const reserve = store.prepare(`INSERT INTO show_tickets
  (account_id, show_date, reference, admission, price_mnt, reserved_at)
  SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM show_tickets WHERE show_date=?) < ?
  ON CONFLICT(account_id, show_date) DO NOTHING`)
const admit = store.prepare(`UPDATE show_tickets SET used_at=?
  WHERE reference=? AND show_date=? AND used_at IS NULL RETURNING admission, used_at AS usedAt`)
const myTickets = store.prepare(`SELECT show_date AS show, admission, price_mnt AS price, used_at AS usedAt
  FROM show_tickets WHERE account_id=? ORDER BY show_date`)
const counts = store.prepare('SELECT show_date, count(*) AS seats FROM show_tickets GROUP BY show_date')
function overview(id) {
  const remaining = Object.fromEntries(shows.map(date => [date, capacity]))
  for (const row of counts.all()) remaining[row.show_date] = Math.max(0, capacity - row.seats)
  return { capacity, remaining, tickets: myTickets.all(id) }
}
const find = store.prepare('SELECT * FROM accounts WHERE id = ?')
function account(req, res) {
  const cookie = /(?:^|; )campus_music=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
  const digest = value => createHash('sha256').update(value).digest('hex')
  const existing = cookie && find.get(digest(cookie))
  if (existing) return existing
  const token = randomBytes(32).toString('hex')
  store.prepare('INSERT INTO accounts (id) VALUES (?)').run(digest(token))
  res.setHeader('Set-Cookie', 'campus_music=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000')
  return find.get(digest(token))
}
async function partner(path, body) {
  const response = await fetch(new URL('/api/partners/' + path, api), {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error('Partner API returned ' + response.status)
  return response.json()
}
const files = {
  '/jsQR.js': ['../../node_modules/jsqr/dist/jsQR.js', 'text/javascript'],
  '/qr-camera.js': ['../../public/qr-camera.js', 'text/javascript'],
  '/suite.css': ['../../public/suite.css','text/css'], '/door': ['door.html','text/html'], '/door.js': ['door.js','text/javascript'], '/shows.js': ['shows.js','text/javascript'], '/acoustic.jpg': ['acoustic.jpg','image/jpeg'], '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/style.css': ['style.css','text/css'] }
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'")
  try {
    if (req.headers.host !== host + ':' + server.address().port) { res.writeHead(403).end(); return }
    if (req.method === 'GET' && req.url === '/ready') {
      const result = await fetch(new URL('/api/partners/ready', api), {
        headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(3000),
      })
      if (!result.ok) throw new Error('Partner unavailable')
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ ready: true }))
      return
    }
    if (req.method === 'GET' && Object.hasOwn(files, req.url)) {
      const [name,type] = files[req.url]
      res.setHeader('Content-Type', type.startsWith('text/') ? type + '; charset=utf-8' : type)
      res.end(await readFile(new URL('./public/' + name, import.meta.url)))
      return
    }
    const { pathname: path, searchParams } = new URL(req.url, 'http://localhost')
    if (req.method !== 'POST' || !['/overview','/door/admit','/door/lookup','/plan','/verify','/ticket','/reserve/student','/reserve/general'].includes(path)) { res.writeHead(404).end(); return }
    if (req.headers.origin !== 'http://' + host + ':' + server.address().port) { res.writeHead(403).end(); return }
    res.setHeader('Content-Type','application/json')
    if (path === '/door/lookup') {
      const ticket = doorLookup.get(searchParams.get('ref') || '')
      res.end(JSON.stringify({ ticket: ticket || null }))
      return
    }
    const show = searchParams.get('show') ?? shows[0]
    if (!shows.includes(show)) {
      res.writeHead(400).end(JSON.stringify({ error: 'This concert date is unavailable.' }))
      return
    }
    if (path === '/door/admit') {
      if (req.headers.authorization !== 'Bearer ' + doorKey) {
        res.writeHead(403).end(JSON.stringify({ error: 'Open the staff link from the current demo terminal.' }))
        return
      }
      const ref = req.headers['x-ticket-reference']
      if (!shows.includes(searchParams.get('show')) || !/^[A-F0-9]{16,32}$/.test(ref)) {
        res.writeHead(400).end(JSON.stringify({ error: 'Select the show and scan a valid reference.' }))
        return
      }
      const entry = admit.get(new Date().toISOString(), ref, show)
      if (entry) {
        res.end(JSON.stringify(entry))
        return
      }
      const ticket = doorLookup.get(ref)
      if (!ticket) res.writeHead(404).end(JSON.stringify({ error: 'Ticket not found.' }))
      else if (ticket.show !== show) res.writeHead(409).end(JSON.stringify({ error: 'Wrong show. Ticket is for ' + ticket.show + '.' }))
      else res.writeHead(409).end(JSON.stringify({ error: 'Already admitted. This ticket has been used.' }))
      return
    }
    let user = account(req, res)
    if (path === '/overview') {
      res.end(JSON.stringify(overview(user.id)))
      return
    }
    if (path === '/ticket' || path.startsWith('/reserve/')) {
      let ticket = ticketFor.get(user.id, show)
      if (!ticket && path !== '/ticket') {
        const student = path === '/reserve/student'
        if (student) {
          const eligibility = user.viewer && await partner('status', { viewerToken: user.viewer })
          if (eligibility?.state !== 'STUDENT') {
            res.writeHead(409).end(JSON.stringify({ error: 'Student eligibility could not be confirmed. Verify again or choose general admission.' }))
            return
          }
        }
        reserve.run(user.id, show, randomBytes(16).toString('hex').toUpperCase(), student ? 'Student' : 'General',
          student ? 10000 : 20000, new Date().toISOString(), show, capacity)
        ticket = ticketFor.get(user.id, show)
        if (!ticket) {
          res.writeHead(409).end(JSON.stringify({ error: 'Sold out', ...overview(user.id) }))
          return
        }
      }
      if (ticket && !ticket.usedAt) ticket.qr = await QRCode.toDataURL(ticket.reference, { width: 240, margin: 4 })
      const booked = bookedDates.all(user.id).map(row => row.show_date)
      res.end(JSON.stringify({ ticket, booked, ...overview(user.id) }))
      return
    }
    if (path === '/verify' && user.state !== 'WAITING') {
      const request = await partner('requests', {})
      const link = new URL('/#present/' + request.token, wallet).href
      store.prepare("UPDATE accounts SET viewer=?, link=?, state='WAITING' WHERE id=? AND viewer IS ? AND state=?")
        .run(request.viewerToken, link, user.id, user.viewer, user.state)
      user = find.get(user.id)
    }
    const status = user.viewer ? await partner('status', { viewerToken: user.viewer }) : { state: 'STANDARD' }
    const confirmedAt = status.state === 'STUDENT' ? new Date().toISOString() : user.confirmedAt
    if (user.viewer) {
      store.prepare('UPDATE accounts SET state=?, confirmedAt=? WHERE id=? AND viewer=?')
        .run(status.state, confirmedAt, user.id, user.viewer)
    }
    status.lastConfirmedAt = confirmedAt
    if (status.state === 'WAITING') {
      status.link = user.link
      const phone = process.env.KEIWALLET_PHONE_URL
      const qrLink = phone ? new URL('/' + new URL(user.link).hash, phone).href : user.link
      status.qr = await QRCode.toDataURL(qrLink, { width: 240 })
    }
    res.end(JSON.stringify(status))
  } catch (error) {
    console.error('KeiMusic request failed:', error.message)
    res.writeHead(503).end(JSON.stringify({ error: 'KeiMusic could not check KeiWallet. Try again.' }))
  }
}).listen(port, host, async () => {
  const origin = 'http://' + host + ':' + server.address().port
  console.log('KeiMusic: ' + origin)
  const staffLink = origin + '/door#' + doorKey
  console.error('KeiMusic staff entrance: ' + staffLink)
  if (port === 4200 && !process.env.CAMPUS_MUSIC_DB) {
    const outbox = new URL('../../backend/.demo-outbox/', import.meta.url)
    await mkdir(outbox, { recursive: true, mode: 0o700 })
    await writeFile(new URL('keimusic-door.txt', outbox), staffLink + '\n', { mode: 0o600 })
  }
})
