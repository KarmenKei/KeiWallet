// Run on the trusted operator's machine. The verifier never reads the wallet's deployment files.
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
const { keccak256, Contract, JsonRpcProvider } = createRequire(new URL('../backend/package.json', import.meta.url))('ethers')
const profile = process.argv[2] || 'governance'
const directory = { governance: 'council', consortium: 'network', hardhat: null }[profile]
if (directory === undefined || typeof directory === 'function') throw new Error('Choose governance, consortium or hardhat.')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const path = 'blockchain/.consortium/' + directory
const manifest = read(directory ? path + '/deployment.json' : 'blockchain/.deployment.json')
const { address, id: deploymentId, blockNumber } = manifest
let trust
if (directory) {
  const { chainId, validators } = read(path + '/network.json')
  if (manifest.chainId !== chainId || chainId !== (profile === 'governance' ? 64178 : 64177)) throw new Error('Deployment mismatch.')
  trust = { chainId, validators, genesis: manifest.genesisHash, codeHash: manifest.codeHash, ports: [18545,18546,18547,18548] }
} else {
  const port = Number(process.env.KEIWALLET_CHAIN_PORT || 8545)
  const provider = new JsonRpcProvider('http://127.0.0.1:' + port, 31337, { staticNetwork: true })
  try {
    const contract = new Contract(address, manifest.abi, provider)
    if (Number(await provider.send('eth_chainId', [])) !== 31337 || await contract.deploymentId() !== deploymentId) {
      throw new Error('Start the trusted Hardhat demo first.')
    }
    trust = { chainId: 31337, genesis: (await provider.getBlock(0)).hash,
      codeHash: keccak256(await provider.getCode(address)), ports: [port] }
  } finally { provider.destroy() }
}
const file = 'verifier/trust.json'
writeFileSync(file + '.tmp', JSON.stringify({ ...trust, address, deploymentId, blockNumber }, null, 2))
renameSync(file + '.tmp', file)
console.log('Pinned', profile, trust.chainId, address, 'in', file)
