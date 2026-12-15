import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

process.env.KEIWALLET_CHAIN_MODE = 'qbft'
process.env.KEIWALLET_GOVERNANCE = '0'
const tmp = mkdtempSync(resolve('blockchain/.consortium/export-'))
process.env.KEIWALLET_CONSORTIUM_DIR = tmp + '/network'
const { nodes, account, campuses, config, chainId } = await import('../src/consortium.js')
const { start, stop, ready } = await import('../../blockchain/scripts/consortium.mjs')
const shutdown = () => Promise.all(nodes.map(stop))
try {
  execFileSync(process.execPath, ['blockchain/scripts/consortium.mjs', 'init'])
  nodes.forEach(start)
  await ready()
  execFileSync(process.execPath, ['src/manageRegistry.js','deploy'], { cwd: 'backend', stdio: 'inherit' })
  const { checkedRegistry, issuerRef, issuerKeyHash, credentialRef, makeProofs, publishRoot,
    synchronizeRegistry, inspectRegistry, deployment } = await import('../src/registry.js')
  const { digestOf, signedBytes } = await import('../src/credentialProof.js')
  const { portableCredential } = await import('../src/portableCredential.js')
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const institution = { id: 'campus', issuerPublicKey: publicKey.export({type:'spki', format:'der'}).toString('base64url') }
  const contract = await checkedRegistry()
  const admin = contract.connect(account('operator', contract.runner))
  const ref = issuerRef(institution.id)
  await (await admin.approveIssuer(ref, config().accounts[campuses[0]], issuerKeyHash(institution.issuerPublicKey))).wait(1, 20000)
  const records = [0,1,2,3].map(i => {
    const r = { id: 'credential-' + i, kind: i ? 'ENROLLMENT' : 'DIPLOMA', detail: i ? null : 'Computing',
      studentName: 'Demo Student', studentId: 'student-' + i, institutionId: institution.id, issuerName: 'Demo Campus',
      issueDate: '2025-01-01', expirationDate: '2099-01-01', holderPublicKey: null,
      institution, chainRequired: true, batchJobId: i ? 'job' : null }
    r.signature = sign(null, signedBytes(r), privateKey).toString('base64url')
    return r
  })
  const paths = makeProofs('job', institution, records.slice(1).map(r => ({ reference: credentialRef(r.id), digest: digestOf(r) })))
  paths.forEach((path,i) => { records[i+1].merkleProof = path })
  await publishRoot(institution, paths[0])
  await synchronizeRegistry(records[0], digestOf(records[0]))
  const docs = await Promise.all(records.map(async r => {
    const { evidence } = await inspectRegistry(r, digestOf(r))
    return portableCredential(r, { ...evidence, deploymentId: deployment.id })
  }))
  const trust = { chainId, validators: config().validators, ports: [18545,18546,18547,18548],
    genesis: deployment.genesisHash, deploymentId: deployment.id, codeHash: deployment.codeHash,
    address: deployment.address, blockNumber: deployment.blockNumber }
  function check(doc, expected, pins = trust) {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { verifyDocument } from './verify.js'
      import { readFileSync } from 'node:fs'
      const [doc, trust] = JSON.parse(readFileSync(0, 'utf8'))
      console.log((await verifyDocument(doc, trust)).result)
    `], { cwd: 'verifier', env: {}, input: JSON.stringify([doc, pins]), timeout: 15000 })
    assert.equal(output.toString().trim(), expected)
    console.log(doc.credential.id, expected)
  }
  for (const doc of docs) check(doc, 'VERIFIED')
  const altered = structuredClone(docs[1])
  altered.credential.studentName = 'Altered'
  check(altered, 'INVALID')
  const forged = structuredClone(docs[3])
  forged.batch.siblings[0] = forged.batch.root
  check(forged, 'INVALID')
  check({ ...docs[0], rpc: 'ignored' }, 'INVALID')
  check(docs[0], 'WRONG_DEPLOYMENT', { ...trust, deploymentId: 'wrong' })
  check(docs[0], 'STATUS_UNKNOWN', { ...trust, codeHash: 'wrong' })
  await (await admin.setIssuerActive(ref, false)).wait(1, 20000)
  check(docs[1], 'SUSPENDED')
  await (await admin.setIssuerActive(ref, true)).wait(1, 20000)
  for (const r of records.slice(0,2)) {
    await synchronizeRegistry({ ...r, revokeRequestedAt: new Date() }, digestOf(r))
  }
  check(docs[0], 'REVOKED')
  check(docs[1], 'REVOKED')
  check(docs[2], 'VERIFIED')
  await shutdown()
  check(docs[2], 'STATUS_UNKNOWN')
} finally {
  await shutdown()
  rmSync(tmp, { recursive: true })
}
