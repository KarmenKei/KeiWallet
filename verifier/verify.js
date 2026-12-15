import { Interface, isHexString, keccak256, toQuantity } from 'ethers'
import { inspect } from './integrity.js'

const abi = new Interface([
  'function deploymentId() view returns(bytes32)',
  'function issuers(bytes32) view returns(address,bytes32,bool)',
  'function credentials(bytes32) view returns(bytes32,bytes32,bool)',
  'function batches(bytes32,bytes32) view returns(bytes32,uint32)',
  'function batchRevoked(bytes32,bytes32) view returns(bool)',
  'event IssuerApproval(bytes32 indexed issuer,address indexed signer,bytes32 keyHash,bool active)',
])
function requireState(ok) { if (!ok) throw new Error('Untrusted or unavailable chain') }

async function rpc(port, method, ...params) {
  const res = await fetch('http://127.0.0.1:' + port, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2500),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const { result } = await res.json()
  requireState(res.ok && result != null)
  return result
}

async function head(port, trust) {
  const [chain, genesis, latest] = await Promise.all([
    rpc(port, 'eth_chainId'), rpc(port, 'eth_getBlockByNumber', '0x0', false),
    rpc(port, 'eth_getBlockByNumber', 'latest', false),
  ])
  requireState(Number(chain) === trust.chainId && genesis.hash === trust.genesis && isHexString(genesis.hash, 32))
  if (trust.chainId !== 31337) {
    const active = await rpc(port, 'qbft_getValidatorsByBlockNumber', 'latest')
    requireState(active.length === 4 && active.every(v => trust.validators.includes(v)) && new Set(active).size === 4)
  }
  return { port, height: Number(latest.number) }
}

async function read(port, trust, height, doc, { university, reference, digest }) {
  const tag = toQuantity(height)
  const call = async (name, ...args) => {
    const data = abi.encodeFunctionData(name, args)
    const raw = await rpc(port, 'eth_call', { to: trust.address, data }, tag)
    return abi.decodeFunctionResult(name, raw)
  }
  const [block, code, [deployment], [,version,active], history] = await Promise.all([
    rpc(port, 'eth_getBlockByNumber', tag, false), rpc(port, 'eth_getCode', trust.address, tag),
    call('deploymentId'), call('issuers', university),
    rpc(port, 'eth_getLogs', { address: trust.address, fromBlock: toQuantity(trust.blockNumber),
      toBlock: tag, topics: abi.encodeFilterTopics('IssuerApproval', [university]) }),
  ])
  requireState(Number(block.number) === height && isHexString(block.hash, 32) &&
    keccak256(code) === trust.codeHash && deployment === trust.deploymentId)
  let matched, revoked
  if (doc.batch) {
    const [root, size] = await call('batches', university, doc.batch.batch)
    matched = root === doc.batch.root && size === BigInt(doc.batch.size)
    ;[revoked] = await call('batchRevoked', university, reference)
  } else {
    const [owner, anchored, withdrawn] = await call('credentials', reference)
    matched = owner === university && anchored === digest
    revoked = withdrawn
  }
  // These registries keep the document key fixed across transaction signer rotations.
  const authorized = version === doc.issuer.version && history.some(log => {
    const entry = abi.parseLog(log)
    return entry.args.keyHash === version && entry.args.active
  })
  const age = Date.now() / 1000 - Number(block.timestamp)
  requireState(trust.chainId === 31337 || (age >= -3 && age <= 15))
  return { hash: block.hash, height, authorized, matched, active, revoked }
}

async function consensus(trust, doc, proof) {
  const threshold = trust.chainId === 31337 ? 1 : 3
  const ports = [...new Set(trust.ports)]
  requireState(ports.length === (threshold === 1 ? 1 : 4) &&
    ports.every(n => Number.isInteger(n) && n > 0 && n < 65536))
  const reports = (await Promise.all(ports.map(port => head(port, trust).catch(() => null))))
    .filter(Boolean).sort((a,b) => b.height - a.height)
  const height = reports[threshold - 1]?.height
  requireState(height >= trust.blockNumber)
  const replies = await Promise.all(reports.filter(r => r.height >= height)
    .map(r => read(r.port, trust, height, doc, proof).catch(() => null)))
  const agreed = replies.find(r => r && replies.filter(other => JSON.stringify(other) === JSON.stringify(r)).length >= threshold)
  requireState(agreed)
  return agreed
}

export async function verifyDocument(document, trust) {
  let proof
  try { proof = inspect(document) }
  catch { return { result: 'INVALID', integrity: false } }
  const unknown = { result: 'STATUS_UNKNOWN', integrity: true }
  if (!trust) return unknown
  if (['chainId','address','deploymentId'].some(k => document.registry[k] !== trust[k])) {
    return { result: 'WRONG_DEPLOYMENT', integrity: true }
  }
  try {
    const state = await consensus(trust, document, proof)
    const today = new Date().toISOString().slice(0, 10)
    const c = document.credential
    const result = !state.matched || !state.authorized ? 'INVALID' : state.revoked ? 'REVOKED'
      : !state.active ? 'SUSPENDED' : c.expirationDate <= today ? 'EXPIRED'
      : c.issueDate > today ? 'NOT_YET_VALID' : 'VERIFIED'
    return { result, integrity: true, block: state.height, chainId: trust.chainId,
      ...(state.matched && state.authorized && { credential: c }) }
  } catch { return unknown }
}
