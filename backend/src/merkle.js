import { concat, getAddress, id, isHexString, keccak256, toBeHex, zeroPadValue } from 'ethers'

// Static ABI words, identical to CredentialRegistry.batchDomain and verifyInclusion.
// Key hash serves as the immutable version of the issuer's Ed25519 public key.
const word = n => toBeHex(n, 32)
const hash = (...words) => keccak256(concat(words))
const bytes32 = value => isHexString(value, 32)
export const batchRef = jobId => id('keiwallet:batch:' + jobId)

export function batchDomain({ chainId, address, deploymentId, issuer, keyHash, batch }) {
  if (![deploymentId, issuer, keyHash, batch].every(bytes32)) throw new Error('Invalid batch domain.')
  return hash(id('keiwallet:batch:v1'), word(chainId), zeroPadValue(getAddress(address), 32),
    deploymentId, issuer, keyHash, batch)
}

export function leafHash(domain, size, index, { reference, digest }) {
  if (![domain, reference, digest].every(bytes32)) throw new Error('Invalid Merkle leaf.')
  return hash(domain, word(size), word(index), reference, digest)
}

export function buildTree(domain, members) {
  const size = members.length
  if (!size || new Set(members.map(m => m.reference.toLowerCase())).size !== size) {
    throw new Error('A batch requires distinct credentials.')
  }
  let nodes = members.map((member, i) => leafHash(domain, size, i, member))
  const layers = []
  while (nodes.length > 1) {
    layers.push(nodes)
    const parents = []
    for (let i = 0; i < nodes.length; i += 2) {
      parents.push(i + 1 < nodes.length ? hash(nodes[i], nodes[i + 1]) : nodes[i])
    }
    nodes = parents
  }
  const root = nodes[0]
  return members.map((_, index) => {
    let i = index
    const siblings = []
    for (const layer of layers) {
      if (layer[i ^ 1]) siblings.push(layer[i ^ 1])
      i = Math.floor(i / 2)
    }
    return { root, size, index, siblings }
  })
}

export function verifyPath(domain, member, { root, size, index, siblings }) {
  if (!Number.isInteger(size) || size < 1 || size > 0xffffffff ||
    !Number.isInteger(index) || index < 0 || index >= size ||
    !Array.isArray(siblings) || siblings.length > 32 || !siblings.every(bytes32)) return false
  let node = leafHash(domain, size, index, member)
  let cursor = 0
  while (size > 1) {
    if (index % 2 || index + 1 < size) {
      if (cursor >= siblings.length) return false
      const sibling = siblings[cursor++]
      node = index % 2 ? hash(sibling, node) : hash(node, sibling)
    }
    size = Math.ceil(size / 2)
    index = Math.floor(index / 2)
  }
  return cursor === siblings.length && node === root
}

// This checks membership only. The caller must obtain the expected root independently.
export function verifyDownload(proof, expectedRoot) {
  try {
    if (proof.version !== 1 || !bytes32(expectedRoot) || proof.root !== expectedRoot) return false
    const domain = batchDomain(proof)
    return verifyPath(domain, proof, proof) && leafHash(domain, proof.size, proof.index, proof) === proof.leaf
  } catch { return false }
}
