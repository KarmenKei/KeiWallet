import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { network } from 'hardhat'
import { batchDomain, leafHash } from '../../backend/src/merkle.js'

const { BrowserProvider, Contract, ContractFactory, ZeroAddress, ZeroHash, id } =
  createRequire(new URL('../../backend/package.json', import.meta.url))('ethers')
const artifact = name => JSON.parse(readFileSync('artifacts/contracts/UniversityCouncil.sol/' + name + '.json'))
const chain = await network.create()
const provider = new BrowserProvider(chain.provider, undefined, { cacheTimeout: -1 })
try {
  const [a,b,c,d,issuer,second,third,outsider] = await Promise.all(Array.from({ length: 8 }, (_, i) => provider.getSigner(i)))
  const deploymentId = id('test council')
  const factory = new ContractFactory(artifact('UniversityCouncil').abi, artifact('UniversityCouncil').bytecode, outsider)
  const council = await factory.deploy(deploymentId, [a.address,b.address,c.address,d.address])
  await council.waitForDeployment()
  const registry = new Contract(await council.registry(), artifact('GovernedRegistry').abi, issuer)
  assert.equal(await registry.operator(), council.target)
  const ref = id('university'), keyHash = id('document key')
  const expiry = (await provider.getBlock('latest')).timestamp + 3600
  const send = async tx => (await tx).wait()
  async function propose(action, signer = ZeroAddress, value = ZeroHash, deadline = expiry) {
    const receipt = await send(council.connect(a).propose(action, ref, signer, value, deadline))
    return receipt.logs.find(log => log.fragment?.name === 'Proposed').args.proposal
  }
  async function finish(proposal) {
    await send(council.connect(b).approve(proposal))
    await send(council.connect(c).approve(proposal))
    assert.equal((await council.proposals(proposal)).executed, true)
  }
  await assert.rejects(registry.connect(outsider).approveIssuer.staticCall(ref, issuer.address, keyHash))
  await assert.rejects(council.propose.staticCall(0, ref, issuer.address, keyHash, expiry))
  const admission = await propose(0, issuer.address, keyHash)
  await assert.rejects(council.connect(a).approve.staticCall(admission))
  await assert.rejects(council.approve.staticCall(admission))
  await send(council.connect(b).approve(admission))
  assert.equal((await registry.issuers(ref)).active, false)
  await send(council.connect(c).approve(admission))
  assert.equal((await registry.issuers(ref)).active, true)
  await assert.rejects(council.connect(d).approve.staticCall(admission))
  console.log('Admission, threshold, operator bypass, unauthorized votes, duplicates and replay passed')

  const batch = id('batch'), reference = id('credential'), digest = id('digest')
  const domain = batchDomain({ chainId: 31337, address: registry.target, deploymentId, issuer: ref, keyHash, batch })
  const root = leafHash(domain, 1, 0, { reference, digest })
  await send(registry.anchorBatch(ref, batch, root, 1))
  const inclusion = () => registry.verifyInclusion(ref, batch, reference, digest, 0, [])
  assert.equal(await inclusion(), true)
  const stale = await propose(1)
  await finish(await propose(3, second.address))
  await assert.rejects(council.connect(b).approve.staticCall(stale))
  await assert.rejects(registry.anchorBatch.staticCall(ref, id('unauthorized'), root, 1))
  assert.equal(await inclusion(), true)
  const single = id('single')
  await send(registry.connect(second).anchor(ref, single, digest))
  await finish(await propose(4, third.address))
  assert.equal(await registry.compromisedSigner(second.address), true)
  assert.equal((await registry.issuers(ref)).active, false)
  await assert.rejects(registry.connect(third).anchor.staticCall(ref, id('during review'), digest))
  await finish(await propose(5, ZeroAddress, reference))
  await finish(await propose(5, ZeroAddress, single))
  assert.equal(await registry.batchRevoked(ref, reference), true)
  assert.equal((await registry.credentials(single)).revoked, true)
  await finish(await propose(2))
  assert.equal(await inclusion(), true)
  await assert.rejects(registry.connect(second).anchor.staticCall(ref, id('retired'), digest))
  await send(registry.connect(third).anchor(ref, id('new'), digest))
  await finish(await propose(1))
  assert.equal((await registry.issuers(ref)).active, false)
  const late = await propose(2, ZeroAddress, ZeroHash, (await provider.getBlock('latest')).timestamp + 10)
  await chain.provider.request({ method: 'evm_increaseTime', params: [20] })
  await chain.provider.request({ method: 'evm_mine', params: [] })
  await assert.rejects(council.connect(b).approve.staticCall(late))
  console.log('Rotation, historical proof, compromise, suspension, emergency revocations, reinstatement, stale votes and expiry passed')
} finally {
  provider.destroy()
  await chain.close()
}
