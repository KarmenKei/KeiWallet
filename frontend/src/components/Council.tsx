import { useEffect, useState } from 'react'
import { request } from '../services/accountApi'

type University = {
  slug: string; name: string; status: string; signer: string
  history: { signer: string; compromised: boolean; block: number }[]
}
type Proposal = {
  id: string; target: string; action: string; state: string; voters: string[]
  voted: boolean; deadline: number; signer?: string; value?: string
}
type Overview = { voter: string; institutions: University[]; items: Proposal[]; council: string }
const endpoint = 'admin/governance'
const options = (status?: string) => status === 'Pending' ? ['Admit']
  : status === 'Active' ? ['Suspend', 'Rotate', 'Compromise']
  : ['Reinstate', 'Rotate', 'Compromise', 'Emergency revoke']
const descriptions: Record<string, string> = {
  Admit: 'Authorize this university to issue credentials.',
  Suspend: 'Pause issuance and trust in existing credentials until reinstatement.',
  Reinstate: 'Restore issuance and trust in valid credentials.',
  Rotate: 'Retire the current transaction key. Existing proofs remain valid.',
  Compromise: 'Replace the compromised transaction key and suspend the issuer pending review.',
  'Emergency revoke': 'Permanently revoke one anchored credential while its issuer is suspended.',
}

export default function Council() {
  const [data, setData] = useState<Overview>()
  const [slug, setSlug] = useState('')
  const [selection, setSelection] = useState('')
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState('')
  async function refresh(body?: object) {
    setBusy(true)
    setError('')
    try {
      if (body) {
        setReceipt('')
        const result = await request<{ block: number }>(endpoint, body)
        setReceipt('Vote confirmed in block #' + result.block)
        setReference('')
      }
      setData(await request<Overview>(endpoint))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Council unavailable.')
      setData(undefined)
    } finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])
  const school = data?.institutions.find(s => s.slug === slug) ?? data?.institutions[0]
  const actions = options(school?.status)
  const action = actions.includes(selection) ? selection : actions[0]
  return <section className="ops-card council">
    <div className="ops-row"><h3>University council</h3>
      <button className="action action-secondary" disabled={busy} onClick={() => refresh()}>Refresh votes</button></div>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Waiting for the council registry…</p>}
    {receipt && <p role="status">{receipt}</p>}
    {data && school && <>
      <p>Voting as <strong>{data.voter}</strong>. The third university vote executes a proposal. Proposals expire after 24 hours.</p>
      <details><summary>New proposal</summary>
        <form onSubmit={e => { e.preventDefault(); void refresh({ slug: school.slug, action, reference }) }}>
          <div className="ops-row">
            <label className="field">University<select value={school.slug} onChange={e => {
              setSlug(e.target.value); setSelection(''); setReference('')
            }}>{data.institutions.map(s => <option key={s.slug} value={s.slug}>{s.name} · {s.status}</option>)}</select></label>
            <label className="field">Action<select value={action} onChange={e => setSelection(e.target.value)}>
              {actions.map(a => <option key={a}>{a}</option>)}</select></label>
          </div>
          {action === 'Emergency revoke' && <label className="field">Credential ID<input required value={reference} onChange={e => setReference(e.target.value)} /></label>}
          <p>{descriptions[action]}</p>
          <button disabled={busy} className="action action-primary">Propose and cast first vote</button>
        </form>
      </details>
      {data.items.length === 0 && <p>No proposals yet. Start by admitting a university.</p>}
      {data.items.map(p => <details key={p.id} open={p.state === 'Open'}>
        <summary>{p.action} · {p.target} · {p.voters.length}/3 · {p.state}</summary>
        <p>{descriptions[p.action]}</p>
        <p>Approved by {p.voters.join(', ')}</p>
        <small>Deadline {new Date(p.deadline).toLocaleString()}</small>
        <code>Proposal {p.id}</code>
        {p.signer && <code>Transaction signer {p.signer}</code>}
        {p.value && <code>{p.action === 'Admit' ? 'Document key hash' : 'Credential reference'} {p.value}</code>}
        {p.state === 'Open' && <button className="action action-primary" disabled={busy || p.voted}
          onClick={() => refresh({ proposal: p.id })}>{p.voted ? 'Your university voted' : p.voters.length === 2 ? 'Approve and execute' : 'Approve proposal'}</button>}
      </details>)}
      <details><summary>University status and signer history</summary>
        <code>Council {data.council}</code>
        {data.institutions.map(s => <div key={s.slug}>
          <strong>{s.name} · {s.status}</strong>
          {s.status !== 'Pending' && <code>Current {s.signer}</code>}
          {s.history.map(h => <code key={h.signer}>{h.compromised ? 'Compromised' : 'Retired'} at #{h.block} · {h.signer}</code>)}
        </div>)}
      </details>
    </>}
  </section>
}
