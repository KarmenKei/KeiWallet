import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const children = new Set()
const mobileMode = process.argv.includes('--mobile')
let dashboard
let mobile
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  mobile?.close()
  dashboard?.close()
  for (const child of children) child.kill('SIGTERM')
  process.exitCode = code
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

function start(dir, executable, args, env, persistent = false) {
  if (stopping) throw new Error('Startup interrupted.')
  const child = spawn(executable, args, { cwd: resolve(root, dir), env, stdio: 'inherit' })
  children.add(child)
  child.on('exit', () => {
    children.delete(child)
    if (persistent && !stopping) {
      console.error(dir + ' service stopped. Check the output above.')
      stop(1)
    }
  })
  return child
}
async function run(dir, exe, args, env) {
  const child = start(dir, exe, args, env)
  const [code] = await once(child, 'exit')
  if (code !== 0) throw new Error(dir + ' setup failed during ' + args.join(' '))
}
async function ready(probe) {
  try { return await probe() } catch { return false }
}
async function serve(dir, args, env, probe) {
  if (await ready(probe)) return
  start(dir, process.execPath, args, env, true)
  for (let i = 0; i < 80 && !stopping; i++) {
    if (await ready(probe)) return
    await delay(250)
  }
  throw new Error('Could not start ' + dir + '. Check port availability and service output.')
}
const get = (url, options) => fetch(url, { signal: AbortSignal.timeout(1500), ...options })
try {
  const envPath = resolve(root, 'backend/.env')
  if (!existsSync(envPath)) throw new Error('Configure backend/.env using backend/.env.example and start PostgreSQL first.')
  const env = { ...process.env, ...parseEnv(await readFile(envPath, 'utf8')) }
  if (!env.CAMPUS_MUSIC_PARTNER_KEY) {
    env.CAMPUS_MUSIC_PARTNER_KEY = randomBytes(32).toString('hex')
    await appendFile(envPath, '\nCAMPUS_MUSIC_PARTNER_KEY=' + env.CAMPUS_MUSIC_PARTNER_KEY + '\n')
  }
  const { mobileAddress, startMobile } = await import('./mobile.mjs')
  const phoneWallet = mobileMode ? mobileAddress() : ''
  env.KEIWALLET_HEALTH_KEY = randomBytes(32).toString('hex')
  const api = 'http://127.0.0.1:' + (env.PORT || 4000)
  const music = 'http://127.0.0.1:' + (env.CAMPUS_MUSIC_PORT || 4200)
  env.KEIWALLET_API_URL = api
  env.KEIWALLET_PUBLIC_URL = 'http://localhost:5173'
  env.KEIWALLET_CHAIN_MODE = 'on'
  env.KEIWALLET_CHAIN_RPC = 'http://127.0.0.1:' + (env.KEIWALLET_CHAIN_PORT || 8545)
  for (const dir of ['backend','frontend','blockchain']) {
    if (!existsSync(resolve(root, dir, 'node_modules')) || (dir === 'frontend' && !existsSync(resolve(root, dir, 'node_modules/jsqr')))) await run(dir, 'npm', ['ci'], process.env)
  }
  if (mobileMode) await run('frontend', 'npm', ['run', 'build'], process.env)
  const { startDashboard } = await import('./dashboard.mjs')
  const transit = existsSync(resolve(root, 'partners/campus-transit/.env')) ? 'http://127.0.0.1:4300' : null
  const services = { api, music, transit }
  dashboard = await startDashboard(services, env.KEIWALLET_HEALTH_KEY, () => mobile)
  for (const task of ['db:generate','db:migrate','db:bootstrap']) await run('backend','npm',['run',task],env)
  if (!existsSync(resolve(root,'blockchain/artifacts/contracts/CredentialRegistry.sol/CredentialRegistry.json'))) {
    await run('blockchain','npm',['run','compile'],process.env)
  }
  await serve('blockchain',['scripts/local-node.mjs'],env,async () => {
    const res = await get(env.KEIWALLET_CHAIN_RPC, { method:'POST', body: JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]}) })
    return (await res.json()).result === '0x7a69'
  })
  await run('backend',process.execPath,['src/manageRegistry.js','deploy'],env)
  await run('backend',process.execPath,['src/manageRegistry.js','approve','demo-university','1'],env)
  await run('backend',process.execPath,['src/restoreDemoRegistry.js'],env)
  await serve('backend',['src/server.js'],env,async () => {
    const res = await get(api + '/api/partners/ready', { headers: { Authorization: 'Bearer ' + env.CAMPUS_MUSIC_PARTNER_KEY } })
    return res.ok && (await res.json()).ready
  })
  const rosterEnv = { ...env, KEIWALLET_ROSTER_FILE: env.KEIWALLET_ROSTER_FILE || 'examples/enrollment.csv',
    KEIWALLET_DEMO_OUTBOX: env.KEIWALLET_DEMO_OUTBOX || './.demo-outbox' }
  await run('backend',process.execPath,['src/syncRoster.js'],rosterEnv)
  start('backend',process.execPath,['src/syncRoster.js','--watch'],rosterEnv,true)
  await serve('frontend',['node_modules/vite/bin/vite.js','--host','localhost','--port','5173','--strictPort'],
    { ...process.env, VITE_PHONE_WALLET: phoneWallet, KEIWALLET_API_URL: api },async () => {
      const res = await get('http://localhost:5173/api/auth/session')
      return res.status === 401 && (await res.json()).error === 'Sign in to continue.'
    })
  await serve('frontend',['campus-music/server.mjs'],{ ...env, KEIWALLET_PHONE_URL: phoneWallet },async () => {
    const res = await get(music + '/ready')
    return res.ok && (await res.json()).ready
  })
  const transitEnv = resolve(root, 'partners/campus-transit/.env')
  if (existsSync(transitEnv)) {
    const transit = 'http://127.0.0.1:4300'
    if (!existsSync(resolve(root, 'partners/campus-transit/node_modules'))) {
      await run('partners/campus-transit', 'npm', ['ci'], process.env)
    }
    await serve('partners/campus-transit', ['--env-file=.env', 'server.mjs'],
      { KEIWALLET_API_URL: api, PATH: process.env.PATH }, async () => {
        const response = await get(transit + '/')
        return response.ok && (await response.text()).includes('Student bus pass · Campus Transit')
      })
    if (!await ready(async () => (await get(transit + '/ready')).ok)) {
      console.warn('Campus Transit could not authenticate. Check its key in Developers.')
    }
  } else {
    console.log('To configure Campus Transit, run npm run transit:setup while the demo is running, then restart.')
  }
  if (mobileMode) mobile = await startMobile(services)
  console.log('Health and phone pairing   http://127.0.0.1:4400')
  console.log('\nKeiMusic   ' + music + '\nKeiWallet      http://localhost:5173\nKeep this terminal open. Press Ctrl+C to stop services started here.')
} catch (error) {
  console.error(error.message)
  stop(1)
}
