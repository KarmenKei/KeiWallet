export type Account = {
  id: string
  email: string
  fullName: string
  role: 'ADMIN' | 'STUDENT' | 'REGISTRAR' | 'SUPPORT' | 'AUDITOR' | 'SYSTEM'
  institution: string
  institutionCountryCode: string | null
  studentNumber: string | null
}

export type StudentEntry = { fullName: string; email: string; studentNumber: string }
export type EnrollmentStatus = 'ENROLLED' | 'INACTIVE'
export type RosterStudent = StudentEntry & { identity?: { department: string } | null; id: string; active: boolean; enrollmentStatus: EnrollmentStatus; walletKeyRegistered: boolean; walletRecoveryPending: boolean }
export type InvitationDelivery = 'email' | 'preview'
export type Invitation =
  | { mode: 'preview'; to: string; subject: string; text: string; link: string; expiresAt: string }
  | { mode: 'email'; to: string; expiresAt: string }
export type ImportRow = Partial<StudentEntry & { enrollmentStatus: EnrollmentStatus }> & {
  line: number
  action?: 'create' | 'update' | 'unchanged'
  error?: string
}
export type ImportPreview = { rows: ImportRow[]; fingerprint: string }
export type ImportTotals = { created: number; updated: number; unchanged: number }
export type AccessCode = { code: string; expiresAt: string }

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api/' + path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => { throw new Error('KeiWallet could not reach the account server.') })

  if (path === 'auth/session' && response.status === 401) return { account: null } as T
  if (response.status === 204) return undefined as T
  const result = await response.json().catch(() => {
    throw new Error('KeiWallet could not reach the account server.')
  })
  if (!response.ok) throw new ApiError(result.error || 'KeiWallet could not complete the request.', response.status)
  return result as T
}

export const accountApi = {
  session: () => request<{ account: Account | null }>('auth/session'),
  login: (email: string, password: string) => request<{ account: Account }>('auth/login', { email, password }),
  logout: () => request<void>('auth/logout', {}),
  completeCode: (mode: 'activate' | 'reset', code: string, password: string) =>
    request<{ fullName: string; email: string } | undefined>('auth/' + mode, { code, password }),
  roster: (q = '', filter = 'all', page = 1) =>
    request<{ total: number; students: RosterStudent[]; invitationDelivery: InvitationDelivery }>(
      'admin/students?' + new URLSearchParams({ q, filter, page: String(page) })),
  previewImport: (csv: string) => request<ImportPreview>('admin/students/import/preview', { csv }),
  commitImport: (csv: string, fingerprint: string, reason: string) => request<ImportTotals>('admin/students/import/commit', { csv, fingerprint, reason }),
  invite: (id: string) => request<Invitation>('admin/students/' + encodeURIComponent(id) + '/invitation', {}),
  addStudent: (student: StudentEntry) => request<{ student: RosterStudent }>('admin/students', student),
  resetCode: (id: string) => request<AccessCode>('admin/students/' + encodeURIComponent(id) + '/reset-code', {}),
}
