import { RequestError } from './security.js'

export function pagination(query) {
  const page = Number(query.page ?? 1)
  const term = query.q ?? ''
  if (!Number.isInteger(page) || page < 1 || page > 100000 || typeof term !== 'string' || term.length > 254 || term.includes('\0')) {
    throw new RequestError(400, 'Enter a valid page and search term.')
  }
  const search = { contains: term.trim().replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }
  return { page, search, take: 25, skip: (page - 1) * 25 }
}
