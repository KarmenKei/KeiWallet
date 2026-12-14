import { syncBatch } from './batches.js'
import { db } from './db.js'
import { digestOf } from './credentialProof.js'
import { synchronizeRegistry } from './registry.js'

export const historyFields = { student: { select: { studentNumber: true } } }

export async function syncCredential(id, institutionId) {
  const pending = await db.credential.findFirst({ where: { id, institutionId, anchorTx: null },
    select: { batchJobId: true } })
  if (pending?.batchJobId) await syncBatch(pending.batchJobId, institutionId)
  return db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw`SELECT "id" FROM "Credential" WHERE "id" = ${id} AND "institutionId" = ${institutionId} FOR UPDATE`
    if (!locked) return null
    const record = await tx.credential.findUniqueOrThrow({ where: { id }, include: { institution: true, ...historyFields } })
    if (!record.chainRequired) return record
    const { anchor, revoke } = await synchronizeRegistry(record, digestOf(record))
    return tx.credential.update({
      where: { id },
      data: {
        anchorTx: anchor.hash, anchorBlock: anchor.block,
        ...(revoke && {
          revokedAt: record.revokedAt ?? record.revokeRequestedAt ?? new Date(),
          revokeRequestedAt: null, revocationTx: revoke.hash, revocationBlock: revoke.block,
        }),
      },
      include: historyFields,
    })
  }, { timeout: 30000 })
}

export async function requestRevocation(id, staff) {
  const where = { id, institutionId: staff.institutionId }
  return db.$transaction(async (tx) => {
    const record = await tx.credential.findFirst({ where, include: historyFields })
    if (!record || record.revokedAt || record.revokeRequestedAt) return record
    const now = new Date()
    await tx.credential.updateMany({
      where: { ...where, revokedAt: null, revokeRequestedAt: null },
      data: {
        ...(record.chainRequired ? { revokeRequestedAt: now } : { revokedAt: now }),
        revokedById: staff.id, revokedByName: staff.fullName,
      },
    })
    return tx.credential.findFirst({ where, include: historyFields })
  })
}
