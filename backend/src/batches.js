import { db } from './db.js'
import { digestOf } from './credentialProof.js'
import { credentialRef, deployment, makeProofs, publishRoot, validMember } from './registry.js'

const member = row => ({ reference: credentialRef(row.id), digest: digestOf(row) })

export async function saveProofs(tx, jobId, institution, rows) {
  const proofs = makeProofs(jobId, institution, rows.map(member))
  for (const [i, row] of rows.entries()) {
    await tx.credential.update({ where: { id: row.id }, data: {
      batchJobId: jobId, merkleProof: proofs[i], anchorTx: null, anchorBlock: null,
      revocationTx: null, revocationBlock: null,
    } })
  }
}

// Only the explicit local-network restore may replace a deployment-bound proof.
// Keep the previous evidence alongside the immutable job membership.
export async function restoreProofs(jobId, institutionId) {
  await db.$transaction(async tx => {
    const job = await tx.staffJob.findFirstOrThrow({ where: { id: jobId, institutionId } })
    const rows = await readMembers(tx, jobId, institutionId, true)
    const previous = rows[0].merkleProof
    if (previous.deploymentId === deployment.id && previous.address === deployment.address) return
    const history = { members: rows.map(({ id, merkleProof, anchorTx, anchorBlock, revocationTx, revocationBlock }) =>
      ({ id, merkleProof, anchorTx, anchorBlock, revocationTx, revocationBlock })) }
    await tx.staffJob.update({ where: { id: jobId }, data: { batchHistory: [...job.batchHistory, history] } })
    await saveProofs(tx, jobId, rows[0].institution, rows)
  }, { isolationLevel: 'Serializable', timeout: 30000 })
}

async function readMembers(client, jobId, institutionId, restoring = false) {
  const rows = await client.credential.findMany({
    where: { batchJobId: jobId, institutionId }, include: { institution: true },
  })
  rows.sort((a, b) => a.merkleProof.index - b.merkleProof.index)
  const first = rows[0]?.merkleProof
  const target = restoring && first ? { address: first.address, id: first.deploymentId } : deployment
  if (rows.length !== first?.size || !rows.every((row, i) => row.merkleProof.index === i &&
      row.merkleProof.size === rows.length && row.merkleProof.root === first.root &&
      validMember(row, digestOf(row), target))) throw new Error('Batch membership mismatch.')
  return rows
}

export async function syncBatch(jobId, institutionId) {
  const rows = await readMembers(db, jobId, institutionId)
  const { hash, block } = await publishRoot(rows[0].institution, rows[0].merkleProof)
  await db.credential.updateMany({
    where: { batchJobId: jobId, institutionId },
    data: { anchorTx: hash, anchorBlock: block },
  })
}
