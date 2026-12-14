import { Router } from 'express'
import { db } from './db.js'
import { checkedRegistry, registryEnabled } from './registry.js'
import { requireSession, allow } from './session.js'

export const analytics = Router()
analytics.use(requireSession, allow('ADMIN', 'AUDITOR'))
analytics.get('/', async (req, res) => {
  const institutionId = req.account.institutionId
  const students = where => db.studentProfile.count({ where: { institutionId, ...where } })
  const credentials = where => db.credential.count({ where: { institutionId, ...where } })
  const activities = where => db.walletActivity.count({ where: { student: { institutionId }, ...where } })
  const checks = { action: { in: ['Verification', 'Live verification', 'Enrollment check'] } }
  const [registered, enrolled, wallets, issued, revoked, anchors, pending, approvals, verified, failed,
    recovery, recovering, connections, partners, types, receipts] = await db.$transaction([
    students({}), students({ enrollmentStatus: 'ENROLLED' }),
    students({ walletPublicKey: { not: null }, walletRecoveryAt: null }),
    credentials({}), credentials({ revokedAt: { not: null } }),
    credentials({ anchorTx: { not: null } }),
    credentials({ chainRequired: true, OR: [{ anchorTx: null }, { revokeRequestedAt: { not: null } }] }),
    activities({ action: 'Consent', outcome: 'Approved' }),
    activities({ ...checks, outcome: 'VERIFIED' }), activities({ ...checks, outcome: { not: 'VERIFIED' } }),
    activities({ action: 'Wallet recovery' }), students({ walletRecoveryAt: { not: null } }),
    db.verificationRequest.groupBy({ by: ['partnerId'], where: { partnerId: { not: null }, approvedAt: { not: null },
      disconnectedAt: null, credential: { institutionId } } }),
    db.partnerApplication.count({ where: { institutionId, status: 'PENDING' } }),
    db.credential.groupBy({ by: ['kind'], where: { institutionId }, _count: true }),
    db.$queryRaw`SELECT COUNT(DISTINCT "anchorTx")::int AS total FROM "Credential" WHERE "institutionId" = ${institutionId}`,
  ], { isolationLevel: 'RepeatableRead' })
  let registry = 'Disabled'
  if (registryEnabled) {
    try { await checkedRegistry(); registry = 'Available' }
    catch { registry = 'Unavailable' }
  }
  res.json({ registered, enrolled, wallets, issued, revoked, anchors, pending, approvals, verified, failed,
    issuanceTransactions: receipts[0].total, checks: verified + failed, recovery, recovering, connected: connections.length, partners, types, registry })
})
