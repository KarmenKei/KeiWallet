import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { db } from './db.js'
import {
  hashPassword, isSecret, readEmail, readNewPassword, RequestError, secretHash, verifyPassword,
} from './security.js'
import { createSession, endSession, publicAccount, requireSession } from './session.js'

export const accounts = Router()
const limitAttempts = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 35,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
})

accounts.post('/login', limitAttempts, async (request, response) => {
  const email = readEmail(request.body?.email)
  const password = request.body?.password
  const account = await db.account.findUnique({
    where: { email },
    include: { institution: { select: { name: true, countryCode: true } }, student: { select: { studentNumber: true } } },
  })
  const matches = await verifyPassword(password, account?.passwordHash)
  if (!account || account.disabled || !matches) {
    throw new RequestError(401, 'Email or password is incorrect.')
  }
  await createSession(request, response, account)
  response.json({ account: publicAccount(account) })
})

accounts.get('/session', requireSession, (request, response) => {
  response.json({ account: publicAccount(request.account) })
})

accounts.post('/logout', async (request, response) => {
  await endSession(request, response)
  response.sendStatus(204)
})

function invalidCode() {
  return new RequestError(400, 'This code is invalid, expired, or already used.')
}

function completeCode(purpose, apply) {
  return async (request, response) => {
    const code = typeof request.body?.code === 'string' ? request.body.code.trim() : ''
    if (!isSecret(code)) throw invalidCode()

    const tokenHash = secretHash(code)
    const savedCode = await db.studentAccessCode.findUnique({
      where: { tokenHash },
    })
    if (!savedCode || savedCode.purpose !== purpose || savedCode.usedAt
        || savedCode.expiresAt <= new Date()) {
      throw invalidCode()
    }

    const passwordHash = await hashPassword(readNewPassword(request.body?.password))
    const identity = await db.$transaction(async (transaction) => {
      const now = new Date()
      const claim = await transaction.studentAccessCode.updateMany({
        where: { id: savedCode.id, tokenHash, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      })
      if (claim.count !== 1) throw invalidCode()
      const student = await transaction.studentProfile.findUnique({ where: { id: savedCode.studentId } })
      if (!student) throw invalidCode()
      await apply(transaction, student, passwordHash)
      return { fullName: student.fullName, email: student.email }
    }, { isolationLevel: 'Serializable' })
    if (purpose === 'ACTIVATION') return response.json(identity)
    response.sendStatus(204)
  }
}

accounts.post('/activate', limitAttempts, completeCode('ACTIVATION', async (tx, student, passwordHash) => {
  if (student.accountId || student.enrollmentStatus !== 'ENROLLED') throw invalidCode()
  const account = await tx.account.create({
    data: {
      institutionId: student.institutionId,
      fullName: student.fullName,
      email: student.email,
      role: 'STUDENT',
      passwordHash,
    },
  })
  const update = await tx.studentProfile.updateMany({
    where: { id: student.id, accountId: null },
    data: { accountId: account.id },
  })
  if (update.count !== 1) throw invalidCode()
}))

accounts.post('/reset', limitAttempts, completeCode('PASSWORD_RESET', async (tx, student, passwordHash) => {
  if (!student.accountId) throw invalidCode()
  const update = await tx.account.updateMany({
    where: { id: student.accountId, institutionId: student.institutionId, role: 'STUDENT' },
    data: { passwordHash, passwordVersion: { increment: 1 } },
  })
  if (update.count !== 1) throw invalidCode()
  await tx.session.deleteMany({ where: { accountId: student.accountId } })
}))
