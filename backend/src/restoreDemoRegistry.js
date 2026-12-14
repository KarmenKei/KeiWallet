import { restoreProofs, syncBatch } from './batches.js'
import { db } from './db.js'
import { syncCredential } from './credentialLifecycle.js'
import { checkedRegistry, credentialRef } from './registry.js'

try {
  const registry = await checkedRegistry()
  const records = await db.credential.findMany({ where: { institution: { slug: process.argv[2] ?? 'demo-university' }, chainRequired: true },
    select: { batchJobId: true, id: true, institutionId: true, revokedAt: true, revokeRequestedAt: true } })
  const restored = new Set()
  for (const record of records) {
    if (record.batchJobId) {
      if (!restored.has(record.batchJobId)) {
        await restoreProofs(record.batchJobId, record.institutionId)
        await syncBatch(record.batchJobId, record.institutionId)
        restored.add(record.batchJobId)
      }
      if (record.revokedAt || record.revokeRequestedAt) await syncCredential(record.id, record.institutionId)
      continue
    }
    const entry = await registry.credentials(credentialRef(record.id))
    if (BigInt(entry.digest) === 0n || ((record.revokedAt || record.revokeRequestedAt) && !entry.revoked)) {
      await syncCredential(record.id, record.institutionId)
    }
  }
} finally { await db.$disconnect() }
