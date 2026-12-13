import { request } from './accountApi'
import type { Verification } from './credentialService'

export type WalletKeyStatus = { publicKey: string | null; recoveryPending: boolean }
export type LiveRequest = { token: string; viewerToken: string; expiresAt: string }
export type LiveChallenge = { partner?: boolean; organization?: string; website?: string; verifierName: string; expiresAt: string; claims: string[] }
export type LiveResult = { phase: 'WAITING' | 'EXPIRED' } | { phase: 'RESULT'; verification: Verification }

export const walletApi = {
  key: () => request<WalletKeyStatus>('student/wallet/key'),
  register: (publicKey: string, proof: string) => request<WalletKeyStatus>('student/wallet/key', { publicKey, proof }),
  recover: (studentId: string) => request<{ complete: boolean }>('admin/wallet-recovery/' + encodeURIComponent(studentId), {}),
  createRequest: (verifierName: string) => request<LiveRequest>('live', { verifierName }),
  result: (viewerToken: string) => request<LiveResult>('live/result/' + encodeURIComponent(viewerToken)),
  challenge: (token: string) => request<LiveChallenge>('student/wallet/requests/' + encodeURIComponent(token)),
  approve: (token: string, credentialId: string, proof: string) =>
    request<void>('student/wallet/requests/' + encodeURIComponent(token), { credentialId, proof }),
}
