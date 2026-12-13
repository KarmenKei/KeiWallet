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

function partnerUrl(local: number, mobile: number) {
  return location.protocol === 'https:' ? 'https://' + location.hostname + ':' + mobile : 'http://127.0.0.1:' + local
}

function Home() {
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="site-width hero-content">
          <div className="hero-copy">
            <p className="section-label">University credentials</p>
            <h1 id="hero-title">Your academic<br /><span>identity.</span></h1>
            <p className="hero-description">Carry your student ID and university credentials in one place. Choose what to share when you apply for student benefits.</p>
            <div className="hero-actions">
              <a className="action action-light" href="#account">Open my wallet →</a>
              <a className="action hero-link" href="#verify">Verify a credential</a>
            </div>
          </div>
          <div className="hero-sample">
            <div className="sample-card">
              <div className="sample-top">
                <span className="sample-emblem icon icon-check" aria-hidden="true" />
                <span className="sample-label">Sample credential</span>
              </div>
              <p className="sample-issuer">KeiWallet University</p>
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
          <h2 id="workflow-title">Use your student status</h2>
          <div className="role-grid">
            <a className="role-card music" href={partnerUrl(4200, 8444)}>
              <span className="benefit-mark" aria-hidden="true">♫</span>
              <h3>KeiMusic ↗</h3>
              <p>Reserve a seat at Campus Acoustic Night for ₮10,000 with verified enrollment.</p>
            </a>
            <a className="role-card transit" href={partnerUrl(4300, 8445)}>
              <span className="benefit-mark" aria-hidden="true">CT</span>
              <h3>Campus Transit ↗</h3>
              <p>Activate a 30-day bus pass at half price and show your boarding QR on each ride.</p>
            </a>
            <a className="role-card" href="#request">
              <span className="benefit-mark icon icon-verify" aria-hidden="true" />
              <h3>Live verification →</h3>
              <p>Request a credential from a student and check the university’s signature and registry record.</p>
            </a>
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
        <div className="kw-header">
          <a className="kw-brand" href="#home">
            <span className="kw-mark" aria-hidden="true">K</span> KeiWallet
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
