import { db } from './db.js'
import { defaultInstitutionSlug } from './issuerKeys.js'
import { provisionIssuer } from './provisionIssuer.js'

try {
  const { created } = await provisionIssuer({
    slug: defaultInstitutionSlug,
    name: process.env.KEIWALLET_INSTITUTION_NAME?.trim() || 'KeiWallet University',
    adminEmail: process.env.KEIWALLET_ADMIN_EMAIL,
    adminPassword: process.env.KEIWALLET_ADMIN_PASSWORD,
    adminName: 'University Administrator',
  })
  console.log(created ? 'University administrator created.' : 'University administrator already exists.')
} catch (error) {
  console.error(error.name?.startsWith('PrismaClient')
    ? 'The university could not be provisioned. Check the database configuration and migrations.'
    : error.message)
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
