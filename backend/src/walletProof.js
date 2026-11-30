import { createPublicKey, verify } from 'node:crypto'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { db } from './db.js'
import { assessCredential } from './credentialProof.js'
import { requestRevocation, syncCredential } from './credentialLifecycle.js'
import { isSecret, makeSecret, RequestError, secretHash } from './security.js'
import { requireAdmin, requireSession } from './session.js'

export const wallet = Router()
export const liveRequests = Router()
export const walletRecovery = Router()

function studentOnly(request, _response, next) {
  if (request.account.role !== 'STUDENT') throw new RequestError(403, 'Open your student wallet to continue.')
  next()
}

wallet.use(requireSession, studentOnly)
walletRecovery.use(requireSession, requireAdmin)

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

function validProof(encoded, proof, message) {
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
const requestedClaims = ['Student name', 'University and country', 'Enrollment status', 'Credential identifier and validity dates']

liveRequests.post('/', limitRequests, async (request, response) => {
  const name = typeof request.body?.verifierName === 'string' ? request.body.verifierName.trim() : ''
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new RequestError(400, 'Enter a verifier name of up to 80 characters.')
  }
  const token = makeSecret()
  const viewerToken = makeSecret()
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000)
  await db.$transaction([
    db.verificationRequest.deleteMany({ where: { expiresAt: { lte: new Date() } } }),
    db.verificationRequest.create({ data: {
      tokenHash: secretHash(token), viewerHash: secretHash(viewerToken), expiresAt, verifierName: name,
    } }),
  ])
  response.status(201).json({ token, viewerToken, expiresAt })
})

liveRequests.get('/result/:token', async (request, response) => {
  if (!isSecret(request.params.token)) throw new RequestError(404, 'Verification request not found.')
  const result = await db.verificationRequest.findUnique({
    where: { viewerHash: secretHash(request.params.token) },
    include: { credential: { include: { institution: true } } },
  })
  if (!result || result.expiresAt <= new Date()) return response.json({ phase: 'EXPIRED' })
  if (!result.credential || !result.approvedAt) return response.json({ phase: 'WAITING' })
  response.json({ phase: 'RESULT', verification: await assessCredential(result.credential, true) })
})

async function readChallenge(token) {
  if (!isSecret(token)) throw new RequestError(404, 'Verification request not found.')
  const row = await db.verificationRequest.findUnique({ where: { tokenHash: secretHash(token) } })
  if (!row || row.expiresAt <= new Date()) throw new RequestError(410, 'This verification request expired.')
  if (row.approvedAt) throw new RequestError(409, 'This verification request was already used.')
  return row
}

wallet.get('/requests/:token', async (request, response) => {
  const row = await readChallenge(request.params.token)
  response.json({ verifierName: row.verifierName, expiresAt: row.expiresAt, claims: requestedClaims })
})

wallet.post('/requests/:token', async (request, response) => {
  const token = request.params.token
  const row = await readChallenge(token)
  const { credentialId, proof } = request.body ?? {}
  if (typeof credentialId !== 'string') throw new RequestError(400, 'Choose a credential to present.')
  const profile = await studentProfile(request)
  const record = await db.credential.findFirst({
    where: { id: credentialId, studentId: profile.id, institutionId: request.account.institutionId },
    include: { institution: true },
  })
  if (profile.walletRecoveryAt || !record?.chainRequired || !record.holderPublicKey
      || profile.walletPublicKey !== record.holderPublicKey
      || !validProof(record.holderPublicKey, proof, ['keiwallet:live-verification:v1', token, credentialId])) {
    throw new RequestError(403, 'The wallet proof does not match this credential or request.')
  }
  const verification = await assessCredential(record, true)
  if (verification.result !== 'VERIFIED') throw new RequestError(409, 'This credential could not pass a live verification.')
  const updated = await db.$transaction(async (tx) => {
    const ready = await tx.studentProfile.findFirst({
      where: { id: profile.id, walletPublicKey: record.holderPublicKey, walletRecoveryAt: null },
      select: { id: true },
    })
    const active = await tx.credential.findFirst({
      where: { id: credentialId, revokedAt: null, revokeRequestedAt: null, expirationDate: { gt: new Date().toISOString().slice(0, 10) } },
      select: { id: true },
    })
    if (!ready || !active) throw new RequestError(409, 'The wallet or credential changed before approval.')
    return tx.verificationRequest.updateMany({
      where: { tokenHash: row.tokenHash, approvedAt: null, expiresAt: { gt: new Date() } },
      data: { approvedAt: new Date(), credentialId },
    })
  }, { isolationLevel: 'Serializable' })
  if (!updated.count) throw new RequestError(409, 'This verification request was used or expired.')
  response.sendStatus(204)
})
