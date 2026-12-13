import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'

// Uses the scanner dependencies installed by the configured Transit demo.
const require = createRequire(new URL('../partners/campus-transit/package.json', import.meta.url))
const jsQR = require('jsqr')
const { PNG } = require('pngjs')
const ca = readFileSync('.mobile-demo/KeiWallet-test.crt')
const dashboard = 'http://127.0.0.1:4400'

async function check(url, expected, headers = {}, method = 'GET') {
  const response = await new Promise((resolve, reject) => {
    const req = request(url, { headers, method, ca, signal: AbortSignal.timeout(5000) }, resolve)
    req.on('error', reject)
    req.end()
  })
  assert.equal(response.statusCode, expected, new URL(url).pathname)
  let body = ''
  for await (const chunk of response) body += chunk
  return { headers: response.headers, body }
}

const health = await (await fetch(dashboard + '/health')).json()
assert.ok(health.mobile, 'Start npm run demo:mobile first')
for (const [name, ready] of health.rows) assert.equal(ready, true, name + ' is unavailable')
const { codes } = await (await fetch(dashboard + '/pairing')).json()
assert.deepEqual(codes.map(item => item.name), ['KeiWallet', 'KeiMusic', 'Concert door', 'Campus Transit', 'Driver scanner'])
for (const { name, qr } of codes) {
  const image = PNG.sync.read(Buffer.from(qr.split(',')[1], 'base64'))
  const link = new URL(jsQR(image.data, image.width, image.height).data)
  const [secret, route] = link.hash.slice(1).split('~')
  const [path, key] = route.split('#')
  const origin = link.origin
  await check(origin, 403)
  await check(origin + '/pair', 403, { origin, 'X-Pair': 'invalid' }, 'POST')
  await check(origin + '/pair', 403, { origin: dashboard, 'X-Pair': secret }, 'POST')
  const auth = await check(origin + '/pair', 204, { origin, 'X-Pair': secret }, 'POST')
  const cookie = auth.headers['set-cookie'][0].split(';')[0]
  const page = await check(origin + '/' + path, 200, { cookie })
  await check(origin + '/suite.css', 200, { cookie })
  if (path) {
    for (const asset of ['/jsQR.js', '/qr-camera.js', '/' + path + '.js']) {
      await check(origin + asset, 200, { cookie })
    }
  }
  if (path === 'driver') {
    await check(origin + '/scan', 409, { cookie, origin, authorization: 'Bearer ' + key, 'X-Boarding-Code': 'invalid' }, 'POST')
  }
  if (path === 'door') {
    await check(origin + '/door/admit', 400, { cookie, origin, authorization: 'Bearer ' + key, 'X-Ticket-Reference': 'invalid' }, 'POST')
  }
  if (name === 'KeiWallet') {
    await check(origin + '/api/auth/session', 401, { cookie })
    await check(origin + '/api/auth/logout', 204, { cookie, origin, 'Content-Type': 'application/json' }, 'POST')
    for (const [, asset] of page.body.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
      await check(origin + asset, 200, { cookie })
    }
  }
  console.log(name, 'HTTPS and pairing passed')
}
