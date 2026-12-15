import { db } from './db.js'
import { isSecret, makeSecret, RequestError, secretHash } from './security.js'

const cookieName = process.env.KEIWALLET_GOVERNANCE === '1' ? 'keiwallet_council_session' : process.env.KEIWALLET_CHAIN_MODE === 'qbft' ? 'keiwallet_qbft_session' : 'keiwallet_session'
const sessionLifetime = 8 * 60 * 60 * 1000
const options = {
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.NODE_ENV === 'production',
  path: '/api',
}

const publicAccountFields = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  institution: { select: { name: true, countryCode: true } },
  student: { select: { studentNumber: true } },
}

function requestSecret(request) {
  const cookie = request.headers.cookie?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1)
  return isSecret(cookie) ? cookie : null
}

export async function requireSession(request, response, next) {
  const secret = requestSecret(request)
  const session = secret && await db.session.findUnique({
    where: { tokenHash: secretHash(secret) },
    select: {
      expiresAt: true,
      passwordVersion: true,
      account: { select: { ...publicAccountFields, disabled: true, institutionId: true, passwordVersion: true } },
    },
  })
  if (!session || session.account.disabled || session.expiresAt <= new Date()
      || session.passwordVersion !== session.account.passwordVersion) {
    throw new RequestError(401, 'Sign in to continue.')
  }
  request.account = session.account
  next()
}

export function allow(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.account.role)) throw new RequestError(403, 'Your staff role cannot perform this action.')
    next()
  }
}

export function requireAdmin(request, response, next) {
  if (request.account.role !== 'ADMIN') {
    throw new RequestError(403, 'A university administrator must perform this action.')
  }
  next()
}

export function publicAccount(account) {
  return {
    id: account.id,
    fullName: account.fullName,
    email: account.email,
    role: account.role,
    institution: account.institution.name,
    institutionCountryCode: account.institution.countryCode,
    studentNumber: account.student?.studentNumber ?? null,
  }
}

export async function createSession(request, response, account) {
  const secret = makeSecret()
  const previousSecret = requestSecret(request)
  const now = new Date()
  await db.$transaction([
    db.session.deleteMany({ where: { accountId: account.id, expiresAt: { lte: now } } }),
    ...(previousSecret ? [db.session.deleteMany({
      where: { tokenHash: secretHash(previousSecret) },
    })] : []),
    db.session.create({
      data: {
        tokenHash: secretHash(secret),
        accountId: account.id,
        passwordVersion: account.passwordVersion,
        expiresAt: new Date(now.getTime() + sessionLifetime),
      },
    }),
  ])
  response.cookie(cookieName, secret, { ...options, maxAge: sessionLifetime })
}

export async function endSession(request, response) {
  const secret = requestSecret(request)
  if (secret) {
    await db.session.deleteMany({ where: { tokenHash: secretHash(secret) } })
  }
  response.clearCookie(cookieName, options)
}
