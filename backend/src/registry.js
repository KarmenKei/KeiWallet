import { readFileSync } from 'node:fs'
import { Contract, FetchRequest, JsonRpcProvider, ZeroHash, id, sha256 } from 'ethers'
import { RequestError } from './security.js'

export const deploymentFile = process.env.KEIWALLET_REGISTRY_FILE ?? '../blockchain/.deployment.json'
export const artifactFile = '../blockchain/artifacts/contracts/CredentialRegistry.sol/CredentialRegistry.json'

export function localProvider() {
  const url = new URL(process.env.KEIWALLET_CHAIN_RPC ?? 'http://127.0.0.1:8545')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.protocol !== 'http:') {
    throw new Error('The demo registry requires a loopback Hardhat RPC endpoint.')
  }
  const request = new FetchRequest(url.href)
  request.timeout = 5000
  return new JsonRpcProvider(request, 31337, { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 })
}

function loadDeployment() {
  if (process.env.KEIWALLET_CHAIN_MODE === 'off') return null
  try {
    return JSON.parse(readFileSync(deploymentFile, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

export const deployment = loadDeployment()
const provider = deployment ? localProvider() : null
const registry = deployment ? new Contract(deployment.address, deployment.abi, provider) : null
export const registryEnabled = Boolean(registry)
export const issuerRef = (institutionId) => id('keiwallet:issuer:' + institutionId)
export const credentialRef = (credentialId) => id('keiwallet:credential:' + credentialId)
export const issuerKeyHash = (key) => sha256(Buffer.from(key, 'base64url'))
export const credentialDigest = (bytes, signature) => sha256(Buffer.concat([bytes, Buffer.from(signature, 'base64url')]))

export async function checkedRegistry() {
  if (!registry || await registry.deploymentId() !== deployment.id) {
    throw new RequestError(503, 'The configured Hardhat registry is unavailable.')
  }
  return registry
}

export async function requireApprovedInstitution(institution) {
  try {
    const contract = await checkedRegistry()
    const issuer = await contract.issuers(issuerRef(institution.id))
    if (!issuer.active || issuer.keyHash !== issuerKeyHash(institution.issuerPublicKey)) {
      throw new RequestError(409, 'This university needs registry approval before issuing credentials.')
    }
    return issuer
  } catch (error) {
    if (error instanceof RequestError) throw error
    throw new RequestError(503, 'The local blockchain could not confirm issuer approval.')
  }
}

async function eventReceipt(contract, event, reference) {
  const logs = await contract.queryFilter(contract.filters[event](reference), deployment.blockNumber)
  const log = logs.at(-1)
  if (!log) throw new Error('The registry entry has no transaction event.')
  return { hash: log.transactionHash, block: log.blockNumber }
}

export async function synchronizeRegistry(record, digest) {
  const contract = await checkedRegistry()
  const approval = await requireApprovedInstitution(record.institution)
  const writer = contract.connect(await provider.getSigner(approval.signer))
  const reference = credentialRef(record.id)
  const issuer = issuerRef(record.institutionId)
  let entry = await contract.credentials(reference)
  if (entry.digest === ZeroHash) {
    const tx = await writer.anchor(issuer, reference, digest)
    await tx.wait()
    entry = await contract.credentials(reference)
  }
  if (entry.digest !== digest || entry.issuer !== issuer) throw new Error('The registry anchor does not match this credential.')
  const anchor = await eventReceipt(contract, 'CredentialAnchored', reference)
  let revoke = null
  if (record.revokeRequestedAt || record.revokedAt || entry.revoked) {
    if (!entry.revoked) {
      const tx = await writer.revoke(reference)
      await tx.wait()
    }
    revoke = await eventReceipt(contract, 'CredentialRevoked', reference)
  }
  return { anchor, revoke }
}

export async function inspectRegistry(record, digest) {
  if (!record.chainRequired) return { issuerApproved: null, matched: null, revoked: null, evidence: null }
  try {
    const contract = await checkedRegistry()
    const reference = credentialRef(record.id)
    const expected = issuerRef(record.institutionId)
    const [issuer, entry] = await Promise.all([contract.issuers(expected), contract.credentials(reference)])
    const matched = entry.issuer === expected && entry.digest === digest
    const anchor = matched ? await eventReceipt(contract, 'CredentialAnchored', reference) : null
    const revocation = matched && entry.revoked ? await eventReceipt(contract, 'CredentialRevoked', reference) : null
    return {
      issuerApproved: issuer.active && issuer.keyHash === issuerKeyHash(record.institution.issuerPublicKey),
      matched, revoked: matched && entry.revoked,
      evidence: { address: deployment.address, chainId: 31337, anchor, revocation },
    }
  } catch {
    return { issuerApproved: null, matched: null, revoked: null, evidence: null }
  }
}
