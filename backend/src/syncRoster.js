import { createReadStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse } from 'csv-parse'
import { db } from './db.js'
import { applyRows, parseRow } from './rosterImport.js'
import { activationMessage, invitationDelivery } from './activationEmail.js'
import { makeSecret, secretHash } from './security.js'

const file = process.env.KEIWALLET_ROSTER_FILE || process.argv[2]
const slug = process.env.KEIWALLET_ROSTER_INSTITUTION || 'demo-university'
const previewDir = process.env.KEIWALLET_DEMO_OUTBOX
const interval = Number(process.env.KEIWALLET_SYNC_MINUTES || 15)
const watch = process.argv.includes('--watch')
if (!file || file === '--watch') throw new Error('Set KEIWALLET_ROSTER_FILE or pass a CSV path.')
if (watch && (!Number.isFinite(interval) || interval < 1 || interval > 1440)) throw new Error('Use a sync interval of 1–1440 minutes.')
if (invitationDelivery === 'preview' && (!previewDir || process.env.NODE_ENV === 'production')) {
  throw new Error('Configure SMTP, or set KEIWALLET_DEMO_OUTBOX for local fictional students.')
}

async function invite(student, institution) {
  const code = makeSecret()
  const tokenHash = secretHash(code)
  const expiresAt = new Date(Date.now() + 86400000)
  const claimed = await db.$transaction(async tx => {
    const row = await tx.studentProfile.findFirst({ where: { id: student.id, email: student.email, accountId: null, enrollmentStatus: 'ENROLLED' } })
    if (!row) return false
    const existing = await tx.studentAccessCode.findUnique({ where: { studentId_purpose: { studentId: row.id, purpose: 'ACTIVATION' } } })
    if (existing && existing.expiresAt > new Date()) return false
    const values = { createdById: null, tokenHash, issuedAt: new Date(), expiresAt, usedAt: null }
    await tx.studentAccessCode.upsert({ where: { studentId_purpose: { studentId: row.id, purpose: 'ACTIVATION' } },
      create: { ...values, purpose: 'ACTIVATION', studentId: row.id }, update: values })
    return true
  }, { isolationLevel: 'Serializable' })
  if (!claimed) return
  try {
    const message = await activationMessage(student, institution.name, code, expiresAt)
    if (message.mode === 'preview') {
      await mkdir(previewDir, { recursive: true, mode: 0o700 })
      await writeFile(join(previewDir, student.id + '.txt'), message.text, { mode: 0o600 })
    }
  } catch (error) {
    await db.studentAccessCode.deleteMany({ where: { tokenHash } })
    throw error
  }
}

async function sync(institution, job) {
  const input = createReadStream(file)
  const parser = input.pipe(parse({ bom: true, trim: true, skip_empty_lines: true, max_record_size: 8192 }))
  input.on('error', error => parser.destroy(error))
  let header
  let line = 0
  let rows = []
  const numbers = new Set()
  const emails = new Set()
  async function flush() {
    await applyRows(institution.id, rows, undefined, { actor: 'roster-sync', reason: 'University enrollment export' })
    await db.staffJob.update({ where: { id: job.id }, data: { processed: { increment: rows.length } } })
    rows = []
  }
  try {
    for await (const record of parser) {
      line++
      if (!header) {
        header = record.map(field => field.toLowerCase())
        if (header.length !== 4 || !['student_number','full_name','university_email','enrollment_status'].every(key => header.includes(key))) throw new Error('Invalid CSV header.')
        continue
      }
      const row = parseRow(header, record, line)
      if (row.error) throw new Error('Invalid roster row ' + line + '. ' + row.error)
      if (numbers.has(row.data.studentNumber) || emails.has(row.data.email)) throw new Error('Repeated student number or email at row ' + line)
      numbers.add(row.data.studentNumber)
      emails.add(row.data.email)
      rows.push(row)
      if (rows.length === 250) await flush()
    }
    if (!header) throw new Error('Empty roster file.')
    if (rows.length) await flush()
  } finally { input.destroy() }

  await db.staffJob.update({ where: { id: job.id }, data: { total: numbers.size } })
  // Send only invitations that have no current activation code. Page by immutable ID.
  let after = ''
  let failures = 0
  while (true) {
    const students = await db.studentProfile.findMany({ where: { institutionId: institution.id, id: { gt: after },
      enrollmentStatus: 'ENROLLED', accountId: null, accessCodes: { none: { purpose: 'ACTIVATION', expiresAt: { gt: new Date() } } } },
      orderBy: { id: 'asc' }, take: 100 })
    if (!students.length) break
    for (const student of students) {
      try { await invite(student, institution) }
      catch { failures++; console.error('Invitation delivery needs retry for student ID', student.id) }
    }
    after = students.at(-1).id
  }
  console.log('Roster synchronized:', slug, numbers.size, 'rows.')
  if (failures) throw new Error(failures + ' invitation(s) require retry.')
}

try {
  do {
    try {
      const institution = await db.institution.findUniqueOrThrow({ where: { slug } })
      const scope = { institutionId: institution.id, kind: 'SYNC' }
      await db.staffJob.updateMany({ where: { ...scope, state: 'RUNNING' }, data: { state: 'FAILED', failures: [{ reason: 'Worker interrupted. Check the source export.' }] } })
      await db.staffJob.updateMany({ where: { ...scope, state: 'RETRY' }, data: { state: 'RETRIED' } })
      const job = await db.staffJob.create({ data: { ...scope, actorId: 'roster-sync', state: 'RUNNING' } })
      try {
        await sync(institution, job)
        await db.staffJob.update({ where: { id: job.id }, data: { state: 'COMPLETE' } })
      } catch (error) {
        const reason = /^(Invalid roster row |Repeated student number or email at row |Invalid CSV header|Empty roster file|\d+ invitation)/.test(error.message)
          ? error.message : 'Check the export format, duplicate student records and worker connection.'
        await db.staffJob.update({ where: { id: job.id }, data: { state: 'FAILED', failures: [{ reason }] } })
        if (!watch) throw error
        console.error('Roster sync failed:', reason)
      }
      if (watch) {
        const until = Date.now() + interval * 60000
        while (Date.now() < until) {
          await delay(Math.min(5000, until - Date.now()))
          if (await db.staffJob.count({ where: { ...scope, state: 'RETRY' } })) break
        }
      }
    } catch (error) {
      console.error('Roster sync failed:', error.code || error.message)
      if (!watch) { process.exitCode = 1; break }
      await delay(5000)
    }
  } while (watch)
} finally { await db.$disconnect() }
