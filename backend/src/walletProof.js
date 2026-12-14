import { logActivity } from './activity.js'
import { createPublicKey, timingSafeEqual, verify } from 'node:crypto'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { db } from './db.js'
import { assessCredential } from './credentialProof.js'
import { requestRevocation, syncCredential } from './credentialLifecycle.js'
import { isSecret, makeSecret, RequestError, secretHash } from './security.js'
import { allow, requireSession } from './session.js'

export const wallet = Router()
export const liveRequests = Router()
export const walletRecovery = Router()

function studentOnly(request, _response, next) {
  if (request.account.role !== 'STUDENT') throw new RequestError(403, 'Open your student wallet to continue.')
  next()
}

wallet.use(requireSession, studentOnly)
walletRecovery.use(requireSession, allow('ADMIN', 'SUPPORT'))

const keyFields = { id: true, walletPublicKey: true, walletRecoveryAt: true }
function keyView(profile) {
  return { publicKey: profile.walletPublicKey, recoveryPending: Boolean(profile.walletRecoveryAt) }
}

async function studentProfile(request) {
  const profile = await db.studentProfile.findUnique({
    where: { accountId: request.account.id }, select: keyFields,
  })
  if (!profile) throw new RequestError(404, 'Student profile not found.')
  return profile
}

export function validProof(encoded, proof, message) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{100,160}$/.test(encoded)
      || typeof proof !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(proof)) return false
  try {
    const key = createPublicKey({ key: Buffer.from(encoded, 'base64url'), type: 'spki', format: 'der' })
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1'
      && key.export({ type: 'spki', format: 'der' }).toString('base64url') === encoded
      && verify('sha256', Buffer.from(JSON.stringify(message)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(proof, 'base64url'))
  } catch { return false }
}

wallet.get('/key', async (request, response) => response.json(keyView(await studentProfile(request))))

wallet.post('/key', async (request, response) => {
  const { publicKey, proof } = request.body ?? {}
  if (!validProof(publicKey, proof, ['keiwallet:wallet-registration:v1', request.account.id, publicKey])) {
    throw new RequestError(400, 'The wallet could not prove control of the new key.')
  }
  const retired = secretHash(publicKey)
  const updated = await db.studentProfile.updateMany({
    where: {
      accountId: request.account.id, walletPublicKey: null, walletRecoveryAt: null,
      NOT: { retiredWalletKeys: { has: retired } },
    },
    data: { walletPublicKey: publicKey },
  })
  const profile = await studentProfile(request)
  if (!updated.count && (profile.walletPublicKey !== publicKey || profile.walletRecoveryAt)) {
    throw new RequestError(409, 'A different key is registered or recovery is required. Contact your registrar.')
  }
  response.json(keyView(profile))
})

walletRecovery.post('/:studentId', async (request, response) => {
  const { institutionId } = request.account
  const id = request.params.studentId
  const current = await db.studentProfile.findFirst({ where: { id, institutionId }, select: keyFields })
  if (!current) throw new RequestError(404, 'Student record not found.')
  if (!current.walletPublicKey) return response.json({ complete: true })
  const oldKey = current.walletPublicKey

  const targets = await db.$transaction(async (tx) => {
    const update = await tx.studentProfile.updateMany({
      where: { id, institutionId, walletPublicKey: oldKey, walletRecoveryAt: null },
      data: { walletRecoveryAt: new Date() },
    })
    if (update.count) await logActivity(id, request.account.institution.name, 'Wallet recovery', 'Requested', tx)
    if (!update.count) {
      const profile = await tx.studentProfile.findUniqueOrThrow({ where: { id }, select: keyFields })
      if (profile.walletPublicKey !== oldKey || !profile.walletRecoveryAt) {
        throw new RequestError(409, 'The student’s wallet changed. Reload the roster before continuing.')
      }
    }
    return tx.credential.findMany({
      where: { institutionId, studentId: id, holderPublicKey: oldKey, revokedAt: null },
      select: { id: true },
    })
  }, { isolationLevel: 'Serializable' })
  let pending = false
  for (const item of targets) {
    const record = await requestRevocation(item.id, request.account)
    if (record?.chainRequired) {
      try { await syncCredential(item.id, institutionId) } catch { pending = true }
    }
  }
  if (pending) return response.status(202).json({ complete: false })
  await db.studentProfile.updateMany({
    where: { id, institutionId, walletPublicKey: oldKey, walletRecoveryAt: { not: null } },
    data: { walletPublicKey: null, walletRecoveryAt: null, retiredWalletKeys: { push: secretHash(oldKey) } },
  })
  response.json({ complete: true })
})

const limitRequests = rateLimit({
  windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many verification requests. Try again in a minute.' },
})
const requestedClaims = ['Student name', 'University and country', 'Credential type, qualification and status', 'Credential identifier and validity dates']

liveRequests.post('/', limitRequests, async (request, response) => {
  const name = typeof request.body?.verifierName === 'string' ? request.body.verifierName.trim() : ''
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new RequestError(400, 'Enter a verifier name of up to 80 characters.')
  }
  response.status(201).json(await createRequest(name, null))
})

async function createRequest(name, partnerId, keyId) {
  const token = makeSecret()
  const viewerToken = makeSecret()
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000)
  await db.$transaction(async tx => {
    if (keyId) {
      const key = await tx.$queryRaw`SELECT id FROM "PartnerKey" WHERE id = ${keyId} FOR SHARE`
      if (!key.length) throw new RequestError(401, 'Partner authentication required.')
    }
    await tx.verificationRequest.deleteMany({ where: { expiresAt: { lte: new Date() }, OR: [{ partnerId: null }, { approvedAt: null }] } })
    await tx.verificationRequest.create({ data: {
      tokenHash: secretHash(token), viewerHash: secretHash(viewerToken), expiresAt, verifierName: name, partnerId,
    } })
  })
  return { token, viewerToken, expiresAt }
}

liveRequests.get('/result/:token', async (request, response) => {
  if (!isSecret(request.params.token)) throw new RequestError(404, 'Verification request not found.')
  const result = await db.verificationRequest.findUnique({
    where: { viewerHash: secretHash(request.params.token) },
    include: { credential: { include: { institution: true } } },
  })
  if (!result || result.partnerId || result.expiresAt <= new Date()) return response.json({ phase: 'EXPIRED' })
  if (!result.credential || !result.approvedAt) return response.json({ phase: 'WAITING' })
  const verification = await assessCredential(result.credential, true)
  // Polling the same live result should only add a record when its outcome changes.
  await db.walletActivity.createMany({
    data: [{ id: secretHash('live:' + result.tokenHash + ':' + verification.result),
      studentId: result.credential.studentId, source: result.verifierName, action: 'Live verification', outcome: verification.result }],
    skipDuplicates: true,
  })
  response.json({ phase: 'RESULT', verification })
})

async function readChallenge(token, institutionId) {
  if (!isSecret(token)) throw new RequestError(404, 'Verification request not found.')
  const row = await db.verificationRequest.findUnique({ where: { tokenHash: secretHash(token) } })
  if (!row || row.expiresAt <= new Date()) throw new RequestError(410, 'This verification request expired.')
  if (row.approvedAt) throw new RequestError(409, 'This verification request was already used.')
  if (row.disconnectedAt) throw new RequestError(410, 'This request was withdrawn.')
  if (row.partnerId && row.partnerId !== musicPartner) {
    const app = await db.partnerApplication.findFirst({
      where: { id: row.partnerId, institutionId, status: 'APPROVED', apiKey: { isNot: null } },
      select: { purpose: true, website: true, developer: { select: { organization: true } } },
    })
    if (!app) throw new RequestError(403, 'This request is unavailable for your university.')
    row.app = app
  }
  return row
}

wallet.get('/requests/:token', async (request, response) => {
  const row = await readChallenge(request.params.token, request.account.institutionId)
  const claims = row.partnerId ? [
    row.app ? 'Purpose: ' + row.app.purpose : 'Enrollment eligibility for student concert tickets',
    'Permission to recheck enrollment and renewed certificates while ' + row.verifierName + ' is connected',
  ] : requestedClaims
  response.json({
    verifierName: row.verifierName, expiresAt: row.expiresAt, partner: Boolean(row.partnerId), claims,
    organization: row.app?.developer.organization, website: row.app?.website,
  })
})

wallet.post('/requests/:token', async (request, response) => {
  const token = request.params.token
  const row = await readChallenge(token, request.account.institutionId)
  const { credentialId, proof } = request.body ?? {}
  if (typeof credentialId !== 'string') throw new RequestError(400, 'Choose a credential to present.')
  const profile = await studentProfile(request)
  const record = await db.credential.findFirst({
    where: { id: credentialId, studentId: profile.id, institutionId: request.account.institutionId },
    include: { institution: true },
  })
  if (row.partnerId && record?.kind !== 'ENROLLMENT') throw new RequestError(403, 'Enrollment proof required.')
  if (profile.walletRecoveryAt || !record?.chainRequired || !record.holderPublicKey
      || profile.walletPublicKey !== record.holderPublicKey
      || !validProof(record.holderPublicKey, proof, ['keiwallet:live-verification:v1', token, credentialId])) {
    throw new RequestError(403, 'The wallet proof does not match this credential or request.')
  }
  const verification = await assessCredential(record, true)
  if (verification.result !== 'VERIFIED') throw new RequestError(409, 'This credential could not pass a live verification.')
  const updated = await db.$transaction(async (tx) => {
    const ready = await tx.studentProfile.findFirst({
      where: { id: profile.id, walletPublicKey: record.holderPublicKey, walletRecoveryAt: null, ...(row.partnerId && { enrollmentStatus: 'ENROLLED' }) },
      select: { id: true },
    })
    const active = await tx.credential.findFirst({
      where: { id: credentialId, revokedAt: null, revokeRequestedAt: null, expirationDate: { gt: new Date().toISOString().slice(0, 10) } },
      select: { id: true },
    })
    if (!ready || !active) throw new RequestError(409, 'The wallet or credential changed before approval.')
    const grant = await tx.verificationRequest.updateMany({
      where: { tokenHash: row.tokenHash, approvedAt: null, disconnectedAt: null, expiresAt: { gt: new Date() } },
      data: { approvedAt: new Date(), credentialId },
    })
    if (grant.count) await logActivity(profile.id, row.verifierName, 'Consent', 'Approved', tx)
    return grant
  }, { isolationLevel: 'Serializable' })
  if (!updated.count) throw new RequestError(409, 'This verification request was used or expired.')
  response.sendStatus(204)
})

export const partnerRequests = Router()
const musicPartner = 'campus-music'

wallet.get('/connections', async (request, response) => {
  const grants = await db.verificationRequest.findMany({
    where: { partnerId: { not: null }, approvedAt: { not: null }, disconnectedAt: null,
      credential: { student: { accountId: request.account.id } } },
    orderBy: { approvedAt: 'desc' }, distinct: ['partnerId'], select: { approvedAt: true, partnerId: true, verifierName: true },
  })
  response.json({ apps: grants.map(grant => ({ id: grant.partnerId, name: grant.verifierName, since: grant.approvedAt })) })
})

wallet.post('/connections/:partnerId/disconnect', async (request, response) => {
  await db.$transaction(async tx => {
    const where = { partnerId: request.params.partnerId, approvedAt: { not: null }, disconnectedAt: null,
      credential: { student: { accountId: request.account.id } } }
    const grant = await tx.verificationRequest.findFirst({ where, include: { credential: true } })
    if (!grant) return
    const changed = await tx.verificationRequest.updateMany({ where, data: { disconnectedAt: new Date() } })
    if (changed.count) await logActivity(grant.credential.studentId, grant.verifierName, 'Consent', 'Withdrawn', tx)
  }, { isolationLevel: 'Serializable' })
  response.sendStatus(204)
})

partnerRequests.use(async (request, _response, next) => {
  const secret = process.env.CAMPUS_MUSIC_PARTNER_KEY
  const supplied = request.get('authorization') ?? ''
  if (secret?.length >= 32 && !secret.startsWith('kw_live_') && timingSafeEqual(Buffer.from(secretHash(supplied)), Buffer.from(secretHash('Bearer ' + secret)))) {
    request.partner = { id: musicPartner, name: 'KeiMusic' }
  } else {
    const match = /^Bearer (kw_live_[A-Za-z0-9_-]{43})$/.exec(supplied)
    const key = match && await db.partnerKey.findUnique({
      where: { digest: secretHash(match[1]) },
      select: { id: true, application: { select: { id: true, name: true, status: true, institutionId: true } } },
    })
    if (key?.application.status !== 'APPROVED') throw new RequestError(401, 'Partner authentication required.')
    request.partner = key.application
    request.partnerKeyId = key.id
  }
  next()
})

const limitPartnerRequests = rateLimit({
  windowMs: 60000, limit: 20, keyGenerator: req => req.partner.id,
  message: { error: 'Too many verification requests. Try again in a minute.' },
})

partnerRequests.get('/ready', async (_request, response) => {
  await db.verificationRequest.count({ where: { disconnectedAt: { not: null } }, take: 1 })
  response.json({ ready: true })
})

partnerRequests.post('/requests', limitPartnerRequests, async (request, response) => {
  const challenge = await createRequest(request.partner.name, request.partner.id, request.partnerKeyId)
  const approvalUrl = new URL('/#present/' + challenge.token, process.env.KEIWALLET_PUBLIC_URL || 'http://localhost:5173')
  response.status(201).json({ ...challenge, approvalUrl: approvalUrl.href })
})

partnerRequests.post('/status', async (request, response) => {
  const token = request.body?.viewerToken
  if (!isSecret(token)) throw new RequestError(400, 'Invalid verification reference.')
  const row = await db.verificationRequest.findUnique({
    where: { viewerHash: secretHash(token) },
    include: { credential: { include: { student: true } } },
  })
  if (!row || row.partnerId !== request.partner.id || !row.approvedAt) {
    const waiting = row?.partnerId === request.partner.id && !row.disconnectedAt && row.expiresAt > new Date()
    return response.json({ state: waiting ? 'WAITING' : 'STANDARD', reason: waiting ? 'Awaiting approval' : 'Request expired' })
  }
  if (row.disconnectedAt) return response.json({ state: 'STANDARD', reason: request.partner.name + ' was disconnected in your wallet' })
  const student = row.credential?.student
  async function report(result) {
    if (student) await logActivity(student.id, row.verifierName, 'Enrollment check', result.state === 'STUDENT' ? 'VERIFIED' : 'Declined')
    response.json(result)
  }
  if (!student || row.credential.kind !== 'ENROLLMENT' || student.enrollmentStatus !== 'ENROLLED' ||
      (request.partner.institutionId && request.partner.institutionId !== student.institutionId)) {
    return report({ state: 'STANDARD', reason: 'Enrollment could not be confirmed' })
  }
  if (!student.walletPublicKey || student.walletRecoveryAt || student.walletPublicKey !== row.credential.holderPublicKey) {
    return report({ state: 'STANDARD', reason: 'Verify again with your current wallet' })
  }
  const credentials = await db.credential.findMany({
    where: { kind: 'ENROLLMENT', studentId: student.id, institutionId: student.institutionId, holderPublicKey: student.walletPublicKey,
      chainRequired: true, revokedAt: null, revokeRequestedAt: null, expirationDate: { gt: new Date().toISOString().slice(0, 10) } },
    include: { institution: true }, orderBy: { expirationDate: 'desc' },
  })
  let unavailable = false
  for (const credential of credentials) {
    const { result } = await assessCredential(credential)
    if (result === 'VERIFIED') return report({ state: 'STUDENT', validUntil: credential.expirationDate })
    if (result === 'REGISTRY_UNAVAILABLE') unavailable = true
  }
  if (unavailable) {
    await logActivity(student.id, row.verifierName, 'Enrollment check', 'REGISTRY_UNAVAILABLE')
    throw new RequestError(503, 'Eligibility check temporarily unavailable.')
  }
  await report({ state: 'STANDARD', reason: 'No valid enrollment certificate' })
})
