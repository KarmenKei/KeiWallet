import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { Contract, id, keccak256 } from 'ethers'
import { localProvider, issuerRef, credentialRef } from '../src/registry.js'
import { issuerPublicKey } from '../src/issuerKeys.js'
import { digestOf, signedBytes } from '../src/credentialProof.js'
import { hashPassword, secretHash } from '../src/security.js'

const databaseUrl = process.env.KEIWALLET_TEST_DATABASE_URL
if (!databaseUrl) throw new Error('Set KEIWALLET_TEST_DATABASE_URL to a migrated, disposable PostgreSQL database.')
process.env.DATABASE_URL = databaseUrl
const { db } = await import('../src/db.js')
const run = promisify(execFile)

test('anchors credentials, approves one live proof, and revokes lost wallet keys', { timeout: 60000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'keiwallet-chain-test-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  t.after(() => db.$disconnect())
  const provider = localProvider()
  t.after(() => provider.destroy())
  const deploymentFile = join(scratch, 'registry.json')
  const env = {
    ...process.env, CAMPUS_MUSIC_PARTNER_KEY: randomBytes(32).toString('hex'), PORT: '0', NODE_ENV: 'test', KEIWALLET_CHAIN_MODE: 'on',
    KEIWALLET_REGISTRY_FILE: deploymentFile, KEIWALLET_ISSUER_KEY_DIRECTORY: scratch, KEIWALLET_SIGNING_KEY_FILE: '',
  }
  const suffix = randomBytes(5).toString('hex')
  const password = randomBytes(22).toString('base64url')
  const passwordHash = await hashPassword(password)
  async function institution(label) {
    const slug = label + '-' + suffix
    const { privateKey } = generateKeyPairSync('ed25519')
    await writeFile(join(scratch, slug + '.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
    const school = await db.institution.create({ data: { slug, name: label, issuerPublicKey: issuerPublicKey(privateKey) } })
    const admin = await db.account.create({ data: { institutionId: school.id, email: slug + '@example.test', fullName: label, role: 'ADMIN', passwordHash } })
    const student = await db.account.create({ data: {
      institutionId: school.id, email: 'student-' + slug + '@example.test', fullName: 'Fictional Student', role: 'STUDENT', passwordHash,
      student: { create: { institutionId: school.id, email: 'student-' + slug + '@example.test', fullName: 'Fictional Student', studentNumber: 'T-01' } },
    }, include: { student: true } })
    return { school, admin, student }
  }

  const first = await institution('approved')
  const second = await institution('unapproved')
  async function registryCommand(...args) {
    return run(process.execPath, ['src/manageRegistry.js', ...args], { env })
  }
  await registryCommand('deploy')
  await registryCommand('approve', first.school.slug, '1')
  const deployment = JSON.parse(await readFile(deploymentFile, 'utf8'))
  const registry = new Contract(deployment.address, deployment.abi, provider)
  const unauthorized = await provider.getSigner(2)
  await assert.rejects(registry.connect(unauthorized).approveIssuer.staticCall(
    issuerRef(second.school.id), unauthorized.address, id('unapproved'),
  ))
  await assert.rejects(registry.connect(unauthorized).anchor.staticCall(
    issuerRef(first.school.id), id('forged'), id('digest'),
  ))

  const child = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await once(child, 'exit')
    }
  })
  const address = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () => reject(new Error('API stopped before it started.')))
    child.stdout.once('data', (output) => {
      const match = output.toString().match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) resolve(match[0])
      else reject(new Error('Could not read the local API address.'))
    })
  })
  async function call(status, path, body, cookie) {
    const response = await fetch(address + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = response.status === 204 ? null : await response.json()
    assert.equal(response.status, status, data?.error ?? path)
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const login = async (account) => (await call(200, 'auth/login', { email: account.email, password })).cookie
  const admin = await login(first.admin)
  const student = await login(first.student)
  const outsideAdmin = await login(second.admin)
  const outsideStudent = await login(second.student)
  function device() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    return {
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
      proof: (...fields) => sign('sha256', Buffer.from(JSON.stringify(fields)), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
    }
  }
  const rosterFile = join(scratch, 'enrollment.csv')
  const outbox = join(scratch, 'outbox')
  await writeFile(rosterFile, 'student_number,full_name,university_email,enrollment_status\nAUTO-1,Demo Student,auto-' + suffix + '@example.test,ENROLLED\n')
  const importRoster = () => run(process.execPath, ['src/syncRoster.js', rosterFile], {
    env: { ...env, KEIWALLET_ROSTER_INSTITUTION: first.school.slug, KEIWALLET_DEMO_OUTBOX: outbox, KEIWALLET_SMTP_URL: '', KEIWALLET_SMTP_FROM: '' },
  })
  await importRoster()
  const imported = await db.studentProfile.findFirstOrThrow({ where: { institutionId: first.school.id, studentNumber: 'AUTO-1' } })
  const invitation = await readFile(join(outbox, imported.id + '.txt'), 'utf8')
  await importRoster()
  assert.equal(await readFile(join(outbox, imported.id + '.txt'), 'utf8'), invitation)
  await call(200, 'auth/activate', { code: invitation.match(/#activate\/([\w-]+)/)[1], password })

  const original = device()
  const register = (key, status) => call(status, 'student/wallet/key', {
    publicKey: key.publicKey,
    proof: key.proof('keiwallet:wallet-registration:v1', first.student.id, key.publicKey),
  }, student)
  await register(original, 200)
  const issueDate = new Date().toISOString().slice(0, 10)
  const expirationDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  const issue = (status, profile, cookie) => call(status, 'admin/credentials', {
    studentId: profile.id, issueDate, expirationDate,
  }, cookie)
  await issue(409, second.student.student, outsideAdmin)
  // Exercise the same downstream wallet, partner and recovery flows with both formats.
  const useBatch = process.env.KEIWALLET_TEST_BATCH === 'yes'
  if (useBatch) {
    const { id } = (await call(202, 'admin/jobs', { kind: 'ISSUE', confirmed: true,
      targets: [first.student.student.id], expires: expirationDate }, admin)).data
    for (let i = 0; i < 100; i++) {
      const job = await db.staffJob.findUniqueOrThrow({ where: { id } })
      if (job.state === 'COMPLETE') break
      assert.notEqual(job.state, 'FAILED')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  const record = (await call(200, 'student/credentials/prepare', {}, student)).data.credential
  assert.equal(Boolean(record.batch), useBatch)
  assert.equal((await call(200, 'student/credentials/prepare', {}, student)).data.credential.id, record.id)
  assert(record.chainRequired && record.holderBound)
  const identityPath = 'admin/students/' + first.student.student.id + '/identity'
  await call(404, identityPath, { department: 'Computing' }, outsideAdmin)
  await call(204, identityPath, { department: 'Computing' }, admin)
  const download = 'student/credentials/' + record.id + '/export'
  await call(404, download, {}, outsideStudent)
  await call(403, download, {}, admin)
  const exported = (await call(200, download, {}, student)).data
  assert.equal(exported.format, 'keiwallet.credential.v1')
  assert.equal(exported.credential.id, record.id)
  assert.equal(Boolean(exported.batch), useBatch)
  assert.equal(exported.registry.deploymentId, deployment.id)
  assert.deepEqual(Object.keys(exported.credential).sort(), [
    'detail','expirationDate','holderPublicKey','id','institutionId','issueDate','issuerName','kind','studentId','studentName',
  ])
  async function independent(file, expected) {
    if (process.env.KEIWALLET_TEST_EXPORT !== 'yes') return
    const { verifyDocument } = await import('../../verifier/verify.js')
    const trust = { ports: [Number(new URL(process.env.KEIWALLET_CHAIN_RPC || 'http://127.0.0.1:8545').port)],
      chainId: 31337, address: deployment.address, deploymentId: deployment.id, blockNumber: deployment.blockNumber,
      codeHash: keccak256(await provider.getCode(deployment.address)), genesis: (await provider.getBlock(0)).hash }
    assert.equal((await verifyDocument(file, trust)).result, expected)
  }
  await independent(exported, 'VERIFIED')
  const showId = 'student/credentials/' + record.id + '/share'
  await call(403, showId, { identity: true }, student)
  const timestamp = Date.now()
  const idShare = (await call(201, showId, { identity: true, timestamp,
    proof: original.proof('keiwallet:student-id:v1', record.id, String(timestamp)) }, student)).data
  const idResult = (await call(200, 'verify/' + idShare.token)).data
  assert.equal(idResult.identity.department, 'Computing')
  assert.equal(idResult.identity.studentNumber, first.student.student.studentNumber)
  await db.credentialShare.update({ where: { tokenHash: secretHash(idShare.token) }, data: { expiresAt: new Date(0) } })
  await call(404, 'verify/' + idShare.token)
  const award = (await call(201, 'admin/credentials', {
    studentId: first.student.student.id, kind: 'DIPLOMA', detail: 'BSc Computing', issueDate, expirationDate,
  }, admin)).data.credential
  await independent((await call(200, 'student/credentials/' + award.id + '/export', {}, student)).data, 'VERIFIED')
  const awardShare = (await call(201, 'student/credentials/' + award.id + '/share', {}, student)).data
  const awardPath = 'verify/' + awardShare.token
  assert.equal((await call(200, awardPath)).data.credential.detail, 'BSc Computing')
  await db.credential.update({ where: { id: award.id }, data: { kind: 'ENROLLMENT', detail: null } })
  assert.equal((await call(200, awardPath)).data.result, 'INVALID')
  await db.credential.update({ where: { id: award.id }, data: { kind: 'DIPLOMA', detail: 'BSc Computing' } })
  assert.equal((await call(200, 'student/credentials/prepare', {}, student)).data.credential.id, record.id)
  await call(403, 'admin/analytics', undefined, student)
  assert.equal((await call(200, 'admin/analytics', undefined, outsideAdmin)).data.issued, 0)
  const metrics = (await call(200, 'admin/analytics', undefined, admin)).data
  assert.equal(metrics.issued, 2)
  assert.equal(metrics.failed, 1)
  assert.equal(metrics.registry, 'Available')
  assert.equal((await call(200, 'student/credentials/activity', undefined, outsideStudent)).data.events.length, 0)
  const entry = await registry.credentials(credentialRef(record.id))
  if (!useBatch) assert.equal(entry.issuer, issuerRef(first.school.id))
  const anchored = await db.credential.findUniqueOrThrow({ where: { id: record.id } })
  assert.match(anchored.anchorTx, /^0x[a-f0-9]{64}$/)
  const receipt = await provider.getTransactionReceipt(anchored.anchorTx)
  assert.equal(receipt.status, 1)
  await assert.rejects(registry.connect(unauthorized).revoke.staticCall(credentialRef(record.id)))
  const issuer = await provider.getSigner(1)
  await assert.rejects(registry.connect(await provider.getSigner(0)).approveIssuer.staticCall(
    issuerRef(second.school.id), issuer.address, id('duplicate-signer'),
  ))
  if (!useBatch) await assert.rejects(registry.connect(issuer).anchor.staticCall(entry.issuer, credentialRef(record.id), entry.digest))
  await call(404, 'admin/credentials/' + record.id + '/revoke', {}, outsideAdmin)

  const share = (await call(201, 'student/credentials/' + record.id + '/share', {}, student)).data
  const sharedPath = 'verify/' + share.token
  const shared = (await call(200, sharedPath)).data
  assert.equal(shared.result, 'VERIFIED')
  assert.equal(shared.checks.walletControl, null)
  assert.equal(shared.evidence.anchor.block, receipt.blockNumber)
  assert.equal(shared.evidence.anchor.hash, anchored.anchorTx)
  const saved = await db.credential.findUniqueOrThrow({ where: { id: record.id } })
  const issuerKey = createPrivateKey(await readFile(join(scratch, first.school.slug + '.pem')))
  const altered = { ...saved, studentName: 'Altered Name' }
  await db.credential.update({ where: { id: record.id }, data: {
    studentName: altered.studentName, signature: sign(null, signedBytes(altered), issuerKey).toString('base64url'),
  } })
  const tampered = (await call(200, sharedPath)).data
  assert.equal(tampered.result, 'INVALID')
  assert.equal(tampered.checks.signatureValid, true)
  assert.equal(tampered.checks.registryMatched, false)
  await db.credential.update({ where: { id: record.id }, data: { studentName: saved.studentName, signature: saved.signature, anchorTx: null } })
  const reconciled = (await call(200, 'admin/credentials/' + record.id + '/sync', {}, admin)).data.credential
  assert.equal(reconciled.anchorTx, anchored.anchorTx)
  const request = async () => (await call(201, 'live', { verifierName: 'Internship Review' })).data
  const live = await request()
  const path = 'student/wallet/requests/' + live.token
  const read = async () => (await call(200, 'live/result/' + live.viewerToken)).data
  assert.equal((await read()).phase, 'WAITING')
  assert.equal((await call(200, 'live/result/' + live.token)).data.phase, 'EXPIRED')
  const challenge = (await call(200, path, undefined, student)).data
  assert.equal(challenge.verifierName, 'Internship Review')
  const approval = {
    credentialId: record.id,
    proof: original.proof('keiwallet:live-verification:v1', live.token, record.id),
  }
  await call(403, path, approval, outsideStudent)
  await call(403, path, { ...approval, proof: device().proof('keiwallet:live-verification:v1', live.token, record.id) }, student)
  await call(204, path, approval, student)
  await call(409, path, approval, student)
  const result = (await read()).verification
  assert.deepEqual(result.checks, {
    issuerApproved: true, signatureValid: true, registryMatched: true, credentialActive: true, walletControl: true,
  })
  const expired = await request()
  await db.verificationRequest.update({
    where: { tokenHash: secretHash(expired.token) }, data: { expiresAt: new Date(0) },
  })
  await call(410, 'student/wallet/requests/' + expired.token, approval, student)

  async function partner(action, body, key = env.CAMPUS_MUSIC_PARTNER_KEY) {
    return fetch(address + '/api/partners/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    })
  }
  assert.equal((await partner('requests', {}, 'wrong')).status, 401)
  const music = await (await partner('requests', {})).json()
  const plan = async () => (await partner('status', { viewerToken: music.viewerToken })).json()
  assert.equal((await plan()).state, 'WAITING')
  const consent = 'student/wallet/requests/' + music.token
  assert.equal((await call(200, consent, undefined, student)).data.partner, true)
  await call(403, consent, { credentialId: award.id,
    proof: original.proof('keiwallet:live-verification:v1', music.token, award.id) }, student)
  await call(204, consent, { credentialId: record.id,
    proof: original.proof('keiwallet:live-verification:v1', music.token, record.id) }, student)
  assert.deepEqual(await plan(), { state: 'STUDENT', validUntil: record.expirationDate })
  assert.equal((await call(200, 'live/result/' + music.viewerToken)).data.phase, 'EXPIRED')
  const developer = (await call(204, 'developers/register', {
    organization: 'Transit', email: 'bus-' + suffix + '@example.test', password,
  })).cookie
  const otherDeveloper = (await call(204, 'developers/register', {
    organization: 'Rail', email: 'rail-' + suffix + '@example.test', password,
  })).cookie
  await call(204, 'developers/applications', {
    institutionId: first.school.id, name: 'Student Bus', purpose: 'Reduced fares', website: 'https://bus.example.test',
  }, developer)
  const portal = async () => (await call(200, 'developers', undefined, developer)).data.applications[0]
  const app = await portal()
  const keyPath = 'developers/applications/' + app.id + '/key'
  await call(403, keyPath, { action: 'generate' }, developer)
  await call(204, 'admin/partners/' + app.id, { status: 'APPROVED' }, admin)
  await call(403, keyPath, { action: 'generate' }, otherDeveloper)
  const issuedKey = (await call(200, keyPath, { action: 'generate' }, developer)).data
  await call(409, keyPath, { action: 'generate' }, developer)
  assert.deepEqual((await portal()).apiKey, issuedKey.apiKey)
  const transit = await (await partner('requests', { name: 'Impersonator' }, issuedKey.secret)).json()
  assert.equal(new URL(transit.approvalUrl).hash, '#present/' + transit.token)
  const transitPath = 'student/wallet/requests/' + transit.token
  await call(403, transitPath, undefined, outsideStudent)
  const transitChallenge = (await call(200, transitPath, undefined, student)).data
  assert.equal(transitChallenge.verifierName, 'Student Bus')
  assert.ok(transitChallenge.claims[0].includes('Reduced fares'))
  const checkTransit = async key => (await partner('status', { viewerToken: transit.viewerToken }, key)).json()
  assert.equal((await checkTransit(issuedKey.secret)).state, 'WAITING')
  await call(204, transitPath, { credentialId: record.id,
    proof: original.proof('keiwallet:live-verification:v1', transit.token, record.id) }, student)
  assert.deepEqual(await checkTransit(issuedKey.secret), { state: 'STUDENT', validUntil: record.expirationDate })
  assert.equal((await checkTransit(env.CAMPUS_MUSIC_PARTNER_KEY)).state, 'STANDARD')
  assert.equal((await call(200, 'student/wallet/connections', undefined, student)).data.apps.length, 2)
  const driverKey = randomBytes(32).toString('hex')
  const busServer = spawn(process.execPath, ['../partners/campus-transit/server.mjs'], {
    env: { KEIWALLET_API_URL: address, KEIWALLET_PARTNER_KEY: issuedKey.secret,
      TRANSIT_PORT: '0', TRANSIT_DRIVER_KEY: driverKey, TRANSIT_DB: join(scratch, 'transit.sqlite') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => busServer.kill())
  const [busOutput] = await once(busServer.stdout, 'data')
  const busOrigin = busOutput.toString().trim().split(' ').at(-1)
  const ride = (path, cookie) => fetch(busOrigin + path, {
    method: 'POST', headers: { Origin: busOrigin, ...(cookie && { Cookie: cookie }) },
  })
  const startRide = await ride('/pass')
  const rider = startRide.headers.get('set-cookie').split(';')[0]
  assert.equal((await startRide.json()).state, 'STANDARD')
  assert.equal((await ride('/activate', rider)).status, 409)
  const waitingRide = await (await ride('/verify', rider)).json()
  assert.deepEqual(Object.keys(waitingRide).sort(), ['approvalUrl', 'state'])
  assert.equal(waitingRide.state, 'WAITING')
  const busToken = new URL(waitingRide.approvalUrl).hash.slice('#present/'.length)
  await call(204, 'student/wallet/requests/' + busToken, { credentialId: record.id,
    proof: original.proof('keiwallet:live-verification:v1', busToken, record.id) }, student)
  assert.equal((await (await ride('/pass', rider)).json()).state, 'ELIGIBLE')
  const pass = await (await ride('/activate', rider)).json()
  assert.equal(pass.state, 'ACTIVE')
  assert.equal(pass.price, 15000)
  assert.equal(Date.parse(pass.expiresAt) - Date.parse(pass.checkedAt), 30 * 86400000)
  assert.equal((await (await ride('/activate', rider)).json()).pass, pass.pass)
  assert.equal((await (await ride('/pass')).json()).state, 'STANDARD')
  const board = (code, key = driverKey) => fetch(busOrigin + '/scan', {
    method: 'POST', headers: { Origin: busOrigin, Authorization: 'Bearer ' + key, 'X-Boarding-Code': code },
  })
  const currentPass = async () => (await ride('/pass', rider)).json()
  assert.match(pass.boarding.qr, /^data:image\/png;base64,/)
  assert.equal(pass.boarding.deadline - Date.parse(pass.checkedAt), 30000)
  assert.equal((await board(pass.boarding.code, 'wrong')).status, 403)
  const admission = await Promise.all([board(pass.boarding.code), board(pass.boarding.code)])
  assert.deepEqual(admission.map(item => item.status).sort(), [200, 409])
  const nextRide = await currentPass()
  assert.notEqual(nextRide.boarding.code, pass.boarding.code)
  assert.equal(nextRide.expiresAt, pass.expiresAt)
  assert.equal((await board(nextRide.boarding.code)).status, 200)
  const transitDb = new DatabaseSync(join(scratch, 'transit.sqlite'))
  t.after(() => transitDb.close())
  const expiredCode = (await currentPass()).boarding.code
  transitDb.exec('UPDATE boarding SET deadline=0')
  assert.equal((await board(expiredCode)).status, 409)
  const freshCode = (await currentPass()).boarding.code
  assert.notEqual(freshCode, expiredCode)
  await db.studentProfile.update({ where: { id: first.student.student.id }, data: { enrollmentStatus: 'INACTIVE' } })
  const paused = await (await ride('/pass', rider)).json()
  assert.equal(paused.state, 'PAUSED')
  assert.equal(paused.pass, undefined)
  assert.equal(paused.boarding, undefined)
  assert.equal((await board(freshCode)).status, 409)
  await db.studentProfile.update({ where: { id: first.student.student.id }, data: { enrollmentStatus: 'ENROLLED' } })
  assert.equal((await (await ride('/pass', rider)).json()).pass, pass.pass)
  transitDb.exec('UPDATE riders SET expires=0')
  assert.equal((await board(freshCode)).status, 409)
  assert.equal((await currentPass()).state, 'ELIGIBLE')
  const rotated = (await call(200, keyPath, { action: 'rotate', keyId: issuedKey.apiKey.id }, developer)).data
  assert.equal((await partner('requests', {}, issuedKey.secret)).status, 401)
  assert.equal((await checkTransit(rotated.secret)).state, 'STUDENT')
  await call(409, keyPath, { action: 'revoke', keyId: issuedKey.apiKey.id }, developer)
  await call(200, keyPath, { action: 'revoke', keyId: rotated.apiKey.id }, developer)
  assert.equal((await partner('requests', {}, rotated.secret)).status, 401)
  const replacementKey = (await call(200, keyPath, { action: 'generate' }, developer)).data
  assert.equal((await checkTransit(replacementKey.secret)).state, 'STANDARD')
  assert.equal((await plan()).state, 'STUDENT')
  const enrollment = status => db.studentProfile.update({ where: { id: first.student.student.id }, data: { enrollmentStatus: status } })
  await enrollment('INACTIVE')
  await call(409, 'student/credentials/prepare', {}, student)
  assert.equal((await plan()).state, 'STANDARD')
  await enrollment('ENROLLED')
  await db.verificationRequest.update({ where: { tokenHash: secretHash(music.token) }, data: { expiresAt: new Date(0) } })
  await request()
  assert.equal((await plan()).state, 'STUDENT')

  const musicServer = spawn(process.execPath, ['../frontend/campus-music/server.mjs'], {
    env: { ...env, KEIWALLET_API_URL: address, CAMPUS_MUSIC_PORT: '0', CAMPUS_MUSIC_CAPACITY: '2', CAMPUS_MUSIC_DB: join(scratch, 'listeners.sqlite') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const staffLink = once(musicServer.stderr, 'data')
  t.after(() => musicServer.kill())
  const [output] = await once(musicServer.stdout, 'data')
  const musicOrigin = output.toString().trim().split(' ').at(-1)
  const [staffOutput] = await staffLink
  const doorKey = staffOutput.toString().trim().split('#').at(-1)
  const membership = (path, cookie) => fetch(musicOrigin + path, {
    method: 'POST', headers: { Origin: musicOrigin, ...(cookie && { Cookie: cookie }) },
  })
  const initial = await membership('/plan')
  const listener = initial.headers.get('set-cookie').split(';')[0]
  assert.equal((await initial.json()).state, 'STANDARD')
  assert.equal((await membership('/reserve/student', listener)).status, 409)
  const general = await (await membership('/reserve/general')).json()
  assert.equal(general.ticket.price, 20000)
  const pending = await (await membership('/verify', listener)).json()
  assert.equal(pending.state, 'WAITING')
  assert.match(pending.qr, /^data:image\/png/)
  const musicToken = new URL(pending.link).hash.slice('#present/'.length)
  await call(204, 'student/wallet/requests/' + musicToken, {
    credentialId: record.id, proof: original.proof('keiwallet:live-verification:v1', musicToken, record.id),
  }, student)
  assert.equal((await (await membership('/plan', listener)).json()).state, 'STUDENT')
  assert.equal((await (await membership('/plan')).json()).state, 'STANDARD')
  await call(200, 'admin/credentials/' + record.id + '/revoke', {}, admin)
  assert.equal((await (await membership('/plan', listener)).json()).state, 'STANDARD')
  assert.equal((await membership('/reserve/student', listener)).status, 409)
  await call(409, 'student/credentials/prepare', {}, student)
  const explorer = (await call(200, 'admin/explorer', undefined, admin)).data
  const revocation = explorer.events.find(event => event.operation === (useBatch ? 'Batch member revoked' : 'Credential revoked'))
  assert.equal(revocation.status, 'Revoked')
  assert.match(revocation.fingerprint, /^0x[a-f0-9]{64}$/)
  assert(!JSON.stringify(explorer).includes(record.studentName))
  const transactionPath = 'admin/explorer?tx=' + revocation.hash
  assert.equal((await call(200, transactionPath, undefined, admin)).data.events.length, 1)
  assert.equal((await call(200, transactionPath, undefined, outsideAdmin)).data.events.length, 0)
  await call(403, transactionPath, undefined, student)
  const renewed = (await issue(201, first.student.student, admin)).data.credential
  const renewalShare = (await call(201, 'student/credentials/' + renewed.id + '/share', {}, student)).data
  assert.equal((await (await membership('/plan', listener)).json()).state, 'STUDENT')

  const booking = await (await membership('/reserve/student', listener)).json()
  assert.equal(booking.ticket.price, 10000)
  assert.ok(booking.ticket.reference)
  assert.match(booking.ticket.qr, /^data:image\/png;base64,/)
  assert.deepEqual(booking.booked, ['2026-12-19'])
  const lookup = await membership('/door/lookup?ref=' + booking.ticket.reference)
  assert.deepEqual(await lookup.json(), { ticket: { show: '2026-12-19', admission: 'Student' } })
  assert.equal((await membership('/reserve/general?show=2027-01-16', listener)).status, 400)
  assert.deepEqual(await (await membership('/reserve/general', listener)).json(), booking)
  const connections = () => call(200, 'student/wallet/connections', undefined, student)
  assert.equal((await connections()).data.apps.length, 1)
  await call(204, 'student/wallet/connections/campus-music/disconnect', {}, outsideStudent)
  assert.equal((await connections()).data.apps.length, 1)
  await call(204, 'student/wallet/connections/campus-music/disconnect', {}, student)
  assert.deepEqual((await connections()).data.apps, [])
  assert.deepEqual(await (await membership('/ticket', listener)).json(), booking)
  const secondBooking = await (await membership('/reserve/general?show=2026-12-26', listener)).json()
  assert.notEqual(secondBooking.ticket.reference, booking.ticket.reference)
  assert.deepEqual(secondBooking.booked, ['2026-12-19', '2026-12-26'])
  const scan = show => fetch(musicOrigin + '/door/admit?show=' + show, {
    method: 'POST', headers: { Origin: musicOrigin, Authorization: 'Bearer ' + doorKey,
      'X-Ticket-Reference': booking.ticket.reference },
  })
  assert.equal((await membership('/door/admit?show=2026-12-19', listener)).status, 403)
  assert.equal((await scan('2026-12-26')).status, 409)
  const scans = await Promise.all([scan('2026-12-19'), scan('2026-12-19')])
  assert.deepEqual(scans.map(response => response.status).sort(), [200, 409])
  const used = await (await membership('/ticket', listener)).json()
  assert.ok(used.ticket.usedAt)
  assert.equal(used.ticket.qr, undefined)
  assert.equal(used.remaining['2026-12-19'], 0)
  assert.equal(used.tickets.length, 2)
  assert.equal(used.tickets[1].usedAt, null)
  assert.deepEqual((await (await membership('/overview')).json()).tickets, [])
  const lastSeat = () => membership('/reserve/general?show=2026-12-26')
  const attempts = await Promise.all([lastSeat(), lastSeat()])
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 409])
  const activities = (await call(200, 'student/credentials/activity', undefined, student)).data.events
  assert.ok(activities.some(event => event.source === 'KeiMusic' && event.outcome === 'Withdrawn'))
  assert.ok(activities.some(event => event.action === 'Enrollment check' && event.outcome === 'VERIFIED'))
  const disconnected = await (await membership('/plan', listener)).json()
  assert.equal(disconnected.state, 'STANDARD')
  assert.ok(Date.parse(disconnected.lastConfirmedAt))
  assert.equal((await plan()).state, 'STANDARD')
  const reconnect = await (await membership('/verify', listener)).json()
  assert.equal(reconnect.state, 'WAITING')
  const fresh = new URL(reconnect.link).hash.slice('#present/'.length)
  await call(204, 'student/wallet/requests/' + fresh, {
    credentialId: renewed.id, proof: original.proof('keiwallet:live-verification:v1', fresh, renewed.id),
  }, student)
  assert.equal((await (await membership('/plan', listener)).json()).state, 'STUDENT')
  assert.equal((await plan()).state, 'STANDARD')

  await registryCommand('suspend', first.school.slug)
  assert.equal((await call(200, 'verify/' + renewalShare.token)).data.result, 'UNTRUSTED')
  await registryCommand('resume', first.school.slug)
  const recoverPath = 'admin/wallet-recovery/' + first.student.student.id
  await call(404, recoverPath, {}, outsideAdmin)
  assert.equal((await call(200, recoverPath, {}, admin)).data.complete, true)
  const revoked = (await call(200, sharedPath)).data
  assert.equal(revoked.result, 'REVOKED')
  await call(409, download, {}, student)
  await independent(exported, 'REVOKED')
  assert.equal((await plan()).state, 'STANDARD')
  assert.equal(useBatch ? await registry.batchRevoked(issuerRef(first.school.id), credentialRef(record.id))
    : (await registry.credentials(credentialRef(record.id))).revoked, true)
  assert.match(revoked.evidence.revocation.hash, /^0x[a-f0-9]{64}$/)
  assert.equal((await read()).verification.result, 'REVOKED')
  await register(original, 409)
  await register(device(), 200)
  const replacement = (await issue(201, first.student.student, admin)).data.credential
  assert.notEqual(replacement.id, record.id)
  assert(replacement.holderBound && replacement.anchorTx)
  const target = (await call(201, 'admin/students', {
    studentNumber: 'BULK', fullName: 'Batch Student', email: 'bulk-' + suffix + '@example.test',
  }, admin)).data.student
  for (const kind of ['ISSUE', 'REVOKE']) {
    const credential = await db.credential.findFirst({ where: { studentId: target.id } })
    const { id } = (await call(202, 'admin/jobs', {
      kind, confirmed: true, targets: [credential?.id ?? target.id], expires: expirationDate,
    }, admin)).data
    for (let i = 0; i < 100; i++) {
      const job = await db.staffJob.findUniqueOrThrow({ where: { id } })
      if (job.state === 'COMPLETE') break
      assert.notEqual(job.state, 'FAILED')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    const record = await db.credential.findFirstOrThrow({ where: { studentId: target.id } })
    const tx = kind === 'ISSUE' ? record.anchorTx : record.revocationTx
    assert.ok(tx)
    const events = (await call(200, 'admin/explorer?tx=' + tx, undefined, admin)).data.events
    assert.equal(events[0].status, kind === 'ISSUE' ? 'Anchored' : 'Revoked')
  }

  if (useBatch) await t.test('100-record job limit and partial retry', async () => {
    const targets = Array.from({ length: 100 }, (_, i) => suffix + '-large-' + i)
    await db.studentProfile.createMany({ data: targets.map((id, i) => ({
      id, institutionId: first.school.id, studentNumber: 'L' + i, fullName: 'Large Batch ' + i,
      email: id + '@example.test',
    })) })
    const submit = async ids => {
      const { id } = (await call(202, 'admin/jobs', {
        kind: 'ISSUE', confirmed: true, targets: ids, expires: expirationDate,
      }, admin)).data
      for (let i = 0; i < 150; i++) {
        const job = await db.staffJob.findUniqueOrThrow({ where: { id } })
        if (['COMPLETE', 'FAILED'].includes(job.state)) return job
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.fail('Batch did not finish.')
    }
    const job = await submit(targets)
    assert.equal(job.state, 'COMPLETE')
    const rows = await db.credential.findMany({ where: { batchJobId: job.id } })
    assert.equal(rows.length, 100)
    assert.ok(rows[0].anchorTx)
    assert.equal(new Set(rows.map(row => row.anchorTx)).size, 1)
    for (const row of rows) {
      const p = row.merkleProof
      assert(await registry.verifyInclusion(p.issuer, p.batch, credentialRef(row.id), digestOf(row), p.index, p.siblings))
    }
    await call(200, 'admin/credentials/' + rows[0].id + '/revoke', {}, admin)
    assert.equal(await db.credential.count({ where: { batchJobId: job.id, revokedAt: null } }), 99)
    const partial = await submit([rows[0].studentId, rows[1].studentId])
    assert.equal(partial.state, 'FAILED')
    assert.deepEqual(partial.failures.map(item => item.id), [rows[1].studentId])
    const replacement = await db.credential.findFirstOrThrow({ where: { batchJobId: partial.id } })
    assert.equal(replacement.merkleProof.size, 1)
    assert.ok(replacement.anchorTx)
  })

  await t.test('one root for ten students, ten proofs, retry and independent revocation', async () => {
    const before = (await call(200, 'admin/analytics', undefined, admin)).data
    const targets = []
    for (let i = 0; i < 10; i++) {
      const row = await db.studentProfile.create({ data: {
        institutionId: first.school.id, studentNumber: 'TREE' + i, fullName: 'Batch Student ' + i,
        email: 'tree-' + suffix + '-' + i + '@example.test',
      } })
      targets.push(row.id)
    }
    const { id: jobId } = (await call(202, 'admin/jobs', {
      kind: 'ISSUE', confirmed: true, targets, expires: expirationDate,
    }, admin)).data
    for (let i = 0; i < 100; i++) {
      const job = await db.staffJob.findUniqueOrThrow({ where: { id: jobId } })
      assert.notEqual(job.state, 'FAILED', JSON.stringify(job.failures))
      if (job.state === 'COMPLETE') break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    const rows = await db.credential.findMany({ where: { batchJobId: jobId } })
    assert.equal(rows.length, 10)
    assert.ok(rows[0].anchorTx)
    assert.equal(new Set(rows.map(r => r.anchorTx)).size, 1)
    const proof = rows[0].merkleProof
    const { batch, root } = proof
    const authority = issuerRef(first.school.id)
    assert.equal((await registry.batches(authority, batch)).root, root)
    assert.equal((await call(200, 'admin/jobs', undefined, admin)).data.jobs.find(j => j.id === jobId).batch.size, 10)
    assert.equal((await call(200, 'admin/explorer?tx=' + rows[0].anchorTx, undefined, admin)).data.events[0].fingerprint, root)
    const stats = (await call(200, 'admin/analytics', undefined, admin)).data
    assert.equal(stats.anchors - before.anchors, 10)
    assert.equal(stats.issuanceTransactions - before.issuanceTransactions, 1)
    const paths = []
    for (const row of rows) {
      const p = row.merkleProof
      assert.equal(p.root, root)
      assert(await registry.verifyInclusion(authority, batch, credentialRef(row.id), digestOf(row), p.index, p.siblings))
      const token = randomBytes(32).toString('base64url')
      await db.credentialShare.create({ data: { tokenHash: secretHash(token), credentialId: row.id,
        expiresAt: new Date(Date.now() + 60000) } })
      paths.push('verify/' + token)
      const result = (await call(200, paths.at(-1))).data
      assert.equal(result.result, 'VERIFIED')
      assert.equal(result.evidence.merkle.root, root)
      if (paths.length === 1) {
        const proofFile = join(scratch, 'proof.json')
        await writeFile(proofFile, JSON.stringify(result.evidence.merkle))
        await run(process.execPath, ['src/checkInclusion.js', proofFile, root])
        await assert.rejects(run(process.execPath, ['src/checkInclusion.js', proofFile, id('wrong')]))
      }
    }
    const row = rows[0]
    const args = [authority, batch, credentialRef(row.id), digestOf(row), proof.index, proof.siblings]
    await assert.rejects(registry.connect(unauthorized).anchorBatch.staticCall(authority, id('other'), root, 10))
    await assert.rejects(registry.connect(issuer).anchorBatch.staticCall(authority, batch, root, 10))
    await assert.rejects(registry.connect(unauthorized).revokeMember.staticCall(...args))
    await assert.rejects(registry.connect(issuer).revokeMember.staticCall(...args.slice(0, 5), []))
    assert.equal(await registry.verifyInclusion(...args.slice(0, 3), id('altered'), ...args.slice(4)), false)
    assert.equal(await registry.verifyInclusion(...args.slice(0, 4), (proof.index + 1) % 10, proof.siblings), false)
    assert.equal(await registry.verifyInclusion(issuerRef(second.school.id), ...args.slice(1)), false)
    const where = { id: row.id }
    await db.credential.update({ where, data: { merkleProof: { ...proof, siblings: [id('wrong')] } } })
    assert.equal((await call(200, paths[0])).data.result, 'INVALID')
    await db.credential.update({ where, data: { merkleProof: proof } })
    // Lost receipt after a successful chain write. One retry must repair all ten.
    await db.credential.updateMany({ where: { batchJobId: jobId }, data: { anchorTx: null, anchorBlock: null } })
    await call(200, 'admin/credentials/' + row.id + '/sync', {}, admin)
    assert.equal(await db.credential.count({ where: { batchJobId: jobId, anchorTx: row.anchorTx } }), 10)
    assert.equal((await registry.queryFilter(registry.filters.BatchAnchored(batch, authority))).length, 1)
    await call(404, 'admin/credentials/' + row.id + '/revoke', {}, outsideAdmin)
    await call(200, 'admin/credentials/' + row.id + '/revoke', {}, admin)
    assert(await registry.verifyInclusion(...args))
    assert(await registry.batchRevoked(authority, credentialRef(row.id)))
    for (const [i, path] of paths.entries()) {
      assert.equal((await call(200, path)).data.result, i === 0 ? 'REVOKED' : 'VERIFIED')
    }

    // A fresh demo deployment changes the domain. Preserve the former receipt
    // and proof, then restore just one new root and the individual revocation.
    env.KEIWALLET_REGISTRY_FILE = join(scratch, 'restored.json')
    await registryCommand('deploy')
    await registryCommand('approve', first.school.slug, '1')
    const restore = () => run(process.execPath, ['src/restoreDemoRegistry.js', first.school.slug], { env })
    await restore()
    await restore()
    const next = JSON.parse(await readFile(env.KEIWALLET_REGISTRY_FILE, 'utf8'))
    const restored = new Contract(next.address, next.abi, provider)
    const current = await db.credential.findUniqueOrThrow({ where })
    const history = (await db.staffJob.findUniqueOrThrow({ where: { id: jobId } })).batchHistory
    assert.equal(history.length, 1)
    assert.equal(history[0].members[0].merkleProof.root, root)
    assert.equal(history[0].members[0].anchorTx, row.anchorTx)
    assert.notEqual(current.merkleProof.root, root)
    assert.equal(await restored.verifyInclusion(...args), false)
    assert(await restored.verifyInclusion(...args.slice(0, 5), current.merkleProof.siblings))
    assert(await restored.batchRevoked(authority, credentialRef(row.id)))
    assert.equal((await restored.queryFilter(restored.filters.BatchAnchored(batch, authority))).length, 1)
    assert.equal((await restored.queryFilter(restored.filters.BatchCredentialRevoked(credentialRef(row.id), authority))).length, 1)
  })
})
