import { randomUUID, sign } from 'node:crypto'
import { Router } from 'express'
import { db } from './db.js'
import { issuerPublicKey, readIssuerPrivateKey } from './issuerKeys.js'
import { assessCredential, signedBytes, view } from './credentialProof.js'
import { historyFields, requestRevocation, syncCredential } from './credentialLifecycle.js'
import { registryEnabled, requireApprovedInstitution } from './registry.js'
import { isSecret, makeSecret, RequestError, secretHash } from './security.js'
import { requireAdmin, requireSession } from './session.js'

export const issuerCredentials = Router()
export const studentCredentials = Router()
export const publicCredentials = Router()

function signingKeyFor(institution) {
  try {
    const key = readIssuerPrivateKey(institution.slug)
    if (issuerPublicKey(key) === institution.issuerPublicKey) return key
  } catch {
    // Missing or invalid private key files are configuration errors.
  }
  throw new RequestError(503, 'The registered signing key is unavailable for this institution.')
}

function readDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(value)
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : null
}

function currentDate(now = new Date()) {
  return now.toISOString().slice(0, 10)
}

function adminView(record) {
  return {
    ...view(record),
    studentNumber: record.student.studentNumber,
    registryPending: record.chainRequired && (!record.anchorTx || Boolean(record.revokeRequestedAt)),
    anchorTx: record.anchorTx, revocationTx: record.revocationTx,
    history: {
      issuedAt: record.createdAt,
      issuedBy: record.issuedByName,
      revokedAt: record.revokedAt,
      revokedBy: record.revokedByName,
    },
  }
}

issuerCredentials.use(requireSession, requireAdmin)

issuerCredentials.get('/', async (request, response) => {
  const records = await db.credential.findMany({
    where: { institutionId: request.account.institutionId },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    include: historyFields,
  })
  response.json({ credentials: records.map(adminView) })
})

issuerCredentials.post('/', async (request, response) => {
  const { studentId, issueDate: issue, expirationDate: expiration } = request.body ?? {}
  const issueDate = readDate(issue)
  const expirationDate = readDate(expiration)
  if (!issueDate || issueDate > currentDate() || !expirationDate || expirationDate <= issueDate) {
    throw new RequestError(400, 'Enter an issue date no later than today and an expiration date after it.')
  }
  if (typeof studentId !== 'string') throw new RequestError(400, 'Select a student.')
  const institutionId = request.account.institutionId
  const issuer = await db.institution.findUniqueOrThrow({ where: { id: institutionId } })
  if (!issuer.issuerPublicKey) throw new RequestError(503, 'Register this institution’s signing key before issuing.')
  if (registryEnabled) await requireApprovedInstitution(issuer)
  let credential = await db.$transaction(async (tx) => {
    const student = await tx.studentProfile.findFirst({
      where: { id: studentId, institutionId },
      select: { id: true, fullName: true, enrollmentStatus: true, walletPublicKey: true, walletRecoveryAt: true },
    })
    if (!student) throw new RequestError(404, 'Student record not found.')
    if (student.enrollmentStatus !== 'ENROLLED') {
      throw new RequestError(409, 'Enrollment certificates can only be issued to enrolled students.')
    }
    if (student.walletRecoveryAt) throw new RequestError(409, 'Finish wallet recovery before issuing a replacement.')
    const institution = await tx.institution.findUniqueOrThrow({ where: { id: institutionId } })
    if (!institution.issuerPublicKey) throw new RequestError(503, 'Register this institution’s signing key before issuing.')
    const data = {
      id: randomUUID(), institutionId, studentId: student.id, studentName: student.fullName,
      issuerName: institution.name, issueDate, expirationDate, holderPublicKey: student.walletPublicKey,
    }
    const signature = sign(null, signedBytes(data), signingKeyFor(institution)).toString('base64url')
    return tx.credential.create({
      data: { ...data, signature, chainRequired: registryEnabled, issuedById: request.account.id, issuedByName: request.account.fullName },
      include: historyFields,
    })
  }, { isolationLevel: 'Serializable' })
  if (credential.chainRequired) {
    try { credential = await syncCredential(credential.id, institutionId) ?? credential } catch { /* Retry from issuance history. */ }
  }
  response.status(credential.chainRequired && !credential.anchorTx ? 202 : 201).json({ credential: adminView(credential) })
})

issuerCredentials.post('/:id/revoke', async (request, response) => {
  let credential = await requestRevocation(request.params.id, request.account)
  if (!credential) throw new RequestError(404, 'Credential not found.')
  if (credential.chainRequired) {
    try { credential = await syncCredential(credential.id, request.account.institutionId) ?? credential } catch { /* Keep the revocation pending. */ }
  }
  response.status(credential.revokeRequestedAt ? 202 : 200).json({ credential: adminView(credential) })
})

issuerCredentials.post('/:id/sync', async (request, response) => {
  let credential
  try {
    credential = await syncCredential(request.params.id, request.account.institutionId)
  } catch {
    throw new RequestError(503, 'The registry update could not be confirmed. Retry when the blockchain is ready.')
  }
  if (!credential) throw new RequestError(404, 'Credential not found.')
  response.json({ credential: adminView(credential) })
})

studentCredentials.use(requireSession, (request, _response, next) => {
  if (request.account.role !== 'STUDENT') throw new RequestError(403, 'Sign in as a student to open this wallet.')
  next()
})

studentCredentials.get('/', async (request, response) => {
  const records = await db.credential.findMany({
    where: { student: { accountId: request.account.id }, institutionId: request.account.institutionId },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  response.json({ credentials: records.map((record) => view(record)) })
})

studentCredentials.post('/:id/share', async (request, response) => {
  const record = await db.credential.findFirst({
    where: { id: request.params.id, student: { accountId: request.account.id }, institutionId: request.account.institutionId },
  })
  if (!record) throw new RequestError(404, 'Credential not found.')
  if (view(record).status !== 'ACTIVE') throw new RequestError(409, 'Only active credentials can be shared.')
  const token = makeSecret()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  await db.$transaction([
    db.credentialShare.deleteMany({ where: { credentialId: record.id, expiresAt: { lte: new Date() } } }),
    db.credentialShare.create({ data: { tokenHash: secretHash(token), expiresAt, credentialId: record.id } }),
  ])
  response.status(201).json({ token, expiresAt })
})

publicCredentials.get('/:token', async (request, response) => {
  const token = request.params.token
  if (!isSecret(token)) throw new RequestError(404, 'This verification link is invalid or expired.')
  const share = await db.credentialShare.findUnique({
    where: { tokenHash: secretHash(token) },
    include: { credential: { include: {
      institution: { select: { issuerPublicKey: true, countryCode: true } },
    } } },
  })
  if (!share || share.expiresAt <= new Date()) throw new RequestError(404, 'This verification link is invalid or expired.')
  response.json(await assessCredential(share.credential))
})
