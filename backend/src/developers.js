import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { db } from './db.js'
import { requireSession, requireAdmin } from './session.js'
import { hashPassword, makeSecret, readEmail, readNewPassword, RequestError, secretHash, verifyPassword } from './security.js'

export const developers = Router()
export const reviews = Router()
const cookie = 'kei_developer'
const options = { path: '/api/developers', httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' }
const keyInfo = { id: true, suffix: true, createdAt: true }
const identity = { id: true, organization: true, email: true }
const limit = rateLimit({ windowMs: 900000, limit: 35, message: { error: 'Too many attempts. Try again later.' } })

function text(value, label, max) {
  const result = typeof value === 'string' ? value.trim() : ''
  if (!result || result.length > max || result.includes('\0')) throw new RequestError(400, 'Enter ' + label + ' within ' + max + ' characters.')
  return result
}

function sessionHash(req) {
  const token = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(cookie + '='))
  return secretHash(token?.slice(cookie.length + 1) ?? '')
}

developers.post(['/register', '/login'], limit, async (req, res) => {
  const email = readEmail(req.body?.email)
  const token = makeSecret()
  const expiresAt = new Date(Date.now() + 8 * 3600000)
  let account
  if (req.path === '/register') {
    const organization = text(req.body.organization, 'an organization name', 120)
    const passwordHash = await hashPassword(readNewPassword(req.body.password))
    account = await db.developer.create({ data: { organization, email, passwordHash }, select: identity })
  } else {
    const saved = await db.developer.findUnique({ where: { email } })
    if (!await verifyPassword(req.body.password, saved?.passwordHash) || !saved) {
      throw new RequestError(401, 'Email or password is incorrect.')
    }
    account = saved
  }
  await db.$transaction([
    db.developerSession.deleteMany({ where: { OR: [{ tokenHash: sessionHash(req) }, { expiresAt: { lte: new Date() } }] } }),
    db.developerSession.create({ data: { developerId: account.id, tokenHash: secretHash(token), expiresAt } }),
  ])
  res.cookie(cookie, token, { ...options, expires: expiresAt })
  res.sendStatus(204)
})

developers.post('/logout', async (req, res) => {
  await db.developerSession.deleteMany({ where: { tokenHash: sessionHash(req) } })
  res.clearCookie(cookie, options)
  res.sendStatus(204)
})

developers.use(async (req, res, next) => {
  const session = await db.developerSession.findUnique({
    where: { tokenHash: sessionHash(req) }, include: { developer: { select: identity } },
  })
  if (!session || session.expiresAt <= new Date()) {
    if (req.method === 'GET' && req.path === '/') return res.json(null)
    throw new RequestError(401, 'Sign in to the developer portal again.')
  }
  req.developer = session.developer
  next()
})

developers.get('/', async (req, res) => {
  const institutions = await db.institution.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const applications = await db.partnerApplication.findMany({
    where: { developerId: req.developer.id }, orderBy: { submittedAt: 'desc' },
    include: { institution: { select: { name: true } }, apiKey: { select: keyInfo } },
  })
  res.json({ developer: req.developer, institutions, applications })
})

developers.post('/applications', limit, async (req, res) => {
  const name = text(req.body?.name, 'an app name', 100)
  const purpose = text(req.body.purpose, 'a verification purpose', 800)
  const institutionId = text(req.body.institutionId, 'a university', 100)
  const website = text(req.body.website, 'a website', 500)
  const url = URL.parse(website)
  if (!url || url.protocol !== 'https:' || url.username || url.password) throw new RequestError(400, 'Enter an HTTPS website.')
  if (!await db.institution.findUnique({ where: { id: institutionId } })) throw new RequestError(400, 'Choose a listed university.')
  try {
    await db.partnerApplication.create({ data: { name, purpose, website: url.href, institutionId, developerId: req.developer.id } })
  } catch (error) {
    if (error.code === 'P2002') throw new RequestError(409, 'This app is already pending or approved at this university.')
    throw error
  }
  res.sendStatus(204)
})

developers.post('/applications/:id/key', limit, async (req, res) => {
  const { action, keyId } = req.body ?? {}
  if (!['generate', 'rotate', 'revoke'].includes(action) ||
      (action !== 'generate' && typeof keyId !== 'string')) {
    throw new RequestError(400, 'Choose a key action and current key.')
  }
  const applicationId = req.params.id
  const secret = 'kw_live_' + makeSecret()
  const conflict = () => new RequestError(409, 'The key changed. Refresh your applications before trying again.')
  try {
    const apiKey = await db.$transaction(async tx => {
      const app = await tx.partnerApplication.findFirst({
        where: { id: applicationId, developerId: req.developer.id, status: 'APPROVED' },
        select: { id: true },
      })
      if (!app) throw new RequestError(403, 'An approved application you own is required.')
      if (action !== 'generate') {
        const removed = await tx.partnerKey.deleteMany({ where: { applicationId, id: keyId } })
        if (!removed.count) throw conflict()
      }
      if (action === 'revoke') {
        const grants = await tx.verificationRequest.findMany({
          where: { partnerId: applicationId, disconnectedAt: null, approvedAt: { not: null } },
          select: { verifierName: true, credential: { select: { studentId: true } } },
        })
        const events = new Map()
        for (const grant of grants) {
          if (grant.credential) events.set(grant.credential.studentId, {
            studentId: grant.credential.studentId, source: grant.verifierName, action: 'Consent', outcome: 'Partner key revoked',
          })
        }
        if (events.size) await tx.walletActivity.createMany({ data: [...events.values()] })
        await tx.verificationRequest.updateMany({
          where: { partnerId: applicationId, disconnectedAt: null }, data: { disconnectedAt: new Date() },
        })
        return null
      }
      return tx.partnerKey.create({
        data: { applicationId, digest: secretHash(secret), suffix: secret.slice(-6) }, select: keyInfo,
      })
    }, { isolationLevel: 'Serializable' })
    res.json(apiKey ? { apiKey, secret } : { apiKey: null })
  } catch (error) {
    if (error.code === 'P2002') throw conflict()
    throw error
  }
})

reviews.use(requireSession, requireAdmin)
reviews.get('/', async (req, res) => {
  res.json(await db.partnerApplication.findMany({
    where: { institutionId: req.account.institutionId },
    include: { developer: { select: identity }, reviewer: { select: { fullName: true } } },
    orderBy: [{ status: 'asc' }, { submittedAt: 'desc' }],
  }))
})

reviews.post('/:id', async (req, res) => {
  const status = req.body?.status
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new RequestError(400, 'Choose a review decision.')
  const feedback = status === 'REJECTED' ? text(req.body.feedback, 'a rejection reason', 500) : null
  const result = await db.partnerApplication.updateMany({
    where: { id: req.params.id, institutionId: req.account.institutionId, status: 'PENDING' },
    data: { status, feedback, reviewedAt: new Date(), reviewerId: req.account.id },
  })
  if (!result.count) throw new RequestError(409, 'This application is unavailable or already reviewed. Refresh the list.')
  res.sendStatus(204)
})
