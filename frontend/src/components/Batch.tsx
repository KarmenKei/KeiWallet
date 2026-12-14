import { useEffect, useState } from 'react'
import { request } from '../services/accountApi'

export function Pager({ page, total, move }: { page: number; total: number; move: (page: number) => void }) {
  return <div className="ops-row ops-pager">
    <span>{total ? ((page - 1) * 25 + 1).toLocaleString() + '–' + Math.min(page * 25, total).toLocaleString() + ' of ' + total.toLocaleString() : 'No matches'}</span>
    <div className="actions">
      <button className="action action-secondary" disabled={page === 1} onClick={() => move(page - 1)}>Previous</button>
      <button className="action action-secondary" disabled={page * 25 >= total} onClick={() => move(page + 1)}>Next</button>
    </div>
  </div>
}

export function Batch({ rows, revoke = false, onQueued }: {
  rows: { id: string; label: string }[]; revoke?: boolean; onQueued: () => void
}) {
  const [selected, select] = useState<string[]>([])
  const [expires, setExpires] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const targets = rows.filter(row => selected.includes(row.id)).map(row => row.id)
  async function submit() {
    const warning = revoke ? 'Permanently revoke ' + targets.length + ' selected certificates? This cannot be undone.'
      : 'Issue ' + targets.length + ' enrollment certificates expiring ' + expires + '?'
    if (!window.confirm(warning)) return
    setBusy(true)
    try {
      await request('admin/jobs', { kind: revoke ? 'REVOKE' : 'ISSUE', targets, expires, confirmed: true })
      onQueued()
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  if (!rows.length) return null
  return <details className="roster-import">
    <summary>{revoke ? 'Bulk revocation' : 'Bulk enrollment issuance'} ({rows.length})</summary>
    <p>{revoke ? 'Only active records on this page are listed. Revocation is permanent.'
      : 'Select enrolled students. Existing unexpired certificates are skipped and reported in Jobs.'}</p>
    <fieldset className="batch-list" disabled={busy}>
      <label><input type="checkbox" checked={targets.length === rows.length}
        onChange={e => select(e.target.checked ? rows.map(row => row.id) : [])} /> Select this page</label>
      {rows.map(({ id, label }) => <label key={id}><input type="checkbox" checked={targets.includes(id)}
        onChange={e => select(e.target.checked ? [...targets, id] : targets.filter(item => item !== id))} /> {label}</label>)}
    </fieldset>
    {!revoke && <label className="field">Expiration date<input type="date" value={expires}
      min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} onChange={e => setExpires(e.target.value)} /></label>}
    <button className="action action-primary" disabled={busy || !targets.length || (!revoke && !expires)}
      onClick={submit}>{revoke ? 'Revoke' : 'Issue'} selected ({targets.length})</button>
    {error && <p role="alert">{error}</p>}
  </details>
}

type Job = { id: string; actor: string; kind: string; state: string; processed: number; total: number; pending: number
  batch?: { root: string; size: number; tx: string | null }
  createdAt: string; failures: { id?: string; reason: string }[] }
const names: Record<string, string> = { ISSUE: 'Enrollment issuance', REVOKE: 'Certificate revocation', SYNC: 'Roster sync', IMPORT: 'CSV import' }

export function Jobs({ readOnly }: { readOnly: boolean }) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [error, setError] = useState('')
  const [reload, refresh] = useState(0)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    let active = true
    let timer: number
    async function load() {
      try {
        const result = await request<{ jobs: Job[] }>('admin/jobs')
        if (!active) return
        setJobs(result.jobs)
        const running = result.jobs.some(job => ['QUEUED', 'RUNNING', 'RETRY'].includes(job.state))
        timer = window.setTimeout(load, running ? 1500 : 15000)
      } catch (err) { if (active) setError((err as Error).message) }
    }
    void load()
    return () => { active = false; clearTimeout(timer) }
  }, [reload])
  async function retry(job: Job) {
    if (!window.confirm(job.kind === 'SYNC' ? 'Reprocess the current university export on the next worker check?'
      : 'Retry ' + job.failures.length + ' failed records for ' + names[job.kind] + '?')) return
    setPending(true)
    setError('')
    try {
      await request('admin/jobs/' + job.id + '/retry', {})
      refresh(n => n + 1)
    } catch (err) { setError((err as Error).message) }
    finally { setPending(false) }
  }
  return <>
    <div className="ops-row"><h2>Jobs</h2><button className="action action-secondary"
      onClick={() => { setError(''); refresh(n => n + 1) }}>Refresh</button></div>
    <p>The latest 50 jobs for your university. You can leave this page while work continues.</p>
    {error && <p role="alert">{error}</p>}
    {!jobs.length && <p>No recent jobs.</p>}
    {jobs.map(job => <article key={job.id} className="ops-card job-row">
      <div className="ops-row"><strong>{names[job.kind]}</strong><span className="ops-state" data-state={job.state.toLowerCase()}>{job.state.toLowerCase()}</span></div>
      <small>{new Date(job.createdAt).toLocaleString()} · {job.actor}</small>
      {job.total > 0 && job.state === 'RUNNING' && <progress aria-label="Records processed" value={job.processed} max={job.total} />}
      <p>{job.processed.toLocaleString()} {job.total > 0 && 'of ' + job.total.toLocaleString()} processed
        {job.pending > 0 && ' · ' + job.pending + ' pending at completion. Check Issued certificates to sync.'}</p>
      {job.batch && <details className="batch-proof">
        <summary>Merkle batch · {job.batch.size} {job.batch.size === 1 ? 'credential' : 'credentials'} · {job.batch.tx ? '1 transaction' : 'Pending'}</summary>
        <small>Merkle root</small><code>{job.batch.root}</code>
        {job.batch.tx && <><small>Transaction hash</small><code>{job.batch.tx}</code></>}
      </details>}
      {job.failures.length > 0 && <details><summary>Failure report ({job.failures.length})</summary>
        {job.failures.map((item, i) => <p key={i}>{item.id && <code>{item.id} · </code>}{item.reason}</p>)}
        <a download={'report-' + job.id + '.json'} href={'data:application/json,' + encodeURIComponent(JSON.stringify(job.failures, null, 2))}>Download report</a>
        {!readOnly && job.state === 'FAILED' && job.kind !== 'IMPORT' &&
          <button className="action action-secondary" disabled={pending} onClick={() => retry(job)}>
            {job.kind === 'SYNC' ? 'Retry roster sync' : 'Retry failed records'}</button>}
      </details>}
    </article>)}
  </>
}
