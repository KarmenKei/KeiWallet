import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const defaultInstitutionSlug = 'demo-university'
const keyDirectory = resolve(process.env.KEIWALLET_ISSUER_KEY_DIRECTORY ?? './issuer-keys')
const legacyKeyFile = process.env.KEIWALLET_SIGNING_KEY_FILE

function keyPath(slug) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error('Invalid institution slug.')
  if (slug === defaultInstitutionSlug && legacyKeyFile) return resolve(legacyKeyFile)
  return join(keyDirectory, slug + '.pem')
}

export function issuerPublicKey(privateKey) {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('The institution key must use Ed25519.')
  return createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64url')
}

export function readIssuerPrivateKey(slug) {
  return createPrivateKey(readFileSync(keyPath(slug)))
}

export function provisionIssuerKey(slug) {
  try {
    return issuerPublicKey(readIssuerPrivateKey(slug))
  } catch (error) {
    if (error.code !== 'ENOENT' || (slug === defaultInstitutionSlug && legacyKeyFile)) throw error
  }

  mkdirSync(keyDirectory, { recursive: true, mode: 0o700 })
  const directory = mkdtempSync(join(keyDirectory, '.key-'))
  try {
    const { privateKey } = generateKeyPairSync('ed25519')
    const file = join(directory, 'private.pem')
    writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
    try {
      linkSync(file, keyPath(slug))
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  return issuerPublicKey(readIssuerPrivateKey(slug))
}

export function readIssuerPublicKey(value) {
  return createPublicKey({ key: Buffer.from(value, 'base64url'), type: 'spki', format: 'der' })
}
