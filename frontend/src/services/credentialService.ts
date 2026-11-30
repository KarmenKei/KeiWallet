import { request } from './accountApi'

export type Credential = {
  id: string
  studentName: string
  issuerName: string
  issuerCountryCode?: string | null
  issueDate: string
  expirationDate: string
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'PENDING'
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
  result: 'INVALID' | 'UNTRUSTED' | 'VERIFIED' | 'EXPIRED' | 'REVOKED' | 'PENDING' | 'REGISTRY_UNAVAILABLE'
  credential: Credential | null
  checks: {
    issuerApproved: boolean | null; signatureValid: boolean | null; registryMatched: boolean | null
    credentialActive: boolean; walletControl: boolean | null
  }
  evidence: {
    address: string; chainId: number
    anchor: { hash: string; block: number } | null
    revocation: { hash: string; block: number } | null
  } | null
}

export const credentialApi = {
  issued: () => request<{ credentials: IssuedCredential[] }>('admin/credentials'),
  issue: (input: { studentId: string; issueDate: string; expirationDate: string }) =>
    request<{ credential: IssuedCredential }>('admin/credentials', input),
  revoke: (id: string) => request<{ credential: IssuedCredential }>('admin/credentials/' + encodeURIComponent(id) + '/revoke', {}),
  sync: (id: string) => request<{ credential: IssuedCredential }>('admin/credentials/' + encodeURIComponent(id) + '/sync', {}),
  wallet: () => request<{ credentials: Credential[] }>('student/credentials'),
  share: (id: string) => request<{ token: string; expiresAt: string }>('student/credentials/' + encodeURIComponent(id) + '/share', {}),
  verify: (token: string) => request<Verification>('verify/' + encodeURIComponent(token)),
}

export const verifyLink = (token: string) =>
  new URL('#verify/' + encodeURIComponent(token), window.location.href).href
