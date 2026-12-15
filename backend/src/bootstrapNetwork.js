import { readFile, writeFile } from 'node:fs/promises'
import { db } from './db.js'
import { provisionIssuer } from './provisionIssuer.js'
import { makeSecret } from './security.js'

const institutions = [
  { slug: 'pinehaven-university', name: 'Pinehaven University', countryCode: 'US' },
  { slug: 'harusora-institute', name: 'Harusora Institute of Technology', countryCode: 'JP' },
  { slug: 'yunhe-academy', name: 'Yunhe International Academy', countryCode: 'CN' },
]
const accountFile = process.env.KEIWALLET_NETWORK_ACCOUNTS || './.network-accounts.json'

async function demoAccounts() {
  try {
    const saved = JSON.parse(await readFile(accountFile, 'utf8'))
    if (institutions.every((institution) => typeof saved[institution.slug] === 'string')) return saved
    throw new Error('The network account file is missing a campus password.')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const saved = Object.fromEntries(institutions.map(({ slug }) => [slug, makeSecret()]))
  await writeFile(accountFile, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  return saved
}

try {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo universities are available for local development.')
  const accounts = await demoAccounts()
  for (const institution of institutions) {
    const adminEmail = 'registrar@' + institution.slug + '.example.test'
    await provisionIssuer({
      ...institution, adminEmail, adminName: institution.name + ' Registrar', adminPassword: accounts[institution.slug],
    })
    console.log(institution.name + ' · ' + adminEmail)
  }
  console.log('Local passwords are in ' + accountFile)
} catch (error) {
  console.error(error.name?.startsWith('PrismaClient')
    ? 'The network could not be provisioned. Check database migrations and issuer keys.'
    : error.message)
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
