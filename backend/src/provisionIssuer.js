import { db } from './db.js'
import { defaultInstitutionSlug, issuerPublicKey, provisionIssuerKey, readIssuerPrivateKey } from './issuerKeys.js'
import { hashPassword, readEmail, readNewPassword } from './security.js'

export async function provisionIssuer({ slug, name, countryCode, adminEmail, adminName, adminPassword }) {
  const email = readEmail(adminEmail)
  const password = readNewPassword(adminPassword)
  const existingInstitution = await db.institution.findUnique({
    where: { slug },
    select: { issuerPublicKey: true, _count: { select: { credentials: true } } },
  })
  // For an upgrade, bind old credentials to their original private key.
  if (existingInstitution?._count.credentials && !existingInstitution.issuerPublicKey
      && (slug !== defaultInstitutionSlug || !process.env.KEIWALLET_SIGNING_KEY_FILE)) {
    throw new Error('Register the original signing key before provisioning an institution with existing credentials.')
  }
  const issuerPublicKey = existingInstitution?.issuerPublicKey
    ? readRegisteredKey(slug, existingInstitution.issuerPublicKey)
    : provisionIssuerKey(slug)
  const passwordHash = await hashPassword(password)
  return db.$transaction(async (tx) => {
    const existing = await tx.account.findUnique({
      where: { email },
      select: { role: true, institution: { select: { slug: true } } },
    })
    if (existing && (existing.role !== 'ADMIN' || existing.institution.slug !== slug)) {
      throw new Error('The administrator email belongs to a different account.')
    }
    const institution = await tx.institution.upsert({
      where: { slug },
      create: { slug, name, countryCode, issuerPublicKey },
      update: {},
      select: { id: true, issuerPublicKey: true },
    })
    if (institution.issuerPublicKey && institution.issuerPublicKey !== issuerPublicKey) {
      throw new Error('The institution already has a different registered signing key.')
    }
    if (!institution.issuerPublicKey) {
      await tx.institution.update({ where: { id: institution.id }, data: { issuerPublicKey } })
    }
    if (!existing) {
      await tx.account.create({ data: {
        email, passwordHash, fullName: adminName, role: 'ADMIN', institutionId: institution.id,
      } })
    }
    return { created: !existing }
  }, { isolationLevel: 'Serializable' })
}

function readRegisteredKey(slug, expected) {
  const actual = issuerPublicKey(readIssuerPrivateKey(slug))
  if (actual !== expected) throw new Error('The signing file differs from the registered institution key.')
  return actual
}
