import { readFileSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { home, campuses, qbft, governed, health } from '../backend/src/consortium.js'

if (!qbft) throw new Error('Use npm run consortium:setup or npm run demo:consortium.')
const settings = parseEnv(readFileSync('backend/.env', 'utf8'))
const url = new URL(process.env.KEIWALLET_CONSORTIUM_DB || settings.DATABASE_URL)
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Use a local PostgreSQL database.')
url.searchParams.set('schema', governed ? 'keiwallet_governance' : 'keiwallet_qbft')
const origin = 'http://localhost:5273'
const env = {
  ...process.env, ...settings, DATABASE_URL: url.href, KEIWALLET_CHAIN_MODE: 'qbft', PORT: '4100',
  KEIWALLET_CONSORTIUM_DIR: home, KEIWALLET_GOVERNANCE: governed ? '1' : '0', KEIWALLET_NETWORK_ACCOUNTS: home + '/accounts.json',
  KEIWALLET_SIGNING_KEY_FILE: '', KEIWALLET_ISSUER_KEY_DIRECTORY: home + '/documents',
  KEIWALLET_PUBLIC_URL: origin, KEIWALLET_APP_ORIGIN: origin, KEIWALLET_DEMO_OUTBOX: home + '/outbox',
  KEIWALLET_SMTP_URL: '', KEIWALLET_SMTP_FROM: '', KEIWALLET_ROSTER_FILE: 'examples/enrollment.csv',
}
const run = (...args) => execFileSync(process.execPath, args, { cwd: 'backend', env, stdio: 'inherit' })
if (!(await health()).ready) throw new Error('Start the four validators and wait for quorum first.')
if (process.argv[2] === 'setup') {
  execFileSync('npm', ['run', 'compile'], { cwd: 'blockchain', env: process.env, stdio: 'inherit' })
  run('node_modules/prisma/build/index.js', 'migrate', 'deploy')
  run('src/bootstrapAdmin.js')
  run('src/bootstrapNetwork.js')
  run('src/manageRegistry.js', 'deploy')
  if (!governed) campuses.forEach((slug, i) => run('src/manageRegistry.js', 'approve', slug, String(i + 1)))
  run('src/syncRoster.js')
} else {
  run('--input-type=module', '-e', "import {checkedRegistry} from './src/registry.js'; await checkedRegistry()")
  const api = spawn(process.execPath, ['src/server.js'], { cwd: 'backend', env, stdio: 'inherit' })
  const web = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5273', '--strictPort'],
    { cwd: 'frontend', env: { ...process.env, KEIWALLET_API_URL: 'http://127.0.0.1:4100' }, stdio: 'inherit' })
  const stop = () => { api.kill(); web.kill() }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
  for (const child of [api, web]) child.on('exit', code => { if (code) process.exitCode = code; stop() })
}
