import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { isHexString, Wallet } from 'ethers'

export const qbft = process.env.KEIWALLET_CHAIN_MODE === 'qbft'
export const governed = qbft && process.env.KEIWALLET_GOVERNANCE === '1'
export const home = resolve(process.env.KEIWALLET_CONSORTIUM_DIR || fileURLToPath(new URL('../../blockchain/.consortium/' + (governed ? 'council' : 'network'), import.meta.url)))
export const chainId = governed ? 64178 : qbft ? 64177 : 31337
export const nodes = [1, 2, 3, 4]
export const campuses = ['demo-university', 'pinehaven-university', 'harusora-institute', 'yunhe-academy']
export const rotations = slug => Array.from({ length: 8 }, (_, i) => slug + '-rotation-' + (i + 1))
export const signers = campuses.flatMap(slug => governed ? [slug, ...rotations(slug)] : [slug])
export const identities = ['operator', ...signers, ...(governed ? campuses.map(slug => 'governor-' + slug) : [])]
export const rpc = n => 'http://127.0.0.1:' + (18544 + n)
export const config = () => JSON.parse(readFileSync(home + '/network.json', 'utf8'))

export function account(name, provider) {
  if (!identities.includes(name)) throw new Error('Unknown network signer.')
  const wallet = new Wallet(readFileSync(home + '/' + name + '.key', 'utf8').trim(), provider)
  if (wallet.address !== config().accounts[name]) throw new Error('Unexpected signer for ' + name)
  return wallet
}

async function call(n, method, params = []) {
  const response = await fetch(rpc(n), { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(1500) })
  const { result } = await response.json()
  if (result == null) throw new Error('RPC unavailable')
  return result
}

export async function health(expectedGenesis) {
  const validators = config().validators
  const reports = await Promise.all(nodes.map(async n => {
    try {
      const [id, genesis, head, active] = await Promise.all([
        call(n, 'eth_chainId'), call(n, 'eth_getBlockByNumber', ['0x0', false]),
        call(n, 'eth_getBlockByNumber', ['latest', false]), call(n, 'qbft_getValidatorsByBlockNumber', ['latest']),
      ])
      const height = Number(head.number)
      const age = Math.floor(Date.now() / 1000) - Number(head.timestamp)
      const valid = Number.isSafeInteger(height) && Number.isFinite(age) && isHexString(genesis.hash, 32) &&
        Number(id) === chainId && (!expectedGenesis || genesis.hash === expectedGenesis) &&
        active.length === validators.length && validators.every(v => active.includes(v))
      return { n, height, age, genesis: genesis.hash, state: !valid ? 'wrong network' :
        !height || age > 15 || age < -3 ? 'stale' : 'online' }
    } catch { return { n, state: 'offline' } }
  }))
  const fresh = reports.filter(r => r.state === 'online').sort((a,b) => b.height - a.height)
  // Compare the same finalized height, allowing for a block boundary between probes.
  const height = fresh[2]?.height
  const votes = new Map()
  if (height) await Promise.all(fresh.filter(r => r.height >= height).map(async r => {
    try {
      const block = await call(r.n, 'eth_getBlockByNumber', ['0x' + height.toString(16), false])
      if (Number(block.number) !== height || !isHexString(block.hash, 32)) throw new Error('Invalid consensus block.')
      const key = r.genesis + block.hash
      votes.set(key, [...(votes.get(key) || []), r])
    } catch { r.state = 'offline' }
  }))
  const agreeing = [...votes.values()].find(group => group.length >= 3)
  const leader = agreeing?.sort((a,b) => b.height - a.height)[0]
  return { reports, ready: Boolean(leader), node: leader?.n, genesis: leader?.genesis, height }
}
