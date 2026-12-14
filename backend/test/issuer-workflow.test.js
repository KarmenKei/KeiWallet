import assert from 'node:assert/strict'
import { promisify } from 'node:util'
import { execFile, spawn } from 'node:child_process'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { issuerPublicKey } from '../src/issuerKeys.js'
import { hashPassword } from '../src/security.js'

const databaseUrl = process.env.KEIWALLET_TEST_DATABASE_URL
if (!databaseUrl) throw new Error('Set KEIWALLET_TEST_DATABASE_URL to a migrated, disposable PostgreSQL database.')
process.env.DATABASE_URL = databaseUrl
const { db } = await import('../src/db.js')

test('imports a cohort, activates students, and tracks credential issuance and revocation', { timeout: 90000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'keiwallet-test-'))
  t.after(async () => rm(scratch, { recursive: true, force: true }))
  t.after(async () => db.$disconnect())
  const { privateKey } = generateKeyPairSync('ed25519')
  const { privateKey: otherKey } = generateKeyPairSync('ed25519')
  const suffix = randomBytes(5).toString('hex')
  const password = randomBytes(22).toString('base64url')
  const passwordHash = await hashPassword(password)
  const school = await db.institution.create({ data: {
    slug: 'school-' + suffix, name: 'Test University', countryCode: 'US', issuerPublicKey: issuerPublicKey(privateKey),
  } })
  const otherSchool = await db.institution.create({ data: {
    slug: 'other-' + suffix, name: 'Other University', countryCode: 'JP', issuerPublicKey: issuerPublicKey(otherKey),
  } })
  for (const [institution, key] of [[school, privateKey], [otherSchool, otherKey]]) {
    await writeFile(join(scratch, institution.slug + '.pem'), key.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  }
  const admin = await db.account.create({ data: {
    institutionId: school.id, email: 'registrar-' + suffix + '@example.test',
    fullName: 'Test Registrar', role: 'ADMIN', passwordHash,
  } })
  const otherAdmin = await db.account.create({ data: {
    institutionId: otherSchool.id, email: 'reviewer-' + suffix + '@example.test',
    fullName: 'Other Registrar', role: 'ADMIN', passwordHash,
  } })
  const revoker = await db.account.create({ data: {
    institutionId: school.id, email: 'revoker-' + suffix + '@example.test',
    fullName: 'Test Revoker', role: 'ADMIN', passwordHash,
  } })
  const child = spawn(process.execPath, ['src/server.js'], {
    env: {
      ...process.env, PORT: '0', NODE_ENV: 'test', KEIWALLET_CHAIN_MODE: 'off', KEIWALLET_ISSUER_KEY_DIRECTORY: scratch, KEIWALLET_SIGNING_KEY_FILE: '',
      KEIWALLET_SMTP_URL: '', KEIWALLET_SMTP_FROM: '', KEIWALLET_PUBLIC_URL: 'https://wallet.example.test/',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await once(child, 'exit')
    }
  })
  const localhost = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error('Test API exited before starting: ' + code)))
    child.stdout.once('data', (chunk) => {
      const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) resolve(match[0])
      else reject(new Error('Test API did not report its local address.'))
    })
  })
  async function call(status, path, body, cookie) {
    const response = await fetch(localhost + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = response.status === 204 ? null : await response.json()
    assert.equal(response.status, status, data?.error ?? path)
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  async function login(email) {
    return (await call(200, 'auth/login', { email, password })).cookie
  }
  const cookie = await login(admin.email)
  const otherCookie = await login(otherAdmin.email)
  const revokeCookie = await login(revoker.email)
  const developer = { organization: 'Campus Transit', email: 'transit-' + suffix + '@example.test', password }
  const developerCookie = (await call(204, 'developers/register', developer)).cookie
  const application = { institutionId: school.id, name: 'Bus Pass', website: 'https://bus.example.test', purpose: 'Student fares' }
  await call(401, 'developers/applications', application, cookie)
  await call(401, 'admin/partners', undefined, developerCookie)
  await call(204, 'developers/applications', application, developerCookie)
  await call(409, 'developers/applications', application, developerCookie)
  const queue = (await call(200, 'admin/partners', undefined, cookie)).data
  assert.equal(queue.length, 1)
  assert.equal(queue[0].developer.passwordHash, undefined)
  assert.deepEqual((await call(200, 'admin/partners', undefined, otherCookie)).data, [])
  const review = 'admin/partners/' + queue[0].id
  await call(409, review, { status: 'APPROVED' }, otherCookie)
  await call(400, review, { status: 'REJECTED' }, cookie)
  await call(204, review, { status: 'REJECTED', feedback: 'Explain eligibility' }, cookie)
  await call(409, review, { status: 'APPROVED' }, cookie)
  await call(204, 'developers/applications', { ...application, purpose: 'Discount for enrolled riders' }, developerCookie)
  const pending = (await call(200, 'admin/partners', undefined, cookie)).data[0]
  await call(204, 'admin/partners/' + pending.id, { status: 'APPROVED' }, cookie)
  await call(204, 'developers/logout', {}, developerCookie)
  assert.equal((await call(200, 'developers', undefined, developerCookie)).data, null)
  const signedIn = (await call(204, 'developers/login', developer)).cookie
  const history = (await call(200, 'developers', undefined, signedIn)).data.applications
  assert.equal(history[0].status, 'APPROVED')
  assert.equal(history[1].feedback, 'Explain eligibility')
  const preview = async (csv, session = cookie) => (await call(200, 'admin/students/import/preview', { csv }, session)).data
  const commit = async (csv, fingerprint, status = 200) => (await call(
    status, 'admin/students/import/commit', { csv, fingerprint }, cookie,
  )).data
  const roster = async (session = cookie) => (await call(200, 'admin/students', undefined, session)).data.students
  const head = 'student_number,full_name,university_email,enrollment_status\n'
  const firstEmail = 'one-' + suffix + '@example.test'
  const secondEmail = 'two-' + suffix + '@example.test'
  const firstRow = '001,"Bataa, Ariun",' + firstEmail + ',ENROLLED\n'
  const secondRow = '002,Second Student,' + secondEmail + ',ENROLLED\n'
  const remaining = Array.from({ length: 28 }, (_, index) =>
    `${String(index + 3).padStart(3, '0')},Student ${index + 3},student-${index + 3}-${suffix}@example.test,ENROLLED\n`,
  ).join('')
  const csv = head + firstRow + secondRow + remaining
  const malformed = head + firstRow + firstRow + 'X,Example,broken-email,ENROLLED\n'
  await call(401, 'admin/students/import/preview', { csv })
  assert.equal((await preview(malformed)).rows.filter((row) => row.error).length, 3)
  await commit(malformed, (await preview(malformed)).fingerprint, 409)
  assert.equal((await roster()).length, 0)

  const initial = await preview(csv)
  assert.equal(initial.rows.length, 30)
  assert.equal(initial.rows[0].fullName, 'Bataa, Ariun')
  assert(initial.rows.every((row) => row.action === 'create'))
  assert.deepEqual(await commit(csv, initial.fingerprint), { created: 30, updated: 0, unchanged: 0 })
  await commit(csv, initial.fingerprint, 409)
  const unchanged = await preview(csv)
  assert.deepEqual(await commit(csv, unchanged.fingerprint), { created: 0, updated: 0, unchanged: 30 })
  const first = (await roster()).find((row) => row.studentNumber === '001')
  const second = (await roster()).find((row) => row.studentNumber === '002')
  assert.equal((await roster(otherCookie)).length, 0)
  assert.match((await preview(head + firstRow, otherCookie)).rows[0].error, /already in use/)

  const invitePath = (id) => 'admin/students/' + id + '/invitation'
  await call(404, invitePath(first.id), {}, otherCookie)
  const invite = async (id) => (await call(201, invitePath(id), {}, cookie)).data
  const activation = async (invitation, status) => {
    const code = new URL(invitation.link).hash.split('/')[1]
    return call(status, 'auth/activate', { code, password })
  }
  const firstLink = await invite(first.id)
  const replacement = await invite(first.id)
  assert.equal(replacement.mode, 'preview')
  assert.equal(replacement.to, firstEmail)
  assert.equal(new URL(replacement.link).origin, 'https://wallet.example.test')
  await activation(firstLink, 400)
  await activation(replacement, 200)
  await activation(replacement, 400)
  const studentCookie = await login(firstEmail)
  await call(403, 'admin/students/import/preview', { csv }, studentCookie)
  assert.match((await preview(head + firstRow.replace(firstEmail, 'changed-' + firstEmail))).rows[0].error, /already|cannot be changed/)

  const oldSecondInvitation = await invite(second.id)
  const updatedCsv = csv.replace('Bataa, Ariun', 'Bataa, Ariun Test').replace(secondRow, secondRow.replace('ENROLLED', 'INACTIVE'))
  const changes = await preview(updatedCsv)
  assert.deepEqual(await commit(updatedCsv, changes.fingerprint), { created: 0, updated: 2, unchanged: 28 })
  const firstPage = await roster()
  assert.equal(firstPage.length, 25)
  const finalRoster = [...firstPage, ...(await call(200, 'admin/students?page=2', undefined, cookie)).data.students]
  assert.equal(new Set(finalRoster.map(row => row.id)).size, 30)
  assert.equal(finalRoster.length, 30)
  assert.equal(finalRoster.find((row) => row.studentNumber === '001').id, first.id)
  assert.equal((await call(200, 'auth/session', undefined, studentCookie)).data.account.fullName, 'Bataa, Ariun Test')
  await activation(oldSecondInvitation, 400)
  await call(409, invitePath(second.id), {}, cookie)

  const issueDate = new Date().toISOString().slice(0, 10)
  const expirationDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  await call(409, 'admin/credentials', { studentId: second.id, issueDate, expirationDate }, cookie)
  const issued = (await call(201, 'admin/credentials', { studentId: first.id, issueDate, expirationDate }, cookie)).data.credential
  assert.equal(issued.studentNumber, '001')
  assert.equal(issued.history.issuedBy, admin.fullName)
  assert(Number.isFinite(Date.parse(issued.history.issuedAt)))
  const wallet = (await call(200, 'student/credentials', undefined, studentCookie)).data.credentials
  assert.equal(wallet[0].id, issued.id)
  assert(!('history' in wallet[0]))
  const share = (await call(201, 'student/credentials/' + issued.id + '/share', {}, studentCookie)).data
  const verified = (await call(200, 'verify/' + share.token)).data
  assert.equal(verified.result, 'VERIFIED')
  assert(!('history' in verified.credential))
  assert.equal(verified.credential.issuerCountryCode, 'US')

  const foreignEmail = 'foreign-' + suffix + '@example.test'
  const foreign = (await call(201, 'admin/students', {
    studentNumber: '001', fullName: 'Other Student', email: foreignEmail,
  }, otherCookie)).data.student
  await call(404, 'admin/credentials', { studentId: first.id, issueDate, expirationDate }, otherCookie)
  const otherInvitation = (await call(201, invitePath(foreign.id), {}, otherCookie)).data
  await activation(otherInvitation, 200)
  const foreignCookie = await login(foreignEmail)
  const otherIssued = (await call(201, 'admin/credentials', {
    studentId: foreign.id, issueDate, expirationDate,
  }, otherCookie)).data.credential
  assert.equal(otherIssued.issuerName, 'Other University')
  assert.equal((await call(200, 'admin/credentials', undefined, otherCookie)).data.credentials.length, 1)
  assert.equal((await call(200, 'student/credentials', undefined, foreignCookie)).data.credentials[0].id, otherIssued.id)
  const otherShare = (await call(201, 'student/credentials/' + otherIssued.id + '/share', {}, foreignCookie)).data
  const otherVerified = (await call(200, 'verify/' + otherShare.token)).data
  assert.equal(otherVerified.result, 'VERIFIED')
  assert.equal(otherVerified.credential.issuerCountryCode, 'JP')
  const record = await db.credential.findUniqueOrThrow({ where: { id: otherIssued.id } })
  const bytes = Buffer.from(JSON.stringify([
    'keiwallet:enrollment:v1', record.id, record.institutionId, record.studentId,
    record.studentName, record.issuerName, record.issueDate, record.expirationDate,
  ]))
  await db.credential.update({ where: { id: record.id }, data: {
    signature: sign(null, bytes, privateKey).toString('base64url'),
  } })
  assert.equal((await call(200, 'verify/' + otherShare.token)).data.result, 'INVALID')
  await db.credential.update({ where: { id: record.id }, data: { signature: record.signature } })
  await db.institution.update({ where: { id: otherSchool.id }, data: { issuerPublicKey: null } })
  assert.equal((await call(200, 'verify/' + otherShare.token)).data.result, 'UNTRUSTED')
  await db.institution.update({ where: { id: otherSchool.id }, data: { issuerPublicKey: otherSchool.issuerPublicKey } })
  await writeFile(join(scratch, otherSchool.slug + '.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }))
  await call(503, 'admin/credentials', { studentId: foreign.id, issueDate, expirationDate }, otherCookie)
  assert.equal((await call(200, 'verify/' + otherShare.token)).data.result, 'VERIFIED')

  for (const kind of ['DIPLOMA', 'ACHIEVEMENT', 'SCHOLARSHIP', 'INTERNSHIP', 'LANGUAGE']) {
    const detail = 'Test award ' + kind
    const body = { studentId: first.id, issueDate, expirationDate, kind, detail }
    const award = (await call(201, 'admin/credentials', body, cookie)).data.credential
    const link = (await call(201, 'student/credentials/' + award.id + '/share', {}, studentCookie)).data
    const result = (await call(200, 'verify/' + link.token)).data
    assert.equal(result.result, 'VERIFIED')
    assert.equal(result.credential.kind, kind)
    assert.equal(result.credential.detail, detail)
    assert.equal(result.identity, undefined)
  }
  const revokePath = 'admin/credentials/' + issued.id + '/revoke'
  await call(404, revokePath, {}, otherCookie)
  const revoked = (await call(200, revokePath, {}, revokeCookie)).data.credential
  assert.equal(revoked.history.revokedBy, revoker.fullName)
  assert(Number.isFinite(Date.parse(revoked.history.revokedAt)))
  assert.deepEqual((await call(200, revokePath, {}, cookie)).data.credential.history, revoked.history)
  assert.equal((await call(200, 'verify/' + share.token)).data.result, 'REVOKED')
  const records = (await call(200, 'admin/credentials', undefined, cookie)).data.credentials
  assert.deepEqual(records.find((record) => record.id === issued.id).history, revoked.history)
  // Staff boundaries, paging, queue execution and retries.
  async function member(role) {
    const email = 'staff-' + role.toLowerCase() + '-' + suffix + '@example.test'
    const row = (await call(201, 'admin/staff', { email, fullName: role, role, password }, cookie)).data
    return { ...row, session: await login(email) }
  }
  const operator = await db.account.create({ data: { email: 'operator-' + suffix + '@example.test', role: 'SYSTEM',
    fullName: 'Operator', passwordHash, institutionId: school.id } })
  const operatorCookie = await login(operator.email)
  await call(403, 'admin/students', undefined, operatorCookie)
  const slug = 'new-' + suffix
  await call(204, 'admin/staff/universities', { slug, name: 'New University', countryCode: 'MN', email: slug + '@example.test',
    fullName: 'New Admin', password }, operatorCookie)
  const directory = (await call(200, 'admin/staff/universities', undefined, operatorCookie)).data.universities
  assert.ok(directory.some(row => row.slug === slug))
  const registrar = await member('REGISTRAR')
  const support = await member('SUPPORT')
  const auditor = await member('AUDITOR')
  await call(400, 'admin/staff', { role: 'SYSTEM', fullName: 'Operator', email: 'system@example.test', password }, cookie)
  await call(403, 'admin/staff', undefined, registrar.session)
  await call(403, 'admin/staff/universities', undefined, cookie)
  await call(403, 'admin/partners', undefined, registrar.session)
  await call(403, 'admin/students/' + first.id + '/reset-code', {}, registrar.session)
  await call(403, 'admin/students', {}, support.session)
  await call(403, 'admin/credentials', undefined, support.session)
  await call(403, 'admin/students', undefined, auditor.session)
  await call(200, 'admin/analytics', undefined, auditor.session)
  await call(403, 'admin/jobs', {}, auditor.session)
  await call(403, 'admin/jobs', undefined, studentCookie)
  await call(503, 'admin/explorer', undefined, auditor.session)
  await call(404, 'admin/staff/' + support.id, { role: 'REGISTRAR', disabled: false }, otherCookie)
  await call(204, 'admin/staff/' + support.id, { role: 'SUPPORT', disabled: true }, cookie)
  await call(401, 'admin/students', undefined, support.session)
  await call(401, 'auth/login', { email: support.email, password })
  const batch = { kind: 'ISSUE', targets: [first.id, second.id], expires: expirationDate, confirmed: true }
  await call(404, 'admin/jobs', batch, otherCookie)
  await call(400, 'admin/jobs', { ...batch, confirmed: false }, cookie)
  async function run(body, path = 'admin/jobs') {
    const { id } = (await call(202, path, body, registrar.session)).data
    for (let i = 0; i < 80; i++) {
      const job = (await call(200, 'admin/jobs', undefined, auditor.session)).data.jobs.find(j => j.id === id)
      if (job && ['FAILED', 'COMPLETE'].includes(job.state)) return job
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.fail('Background job timeout')
  }
  const partial = await run(batch)
  assert.equal(partial.processed, 2)
  assert.deepEqual(partial.failures.map(f => f.id), [second.id])
  await db.studentProfile.update({ where: { id: second.id }, data: { enrollmentStatus: 'ENROLLED' } })
  const retry = await run({}, 'admin/jobs/' + partial.id + '/retry')
  assert.equal(retry.total, 1)
  assert.equal(retry.state, 'COMPLETE')
  const active = (await call(200, 'admin/credentials?status=ACTIVE&q=enrollment', undefined, registrar.session)).data
  assert.equal(active.total, 2)
  assert.equal((await run({ kind: 'REVOKE', confirmed: true, targets: active.credentials.map(c => c.id) })).state, 'COMPLETE')
  assert.equal((await call(200, 'admin/credentials?status=ACTIVE&q=enrollment', undefined, cookie)).data.total, 0)
  await call(400, 'admin/students?page=0', undefined, cookie)
  const file = join(scratch, 'sync.csv')
  const worker = () => promisify(execFile)(process.execPath, ['src/syncRoster.js'], {
    env: { ...process.env, KEIWALLET_ROSTER_INSTITUTION: slug, KEIWALLET_ROSTER_FILE: file,
      KEIWALLET_DEMO_OUTBOX: scratch, KEIWALLET_SMTP_URL: '', KEIWALLET_SMTP_FROM: '', NODE_ENV: 'test' },
  })
  await writeFile(file, head + 'S1,Sync Test,sync-' + suffix + '@example.test,BAD')
  await assert.rejects(worker())
  const newAdmin = await login(slug + '@example.test')
  const syncPath = 'admin/jobs'
  const failedSync = (await call(200, syncPath, undefined, newAdmin)).data.jobs[0]
  assert.equal(failedSync.state, 'FAILED')
  assert.match(failedSync.failures[0].reason, /row 2/)
  await call(404, syncPath + '/' + failedSync.id + '/retry', {}, cookie)
  await call(202, syncPath + '/' + failedSync.id + '/retry', {}, newAdmin)
  await writeFile(file, head + 'S1,Sync Test,sync-' + suffix + '@example.test,ENROLLED')
  await worker()
  const synced = (await call(200, syncPath, undefined, newAdmin)).data.jobs
  assert.equal(synced[0].state, 'COMPLETE')
  assert.equal(synced[0].processed, 1)
  assert.equal(synced[1].state, 'RETRIED')
  if (process.env.KEIWALLET_SCALE_TEST === 'yes') {
    for (const count of [10000, 100000]) {
      const start = count === 10000 ? 1 : 10001
      await db.$executeRaw`INSERT INTO "StudentProfile" ("id","institutionId","studentNumber","fullName","email")
        SELECT ${suffix} || '-' || n, ${school.id}, 'test-' || n, 'Scale Student ' || n, ${suffix} || '-' || n || '@example.test'
        FROM generate_series(${start}::int, ${count}::int) n`
      const begin = performance.now()
      const page = (await call(200, 'admin/students?q=Scale&page=' + count / 25, undefined, cookie)).data
      assert.equal(page.students.length, 25)
      assert.equal(page.total, count)
      console.log(count, 'students, filtered last page (ms)', Math.round(performance.now() - begin))
    }
  }
})
