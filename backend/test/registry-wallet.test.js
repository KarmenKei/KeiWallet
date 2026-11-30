import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { Contract, id } from 'ethers'
import { localProvider, issuerRef, credentialRef } from '../src/registry.js'
import { issuerPublicKey } from '../src/issuerKeys.js'
import { signedBytes } from '../src/credentialProof.js'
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
    ...process.env, PORT: '0', NODE_ENV: 'test', KEIWALLET_CHAIN_MODE: 'on',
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
  const record = (await issue(201, first.student.student, admin)).data.credential
  assert(record.chainRequired && record.holderBound)
  const entry = await registry.credentials(credentialRef(record.id))
  assert.equal(entry.issuer, issuerRef(first.school.id))
  assert.match(record.anchorTx, /^0x[a-f0-9]{64}$/)
  const receipt = await provider.getTransactionReceipt(record.anchorTx)
  assert.equal(receipt.status, 1)
  await assert.rejects(registry.connect(unauthorized).revoke.staticCall(credentialRef(record.id)))
  const issuer = await provider.getSigner(1)
  await assert.rejects(registry.connect(await provider.getSigner(0)).approveIssuer.staticCall(
    issuerRef(second.school.id), issuer.address, id('duplicate-signer'),
  ))
  await assert.rejects(registry.connect(issuer).anchor.staticCall(entry.issuer, credentialRef(record.id), entry.digest))
  await call(404, 'admin/credentials/' + record.id + '/revoke', {}, outsideAdmin)

  const share = (await call(201, 'student/credentials/' + record.id + '/share', {}, student)).data
  const sharedPath = 'verify/' + share.token
  const shared = (await call(200, sharedPath)).data
  assert.equal(shared.result, 'VERIFIED')
  assert.equal(shared.checks.walletControl, null)
  assert.equal(shared.evidence.anchor.block, receipt.blockNumber)
  assert.equal(shared.evidence.anchor.hash, record.anchorTx)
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
  assert.equal(reconciled.anchorTx, record.anchorTx)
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

  await registryCommand('suspend', first.school.slug)
  assert.equal((await call(200, sharedPath)).data.result, 'UNTRUSTED')
  await registryCommand('resume', first.school.slug)
  const recoverPath = 'admin/wallet-recovery/' + first.student.student.id
  await call(404, recoverPath, {}, outsideAdmin)
  assert.equal((await call(200, recoverPath, {}, admin)).data.complete, true)
  const revoked = (await call(200, sharedPath)).data
  assert.equal(revoked.result, 'REVOKED')
  assert.equal((await registry.credentials(credentialRef(record.id))).revoked, true)
  assert.match(revoked.evidence.revocation.hash, /^0x[a-f0-9]{64}$/)
  assert.equal((await read()).verification.result, 'REVOKED')
  await register(original, 409)
  await register(device(), 200)
  const replacement = (await issue(201, first.student.student, admin)).data.credential
  assert.notEqual(replacement.id, record.id)
  assert(replacement.holderBound && replacement.anchorTx)
})
