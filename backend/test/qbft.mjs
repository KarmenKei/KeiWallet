import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { id } from 'ethers'

process.env.KEIWALLET_CHAIN_MODE = 'qbft'
const tmp = mkdtempSync(resolve('blockchain/.consortium/test-'))
process.env.KEIWALLET_CONSORTIUM_DIR = tmp + '/network'
const { nodes, account, campuses, config, health } = await import('../src/consortium.js')
const { start, stop, ready } = await import('../../blockchain/scripts/consortium.mjs')
const shutdown = () => Promise.all(nodes.map(stop))
const deploy = () => execFileSync(process.execPath, ['src/manageRegistry.js', 'deploy'], { cwd: 'backend', stdio: 'inherit' })
let success = false
try {
  execFileSync(process.execPath, ['blockchain/scripts/consortium.mjs', 'init'])
  nodes.forEach(start)
  await ready()
  deploy()
  const { checkedRegistry, issuerRef, issuerKeyHash, credentialRef, makeProofs, publishRoot,
    synchronizeRegistry, inspectRegistry, deployment } = await import('../src/registry.js')
  const contract = await checkedRegistry()
  const operator = account('operator', contract.runner)
  const saved = []
  for (const slug of campuses) {
    const institution = { id: slug, issuerPublicKey: Buffer.from(slug).toString('base64url') }
    await (await contract.connect(operator).approveIssuer(issuerRef(slug), config().accounts[slug],
      issuerKeyHash(institution.issuerPublicKey))).wait(1, 20000)
    const records = [0,1].map(i => ({ id: slug + i, institution, institutionId: slug, batchJobId: slug, chainRequired: true }))
    const paths = makeProofs(slug, institution, records.map(r => ({ reference: credentialRef(r.id), digest: id(r.id) })))
    records.forEach((record, i) => { record.merkleProof = paths[i] })
    await publishRoot(institution, paths[0])
    saved.push(...records)
    console.log('Batch confirmed:', slug)
  }
  const inspect = record => inspectRegistry(record, id(record.id))
  const before = (await inspect(saved[0])).evidence.anchor
  await stop(1)
  const { revoke } = await synchronizeRegistry({ ...saved[0], revokeRequestedAt: new Date() }, id(saved[0].id))
  assert.ok(revoke.block > before.block)
  assert.equal((await inspect(saved[0])).revoked, true)
  assert.equal((await inspect(saved[1])).revoked, false)
  console.log('Three validators finalized revocation at', revoke.block)
  await stop(2)
  await delay(2500)
  const stalled = await health()
  assert.equal(stalled.ready, false)
  assert.equal((await inspect(saved[1])).matched, null)
  await delay(16000)
  const after = await health()
  for (const i of [2,3]) {
    assert.equal(after.reports[i].height, stalled.reports[i].height)
    assert.equal(after.reports[i].state, 'stale')
  }
  console.log('Two validators stalled at', after.reports[2].height)
  start(1)
  start(2)
  const recovered = await ready()
  assert.ok(recovered.height > revoke.block)
  console.log('Recovered quorum at', recovered.height)
  await shutdown()
  nodes.forEach(start)
  await ready()
  deploy()
  assert.equal((await checkedRegistry()).target, deployment.address)
  assert.deepEqual((await inspect(saved[0])).evidence.anchor, before)
  for (const [i, record] of saved.entries()) {
    const result = await inspect(record)
    assert.ok(result.matched && result.issuerApproved)
    assert.equal(result.revoked, i === 0)
  }
  assert.equal((await health(id('wrong genesis'))).ready, false)
  console.log('Restart verified all eight proofs, original anchor and individual revocation.')
  success = true
} finally {
  await shutdown()
  if (success) rmSync(tmp, { recursive: true })
  else console.error('Diagnostic files:', tmp)
}
