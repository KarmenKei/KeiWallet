import { governance, reconcileEmergency } from './governance.js'
import { governed } from './consortium.js'
import { jobs, startJobs } from './jobs.js'
import { staff } from './staff.js'
import { explorer } from './explorer.js'
import { analytics } from './analytics.js'
import { developers, reviews } from './developers.js'
import express from 'express'
import { checkedRegistry, registryEnabled } from './registry.js'
import { db } from './db.js'
import { accounts } from './accounts.js'
import { roster } from './roster.js'
import { issuerCredentials, publicCredentials, studentCredentials } from './credentials.js'
import { wallet, liveRequests, partnerRequests, walletRecovery } from './walletProof.js'
import { RequestError } from './security.js'

const app = express()
const port = Number(process.env.PORT ?? 4000)
const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  process.env.KEIWALLET_APP_ORIGIN,
])

app.disable('x-powered-by')
app.use('/api', (request, response, next) => {
  response.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
  if (request.method === 'POST') {
    const origin = request.get('origin')
    if (origin && !allowedOrigins.has(origin)) {
      throw new RequestError(403, 'This origin cannot submit account requests.')
    }
    if (!request.is('application/json')) {
      throw new RequestError(415, 'Send account requests as JSON.')
    }
  }
  next()
})
app.use('/api/admin/students/:id/identity', express.json({ limit: '160kb' }))
app.use('/api/admin/students/import', express.json({ limit: '512kb' }))
app.use('/api', express.json({ limit: '16kb' }))
app.get('/api/demo-health', async (req, res) => {
  if (!process.env.KEIWALLET_HEALTH_KEY || req.get('authorization') !== 'Bearer ' + process.env.KEIWALLET_HEALTH_KEY) {
    return res.sendStatus(404)
  }
  const [database, registry] = await Promise.allSettled([db.$queryRaw`SELECT 1`, checkedRegistry()])
  res.json({ database: database.status === 'fulfilled', registry: registryEnabled && registry.status === 'fulfilled' })
})
app.use('/api/auth', accounts)
app.use('/api/admin/staff', staff)
app.use('/api/admin/jobs', jobs)
if (governed) app.use('/api/admin/governance', governance)
app.use('/api/admin/explorer', explorer)
app.use('/api/developers', developers)
app.use('/api/admin/partners', reviews)
app.use('/api/admin/analytics', analytics)
app.use('/api/admin/students', roster)
app.use('/api/admin/credentials', issuerCredentials)
app.use('/api/student/credentials', studentCredentials)
app.use('/api/verify', publicCredentials)
app.use('/api/partners', partnerRequests)
app.use('/api/live', liveRequests)
app.use('/api/student/wallet', wallet)
app.use('/api/admin/wallet-recovery', walletRecovery)
app.use('/api', (request, response) => response.status(404).json({ error: 'API route not found.' }))

app.use((error, request, response, next) => {
  if (response.headersSent) return next(error)
  if (error instanceof RequestError) {
    return response.status(error.status).json({ error: error.message })
  }
  if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
    return response.status(error.status).json({ error: 'The request body could not be read.' })
  }
  if (error.code === 'P2034') {
    return response.status(409).json({ error: 'The records changed while saving. Refresh and try again.' })
  }
  if (error.code === 'P2002') {
    return response.status(409).json({ error: 'That email or student number is already in use.' })
  }
  console.error('KeiWallet API error:', error.name, error.code ?? '')
  return response.status(500).json({ error: 'The server could not complete the request.' })
})

await db.$connect()
if (governed) await reconcileEmergency(await checkedRegistry())
const stopJobs = await startJobs()
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`KeiWallet API listening on http://127.0.0.1:${server.address().port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopJobs()
    server.close(async () => {
      await db.$disconnect()
    })
  })
}
