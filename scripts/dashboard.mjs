import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const QRCode = require('qrcode')
async function check(url, headers) {
  try {
    const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(3500) })
    if (!response.ok) return null
    if (response.headers.get('content-type')?.includes('application/json')) return await response.json()
    return (await response.text()).includes('KeiWallet')
  } catch { return null }
}

export async function startDashboard({ api, music, transit }, key, getMobile) {
  let pairing
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (req.headers.host !== '127.0.0.1:4400' || req.method !== 'GET') return res.writeHead(403).end()
    try {
      if (req.url === '/health') {
        const [ui, backend, concert, bus] = await Promise.all([
          check('http://localhost:5173'), check(api + '/api/demo-health', { Authorization: 'Bearer ' + key }),
          check(music + '/ready'), transit && check(transit + '/ready'),
        ])
        const rows = [
          ['KeiWallet', Boolean(ui), 'Frontend', 'http://localhost:5173'],
          ['Account API', Boolean(backend), 'Express'],
          ['Database', Boolean(backend?.database), 'PostgreSQL'],
          ['Credential registry', Boolean(backend?.registry), 'Hardhat'],
          ['KeiMusic', Boolean(concert?.ready), 'Partner authentication', music],
          ['Campus Transit', transit ? Boolean(bus?.ready) : null, 'Partner authentication', transit],
        ]
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ rows, mobile: Boolean(getMobile()) }))
      }
      if (req.url === '/pairing' && getMobile()) {
        if (!pairing) {
          const { links, fingerprint } = getMobile()
          const codes = await Promise.all(links.map(async ({ name, url }) => ({
            name, qr: await QRCode.toDataURL(url, { width: 280, margin: 4 }),
          })))
          pairing = JSON.stringify({ codes, fingerprint })
        }
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(pairing)
      }
      const files = {
        '/': ['dashboard/index.html', 'text/html'], '/dashboard.js': ['dashboard/dashboard.js', 'text/javascript'],
        '/style.css': ['dashboard/style.css', 'text/css'], '/suite.css': ['../frontend/public/suite.css', 'text/css'],
      }
      if (!Object.hasOwn(files, req.url)) return res.writeHead(404).end()
      const [file, type] = files[req.url]
      const contents = await readFile(new URL(file, import.meta.url))
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(contents)
    } catch { res.writeHead(500).end() }
  })
  server.listen(4400, '127.0.0.1')
  await once(server, 'listening')
  return server
}
