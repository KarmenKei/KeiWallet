import { request } from './accountApi'

export const credentialNames = {
  ENROLLMENT: 'Enrollment certificate',
  DIPLOMA: 'Graduation diploma',
  ACHIEVEMENT: 'Academic achievement',
  SCHOLARSHIP: 'Scholarship certificate',
  INTERNSHIP: 'Internship completion',
  LANGUAGE: 'Language proficiency',
}
export type CredentialKind = keyof typeof credentialNames

export type Credential = {
  kind: CredentialKind
  detail: string | null
  id: string
  studentName: string
  issuerName: string
  issuerCountryCode?: string | null
  issueDate: string
  expirationDate: string
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'PENDING'
  batch?: { size: number; index: number; root: string }
  holderBound: boolean
  chainRequired: boolean
}

export type IssuedCredential = Credential & {
  studentNumber: string
  registryPending: boolean
  anchorTx: string | null
  revocationTx: string | null
  history: { issuedAt: string; issuedBy: string | null; revokedAt: string | null; revokedBy: string | null }
}

export type Verification = {
  identity?: { studentNumber: string; department?: string; photo?: string; expiresAt: string }
  result: 'INVALID' | 'UNTRUSTED' | 'VERIFIED' | 'EXPIRED' | 'REVOKED' | 'PENDING' | 'REGISTRY_UNAVAILABLE'
  credential: Credential | null
  checks: {
    issuerApproved: boolean | null; signatureValid: boolean | null; registryMatched: boolean | null
    credentialActive: boolean; walletControl: boolean | null
  }
  evidence: {
    address: string; chainId: number
    merkle?: { size: number; index: number; root: string; siblings: string[]; leaf: string;
      batch: string; version: number; issuer: string; keyHash: string; deploymentId: string;
      digest: string; reference: string }
    anchor: { hash: string; block: number } | null
    revocation: { hash: string; block: number } | null
  } | null
}

export const credentialApi = {
  issued: (q: string, status: string, page: number) => request<{ total: number; credentials: IssuedCredential[] }>(
    'admin/credentials?' + new URLSearchParams({ q, status, page: String(page) })),
  issue: (input: { kind: CredentialKind; detail: string; studentId: string; issueDate: string; expirationDate: string }) =>
    request<{ credential: IssuedCredential }>('admin/credentials', input),
  revoke: (id: string) => request<{ credential: IssuedCredential }>('admin/credentials/' + encodeURIComponent(id) + '/revoke', {}),
  sync: (id: string) => request<{ credential: IssuedCredential }>('admin/credentials/' + encodeURIComponent(id) + '/sync', {}),
  wallet: () => request<{ credentials: Credential[] }>('student/credentials'),
  share: (id: string) => request<{ token: string; expiresAt: string }>('student/credentials/' + encodeURIComponent(id) + '/share', {}),
  verify: (token: string) => request<Verification>('verify/' + encodeURIComponent(token)),
}

export const verifyLink = (token: string) =>
  new URL('#verify/' + encodeURIComponent(token), window.location.href).href

export function qrLink(url: string) {
  const phone = import.meta.env.VITE_PHONE_WALLET
  return phone ? new URL('/' + new URL(url).hash, phone).href : url
}
