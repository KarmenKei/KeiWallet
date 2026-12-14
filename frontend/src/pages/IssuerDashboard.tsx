import Explorer from '../components/Explorer'
import Staff from '../components/Staff'
import { Jobs, Pager, Batch } from '../components/Batch'
import Analytics from '../components/Analytics'
import { PartnerReviews } from './Partners'
import { useEffect, useState, type FormEvent } from 'react'
import CredentialCard from '../components/CredentialCard'
import StaffNavigation, { type Section } from '../components/StaffNavigation'
import './staff.css'
import { accountApi, type Account, type RosterStudent } from '../services/accountApi'
import { credentialApi, credentialNames, type CredentialKind, type Credential, type IssuedCredential } from '../services/credentialService'
import UniversityAdmin from './UniversityAdmin'

const sectionsFor: Record<Exclude<Account['role'], 'STUDENT'>, Section[]> = {
  SYSTEM: ['Universities'],
  ADMIN: ['Students', 'Issue certificate', 'Issued certificates', 'Jobs', 'Explorer', 'Analytics', 'Partners', 'Staff'],
  REGISTRAR: ['Students', 'Issue certificate', 'Issued certificates', 'Jobs', 'Explorer'],
  AUDITOR: ['Analytics', 'Explorer', 'Jobs'],
  SUPPORT: ['Students'],
}

function IssueCertificate({ onIssued }: { onIssued: (credential: Credential) => void }) {
  const [students, setStudents] = useState<RosterStudent[] | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const today = new Date().toISOString().slice(0, 10)
  const [studentQuery, setStudentQuery] = useState('')
  const [kind, setKind] = useState<CredentialKind>('ENROLLMENT')
  const [selected, setSelected] = useState('')

  useEffect(() => {
    let current = true
    setStudents(previous => previous ? [] : null)
    setError('')
    const timer = setTimeout(() => accountApi.roster(studentQuery, kind === 'ENROLLMENT' ? 'enrolled' : 'all')
      .then(({ students }) => { if (current) setStudents(students) })
      .catch((error: Error) => { if (current) setError(error.message) }), 200)
    return () => { current = false; clearTimeout(timer) }
  }, [studentQuery, kind])

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setError('')
    setPending(true)
    try {
      const { credential } = await credentialApi.issue({
        kind, detail: String(fields.get('detail') ?? ''),
        studentId: String(fields.get('studentId')),
        issueDate: String(fields.get('issueDate')),
        expirationDate: String(fields.get('expirationDate')),
      })
      onIssued(credential)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  const matches = students

  return (
    <>
      <h2>Issue an academic credential</h2>
      {!students && !error && <p role="status">Loading students…</p>}
      {students && (
        <form id="issue-form" onSubmit={issue}>
          <label className="field">Credential type
            <select value={kind} onChange={event => { setKind(event.target.value as CredentialKind); setSelected('') }}>
              {Object.entries(credentialNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {kind !== 'ENROLLMENT' && <label className="field">Award or qualification
            <input key={kind} required maxLength={200} name="detail" placeholder="Enter the official title and relevant details" />
          </label>}
          <label className="field">Find a student · first 25 results
            <input type="search" value={studentQuery} onChange={(event) => {
              setStudentQuery(event.currentTarget.value)
              setSelected('')
            }} placeholder="Name or student number" />
          </label>
          <div className="field issue-student-field">
            <label htmlFor="certificate-student">Student</label>
            <div className="select-wrap">
              <select id="certificate-student" name="studentId" value={selected}
                onChange={(event) => setSelected(event.currentTarget.value)} required>
                <option value="" disabled>Select a student</option>
                {matches?.map((student) => (
                  <option key={student.id} value={student.id}>{student.fullName} · {student.studentNumber}{student.enrollmentStatus === 'INACTIVE' && ' · Inactive'}{student.walletKeyRegistered && !student.walletRecoveryPending ? ' · Wallet key ready' : ''}</option>
                ))}
              </select>
            </div>
            {matches?.length === 0 && <small>No eligible students match your search.</small>}
          </div>
          <div className="form-grid">
            <label className="field">Issue date<input name="issueDate" type="date" defaultValue={today} max={today} required /></label>
            <label className="field">Expiration date<input name="expirationDate" type="date" required /></label>
          </div>
          <button className="action action-primary issue-button" disabled={pending}>Issue certificate</button>
        </form>
      )}
      {error && <p className="feedback feedback-error" role="alert">{error}</p>}
    </>
  )
}

function IssuedCertificates({ notice, onQueued }: { notice: string; onQueued: () => void }) {
  const [page, move] = useState(1)
  const [total, setTotal] = useState(0)
  const [reload, refresh] = useState(0)
  const [credentials, setCredentials] = useState<IssuedCredential[] | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('ALL')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [operation, setOperation] = useState('')

  useEffect(() => {
    let current = true
    setCredentials(null)
    setError('')
    setConfirm(null)
    const timer = setTimeout(() => credentialApi.issued(query, status, page)
      .then(({ credentials, total }) => { if (current) { setCredentials(credentials); setTotal(total) } })
      .catch((error: Error) => { if (current) setError(error.message) }), 200)
    return () => { current = false; clearTimeout(timer) }
  }, [query, status, page, reload])

  async function updateRegistry(id: string, action: 'revoke' | 'sync') {
    setError('')
    setOperation('')
    setPending(true)
    try {
      const { credential } = await credentialApi[action](id)
      setCredentials((previous) => previous?.map((item) => item.id === id ? credential : item) ?? null)
      setConfirm(null)
      refresh(n => n + 1)
      setOperation(credential.registryPending ? 'Registry update pending. Sync the certificate to retry.'
        : action === 'revoke' ? 'Certificate revoked.' : 'Registry record synchronized.')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <h2>Issued certificates</h2>
      <div className="form-grid roster-filters">
        <label className="field">Find certificates
          <input type="search" value={query} onChange={(event) => { move(1); setQuery(event.currentTarget.value) }} placeholder="Name, student number, or credential ID" />
        </label>
        <label className="field">Certificate status
          <select value={status} onChange={(event) => { move(1); setStatus(event.currentTarget.value) }}>
            <option value="ALL">All certificates</option>
            <option value="ACTIVE">Active</option>
            <option value="PENDING">Registry update pending</option>
            <option value="EXPIRED">Expired</option>
            <option value="REVOKED">Revoked</option>
          </select>
        </label>
      </div>
      {(notice || operation) && <p className="feedback feedback-success status-result" role="status">
        {operation || notice}
      </p>}
      {error && <p className="feedback feedback-error status-result" role="alert">{error}</p>}
      {!credentials && !error && <p role="status">Loading certificates…</p>}
      {credentials && <Pager page={page} total={total} move={move} />}
      {credentials && <Batch revoke onQueued={onQueued} rows={credentials.filter(c => c.status === 'ACTIVE').map(c => ({
        id: c.id, label: [c.studentName, c.studentNumber, credentialNames[c.kind], c.issueDate, c.id].join(' · '),
      }))} />}
      <ul className="wallet-records">
        {credentials?.map((credential) => (
          <li key={credential.id}>
            <CredentialCard credential={credential}>
              <details className="credential-history">
                <summary>Issuance history</summary>
                <dl className="record-details">
                  <div><dt>Issued by</dt><dd>{credential.history.issuedBy ?? 'Staff member unavailable'}</dd></div>
                  <div><dt>Issued at</dt><dd>{new Date(credential.history.issuedAt).toLocaleString()}</dd></div>
                  {credential.anchorTx && <div className="record-id"><dt>Issuance transaction</dt><dd><code>{credential.anchorTx}</code></dd></div>}
                  {credential.revocationTx && <div className="record-id"><dt>Revocation transaction</dt><dd><code>{credential.revocationTx}</code></dd></div>}
                  {credential.history.revokedAt && (
                    <>
                      <div><dt>Revoked by</dt><dd>{credential.history.revokedBy ?? 'Staff member unavailable'}</dd></div>
                      <div><dt>Revoked at</dt><dd>{new Date(credential.history.revokedAt).toLocaleString()}</dd></div>
                    </>
                  )}
                </dl>
              </details>
              {credential.chainRequired && <div className="actions">
                <button className="action action-secondary" type="button" disabled={pending}
                  onClick={() => void updateRegistry(credential.id, 'sync')}>{credential.registryPending ? 'Retry registry update' : 'Sync registry'}</button>
              </div>}
              {credential.status !== 'REVOKED' && !credential.registryPending && (
                <div className="actions">
                  {confirm === credential.id ? (
                    <>
                      <p>Revocation is permanent. Existing links will show this certificate as revoked.</p>
                      <button className="action action-primary" disabled={pending} onClick={() => void updateRegistry(credential.id, 'revoke')}>Confirm revocation</button>
                      <button className="action action-secondary" disabled={pending} onClick={() => setConfirm(null)}>Cancel</button>
                    </>
                  ) : <button className="action action-secondary" disabled={pending} onClick={() => setConfirm(credential.id)}>Revoke certificate</button>}
                </div>
              )}
            </CredentialCard>
          </li>
        ))}
      </ul>
    </>
  )
}

export default function IssuerDashboard({ account }: { account: Account }) {
  const sections = account.role === 'STUDENT' ? [] : sectionsFor[account.role]
  const [section, setSection] = useState<Section>(sections[0])
  function navigate(next: Section) {
    setSection(next)
    window.scrollTo({ top: 0 })
  }
  const onQueued = () => navigate('Jobs')
  const [notice, setNotice] = useState('')
  return (
    <div className="site-width staff-layout">
      <StaffNavigation account={account} sections={sections} current={section}
        change={name => { setNotice(''); navigate(name) }} />
      <section className="workspace-panel staff-content" aria-label={section}>
      {section === 'Jobs' && <Jobs readOnly={account.role === 'AUDITOR'} />}
      {section === 'Explorer' && <Explorer />}
      {(section === 'Staff' || section === 'Universities') && <Staff system={section === 'Universities'} />}
      {section === 'Analytics' && <Analytics />}
      {section === 'Partners' && <PartnerReviews />}
      {section === 'Students' && <UniversityAdmin role={account.role} onQueued={onQueued} />}
      {section === 'Issue certificate' && <IssueCertificate onIssued={(credential) => {
        setNotice(credential.status === 'PENDING'
          ? 'Certificate saved. Its blockchain record is pending.'
          : 'Certificate issued to ' + credential.studentName + '.')
        navigate('Issued certificates')
      }} />}
      {section === 'Issued certificates' && <IssuedCertificates notice={notice} onQueued={onQueued} />}
      </section>
    </div>
  )
}
