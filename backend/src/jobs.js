import { Router } from 'express'
import { db } from './db.js'
import { issueCredential, revokeCredential } from './credentials.js'
import { allow, requireSession } from './session.js'
import { RequestError } from './security.js'

export const jobs = Router()
jobs.use(requireSession)
const writers = allow('ADMIN', 'REGISTRAR')
const kinds = ['ISSUE', 'REVOKE']

jobs.get('/', allow('ADMIN', 'REGISTRAR', 'AUDITOR'), async (req, res) => {
  const rows = await db.staffJob.findMany({
    where: { institutionId: req.account.institutionId }, orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, kind: true, state: true, total: true, processed: true, pending: true,
      failures: true, actorId: true, createdAt: true, updatedAt: true },
  })
  const actors = await db.account.findMany({ where: { institutionId: req.account.institutionId,
    id: { in: rows.map(row => row.actorId) } }, select: { id: true, fullName: true } })
  const names = new Map(actors.map(actor => [actor.id, actor.fullName]))
  res.json({ jobs: rows.map(({ actorId, ...row }) => ({ ...row, actor: names.get(actorId) ?? 'Roster worker' })) })
})

async function enqueue(account, kind, targets, expires) {
  if (!kinds.includes(kind) || !Array.isArray(targets) || targets.length < 1 || targets.length > 100 ||
    targets.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) || new Set(targets).size !== targets.length) {
    throw new RequestError(400, 'Select between 1 and 100 distinct records.')
  }
  if (kind === 'ISSUE' && (typeof expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expires)
    || !Number.isFinite(Date.parse(expires)) || new Date(expires).toISOString().slice(0, 10) !== expires
    || expires <= new Date().toISOString().slice(0, 10))) throw new RequestError(400, 'Choose a future expiration date.')
  const institutionId = account.institutionId
  const model = kind === 'ISSUE' ? db.studentProfile : db.credential
  if (await model.count({ where: { institutionId, id: { in: targets } } }) !== targets.length) {
    throw new RequestError(404, 'One or more selected records were not found.')
  }
  return db.staffJob.create({ data: { institutionId, actorId: account.id, kind, targets,
    total: targets.length, expires: kind === 'ISSUE' ? expires : null }, select: { id: true } })
}

jobs.post('/', writers, async (req, res) => {
  const { kind, targets, expires, confirmed } = req.body ?? {}
  if (confirmed !== true) throw new RequestError(400, 'Review and confirm this batch first.')
  res.status(202).json(await enqueue(req.account, kind, targets, expires))
})

jobs.post('/:id/retry', writers, async (req, res) => {
  const job = await db.staffJob.findFirst({ where: { id: req.params.id, institutionId: req.account.institutionId, state: 'FAILED' } })
  if (!job) throw new RequestError(404, 'Failed job not found.')
  if (job.kind === 'SYNC') {
    const result = await db.staffJob.updateMany({ where: { id: job.id, state: 'FAILED' }, data: { state: 'RETRY' } })
    if (!result.count) throw new RequestError(409, 'Retry already requested.')
    return res.status(202).json({ id: job.id })
  }
  if (job.kind === 'IMPORT') throw new RequestError(400, 'Preview the corrected file in Students.')
  const targets = job.failures.map(item => item.id)
  res.status(202).json(await enqueue(req.account, job.kind, targets, job.expires))
})

async function execute(job) {
  const where = { id: job.id }
  const failures = [...job.failures]
  let pending = job.pending
  for (let i = job.processed; i < job.total; i++) {
    const id = job.targets[i]
    try {
      const actor = await db.account.findFirst({
        where: { id: job.actorId, institutionId: job.institutionId, disabled: false, role: { in: ['ADMIN', 'REGISTRAR'] } },
        select: { id: true, fullName: true, institutionId: true },
      })
      if (!actor) throw new RequestError(403, 'Staff permission withdrawn.')
      const record = job.kind === 'ISSUE' ? await issueCredential(actor, {
        studentId: id, issueDate: new Date().toISOString().slice(0, 10), expirationDate: job.expires,
      }, true) : await revokeCredential(actor, id)
      if (record.chainRequired && (!record.anchorTx || record.revokeRequestedAt)) pending++
    } catch (error) {
      failures.push({ id, reason: error instanceof RequestError ? error.message : 'Processing failed. Review the record before retrying.' })
    }
    await db.staffJob.update({ where, data: { processed: i + 1, failures, pending } })
  }
  await db.staffJob.update({ where, data: { state: failures.length ? 'FAILED' : 'COMPLETE' } })
}

// Single local API worker. A replay after restart rechecks duplicate issuance and revocation.
export async function startJobs() {
  await db.staffJob.updateMany({ where: { state: 'RUNNING', kind: { in: kinds } }, data: { state: 'QUEUED' } })
  let stopped = false
  let timer
  async function tick() {
    try {
      const job = await db.staffJob.findFirst({ where: { state: 'QUEUED', kind: { in: kinds } }, orderBy: { createdAt: 'asc' } })
      if (job) {
        const claim = await db.staffJob.updateMany({ where: { id: job.id, state: 'QUEUED' }, data: { state: 'RUNNING' } })
        if (claim.count) await execute(job)
      }
    } catch (error) { console.error('Job worker error', error.code ?? error.name) }
    if (!stopped) timer = setTimeout(tick, 1000)
  }
  void tick()
  return () => { stopped = true; clearTimeout(timer) }
}
