import StudentIdentity from '../components/StudentIdentity'
import Activity from '../components/Activity'
import { useEffect, useState } from 'react'
import CredentialCard from '../components/CredentialCard'
import ConnectedApps from '../components/ConnectedApps'
import WalletKeySetup from '../components/WalletKeySetup'
import Workspace from '../components/Workspace'
import { request, type Account } from '../services/accountApi'
import { credentialApi, verifyLink, type Credential } from '../services/credentialService'

export default function StudentWallet({ account }: { account: Account }) {
  const [tab, setTab] = useState('Credentials')
  const [certificates, setCertificates] = useState<Credential[] | null>(null)
  const [error, setError] = useState('')
  const [creatingLink, setCreatingLink] = useState(false)
  const [share, setShare] = useState<{ id: string; url: string; expiresAt: string } | null>(null)
  const [copyStatus, setCopyStatus] = useState('')

  useEffect(() => {
    if (tab !== 'Credentials') return
    let current = true
    credentialApi.wallet()
      .then(({ credentials }) => { if (current) setCertificates(credentials) })
      .catch((error: Error) => { if (current) setError(error.message) })
    return () => { current = false }
  }, [tab])

  async function download(id: string) {
    if (!window.confirm('This file includes your name, student and institution IDs, certificate details, and public keys. Anyone with a copy can read it. Downloaded copies cannot be recalled. Continue?')) return
    setCreatingLink(true)
    setError('')
    try {
      const file = await request('student/credentials/' + encodeURIComponent(id) + '/export', {})
      const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'keiwallet-' + id + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (err) {
      setError((err as Error).message)
    } finally { setCreatingLink(false) }
  }

  async function createLink(id: string) {
    setCreatingLink(true)
    setError('')
    setShare(null)
    setCopyStatus('')
    try {
      const { token, expiresAt } = await credentialApi.share(id)
      setShare({ id, url: verifyLink(token), expiresAt })
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setCreatingLink(false)
    }
  }

  return (
    <Workspace title="Student wallet" description={account.fullName + ' · ' + account.institution}
      toolbar={['Credentials', 'Student ID', 'Connected apps', 'History'].map(name =>
        <button key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>)}>
      {tab === 'Student ID' && <StudentIdentity account={account} />}
      {tab === 'History' && <Activity />}
      {tab === 'Connected apps' && <ConnectedApps />}
      {tab === 'Credentials' && <>
      <h2>Your certificates</h2>
      <WalletKeySetup key={account.id} accountId={account.id} />
      {error && <p className="feedback feedback-error status-result" role="alert">{error}</p>}
      {!certificates && !error && <p role="status">Loading your wallet…</p>}
      {certificates?.length === 0 && <p>No certificates yet. Certificates issued by your university will appear here.</p>}
      <ul className="wallet-records">
        {certificates?.map((credential) => (
          <li key={credential.id}>
            <CredentialCard credential={credential}>
              {credential.holderBound && credential.chainRequired && <p className="record-issuer">Eligible for live verification on the bound wallet.</p>}
              {credential.status === 'ACTIVE' && (
                <div className="actions">
                  <button className="action action-secondary" disabled={creatingLink}
                    onClick={() => void createLink(credential.id)}>Create verification link</button>
                  {credential.chainRequired && <button className="action action-secondary" disabled={creatingLink}
                    onClick={() => void download(credential.id)}>Download credential (JSON)</button>}
                </div>
              )}
              {share?.id === credential.id && (
                <div className="secret-box">
                  <label className="field">Verification link
                    <input readOnly value={share.url} onFocus={(event) => event.currentTarget.select()} />
                  </label>
                  <p>Anyone with this link can view the certificate until {new Date(share.expiresAt).toLocaleString()}.</p>
                  <div className="actions">
                    <button className="action action-primary" onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(share.url)
                        setCopyStatus('Link copied.')
                      } catch {
                        setCopyStatus('Select the link above to copy it manually.')
                      }
                    }}>Copy link</button>
                    <a className="action action-secondary" href={share.url}>Open verification</a>
                    {copyStatus && <span role="status">{copyStatus}</span>}
                  </div>
                </div>
              )}
            </CredentialCard>
          </li>
        ))}
      </ul>
      </>}
    </Workspace>
  )
}
