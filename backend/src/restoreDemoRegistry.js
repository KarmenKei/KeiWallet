import { db } from './db.js'
import { syncCredential } from './credentialLifecycle.js'
import { checkedRegistry, credentialRef } from './registry.js'

try {
  const registry = await checkedRegistry()
  const records = await db.credential.findMany({ where: { institution: { slug: 'demo-university' }, chainRequired: true },
    select: { id: true, institutionId: true, revokedAt: true, revokeRequestedAt: true } })
  for (const record of records) {
    const entry = await registry.credentials(credentialRef(record.id))
    if (BigInt(entry.digest) === 0n || ((record.revokedAt || record.revokeRequestedAt) && !entry.revoked)) {
      await syncCredential(record.id, record.institutionId)
    }
  }
} finally { await db.$disconnect() }
