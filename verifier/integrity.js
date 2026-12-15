import { createPublicKey, verify } from 'node:crypto'
import { concat, getAddress, id, isHexString, keccak256, sha256, toBeHex, zeroPadValue } from 'ethers'

function check(ok) {
  if (!ok) throw new Error('Invalid package')
}
function fields(value, expected) {
  check(value && typeof value === 'object' && !Array.isArray(value))
  const keys = expected.split(' ')
  check(Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)))
}
function decode(value) {
  check(typeof value === 'string')
  const bytes = Buffer.from(value, 'base64url')
  check(bytes.toString('base64url') === value)
  return bytes
}
const hash = (...parts) => keccak256(concat(parts))
const word = n => toBeHex(n, 32)
const hex = value => isHexString(value, 32)

// Reconstruct the ordered Merkle path independently of the issuer implementation.
function membership(p, network, issuer, version, ref, digest) {
  fields(p, 'batch root size index siblings')
  let { size, index } = p
  check(hex(p.batch) && hex(p.root) && Number.isInteger(size) && size >= 1 && size <= 0xffffffff)
  check(Number.isInteger(index) && index >= 0 && index < size)
  check(Array.isArray(p.siblings) && p.siblings.length <= 32 && p.siblings.every(hex))
  const domain = hash(id('keiwallet:batch:v1'), word(network.chainId), zeroPadValue(network.address, 32),
    network.deploymentId, issuer, version, p.batch)
  let value = hash(domain, word(size), word(index), ref, digest)
  let next = 0
  while (size > 1) {
    if (index % 2 === 1) value = hash(p.siblings[next++], value)
    else if (index + 1 < size) value = hash(value, p.siblings[next++])
    index = Math.floor(index / 2)
    size = Math.ceil(size / 2)
  }
  check(next === p.siblings.length && value === p.root)
}

export function inspect(document) {
  fields(document, 'format credential signature issuer registry batch')
  check(document.format === 'keiwallet.credential.v1')
  const { credential: c, registry, issuer, batch } = document
  fields(registry, 'chainId address deploymentId')
  check(Number.isSafeInteger(registry.chainId) && typeof registry.address === 'string' &&
    getAddress(registry.address) === registry.address && hex(registry.deploymentId))
  fields(issuer, 'publicKey version')
  fields(c, 'id kind detail institutionId studentId studentName issuerName issueDate expirationDate holderPublicKey')
  const body = [c.id, c.institutionId, c.studentId, c.studentName, c.issuerName, c.issueDate, c.expirationDate]
  check(body.every(v => typeof v === 'string' && v.length > 0))
  for (const date of [c.issueDate, c.expirationDate]) check(new Date(date).toISOString().slice(0,10) === date)
  check(c.expirationDate > c.issueDate)
  check(c.holderPublicKey === null || (typeof c.holderPublicKey === 'string' && c.holderPublicKey.length > 0))
  check(['ENROLLMENT','DIPLOMA','ACHIEVEMENT','SCHOLARSHIP','INTERNSHIP','LANGUAGE'].includes(c.kind))
  const enrollment = c.kind === 'ENROLLMENT'
  check(enrollment ? c.detail === null : typeof c.detail === 'string' && c.detail.length > 0)
  const payload = !enrollment ? ['keiwallet:academic:v3', c.kind, c.detail, ...body, c.holderPublicKey]
    : c.holderPublicKey ? ['keiwallet:enrollment:v2', ...body, c.holderPublicKey] : ['keiwallet:enrollment:v1', ...body]
  const bytes = Buffer.from(JSON.stringify(payload))
  const signature = decode(document.signature)
  const der = decode(issuer.publicKey)
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' })
  check(key.asymmetricKeyType === 'ed25519' && sha256(der) === issuer.version && verify(null, bytes, key, signature))
  const digest = sha256(concat([bytes, signature]))
  const university = id('keiwallet:issuer:' + c.institutionId)
  const reference = id('keiwallet:credential:' + c.id)
  if (batch !== null) membership(batch, registry, university, issuer.version, reference, digest)
  return { university, reference, digest }
}
