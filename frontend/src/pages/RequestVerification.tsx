import { qrLink } from '../services/credentialService'
import { useEffect, useState, type FormEvent } from 'react'
import QRCode from 'qrcode'
import VerificationEvidence from '../components/VerificationEvidence'
import Workspace from '../components/Workspace'
import { walletApi, type LiveRequest, type LiveResult } from '../services/walletApi'

export default function RequestVerification() {
  const [live, setLive] = useState<(LiveRequest & { url: string; qr: string }) | null>(null)
  const [result, setResult] = useState<LiveResult | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!live) return
    let current = true
    let timer: number | undefined
    async function poll(viewerToken: string) {
      try {
        const result = await walletApi.result(viewerToken)
        if (!current) return
        setResult(result)
        setError('')
        if (result.phase === 'EXPIRED') return
      } catch {
        if (!current) return
        setError('Connection interrupted. KeiWallet will retry. Check that the result is current before relying on it.')
      }
      timer = window.setTimeout(() => void poll(viewerToken), 1500)
    }
    void poll(live.viewerToken)
    return () => { current = false; window.clearTimeout(timer) }
  }, [live])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setPending(true)
    try {
      const verifierName = String(new FormData(event.currentTarget).get('verifierName'))
      const request = await walletApi.createRequest(verifierName)
      const url = new URL('#present/' + request.token, window.location.href).href
      setResult(null)
      setLive({ ...request, url, qr: await QRCode.toDataURL(qrLink(url), { width: 256, margin: 2, errorCorrectionLevel: 'M' }) })
    } catch (error) { setError((error as Error).message) }
    finally { setPending(false) }
  }

  return (
    <Workspace title="Live student verification" description="Ask a student to approve a one-time verification from their wallet."
      sidebar={<nav className="workspace-menu" aria-label="Verification options"><a href="#verify">Check a shared link</a><a href="#request" aria-current="step">Live verification</a></nav>}>
      {!live && (
        <>
          <h2>Create a verification request</h2>
          <p>The student will see the name you enter and the claims you are asking to verify.</p>
          <form className="form-stack" onSubmit={create}>
            <label className="field">Your name or organization<input name="verifierName" required maxLength={80} /></label>
            <button className="action action-primary" disabled={pending}>Create QR request</button>
          </form>
        </>
      )}
      {live && (!result || result.phase === 'WAITING') && (
        <>
          <h2>Waiting for student approval</h2>
          <p>Ask the student to scan this code or open the link. Expires at {new Date(live.expiresAt).toLocaleTimeString()}.</p>
          <img className="verification-qr" src={live.qr} width={256} height={256} alt="QR code for this live verification request" />
          <label className="field">Student request link<input readOnly value={live.url} onFocus={(event) => event.target.select()} /></label>
          <div className="actions"><a className="action action-secondary" href={live.url} target="_blank" rel="noreferrer">Open student request</a></div>
        </>
      )}
      {result?.phase === 'EXPIRED' && <p role="status">This request expired. Create a new request to continue.</p>}
      {result?.phase === 'RESULT' && <VerificationEvidence verification={result.verification} />}
      {live && <div className="actions"><button className="action action-secondary" type="button" onClick={() => { setLive(null); setResult(null); setError('') }}>Start another request</button></div>}
      {error && <p className="feedback feedback-error" role="alert">{error}</p>}
    </Workspace>
  )
}
