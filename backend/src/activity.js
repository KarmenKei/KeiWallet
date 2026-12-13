import { db } from './db.js'

export function logActivity(studentId, source, action, outcome, client = db) {
  return client.walletActivity.create({ data: { studentId, source, action, outcome } })
}
