import { readFileSync, statSync } from 'node:fs'
import { verifyDocument } from './verify.js'

const path = process.argv[2]
if (!path) throw new Error('Pass a credential JSON file. Add --offline for integrity only.')
let trust
if (!process.argv.includes('--offline')) {
  try { trust = JSON.parse(readFileSync(new URL('trust.json', import.meta.url))) }
  catch { console.error('Trusted registry configuration unavailable. Checking file integrity only.') }
}
let result
try {
  if (statSync(path).size > 65536) throw new Error()
  result = await verifyDocument(JSON.parse(readFileSync(path, 'utf8')), trust)
} catch { result = { result: 'INVALID', integrity: false } }
console.log(JSON.stringify({ ...result, enrollmentChecked: false, holderControlChecked: false }, null, 2))
process.exitCode = result.result === 'VERIFIED' ? 0 : result.result === 'STATUS_UNKNOWN' ? 2 : 1
