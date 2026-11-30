import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const fallbackPasswordHash = `${'00'.repeat(16)}:${'00'.repeat(64)}`

export class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function readEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) {
    throw new RequestError(400, 'Enter a valid email address.')
  }
  return email
}

export function readNewPassword(value) {
  if (typeof value !== 'string' || value.length > 128 || [...value].length < 15) {
    throw new RequestError(400, 'Choose a password from 15 to 128 characters.')
  }
  return value
}

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await derive(password, salt, 64, scryptOptions)
  return `${salt.toString('hex')}:${key.toString('hex')}`
}

export async function verifyPassword(password, passwordHash = fallbackPasswordHash) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
    return false
  }
  const [salt, digest] = passwordHash.split(':').map((part) => Buffer.from(part, 'hex'))
  const key = await derive(password, salt, digest.length, scryptOptions)
  return timingSafeEqual(key, digest)
}

export function makeSecret() {
  return randomBytes(32).toString('base64url')
}

export function secretHash(secret) {
  return createHash('sha256').update(secret).digest('hex')
}

export function isSecret(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}
