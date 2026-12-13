import { EditIdentity } from '../components/StudentIdentity'
import { useEffect, useState, type FormEvent } from 'react'
import {
  accountApi, type AccessCode, type ImportTotals, type Invitation, type InvitationDelivery, type RosterStudent,
} from '../services/accountApi'
import { walletApi } from '../services/walletApi'
import RosterImport from './RosterImport'

type RosterFilter = 'all' | 'pending' | 'active' | 'inactive'
type StudentMessage =
  | { purpose: 'reset'; student: RosterStudent; data: AccessCode }
  | { purpose: 'invite'; student: RosterStudent; data: Invitation }

export default function UniversityAdmin() {
  const [students, setStudents] = useState<RosterStudent[]>([])
  const [delivery, setDelivery] = useState<InvitationDelivery>('preview')
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [issued, setIssued] = useState<StudentMessage | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RosterFilter>('all')
  const [reload, setReload] = useState(0)
  const [recovery, setRecovery] = useState<RosterStudent | null>(null)

  useEffect(() => {
    let current = true
    accountApi.roster()
      .then(({ students, invitationDelivery }) => {
        if (!current) return
        setStudents(students)
        setDelivery(invitationDelivery)
      })
      .catch((error: Error) => { if (current) setError(error.message) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [reload])

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setPending(true)
    setError('')
    setNotice('')
    try {
      const { student } = await accountApi.addStudent({
        fullName: String(data.get('fullName')),
        email: String(data.get('email')),
        studentNumber: String(data.get('studentNumber')),
      })
      setStudents((previous) => [...previous, student].sort((a, b) => a.fullName.localeCompare(b.fullName)))
      form.reset()
      setNotice(student.fullName + ' was added to the roster.')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  async function issueMessage(student: RosterStudent) {
    setPending(true)
    setError('')
    setNotice('')
    setIssued(null)
    try {
      setIssued(student.active
        ? { purpose: 'reset', student, data: await accountApi.resetCode(student.id) }
        : { purpose: 'invite', student, data: await accountApi.invite(student.id) })
    } catch (error) {
      if (error instanceof Error) setError(error.message)
      setLoading(true)
      setReload((value) => value + 1)
    } finally {
      setPending(false)
    }
  }

  async function recoverWallet() {
    if (!recovery) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      const { complete } = await walletApi.recover(recovery.id)
      setNotice(complete
        ? 'Wallet recovery complete. The student can register a new key and you can issue a replacement.'
        : 'Wallet recovery is pending. Retry after the associated revocations can be confirmed.')
      setRecovery(null)
      setLoading(true)
      setReload((value) => value + 1)
    } catch (error) { setError((error as Error).message) }
    finally { setPending(false) }
  }

  function imported(totals: ImportTotals) {
    setNotice(`Roster imported. ${totals.created} added, ${totals.updated} updated, ${totals.unchanged} unchanged.`)
    setError('')
    setIssued(null)
    setLoading(true)
    setReload((value) => value + 1)
  }

  const term = query.trim().toLocaleLowerCase()
  const visible = students.filter((student) => {
    if (filter === 'pending' && (student.active || student.enrollmentStatus !== 'ENROLLED')) return false
    if (filter === 'active' && !student.active) return false
    if (filter === 'inactive' && student.enrollmentStatus !== 'INACTIVE') return false
    return !term || [student.fullName, student.studentNumber, student.email]
      .some((field) => field.toLocaleLowerCase().includes(term))
  })

  return (
    <>
      {error && <p className="feedback feedback-error status-result" role="alert">{error}</p>}
      {notice && <p className="feedback feedback-success status-result" role="status">{notice}</p>}
      <h2>Student roster</h2>
      <RosterImport onImported={imported} />
      <details className="roster-import">
        <summary>Register one student</summary>
        <form className="form-stack" onSubmit={register}>
          <label className="field">Full name<input name="fullName" autoComplete="off" required maxLength={100} /></label>
          <div className="form-grid">
            <label className="field">University email<input name="email" type="email" autoComplete="off" required maxLength={254} /></label>
            <label className="field">Student number<input name="studentNumber" autoComplete="off" required maxLength={40} /></label>
          </div>
          <button className="action action-primary" disabled={pending || loading}>Add student</button>
        </form>
      </details>
      <div className="form-grid roster-filters">
        <label className="field">Find students
          <input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Name, student number, or email" />
        </label>
        <label className="field">Roster filter
          <select value={filter} onChange={(event) => setFilter(event.currentTarget.value as RosterFilter)}>
            <option value="all">All students</option>
            <option value="pending">Awaiting activation</option>
            <option value="active">Active accounts</option>
            <option value="inactive">Inactive enrollment</option>
          </select>
        </label>
      </div>
      {issued && (
        <div className="secret-box">
          {issued.purpose === 'reset' ? (
            <>
              <strong>Password reset code for {issued.student.fullName}</strong>
              <p>Confirm the student’s identity before sharing this one-time code privately.</p>
              <label className="field">One-time code<input readOnly value={issued.data.code} onFocus={(event) => event.target.select()} /></label>
            </>
          ) : issued.data.mode === 'preview' ? (
            <>
              <strong>Activation email preview</strong>
              <p>To {issued.data.to}</p>
              <p>Subject: {issued.data.subject}</p>
              <label className="field">Email message<textarea rows={6} readOnly value={issued.data.text} /></label>
              <label className="field">One-time activation link<input readOnly value={issued.data.link} onFocus={(event) => event.target.select()} /></label>
              <a className="action action-secondary" href={issued.data.link} target="_blank" rel="noreferrer">Open invitation</a>
            </>
          ) : <strong role="status">Activation email accepted by the mail server for {issued.data.to}.</strong>}
          <p>Expires {new Date(issued.data.expiresAt).toLocaleString()}.</p>
          <div><button className="action action-secondary" type="button" onClick={() => setIssued(null)}>Close</button></div>
        </div>
      )}
      {recovery && <div className="secret-box">
        <strong>Wallet recovery for {recovery.fullName}</strong>
        <p>Verify the student’s identity privately. Recovery revokes credentials bound to the old key. The student can register a replacement after the revocations are confirmed.</p>
        <div className="actions">
          <button className="action action-primary" type="button" disabled={pending} onClick={() => void recoverWallet()}>Confirm wallet recovery</button>
          <button className="action action-secondary" type="button" disabled={pending} onClick={() => setRecovery(null)}>Cancel</button>
        </div>
      </div>}
      {loading && <p role="status">Loading students…</p>}
      {!loading && !error && <p className="roster-count" role="status">
        {students.length === 0 ? 'No students are registered yet.' : `${visible.length} of ${students.length} students`}
      </p>}
      {!loading && students.length > 0 && !visible.length && <p>No students match these filters.</p>}
      {!loading && <ul className="roster-list">
        {visible.map((student) => (
          <li key={student.id}>
            <div>
              <strong>{student.fullName}</strong>
              <span>{student.email} · {student.studentNumber}</span>
              <span>{student.enrollmentStatus === 'INACTIVE' ? 'Inactive enrollment · ' : ''}{student.active ? 'Active account' : 'Awaiting activation'}</span>
            </div>
            <div className="roster-actions">
            <EditIdentity studentId={student.id} department={student.identity?.department} />
            {(student.active || student.enrollmentStatus === 'ENROLLED') && (
              <button className="action action-secondary" type="button" disabled={pending}
                onClick={() => void issueMessage(student)}
                aria-label={(student.active ? 'Create reset code for ' : 'Activation invitation for ') + student.fullName}>
                {student.active ? 'Create reset code' : delivery === 'email' ? 'Send activation email' : 'Preview activation email'}
              </button>
            )}
            {student.walletKeyRegistered && <button className="action action-secondary" type="button" disabled={pending}
              onClick={() => { setIssued(null); setRecovery(student) }}>
              {student.walletRecoveryPending ? 'Retry wallet recovery' : 'Recover wallet key'}
            </button>}
            </div>
          </li>
        ))}
      </ul>}
    </>
  )
}
