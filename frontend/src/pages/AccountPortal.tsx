import { useState, type FormEvent } from 'react'
import { accountApi, type Account } from '../services/accountApi'
import Workspace from '../components/Workspace'
import IssuerDashboard from './IssuerDashboard'
import StudentWallet from './StudentWallet'
import PresentCredential from './PresentCredential'

type Mode = 'login' | 'activate' | 'reset'

const copy = {
  login: { title: 'Sign in', help: 'Use your university account to open KeiWallet.' },
  activate: { title: 'Activate student account', help: 'Enter the one-time activation code from your university and choose a password.' },
  reset: { title: 'Reset student password', help: 'Ask your university administrator for a one-time reset code, then use it to choose a new password.' },
}

export default function AccountPortal({ account, activationCode, presentToken, checking, sessionError, onSignIn }: {
  account: Account | null
  activationCode: string
  presentToken: string
  checking: boolean
  sessionError: string
  onSignIn: (account: Account) => void
}) {
  const [mode, setMode] = useState<Mode>(activationCode ? 'activate' : 'login')
  const [prefilled, setPrefilled] = useState(/^[A-Za-z0-9_-]{43}$/.test(activationCode))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [loginEmail, setLoginEmail] = useState('')
  const signingIn = mode === 'login'

  function changeMode(next: Mode) {
    setMode(next)
    setError('')
    setNotice('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const password = String(data.get('password'))
    setError('')
    setNotice('')
    if (!signingIn && password !== data.get('confirmPassword')) {
      setError('The passwords must match.')
      return
    }
    setPending(true)
    try {
      if (mode === 'login') {
        const { account } = await accountApi.login(String(data.get('email')), password)
        onSignIn(account)
      } else {
        const code = mode === 'activate' && prefilled ? activationCode : String(data.get('code'))
        const identity = await accountApi.completeCode(mode, code, password)
        setPrefilled(false)
        setMode('login')
        if (identity) setLoginEmail(identity.email)
        setNotice(identity
          ? `Account activated for ${identity.fullName}. Sign in with your new password.`
          : 'Password changed. Sign in with your new password.')
      }
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  if (checking) return <Workspace title="KeiWallet account" description="Use your university account.">
    <p role="status">Checking your session…</p>
  </Workspace>

  if (account && activationCode) return (
    <Workspace title="Activate student account" description="Set a password for an invited student account.">
      <h2>You’re already signed in</h2>
      <p>Open the invitation in a private browser window or sign out from the Account menu first.</p>
      <div className="actions"><a className="action action-secondary" href="#account">Return to your account</a></div>
    </Workspace>
  )

  if (account && presentToken) return <PresentCredential account={account} token={presentToken} />

  if (account) {
    return account.role !== 'STUDENT' ? <IssuerDashboard account={account} /> : <StudentWallet account={account} />
  }

  const formError = error ?? sessionError

  return (
    <Workspace title="KeiWallet account" description={presentToken ? 'Sign in as a student to review the verification request.' : 'Manage access to your university account.'}
      sidebar={(
        <div className="workspace-menu" role="group" aria-label="Account options">
          <button type="button" aria-pressed={mode === 'login'} disabled={pending} onClick={() => changeMode('login')}>
            <span className="icon icon-id" aria-hidden="true" /> Sign in
          </button>
          <button type="button" aria-pressed={mode === 'activate'} disabled={pending} onClick={() => changeMode('activate')}>
            <span className="icon icon-key" aria-hidden="true" /> Activate student account
          </button>
          <button type="button" aria-pressed={mode === 'reset'} disabled={pending} onClick={() => changeMode('reset')}>
            <span className="icon icon-reset" aria-hidden="true" /> Forgot password?
          </button>
        </div>
      )}>
      <h2>{copy[mode].title}</h2>
      <p>{mode === 'activate' && prefilled ? 'Choose a password to finish activating your student account.' : copy[mode].help}</p>
      {formError && <p className="feedback feedback-error" role="alert">{formError}</p>}
      {notice && <p className="feedback feedback-success" role="status">{notice}</p>}
      <form key={mode} className="form-stack" onSubmit={submit}>
        {signingIn
          ? <label className="field">University email<input name="email" defaultValue={loginEmail} type="email" autoComplete="username" required maxLength={254} /></label>
          : (mode === 'reset' || !prefilled) && <label className="field">One-time code<input name="code" autoComplete="one-time-code" spellCheck={false} required maxLength={60} /></label>}
        <label className="field">{signingIn ? 'Password' : 'New password'}
          <input name="password" type="password" autoComplete={signingIn ? 'current-password' : 'new-password'}
            required minLength={signingIn ? undefined : 15} maxLength={128} aria-describedby={signingIn ? undefined : 'password-help'} />
          {!signingIn && <small id="password-help">Use at least 15 characters.</small>}
        </label>
        {!signingIn && (
          <label className="field">Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" required maxLength={128} /></label>
        )}
        <button className="action action-primary" disabled={pending}>{copy[mode].title}</button>
      </form>
    </Workspace>
  )
}
