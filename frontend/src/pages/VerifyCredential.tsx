import { useEffect, useState, type FormEvent } from 'react'
import VerificationEvidence from '../components/VerificationEvidence'
import Workspace from '../components/Workspace'
import { ApiError } from '../services/accountApi'
import { credentialApi, type Verification } from '../services/credentialService'

export default function VerifyCredential({ token }: { token: string }) {
  const [result, setResult] = useState<Verification | null>(null)
  const [loading, setLoading] = useState(Boolean(token))
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    if (!token) return
    let current = true
    credentialApi.verify(token)
      .then((result) => { if (current) setResult(result) })
      .catch((error: Error) => {
        if (!current) return
        setUnavailable(error instanceof ApiError && error.status === 404)
        setError(error.message)
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [token])

  useEffect(() => {
    if (!result?.identity) return
    const timeout = window.setTimeout(() => {
      setResult(null)
      setError('Student ID expired. Scan the current QR code.')
    }, Math.max(0, Date.parse(result.identity.expiresAt) - Date.now()))
    return () => window.clearTimeout(timeout)
  }, [result])

  function checkLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('link')).trim()
    let code = value
    try { code = new URL(value).hash.replace(/^#verify\//, '') } catch { /* A raw sharing code is also accepted. */ }
    if (!/^[A-Za-z0-9_-]{43}$/.test(code)) {
      setError('Enter a KeiWallet verification link or sharing code.')
      return
    }
    window.location.hash = 'verify/' + code
  }

  return (
    <Workspace title="Verify a credential" description="Check an academic credential shared with you by a student."
      sidebar={(
        <nav className="workspace-menu" aria-label="Verification steps">
          <a href="#verify" aria-current={token ? undefined : 'step'}>
            <span className="icon icon-link" aria-hidden="true" /> {token ? 'Check another link' : 'Submit a link'}
          </a>
          <a href="#request">Request live verification</a>
          <span className="workspace-menu-item" aria-current={token ? 'step' : undefined}>
            <span className="icon icon-check" aria-hidden="true" /> Review result
          </span>
        </nav>
      )}>
      <h2>{token ? 'Verification result' : 'Open a shared link'}</h2>
      {!token && <p>Paste the link from the student’s wallet. You can check it without signing in.</p>}
      {!token && (
        <form className="form-stack" onSubmit={checkLink}>
          <label className="field">Verification link or code<input name="link" required maxLength={512} autoComplete="off" /></label>
          <button className="action action-primary">Verify credential</button>
        </form>
      )}
      {loading && <p role="status">Checking the certificate…</p>}
      {error && (
        <div className="feedback feedback-error" role="alert">
          {unavailable && <strong>Invalid link. </strong>}{error}
          {unavailable && <p>Ask the student to send a fresh verification link.</p>}
        </div>
      )}
      {!token && !error && (
        <section className="verification-checks" aria-labelledby="checks-title">
          <h3 id="checks-title">What KeiWallet checks</h3>
          <ul>
            <li><strong>Signature</strong> Confirms the certificate matches the university’s signed record.</li>
            <li><strong>Expiration</strong> Checks whether the certificate is still within its validity period.</li>
            <li><strong>Revocation</strong> Checks whether the university withdrew the certificate.</li>
          </ul>
        </section>
      )}
      {result && <VerificationEvidence verification={result} />}
    </Workspace>
  )
}
