import { Router } from 'express'
import { activationMessage, invitationDelivery } from './activationEmail.js'
import { db } from './db.js'
import { commitImport, previewImport, readStudentEmail, readStudentText } from './rosterImport.js'
import { makeSecret, RequestError, secretHash } from './security.js'
import { requireAdmin, requireSession } from './session.js'

export const roster = Router()
roster.use(requireSession, requireAdmin)

const rosterFields = {
  id: true,
  studentNumber: true,
  fullName: true,
  email: true,
  accountId: true,
  enrollmentStatus: true,
  walletPublicKey: true,
  walletRecoveryAt: true,
  identity: { select: { department: true } },
}

function rosterEntry({ accountId, walletPublicKey, walletRecoveryAt, ...student }) {
  return { ...student, active: Boolean(accountId), walletKeyRegistered: Boolean(walletPublicKey), walletRecoveryPending: Boolean(walletRecoveryAt) }
}

roster.get('/', async (request, response) => {
  const students = await db.studentProfile.findMany({
    where: { institutionId: request.account.institutionId },
    orderBy: [{ fullName: 'asc' }, { studentNumber: 'asc' }],
    select: rosterFields,
  })
  response.json({ students: students.map(rosterEntry), invitationDelivery })
})

roster.post('/', async (request, response) => {
  const institutionId = request.account.institutionId
  const email = readStudentEmail(request.body?.email)
  const fullName = readStudentText(request.body?.fullName, 100, 'student name')
  const studentNumber = readStudentText(request.body?.studentNumber, 40, 'student number')
  const student = await db.$transaction(async (transaction) => {
    const existing = await transaction.account.findUnique({ where: { email }, select: { id: true } })
    if (existing) throw new RequestError(409, 'That email already belongs to an account.')
    return transaction.studentProfile.create({
      data: { institutionId, email, fullName, studentNumber },
      select: rosterFields,
    })
  })
  response.status(201).json({ student: rosterEntry(student) })
})

roster.post('/import/preview', async (request, response) => {
  response.json(await previewImport(request.account.institutionId, request.body?.csv))
})

roster.post('/import/commit', async (request, response) => {
  if (typeof request.body?.fingerprint !== 'string') throw new RequestError(400, 'Preview the import first.')
  const reason = readStudentText(request.body.reason ?? 'Registrar roster import', 200, 'correction reason')
  response.json(await commitImport(request.account.institutionId, request.body.csv, request.body.fingerprint,
    { actor: request.account.id, reason }))
})

function issueCode(purpose, lifetime, deliverEmail = false) {
  return async (request, response) => {
    const code = makeSecret()
    const issuedAt = new Date()
    const expiresAt = new Date(issuedAt.getTime() + lifetime)
    const student = await db.$transaction(async (tx) => {
      const student = await tx.studentProfile.findFirst({
        where: { id: request.params.studentId, institutionId: request.account.institutionId },
        select: { id: true, accountId: true, fullName: true, email: true, enrollmentStatus: true },
      })
      if (!student) throw new RequestError(404, 'Student record not found.')

      const needsAccount = purpose === 'PASSWORD_RESET'
      if (needsAccount !== Boolean(student.accountId)) {
        throw new RequestError(409, needsAccount
          ? 'Activate the student account before requesting a reset code.'
          : 'This student already has an active account.')
      }
      if (!needsAccount && student.enrollmentStatus !== 'ENROLLED') {
        throw new RequestError(409, 'Activation links are available for enrolled students.')
      }
      if (deliverEmail) readStudentEmail(student.email)
      const values = {
        createdById: request.account.id,
        tokenHash: secretHash(code),
        issuedAt,
        expiresAt,
        usedAt: null,
      }
      await tx.studentAccessCode.upsert({
        where: { studentId_purpose: { studentId: student.id, purpose } },
        create: { studentId: student.id, purpose, ...values },
        update: values,
      })
      return student
    }, { isolationLevel: 'Serializable' })
    if (deliverEmail) {
      const message = await activationMessage(student, request.account.institution.name, code, expiresAt)
      return response.status(201).json(message)
    }
    response.status(201).json({ code, expiresAt })
  }
}

const invitationLifetime = 24 * 60 * 60 * 1000
roster.post('/:studentId/activation-code', issueCode('ACTIVATION', invitationLifetime))
roster.post('/:studentId/invitation', issueCode('ACTIVATION', invitationLifetime, true))
roster.post('/:studentId/reset-code', issueCode('PASSWORD_RESET', 30 * 60 * 1000))

roster.post('/:id/identity', async (req, res) => {
  const department = readStudentText(req.body?.department, 120, 'department')
  const photo = req.body?.photo
  if (photo != null && (typeof photo !== 'string' || photo.length > 150000 ||
      !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(photo))) {
    throw new RequestError(400, 'Choose a smaller student portrait.')
  }
  const student = await db.studentProfile.findFirst({
    where: { id: req.params.id, institutionId: req.account.institutionId }, select: { id: true },
  })
  if (!student) throw new RequestError(404, 'Student record not found.')
  await db.studentIdentity.upsert({
    where: { studentId: student.id }, create: { studentId: student.id, department, photo }, update: { department, photo },
  })
  res.sendStatus(204)
})
