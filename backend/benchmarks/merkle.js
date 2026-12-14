import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { Interface, id } from 'ethers'
import { batchDomain, buildTree, verifyPath } from '../src/merkle.js'

const sizes = [1, 10, 100, 1000]
const rounds = 5
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const elapsed = start => Number((performance.now() - start).toFixed(3))

export async function benchmark(provider) {
  const artifact = JSON.parse(readFileSync('artifacts/contracts/CredentialRegistry.sol/CredentialRegistry.json'))
  const abi = new Interface(artifact.abi)
  const rpc = (method, ...params) => provider.request({ method, params })
  const [operator, from] = await rpc('eth_accounts')
  const chainId = Number(await rpc('eth_chainId'))
  const deploymentId = id('benchmark-deployment')
  const issuer = id('benchmark-university')
  const keyHash = id('benchmark-key')
  async function send(tx) {
    const hash = await rpc('eth_sendTransaction', { gas: '0x600000', ...tx })
    const receipt = await rpc('eth_getTransactionReceipt', hash)
    assert.equal(Number(receipt.status), 1)
    return receipt
  }
  const deployed = await send({ from: operator, data: artifact.bytecode + abi.encodeDeploy([deploymentId]).slice(2) })
  const address = deployed.contractAddress
  const write = async (method, args, signer = from) => Number((await send({
    from: signer, to: address, data: abi.encodeFunctionData(method, args),
  })).gasUsed)
  const approvalGas = await write('approveIssuer', [issuer, from, keyHash], operator)
  const results = []
  async function trial(size, round) {
    const batch = id('batch-' + size + '-' + round)
    const domain = batchDomain({ chainId, address, deploymentId, issuer, keyHash, batch })
    // Synthetic digests isolate registry costs from roster lookup and signing.
    const members = Array.from({ length: size }, (_, i) => ({
      reference: id(batch + '-ref-' + i), digest: id(batch + '-digest-' + i),
    }))
    const first = members[0]
    const individual = async () => {
      const start = performance.now()
      let gas = 0
      for (const { reference, digest } of members) gas += await write('anchor', [issuer, reference, digest])
      const ms = elapsed(start)
      return { tx: size, gas, ms, revokeGas: await write('revoke', [first.reference]) }
    }
    const grouped = async () => {
      const start = performance.now()
      const proofs = buildTree(domain, members)
      const treeMs = elapsed(start)
      const { root, index, siblings } = proofs[0]
      const gas = await write('anchorBatch', [issuer, batch, root, size])
      const ms = elapsed(start)
      const verifyStart = performance.now()
      for (const [i, proof] of proofs.entries()) assert(verifyPath(domain, members[i], proof))
      const verifyAllMs = elapsed(verifyStart)
      const args = [issuer, batch, first.reference, first.digest, index, siblings]
      const encoded = abi.encodeFunctionData('verifyInclusion', args)
      const response = await rpc('eth_call', { from, to: address, data: encoded }, 'latest')
      assert.equal(abi.decodeFunctionResult('verifyInclusion', response)[0], true)
      return { tx: 1, gas, ms, treeMs, verifyAllMs, maxSiblingBytes: siblings.length * 32,
        revokeGas: await write('revokeMember', args) }
    }
    // Revert to the same post-approval state before each alternative.
    async function measure(fn) {
      const snapshot = await rpc('evm_snapshot')
      const result = await fn()
      assert(await rpc('evm_revert', snapshot))
      return result
    }
    const row = { size, round }
    for (const fn of round % 2 ? [individual, grouped] : [grouped, individual]) row[fn.name] = await measure(fn)
    if (round) results.push(row)
  }
  await trial(10, 0)
  for (const size of sizes) {
    for (let round = 1; round <= rounds; round++) await trial(size, round)
    const rows = results.filter(r => r.size === size)
    const gas = method => median(rows.map(r => r[method].gas))
    console.log(size, 'credentials | median issuance gas', gas('individual'), '→', gas('grouped'),
      '| reduction', ((1 - gas('grouped') / gas('individual')) * 100).toFixed(2) + '%')
  }
  const report = { chainId, network: 'Hardhat EDR, isolated automining', node: process.version,
    deploymentGas: Number(deployed.gasUsed), approvalGas, rounds, results }
  writeFileSync('merkle-benchmark.json', JSON.stringify(report, null, 2) + '\n')
  console.log('Raw measurements written to blockchain/merkle-benchmark.json')
}
