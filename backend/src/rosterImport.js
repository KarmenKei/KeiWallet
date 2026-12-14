import { parse } from 'csv-parse/sync'
import { db } from './db.js'
import { readEmail, RequestError, secretHash } from './security.js'

const headers = ['student_number', 'full_name', 'university_email', 'enrollment_status']
const maxRows = 500

export function readStudentText(value, maximum, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > maximum || /[\x00-\x1f\x7f]/.test(text)) {
    throw new RequestError(400, `Enter a ${label} of up to ${maximum} characters without control characters.`)
  }
  return text
}

export function readStudentEmail(value) {
  const email = readEmail(value)
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(email)) {
    throw new RequestError(400, 'Enter a valid university email address.')
  }
  return email
}

function readCsv(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new RequestError(400, 'Choose a CSV file first.')
  if (Buffer.byteLength(csv, 'utf8') > 256 * 1024) throw new RequestError(413, 'Use a CSV file of at most 256 KB.')

  let rows
  try {
    rows = parse(csv, { bom: true, trim: true, skip_empty_lines: true, relax_column_count: true, info: true, max_record_size: 8192 })
  } catch (error) {
    const location = Number.isInteger(error.lines) ? ` near line ${error.lines}` : ''
    throw new RequestError(400, 'Could not read the CSV' + location + '. Check delimiters and quoted fields.')
  }

  const header = rows.shift()?.record.map((field) => field.toLowerCase())
  if (header?.length !== headers.length || !headers.every((column) => header.includes(column))) {
    throw new RequestError(400, 'CSV columns must be student_number, full_name, university_email, and enrollment_status.')
  }
  if (rows.length < 1 || rows.length > maxRows) throw new RequestError(400, 'Include between 1 and 500 student rows.')

  return rows.map(({ info, record }) => parseRow(header, record, info.lines))
}

export function parseRow(header, record, line) {
  try {
    if (record.length !== headers.length) throw new RequestError(400, 'This row must contain four fields.')
    const field = (key) => record[header.indexOf(key)]
    const enrollmentStatus = field('enrollment_status').toUpperCase()
    if (enrollmentStatus !== 'ENROLLED' && enrollmentStatus !== 'INACTIVE') {
      throw new RequestError(400, 'Enrollment status must be ENROLLED or INACTIVE.')
    }
    return {
      line,
      data: {
        studentNumber: readStudentText(field('student_number'), 40, 'student number'),
        fullName: readStudentText(field('full_name'), 100, 'student name'),
        email: readStudentEmail(field('university_email')),
        enrollmentStatus,
      },
    }
  } catch (error) {
    if (!(error instanceof RequestError)) throw error
    return { line, error: error.message }
  }
}

async function planImport(tx, institutionId, rows) {
  const numbers = new Map()
  const emails = new Map()
  for (const { data } of rows) {
    if (!data) continue
    numbers.set(data.studentNumber, (numbers.get(data.studentNumber) ?? 0) + 1)
    emails.set(data.email, (emails.get(data.email) ?? 0) + 1)
  }
  const [students, accounts] = await Promise.all([
    tx.studentProfile.findMany({
      where: { OR: [
        { institutionId, studentNumber: { in: [...numbers.keys()] } },
        { email: { in: [...emails.keys()] } },
      ] },
      select: { id: true, institutionId: true, studentNumber: true, email: true, fullName: true, enrollmentStatus: true, accountId: true },
    }),
    tx.account.findMany({ where: { email: { in: [...emails.keys()] } }, select: { id: true, email: true } }),
  ])
  const byNumber = new Map(students.filter((entry) => entry.institutionId === institutionId).map((entry) => [entry.studentNumber, entry]))
  const byEmail = new Map(students.map((entry) => [entry.email, entry]))
  const accountByEmail = new Map(accounts.map((entry) => [entry.email, entry]))
  const plan = rows.map(({ data, line, error }) => {
    if (error) return { line, error }
    const existing = byNumber.get(data.studentNumber)
    const emailOwner = byEmail.get(data.email)
    const accountOwner = accountByEmail.get(data.email)
    if (numbers.get(data.studentNumber) > 1) error = 'Student number is repeated in this file.'
    else if (emails.get(data.email) > 1) error = 'University email is repeated in this file.'
    else if (existing?.accountId && existing.email !== data.email) error = 'University email cannot be changed by import once the account is active.'
    else if ((emailOwner && emailOwner.id !== existing?.id) || (accountOwner && accountOwner.id !== existing?.accountId)) {
      error = 'University email is already in use.'
    }
    if (error) return { line, data, error }
    const action = existing
      ? Object.keys(data).some((key) => data[key] !== existing[key]) ? 'update' : 'unchanged'
      : 'create'
    return { line, action, data, existing }
  })
  return {
    plan,
    rows: plan.map(({ line, data, action, error }) => ({ line, ...data, action, error })),
    // Include the matched record in the fingerprint so changed rows require another preview.
    fingerprint: secretHash(JSON.stringify([institutionId, plan])),
  }
}

export async function previewImport(institutionId, csv) {
  const rows = readCsv(csv)
  const { rows: results, fingerprint } = await planImport(db, institutionId, rows)
  return { rows: results, fingerprint }
}

export async function commitImport(institutionId, csv, fingerprint, audit) {
  return applyRows(institutionId, readCsv(csv), fingerprint, audit)
}

export async function applyRows(institutionId, rows, fingerprint, audit) {
  return db.$transaction(async (tx) => {
    const planned = await planImport(tx, institutionId, rows)
    const invalid = planned.plan.find(row => row.error)
    if (invalid && fingerprint === undefined) throw new RequestError(409, 'Invalid roster row ' + invalid.line + '. ' + invalid.error)
    if ((fingerprint !== undefined && planned.fingerprint !== fingerprint) || invalid) {
      throw new RequestError(409, 'Preview the file again and fix any errors before importing.')
    }
    let created = 0
    let updated = 0
    const newStudents = planned.plan.filter((row) => row.action === 'create')
    if (newStudents.length) {
      const result = await tx.studentProfile.createMany({
        data: newStudents.map(({ data }) => ({ institutionId, ...data })),
      })
      created = result.count
    }
    for (const { action, data, existing } of planned.plan) {
      if (action !== 'update') continue
      await tx.studentProfile.update({ where: { id: existing.id }, data })
      if (existing.accountId && existing.fullName !== data.fullName) {
        await tx.account.update({ where: { id: existing.accountId }, data: { fullName: data.fullName } })
      }
      if (existing.email !== data.email || (existing.enrollmentStatus !== data.enrollmentStatus && data.enrollmentStatus === 'INACTIVE')) {
        await tx.studentAccessCode.deleteMany({ where: { studentId: existing.id, purpose: 'ACTIVATION', usedAt: null } })
      }
      if (audit) {
        const changes = Object.fromEntries(Object.entries(data).filter(([key, value]) => existing[key] !== value)
          .map(([key, value]) => [key, { before: existing[key], after: value }]))
        await tx.rosterAudit.create({ data: { institutionId, studentNumber: data.studentNumber, changes, ...audit } })
      }
      updated++
    }
    return { created, updated, unchanged: planned.plan.length - created - updated }
  }, { isolationLevel: 'Serializable', timeout: 15000 })
}
