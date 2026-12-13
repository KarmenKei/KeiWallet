import { execFileSync } from 'node:child_process'
import { randomBytes, X509Certificate } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { createServer } from 'node:https'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'

const directory = fileURLToPath(new URL('../.mobile-demo/', import.meta.url))
const file = name => directory + name
const load = name => readFile(file(name))
const privateIP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/

function address() {
  const options = Object.values(networkInterfaces()).flat()
    .filter(item => item.family === 'IPv4' && !item.internal && privateIP.test(item.address))
  const selected = process.env.KEIWALLET_LAN_IP || options[0]?.address
  if (!options.some(item => item.address === selected)) throw new Error('Connect to a private Wi-Fi network or set KEIWALLET_LAN_IP.')
  return selected
}

async function certificates(ip) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  try {
    const cert = new X509Certificate(await load('server.pem'))
    const ca = new X509Certificate(await load('KeiWallet-test.crt'))
    if (cert.checkIP(ip) && cert.verify(ca.publicKey) && Date.parse(cert.validTo) > Date.now() + 3600000) {
      return { key: await load('server.key'), cert: cert.toString(), fingerprint: ca.fingerprint256 }
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  const openssl = (...args) => execFileSync('openssl', args, { cwd: directory, stdio: ['ignore', 'ignore', 'pipe'] })
  const generate = name => openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', name + '.key')
  generate('ca')
  try {
    openssl('req', '-new', '-x509', '-key', 'ca.key', '-days', '7', '-sha256', '-subj', '/CN=KeiWallet Local Demo',
      '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-out', 'KeiWallet-test.crt')
    generate('server')
    openssl('req', '-new', '-key', 'server.key', '-subj', '/CN=' + ip, '-out', 'server.csr')
    await writeFile(file('extensions'), ['basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth', 'subjectAltName=IP:' + ip].join('\n'))
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'KeiWallet-test.crt', '-CAkey', 'ca.key',
      '-set_serial', '0x' + randomBytes(16).toString('hex'), '-days', '6', '-sha256', '-extfile', 'extensions', '-out', 'server.pem')
  } finally { await unlink(file('ca.key')) }
  const ca = new X509Certificate(await load('KeiWallet-test.crt'))
  return { key: await load('server.key'), cert: await load('server.pem'), fingerprint: ca.fingerprint256 }
}

const pairScript = `const [secret, route] = location.hash.slice(1).split('~')
history.replaceState(null, '', '/pair')
fetch('/pair', { method: 'POST', headers: { 'X-Pair': secret } }).then(res => {
  if (!res.ok) throw new Error()
  if (route && !/^(driver|door)#[a-f0-9]+$/.test(route)) throw new Error()
  location.replace('/' + (route || ''))
}).catch(() => { document.body.textContent = 'Pairing expired. Scan a new code from the Mac dashboard.' })`

function relay(req, res, target, cookieNames) {
  const headers = { origin: cookieNames.includes('keiwallet_session') ? 'http://localhost:5173' : target }
  for (const name of ['content-type', 'authorization', 'x-boarding-code', 'x-ticket-reference']) {
    if (req.headers[name]) headers[name] = req.headers[name]
  }
  headers.cookie = (req.headers.cookie || '').split(/; */).filter(item => cookieNames.includes(item.split('=')[0])).join('; ')
  const upstream = request(target, { method: req.method, path: req.url, headers }, result => {
    const responseHeaders = { ...result.headers }
    if (responseHeaders['set-cookie']) {
      responseHeaders['set-cookie'] = responseHeaders['set-cookie'].map(item => item + '; Secure')
    }
    res.writeHead(result.statusCode, responseHeaders)
    result.pipe(res)
  })
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502)
    res.end()
  })
  req.pipe(upstream)
}

export const mobileAddress = () => 'https://' + address() + ':8443'

export async function startMobile({ api, music, transit }) {
  const ip = address()
  const tls = await certificates(ip)
  const secret = randomBytes(32).toString('hex')
  const wallet = 'https://' + ip + ':8443'
  const links = []
  const services = [
    ['KeiWallet', 8443, api, ['keiwallet_session', 'kei_developer']],
    ['KeiMusic', 8444, music, ['campus_music']],
    ['Campus Transit', 8445, transit, ['transit_rider']],
  ]
  const servers = []
  try {
    for (const [name, port, target, cookies] of services) {
      if (!target) continue
      const origin = 'https://' + ip + ':' + port
      const pair = origin + '/pair#' + secret + '~'
      const server = createServer(tls, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('X-Frame-Options', 'DENY')
        if (req.headers.host !== ip + ':' + port || !['GET', 'POST'].includes(req.method)) return res.writeHead(403).end()
        if (req.method === 'POST' && req.headers.origin !== origin) return res.writeHead(403).end()
        if (req.url === '/pair' && req.method === 'POST') {
          if (req.headers['x-pair'] !== secret) return res.writeHead(403).end()
          res.setHeader('Set-Cookie', '__Host-demo=' + secret + '; Secure; HttpOnly; SameSite=Strict; Path=/')
          return res.writeHead(204).end()
        }
        if (req.url === '/pair') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          return res.end('<meta name="viewport" content="width=device-width"><body>Connecting…<script>' + pairScript + '</script>')
        }
        if (!(req.headers.cookie || '').split(/; */).includes('__Host-demo=' + secret)) {
          return res.writeHead(403).end('Scan a pairing QR from the Mac dashboard first.')
        }
        if (!req.url.startsWith('/') || req.url.startsWith('//')) return res.writeHead(400).end()
        if (port !== 8443) return relay(req, res, target, cookies)
        if (req.url.startsWith('/api/')) {
          if (req.url.startsWith('/api/partners/')) return res.writeHead(404).end()
          return relay(req, res, target, cookies)
        }
        const asset = req.url === '/' ? '/index.html' : req.url
        if (!/^\/(index\.html|assets\/[\w.-]+\.(css|js)|suite\.css)$/.test(asset)) return res.writeHead(404).end()
        try {
          const data = await readFile(new URL('../frontend/dist' + asset, import.meta.url))
          const type = asset.endsWith('.js') ? 'text/javascript' : asset.endsWith('.css') ? 'text/css' : 'text/html'
          res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(data)
        } catch { res.writeHead(404).end() }
      })
      server.listen(port, ip)
      await once(server, 'listening')
      servers.push(server)
      links.push({ name, url: pair })
      if (port === 8445) {
        const driver = await readFile(new URL('../partners/campus-transit/.env.driver-link', import.meta.url), 'utf8')
        links.push({ name: 'Driver scanner', url: pair + 'driver' + new URL(driver.trim()).hash })
      }
      if (port === 8444) {
        const door = await readFile(new URL('../backend/.demo-outbox/keimusic-door.txt', import.meta.url), 'utf8')
        links.push({ name: 'Concert door', url: pair + 'door' + new URL(door.trim()).hash })
      }
    }
  } catch (error) {
    for (const server of servers) server.close()
    throw error
  }
  return { wallet, links, fingerprint: tls.fingerprint, close: () => servers.forEach(server => server.close()) }
}
