import { issuerKeyHash } from './registry.js'

// Explicit field list. Never serialize a Prisma record or the student's profile.
export function portableCredential(record, evidence) {
  const { id, kind, detail, institutionId, studentId, studentName, issuerName, issueDate,
    expirationDate, holderPublicKey, signature } = record
  const publicKey = record.institution.issuerPublicKey
  const proof = evidence.merkle
  return {
    format: 'keiwallet.credential.v1',
    credential: { id, kind, detail, institutionId, studentId, studentName, issuerName,
      issueDate, expirationDate, holderPublicKey },
    signature,
    issuer: { publicKey, version: issuerKeyHash(publicKey) },
    registry: { chainId: evidence.chainId, address: evidence.address, deploymentId: evidence.deploymentId },
    batch: proof ? { batch: proof.batch, root: proof.root, size: proof.size, index: proof.index, siblings: proof.siblings } : null,
  }
}
