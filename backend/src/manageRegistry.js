import { governed, qbft, account, campuses, chainId, health, config } from './consortium.js'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Contract, ContractFactory, ZeroAddress, keccak256 } from 'ethers'
import { db } from './db.js'
import {
  artifactFile, checkedRegistry, deployment, deploymentFile, issuerKeyHash, issuerRef, localProvider,
} from './registry.js'

const command = process.argv[2]
const slug = process.argv[3]
const status = qbft && await health(deployment?.genesisHash)
const provider = localProvider(status?.node)
try {
  if (qbft && !status.ready) throw new Error('Waiting for a fresh QBFT quorum.')
  if (governed && command !== 'deploy') throw new Error('Use council proposals in the blockchain explorer.')
  const operator = qbft ? account('operator', provider) : await provider.getSigner(0)
  if (command === 'deploy') {
    let active = false
    if (deployment) {
      try { await checkedRegistry(); active = true } catch (error) { if (qbft) throw error }
    }
    if (!active) {
      if (qbft && await operator.getNonce('pending') !== 0) throw new Error('Restore the original deployment manifest. Redeployment refused.')
      const artifact = JSON.parse(readFileSync(artifactFile, 'utf8'))
      const id = '0x' + randomBytes(32).toString('hex')
      const load = name => JSON.parse(readFileSync(artifactFile.replace('CredentialRegistry.sol/CredentialRegistry.json',
        'UniversityCouncil.sol/' + name + '.json'), 'utf8'))
      const target = governed ? load('UniversityCouncil') : artifact
      const args = governed ? [id, campuses.map(slug => config().accounts['governor-' + slug])] : [id]
      const contract = await new ContractFactory(target.abi, target.bytecode, operator).deploy(...args)
      const receipt = await contract.deploymentTransaction().wait(1, 20000)
      const details = { address: await contract.getAddress(), abi: artifact.abi, id, blockNumber: receipt.blockNumber }
      if (governed) {
        details.council = { address: details.address, abi: target.abi, codeHash: keccak256(await provider.getCode(details.address)) }
        details.address = await contract.registry()
        details.abi = load('GovernedRegistry').abi
        const registry = new Contract(details.address, details.abi, provider)
        if (await registry.operator() !== details.council.address) throw new Error('Unexpected council operator.')
      }
      if (qbft) Object.assign(details, { chainId, genesisHash: status.genesis, codeHash: keccak256(await provider.getCode(details.address)) })
      writeFileSync(deploymentFile + '.tmp', JSON.stringify(details, null, 2) + '\n')
      renameSync(deploymentFile + '.tmp', deploymentFile)
      console.log('Registry deployed at ' + details.address)
    } else {
      console.log('Registry already deployed at ' + deployment.address)
      if (!deployment.abi.some(entry => entry.name === 'anchorBatch')) {
        console.warn('Legacy registry detected. Bulk jobs still use individual anchors. Restart the local Hardhat node and demo to enable Merkle batches.')
      }
    }
  } else if (['approve', 'suspend', 'resume'].includes(command) && slug) {
    const institution = await db.institution.findUnique({ where: { slug } })
    if (!institution?.issuerPublicKey) throw new Error('Provision this institution and its signing key first.')
    const contract = await checkedRegistry()
    const id = issuerRef(institution.id)
    const existing = await contract.issuers(id)
    if (command === 'approve' && existing.signer === ZeroAddress) {
      const index = Number(process.argv[4])
      if (!Number.isInteger(index) || index < 1) throw new Error('Provide a signer index of 1 or higher.')
      if (qbft && campuses[index - 1] !== slug) throw new Error('Incorrect campus signer index.')
      const signer = qbft ? { address: config().accounts[slug] } : await provider.getSigner(index)
      const approvals = await contract.queryFilter(contract.filters.IssuerApproval(null, signer.address), deployment.blockNumber)
      if (approvals.length) throw new Error('This signer is assigned to another issuer.')
      const tx = await contract.connect(operator).approveIssuer(id, signer.address, issuerKeyHash(institution.issuerPublicKey))
      const receipt = await tx.wait(1, 20000)
      console.log(institution.name + ' approved in block ' + receipt.blockNumber)
    } else if (command === 'approve') {
      if (qbft && existing.signer !== config().accounts[slug]) throw new Error('Unexpected university signer.')
      if (existing.keyHash !== issuerKeyHash(institution.issuerPublicKey)) throw new Error('Registered key differs from the university’s current key.')
      console.log(institution.name + (existing.active ? ' is already approved.' : ' is suspended. Use chain:resume.'))
    } else {
      const tx = await contract.connect(operator).setIssuerActive(id, command === 'resume')
      const receipt = await tx.wait(1, 20000)
      console.log(institution.name + ' updated in block ' + receipt.blockNumber)
    }
  } else {
    throw new Error('Use deploy, approve <institution-slug> <signer-index>, suspend <institution-slug>, or resume <institution-slug>.')
  }
} catch (error) {
  console.error(error.shortMessage ?? error.message)
  process.exitCode = 1
} finally {
  provider.destroy()
  await db.$disconnect()
}
