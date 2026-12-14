import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { ContractFactory, ZeroAddress } from 'ethers'
import { db } from './db.js'
import {
  artifactFile, checkedRegistry, deployment, deploymentFile, issuerKeyHash, issuerRef, localProvider,
} from './registry.js'

const command = process.argv[2]
const slug = process.argv[3]
const provider = localProvider()
try {
  const operator = await provider.getSigner(0)
  if (command === 'deploy') {
    let active = false
    if (deployment) {
      try { await checkedRegistry(); active = true } catch { /* The local chain was reset. */ }
    }
    if (!active) {
      const artifact = JSON.parse(readFileSync(artifactFile, 'utf8'))
      const id = '0x' + randomBytes(32).toString('hex')
      const contract = await new ContractFactory(artifact.abi, artifact.bytecode, operator).deploy(id)
      const receipt = await contract.deploymentTransaction().wait()
      const details = { address: await contract.getAddress(), abi: artifact.abi, id, blockNumber: receipt.blockNumber }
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
      if (!Number.isInteger(index) || index < 1) throw new Error('Provide a Hardhat signer index of 1 or higher.')
      const signer = await provider.getSigner(index)
      const approvals = await contract.queryFilter(contract.filters.IssuerApproval(null, signer.address), deployment.blockNumber)
      if (approvals.length) throw new Error('This signer is assigned to another issuer.')
      const tx = await contract.connect(operator).approveIssuer(id, signer.address, issuerKeyHash(institution.issuerPublicKey))
      const receipt = await tx.wait()
      console.log(institution.name + ' approved in block ' + receipt.blockNumber)
    } else if (command === 'approve') {
      if (existing.keyHash !== issuerKeyHash(institution.issuerPublicKey)) throw new Error('Registered key differs from the university’s current key.')
      console.log(institution.name + (existing.active ? ' is already approved.' : ' is suspended. Use chain:resume.'))
    } else {
      const tx = await contract.connect(operator).setIssuerActive(id, command === 'resume')
      const receipt = await tx.wait()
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
