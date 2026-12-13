import { useEffect, useState, type FormEvent } from 'react'
import Workspace from '../components/Workspace'
import { request } from '../services/accountApi'

type Developer = { organization: string; email: string }
type KeyInfo = { id: string; suffix: string; createdAt: string }
type Application = {
  apiKey?: KeyInfo | null
  id: string; name: string; website: string; purpose: string; institutionId: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'; feedback: string | null
  submittedAt: string; reviewedAt: string | null
  institution?: { name: string }; developer?: Developer; reviewer?: { fullName: string }
}
type Portal = {
  developer: Developer
  institutions: { id: string; name: string }[]
  applications: Application[]
}
const labels = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected' }

function ApplicationInfo({ app }: { app: Application }) {
  return <>
    <div className="partner-line"><h3>{app.name}</h3><span className={'partner-status ' + app.status}>{labels[app.status]}</span></div>
    <p>{app.institution?.name ?? app.developer?.organization} · {new Date(app.submittedAt).toLocaleDateString()}</p>
    {app.developer && <p>{app.developer.email}</p>}
    <p>{app.website}</p>
    <p className="partner-purpose">{app.purpose}</p>
    {app.reviewedAt && <small>Reviewed {new Date(app.reviewedAt).toLocaleString()} {app.reviewer && 'by ' + app.reviewer.fullName}</small>}
    {app.feedback && <p><strong>Review feedback</strong> · {app.feedback}</p>}

  </>
}

function KeyControls({ app }: { app: Application }) {
  const [key, setKey] = useState(app.apiKey)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function change(action: 'generate' | 'rotate' | 'revoke') {
    if (action === 'rotate' && !window.confirm('Replace the current key immediately? Existing student connections will continue.')) return
    if (action === 'revoke' && !window.confirm('Disable this key and disconnect all students from this app? They will need to approve again.')) return
    setBusy(true)
    setMessage('')
    try {
      const result = await request<{ apiKey: KeyInfo | null; secret?: string }>(
        'developers/applications/' + app.id + '/key', { action, keyId: key?.id })
      setKey(result.apiKey)
      setSecret(result.secret ?? '')
      if (!result.apiKey) setMessage('Key revoked. Student connections have ended.')
    } catch (error) {
      setMessage((error as Error).message)
    } finally { setBusy(false) }
  }
  return <section className="partner-key">
    <h4>Enrollment verification API</h4>
    {key && <p>Active · ••••{key.suffix} · Created {new Date(key.createdAt).toLocaleString()}</p>}
    {secret && <div className="secret-box">
      <label className="field">Save this key now. It appears only once.
        <input readOnly value={secret} onFocus={event => event.currentTarget.select()} />
      </label>
      <div className="actions">
        <button className="action action-secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(secret); setMessage('Copied.') }
          catch { setMessage('Select the key and copy it manually.') }
        }}>Copy key</button>
        <button className="action action-secondary" onClick={() => { setSecret(''); setMessage('') }}>Hide key</button>
      </div>
    </div>}
    <div className="actions">
      {key ? <>
        <button disabled={busy} className="action action-secondary" onClick={() => change('rotate')}>Rotate key</button>
        <button disabled={busy} className="action action-secondary" onClick={() => change('revoke')}>Revoke key</button>
      </> : <button className="action action-primary" disabled={busy} onClick={() => change('generate')}>Generate API key</button>}
    </div>
    {message && <p role="status">{message}</p>}
    <details><summary>Connect your server</summary>
      <p>Keep the API key and viewer token on your server. Send JSON with <code>Authorization: Bearer &lt;key&gt;</code>.</p>
      <ol>
        <li>POST <code>/api/partners/requests</code> with <code>{'{}'}</code>. Save the viewerToken against the signed-in user.</li>
        <li>Open approvalUrl for that user. The student has five minutes to approve.</li>
        <li>POST <code>/api/partners/status</code> with <code>{'{"viewerToken":"…"}'}</code>. Recheck before granting each benefit.</li>
      </ol>
      <p>WAITING means approval is pending. Only STUDENT confirms enrollment. STANDARD means eligibility could not be confirmed.</p>
    </details>
  </section>
}

export function PartnerReviews() {
  const [apps, setApps] = useState<Application[]>([])
  const [filter, setFilter] = useState<Application['status']>('PENDING')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function load() {
    setBusy(true)
    setError('')
    try { setApps(await request<Application[]>('admin/partners')) }
    catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  async function decide(id: string, status: 'APPROVED' | 'REJECTED', feedback: string) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await request('admin/partners/' + id, { status, feedback })
      setNotice('Application ' + labels[status].toLowerCase() + '.')
      await load()
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  const visible = apps.filter(app => app.status === filter)
  return <>
    <div className="partner-line"><h2>Partner approvals</h2><button className="action action-secondary" disabled={busy} onClick={load}>Refresh</button></div>
    <p>Review the organization and its intended use of enrollment verification. Contact details are supplied by the applicant.</p>
    <div className="partner-filters">
      {(['PENDING', 'APPROVED', 'REJECTED'] as const).map(status =>
        <button key={status} aria-pressed={filter === status} onClick={() => setFilter(status)}>
          {labels[status]} · {apps.filter(app => app.status === status).length}
        </button>)}
    </div>
    {error && <p role="alert" className="feedback feedback-error">{error}</p>}
    {notice && <p role="status" className="feedback feedback-success">{notice}</p>}
    {busy && <p role="status">Updating applications…</p>}
    {!busy && !error && !visible.length && <p>No {labels[filter].toLowerCase()} applications.</p>}
    {visible.map(app => <article className="partner-card" key={app.id}>
      <ApplicationInfo app={app} />
      {app.status === 'PENDING' && <form onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const decision = fields.get('decision') === 'approve' ? 'APPROVED' : 'REJECTED'
        void decide(app.id, decision, String(fields.get('feedback')))
      }}>
        <label className="field">Decision
          <select name="decision" required defaultValue=""><option value="" disabled>Choose a decision</option>
            <option value="approve">Approve registration</option><option value="reject">Reject registration</option>
          </select>
        </label>
        <label className="field">Reason if rejected<input name="feedback" maxLength={500} /></label>
        <button disabled={busy} className="action action-primary">Submit decision</button>
      </form>}
    </article>)}
  </>
}

export default function DeveloperPortal() {
  const [portal, setPortal] = useState<Portal | null>()
  const [register, setRegister] = useState(true)
  const [editing, setEditing] = useState<Application | null>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  async function run(path?: string, body?: object) {
    setBusy(true)
    setError('')
    try {
      if (path) {
        await request('developers/' + path, body)
        setEditing(undefined)
        setPortal(undefined)
      }
      setPortal(await request<Portal | null>('developers'))
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void run() }, [])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields: Record<string, string> = {}
    new FormData(event.currentTarget).forEach((value, key) => { fields[key] = String(value) })
    void run(portal ? 'applications' : register ? 'register' : 'login', fields)
  }
  return <Workspace title="Developer portal" description={portal ? portal.developer.organization + ' · ' + portal.developer.email :
    'Register your organization and request university approval to verify student enrollment.'}
    toolbar={portal ? <>
      <button disabled={busy} aria-pressed={editing === undefined} onClick={() => { setEditing(undefined); void run() }}>My applications</button>
      <button disabled={busy} aria-pressed={editing !== undefined} onClick={() => { setEditing(null); setError('') }}>Register an app</button>
      <button disabled={busy} onClick={() => void run('logout', {})}>Developer sign out</button>
    </> : <>
      <button aria-pressed={register} onClick={() => { setRegister(true); setError('') }}>Register organization</button>
      <button aria-pressed={!register} onClick={() => { setRegister(false); setError('') }}>Developer sign in</button>
    </>}>
    {error && <p className="feedback feedback-error" role="alert">{error} <button onClick={() => void run()}>Refresh</button></p>}
    {busy && <p role="status">Updating developer portal…</p>}
    {portal === null && <form className="partner-form" key={String(register)} onSubmit={submit}>
      <h2>{register ? 'Create a developer account' : 'Developer sign in'}</h2>
      {register && <label className="field">Organization name<input required name="organization" maxLength={120} autoComplete="organization" /></label>}
      <label className="field">Work email<input type="email" name="email" required autoComplete="username" /></label>
      <label className="field">Password<input type="password" name="password" required minLength={15} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} />
        {register && <small>Use 15 to 128 characters.</small>}</label>
      <button className="action action-primary" disabled={busy}>{register ? 'Create developer account' : 'Sign in'}</button>
    </form>}
    {portal && editing === undefined && <>
      <div className="partner-line"><h2>My applications</h2><button className="action action-secondary" disabled={busy} onClick={() => void run()}>Refresh</button></div>
      {!portal.applications.length && <><p>Submit your first app for university review.</p>
        <button className="action action-primary" onClick={() => setEditing(null)}>Register an app</button></>}
      {portal.applications.map(app => <article className="partner-card" key={app.id}>
        <ApplicationInfo app={app} />
        {app.status === 'APPROVED' && <KeyControls key={app.apiKey?.id ?? 'new'} app={app} />}
        {app.status === 'REJECTED' && <button className="action action-secondary" onClick={() => setEditing(app)}>Revise and resubmit</button>}
      </article>)}
    </>}
    {portal && editing !== undefined && <form className="partner-form" onSubmit={submit}>
      <h2>Request enrollment verification</h2>
      <label className="field">University<select name="institutionId" required defaultValue={editing?.institutionId ?? ''}>
        <option value="" disabled>Select a university</option>
        {portal.institutions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label className="field">Application name<input name="name" required maxLength={100} defaultValue={editing?.name} /></label>
      <label className="field">Website<input name="website" type="url" placeholder="https://example.org" required maxLength={500} defaultValue={editing?.website} /></label>
      <label className="field">How will you use enrollment verification?<textarea name="purpose" required maxLength={800} rows={4} defaultValue={editing?.purpose} /></label>
      <button className="action action-primary" disabled={busy}>Submit for review</button>
    </form>}
  </Workspace>
}
