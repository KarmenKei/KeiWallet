import { useEffect, useState, type FormEvent } from 'react'
import Workspace from '../components/Workspace'
import type { Account } from '../services/accountApi'
import { credentialApi, type Credential } from '../services/credentialService'
import { findDeviceKey, signWithDevice } from '../services/deviceKey'
import { walletApi, type LiveChallenge } from '../services/walletApi'

export default function PresentCredential({ account, token }: { account: Account; token: string }) {
  const [challenge, setChallenge] = useState<LiveChallenge | null>(null)
  const [credentials, setCredentials] = useState<Credential[]>([])
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [approved, setApproved] = useState(false)

  useEffect(() => {
    let current = true
    if (account.role === 'STUDENT') {
      Promise.all([walletApi.challenge(token), credentialApi.wallet()])
        .then(([challenge, wallet]) => {
          if (!current) return
          setChallenge(challenge)
          setCredentials(wallet.credentials.filter((item) => item.status === 'ACTIVE' && item.holderBound && item.chainRequired))
        })
        .catch((error: Error) => { if (current) setError(error.message) })
    }
    return () => { current = false }
  }, [token, account.role])

  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const credentialId = String(new FormData(event.currentTarget).get('credential'))
    setPending(true)
    setError('')
    try {
      const local = await findDeviceKey(account.id)
      const status = await walletApi.key()
      if (!local || status.publicKey !== local.publicKey || status.recoveryPending) {
        throw new Error('Open this request in the browser where you registered your wallet key.')
      }
      const proof = await signWithDevice(local, ['keiwallet:live-verification:v1', token, credentialId])
      await walletApi.approve(token, credentialId, proof)
      setApproved(true)
    } catch (error) { setError((error as Error).message) }
    finally { setPending(false) }
  }

  return (
    <Workspace title="Approve verification" description="Review the request before sharing a credential from your wallet.">
      {account.role !== 'STUDENT' && <p>Sign in with your student account to respond to this request.</p>}
      {account.role === 'STUDENT' && !challenge && !error && <p role="status">Opening request…</p>}
      {approved ? <p className="feedback feedback-success" role="status">Approved. The verifier can now review the result.</p> : challenge && (
        <>
          <h2>{challenge.verifierName}</h2>
          <p>The verifier entered this name. Confirm who made the request before approving.</p>
          <p>Expires at {new Date(challenge.expiresAt).toLocaleTimeString()}.</p>
          <ul>{challenge.claims.map((claim) => <li key={claim}>{claim}</li>)}</ul>
          {credentials.length > 0 ? (
            <form className="form-stack" onSubmit={approve}>
              <label className="field">Credential to share
                <select name="credential" defaultValue={credentials[0].id}>
                  {credentials.map((item) => <option key={item.id} value={item.id}>{item.issuerName} · {item.issueDate}</option>)}
                </select>
              </label>
              <button className="action action-primary" disabled={pending}>Approve and share</button>
            </form>
          ) : <p>Your wallet needs an active blockchain credential issued to its registered key.</p>}
        </>
      )}
      {error && <p className="feedback feedback-error" role="alert">{error}</p>}
      <div className="actions"><a className="action action-secondary" href="#account">{approved ? 'Return to wallet' : 'Close request'}</a></div>
    </Workspace>
  )
}
