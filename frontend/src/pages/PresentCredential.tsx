import { useEffect, useState, type FormEvent } from 'react'
import Workspace from '../components/Workspace'
import { request, type Account } from '../services/accountApi'
import { credentialNames, credentialApi, type Credential } from '../services/credentialService'
import { registeredDevice, signWithDevice } from '../services/deviceKey'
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
    const selection = new FormData(event.currentTarget).get('credential')
    setPending(true)
    setError('')
    try {
      const local = await registeredDevice(account.id)
      const credentialId = challenge?.partner
        ? (await request<{ credential: Credential }>('student/credentials/prepare', {})).credential.id
        : String(selection)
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
          <p>{challenge.partner ? challenge.verifierName + ' will receive your enrollment eligibility and its validity date. Return to the app after approval.' : 'The verifier entered this name. Confirm who made the request before approving.'}</p>
          {challenge.organization && <p>{challenge.organization} · {challenge.website}</p>}
          <p>Expires at {new Date(challenge.expiresAt).toLocaleTimeString()}.</p>
          <ul>{challenge.claims.map((claim) => <li key={claim}>{claim}</li>)}</ul>
          {challenge.partner || credentials.length > 0 ? (
            <form className="form-stack" onSubmit={approve}>
               {challenge.partner ? <p>KeiWallet will use your registered browser and current enrollment certificate. On first use it sets up your wallet key and obtains a certificate from your university.</p> : <label className="field">Credential to share
                <select name="credential" defaultValue={credentials[0].id}>
                  {credentials.map((item) => <option key={item.id} value={item.id}>{credentialNames[item.kind]} · {item.detail ?? item.issuerName} · {item.issueDate}</option>)}
                </select>
              </label>}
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
