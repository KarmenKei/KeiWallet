import { pagination } from './pagination.js'
import { Router } from 'express'
import { activationMessage, invitationDelivery } from './activationEmail.js'
import { db } from './db.js'
import { commitImport, previewImport, readStudentEmail, readStudentText } from './rosterImport.js'
import { makeSecret, RequestError, secretHash } from './security.js'
import { allow, requireSession } from './session.js'

export const roster = Router()
roster.use(requireSession, allow('ADMIN', 'REGISTRAR', 'SUPPORT'))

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
  const { page, search, take, skip } = pagination(request.query)
  const filters = {
    all: {}, pending: { accountId: null, enrollmentStatus: 'ENROLLED' },
    active: { accountId: { not: null } }, inactive: { enrollmentStatus: 'INACTIVE' }, enrolled: { enrollmentStatus: 'ENROLLED' },
  }
  const filter = request.query.filter ?? 'all'
  if (typeof filter !== 'string' || !Object.hasOwn(filters, filter)) throw new RequestError(400, 'Unknown roster filter.')
  const where = { institutionId: request.account.institutionId, ...filters[filter] }
  if (search.contains) where.OR = [{ fullName: search }, { studentNumber: search }, { email: search }]
  const [total, students] = await db.$transaction([
    db.studentProfile.count({ where }),
    db.studentProfile.findMany({ where, take, skip, select: rosterFields,
      orderBy: [{ fullName: 'asc' }, { studentNumber: 'asc' }] }),
  ])
  response.json({ page, total, take, students: students.map(rosterEntry), invitationDelivery })
})

roster.post('/', allow('ADMIN', 'REGISTRAR'), async (request, response) => {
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

roster.post('/import/preview', allow('ADMIN', 'REGISTRAR'), async (request, response) => {
  response.json(await previewImport(request.account.institutionId, request.body?.csv))
})

roster.post('/import/commit', allow('ADMIN', 'REGISTRAR'), async (request, response) => {
  if (typeof request.body?.fingerprint !== 'string') throw new RequestError(400, 'Preview the import first.')
  const reason = readStudentText(request.body.reason ?? 'Registrar roster import', 200, 'correction reason')
  const { institutionId, id: actorId } = request.account
  const data = { institutionId, actorId, kind: 'IMPORT' }
  let result
  try {
    result = await commitImport(institutionId, request.body.csv, request.body.fingerprint, { actor: actorId, reason })
  } catch (error) {
    await db.staffJob.create({ data: { ...data, state: 'FAILED', failures: [{ reason: 'Preview and upload a corrected CSV in Students.' }] } })
    throw error
  }
  const total = result.created + result.updated + result.unchanged
  await db.staffJob.create({ data: { ...data, total, processed: total, state: 'COMPLETE' } })
  response.json(result)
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
roster.post('/:studentId/activation-code', allow('ADMIN', 'REGISTRAR'), issueCode('ACTIVATION', invitationLifetime))
roster.post('/:studentId/invitation', allow('ADMIN', 'REGISTRAR'), issueCode('ACTIVATION', invitationLifetime, true))
roster.post('/:studentId/reset-code', allow('ADMIN', 'SUPPORT'), issueCode('PASSWORD_RESET', 30 * 60 * 1000))

roster.post('/:id/identity', allow('ADMIN', 'REGISTRAR'), async (req, res) => {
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
