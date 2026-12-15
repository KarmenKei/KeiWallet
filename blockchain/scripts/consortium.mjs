import { mkdirSync, writeFileSync, existsSync, openSync, closeSync, renameSync } from 'node:fs'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { home, identities, chainId, nodes, health, config, qbft } from '../../backend/src/consortium.js'
const { Wallet, ZeroAddress, ZeroHash, encodeRlp, parseEther, toQuantity } = createRequire(new URL('../../backend/package.json', import.meta.url))('ethers')
if (!qbft) throw new Error('Use npm run consortium:init or consortium:start.')
const runtime = fileURLToPath(new URL('../.consortium/runtime/besu-25.10.0/bin/besu', import.meta.url))
const address = n => '172.29.64.' + (10 + n)
const port = n => 30310 + n

function flags(n, docker) {
  const data = docker ? '/data' : home + '/node' + n
  const host = docker ? '0.0.0.0' : '127.0.0.1'
  return ['--genesis-file=' + data + '/genesis.json', '--data-path=' + data,
    '--p2p-host=' + (docker ? address(n) : host), '--p2p-interface=' + host, '--p2p-port=' + port(n),
    '--discovery-enabled=false', '--static-nodes-file=' + data + (docker ? '/docker.json' : '/static-nodes.json'),
    '--rpc-http-enabled', '--rpc-http-host=' + host, '--rpc-http-port=' + (18544 + n),
    '--rpc-http-api=ETH,NET,WEB3,QBFT', '--host-allowlist=localhost,127.0.0.1', '--sync-mode=FULL', '--nat-method=NONE']
}
const java = '-Xms64m -Xmx256m -XX:ActiveProcessorCount=2 -XX:+UseSerialGC -XX:MaxDirectMemorySize=128m'
function init() {
  if (existsSync(home)) {
    if (config().chainId !== chainId) throw new Error('Wrong network directory.')
    return console.log('Keeping existing network at ' + home)
  }
  const tmp = home + '.initializing'
  const save = (path, value) => writeFileSync(tmp + '/' + path, typeof value === 'string' ? value : JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' })
  mkdirSync(tmp, { mode: 0o700, recursive: true })
  const accounts = {}, alloc = {}
  for (const name of identities) {
    const wallet = Wallet.createRandom()
    accounts[name] = wallet.address
    save(name + '.key', wallet.privateKey)
    alloc[wallet.address] = { balance: toQuantity(parseEther('10000')) }
  }
  const keys = nodes.map(() => Wallet.createRandom())
  const validators = keys.map(k => k.address.toLowerCase()).sort()
  const genesis = {
    config: { chainId, londonBlock: 0, shanghaiTime: 0,
      qbft: { blockperiodseconds: 2, epochlength: 30000, requesttimeoutseconds: 4 } },
    nonce: '0x0', timestamp: '0x0', gasLimit: '0x1c9c380', difficulty: '0x1', coinbase: ZeroAddress,
    mixHash: '0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365',
    extraData: encodeRlp([ZeroHash, validators, [], '0x', []]), alloc,
  }
  const services = {}
  for (const n of nodes) {
    const dir = 'node' + n
    mkdirSync(tmp + '/' + dir, { mode: 0o700 })
    save(dir + '/key', keys[n-1].privateKey.slice(2))
    save(dir + '/genesis.json', genesis)
    const peers = docker => nodes.filter(i => i !== n).map(i => 'enode://' + keys[i-1].signingKey.publicKey.slice(4) +
      '@' + (docker ? address(i) : '127.0.0.1') + ':' + port(i))
    save(dir + '/static-nodes.json', peers(false))
    save(dir + '/docker.json', peers(true))
    services[dir] = { image: 'hyperledger/besu:25.10.0', user: process.getuid() + ':' + process.getgid(),
      environment: { JAVA_OPTS: java }, volumes: ['./' + dir + ':/data'], command: flags(n,true),
      ports: ['127.0.0.1:' + (18544+n) + ':' + (18544+n)], networks: { validators: { ipv4_address: address(n) } } }
  }
  save('compose.json', { name: 'keiwallet-qbft', services, networks: { validators: { ipam: { config: [{ subnet: '172.29.64.0/24' }] } } } })
  save('network.json', { chainId, accounts, validators })
  renameSync(tmp, home)
  console.log('Created network at ' + home)
}

const children = new Map()
export function start(n) {
  if (children.has(n)) return
  const path = home + '/node' + n
  if (!existsSync(path + '/key')) throw new Error('Missing validator key. Restore node ' + n)
  const log = openSync(path + '/besu.log', 'a', 0o600)
  const child = spawn(process.env.BESU_BIN || (existsSync(runtime) ? runtime : 'besu'), flags(n,false),
    { detached: process.argv[2] === 'start', stdio: ['ignore', log, log], env: { PATH: process.env.PATH, HOME: process.env.HOME, JAVA_HOME: process.env.JAVA_HOME, JAVA_OPTS: java } })
  closeSync(log)
  children.set(n, child)
  child.on('error', err => console.error(err.message))
  child.on('close', () => {
    children.delete(n)
    if (!child.killed) console.error('Validator ' + n + ' exited. See ' + path + '/besu.log')
  })
}
export async function stop(n) {
  const child = children.get(n)
  if (child) {
    const closed = once(child, 'close')
    child.kill()
    await closed
  }
}
export async function ready() {
  for (let i = 0; i < 90; i++) {
    const status = await health()
    if (status.ready && status.reports.every(r => r.state === 'online')) return status
    if (children.size < 3) break
    await delay(1000)
  }
  throw new Error('Network did not converge. Check validator logs in ' + home)
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  if (command === 'init') init()
  else if (command === 'status') console.log(await health())
  else if (command === 'start') {
    init()
    let stopping = false
    const shutdown = () => {
      stopping = true
      return Promise.all(nodes.map(stop))
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown)
    try {
      nodes.forEach(start)
      console.log('Four validators online. Block', (await ready()).height)
    } catch (error) {
      if (!stopping) {
        await shutdown()
        throw error
      }
    }
  }
}
