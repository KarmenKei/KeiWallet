import { useState, type FormEvent } from 'react'
import { accountApi, type ImportPreview, type ImportTotals } from '../services/accountApi'

const csvTemplate = 'student_number,full_name,university_email,enrollment_status\nS-001,Example Student,student@example.test,ENROLLED\n'
const rowLabels = { create: 'Add', update: 'Update', unchanged: 'Unchanged' }

export default function RosterImport({ onImported }: { onImported: (totals: ImportTotals) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<(ImportPreview & { csv: string }) | null>(null)
  const [reason, setReason] = useState('Registrar roster update')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const errors = preview?.rows.filter((row) => row.error).length ?? 0

  async function previewFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file) return
    setError('')
    setPreview(null)
    if (file.size > 256 * 1024) {
      setError('Use a CSV file of at most 256 KB.')
      return
    }
    setBusy(true)
    try {
      const csv = await file.text()
      setPreview({ ...await accountApi.previewImport(csv), csv })
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function commit() {
    if (!preview || errors) return
    setBusy(true)
    setError('')
    try {
      const totals = await accountApi.commitImport(preview.csv, preview.fingerprint, reason)
      setPreview(null)
      onImported(totals)
    } catch (error) {
      setPreview(null)
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="import-body">
      <p>Upload a CSV export from your student registration system. Existing students are matched by student number.</p>
      <form className="form-stack" onSubmit={previewFile}>
        <label className="field">Roster CSV
          <input type="file" accept=".csv,text/csv" required disabled={busy} onChange={(event) => {
            setFile(event.currentTarget.files?.[0] ?? null)
            setPreview(null)
            setError('')
          }} />
        </label>
        <div className="actions">
          <button className="action action-primary" disabled={busy || !file}>Preview import</button>
          <a className="action action-secondary" download="keiwallet-roster-template.csv"
            href={'data:text/csv;charset=utf-8,' + encodeURIComponent(csvTemplate)}>Download CSV template</a>
        </div>
      </form>
      {error && <p className="feedback feedback-error" role="alert">{error}</p>}
      {preview && (
        <>
          <p className="import-summary" role="status">
            {preview.rows.filter((row) => row.action === 'create').length} new · {preview.rows.filter((row) => row.action === 'update').length} updates · {preview.rows.filter((row) => row.action === 'unchanged').length} unchanged · {errors} errors
          </p>
          {errors > 0 && <a download="roster-errors.json" href={'data:application/json,' + encodeURIComponent(
            JSON.stringify(preview.rows.filter(row => row.error).map(({ line, error }) => ({ line, error })), null, 2)
          )}>Download row errors</a>}
          <div className="import-table-wrap">
            <table className="import-table">
              <caption className="visually-hidden">Roster import preview</caption>
              <thead><tr><th scope="col">Line</th><th scope="col">Student</th><th scope="col">Result</th></tr></thead>
              <tbody>{preview.rows.map((row) => (
                <tr key={row.line}>
                  <td>{row.line}</td>
                  <td>{row.fullName || '—'} {row.studentNumber && <small>{row.studentNumber} · {row.email} · {row.enrollmentStatus}</small>}</td>
                  <td className={row.error ? 'import-row-error' : undefined}>{row.error || (row.action && rowLabels[row.action])}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="actions">
            <label className="field">Reason for roster update<input value={reason} onChange={event => setReason(event.target.value)} maxLength={200} /></label>
            <button className="action action-primary" type="button" disabled={busy || !!errors || !reason.trim()} onClick={() => void commit()}>Apply import</button>
            {errors > 0 && <p>Fix the rows in your CSV and preview it again.</p>}
          </div>
        </>
      )}
    </div>
  )
}
