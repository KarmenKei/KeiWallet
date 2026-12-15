import { governed, qbft, health, chainId } from './consortium.js'
import { Router } from 'express'
import { allow, requireSession } from './session.js'
import { checkedRegistry, deployment, issuerRef, supportsBatches } from './registry.js'
import { RequestError } from './security.js'

export const explorer = Router()
explorer.get('/network', requireSession, allow('ADMIN', 'REGISTRAR', 'AUDITOR'), async (req, res) => {
  res.json(qbft ? { qbft, governance: governed && req.account.role === 'ADMIN', ...await health(deployment.genesisHash) } : { qbft })
})
explorer.get('/', requireSession, allow('ADMIN', 'REGISTRAR', 'AUDITOR'), async (req, res) => {
  const { before, tx } = req.query
  if ((before !== undefined && !/^\d{1,10}$/.test(String(before))) ||
      (tx !== undefined && (typeof tx !== 'string' || !/^0x[\da-f]{64}$/i.test(tx)))) {
    throw new RequestError(400, 'Enter a complete transaction hash or a valid block number.')
  }
  try {
    const registry = await checkedRegistry()
    const provider = registry.runner
    const issuer = issuerRef(req.account.institutionId)
    const head = await provider.getBlockNumber()
    const receipt = tx && await provider.getTransactionReceipt(tx)
    const end = tx ? receipt?.blockNumber ?? -1 : Math.min(head, Number(before ?? head))
    const start = Math.max(deployment.blockNumber, end - (tx ? 0 : 19))
    const logs = start > end ? [] : await Promise.all([
      registry.filters.CredentialAnchored(null, issuer), registry.filters.CredentialRevoked(null, issuer),
      registry.filters.IssuerApproval(issuer),
      ...(governed ? [registry.filters.EmergencyRevoked(null, issuer)] : []),
      ...(supportsBatches ? [registry.filters.BatchAnchored(null, issuer),
        registry.filters.BatchCredentialRevoked(null, issuer)] : []),
    ].map(filter => registry.queryFilter(filter, start, end)))
    const events = await Promise.all(logs.flat().filter(log => !tx || log.transactionHash === tx.toLowerCase())
      .sort((a, b) => b.blockNumber - a.blockNumber || b.index - a.index)
      .map(async log => {
        if (log.eventName === 'EmergencyRevoked') return {
          hash: log.transactionHash, block: log.blockNumber, timestamp: (await log.getBlock()).timestamp * 1000,
          operation: 'Council revocation', fingerprint: log.args.credential, status: 'Revoked',
        }
        if (log.args.batch) {
          const revoked = log.eventName === 'BatchCredentialRevoked'
          return {
            hash: log.transactionHash, block: log.blockNumber, timestamp: (await log.getBlock()).timestamp * 1000,
            operation: revoked ? 'Batch member revoked' : 'Merkle batch · ' + log.args.size + ' credentials',
            fingerprint: log.args.root ?? log.args.digest, status: revoked ? 'Revoked' : 'Anchored',
          }
        }
        const [block, entry] = await Promise.all([log.getBlock(), log.args.credential
          ? registry.credentials(log.args.credential, { blockTag: head }) : registry.issuers(issuer, { blockTag: head })])
        return {
          hash: log.transactionHash, block: log.blockNumber, timestamp: block.timestamp * 1000,
          operation: log.eventName === 'IssuerApproval' ? (log.args.active ? 'Issuer enabled' : 'Issuer suspended')
            : log.eventName === 'CredentialRevoked' ? 'Credential revoked' : 'Credential anchored',
          fingerprint: entry.digest ?? entry.keyHash,
          status: log.args.credential ? (entry.revoked ? 'Revoked' : 'Anchored') : (entry.active ? 'Approved' : 'Suspended'),
        }
      }))
    res.json({ address: deployment.address, chainId, head, issuer: req.account.institution.name,
      events, start, end, next: !tx && start > deployment.blockNumber ? start - 1 : null })
  } catch {
    throw new RequestError(503, 'Registry unavailable. Check the local network and retry.')
  }
})
