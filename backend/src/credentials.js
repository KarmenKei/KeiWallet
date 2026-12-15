import { portableCredential } from './portableCredential.js'
import { validProof } from './walletProof.js'
import { CredentialKind } from '@prisma/client'
import { logActivity } from './activity.js'
import { randomUUID, sign } from 'node:crypto'
import { pagination } from './pagination.js'
import { Router } from 'express'
import { db } from './db.js'
import { issuerPublicKey, readIssuerPrivateKey } from './issuerKeys.js'
import { assessCredential, signedBytes, view } from './credentialProof.js'
import { historyFields, requestRevocation, syncCredential } from './credentialLifecycle.js'
import { deployment, registryEnabled, requireApprovedInstitution } from './registry.js'
import { isSecret, makeSecret, RequestError, secretHash } from './security.js'
import { allow, requireSession } from './session.js'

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

function createSignedCredential(tx, student, institution, issueDate, expirationDate, actor, kind = 'ENROLLMENT', detail = null) {
  const institutionId = institution.id
  const data = {
    id: randomUUID(), kind, detail, institutionId, studentId: student.id, studentName: student.fullName,
    issuerName: institution.name, issueDate, expirationDate, holderPublicKey: student.walletPublicKey,
  }
  const signature = sign(null, signedBytes(data), signingKeyFor(institution)).toString('base64url')
  return tx.credential.create({
    data: { ...data, signature, chainRequired: registryEnabled, issuedById: actor?.id, issuedByName: actor?.fullName ?? 'Automatic enrollment issuance' },
    include: historyFields,
  })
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

issuerCredentials.use(requireSession, allow('ADMIN', 'REGISTRAR'))

issuerCredentials.get('/', async (request, response) => {
  const { page, search, take, skip } = pagination(request.query)
  const ready = { revokedAt: null, revokeRequestedAt: null, OR: [{ chainRequired: false }, { anchorTx: { not: null } }] }
  const filters = {
    ALL: {}, REVOKED: { revokedAt: { not: null } },
    PENDING: { revokedAt: null, OR: [{ revokeRequestedAt: { not: null } }, { chainRequired: true, anchorTx: null }] },
    ACTIVE: { ...ready, expirationDate: { gt: currentDate() } },
    EXPIRED: { ...ready, expirationDate: { lte: currentDate() } },
  }
  const status = request.query.status ?? 'ALL'
  if (typeof status !== 'string' || !Object.hasOwn(filters, status)) throw new RequestError(400, 'Unknown status.')
  const where = { institutionId: request.account.institutionId, AND: [filters[status]] }
  if (search.contains) {
    const labels = { ENROLLMENT: 'Enrollment certificate', DIPLOMA: 'Graduation diploma',
      ACHIEVEMENT: 'Academic achievement', SCHOLARSHIP: 'Scholarship certificate',
      INTERNSHIP: 'Internship completion', LANGUAGE: 'Language proficiency' }
    const kinds = Object.values(CredentialKind).filter(kind => labels[kind].toLowerCase().includes(search.contains.toLowerCase()))
    where.OR = [{ studentName: search }, { student: { studentNumber: search } }, { id: search }, { detail: search }, { kind: { in: kinds } }]
  }
  const [total, records] = await db.$transaction([
    db.credential.count({ where }),
    db.credential.findMany({ where, take, skip, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], include: historyFields }),
  ])
  response.json({ page, total, take, credentials: records.map(adminView) })
})

issuerCredentials.post('/', async (request, response) => {
  const credential = await issueCredential(request.account, request.body)
  response.status(credential.chainRequired && !credential.anchorTx ? 202 : 201).json({ credential: adminView(credential) })
})

export async function issueCredential(account, body, bulk = false) {
  const { studentId, kind = 'ENROLLMENT', issueDate: issue, expirationDate: expiration } = body ?? {}
  if (!Object.values(CredentialKind).includes(kind)) throw new RequestError(400, 'Choose a credential type.')
  const detail = kind !== 'ENROLLMENT' && typeof body?.detail === 'string' ? body.detail.trim() : null
  if (kind !== 'ENROLLMENT' && (!detail || detail.length > 200 || detail.includes('\0'))) {
    throw new RequestError(400, 'Describe the award or qualification in 1–200 characters.')
  }
  const issueDate = readDate(issue)
  const expirationDate = readDate(expiration)
  if (!issueDate || issueDate > currentDate() || !expirationDate || expirationDate <= issueDate) {
    throw new RequestError(400, 'Enter an issue date no later than today and an expiration date after it.')
  }
  if (typeof studentId !== 'string') throw new RequestError(400, 'Select a student.')
  const institutionId = account.institutionId
  const issuer = await db.institution.findUniqueOrThrow({ where: { id: institutionId } })
  if (!issuer.issuerPublicKey) throw new RequestError(503, 'Register this institution’s signing key before issuing.')
  if (registryEnabled) await requireApprovedInstitution(issuer)
  let credential = await db.$transaction(async (tx) => {
    const institution = await tx.institution.findUniqueOrThrow({ where: { id: institutionId } })
    return prepareCredential(tx, account, institution, studentId, issueDate, expirationDate, bulk, kind, detail)
  }, { isolationLevel: 'Serializable' })
  if (credential.chainRequired) {
    try { credential = await syncCredential(credential.id, institutionId) ?? credential } catch { /* Retry from issuance history. */ }
  }
  return credential
}

export async function prepareCredential(tx, account, institution, studentId, issueDate, expirationDate,
  bulk = true, kind = 'ENROLLMENT', detail = null) {
  const institutionId = institution.id
  const student = await tx.studentProfile.findFirst({
    where: { id: studentId, institutionId },
    select: { id: true, fullName: true, enrollmentStatus: true, walletPublicKey: true, walletRecoveryAt: true },
  })
  if (!student) throw new RequestError(404, 'Student record not found.')
  if (kind === 'ENROLLMENT' && student.enrollmentStatus !== 'ENROLLED') {
    throw new RequestError(409, 'Enrollment certificates can only be issued to enrolled students.')
  }
  if (student.walletRecoveryAt) throw new RequestError(409, 'Finish wallet recovery before issuing a replacement.')
  if (!institution.issuerPublicKey) throw new RequestError(503, 'Register this institution’s signing key before issuing.')
  if (bulk && await tx.credential.findFirst({ where: {
    institutionId, studentId, kind, revokedAt: null, expirationDate: { gt: currentDate() },
  } })) throw new RequestError(409, 'An unexpired enrollment certificate already exists. Review it before reissuing.')
  return createSignedCredential(tx, student, institution, issueDate, expirationDate, account, kind, detail)
}

issuerCredentials.post('/:id/revoke', async (request, response) => {
  const credential = await revokeCredential(request.account, request.params.id)
  response.status(credential.revokeRequestedAt ? 202 : 200).json({ credential: adminView(credential) })
})

export async function revokeCredential(account, id) {
  let credential = await requestRevocation(id, account)
  if (!credential) throw new RequestError(404, 'Credential not found.')
  if (credential.chainRequired) {
    try { credential = await syncCredential(credential.id, account.institutionId) ?? credential } catch { /* Keep the revocation pending. */ }
  }
  return credential
}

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

studentCredentials.post('/prepare', async (request, response) => {
  const institutionId = request.account.institutionId
  if (!registryEnabled) throw new RequestError(503, 'Live verification requires the university registry.')
  const institution = await db.institution.findUniqueOrThrow({ where: { id: institutionId } })
  await requireApprovedInstitution(institution)
  const today = currentDate()
  let record = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "StudentProfile" WHERE "accountId" = ${request.account.id} FOR UPDATE`
    const student = await tx.studentProfile.findUniqueOrThrow({ where: { accountId: request.account.id } })
    if (student.institutionId !== institutionId || student.enrollmentStatus !== 'ENROLLED') {
      throw new RequestError(409, 'Your university roster does not show active enrollment. Contact your registrar.')
    }
    if (!student.walletPublicKey || student.walletRecoveryAt) throw new RequestError(409, 'Finish wallet setup or recovery first.')
    const scope = { kind: 'ENROLLMENT', studentId: student.id, institutionId, holderPublicKey: student.walletPublicKey, chainRequired: true }
    const usable = await tx.credential.findFirst({ where: { ...scope, revokedAt: null, revokeRequestedAt: null,
      expirationDate: { gt: today } }, orderBy: { createdAt: 'desc' }, include: historyFields })
    if (usable) return usable
    const latest = await tx.credential.findFirst({ where: scope, orderBy: { createdAt: 'desc' } })
    if (latest?.revokedAt || latest?.revokeRequestedAt) throw new RequestError(409, 'Your certificate was withdrawn. Ask your registrar to review it.')
    return createSignedCredential(tx, student, institution, today, currentDate(new Date(Date.now() + 365 * 86400000)))
  })
  if (!record.anchorTx) {
    try { record = await syncCredential(record.id, institutionId) }
    catch { throw new RequestError(503, 'Certificate saved. Retry when the university registry is available.') }
  }
  response.json({ credential: view(record) })
})

studentCredentials.get('/', async (request, response) => {
  const records = await db.credential.findMany({
    where: { student: { accountId: request.account.id }, institutionId: request.account.institutionId },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  response.json({ credentials: records.map((record) => view(record)) })
})

studentCredentials.get('/identity', async (req, res) => {
  const profile = await db.studentProfile.findUniqueOrThrow({
    where: { accountId: req.account.id },
    select: { fullName: true, studentNumber: true, enrollmentStatus: true, identity: true },
  })
  res.json(profile)
})

studentCredentials.get('/activity', async (req, res) => {
  const events = await db.walletActivity.findMany({
    where: { student: { accountId: req.account.id } },
    select: { id: true, source: true, action: true, outcome: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 51,
    ...(typeof req.query.before === 'string' && { cursor: { id: req.query.before }, skip: 1 }),
  })
  res.json({ events: events.slice(0, 50), more: events.length > 50 })
})

studentCredentials.post('/:id/export', async (req, res) => {
  const record = await db.credential.findFirst({
    where: { id: req.params.id, student: { accountId: req.account.id }, institutionId: req.account.institutionId },
    include: { institution: { select: { issuerPublicKey: true } } },
  })
  if (!record) throw new RequestError(404, 'Credential not found.')
  if (!record.chainRequired || !record.anchorTx) throw new RequestError(409, 'A confirmed registry anchor is required.')
  const { result, evidence } = await assessCredential(record)
  if (result === 'REGISTRY_UNAVAILABLE') throw new RequestError(503, 'Registry unavailable. Retry before downloading.')
  if (result !== 'VERIFIED') throw new RequestError(409, 'Only verified, active credentials can be exported.')
  const document = portableCredential(record, { ...evidence, deploymentId: deployment.id })
  await logActivity(record.studentId, 'Student wallet', 'Credential export', 'Created')
  res.json(document)
})

studentCredentials.post('/:id/share', async (request, response) => {
  const record = await db.credential.findFirst({
    where: { id: request.params.id, student: { accountId: request.account.id }, institutionId: request.account.institutionId },
  })
  if (!record) throw new RequestError(404, 'Credential not found.')
  if (view(record).status !== 'ACTIVE') throw new RequestError(409, 'Only active credentials can be shared.')
  const identity = request.body?.identity === true
  if (identity) {
    const profile = await db.studentProfile.findUniqueOrThrow({ where: { id: record.studentId } })
    const { timestamp, proof } = request.body
    if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 30000 ||
        !validProof(record.holderPublicKey, proof, ['keiwallet:student-id:v1', record.id, String(timestamp)])) {
      throw new RequestError(403, 'Show your ID from the registered wallet browser.')
    }
    if (!validIdentity(record, profile)) throw new RequestError(409, 'An eligible enrollment certificate and current wallet are required.')
  }
  const token = makeSecret()
  const expiresAt = new Date(Date.now() + (identity ? 30000 : 7 * 86400000))
  await db.$transaction([
    db.credentialShare.deleteMany({ where: { credentialId: record.id, expiresAt: { lte: new Date() } } }),
    db.credentialShare.create({ data: { tokenHash: secretHash(token), expiresAt, credentialId: record.id, identity } }),
    ...(!identity ? [logActivity(record.studentId, 'Student wallet', 'Sharing link', 'Created')] : []),
  ])
  response.status(201).json({ token, expiresAt })
})

function validIdentity(record, profile) {
  return record.kind === 'ENROLLMENT' && profile.enrollmentStatus === 'ENROLLED' && !profile.walletRecoveryAt &&
    record.chainRequired && record.holderPublicKey && profile.walletPublicKey === record.holderPublicKey &&
    profile.fullName === record.studentName
}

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
  const record = share.credential
  const verification = await assessCredential(record)
  if (share.identity) {
    const profile = await db.studentProfile.findUniqueOrThrow({ where: { id: record.studentId }, include: { identity: true } })
    if (!validIdentity(record, profile) || share.expiresAt <= new Date()) {
      await logActivity(record.studentId, 'Student ID', 'Verification', 'Declined')
      throw new RequestError(410, 'This student ID is no longer valid.')
    }
    if (verification.result === 'VERIFIED') {
      verification.identity = { studentNumber: profile.studentNumber, department: profile.identity?.department,
        photo: profile.identity?.photo, expiresAt: share.expiresAt }
    }
  }
  await logActivity(record.studentId, share.identity ? 'Student ID' : 'Shared link', 'Verification', verification.result)
  response.json(verification)
})
