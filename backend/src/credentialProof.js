import { verify } from 'node:crypto'
import { readIssuerPublicKey } from './issuerKeys.js'
import { credentialDigest, inspectRegistry } from './registry.js'

export function signedBytes(record) {
  const fields = [record.id, record.institutionId, record.studentId,
    record.studentName, record.issuerName, record.issueDate, record.expirationDate]
  if ((record.kind ?? 'ENROLLMENT') !== 'ENROLLMENT' || record.detail != null) {
    return Buffer.from(JSON.stringify(['keiwallet:academic:v3', record.kind, record.detail, ...fields, record.holderPublicKey]))
  }
  return Buffer.from(JSON.stringify(record.holderPublicKey
    ? ['keiwallet:enrollment:v2', ...fields, record.holderPublicKey]
    : ['keiwallet:enrollment:v1', ...fields]))
}

export const digestOf = (record) => credentialDigest(signedBytes(record), record.signature)

export function credentialStatus(record, now = new Date()) {
  if (record.revokedAt) return 'REVOKED'
  if (record.revokeRequestedAt || (record.chainRequired && !record.anchorTx)) return 'PENDING'
  return record.expirationDate <= now.toISOString().slice(0, 10) ? 'EXPIRED' : 'ACTIVE'
}

export function view(record, now) {
  return {
    kind: record.kind, detail: record.detail,
    id: record.id, studentName: record.studentName, issuerName: record.issuerName,
    issueDate: record.issueDate, expirationDate: record.expirationDate, status: credentialStatus(record, now),
    holderBound: Boolean(record.holderPublicKey), chainRequired: record.chainRequired,
    ...(record.merkleProof && { batch: { root: record.merkleProof.root, size: record.merkleProof.size,
      index: record.merkleProof.index } }),
  }
}

export async function assessCredential(record, walletControl = null) {
  let signatureValid = null
  const trustedKey = record.institution.issuerPublicKey
  if (trustedKey) {
    try {
      const key = readIssuerPublicKey(trustedKey)
      signatureValid = key.asymmetricKeyType === 'ed25519'
        && verify(null, signedBytes(record), key, Buffer.from(record.signature, 'base64url'))
    } catch { signatureValid = false }
  }
  const chain = await inspectRegistry(record, digestOf(record))
  const issuerApproved = record.chainRequired ? chain.issuerApproved : Boolean(trustedKey)
  const status = chain.revoked ? 'REVOKED' : credentialStatus(record)
  const checks = {
    issuerApproved, signatureValid, registryMatched: chain.matched,
    credentialActive: status === 'ACTIVE', walletControl,
  }
  let result
  if (!trustedKey || issuerApproved === false) result = 'UNTRUSTED'
  else if (!signatureValid) result = 'INVALID'
  else if (status === 'REVOKED') result = 'REVOKED'
  else if (record.chainRequired && chain.matched === null) result = 'REGISTRY_UNAVAILABLE'
  else if (status === 'PENDING') result = 'PENDING'
  else if (record.chainRequired && !chain.matched) result = 'INVALID'
  else result = status === 'ACTIVE' ? 'VERIFIED' : status
  return {
    result, checks, evidence: chain.evidence,
    credential: signatureValid ? { ...view(record), status, issuerCountryCode: record.institution.countryCode } : null,
  }
}
