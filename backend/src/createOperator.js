import { db } from './db.js'
import { readStudentEmail } from './rosterImport.js'
import { hashPassword, readNewPassword } from './security.js'

// Operator creation is intentionally unavailable through the web app.
try {
  const email = readStudentEmail(process.env.KEIWALLET_OPERATOR_EMAIL)
  const passwordHash = await hashPassword(readNewPassword(process.env.KEIWALLET_OPERATOR_PASSWORD))
  const institution = await db.institution.findUniqueOrThrow({ where: { slug: process.argv[2] || 'demo-university' } })
  if (await db.studentProfile.findUnique({ where: { email } })) throw new Error('Choose a dedicated operator address.')
  await db.account.create({ data: { institutionId: institution.id, role: 'SYSTEM', fullName: 'System administrator', email, passwordHash } })
  console.log('System administrator created.')
} catch (error) {
  console.error('Could not create a new operator. Check the organization, dedicated email and password.', error.code ?? '')
  process.exitCode = 1
} finally { await db.$disconnect() }
