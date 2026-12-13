// Explicit local demo setup. Normal startup never approves apps or replaces revoked keys.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'

const env = parseEnv(await readFile(new URL('../backend/.env', import.meta.url), 'utf8'))
const base = 'http://127.0.0.1:' + (env.PORT || 4000) + '/api/'
const loginFile = new URL('../partners/campus-transit/.env.developer', import.meta.url)
const keyFile = new URL('../partners/campus-transit/.env', import.meta.url)
if (existsSync(keyFile)) throw new Error('Transit already has a configuration. Manage its key through Developers.')
async function api(path, body, cookie) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: JSON.stringify(body), redirect: 'error',
  })
  const data = response.status === 204 ? null : await response.json()
  if (!response.ok) throw new Error(path + ' · ' + data.error)
  return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] }
}
const admin = await api('auth/login', { email: env.KEIWALLET_ADMIN_EMAIL, password: env.KEIWALLET_ADMIN_PASSWORD })
try {
  if (admin.data.account.role !== 'ADMIN') throw new Error('Demo administrator required.')
  if (!existsSync(loginFile)) {
    await writeFile(loginFile, 'email=transit-' + randomBytes(6).toString('hex') + '@example.test\npassword=' +
      randomBytes(24).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 })
  }
  const credentials = parseEnv(await readFile(loginFile, 'utf8'))
  const developer = await api('developers/login', credentials).catch(error => {
    if (!error.message.includes('Email or password is incorrect')) throw error
    return api('developers/register', { ...credentials, organization: 'Campus Transit' })
  })
  try {
    const portal = async () => (await api('developers', undefined, developer.cookie)).data
    const profile = await portal()
    const schools = profile.institutions.filter(item => item.name === admin.data.account.institution)
    if (schools.length !== 1) throw new Error('Choose the university manually in Developers.')
    const submission = {
      name: 'Campus Transit', institutionId: schools[0].id, website: 'https://transit.example.test',
      purpose: 'Check current enrollment for a half-price 30-day campus bus pass at activation and each ride.',
    }
    const findApp = profile => profile.applications.find(app => app.institutionId === submission.institutionId && app.name === submission.name)
    let app = findApp(profile)
    if (!app) {
      await api('developers/applications', submission, developer.cookie)
      app = findApp(await portal())
    }
    if (app.website !== submission.website + '/' || app.purpose !== submission.purpose || app.status === 'REJECTED' || app.apiKey) {
      throw new Error('Review the existing Campus Transit application and key in Developers.')
    }
    if (app.status === 'PENDING') await api('admin/partners/' + app.id, { status: 'APPROVED' }, admin.cookie)
    const { data } = await api('developers/applications/' + app.id + '/key', { action: 'generate' }, developer.cookie)
    await writeFile(keyFile, 'KEIWALLET_PARTNER_KEY=' + data.secret + '\n', { flag: 'wx', mode: 0o600 })
    console.log('Campus Transit approved and configured. Start the demo to load the generated key.')
  } finally { await api('developers/logout', {}, developer.cookie) }
} finally { await api('auth/logout', {}, admin.cookie) }
