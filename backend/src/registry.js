import { governed, chainId, qbft, home, health, rpc, config } from './consortium.js'
import { issuerSigner } from './issuerSigner.js'
import { batchDomain, batchRef, buildTree, verifyPath, leafHash } from './merkle.js'
import { readFileSync } from 'node:fs'
import { Contract, FetchRequest, JsonRpcProvider, ZeroHash, id, sha256, getCreateAddress, keccak256 } from 'ethers'
import { RequestError } from './security.js'

export const deploymentFile = qbft ? home + '/deployment.json' : process.env.KEIWALLET_REGISTRY_FILE ?? '../blockchain/.deployment.json'
export const artifactFile = '../blockchain/' + (qbft ? '.consortium/' : '') + 'artifacts/contracts/CredentialRegistry.sol/CredentialRegistry.json'

export function localProvider(node = 1) {
  const url = new URL(qbft ? rpc(node) : process.env.KEIWALLET_CHAIN_RPC ?? 'http://127.0.0.1:8545')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.protocol !== 'http:') {
    throw new Error('The demo registry requires a loopback Hardhat RPC endpoint.')
  }
  const request = new FetchRequest(url.href)
  request.timeout = 5000
  return new JsonRpcProvider(request, chainId, { pollingInterval: 500, staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 })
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
if (qbft && !deployment && !process.argv[1]?.endsWith('/manageRegistry.js')) {
  throw new Error('Missing QBFT deployment. Run npm run consortium:setup first.')
}
const providers = new Map()
const provider = deployment && !qbft ? localProvider() : null
const registry = deployment ? new Contract(deployment.address, deployment.abi, provider) : null
export const registryEnabled = Boolean(registry)
export const supportsBatches = Boolean(registry?.interface.hasFunction('anchorBatch'))
export const issuerRef = (institutionId) => id('keiwallet:issuer:' + institutionId)
export const credentialRef = (credentialId) => id('keiwallet:credential:' + credentialId)
export const issuerKeyHash = (key) => sha256(Buffer.from(key, 'base64url'))
export const credentialDigest = (bytes, signature) => sha256(Buffer.concat([bytes, Buffer.from(signature, 'base64url')]))

export async function checkedRegistry() {
  if (qbft) {
    const status = await health(deployment.genesisHash)
    const factory = getCreateAddress({ from: config().accounts.operator, nonce: 0 })
    const expected = governed ? getCreateAddress({ from: factory, nonce: 1 }) : factory
    if (!status.ready || deployment.chainId !== chainId || deployment.address !== expected ||
        deployment.genesisHash !== status.genesis) throw new RequestError(503, 'No fresh QBFT quorum for this deployment.')
    if (!providers.has(status.node)) providers.set(status.node, localProvider(status.node))
    const runner = providers.get(status.node)
    const contract = registry.connect(runner)
    if (keccak256(await runner.getCode(expected)) !== deployment.codeHash || await contract.deploymentId() !== deployment.id) {
      throw new RequestError(503, 'The deployed registry does not match its manifest.')
    }
    if (governed && (deployment.council?.address !== factory || await contract.operator() !== factory ||
      keccak256(await runner.getCode(factory)) !== deployment.council.codeHash)) {
      throw new RequestError(503, 'The university council does not match its manifest.')
    }
    return contract
  }
  if (!registry || await registry.deploymentId() !== deployment.id) {
    throw new RequestError(503, 'The configured Hardhat registry is unavailable.')
  }
  return registry
}

export async function requireApprovedInstitution(institution, registryContract) {
  try {
    const contract = registryContract ?? await checkedRegistry()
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

async function eventReceipt(contract, event, ...args) {
  const logs = await contract.queryFilter(contract.filters[event](...args), deployment.blockNumber)
  const log = logs.at(-1)
  if (!log && governed && event === 'BatchCredentialRevoked') return eventReceipt(contract, 'EmergencyRevoked', ...args)
  if (!log) throw new Error('The registry entry has no transaction event.')
  return { hash: log.transactionHash, block: log.blockNumber }
}

export async function synchronizeRegistry(record, digest) {
  const contract = await checkedRegistry()
  const approval = await requireApprovedInstitution(record.institution, contract)
  const writer = contract.connect(qbft ? issuerSigner(approval.signer, contract.runner) : await provider.getSigner(approval.signer))
  const reference = credentialRef(record.id)
  const issuer = issuerRef(record.institutionId)
  if (record.batchJobId) {
    const { batch, index, siblings } = record.merkleProof
    if (!validMember(record, digest, deployment) ||
        !await writer.verifyInclusion(issuer, batch, reference, digest, index, siblings)) {
      throw new Error('Credential is not in the registered batch.')
    }
    const anchor = await eventReceipt(contract, 'BatchAnchored', batch, issuer)
    const revoked = await writer.batchRevoked(issuer, reference)
    let revoke = null
    if (record.revokeRequestedAt || record.revokedAt || revoked) {
      if (!revoked) await (await writer.revokeMember(issuer, batch, reference, digest, index, siblings)).wait(1, 20000)
      revoke = await eventReceipt(contract, 'BatchCredentialRevoked', reference, issuer)
    }
    return { anchor, revoke }
  }
  let entry = await contract.credentials(reference)
  if (entry.digest === ZeroHash) {
    const tx = await writer.anchor(issuer, reference, digest)
    await tx.wait(1, 20000)
    entry = await contract.credentials(reference)
  }
  if (entry.digest !== digest || entry.issuer !== issuer) throw new Error('The registry anchor does not match this credential.')
  const anchor = await eventReceipt(contract, 'CredentialAnchored', reference)
  let revoke = null
  if (record.revokeRequestedAt || record.revokedAt || entry.revoked) {
    if (!entry.revoked) {
      const tx = await writer.revoke(reference)
      await tx.wait(1, 20000)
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
    if (record.batchJobId) {
      const proof = record.merkleProof
      const batch = batchRef(record.batchJobId)
      const [issuer, entry, revoked] = await Promise.all([
        contract.issuers(expected), contract.batches(expected, batch), contract.batchRevoked(expected, reference),
      ])
      const matched = validMember(record, digest, deployment) && entry.root === proof.root && entry.size === BigInt(proof.size)
      const anchor = matched ? await eventReceipt(contract, 'BatchAnchored', batch, expected) : null
      const revocation = matched && revoked ? await eventReceipt(contract, 'BatchCredentialRevoked', reference, expected) : null
      return {
        issuerApproved: issuer.active && issuer.keyHash === issuerKeyHash(record.institution.issuerPublicKey),
        matched, revoked: matched && revoked,
        evidence: { address: deployment.address, chainId, anchor, revocation,
          ...(matched && { merkle: { ...proof, reference, digest,
            leaf: leafHash(batchDomain(proof), proof.size, proof.index, { reference, digest }) } }) },
      }
    }
    const [issuer, entry] = await Promise.all([contract.issuers(expected), contract.credentials(reference)])
    const matched = entry.issuer === expected && entry.digest === digest
    const anchor = matched ? await eventReceipt(contract, 'CredentialAnchored', reference) : null
    const revocation = matched && entry.revoked ? await eventReceipt(contract, 'CredentialRevoked', reference) : null
    return {
      issuerApproved: issuer.active && issuer.keyHash === issuerKeyHash(record.institution.issuerPublicKey),
      matched, revoked: matched && entry.revoked,
      evidence: { address: deployment.address, chainId, anchor, revocation },
    }
  } catch {
    return { issuerApproved: null, matched: null, revoked: null, evidence: null }
  }
}

export function makeProofs(jobId, institution, members) {
  const context = {
    version: 1, chainId, address: deployment.address, deploymentId: deployment.id,
    issuer: issuerRef(institution.id), keyHash: issuerKeyHash(institution.issuerPublicKey), batch: batchRef(jobId),
  }
  return buildTree(batchDomain(context), members).map(path => ({ ...context, ...path }))
}

export function validMember(record, digest, target) {
  const proof = record.merkleProof
  return proof?.version === 1 && proof.chainId === chainId && proof.address === target.address &&
    proof.deploymentId === target.id && proof.issuer === issuerRef(record.institutionId) &&
    proof.batch === batchRef(record.batchJobId) && proof.keyHash === issuerKeyHash(record.institution.issuerPublicKey) &&
    verifyPath(batchDomain(proof), { reference: credentialRef(record.id), digest }, proof)
}

// Read before broadcasting so a crash after confirmation can reuse the same event.
export async function publishRoot(institution, { issuer, batch, root, size }) {
  const contract = await checkedRegistry()
  const approval = await requireApprovedInstitution(institution, contract)
  if (issuer !== issuerRef(institution.id)) throw new Error('Wrong issuer.')
  let entry = await contract.batches(issuer, batch)
  if (!entry.size) {
    const writer = contract.connect(qbft ? issuerSigner(approval.signer, contract.runner) : await provider.getSigner(approval.signer))
    await (await writer.anchorBatch(issuer, batch, root, size)).wait(1, 20000)
    entry = await contract.batches(issuer, batch)
  }
  if (entry.root !== root || entry.size !== BigInt(size)) throw new Error('Batch commitment conflict.')
  return eventReceipt(contract, 'BatchAnchored', batch, issuer)
}
