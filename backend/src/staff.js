import { Router } from 'express'
import { db } from './db.js'
import { allow, requireSession } from './session.js'
import { hashPassword, readNewPassword, RequestError } from './security.js'
import { readStudentEmail, readStudentText } from './rosterImport.js'
import { provisionIssuer } from './provisionIssuer.js'

export const staff = Router()
staff.use(requireSession)
const roles = ['REGISTRAR', 'SUPPORT', 'AUDITOR']
const select = { id: true, fullName: true, email: true, role: true, disabled: true }
function staffRole(role) {
  if (!roles.includes(role)) throw new RequestError(400, 'Choose a staff role.')
  return role
}

staff.get('/universities', allow('SYSTEM'), async (req, res) => {
  const universities = await db.institution.findMany({
    orderBy: { name: 'asc' }, select: { name: true, slug: true, countryCode: true },
  })
  res.json({ universities })
})

staff.post('/universities', allow('SYSTEM'), async (req, res) => {
  const { slug, name, countryCode, email, fullName, password } = req.body ?? {}
  if (typeof slug !== 'string' || !/^[a-z][a-z0-9-]{2,49}$/.test(slug) || /--|-$/.test(slug)
    || typeof countryCode !== 'string' || !/^[A-Z]{2}$/.test(countryCode)) {
    throw new RequestError(400, 'Use a lowercase university slug and a two-letter country code.')
  }
  if (await db.institution.findUnique({ where: { slug } })) throw new RequestError(409, 'University already exists.')
  const adminEmail = readStudentEmail(email)
  if (await db.account.findUnique({ where: { email: adminEmail } }) || await db.studentProfile.findUnique({ where: { email: adminEmail } })) {
    throw new RequestError(409, 'Choose an unused administrator address.')
  }
  await provisionIssuer({ slug, name: readStudentText(name, 120, 'university name'), countryCode,
    adminEmail, adminName: readStudentText(fullName, 100, 'administrator name'), adminPassword: password })
  res.sendStatus(204)
})

staff.get('/', allow('ADMIN'), async (req, res) => {
  const members = await db.account.findMany({ where: { institutionId: req.account.institutionId, role: { in: roles } },
    select, orderBy: { fullName: 'asc' } })
  res.json({ members })
})

staff.post('/', allow('ADMIN'), async (req, res) => {
  const { fullName, email, password, role } = req.body ?? {}
  const data = { institutionId: req.account.institutionId, fullName: readStudentText(fullName, 100, 'staff name'),
    email: readStudentEmail(email), role: staffRole(role), passwordHash: await hashPassword(readNewPassword(password)) }
  if (await db.studentProfile.findUnique({ where: { email: data.email } })) throw new RequestError(409, 'This address belongs to a student.')
  res.status(201).json(await db.account.create({ data, select }))
})

staff.post('/:id', allow('ADMIN'), async (req, res) => {
  const { role, disabled } = req.body ?? {}
  if (typeof disabled !== 'boolean') throw new RequestError(400, 'Choose an account state.')
  const result = await db.account.updateMany({
    where: { id: req.params.id, institutionId: req.account.institutionId, role: { in: roles } },
    data: { role: staffRole(role), disabled, passwordVersion: { increment: 1 } },
  })
  if (!result.count) throw new RequestError(404, 'Staff account not found.')
  res.sendStatus(204)
})
