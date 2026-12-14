import StaffDialog from '../components/StaffDialog'
import { Batch, Pager } from '../components/Batch'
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

export default function UniversityAdmin({ role, onQueued }: { role: string; onQueued: () => void }) {
  const registrar = role === 'ADMIN' || role === 'REGISTRAR'
  const support = role === 'ADMIN' || role === 'SUPPORT'
  const [tool, setTool] = useState<'import' | 'register' | null>(null)
  const [page, move] = useState(1)
  const [total, setTotal] = useState(0)
  const [students, setStudents] = useState<RosterStudent[]>([])
  const [delivery, setDelivery] = useState<InvitationDelivery>('preview')
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [issued, setIssued] = useState<StudentMessage | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RosterFilter>('all')
  const [reload, setReload] = useState(0)
  const [recovery, setRecovery] = useState<RosterStudent | null>(null)

  useEffect(() => {
    let current = true
    setLoading(true)
    setLoadError('')
    setStudents([])
    const timer = setTimeout(() => accountApi.roster(query, filter, page)
      .then(({ students, invitationDelivery, total }) => {
        if (!current) return
        setTotal(total)
        setStudents(students)
        setDelivery(invitationDelivery)
      })
      .catch((error: Error) => { if (current) setLoadError(error.message) })
      .finally(() => { if (current) setLoading(false) }), 200)
    return () => { current = false; clearTimeout(timer) }
  }, [reload, page, query, filter])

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
      setQuery(student.studentNumber)
      setFilter('all')
      move(1)
      setReload(n => n + 1)
      form.reset()
      setTool(null)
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
      window.scrollTo({ top: 0 })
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
      window.scrollTo({ top: 0 })
      setLoading(true)
      setReload((value) => value + 1)
    } catch (error) { setError((error as Error).message) }
    finally { setPending(false) }
  }

  function imported(totals: ImportTotals) {
    setTool(null)
    move(1)
    setQuery('')
    setFilter('all')
    setNotice(`Roster imported. ${totals.created} added, ${totals.updated} updated, ${totals.unchanged} unchanged.`)
    setError('')
    setIssued(null)
    setLoading(true)
    setReload((value) => value + 1)
  }

  return (
    <>
      <div className="ops-row roster-heading">
        <h2>Student roster</h2>
        {registrar && <div className="actions">
          <button className="action action-secondary" type="button" aria-expanded={tool === 'import'}
            onClick={() => setTool(tool === 'import' ? null : 'import')}>Import CSV</button>
          <button className="action action-primary" type="button" aria-expanded={tool === 'register'}
            onClick={() => setTool(tool === 'register' ? null : 'register')}>+ Add student</button>
        </div>}
      </div>
      {(loadError || (error && !recovery)) && <p className="feedback feedback-error status-result" role="alert">{loadError || error}</p>}
      {notice && <p className="feedback feedback-success status-result" role="status">{notice}</p>}
      {registrar && tool === 'import' && <RosterImport onImported={imported} />}
      {registrar && tool === 'register' &&
        <form className="form-stack" onSubmit={register}>
          <label className="field">Full name<input name="fullName" autoComplete="off" required maxLength={100} /></label>
          <div className="form-grid">
            <label className="field">University email<input name="email" type="email" autoComplete="off" required maxLength={254} /></label>
            <label className="field">Student number<input name="studentNumber" autoComplete="off" required maxLength={40} /></label>
          </div>
          <button className="action action-primary" disabled={pending || loading}>Add student</button>
        </form>}
      <div className="form-grid roster-filters">
        <label className="field roster-search"><span className="visually-hidden">Find students</span>
          <input type="search" value={query} onChange={(event) => { move(1); setQuery(event.currentTarget.value) }} placeholder="Search name, number or email" />
        </label>
        <label className="field"><span className="visually-hidden">Roster filter</span>
          <select value={filter} onChange={(event) => { move(1); setFilter(event.currentTarget.value as RosterFilter) }}>
            <option value="all">All students</option>
            <option value="pending">Awaiting activation</option>
            <option value="active">Active accounts</option>
            <option value="inactive">Inactive enrollment</option>
          </select>
        </label>
      </div>
      {issued && (
        <StaffDialog title={issued.purpose === 'reset' ? 'Password reset' : 'Student invitation'} close={() => setIssued(null)}>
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
        </StaffDialog>
      )}
      {recovery && <StaffDialog title="Wallet recovery" busy={pending} close={() => setRecovery(null)}>
        {error && <p role="alert">{error}</p>}
        <strong>Wallet recovery for {recovery.fullName}</strong>
        <p>Verify the student’s identity privately. Recovery revokes credentials bound to the old key. The student can register a replacement after the revocations are confirmed.</p>
        <div className="actions">
          <button className="action action-primary" type="button" disabled={pending} onClick={() => void recoverWallet()}>Confirm wallet recovery</button>
          <button className="action action-secondary" type="button" disabled={pending} onClick={() => setRecovery(null)}>Cancel</button>
        </div>
      </StaffDialog>}
      {loading && <p role="status">Loading students…</p>}
      {!loading && !loadError && !students.length && <p className="roster-empty" role="status">
        {query || filter !== 'all' ? 'No students match these filters.' : 'No students have been registered yet.'}
      </p>}
      {!loading && registrar && <Batch onQueued={onQueued} rows={students
        .filter(s => s.enrollmentStatus === 'ENROLLED' && !s.walletRecoveryPending)
        .map(s => ({ id: s.id, label: s.fullName + ' · ' + s.studentNumber }))} />}
      {!loading && !!students.length && <div className="student-directory">
        <div className="student-columns" aria-hidden="true"><span>Student</span><span>Student no.</span><span>Account</span></div>
        {students.map(student => (
          <details key={student.id} className="student-row" name="student-record">
            <summary className="student-columns">
              <span className="student-person">
                <span className="student-initials" aria-hidden="true">{student.fullName.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</span>
                <span><strong>{student.fullName}</strong><small>{student.email}</small></span>
              </span>
              <span className="student-number">{student.studentNumber}</span>
              <span className="student-status">
                {student.enrollmentStatus === 'INACTIVE' && <span className="ops-state" data-state="inactive">Inactive enrollment</span>}
                <span className="ops-state" data-state={student.active ? 'active' : 'pending'}>{student.active ? 'Active account' : 'Awaiting activation'}</span>
              </span>
            </summary>
            <div className="student-more">
              <p>{student.identity?.department || 'Department unassigned'} · {student.walletRecoveryPending ? 'Recovery pending' : student.walletKeyRegistered ? 'Wallet key registered' : 'Wallet key not set up'}</p>
              <div className="roster-actions">
                {registrar && <EditIdentity studentId={student.id} department={student.identity?.department} />}
                {(student.active ? support : registrar && student.enrollmentStatus === 'ENROLLED') && (
                  <button className="action action-secondary" type="button" disabled={pending}
                    onClick={() => void issueMessage(student)}
                    aria-label={(student.active ? 'Create reset code for ' : 'Activation invitation for ') + student.fullName}>
                    {student.active ? 'Create reset code' : delivery === 'email' ? 'Send activation email' : 'Preview activation email'}
                  </button>
                )}
                {support && student.walletKeyRegistered && <button className="action action-secondary" type="button" disabled={pending}
                  onClick={() => { setError(''); setIssued(null); setRecovery(student) }}>
                  {student.walletRecoveryPending ? 'Retry wallet recovery' : 'Recover wallet key'}
                </button>}
              </div>
            </div>
          </details>
        ))}
        <Pager page={page} total={total} move={next => {
          move(next)
          document.querySelector('.roster-heading')?.scrollIntoView({ block: 'start' })
        }} />
      </div>}
    </>
  )
}
