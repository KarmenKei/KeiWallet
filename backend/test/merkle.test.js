import test from 'node:test'
import assert from 'node:assert/strict'
import { id } from 'ethers'
import { batchDomain, buildTree, leafHash, verifyPath, verifyDownload } from '../src/merkle.js'

const context = {
  version: 1, chainId: 31337, address: '0x' + '12'.repeat(20), deploymentId: id('deployment'),
  issuer: id('issuer'), keyHash: id('public key'), batch: id('job'),
}
const domain = batchDomain(context)
const members = Array.from({ length: 1000 }, (_, i) => ({ reference: id('credential-' + i), digest: id('signed-' + i) }))

test('all odd and even paths have an unambiguous position and length', () => {
  for (const size of [1, 2, 3, 5, 10, 25, 100, 1000]) {
    const input = members.slice(0, size)
    const proofs = buildTree(domain, input)
    assert.equal(new Set(proofs.map(p => p.root)).size, 1)
    for (const [index, proof] of proofs.entries()) {
      assert(verifyPath(domain, input[index], proof))
      assert(proof.siblings.length <= Math.ceil(Math.log2(size)))
    }
  }
  assert.throws(() => buildTree(domain, []))
  assert.throws(() => buildTree(domain, [members[0], members[0]]))
})

test('download validation binds the leaf to a separately supplied root and rejects altered fields', () => {
  const proof = buildTree(domain, members.slice(0, 10))[9]
  const pkg = { ...context, ...members[9], ...proof, leaf: leafHash(domain, 10, 9, members[9]) }
  assert(verifyDownload(pkg, proof.root))
  assert.equal(verifyDownload(pkg, id('wrong root')), false)
  for (const key of ['root', 'digest', 'reference', 'batch', 'issuer', 'keyHash', 'deploymentId', 'leaf']) {
    assert.equal(verifyDownload({ ...pkg, [key]: id('changed') }, proof.root), false)
  }
  for (const change of [
    { version: 0 }, { index: 0 }, { index: -1 }, { index: 10 }, { size: 12 }, { chainId: 1 },
    { address: 'bad' }, { siblings: [] }, { siblings: [...pkg.siblings, id('extra')] },
    { siblings: [id('wrong'), ...pkg.siblings.slice(1)] },
  ]) assert.equal(verifyDownload({ ...pkg, ...change }, proof.root), false)
})
