import { AbstractSigner, Interface, Transaction } from 'ethers'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { account, signers, governed, chainId, config, home, qbft } from './consortium.js'

const script = fileURLToPath(import.meta.url)
export function issuerSigner(address, provider) {
  const { accounts } = config()
  const campus = signers.find(name => accounts[name] === address)
  if (!campus) throw new Error('Unknown university signer.')
  return new class extends AbstractSigner {
    async getAddress() { return address }
    async signTransaction(tx) {
      const payload = Transaction.from(tx).unsignedSerialized
      return new Promise((resolve, reject) => {
        const child = execFile(process.execPath, [script, campus], {
          env: { KEIWALLET_GOVERNANCE: governed ? '1' : '0', KEIWALLET_CHAIN_MODE: 'qbft', KEIWALLET_CONSORTIUM_DIR: home }, timeout: 5000,
        }, (err, signed) => err ? reject(new Error('Campus signer refused transaction.')) : resolve(signed))
        child.stdin.on('error', reject)
        child.stdin.end(payload)
      })
    }
  }(provider)
}

// One local process per signing request. The application receives only a signed transaction.
if (process.argv[1] === script) {
  const campus = process.argv[2]
  const manifest = JSON.parse(readFileSync(home + '/deployment.json', 'utf8'))
  let input = ''
  for await (const part of process.stdin) input += part
  const tx = Transaction.from(input)
  const method = new Interface(manifest.abi).parseTransaction(tx)?.name
  if (!qbft || !signers.includes(campus) || tx.chainId !== BigInt(chainId) ||
      tx.to !== manifest.address || tx.value || !['anchor', 'anchorBatch', 'revoke', 'revokeMember'].includes(method)) {
    throw new Error('Unauthorized signing request.')
  }
  process.stdout.write(await account(campus).signTransaction(tx))
}
