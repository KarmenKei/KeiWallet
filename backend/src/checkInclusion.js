import { readFileSync } from 'node:fs'
import { verifyDownload } from './merkle.js'

const [, , path, root] = process.argv
if (!path || !root) {
  console.error('Usage: node backend/src/checkInclusion.js proof.json 0xROOT_FROM_EXPLORER')
  process.exitCode = 2
} else {
  try {
    const proof = JSON.parse(readFileSync(path, 'utf8'))
    if (!verifyDownload(proof, root)) throw new Error()
    console.log('Inclusion confirmed against the supplied root. Signature, expiry and current revocation were not checked.')
  } catch {
    console.error('Could not verify inclusion. Check the proof file and the independently obtained batch root.')
    process.exitCode = 1
  }
}
