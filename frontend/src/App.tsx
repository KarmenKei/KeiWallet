import DeveloperPortal from './pages/Partners'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { accountApi, type Account } from './services/accountApi'
import AccountPortal from './pages/AccountPortal'
import VerifyCredential from './pages/VerifyCredential'
import RequestVerification from './pages/RequestVerification'

function listen(callback: () => void) {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

function Home() {
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="site-width hero-content">
          <div className="hero-copy">
            <p className="section-label">Academic credentials</p>
            <h1 id="hero-title">Student status,<br /><span>ready to verify.</span></h1>
            <p className="hero-description">Keep your student ID, enrollment certificate and academic awards together. Share a credential or verify enrollment for student benefits.</p>
            <div className="hero-actions">
              <a className="action action-light" href="#account">Open KeiWallet</a>
              <a className="action hero-link" href="#verify">Verify a credential</a>
            </div>
          </div>
          <div className="hero-sample">
            <div className="sample-card">
              <div className="sample-top">
                <span className="sample-emblem icon icon-university" aria-hidden="true" />
                <span className="sample-label">Sample credential</span>
              </div>
              <p className="sample-issuer">University records</p>
              <h2>Enrollment<br />certificate</h2>
              <div className="sample-bottom">
                <div><span>Student</span><strong>Ariun Bat</strong></div>
                <span className="status-pill status-active">Active</span>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="wrapper workflow" aria-labelledby="workflow-title">
        <div className="site-width">
          <h2 id="workflow-title">From university to verifier</h2>
          <div className="role-grid">
            <article className="role-card">
              <span className="role-icon icon icon-university" aria-hidden="true" />
              <h3>University</h3>
              <p>Manage the student roster, issue academic credentials, and revoke them when needed.</p>
            </article>
            <article className="role-card">
              <span className="role-icon icon icon-wallet" aria-hidden="true" />
              <h3>Student</h3>
              <p>Open your wallet to view your certificates and create a verification link.</p>
            </article>
            <article className="role-card">
              <span className="role-icon icon icon-verify" aria-hidden="true" />
              <h3>Verifier</h3>
              <p>Open a shared link to check a certificate’s signature, expiration, and revocation status.</p>
            </article>
          </div>
        </div>
      </section>
    </>
  )
}

export default function App() {
  const hash = useSyncExternalStore(listen, () => window.location.hash)
  const activationCode = hash.startsWith('#activate/') ? hash.slice('#activate/'.length) : ''
  const presentToken = hash.startsWith('#present/') ? hash.slice('#present/'.length) : ''
  const onAccountPage = hash === '#account' || hash.startsWith('#activate/') || Boolean(presentToken)
  const verify = hash === '#verify' || hash.startsWith('#verify/') || hash === '#request'
  const token = hash.startsWith('#verify/') ? hash.slice('#verify/'.length) : ''
  const [account, setAccount] = useState<Account | null>(null)
  const [checking, setChecking] = useState(true)
  const [sessionError, setSessionError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')

  useEffect(() => {
    let current = true
    accountApi.session()
      .then(({ account }) => { if (current) setAccount(account) })
      .catch((error: Error) => { if (current) setSessionError(error.message) })
      .finally(() => { if (current) setChecking(false) })
    return () => { current = false }
  }, [])

  async function signOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      await accountApi.logout()
      setAccount(null)
    } catch (error) {
      setSignOutError((error as Error).message)
    } finally {
      setSigningOut(false)
    }
  }


  return (
    <>
      <a className="skip-link" href="#main" onClick={(event) => {
        event.preventDefault()
        document.getElementById('main')?.focus()
      }}>Skip to content</a>
      <header id="header" className="masthead">
        <div className="site-width masthead-content">
          <a className="wordmark" href="#home">
            <span className="wordmark-icon" aria-hidden="true">K</span> KeiWallet
          </a>
          <nav className="site-nav" aria-label="Main navigation">
            <a href="#developers" aria-current={hash === '#developers' ? 'page' : undefined}>Developers</a>
            <a aria-current={verify ? 'page' : undefined} href="#verify">Verify</a>
            {account ? (
              <details className="header-account">
                <summary className="action action-primary">Account</summary>
                <div className="header-account-panel">
                  <p className="header-account-user">{account.fullName}</p>
                  <a href="#account" aria-current={onAccountPage ? 'page' : undefined}
                    onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open') }}>
                    {account.role === 'ADMIN' ? 'Credential issuance' : 'Student wallet'}
                  </a>
                  <button type="button" disabled={signingOut} onClick={() => void signOut()}>
                    {signingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                  {signOutError && <p role="alert" className="feedback feedback-error">{signOutError}</p>}
                </div>
              </details>
            ) : <a className="action action-primary" aria-current={onAccountPage ? 'page' : undefined} href="#account">Account</a>}
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {hash === '#developers' ? <DeveloperPortal /> : onAccountPage ? (
          <AccountPortal key={activationCode || presentToken || 'account'} account={account} activationCode={activationCode} presentToken={presentToken}
            checking={checking} sessionError={sessionError} onSignIn={(signedIn) => {
              setSessionError('')
              setAccount(signedIn)
              if (activationCode) window.location.replace('#account')
            }} />
        ) : hash === '#request' ? <RequestVerification /> : verify ? <VerifyCredential key={token} token={token} /> : <Home />}
      </main>
      <footer className="site-footer">
        <div className="site-width footer-content">
          <a className="footer-brand" href="#home">KeiWallet</a>
          <nav className="footer-nav" aria-label="Footer navigation">
            <a href="#verify">Verify a credential</a>
            <a href="#account">Account</a>
          </nav>
        </div>
      </footer>
    </>
  )
}
