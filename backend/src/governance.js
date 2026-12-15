import { Router } from 'express'
import { Contract, ZeroAddress, ZeroHash, isHexString } from 'ethers'
import { account, campuses, config, rotations } from './consortium.js'
import { checkedRegistry, deployment, issuerRef, issuerKeyHash, credentialRef } from './registry.js'
import { db } from './db.js'
import { requireSession, requireAdmin } from './session.js'
import { RequestError } from './security.js'

const actions = ['Admit', 'Suspend', 'Reinstate', 'Rotate', 'Compromise', 'Emergency revoke']
export const governance = Router()
governance.use(requireSession, requireAdmin)

async function context(req) {
  const schools = await db.institution.findMany({ where: { slug: { in: campuses } },
    select: { id: true, slug: true, issuerPublicKey: true, name: true } })
  const school = schools.find(s => s.id === req.account.institutionId)
  if (!school) throw new RequestError(403, 'This institution has no council seat.')
  const registry = await checkedRegistry()
  const { address, abi } = deployment.council
  const council = new Contract(address, abi, registry.runner)
  const { accounts } = config()
  const governor = 'governor-' + school.slug
  if (!await council.member(accounts[governor])) throw new RequestError(403, 'Unknown council key.')
  return { schools, school, governor, registry, council, accounts }
}

// Mirror finalized emergency actions into the wallet's issuance history. A restart
// retries missed updates without relying on any signer from the suspended issuer.
export async function reconcileEmergency(registry, from = deployment.blockNumber, to = 'latest') {
  const events = await registry.queryFilter(registry.filters.EmergencyRevoked(), from, to)
  if (!events.length) return
  const schools = await db.institution.findMany({ select: { id: true } })
  for (const school of schools) {
    const ref = issuerRef(school.id)
    const revoked = new Map(events.filter(e => e.args.issuer === ref).map(e => [e.args.credential, e]))
    if (!revoked.size) continue
    let cursor
    while (revoked.size) {
      const rows = await db.credential.findMany({
        where: { institutionId: school.id, revokedAt: null, anchorTx: { not: null }, id: { gt: cursor } },
        select: { id: true }, orderBy: { id: 'asc' }, take: 500,
      })
      if (!rows.length) break
      for (const { id } of rows) {
        const key = credentialRef(id)
        const event = revoked.get(key)
        if (!event) continue
        await db.credential.updateMany({ where: { id, revokedAt: null }, data: {
          revokedAt: new Date((await event.getBlock()).timestamp * 1000), revokeRequestedAt: null,
          revokedByName: 'University council', revokedById: null,
          revocationTx: event.transactionHash, revocationBlock: event.blockNumber,
        } })
        revoked.delete(key)
      }
      cursor = rows.at(-1).id
    }
  }
}

governance.get('/', async (req, res) => {
  const { schools, school, governor, registry, council, accounts } = await context(req)
  const from = deployment.blockNumber
  const head = await registry.runner.getBlock('latest')
  const [proposals, approvals, changes] = await Promise.all([
    council.queryFilter(council.filters.Proposed(), from, head.number),
    council.queryFilter(council.filters.Approved(), from, head.number),
    registry.queryFilter(registry.filters.SignerChanged(), from, head.number),
  ])
  const institutions = await Promise.all(schools.map(async s => {
    const ref = issuerRef(s.id)
    const { signer, active } = await registry.issuers(ref, { blockTag: head.number })
    return { ref, name: s.name, slug: s.slug, signer, status: signer === ZeroAddress ? 'Pending' : active ? 'Active' : 'Suspended',
      history: changes.filter(e => e.args.issuer === ref).map(e => ({
        signer: e.args.previous, compromised: e.args.compromised, block: e.blockNumber,
      })) }
  }))
  const items = await Promise.all(proposals.reverse().slice(0, 30).map(async event => {
    const id = event.args.proposal
    const options = { blockTag: head.number }
    const p = await council.proposals(id, options)
    const votes = approvals.filter(e => e.args.proposal === id).map(e => e.args.voter)
    const state = p.executed ? 'Executed' : p.deadline <= head.timestamp ? 'Expired'
      : p.revision !== await council.revision(p.issuer, options) ? 'Superseded' : 'Open'
    return { id, state, action: actions[Number(p.action)], target: institutions.find(s => s.ref === p.issuer)?.name,
      deadline: Number(p.deadline) * 1000, voted: votes.includes(accounts[governor]),
      voters: votes.map(v => schools.find(s => accounts['governor-' + s.slug] === v)?.name ?? v),
      signer: p.signer === ZeroAddress ? null : p.signer, value: p.value === ZeroHash ? null : p.value }
  }))
  res.json({ voter: school.name, institutions, items, council: council.target })
})

governance.post('/', async (req, res) => {
  const { governor, registry, council, schools, accounts } = await context(req)
  const writer = council.connect(account(governor, registry.runner))
  const { proposal, action, slug, reference } = req.body ?? {}
  let submit
  if (proposal !== undefined) {
    if (!isHexString(proposal, 32)) throw new RequestError(400, 'Invalid proposal ID.')
    submit = () => writer.approve(proposal)
  } else {
    const school = schools.find(s => s.slug === slug)
    if (!school || !actions.includes(action)) throw new RequestError(400, 'Select an institution and action.')
    const ref = issuerRef(school.id)
    let signer = ZeroAddress
    let value = ZeroHash
    if (action === 'Admit') {
      signer = accounts[slug]
      value = issuerKeyHash(school.issuerPublicKey)
    } else if (action === 'Rotate' || action === 'Compromise') {
      const history = await registry.queryFilter(registry.filters.SignerChanged(ref), deployment.blockNumber)
      signer = accounts[rotations(slug)[history.length]]
      if (!signer) throw new RequestError(409, 'The demo has no unused replacement keys.')
    } else if (action === 'Emergency revoke') {
      if (typeof reference !== 'string' || !reference.trim()) throw new RequestError(400, 'Enter a credential ID.')
      const record = await db.credential.findFirst({ where: { id: reference.trim(), institutionId: school.id,
        anchorTx: { not: null }, revokedAt: null }, select: { id: true } })
      if (!record) throw new RequestError(400, 'No matching anchored credential for this issuer.')
      value = credentialRef(record.id)
    }
    const deadline = Math.floor(Date.now() / 1000) + 86400
    submit = () => writer.propose(actions.indexOf(action), ref, signer, value, deadline)
  }
  try {
    const tx = await submit()
    // A sleeping laptop can delay polling even after a block has finalized.
    const receipt = await tx.wait(1, 20000).catch(async error => {
      if (error.code !== 'TIMEOUT') throw error
      const confirmed = await registry.runner.getTransactionReceipt(tx.hash)
      if (!confirmed || confirmed.status !== 1) throw error
      return confirmed
    })
    if (receipt.logs.some(log => log.topics[0] === registry.interface.getEvent('EmergencyRevoked').topicHash)) {
      await reconcileEmergency(registry, receipt.blockNumber, receipt.blockNumber)
    }
    res.json({ hash: receipt.hash, block: receipt.blockNumber })
  } catch (error) {
    if (error.code === 'CALL_EXCEPTION') throw new RequestError(409, 'The council rejected this action. Refresh and check the issuer status and previous votes.')
    throw new RequestError(503, 'Vote confirmation unavailable. Refresh before trying again.')
  }
})
